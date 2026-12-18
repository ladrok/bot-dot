package dev.botdot.app.answerview

import dev.botdot.app.data.fixture
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** One view's Send in its chat (#1628, ADR 265), as the iOS app reads it: open on the newest reply, "Sent: …" or "Not sent" after. */
class ViewSendTest {
    private val views = assertNotNull(AnswerViews.of(fixture("uiCatalog")))

    private fun plan(root: String) = ViewSendPlan((views.validate("""{"alt":"A","root":$root}""") as ViewResult.Drawn).root)

    private val form = plan("""{"type":"stack","children":[{"type":"text-input","label":"Name"},{"type":"number","label":"Budget"}]}""")
    private val buttons = plan("""{"type":"button-group","children":[{"type":"button","label":"Yes"},{"type":"button","label":"No"}]}""")

    @Test fun theNewestRepliesFormIsOpenAndSendsItsLines() {
        val read = form.read(newest = true, mine = emptyList(), posted = null)
        assertTrue(read.open && form.sends && form.acts)
        assertNull(read.line)
        assertEquals("Name: Ada\nBudget: –", form.message(mapOf("0.0" to ViewInputs.typed(form.fields[0].node, "Ada"))))
    }

    @Test fun whatTheChatShowsAfterItIsWhatItSent() {
        val read = buttons.read(newest = true, mine = listOf("Yes"), posted = null)
        assertFalse(read.open)
        assertEquals("Yes", read.said)
        assertEquals("Sent: Yes", read.line)
        assertFalse(buttons.sends, "buttons send themselves")
    }

    @Test fun anOlderViewThatSentNothingSaysSo() {
        val read = form.read(newest = false, mine = listOf("Something else"), posted = null)
        assertFalse(read.open)
        assertEquals("Not sent", read.line)
    }

    @Test fun aPostIsKeptUntilTheChatShowsItThenForgotten() {
        val waiting = buttons.read(newest = true, mine = emptyList(), posted = "No")
        assertEquals("No", waiting.said)
        assertFalse(waiting.forgetsPost, "the chat does not show it yet")
        assertTrue(buttons.read(newest = true, mine = listOf("No"), posted = "No").forgetsPost)
    }

    @Test fun aViewIsNamedByItsReplyAndItsPlace() {
        assertEquals("r1#2", ViewSendPlan.key("r1", 2))
        assertEquals("#0", ViewSendPlan.key(null, 0))
    }

    @Test fun severalQuestionsWaitForEveryChoice() {
        val quiz = plan("""{"type":"stack","children":[{"type":"poll","question":"Where?","options":["Rome","Oslo"]},{"type":"poll","question":"When?","options":["May","June"]}]}""")
        assertTrue(quiz.sends)
        assertFalse(quiz.ready(mapOf("0.0" to ViewInputs.text("Oslo"))))
        assertTrue(quiz.ready(mapOf("0.0" to ViewInputs.text("Oslo"), "0.1" to ViewInputs.text("May"))))
    }
}
