package dev.botdot.app.data

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.async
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

    private fun server(also: suspend (Took) -> Pair<Int, String>? = { null }) = FakeServer { t ->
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
        val ask = store.askDelete(two)
        assertEquals(FilesExplorer.deleteManyWords(2) + "\n\nOn botdot", ask.words)
        assertEquals(WorkspaceFiles.deleteWords("a.txt", WorkspaceCount(files = 1)) + "\n\nOn botdot", store.askDelete(two.filter { it.path == "a.txt" }).words)
        assertEquals("Deleted 2 items", store.delete(ask))
        assertEquals(listOf("path=docs", "path=a.txt"), server.posts().filter { it.method == "DELETE" }.map { it.query.substringAfter("&") }, "folders first, as shown")
        assertFalse(store.now.selecting, "the selection is let go")
    }

    /** #2625: each request of a delete names the place it was asked in, and the place opened meanwhile is left alone. */
    @Test fun aDeleteGoesOnInItsPlaceThoughAnotherIsOpened() = runTest {
        val started = CompletableDeferred<Unit>(); val go = CompletableDeferred<Unit>()
        val server = server { t -> if (t.method == "DELETE" && started.complete(Unit)) go.await(); null }
        val store = FilesStore(server.api, "b1", "Ada", "computer", "")
        read(store)
        store.toggle("a.txt"); store.toggle("docs")
        val ask = store.askDelete(store.now.chosen)
        val done = async { store.delete(ask) }
        started.await()
        store.go(WorkspaceFiles.SERVER)
        read(store)
        store.toggle("b.png")
        go.complete(Unit)
        assertEquals("Deleted 2 items", done.await())
        assertEquals(listOf("root=computer&path=docs", "root=computer&path=a.txt"), server.posts().filter { it.method == "DELETE" }.map { it.query })
        assertEquals(setOf("b.png"), store.now.selected, "its selection stays")
        store.close()
    }

    /** #2625: files picked for one folder go there, though another place is opened before the first is up. */
    @Test fun anUploadGoesOnInItsPlaceThoughAnotherIsOpened() = runTest {
        val started = CompletableDeferred<Unit>(); val go = CompletableDeferred<Unit>()
        val server = server { t -> if (t.path.endsWith("/upload") && started.complete(Unit)) go.await(); null }
        val store = FilesStore(server.api, "b1", "Ada", "computer", "docs")
        read(store)
        val file = Path(platform.Foundation.NSTemporaryDirectory(), "files-store-spot.txt")
        SystemFileSystem.sink(file).buffered().use { it.writeString("a") }
        val at = store.spot
        val done = async { store.upload(at, listOf("$file", "$file"), listOf("a.txt", "b.txt"), emptyList()) }
        started.await()
        store.go(WorkspaceFiles.SERVER)
        go.complete(Unit)
        assertEquals("", done.await())
        assertEquals(List(2) { "root=computer&path=docs" }, server.posts().filter { it.path.endsWith("/upload") }.map { it.query })
        SystemFileSystem.delete(file)
        store.close()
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
        val done = store.uploadFolder(store.spot, "Photos", listOf(a.toString(), b.toString()), listOf("a.jpg", "b.jpg"), listOf("", "2026"))
        assertEquals("Uploaded Photos", done)
        val posts = server.posts()
        assertTrue("\"free\":true" in posts.first { it.path.endsWith("/folder") }.body, "a taken name becomes another")
        assertEquals(listOf("path=Photos (2)&folders=1", "path=Photos (2)/2026&folders=1"), posts.filter { it.path.endsWith("/upload") }.map { Api.dec(it.query.substringAfter("&")) })
        assertEquals(FilesExplorer.folderTooManyWords("Big"), store.uploadFolder(store.spot, "Big", List(1001) { "x" }, List(1001) { "x" }, List(1001) { "" }))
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
