package dev.botdot.app.data

import kotlinx.coroutines.test.runTest
import kotlinx.io.buffered
import kotlinx.io.files.Path
import kotlinx.io.files.SystemFileSystem
import kotlinx.io.writeString
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * Files on the iPhone as Android's (#2350): a selection with its bar, Move, Copy, Share and Delete of several, a whole
 * folder uploaded, a project's place made, its bots changed and deleted, the grid's pictures, and an HTML file rendered.
 */
class FilesStoreTest {
    private val listing = """{"entries":[{"name":"a.txt","path":"a.txt","type":"file","size":3},{"name":"docs","path":"docs","type":"folder","items":2},{"name":"b.png","path":"b.png","type":"file","size":10}],"readOnly":false}"""

    private fun server(also: (Took) -> Pair<Int, String>? = { null }) = FakeServer { t ->
        also(t) ?: when {
            t.path == "/api/version" -> 200 to """{"features":["files-explorer","projects"]}"""
            t.path == "/api/bots" -> 200 to """[{"id":"b1","name":"Ada","computer":"linux"},{"id":"b2","name":"Bo","computer":"linux"}]"""
            t.path == "/api/projects" && t.method == "GET" -> 200 to """{"projects":[{"name":"Website","bots":["b1"]}]}"""
            t.path.endsWith("/files") -> 200 to """{"files":[]}"""
            t.path.endsWith("/workspace") && t.method == "GET" -> 200 to listing
            t.path.endsWith("/workspace/count") -> 200 to """{"files":1,"folders":0}"""
            else -> 200 to "{}"
        }
    }

    private suspend fun read(store: FilesStore): FilesState { store.refresh(); return store.now }

    @Test fun anEntryHeldDownIsPickedAndTheBarOffersWhatEachCan() = runTest {
        val store = FilesStore(server().api, "b1", "Ada", "", "")
        var s = read(store)
        assertFalse(s.selecting)
        store.toggle("a.txt")
        s = store.now
        assertTrue(s.selecting)
        assertEquals(listOf("a.txt"), s.chosen.map { it.path })
        assertTrue(s.bar.download && s.bar.move && s.bar.delete)
        assertEquals("1 selected", s.selectedWords)
        store.selectAll()
        assertEquals(3, store.now.chosen.size, "All: every entry shown")
        store.toggle("a.txt")
        assertEquals(listOf("docs", "b.png"), store.now.chosen.map { it.path })
        store.clearSelection()
        assertFalse(store.now.selecting)
        store.toggle("a.txt")
        store.go(WorkspaceFiles.COMPUTER)
        assertFalse(store.now.selecting, "another place picks nothing")
    }

    @Test fun severalAreDeletedAfterOneQuestionAndOneIsCountedFirst() = runTest {
        val server = server()
        val store = FilesStore(server.api, "b1", "Ada", "", "")
        read(store)
        store.toggle("a.txt"); store.toggle("docs")
        val two = store.now.chosen
        assertEquals(FilesExplorer.deleteManyWords(2), store.deleteWords(two))
        assertEquals(WorkspaceFiles.deleteWords("a.txt", WorkspaceCount(files = 1)), store.deleteWords(two.filter { it.path == "a.txt" }))
        assertEquals("Deleted 2 items", store.delete(two))
        assertEquals(listOf("path=docs", "path=a.txt"), server.posts().filter { it.method == "DELETE" }.map { it.query.substringAfter("&") }, "folders first, as shown")
        assertFalse(store.now.selecting, "the selection is let go")
    }

    @Test fun movingSeveralCarriesEachPicked() = runTest {
        val store = FilesStore(server().api, "b1", "Ada", "", "")
        read(store)
        store.toggle("a.txt"); store.toggle("b.png")
        val desk = store.carry(true, store.now.chosen) {}
        assertEquals("Move 2 items", desk.state.value.title)
    }

    @Test fun aFolderIsUploadedUnderAFreeNameWithItsFoldersMade() = runTest {
        val server = server { t -> if (t.path.endsWith("/workspace/folder")) 200 to """{"path":"Photos (2)"}""" else null }
        val store = FilesStore(server.api, "b1", "Ada", "", "")
        read(store)
        val dir = Path(platform.Foundation.NSTemporaryDirectory(), "files-store-test")
        SystemFileSystem.createDirectories(dir)
        val a = Path(dir, "a.jpg").also { p -> SystemFileSystem.sink(p).buffered().use { it.writeString("a") } }
        val b = Path(dir, "b.jpg").also { p -> SystemFileSystem.sink(p).buffered().use { it.writeString("b") } }
        val said = mutableListOf<String>()
        val done = store.uploadFolder("Photos", listOf(a.toString(), b.toString()), listOf("a.jpg", "b.jpg"), listOf("", "2026"), progress = { said += it })
        assertEquals("Uploaded Photos", done)
        assertEquals(listOf("Uploading Photos: 1 of 2", "Uploading Photos: 2 of 2"), said)
        val posts = server.posts()
        assertTrue("\"free\":true" in posts.first { it.path.endsWith("/folder") }.body, "a taken name becomes another")
        assertEquals(listOf("path=Photos (2)&folders=1", "path=Photos (2)/2026&folders=1"), posts.filter { it.path.endsWith("/upload") }.map { Api.dec(it.query.substringAfter("&")) })
        assertEquals(FilesExplorer.folderTooManyWords("Big"), store.uploadFolder("Big", List(1001) { "x" }, List(1001) { "x" }, List(1001) { "" }, progress = {}))
        SystemFileSystem.delete(a); SystemFileSystem.delete(b); SystemFileSystem.delete(dir)
    }

