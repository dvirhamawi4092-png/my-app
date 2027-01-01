package app.sorter

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File

class LogicTest {
    @get:Rule val tmp = TemporaryFolder()

    @Test fun picksHighestScoringTopicAboveThreshold() {
        val labels = mapOf("Food" to 0.62f, "Pizza" to 0.91f, "Room" to 0.7f)
        assertEquals("food", bestTopic(labels, DEFAULT_TOPICS, 0.55f)?.id)
    }

    @Test fun matchingIsCaseInsensitive() {
        assertEquals("drums", bestTopic(mapOf("musical INSTRUMENT" to 0.8f), DEFAULT_TOPICS, 0.55f)?.id)
    }

    @Test fun belowThresholdOrUnknownLabelGivesNoTopic() {
        assertNull(bestTopic(mapOf("Pizza" to 0.4f), DEFAULT_TOPICS, 0.55f))
        assertNull(bestTopic(mapOf("Dog" to 0.99f), DEFAULT_TOPICS, 0.55f))
        assertNull(bestTopic(emptyMap(), DEFAULT_TOPICS, 0.55f))
    }

    @Test fun destinationIsTopicThenSourceAndNeverOverwrites() {
        val root = tmp.newFolder("Pictures", "מסודר")
        val src = Found(File(tmp.root, "a.jpg").apply { writeText("x") }, SOURCES.first { it.id == "instagram" })
        val existing = File(root, "אוכל/Instagram/a.jpg").apply { parentFile!!.mkdirs(); writeText("old") }
        val taken = HashSet<String>()
        val food = DEFAULT_TOPICS.first { it.id == "food" }
        val d1 = destination(root, food, src, taken)
        val d2 = destination(root, food, src, taken)
        assertEquals(File(root, "אוכל/Instagram/a (1).jpg"), d1)
        assertEquals(File(root, "אוכל/Instagram/a (2).jpg"), d2)
        assertEquals("old", existing.readText())
    }

    @Test fun safeNameStripsIllegalChars() {
        assertEquals("a_b_c", safeName(" a/b:c "))
        assertEquals("ללא שם", safeName("  "))
    }
}
