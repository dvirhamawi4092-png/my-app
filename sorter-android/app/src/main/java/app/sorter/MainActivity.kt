package app.sorter

import android.Manifest
import android.app.Application
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.provider.Settings as AndroidSettings
import android.webkit.MimeTypeMap
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.viewmodel.compose.viewModel
import coil.ImageLoader
import coil.ImageLoaderFactory
import coil.compose.AsyncImage
import coil.decode.VideoFrameDecoder
import java.io.File

class SorterApp : Application(), ImageLoaderFactory {
    override fun newImageLoader() = ImageLoader.Builder(this)
        .components { add(VideoFrameDecoder.Factory()) }
        .crossfade(true)
        .build()
}

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent {
            val dark = androidx.compose.foundation.isSystemInDarkTheme()
            val ctx = LocalContext.current
            val scheme = when {
                Build.VERSION.SDK_INT >= 31 && dark -> dynamicDarkColorScheme(ctx)
                Build.VERSION.SDK_INT >= 31 -> dynamicLightColorScheme(ctx)
                dark -> darkColorScheme()
                else -> lightColorScheme()
            }
            MaterialTheme(colorScheme = scheme) {
                CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Rtl) {
                    Surface(Modifier.fillMaxSize()) { Root() }
                }
            }
        }
    }
}