    @Test fun aProjectIsMadeItsBotsChangedAndDeleted() = runTest {
        val server = server { t ->
            when {
                t.path == "/api/projects" && t.method == "POST" -> 200 to """{"name":"Shop","bots":["b1"]}"""
                t.path == "/api/projects/Shop" && t.method == "PUT" -> 200 to """{"name":"Shop","bots":["b2"]}"""
                else -> null
            }
        }
        val store = FilesStore(server.api, "b1", "Ada", "computer", "")
        var s = read(store)
        assertTrue(s.makesProjects)
        assertEquals(listOf("server", "computer", "project/Website"), s.places)
        assertEquals("Ada", s.members("Website"))
        assertEquals(listOf("b1", "b2"), s.eligible.map { it.id })
        assertEquals(listOf("b1"), s.botsOf("Website"))
        val made = store.makeProject(" Shop ")
        assertEquals("Shop" to listOf("b1"), made.name to made.bots, "the name the server made, and its bots")
        assertEquals("project/Shop", store.now.place, "the new project's place is shown")
        store.setBots("Shop", listOf("b2"))
        assertEquals("computer", store.now.place, "out of it: back on the computer")
        assertEquals("""{"bots":["b2"]}""", server.posts().first { it.method == "PUT" }.body)
        assertEquals(WorkspaceFiles.deleteWords("Shop", WorkspaceCount(files = 1), project = true), store.deleteProjectWords("Shop"))
        store.go("project/Website")
        assertEquals("Deleted Website", store.deleteProject("Website"))
        assertEquals("computer", store.now.place)
        s = store.now
        assertEquals(0, s.keptCount, "nothing kept in mind here")
    }

    @Test fun theGridShowsSmallPicturesAsThemselves() = runTest {
        val store = FilesStore(server().api, "b1", "Ada", "", "")
        val s = read(store)
        assertFalse(s.grid)
        store.setGrid(true)
        assertTrue(store.now.grid)
        assertEquals(WorkspaceFiles.thumb("b1", "server", "b.png"), store.now.thumb(store.now.shown.indexOfFirst { it.name == "b.png" }))
        assertNull(store.now.thumb(store.now.shown.indexOfFirst { it.name == "a.txt" }))
    }

    @Test fun anHtmlFileIsRenderedInItsFrameOrShownAsItsSource() = runTest {
        val frame = "https://sandbox.test/acct1/abc.def/index.html"
        val server = FakeServer { t ->
            if (t.path == "/api/version") 200 to """{"features":["document-viewer","html-preview"]}"""
            else 200 to """{"name":"a.html","kind":"text","text":"<p>hi</p>","truncated":true,"preview":{"frame":"$frame"}}"""
        }
        val viewed = DocumentViewer(server.api, DocumentView.Opening("/files/r1/a.html", "a.html", "", null, null, null)).load()
        assertEquals("rendered", viewed.mode)
        assertEquals(listOf("rendered", "source"), viewed.switches)
        assertEquals(frame, viewed.frame("rendered"))
        assertNull(viewed.frame("source"))
        assertNull(viewed.cutWords("rendered"), "the page is the whole file")
        assertEquals(DocumentView.cutWords(viewed.view!!, false), viewed.cutWords("source"))
        assertEquals("Only what is in this file loads", viewed.frameNote)
        assertFalse(viewed.rendered("rendered"), "not drawn as Markdown")
        val older = FakeServer { t -> if (t.path == "/api/version") 200 to """{"features":["document-viewer"]}""" else 200 to """{"name":"a.html","kind":"text","text":"x","preview":{"frame":"$frame"}}""" }
        val plain = DocumentViewer(older.api, DocumentView.Opening("/files/r1/a.html", "a.html", "", null, null, null)).load()
        assertEquals("source", plain.mode, "an older botdot shows its source")
        assertTrue(plain.switches.isEmpty())
    }

    @Test fun copyTextCopiesWhatIsShown() {
        val v = FileView(name = "p.md", kind = "markdown", text = "# a\n\n:::tile", plain = "a\n\n12 °C")
        val viewed = Viewed(v, DocumentView.Pane.TEXT, null, "p.md", null)
        assertEquals("a\n\n12 °C", viewed.textToCopy("rendered"))
        assertEquals("# a\n\n:::tile", viewed.textToCopy("source"))
    }
}
