package app.sorter

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.ImageDecoder
import android.media.MediaMetadataRetriever
import android.media.MediaScannerConnection
import android.os.Build
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.label.ImageLabeling
import com.google.mlkit.vision.label.defaults.ImageLabelerOptions
import kotlinx.coroutines.tasks.await
import org.json.JSONObject
import java.io.File
import kotlin.math.max

data class Found(val file: File, val source: Source) {
    val isVideo get() = file.extension.lowercase() in VIDEO_EXT
}

/** מוצא קבצי תמונה/וידאו בתיקיות של המקורות שנבחרו (רק ברמה העליונה של כל תיקייה). */
fun scan(enabled: Set<String>, destRoot: File): List<Found> {
    val root = storageRoot()
    val seen = HashSet<String>()
    val out = ArrayList<Found>()
    for (src in SOURCES.filter { it.id in enabled }) {
        for (rel in src.dirs) {
            val dir = File(root, rel)
            val files = dir.listFiles() ?: continue
            for (f in files) {
                if (!f.isFile || f.name.startsWith(".") || f.length() == 0L) continue
                val ext = f.extension.lowercase()
                if (ext !in IMAGE_EXT && ext !in VIDEO_EXT) continue
                if (f.absolutePath.startsWith(destRoot.absolutePath + "/")) continue
                if (seen.add(f.absolutePath)) out.add(Found(f, src))
            }
        }
    }
    return out.sortedByDescending { it.file.lastModified() }
}

/** זיהוי תוכן התמונה על הטלפון עצמו (ML Kit, בלי אינטרנט). */
class Classifier {
    private val labeler = ImageLabeling.getClient(
        ImageLabelerOptions.Builder().setConfidenceThreshold(0.3f).build()
    )

    /** תווית -> ביטחון. לסרטון: כמה פריימים, ולוקחים את הביטחון הגבוה לכל תווית. */
    suspend fun labels(item: Found): Map<String, Float> {
        val bitmaps = try {
            if (item.isVideo) videoFrames(item.file) else listOfNotNull(decode(item.file))
        } catch (e: Throwable) {
            emptyList()
        }
        val result = HashMap<String, Float>()
        for (bmp in bitmaps) {
            try {
                val labels = labeler.process(InputImage.fromBitmap(bmp, 0)).await()
                for (l in labels) result[l.text] = max(result[l.text] ?: 0f, l.confidence)
            } catch (_: Throwable) {
            } finally {
                bmp.recycle()
            }
        }
        return result
    }

    private fun decode(f: File, size: Int = 640): Bitmap? {
        if (Build.VERSION.SDK_INT >= 28) {
            val src = ImageDecoder.createSource(f)
            return ImageDecoder.decodeBitmap(src) { decoder, info, _ ->
                val s = max(info.size.width, info.size.height)
                if (s > size) {
                    val k = size.toFloat() / s
                    decoder.setTargetSize((info.size.width * k).toInt().coerceAtLeast(1), (info.size.height * k).toInt().coerceAtLeast(1))
                }
                decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
            }
        }
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeFile(f.absolutePath, bounds)
        var sample = 1
        while (max(bounds.outWidth, bounds.outHeight) / (sample * 2) >= size) sample *= 2
        return BitmapFactory.decodeFile(f.absolutePath, BitmapFactory.Options().apply { inSampleSize = sample })
    }

    private fun videoFrames(f: File): List<Bitmap> {
        val r = MediaMetadataRetriever()
        try {
            r.setDataSource(f.absolutePath)
            val durMs = r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLongOrNull() ?: 0L
            val times = if (durMs > 0) listOf(0.15, 0.5, 0.85).map { (durMs * it * 1000).toLong() } else listOf(0L)
            return times.mapNotNull { t ->
                val b = r.getFrameAtTime(t, MediaMetadataRetriever.OPTION_CLOSEST_SYNC) ?: return@mapNotNull null
                val s = max(b.width, b.height)
                if (s <= 640) b else {
                    val k = 640f / s
                    Bitmap.createScaledBitmap(b, (b.width * k).toInt(), (b.height * k).toInt(), true).also { b.recycle() }
                }
            }
        } finally {
            r.release()
        }
    }
}

