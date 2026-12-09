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
        assertEquals("a path in a reply is the bot's folder, with a server that has not said otherwise", "server", FileComments.target("/bots/ops/path?path=a.md")!!.root)
        assertNull("a file on the computer takes none", FileComments.target("/bots/ops/path?path=%2Fhome%2Fbox%2Freport.md"))
        assertNull(FileComments.target("/bots/ops/path?path=~%2Freport.md"))
    }

    // ---- the file's real place (#2117): every way of opening it is one place, so one set of comments ----

    private val places = listOf("document-viewer", "file-comments", "file-comments-places")
    private fun takes(src: String, place: FilePlace? = null, features: List<String> = places) = FileComments.takes(features, src, "markdown", rendered = true, page = false, place = place)
    private val inBot = FileComments.Target("ops", "reports/qa.md")
    private val inProject = FileComments.Target("ops", "reports/qa.md", "project", "Web site")

    @Test fun aFileOfTheBotsFolderTakesCommentsFromAChipTheFilesScreenAndAPathInAReply() {
        // A chip in the chat (FileMentionsUi) names the root as the Files routes do.
        val chip = WorkspaceFiles.file("ops", FileMentions.Dir("server", "reports/qa.md").apiRoot, "reports/qa.md")
        // The Files screen (FilesExplorer.opening), and the board's Files tile (fileAt).
        val files = FilesExplorer.opening("ops", WorkspaceFiles.SERVER, WorkspaceEntry("qa.md", "reports/qa.md", "file"), "Ops").src
        val tile = FilesExplorer.fileAt("ops", WorkspaceFiles.SERVER, "reports/qa.md", "Ops").src
        // A path in a reply: the server says where it is.
        val reply = DocumentView.ofPath("ops", "reports/qa.md").src
        assertEquals("/bots/ops/workspace/file?root=server&path=reports%2Fqa.md", chip)
        for (src in listOf(chip, files, tile)) assertEquals(src, inBot, takes(src))
        assertEquals(inBot, takes(reply, FilePlace("server", path = "reports/qa.md")))
        assertEquals("an older server says nothing: the bot's folder", inBot, takes(reply))
        assertEquals("a bare name found in the folder", inBot, takes(DocumentView.ofPath("ops", "qa.md").src, FilePlace("server", path = "reports/qa.md")))
        // One name for one file.
        assertEquals(inBot, takes("/bots/ops/workspace/file?root=server&path=.%2Freports%2Fqa.md"))
    }

    @Test fun aProjectsFileTakesCommentsFromTheSameWaysAndIsAnotherFileThanTheBotsOfTheSameName() {
        val chip = WorkspaceFiles.file("ops", FileMentions.Dir("project", "reports/qa.md", "Web site").apiRoot, "reports/qa.md")
        val files = FilesExplorer.opening("ops", WorkspaceFiles.projectRoot("Web site"), WorkspaceEntry("qa.md", "reports/qa.md", "file"), "Ops").src
        assertEquals("/bots/ops/workspace/file?root=project&project=Web%20site&path=reports%2Fqa.md", chip)
        for (src in listOf(chip, files)) assertEquals(src, inProject, takes(src))
        val reply = DocumentView.ofPath("ops", "/workspace/projects/Web site/reports/qa.md").src
        assertEquals(inProject, takes(reply, FilePlace("project", "Web site", "reports/qa.md")))
        assertEquals(inProject, takes(DocumentView.ofPath("ops", "qa.md").src, FilePlace("project", "Web site", "reports/qa.md")))
        assertTrue(inProject != inBot)
    }

    @Test fun projectFilesUsesTheProjectManagerNamedByTheServer() {
        val src = WorkspaceFiles.file(ProjectFiles.owner("Web site"), WorkspaceFiles.projectRoot("Web site"), "reports/qa.md")
        val features = places + FileComments.PROJECT_FILES
        val view = Api.JSON.decodeFromString(FileView.serializer(), """{"kind":"markdown","place":{"root":"project","project":"Web site","path":"reports/qa.md","commentBot":"ops"}}""")
        assertEquals(inProject.copy(projectFiles = true), takes(src, view.place, features))
        assertNull(takes(src, view.place, places))
        assertNull(takes(src, view.place?.copy(commentBot = null), features))
    }

    @Test fun aFileOnTheComputerTakesNoCommentsFromAnyEntryPoint() {
        val chip = WorkspaceFiles.file("ops", FileMentions.Dir("computer", "reports/qa.md").apiRoot, "reports/qa.md")
        val files = FilesExplorer.opening("ops", WorkspaceFiles.COMPUTER, WorkspaceEntry("qa.md", "reports/qa.md", "file"), "Ops").src
        assertNull(takes(chip))
        assertNull(takes(files))
        assertNull("a path in a reply that is on the computer", takes(DocumentView.ofPath("ops", "notes.md").src, FilePlace("computer")))
        assertNull(takes(DocumentView.ofPath("ops", "/home/box/qa.md").src, FilePlace("computer")))
        assertNull("an older server too", takes(DocumentView.ofPath("ops", "/home/box/qa.md").src))
        assertNull(takes("/bots/ops/workspace/file?root=server&path=%2Fhome%2Fbox%2Fqa.md"))
        assertNull(takes("/bots/ops/workspace/file?root=project&path=qa.md"))
        assertNull("the Chief's own files are no bot's", takes("/chief/workspace/file?root=server&path=qa.md"))
        assertNull("a project's own Files has no bot to answer", takes("/projects/Web/workspace/file?root=project&path=qa.md"))
    }

    @Test fun aWorkspaceAddressNeedsAServerThatKeepsThePlaceAndAnythingElseTheUsualRules() {
        val chip = WorkspaceFiles.file("ops", WorkspaceFiles.SERVER, "reports/qa.md")
        assertNull("an older server knows no workspace address", takes(chip, features = listOf("document-viewer", "file-comments")))
        assertNull(takes(chip, features = listOf("document-viewer", "file-comments-places")))
        assertNull(FileComments.takes(null, chip, "markdown", rendered = true, page = false))
        assertNull(FileComments.takes(places, chip, "markdown", rendered = false, page = false))
        assertNull(FileComments.takes(places, chip, "text", rendered = true, page = false))
        assertNull(FileComments.takes(places, chip, "markdown", rendered = true, page = true))
        assertEquals(inBot, FileComments.takes(listOf("file-comments"), DocumentView.ofPath("ops", "reports/qa.md").src, "markdown", rendered = true, page = false))
    }

    @Test fun theViewSaysWhereAPathInAReplyReallyIs() {
        val v = Api.JSON.decodeFromString(FileView.serializer(), """{"name":"qa.md","kind":"markdown","place":{"root":"project","project":"Web site","path":"reports/qa.md"}}""")
        assertEquals(FilePlace("project", "Web site", "reports/qa.md"), v.place)
        assertNull("an older server", Api.JSON.decodeFromString(FileView.serializer(), """{"name":"qa.md","kind":"markdown"}""").place)
        assertEquals(FilePlace("computer"), Api.JSON.decodeFromString(FileView.serializer(), """{"kind":"markdown","place":{"root":"computer"}}""").place)
    }

    @Test fun aProjectsCommentsAreAskedForAndWrittenByItsPlace() = runBlocking {
        server.enqueue(json("""{"comments":[{"id":"c1","file":"reports/qa.md","root":"project","project":"Web site","quote":"x","text":"t","state":"draft","at":"x"}]}"""))
        val list = api.fileComments("ops", "reports/qa.md", "project", "Web site")
        assertEquals("/api/bots/ops/file-comments?path=reports%2Fqa.md&root=project&project=Web%20site", server.takeRequest().target)
        assertEquals(listOf("project" to "Web site"), list.map { it.root to it.project })
        // The bot's folder is asked as before: no root.
        server.enqueue(json("""{"comments":[]}"""))
        api.fileComments("ops", "reports/qa.md")
        assertEquals("/api/bots/ops/file-comments?path=reports%2Fqa.md", server.takeRequest().target)

        val desk = FileCommentsDesk(this, api, inProject)
        server.enqueue(json("""{"id":"c2","file":"reports/qa.md","root":"project","project":"Web site","quote":"q","text":"Say more","state":"draft","at":"x"}""", 201))
        desk.comment("q")
        desk.typing("Say more")
        desk.save()
        kotlinx.coroutines.yield()
        val post = server.takeRequest()
        assertEquals("/api/bots/ops/file-comments", post.target)
        assertEquals("""{"path":"reports/qa.md","root":"project","project":"Web site","quote":"q","before":"","after":"","text":"Say more"}""", post.body!!.utf8())
        awaitState(desk) { it.drafts.size == 1 }

        server.enqueue(json("""{"discarded":1}"""))
        desk.discard()
        kotlinx.coroutines.yield()
        assertEquals("""{"path":"reports/qa.md","root":"project","project":"Web site"}""", server.takeRequest().body!!.utf8())
        awaitState(desk) { it.drafts.isEmpty() }

        server.enqueue(json("""{"comments":[{"id":"c2","file":"reports/qa.md","root":"project","project":"Web site","quote":"q","text":"Say more","state":"draft","at":"x"}]}"""))
        desk.read()
        server.takeRequest()
        server.enqueue(json("""{"run":{"id":"r"},"comments":[{"id":"c2","file":"reports/qa.md","root":"project","project":"Web site","quote":"q","text":"Say more","state":"sent","at":"x"}]}""", 201))
        desk.send()
        kotlinx.coroutines.yield()
        awaitState(desk) { it.comments.singleOrNull()?.state == "sent" && !it.sending }
        val sent = server.takeRequest()
        assertEquals("/api/bots/ops/file-comments/send", sent.target)
        assertEquals("""{"path":"reports/qa.md","root":"project","project":"Web site"}""", sent.body!!.utf8())
    }

    @Test fun theFeedNamesTheFileByItsPlaceSoOneFilesWordIsNotAnothers() = runBlocking {
        assertTrue(FileComments.names(inBot, "reports/qa.md"))
        assertTrue("no file names every one", FileComments.names(inBot, ""))
        assertTrue(FileComments.names(inBot, "reports/qa.md", "", ""))
        assertFalse("a project's file is not the bot's", FileComments.names(inBot, "reports/qa.md", "project", "Web site"))
        assertFalse(FileComments.names(inProject, "reports/qa.md"))
        assertTrue(FileComments.names(inProject, "reports/qa.md", "project", "Web site"))
        assertFalse(FileComments.names(inProject, "reports/qa.md", "project", "Other"))
        assertFalse(FileComments.names(inBot, "reports/other.md"))
        val saves = FileCommentSaves()
        saves.handle(FeedEvent("1.2", "file_comments", kotlinx.serialization.json.buildJsonObject {
            put("botId", kotlinx.serialization.json.JsonPrimitive("ops")); put("file", kotlinx.serialization.json.JsonPrimitive("reports/qa.md"))
            put("root", kotlinx.serialization.json.JsonPrimitive("project")); put("project", kotlinx.serialization.json.JsonPrimitive("Web site"))
        }))
        assertEquals(FileCommentSave("1.2", "reports/qa.md", "project", "Web site"), saves.value.value["ops"])
        // The desk reads again only for its own file.
        val desk = FileCommentsDesk(this, api, inProject)
        assertFalse("the bot's file of that name: nothing is read", desk.changed("reports/qa.md"))
        assertEquals(0, server.requestCount)
        server.enqueue(json("""{"comments":[]}"""))
        desk.changed("reports/qa.md", "project", "Web site")
        assertEquals("/api/bots/ops/file-comments?path=reports%2Fqa.md&root=project&project=Web%20site", server.takeRequest().target)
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
