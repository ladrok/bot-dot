package dev.botdot.app.data

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.async
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runTest
import kotlinx.io.Buffer
import kotlinx.io.writeString
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

/** #2625: an upload or a delete of Files goes to the place it was started in, says how far it is, and tells whichever screen shows those files when it ends. */
class FilesWorkTest {
    private val file = WorkspaceEntry(name = "a.txt", path = "a.txt")
    private val folder = WorkspaceEntry(name = "docs", path = "docs", type = "folder")
    private val docs = FilesSpot(WorkspaceFiles.COMPUTER, "notes/2026")

    private fun outgoing(name: String) = OutgoingFile(name, 1) { Buffer().apply { writeString("x") } }

    /** A botdot that holds the first request [held] matches, until [go]; [started] once it came. */
    private class Holding(answer: (Took) -> Pair<Int, String> = { 200 to "{}" }, held: (Took) -> Boolean) {
        val started = CompletableDeferred<Unit>()
        val go = CompletableDeferred<Unit>()
        val server = FakeServer { t -> if (held(t) && started.complete(Unit)) go.await(); answer(t) }
    }

    /** What the next work of b1's files to end hands the screen that follows them. */
    private fun TestScope.nextEnd(api: Api): Deferred<FilesWork.Ended> {
        val end = CompletableDeferred<FilesWork.Ended>()
        backgroundScope.launch { FilesWork.follow(api, "b1") { end.complete(it.single()) } }
        return end
    }

    private suspend fun words(api: Api) = FilesWork.words(FilesWork.going.first(), api, "b1")

    @Test fun theQuestionBeforeADeleteNamesThePlace() = runTest {
        val api = FakeServer { 200 to """{"type":"file","files":1,"folders":0}""" }.api
        assertEquals("Delete a.txt? This can't be undone.\n\nComputer / notes / 2026", FilesWork.askDelete(api, "b1", docs, listOf(file)).words)
        assertEquals(FilesExplorer.deleteManyWords(2) + "\n\nWebsite", FilesWork.askDelete(api, "b1", FilesSpot(WorkspaceFiles.projectRoot("Website"), ""), listOf(file, folder)).words)
    }

    @Test fun aDeleteGoesOnWhereItWasAsked() = runTest {
        val b = Holding { it.method == "DELETE" }
        val api = b.server.api
        val done = async { FilesWork.delete(api, "b1", FilesDelete(docs, listOf(file, folder), "")) }
        b.started.await()
        assertEquals("Deleting 1 of 2", words(api), "said on any screen of these files")
        assertNull(FilesWork.words(FilesWork.going.value, api, "b2"), "not on another bot's")
        val end = nextEnd(api)
        b.go.complete(Unit)
        assertEquals("Deleted 2 items", done.await())
        assertEquals(listOf("root=computer&path=a.txt", "root=computer&path=docs"), b.server.posts().map { it.query })
        assertEquals(FilesWork.Ended(api, "b1", docs, "Deleted 2 items"), end.await())
        assertNull(words(api), "and no longer once it ended")
    }

    @Test fun whatDidntGoIsSaidWithWhy() = runTest {
        val api = FakeServer { t -> if (t.query.endsWith("docs")) 500 to """{"error":"Busy."}""" else 200 to "{}" }.api
        assertEquals("docs: Busy.", FilesWork.delete(api, "b1", FilesDelete(docs, listOf(file, folder), "")))
        assertEquals("docs: Busy.", nextEnd(api).await().say, "kept for the next screen of these files")
    }

    @Test fun anUploadGoesOnWhereItWasStarted() = runTest {
        val b = Holding { it.path.endsWith("/upload") }
        val api = b.server.api
        val done = async { FilesWork.upload(api, "b1", docs, 2, listOf("c.txt: gone")) { outgoing("$it.txt") } }
        b.started.await()
        assertEquals("Uploading 1 of 2", words(api))
        b.go.complete(Unit)
        assertEquals("c.txt: gone", done.await())
        assertEquals(List(2) { "root=computer&path=notes/2026" }, b.server.posts().map { Api.dec(it.query) })
    }

    @Test fun aFoldersUploadGoesOnWhereItWasStarted() = runTest {
        val b = Holding({ t -> 200 to if (t.path.endsWith("/folder")) """{"path":"notes/2026/Photos (2)"}""" else "{}" }) { it.path.endsWith("/upload") }
        val api = b.server.api
        val done = async { FilesWork.uploadFolder(api, "b1", docs, "Photos", listOf("", "may")) { outgoing("$it.jpg") } }
        b.started.await()
        assertEquals("Uploading Photos: 1 of 2", words(api))
        b.go.complete(Unit)
        assertEquals("Uploaded Photos", done.await())
        val posts = b.server.posts()
        assertEquals("root=computer", posts[0].query)
        assertEquals(listOf("root=computer&path=notes/2026/Photos (2)&folders=1", "root=computer&path=notes/2026/Photos (2)/may&folders=1"), posts.drop(1).map { Api.dec(it.query) })
    }
}
