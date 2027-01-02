package dev.botdot.app.ui

import android.app.Application
import androidx.activity.ComponentActivity
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import dev.botdot.app.data.ApiException
import kotlinx.coroutines.CompletableDeferred
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * The Feedback form when Feedback goes to another reader than it named: nothing goes to the new one until the owner said
 * yes to that reader, however often Send is pressed (web: test/feedback-web.test.js).
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], application = Application::class)
class FeedbackDialogUiTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()

    @Test fun theDevelopersGetItOnlyAfterAYes() = moves(named = false, notice = "Not sent yet: Feedback now goes to botdot's developers, and they may publish its text.", yes = "Yes, send it to botdot's developers")

    @Test fun theAdminGetsItOnlyAfterAYes() = moves(named = true, notice = "Not sent yet: Feedback now goes to the admin of this machine.", yes = "Yes, send it to the admin of this machine")

    private fun moves(named: Boolean, notice: String, yes: String) {
        val readers = mutableListOf<Boolean>()
        val heard = mutableListOf<Boolean>()
        val answer = CompletableDeferred<Unit>()
        var open by mutableStateOf(true)
        rule.setContent {
            if (open) FeedbackDialog(developers = named, send = { _, text, developers, _ ->
                assertEquals("Approve does nothing", text)
                readers += developers
                answer.await()
                if (developers == named) throw ApiException("Not sent yet.", 409, said = true, feedbackTo = if (named) "admin" else "developers")
            }, onMoved = { heard += it }, onClose = { open = false })
        }
        rule.onNode(hasSetTextAction()).performTextInput("Approve does nothing")
        val send = rule.onNodeWithText("Send")
        // A double tap: the second before the answer.
        send.performClick()
        send.performClick()
        rule.waitUntil { readers.isNotEmpty() } // the screenshots are read on another thread first
        rule.runOnIdle { assertEquals(listOf(named), readers) }
        answer.complete(Unit)
        rule.waitUntil { heard.isNotEmpty() }
        rule.onNodeWithText(notice).assertIsDisplayed()
        rule.onNode(SemanticsMatcher.expectValue(SemanticsProperties.PaneTitle, notice)).assertExists() // what TalkBack reads
        // And one after it.
        send.assertIsNotEnabled().performClick()
        rule.runOnIdle {
            assertEquals("only the refused one", listOf(named), readers)
            assertEquals(listOf(!named), heard)
            assertTrue(open)
        }
        rule.onNodeWithText("Approve does nothing").assertExists()
        rule.onNodeWithText(yes).performClick()
        send.assertIsEnabled().performClick()
        rule.waitUntil { !open }
        rule.runOnIdle { assertEquals(listOf(named, !named), readers) }
    }
}
