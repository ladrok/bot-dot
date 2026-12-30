package dev.botdot.app.data

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.emptyFlow
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull

/** A bot's chat as both phones keep it (BotChat): what it shows before botdot answered. */
class BotChatTest {
    @Test fun aNewChatShowsNothingYetAndNothingOnItsWay() {
        val scope = TestScope()
        val api = Api("https://hq.example.com")
        val chat = BotChat(scope, api, Store(scope, MutableStateFlow(api)), emptyFlow(), "b1")
        val s = chat.state.value
        assertFalse(s.loaded)
        assertEquals(emptyList(), s.runs)
        assertNull(s.sent)
        assertNull(s.note)
        assertFalse(s.running)
    }

    // Nothing answers: every send fails at once, before botdot could have taken it (no real socket: on the iOS
    // simulator one to a port where nothing listens could hang, #2385). The chat's own reads run in the test's
    // background, cancelled when it ends.
    // Each test its own bot: a chat's Outbox, its picked files included, is kept for as long as the app runs.
    private fun TestScope.offline(botId: String): BotChat {
        val api = unreachableApi()
        return BotChat(backgroundScope, api, Store(backgroundScope, MutableStateFlow(api)), emptyFlow(), botId)
    }

    @Test fun aFailedSendGivesItsFileBackOnce() = runTest {
        val chat = offline("back")
        val file = Attachment("photo.jpeg", "f1")
        chat.pick(file)
        assertFalse(chat.send("Look at this"))
        assertEquals(emptyList(), chat.state.value.files, "the file went with the message")
        assertEquals("Look at this", chat.takeFailed())
        assertEquals(listOf(file), chat.state.value.files)
    }

    @Test fun aFilePickedAfterASendStaysForTheNextMessage() = runTest {
        val chat = offline("later")
        val sent = Attachment("photo.jpeg", "f1")
        val later = Attachment("notes.pdf", "f2")
        chat.pick(sent)
        chat.send("Look at this")
        chat.pick(later)
        assertEquals(listOf(later), chat.state.value.files)
        chat.takeFailed()
        assertEquals(listOf(sent, later), chat.state.value.files, "the message's file in front, the later one kept")
    }

    @Test fun aFileThePhoneCouldNotReadIsSaid() = runTest {
        val chat = offline("unread")
        chat.picking().failed("photo.heic")
        assertEquals("photo.heic: Couldn't read that file.", chat.state.value.notice)
        assertEquals(emptyList(), chat.state.value.files)
        assertFalse(chat.waitsForFiles(), "it holds no message back")
    }
}
