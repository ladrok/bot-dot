package dev.botdot.app.data

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject

/**
 * Comments on a Markdown file in the iPhone's viewer (#2349), as Android's DocumentViewer has them: offered only where
 * the shared rules take the file, read with it, said to the bot by its name, and read again when the feed says a comment
 * of this file changed; the file too when the bot answered one.
 */
class ViewerCommentsTest {
    private val md = """{"name":"a.md","kind":"markdown","text":"# Plan\n\nOn Friday.","place":{"root":"server","path":"a.md"}}"""

    private fun server(features: String, comments: () -> String = { """{"comments":[]}""" }) = FakeServer { t ->
        when {
            t.path == "/api/version" -> 200 to """{"features":[$features]}"""
            t.path.endsWith("/file-comments") -> 200 to comments()
            else -> 200 to md
        }
    }

    @Test fun aMarkdownFileOfABotsFolderTakesCommentsFromABotdotThatHasThem() = runTest {
        val s = server(""""file-comments","file-comments-places"""")
        val viewer = DocumentViewer(s.api, DocumentView.Opening(DocumentView.pathFile("ops", "a.md"), "a.md", "Scout", "ops"))
        val view = viewer.load().view
        val comments = assertNotNull(viewer.comments(view))
        assertEquals(FileComments.Target("ops", "a.md"), comments.desk.target)
        assertTrue(s.sent().any { it.path == "/api/bots/ops/file-comments" }, "read with the file")
        assertNull(viewer.comments(view?.copy(kind = "text")), "only Markdown")
        assertNull(viewer.comments(null))
        val older = server("")
        val plain = DocumentViewer(older.api, DocumentView.Opening(DocumentView.pathFile("ops", "a.md"), "a.md", "Scout", "ops"))
        assertNull(plain.comments(plain.load().view), "a botdot without comments")
        val page = DocumentViewer(s.api, DocumentView.ofPage("ops", "news", "News", "Scout"))
        assertNull(page.comments(view), "a bot's page takes none")
        comments.close()
    }

    @Test fun theCommentsGoToTheBotThatKeepsTheFile() = runTest {
        val s = server(""""file-comments"""")
        val viewer = DocumentViewer(s.api, DocumentView.Opening(DocumentView.pathFile("ops", "a.md"), "a.md", "Scout", "ops"))
        val comments = assertNotNull(viewer.comments(viewer.load().view))
        assertEquals("Scout", comments.recipient(null), "the one it came from")
        val manager = FileView(kind = "markdown", place = FilePlace("project", "Web", "a.md", commentBot = "pm"))
        assertEquals("Ada", comments.recipient(listOf(Bot("pm", "Ada"), Bot("ops", "Scout")), manager), "a project's file: its manager")
        comments.close()
    }

    @Test fun theFeedSayingTheBotAnsweredReadsTheCommentsAndTheFileAgain() = runTest {
        var done = false
        val s = server(""""file-comments"""") {
            val state = if (done) """"done","reply":"Added","changed":true""" else """"sent""""
            """{"comments":[{"id":"c1","file":"a.md","quote":"On Friday.","text":"t","state":$state,"at":"x"}]}"""
        }
        val viewer = DocumentViewer(s.api, DocumentView.Opening(DocumentView.pathFile("ops", "a.md"), "a.md", "Scout", "ops"))
        val comments = assertNotNull(viewer.comments(viewer.load().view, CoroutineScope(Dispatchers.Default)))
        val saves = FileCommentSaves()
        var edited = 0
        val job = comments.follow(saves) { edited++ }
        done = true
        saves.handle(FeedEvent("1.1", "file_comments", buildJsonObject { put("botId", JsonPrimitive("other")); put("file", JsonPrimitive("a.md")) }))
        saves.handle(FeedEvent("1.2", "file_comments", buildJsonObject { put("botId", JsonPrimitive("ops")); put("file", JsonPrimitive("a.md")) }))
        withContext(Dispatchers.Default) { repeat(300) { if (edited == 0) delay(10) } } // real time: the desk reads on its own scope
        assertEquals(1, edited, "the bot answered: the file was edited")
        assertTrue(FileComments.edited(comments.desk.state.value.comments))
        assertEquals("Scout · " + tr("Edited after your comments"), comments.subtitle("Scout", comments.desk.state.value))
        assertEquals("Scout", comments.subtitle("Scout", FileCommentsState()))
        job.cancel()
        comments.close()
    }
}