fun hasAccess(ctx: android.content.Context): Boolean =
    if (Build.VERSION.SDK_INT >= 30) Environment.isExternalStorageManager()
    else ContextCompat.checkSelfPermission(ctx, Manifest.permission.WRITE_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED

@Composable
fun Root(vm: AppViewModel = viewModel()) {
    val ctx = LocalContext.current
    var access by remember { mutableStateOf(hasAccess(ctx)) }
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    DisposableEffect(lifecycle) {
        val obs = LifecycleEventObserver { _, e -> if (e == Lifecycle.Event.ON_RESUME) access = hasAccess(ctx) }
        lifecycle.addObserver(obs)
        onDispose { lifecycle.removeObserver(obs) }
    }
    if (!access) {
        PermissionScreen { access = hasAccess(ctx) }
        return
    }

    var tab by rememberSaveable { mutableIntStateOf(0) }
    Scaffold(
        bottomBar = {
            NavigationBar {
                NavigationBarItem(tab == 0, { tab = 0 }, { Icon(Icons.Default.AutoAwesome, null) }, label = { Text("מיון") })
                NavigationBarItem(tab == 1, { tab = 1 }, { Icon(Icons.Default.PhotoLibrary, null) }, label = { Text("גלריה") })
                NavigationBarItem(tab == 2, { tab = 2 }, { Icon(Icons.Default.Settings, null) }, label = { Text("הגדרות") })
            }
        }
    ) { pad ->
        Box(Modifier.padding(pad).fillMaxSize()) {
            when (tab) {
                0 -> SortScreen(vm)
                1 -> GalleryScreen(vm)
                else -> SettingsScreen(vm)
            }
        }
    }
    vm.message?.let { msg ->
        AlertDialog(
            onDismissRequest = { vm.message = null },
            confirmButton = { TextButton({ vm.message = null }) { Text("סגור") } },
            text = { Text(msg) },
        )
    }
}

@Composable
fun PermissionScreen(onCheck: () -> Unit) {
    val ctx = LocalContext.current
    val legacy = rememberLauncherForActivityResultCompat(onCheck)
    Column(
        Modifier.fillMaxSize().padding(24.dp),
        verticalArrangement = Arrangement.Center,
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Icon(Icons.Default.FolderOpen, null, Modifier.size(64.dp), tint = MaterialTheme.colorScheme.primary)
        Spacer(Modifier.height(16.dp))
        Text("צריך גישה לקבצים", style = MaterialTheme.typography.headlineSmall)
        Spacer(Modifier.height(8.dp))
        Text(
            "כדי למיין את מה שהורדת מ-Instagram ואפליקציות אחרות, האפליקציה צריכה הרשאה לגשת לקבצים ולהעביר אותם לתיקיות. " +
                "הזיהוי נעשה על הטלפון בלבד, שום דבר לא נשלח לאינטרנט, ושום קובץ לא נמחק.",
            style = MaterialTheme.typography.bodyMedium,
        )
        Spacer(Modifier.height(24.dp))
        Button({
            if (Build.VERSION.SDK_INT >= 30) {
                val i = Intent(AndroidSettings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION, Uri.parse("package:" + ctx.packageName))
                try { ctx.startActivity(i) } catch (_: Exception) {
                    ctx.startActivity(Intent(AndroidSettings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION))
                }
            } else legacy()
        }) { Text("לתת הרשאה") }
    }
}

@Composable
fun rememberLauncherForActivityResultCompat(onResult: () -> Unit): () -> Unit {
    val launcher = androidx.activity.compose.rememberLauncherForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { onResult() }
    return {
        launcher.launch(arrayOf(Manifest.permission.READ_EXTERNAL_STORAGE, Manifest.permission.WRITE_EXTERNAL_STORAGE))
    }
}

// ------------------------------------------------------------------ מיון

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun SortScreen(vm: AppViewModel) {
    var confirm by remember { mutableStateOf(false) }
    var labelPick by remember { mutableStateOf<String?>(null) }

    Column(Modifier.fillMaxSize()) {
        Row(Modifier.fillMaxWidth().padding(16.dp), verticalAlignment = Alignment.CenterVertically) {
            Text("מיון אוטומטי", style = MaterialTheme.typography.titleLarge, modifier = Modifier.weight(1f))
            if (vm.lastBatch > 0 && !vm.scanning) {
                TextButton({ vm.undo() }) {
                    Icon(Icons.Default.Undo, null); Spacer(Modifier.width(4.dp)); Text("בטל העברה אחרונה")
                }
            }
        }

        when {
            vm.scanning -> {
                val (done, total) = vm.progress
                Column(Modifier.fillMaxWidth().padding(24.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                    Text(if (total == 0) "מחפש קבצים..." else "מזהה תוכן: $done מתוך $total")
                    Spacer(Modifier.height(12.dp))
                    if (total > 0) LinearProgressIndicator(progress = { done / total.toFloat() }, Modifier.fillMaxWidth())
                    else LinearProgressIndicator(Modifier.fillMaxWidth())
                }
            }

            !vm.scanned -> {
                Column(Modifier.fillMaxWidth().padding(24.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                    Text(
                        "האפליקציה תסרוק את התיקיות של: " +
                            SOURCES.filter { it.id in vm.enabledSources }.joinToString(", ") { it.name } +
                            ".\nהיא תזהה מה יש בכל תמונה וסרטון ותציע לאיזו תיקייה להעביר. שום דבר לא זז לפני שתאשר.",
                        style = MaterialTheme.typography.bodyMedium,
                    )
                    Spacer(Modifier.height(16.dp))
                    Button({ vm.scan() }) { Icon(Icons.Default.Search, null); Spacer(Modifier.width(8.dp)); Text("סרוק") }
                }
            }

            vm.plan.isEmpty() -> {
                Column(Modifier.fillMaxWidth().padding(24.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                    Text("לא נמצאו תמונות או סרטונים חדשים בתיקיות שנבחרו.")
                    Spacer(Modifier.height(12.dp))
                    OutlinedButton({ vm.scan() }) { Text("סרוק שוב") }
                }
            }

            else -> {
                val groups = vm.plan.groupBy { it.topicId }
                val count = vm.plan.count { it.topicId != null }
                LazyColumn(Modifier.weight(1f), contentPadding = PaddingValues(bottom = 12.dp)) {
                    for (t in vm.topics + listOf<Topic?>(null)) {
                        val items = groups[t?.id] ?: continue
                        item(key = "h_" + (t?.id ?: "none")) {
                            Text(
                                if (t == null) "לא זוהה נושא – יישארו במקום (${items.size})"
                                else "${t.name} (${items.size})",
                                style = MaterialTheme.typography.titleMedium,
                                fontWeight = FontWeight.Bold,
                                modifier = Modifier.padding(horizontal = 16.dp, vertical = 10.dp),
                            )
                        }
                        items(items, key = { it.found.file.absolutePath }) { item ->
                            PlanRow(item, vm.topics, onLabel = { labelPick = it })
                        }
                    }
                }
                Surface(tonalElevation = 3.dp) {
                    Row(Modifier.fillMaxWidth().padding(12.dp), verticalAlignment = Alignment.CenterVertically) {
                        OutlinedButton({ vm.scan() }) { Text("סרוק שוב") }
                        Spacer(Modifier.weight(1f))
                        Button({ confirm = true }, enabled = count > 0 && !vm.moving) {
                            Text(if (vm.moving) "מעביר..." else "העבר $count קבצים")
                        }
                    }
                }
            }
        }
    }

    if (confirm) {
        val preview = vm.movesPreview()
        val root = vm.settings.destRoot()
        AlertDialog(
            onDismissRequest = { confirm = false },
            title = { Text("לאשר העברה?") },
            text = {
                Column {
                    Text("${preview.size} קבצים יועברו אל Pictures/${safeName(vm.settings.rootFolder)}:")
                    Spacer(Modifier.height(8.dp))
                    preview.groupBy { it.second.parentFile!!.relativeTo(root).path }.toSortedMap().forEach { (dir, l) ->
                        Text("• $dir  (${l.size})")
                    }
                    Spacer(Modifier.height(8.dp))
                    Text("שום קובץ לא יימחק. אפשר לבטל אחר כך.", style = MaterialTheme.typography.bodySmall)
                }
            },
            confirmButton = { Button({ confirm = false; vm.executeMoves() }) { Text("העבר") } },
            dismissButton = { TextButton({ confirm = false }) { Text("ביטול") } },
        )
    }

    labelPick?.let { label ->
        AlertDialog(
            onDismissRequest = { labelPick = null },
            title = { Text("להוסיף את \"$label\" לנושא?") },
            text = {
                Column {
                    Text("כל קובץ שהמודל מזהה בו \"$label\" יוצע לנושא שתבחר.", style = MaterialTheme.typography.bodySmall)
                    Spacer(Modifier.height(8.dp))
                    vm.topics.forEach { t ->
                        TextButton({ vm.addKeyword(t.id, label); labelPick = null }, Modifier.fillMaxWidth()) { Text(t.name) }
                    }
                }
            },
            confirmButton = {},
            dismissButton = { TextButton({ labelPick = null }) { Text("ביטול") } },
        )
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun PlanRow(item: PlanItem, topics: List<Topic>, onLabel: (String) -> Unit) {
    val ctx = LocalContext.current
    var menu by remember { mutableStateOf(false) }
    Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 6.dp), verticalAlignment = Alignment.Top) {
        Box {
            AsyncImage(
                model = item.found.file, contentDescription = null, contentScale = ContentScale.Crop,
                modifier = Modifier.size(64.dp).clip(RoundedCornerShape(8.dp)).clickable { openFile(ctx, item.found.file) },
            )
            if (item.found.isVideo) Icon(Icons.Default.PlayCircle, null, Modifier.align(Alignment.Center), tint = androidx.compose.ui.graphics.Color.White)
        }
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            Text(item.found.file.name, maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodyMedium)
            Text(item.found.source.name, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            val top = item.labels.entries.sortedByDescending { it.value }.take(4)
            if (top.isNotEmpty()) FlowRow(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                top.forEach { (l, c) ->
                    AssistChip(onClick = { onLabel(l) }, label = { Text("$l ${(c * 100).toInt()}%", style = MaterialTheme.typography.labelSmall) },
                        modifier = Modifier.height(28.dp))
                }
            }
        }
        Box {
            val name = topics.firstOrNull { it.id == item.topicId }?.name ?: "לא להזיז"
            FilterChip(selected = item.topicId != null, onClick = { menu = true }, label = { Text(name) },
                trailingIcon = { Icon(Icons.Default.ArrowDropDown, null) })
            DropdownMenu(menu, { menu = false }) {
                topics.forEach { t -> DropdownMenuItem({ Text(t.name) }, { item.topicId = t.id; menu = false }) }
                DropdownMenuItem({ Text("לא להזיז") }, { item.topicId = null; menu = false })
            }
        }
    }
}

fun openFile(ctx: android.content.Context, f: File) {
    val uri = FileProvider.getUriForFile(ctx, ctx.packageName + ".files", f)
    val mime = MimeTypeMap.getSingleton().getMimeTypeFromExtension(f.extension.lowercase()) ?: "*/*"
    val i = Intent(Intent.ACTION_VIEW).setDataAndType(uri, mime).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    try { ctx.startActivity(i) } catch (_: Exception) {}
}

// ------------------------------------------------------------------ גלריה

@Composable
fun GalleryScreen(vm: AppViewModel) {
    val ctx = LocalContext.current
    val root = vm.settings.destRoot()
    var topic by rememberSaveable { mutableStateOf<String?>(null) }
    var source by rememberSaveable { mutableStateOf<String?>(null) }
    val all by produceState(initialValue = emptyList<Triple<String, String, File>>(), vm.galleryVersion) {
        value = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) {
            (root.listFiles() ?: emptyArray()).filter { it.isDirectory }.flatMap { t ->
                (t.listFiles() ?: emptyArray()).filter { it.isDirectory }.flatMap { s ->
                    (s.listFiles() ?: emptyArray()).filter { it.isFile && !it.name.startsWith(".") }.map { Triple(t.name, s.name, it) }
                }
            }.sortedByDescending { it.third.lastModified() }
        }
    }
    val topicNames = all.map { it.first }.distinct().sorted()
    val sourceNames = all.filter { topic == null || it.first == topic }.map { it.second }.distinct().sorted()
    val shown = all.filter { (topic == null || it.first == topic) && (source == null || it.second == source) }

    Column(Modifier.fillMaxSize()) {
        Text("הספריות שלי", style = MaterialTheme.typography.titleLarge, modifier = Modifier.padding(16.dp))
        if (all.isEmpty()) {
            Text("עוד אין כאן קבצים. אחרי מיון הם יופיעו כאן, מחולקים לפי נושא ומקור.", Modifier.padding(horizontal = 16.dp))
            return
        }
        ChipRow(listOf(null) + topicNames, topic, "כל הנושאים") { topic = it; source = null }
        ChipRow(listOf(null) + sourceNames, source, "כל המקורות") { source = it }
        LazyVerticalGrid(GridCells.Adaptive(110.dp), Modifier.fillMaxSize(), contentPadding = PaddingValues(4.dp)) {
            items(shown, key = { it.third.absolutePath }) { (_, _, f) ->
                Box(Modifier.padding(2.dp).aspectRatio(1f)) {
                    AsyncImage(f, null, contentScale = ContentScale.Crop,
                        modifier = Modifier.fillMaxSize().clip(RoundedCornerShape(6.dp)).clickable { openFile(ctx, f) })
                    if (f.extension.lowercase() in VIDEO_EXT) Icon(Icons.Default.PlayCircle, null, Modifier.align(Alignment.Center),
                        tint = androidx.compose.ui.graphics.Color.White)
                }
            }
        }
    }
}

@Composable
fun ChipRow(options: List<String?>, selected: String?, allLabel: String, onSelect: (String?) -> Unit) {
    LazyRow(contentPadding = PaddingValues(horizontal = 12.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        items(options) { o ->
            FilterChip(selected = o == selected, onClick = { onSelect(o) }, label = { Text(o ?: allLabel) })
        }
    }
}

// ------------------------------------------------------------------ הגדרות

@Composable
fun SettingsScreen(vm: AppViewModel) {
    var editing by remember { mutableStateOf<Topic?>(null) }
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(16.dp)) {
        item { Text("נושאים (תיקיות)", style = MaterialTheme.typography.titleLarge) }
        item {
            Text("כל נושא הוא תיקייה. הזיהוי משתמש בתוויות באנגלית: קובץ שמזוהה בו אחת התוויות של נושא יוצע לתיקייה שלו.",
                style = MaterialTheme.typography.bodySmall, modifier = Modifier.padding(vertical = 6.dp))
        }
        items(vm.topics, key = { it.id }) { t ->
            Card(Modifier.fillMaxWidth().padding(vertical = 4.dp).clickable { editing = t }) {
                Column(Modifier.padding(12.dp)) {
                    Text(t.name, style = MaterialTheme.typography.titleMedium)
                    Text(t.keywords.joinToString(", "), style = MaterialTheme.typography.bodySmall, maxLines = 2, overflow = TextOverflow.Ellipsis)
                }
            }
        }
        item {
            OutlinedButton({ editing = Topic(Settings.newTopicId(), "", emptyList()) }, Modifier.padding(vertical = 8.dp)) {
                Icon(Icons.Default.Add, null); Spacer(Modifier.width(4.dp)); Text("נושא חדש")
            }
        }

        item {
            Text("רגישות הזיהוי", style = MaterialTheme.typography.titleLarge, modifier = Modifier.padding(top = 16.dp))
            Text("ביטחון מינימלי: ${(vm.threshold * 100).toInt()}%. גבוה יותר = פחות טעויות, אבל יותר קבצים שלא ימוינו.",
                style = MaterialTheme.typography.bodySmall)
            Slider(vm.threshold, { vm.updateThreshold(it) }, valueRange = 0.3f..0.9f, onValueChangeFinished = { vm.commitThreshold() })
        }

        item { Text("מקורות לסריקה", style = MaterialTheme.typography.titleLarge, modifier = Modifier.padding(top = 16.dp)) }
        items(SOURCES, key = { it.id }) { s ->
            Row(Modifier.fillMaxWidth().padding(vertical = 2.dp), verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text(s.name)
                    Text(s.dirs.first(), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
                Switch(s.id in vm.enabledSources, { vm.toggleSource(s.id, it) })
            }
        }
        item {
            Text("הקבצים מועברים אל Pictures/${safeName(vm.settings.rootFolder)}/<נושא>/<מקור>. שום קובץ לא נמחק.",
                style = MaterialTheme.typography.bodySmall, modifier = Modifier.padding(top = 16.dp))
        }
    }

    editing?.let { t ->
        TopicDialog(t, onDismiss = { editing = null }, onSave = { nt ->
            val exists = vm.topics.any { it.id == nt.id }
            vm.saveTopics(if (exists) vm.topics.map { if (it.id == nt.id) nt else it } else vm.topics + nt)
            editing = null
        }, onDelete = if (vm.topics.any { it.id == t.id }) ({
            vm.saveTopics(vm.topics.filter { it.id != t.id }); editing = null
        }) else null)
    }
}

@Composable
fun TopicDialog(t: Topic, onDismiss: () -> Unit, onSave: (Topic) -> Unit, onDelete: (() -> Unit)?) {
    var name by remember { mutableStateOf(t.name) }
    var kw by remember { mutableStateOf(t.keywords.joinToString(", ")) }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(if (t.name.isEmpty()) "נושא חדש" else "עריכת נושא") },
        text = {
            Column {
                OutlinedTextField(name, { name = it }, label = { Text("שם (= שם התיקייה)") }, singleLine = true)
                Spacer(Modifier.height(8.dp))
                OutlinedTextField(kw, { kw = it }, label = { Text("תוויות באנגלית, מופרדות בפסיק") }, minLines = 3)
                Text("טיפ: במסך המיון, לחיצה על תווית של קובץ מוסיפה אותה לנושא.", style = MaterialTheme.typography.bodySmall)
                if (onDelete != null) TextButton(onDelete) { Text("מחק נושא (הקבצים לא נמחקים)", color = MaterialTheme.colorScheme.error) }
            }
        },
        confirmButton = {
            Button({
                onSave(t.copy(name = name.trim(), keywords = kw.split(",").map { it.trim() }.filter { it.isNotEmpty() }))
            }, enabled = name.isNotBlank()) { Text("שמור") }
        },
        dismissButton = { TextButton(onDismiss) { Text("ביטול") } },
    )
}
