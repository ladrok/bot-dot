package dev.botdot.app.ui

import dev.botdot.app.data.replyFromNotification
import dev.botdot.app.data.answerFromNotification
import dev.botdot.app.data.stackAfterAnswer
import dev.botdot.app.data.ChiefDrafts
import dev.botdot.app.data.Outbox
import dev.botdot.app.data.MESSAGE_KEY
import dev.botdot.app.data.Api
import dev.botdot.app.data.ApiException
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test

/** A reply typed in a notification (#1069): it goes with a message key, and one that did not go waits in its chat's box. */
class NotificationReplyTest {
    private val keys = listOf(MESSAGE_KEY)
    private val server = Api("https://botdot.test")
    private val drafts = ChiefDrafts({ server }) { Unit }

    @Test fun withoutAnAccountAChiefReplyCannotPromiseToRestoreTheText() = runBlocking {
        val unknown = ChiefDrafts({ null }) { Unit }
        val note = replyFromNotification("chief:c7", "Private", keys, unknown) { error("No account to send to") }
        assertEquals("Not sent: can't reach botdot.", note)
        assertNull(unknown.forChat("c7").outbox.take())
    }

    @Test fun aReplyThatWentHasAKeyAndLeavesNothingInTheBox() = runBlocking {
        var key: String? = null
        assertNull(replyFromNotification("bot:shade-ok", "Yes, go on", keys, drafts) { key = it })
        assertNotNull(key)
        assertNull(Outbox.of("bot:shade-ok").take())
    }

    @Test fun aReplyThatFailedWaitsInItsChatsBoxWithTheLineThatSaysWhy() = runBlocking {
        val tried = mutableListOf<String>()
        val note = replyFromNotification("bot:shade-away", "Book the table for 8", keys, drafts) { tried += it; throw ApiException("Can't reach botdot. Is Tailscale on? (timeout)") }
        assertEquals("Not sent: can't reach botdot. Your message is still here.", note)
        assertEquals("Book the table for 8", Outbox.of("bot:shade-away").back?.text)
        assertEquals(note, Outbox.of("bot:shade-away").note)
        // Sent again from the box as it is, it keeps its key: botdot takes it once.
        val again = Outbox.of("bot:shade-away")
        val back = again.take()!!
        var second: String? = null
        assertEquals(true, again.send(back.text, back.attachments, box = true) { second = it })
        assertEquals(tried.single(), second)
    }

    @Test fun aFailedNotificationReplyStaysWithTheChiefConversationItAnswered() = runBlocking {
        replyFromNotification("chief:c7", "Remind me at 5", keys, drafts) { throw ApiException("botdot answered 502", 502) }
        assertNull(drafts.forChat("other").outbox.take())
        assertNull(drafts.forChat(null).outbox.take())
        assertEquals("Remind me at 5", drafts.forChat("c7").outbox.take()?.text)
        replyFromNotification("group:g-shade", "Ship it", keys, drafts) { throw ApiException("botdot answered 502", 502) }
        assertEquals("Ship it", Outbox.of("group:g-shade").take()?.text)
    }

    @Test fun anAnswerTappedInANotificationGoesWithTheMessagesKeyAndLeavesNothingInTheBox() = runBlocking {
        var key: String? = null
        assertNull(answerFromNotification("chief:c-answer", "Yes, run it again", "answer-key-one", keys, drafts) { key = it })
        assertEquals("answer-key-one", key)
        assertNull(drafts.forChat("c-answer").outbox.take())
    }

    @Test fun anAnswerThatDidNotGoSaysWhyAndKeepsTheKeyForTheNextTap() = runBlocking {
        val tried = mutableListOf<String>()
        val note = answerFromNotification("chief:c-away", "No", "ans-fedcba9876543210", keys, drafts) { tried += it; throw ApiException("Can't reach botdot. Is Tailscale on? (timeout)") }
        assertNotNull(note)
        assertNull("an answer is no typed message: nothing waits in the box", drafts.forChat("c-away").outbox.take())
        assertNull(answerFromNotification("chief:c-away", "No", "ans-fedcba9876543210", keys, drafts) { tried += it })
        assertEquals(listOf("ans-fedcba9876543210", "ans-fedcba9876543210"), tried)
    }

    @Test fun anAnswerThatWentStaysOnTheNotificationAsTheOwnersWordAndBotdotTakesItAwayWhenTheChatIsRead() {
        // ADR 300: the phone does not close the notification itself; with an older reply still new the server reads nothing
        // and sends no chat_seen, so the notification stays, without the buttons, and shows what was answered.
        assertEquals("Yes, run it again", stackAfterAnswer("Yes, run it again", notSent = null))
        assertNull("it did not go: the stack is left as it was", stackAfterAnswer("Yes, run it again", notSent = "Can't reach botdot"))
    }
}
