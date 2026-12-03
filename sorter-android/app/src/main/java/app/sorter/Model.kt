package app.sorter

import android.content.Context
import android.os.Environment
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.UUID

/** מקור הורדה: שם + תיקיות (יחסית לאחסון הראשי) שבהן האפליקציה שומרת קבצים. */
data class Source(val id: String, val name: String, val dirs: List<String>, val defaultOn: Boolean)

val SOURCES = listOf(
    Source("instagram", "Instagram", listOf("Pictures/Instagram", "Movies/Instagram", "DCIM/Instagram"), true),
    Source("tiktok", "TikTok", listOf("Movies/TikTok", "Pictures/TikTok", "DCIM/TikTok", "DCIM/Camera/TikTok"), true),
    Source("pinterest", "Pinterest", listOf("Pictures/Pinterest", "DCIM/Pinterest", "Download/Pinterest"), true),
    Source("facebook", "Facebook", listOf("Pictures/Facebook", "DCIM/Facebook", "Movies/Facebook", "Pictures/Messenger"), true),
    Source("downloads", "הורדות", listOf("Download"), true),
    Source(
        "whatsapp", "WhatsApp", listOf(
            "Android/media/com.whatsapp/WhatsApp/Media/WhatsApp Images",
            "Android/media/com.whatsapp/WhatsApp/Media/WhatsApp Video",
            "WhatsApp/Media/WhatsApp Images",
            "WhatsApp/Media/WhatsApp Video",
        ), false
    ),
    Source(
        "telegram", "Telegram", listOf(
            "Pictures/Telegram", "Movies/Telegram", "Download/Telegram",
            "Android/media/org.telegram.messenger/Telegram/Telegram Images",
            "Android/media/org.telegram.messenger/Telegram/Telegram Video",
        ), false
    ),
    Source("screenshots", "צילומי מסך", listOf("Pictures/Screenshots", "DCIM/Screenshots"), false),
)

/** נושא = תיקייה. keywords הן תוויות באנגלית של מודל הזיהוי (ML Kit). */
data class Topic(val id: String, val name: String, val keywords: List<String>)

val DEFAULT_TOPICS = listOf(
    Topic(
        "drums", "תופים", listOf(
            // במודל אין תווית "Drum" - אלה התוויות הקרובות ביותר (מוזיקה, הופעות)
            "Musical instrument", "Musical", "Musician", "Concert", "Pop music", "Deejay", "Subwoofer",
        )
    ),
    Topic(
        "food", "אוכל", listOf(
            "Food", "Cuisine", "Meal", "Fast food", "Lunch", "Supper", "Eating", "Bread", "Cake", "Cookie",
            "Pizza", "Sushi", "Bento", "Pie", "Gelato", "Icing", "Cheeseburger", "Hot dog", "Couscous", "Pho",
            "Pasteles", "Vegetable", "Fruit", "Coffee", "Cappuccino", "Juice", "Cookware and bakeware",
            "Tableware", "Cutlery",
        )
    ),
    Topic(
        "design", "עיצוב", listOf(
            "Room", "Bedroom", "Bathroom", "Kitchen", "Couch", "Loveseat", "Chair", "Cushion", "Pillow",
            "Curtain", "Lampshade", "Shelf", "Cabinetry", "Countertop", "Drawer", "Desk", "Tile", "Pattern",
            "Textile", "Poster", "Watercolor paint", "Wall", "Stairs", "Centrepiece", "Flowerpot", "Porcelain",
            "Icon", "Web page",
        )
    ),
)

val IMAGE_EXT = setOf("jpg", "jpeg", "png", "webp", "gif", "heic", "heif", "bmp")
val VIDEO_EXT = setOf("mp4", "mov", "mkv", "webm", "3gp", "m4v")

fun storageRoot(): File = Environment.getExternalStorageDirectory()

/** הגדרות שנשמרות בטלפון. */
class Settings(context: Context) {
    private val prefs = context.getSharedPreferences("settings", Context.MODE_PRIVATE)

    var topics: List<Topic>
        get() {
            val raw = prefs.getString("topics", null) ?: return DEFAULT_TOPICS
            val arr = JSONArray(raw)
            return (0 until arr.length()).map { i ->
                val o = arr.getJSONObject(i)
                val kw = o.getJSONArray("keywords")
                Topic(o.getString("id"), o.getString("name"), (0 until kw.length()).map { kw.getString(it) })
            }
        }
        set(value) {
            val arr = JSONArray()
            value.forEach { t ->
                arr.put(JSONObject().put("id", t.id).put("name", t.name).put("keywords", JSONArray(t.keywords)))
            }
            prefs.edit().putString("topics", arr.toString()).apply()
        }

    var enabledSources: Set<String>
        get() = prefs.getStringSet("sources", null) ?: SOURCES.filter { it.defaultOn }.map { it.id }.toSet()
        set(value) = prefs.edit().putStringSet("sources", value).apply()

    /** ביטחון מינימלי (0-1) כדי לשייך קובץ לנושא. */
    var threshold: Float
        get() = prefs.getFloat("threshold", 0.55f)
        set(value) = prefs.edit().putFloat("threshold", value).apply()

    /** שם תיקיית היעד בתוך Pictures. */
    var rootFolder: String
        get() = prefs.getString("root", "מסודר") ?: "מסודר"
        set(value) = prefs.edit().putString("root", value).apply()

    fun destRoot(): File = File(storageRoot(), "Pictures/" + safeName(rootFolder))

    companion object {
        fun newTopicId() = UUID.randomUUID().toString().take(8)
    }
}

/** שם חוקי לתיקייה. */
fun safeName(s: String): String =
    s.trim().replace(Regex("[\\\\/:*?\"<>|]"), "_").ifBlank { "ללא שם" }