/** הנושא עם הציון הגבוה ביותר, אם עבר את הסף. */
fun bestTopic(labels: Map<String, Float>, topics: List<Topic>, threshold: Float): Topic? {
    var best: Topic? = null
    var bestScore = 0f
    for (t in topics) {
        val kws = t.keywords.map { it.trim().lowercase() }.toSet()
        val score = labels.filterKeys { it.lowercase() in kws }.values.maxOrNull() ?: 0f
        if (score > bestScore) {
            best = t; bestScore = score
        }
    }
    return if (bestScore >= threshold) best else null
}

/** יעד לקובץ: Pictures/<שורש>/<נושא>/<מקור>/<שם הקובץ>. לעולם לא דורסים קובץ קיים. */
fun destination(destRoot: File, topic: Topic, item: Found, taken: MutableSet<String>): File {
    val dir = File(destRoot, safeName(topic.name) + "/" + safeName(item.source.name))
    return freeName(File(dir, item.file.name), taken).also { taken.add(it.absolutePath) }
}

fun freeName(dest: File, taken: Set<String> = emptySet()): File {
    if (!dest.exists() && dest.absolutePath !in taken) return dest
    val stem = dest.nameWithoutExtension
    val ext = if (dest.extension.isEmpty()) "" else "." + dest.extension
    var n = 1
    while (true) {
        val c = File(dest.parentFile, "$stem ($n)$ext")
        if (!c.exists() && c.absolutePath !in taken) return c
        n++
    }
}

/** העברה ויומן. רק העברה (rename) - שום קובץ לא נמחק. */
class Mover(private val context: Context) {
    private val log = File(context.filesDir, "moves.jsonl")

    data class Result(val moved: Int, val failed: List<String>)

    fun execute(moves: List<Pair<File, File>>): Result {
        val batch = System.currentTimeMillis().toString()
        var moved = 0
        val failed = ArrayList<String>()
        val scan = ArrayList<String>()
        log.appendText("") // ensure exists
        for ((src, planned) in moves) {
            if (!src.exists()) { failed.add("${src.name}: הקובץ כבר לא קיים"); continue }
            val dst = freeName(planned) // ייתכן שמשהו השתנה מאז התוכנית
            dst.parentFile?.mkdirs()
            if (src.renameTo(dst)) {
                log.appendText(JSONObject().put("b", batch).put("s", src.absolutePath).put("d", dst.absolutePath).toString() + "\n")
                scan += src.absolutePath; scan += dst.absolutePath
                moved++
            } else {
                failed.add("${src.name}: ההעברה נכשלה, הקובץ נשאר במקומו")
            }
        }
        rescan(scan)
        return Result(moved, failed)
    }

    private fun entries(): List<Triple<String, String, String>> =
        if (!log.exists()) emptyList() else log.readLines().filter { it.isNotBlank() }.map {
            val o = JSONObject(it); Triple(o.getString("b"), o.getString("s"), o.getString("d"))
        }

    fun lastBatchSize(): Int {
        val e = entries(); if (e.isEmpty()) return 0
        val last = e.last().first
        return e.count { it.first == last }
    }

    /** מחזיר את ההעברה האחרונה למקום. */
    fun undoLast(destRoot: File): Result {
        val e = entries()
        if (e.isEmpty()) return Result(0, emptyList())
        val last = e.last().first
        var restored = 0
        val failed = ArrayList<String>()
        val scan = ArrayList<String>()
        for ((_, s, d) in e.filter { it.first == last }.reversed()) {
            val dst = File(d)
            if (!dst.exists()) { failed.add("${dst.name}: לא נמצא (אולי הוזז ידנית)"); continue }
            val back = freeName(File(s))
            back.parentFile?.mkdirs()
            if (dst.renameTo(back)) {
                restored++
                scan += d; scan += back.absolutePath
                // מסירים רק תיקיות ריקות לגמרי שהאפליקציה יצרה
                var p = dst.parentFile
                while (p != null && p.absolutePath.startsWith(destRoot.absolutePath) && p.list()?.isEmpty() == true) {
                    p.delete(); p = p.parentFile
                }
            } else failed.add("${dst.name}: ההחזרה נכשלה")
        }
        log.writeText(e.filter { it.first != last }.joinToString("") {
            JSONObject().put("b", it.first).put("s", it.second).put("d", it.third).toString() + "\n"
        })
        rescan(scan)
        return Result(restored, failed)
    }

    private fun rescan(paths: List<String>) {
        if (paths.isNotEmpty()) MediaScannerConnection.scanFile(context, paths.toTypedArray(), null, null)
    }
}
