package dev.botdot.app.data

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.async
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.emptyFlow
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.io.Buffer
import kotlinx.io.writeString
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/**
 * Files picked in the iPhone's message box (FilePick, #2636), in each kind of chat: all of them are in the box whichever
 * is up first, Send waits for them, and each lands in the chat it was picked for.
 */
class FilePickTest {
    /** The same few calls of a bot's chat, a group's and the Chief's. */
    private class Chat(val name: String, val picking: () -> FilePick, val files: () -> List<String>, val waits: () -> Boolean, val notice: () -> String?, val send: suspend (String) -> Boolean)

    /** Uploads answer when their gate opens: `a.jpg` may be up after `b.jpg`. A name without a gate is refused. */
    private class Uploads(vararg names: String) {
        val gates = names.associateWith { CompletableDeferred<Unit>() }
        val server = FakeServer { t ->
            val gate = gates[t.file]
            when {
                t.path != "/api/uploads" -> 404 to "{}"
                gate == null -> 413 to """{"error":"Too big"}"""
                else -> { gate.await(); 200 to """{"name":"${t.file}","file":"up/${t.file}","size":3}""" }
            }
        }
        fun up(name: String) = gates.getValue(name).complete(Unit)
    }

    private fun file(name: String) = OutgoingFile(name, 3) { Buffer().apply { writeString("abc") } }

    private fun TestScope.store(api: Api) = Store(backgroundScope, MutableStateFlow(api)).also { runCurrent() }

    private fun TestScope.bot(api: Api, id: String) = BotChat(backgroundScope, api, store(api), emptyFlow(), id)
    private fun TestScope.chief(api: Api) = ChiefDesk(backgroundScope, api, store(api), emptyFlow())

    /** [test]: names this test's chats, whose boxes are kept for as long as the app runs. */
    private fun TestScope.chats(api: Api, test: String): List<Chat> {
        val bot = bot(api, "$test-bot")
        val group = GroupChat(backgroundScope, api, store(api), emptyFlow(), "$test-group")
        val chief = chief(api).also { it.open("c1") }
        return listOf(
            Chat("a bot's", bot::picking, { bot.state.value.files.map { it.name } }, bot::waitsForFiles, { bot.state.value.notice }) { bot.send(it) },
            Chat("a group's", group::picking, { group.state.value.files.map { it.name } }, group::waitsForFiles, { group.state.value.notice }) { group.send(it) },
            Chat("the Chief's", chief::picking, { chief.state.value.files.map { it.name } }, chief::waitsForFiles, { chief.state.value.notice }) { chief.send(it) },
        )
    }

    @Test fun twoFilesPickedAtOnceAreBothInTheBoxWhicheverIsUpFirst() = runTest {
        for (order in listOf(listOf("a.jpg", "b.jpg"), listOf("b.jpg", "a.jpg"))) {
            for (i in 0..2) {
                val uploads = Uploads("a.jpg", "b.jpg")
                val chat = chats(uploads.server.api, "order-${order.first()}")[i]
                val picks = listOf("a.jpg", "b.jpg").map { it to chat.picking() }
                val going = picks.map { (name, pick) -> backgroundScope.async { pick.attach(file(name)) } }
                waitUntil("both are on their way") { uploads.server.posts().size == 2 }
                uploads.up(order[0])
                waitUntil("the first is in ${chat.name} box") { chat.files() == listOf(order[0]) }
                assertTrue(chat.waits(), "${chat.name}: the other is still coming")
                uploads.up(order[1])
                going.forEach { it.await() }
                assertEquals(order, chat.files(), chat.name)
                assertFalse(chat.waits(), "${chat.name}: all are here")
            }
        }
    }

    @Test fun sendWaitsForAFileThePhoneStillFetchesAndForOneOnItsWayUp() = runTest {
        for (i in 0..2) {
            val uploads = Uploads("a.jpg")
            val chat = chats(uploads.server.api, "waits")[i]
            val pick = chat.picking() // picked: the phone still fetches it from iCloud
            assertTrue(chat.waits(), chat.name)
            assertEquals("Wait a moment: the files are still uploading.", chat.notice())
            val going = backgroundScope.async { pick.attach(file("a.jpg")) }
            waitUntil("it is on its way up") { uploads.server.posts().size == 1 }
            assertTrue(chat.waits(), chat.name)
            uploads.up("a.jpg")
            going.await()
            assertFalse(chat.waits(), chat.name)
            assertEquals(listOf("a.jpg"), chat.files(), chat.name)
        }
    }

    @Test fun aFileThatFailedHoldsNoMessageBack() = runTest {
        for (i in 0..2) {
            val chat = chats(Uploads().server.api, "failed")[i]
            chat.picking().attach(file("big.mov"))
            assertEquals("big.mov: Too big", chat.notice(), chat.name)
            assertFalse(chat.waits(), chat.name)
            chat.picking().failed("photo.jpg")
            assertEquals("photo.jpg: Couldn't read that file.", chat.notice(), chat.name)
            assertFalse(chat.waits(), chat.name)
            assertEquals(emptyList(), chat.files(), chat.name)
        }
    }

    @Test fun aFileLandsInTheConversationItWasPickedForAlsoWhenThePhoneFetchedItLater() = runTest {
        val uploads = Uploads("a.jpg")
        val chief = chief(uploads.server.api)
        chief.open("c1")
        val pick = chief.picking()
        chief.open("c2") // before the phone had the file
        assertFalse(chief.waitsForFiles(), "nothing is coming for c2")
        uploads.up("a.jpg")
        pick.attach(file("a.jpg"))
        assertEquals(emptyList(), chief.state.value.files)
        chief.open("c1")
        assertEquals(listOf("a.jpg"), chief.state.value.files.map { it.name })
    }

    @Test fun aFileThatIsUpAfterItsBotsChatWasLeftIsThereWhenItOpensAgain() = runTest {
        val uploads = Uploads("a.jpg")
        val left = bot(uploads.server.api, "left")
        left.start()
        val pick = left.picking()
        val going = backgroundScope.async { pick.attach(file("a.jpg")) }
        left.stop()
        val other = bot(uploads.server.api, "other")
        val again = bot(uploads.server.api, "left").also { it.start() }
        assertTrue(again.waitsForFiles(), "still coming")
        uploads.up("a.jpg")
        going.await()
        waitUntil("it is in the chat opened again") { again.state.value.files.map { it.name } == listOf("a.jpg") }
        assertEquals(emptyList(), other.state.value.files)
        again.stop()
    }
}
