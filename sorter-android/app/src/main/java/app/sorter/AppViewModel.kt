package app.sorter

import android.app.Application
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File

/** קובץ בתוכנית המיון. topicId = null פירושו "לא להזיז". */
class PlanItem(val found: Found, val labels: Map<String, Float>, topicId: String?) {
    var topicId by mutableStateOf(topicId)
    val autoTopicId = topicId
}

class AppViewModel(app: Application) : AndroidViewModel(app) {
    val settings = Settings(app)
    private val classifier = Classifier()
    private val mover = Mover(app)

    var topics by mutableStateOf(settings.topics)
        private set
    var enabledSources by mutableStateOf(settings.enabledSources)
        private set
    var threshold by mutableStateOf(settings.threshold)
        private set

    // מצב המיון
    var scanning by mutableStateOf(false)
        private set
    var progress by mutableStateOf(0 to 0)
        private set
    val plan = mutableStateListOf<PlanItem>()
    var scanned by mutableStateOf(false)
        private set
    var moving by mutableStateOf(false)
        private set
    var message by mutableStateOf<String?>(null)
    var lastBatch by mutableStateOf(0)
        private set
    var galleryVersion by mutableStateOf(0)
        private set

    init {
        viewModelScope.launch(Dispatchers.IO) { lastBatch = mover.lastBatchSize() }
    }

    fun scan() {
        if (scanning) return
        scanning = true
        scanned = false
        plan.clear()
        viewModelScope.launch {
            val found = withContext(Dispatchers.IO) { scan(enabledSources, settings.destRoot()) }
            progress = 0 to found.size
            val items = ArrayList<PlanItem>()
            for ((i, f) in found.withIndex()) {
                val labels = withContext(Dispatchers.Default) { classifier.labels(f) }
                items.add(PlanItem(f, labels, bestTopic(labels, topics, threshold)?.id))
                progress = (i + 1) to found.size
            }
            plan.addAll(items)
            scanning = false
            scanned = true
        }
    }

    /** חישוב מחדש של הנושאים (אחרי שינוי מילות מפתח/סף) בלי לזהות שוב. */
    private fun reassign() {
        val old = plan.toList()
        plan.clear()
        plan.addAll(old.map { PlanItem(it.found, it.labels, bestTopic(it.labels, topics, threshold)?.id) })
    }

    fun movesPreview(): List<Pair<PlanItem, File>> {
        val taken = HashSet<String>()
        val root = settings.destRoot()
        return plan.mapNotNull { item ->
            val t = topics.firstOrNull { it.id == item.topicId } ?: return@mapNotNull null
            item to destination(root, t, item.found, taken)
        }
    }

    fun executeMoves() {
        val moves = movesPreview().map { it.first.found.file to it.second }
        moving = true
        viewModelScope.launch {
            val r = withContext(Dispatchers.IO) { mover.execute(moves) }
            moving = false
            lastBatch = r.moved
            message = buildString {
                append("הועברו ${r.moved} קבצים.")
                if (r.failed.isNotEmpty()) append("\n" + r.failed.joinToString("\n"))
            }
            plan.clear()
            scanned = false
            galleryVersion++
        }
    }

    fun undo() {
        viewModelScope.launch {
            val r = withContext(Dispatchers.IO) { mover.undoLast(settings.destRoot()) }
            lastBatch = withContext(Dispatchers.IO) { mover.lastBatchSize() }
            message = buildString {
                append("הוחזרו ${r.moved} קבצים למקומם.")
                if (r.failed.isNotEmpty()) append("\n" + r.failed.joinToString("\n"))
            }
            galleryVersion++
        }
    }

    // ---- הגדרות ----
    fun saveTopics(new: List<Topic>) {
        topics = new
        settings.topics = new
        reassign()
    }

    fun addKeyword(topicId: String, label: String) {
        saveTopics(topics.map { if (it.id == topicId && label !in it.keywords) it.copy(keywords = it.keywords + label) else it })
    }

    fun toggleSource(id: String, on: Boolean) {
        enabledSources = if (on) enabledSources + id else enabledSources - id
        settings.enabledSources = enabledSources
    }

    fun updateThreshold(v: Float) {
        threshold = v
        settings.threshold = v
    }

    fun commitThreshold() = reassign()
}
