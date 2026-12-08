package dev.botdot.app.data

import kotlinx.coroutines.runBlocking
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/**
 * Comments on a bot's file (#2109, ADR 329): only from a server with `file-comments`, for a Markdown file of a bot's own
 * folder shown rendered; the file is cut into paragraphs to place a comment under; the desk keeps drafts, sends them in
 * one message and reads again when the feed says the bot answered.
 */
class FileCommentsTest {
    private lateinit var server: MockWebServer
    private lateinit var api: Api

    @Before fun start() {
        server = MockWebServer()
        server.start()
        api = Api(server.url("/").toString().trimEnd('/'))
    }

    @After fun stop() = server.close()

    private fun json(body: String, code: Int = 200) =
        MockResponse.Builder().code(code).addHeader("Content-Type", "application/json").body(body).build()

    @Test fun onlyAMarkdownFileOfABotsFolderShownRenderedFromAServerThatHasComments() {
        val src = DocumentView.pathFile("ops", "notes/plan 1.md")
        val has = listOf("document-viewer", "file-comments")
        assertEquals(FileComments.Target("ops", "notes/plan 1.md"), FileComments.takes(has, src, "markdown", rendered = true, page = false))
        assertNull(FileComments.takes(has, src, "markdown", rendered = false, page = false))
        assertNull(FileComments.takes(has, src, "markdown", rendered = true, page = true))
        assertNull(FileComments.takes(has, src, "text", rendered = true, page = false))
        assertNull(FileComments.takes(listOf("document-viewer"), src, "markdown", rendered = true, page = false))
        assertNull(FileComments.takes(null, src, "markdown", rendered = true, page = false))
        assertNull(FileComments.takes(has, "/bots/ops/pages/hq", "markdown", rendered = true, page = false))
        assertEquals(FileComments.Target("ops", "a.md"), FileComments.target("/bots/ops/path?path=a.md&view=1"))
        assertNull("a file on the computer takes none", FileComments.target("/bots/ops/path?path=%2Fhome%2Fbox%2Freport.md"))
        assertNull(FileComments.target("/bots/ops/path?path=~%2Freport.md"))
    }

    @Test fun theFileIsCutIntoItsParagraphsAndAPassageIsFoundInTheOneThatShowsIt() {
        val text = "# Plan\n\nWe ship **on Friday**, after the [review](https://x.test/r) is done and signed.\n\n- one\n- two\n\n```\ncode\n\nmore code\n```\n\nLast words."
        val chunks = FileComments.chunks(text)
        assertEquals(listOf("# Plan", "We ship **on Friday**, after the [review](https://x.test/r) is done and signed.", "- one\n- two", "```\ncode\n\nmore code\n```", "Last words."), chunks.map { it.text })
        assertEquals("We ship on Friday, after the review is done and signed.", chunks[1].plain)
        assertEquals("one two", chunks[2].plain)
        assertEquals(1, FileComments.placeOf(chunks, "on  Friday, after"))
        assertEquals(2, FileComments.placeOf(chunks, "two"))
        assertEquals(4, FileComments.placeOf(chunks, "Last words."))
        // A passage across two paragraphs is placed by its first words; one that is gone is nowhere.
        assertEquals(1, FileComments.placeOf(chunks, "We ship on Friday, after the review is done and signed. one two"))
        assertEquals(-1, FileComments.placeOf(chunks, "Not in the file"))
    }

    @Test fun theWordsAroundAPassageComeFromItsParagraph() {
        assertEquals("We ship" to ", after", FileComments.around("We ship on Friday, after", "on Friday"))
        assertEquals("" to "", FileComments.around("We ship", "elsewhere"))
    }

    @Test fun aCommentIsReadAddedChangedAndDeletedThroughTheRoutes() = runBlocking {
        server.enqueue(json("""{"comments":[{"id":"c1","file":"a.md","quote":"x","text":"t","state":"done","at":"2026-12-08T10:00:00Z","reply":"Fixed","changed":false}]}"""))
        val list = api.fileComments("ops", "notes/a b.md")
        assertEquals("/api/bots/ops/file-comments?path=notes%2Fa%20b.md", server.takeRequest().target)
        assertEquals("Fixed", list.single().reply)
        assertFalse(list.single().changed)
        assertFalse(FileComments.edited(list))

        server.enqueue(json("""{"id":"c2","file":"a.md","quote":"q","before":"b","after":"a","text":"Say more","state":"draft","at":"2026-12-08T10:00:00Z"}""", 201))
        val added = api.addFileComment("ops", "a.md", "q", "b", "a", "Say more")
        val post = server.takeRequest()
        assertEquals("POST", post.method)
        assertTrue(post.body!!.utf8().contains(""""quote":"q""""))
        assertEquals("draft", added.state)

        server.enqueue(json("""{"id":"c2","file":"a.md","quote":"q","text":"Better","state":"draft","at":"x"}"""))
        assertEquals("Better", api.editFileComment("ops", "c2", "Better").text)
        assertEquals("PATCH", server.takeRequest().method)

        server.enqueue(json("""{"ok":true}"""))
        api.deleteFileComment("ops", "c2")
        assertEquals("DELETE", server.takeRequest().method)
    }

    @Test fun theDeskKeepsDraftsSendsThemAndReadsAgainWhenTheBotAnswered() = runBlocking {
        val desk = FileCommentsDesk(this, api, FileComments.Target("ops", "a.md"))
        server.enqueue(json("""{"comments":[]}"""))
        desk.read()
        desk.comment("  on   Friday ", "We ship on Friday, after")
        assertEquals(CommentEdit(null, "on Friday", "We ship", ", after"), desk.state.value.editing)
        desk.typing("Say more")

        server.enqueue(json("""{"id":"c1","file":"a.md","quote":"on Friday","text":"Say more","state":"draft","at":"x"}""", 201))
        desk.save()
        kotlinx.coroutines.yield()
        awaitState(desk) { it.drafts.size == 1 }
        assertNull(desk.state.value.editing)

        server.enqueue(json("""{"run":{"id":"r1"},"comments":[{"id":"c1","file":"a.md","quote":"on Friday","text":"Say more","state":"sent","at":"x"}]}""", 201))
        desk.send()
        awaitState(desk) { it.comments.single().state == "sent" && !it.sending }
        assertTrue(desk.state.value.drafts.isEmpty())

        // The feed says a comment changed: the bot answered it, so the file was edited.
        server.enqueue(json("""{"comments":[{"id":"c1","file":"a.md","quote":"on Friday","text":"Say more","state":"done","at":"x","reply":"Added","changed":true}]}"""))
        assertTrue(desk.changed("a.md"))
        assertTrue(FileComments.edited(desk.state.value.comments))
        // Another file's comments are not this one's.
        assertFalse(desk.changed("b.md"))
    }

    private suspend fun awaitState(desk: FileCommentsDesk, ok: (FileCommentsState) -> Boolean) {
        repeat(200) { if (ok(desk.state.value)) return; kotlinx.coroutines.delay(10) }
        assertTrue("the desk's state never came: ${desk.state.value}", ok(desk.state.value))
    }
}
