package dev.botdot.app.ui

import dev.botdot.app.data.Outbox
import dev.botdot.app.data.ChiefDrafts
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.key
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.assertTextEquals
import org.junit.Assert.assertEquals
import android.app.Application
import androidx.activity.ComponentActivity
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.assertWidthIsAtLeast
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.unit.dp
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * Send, the most tapped control in the app, and Stop in its place on an older botdot, are tapped over Android's 48 dp
 * least (#1113), while the circle drawn stays 36 dp.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], application = Application::class, qualifiers = "w400dp-h800dp")
class SendTargetTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()

    @Test fun sendAndStopAreTappedOver48dp() {
        var busy by mutableStateOf(false)
        rule.setContent { Composer("Message", files = null, busy = busy, outbox = Outbox(), onSend = { _, _ -> }, onStop = {}, onError = {}) }
        rule.onNodeWithContentDescription("Send").assertWidthIsAtLeast(48.dp).assertHeightIsAtLeast(48.dp)
        busy = true
        rule.onNodeWithContentDescription("Stop").assertWidthIsAtLeast(48.dp).assertHeightIsAtLeast(48.dp)
    }

    @Test fun removingAPassageKeepsTheWordsAndSwitchingChiefChatsKeepsTheOtherPassage() {
        val drafts = ChiefDrafts({ null }) { Unit }
        val inbox = QuoteBox()
        var id by mutableStateOf("one")
        var sent = ""
        rule.setContent {
            val current = drafts.forChat(id)
            key(current) {
                CompositionLocalProvider(LocalQuote provides inbox) {
                    Composer("Message", files = null, busy = false, outbox = current.outbox,
                        onSend = { text, _ -> sent = text }, onStop = {}, onError = {})
                }
            }
        }
        rule.onNode(hasSetTextAction()).performTextInput("When?")
        rule.runOnIdle { inbox.quote("Ops", "Restart") }
        rule.onNodeWithText("Restart").assertExists()
        rule.runOnIdle { inbox.quote("QA", "Checks") }
        rule.onNodeWithContentDescription("Remove QA from this message").performClick()
        rule.onNode(hasSetTextAction()).assertTextEquals("When?")
        rule.runOnIdle { id = "two" }
        rule.onNodeWithText("Restart").assertDoesNotExist()
        rule.runOnIdle { id = "one" }
        rule.onNodeWithText("Restart").assertExists()
        rule.onNodeWithContentDescription("Send").performClick()
        rule.runOnIdle { assertEquals("When?\n\n> ↩ Ops\n> Restart", sent) }
        rule.onNodeWithText("Restart").assertDoesNotExist()
    }

    @Test fun historyKeepsTheReferenceOutOfTheOwnersWords() {
        rule.setContent { MyBubble("When?\n\n> ↩ Ops\n> Restart") }
        rule.onNodeWithText("When?").assertExists()
        rule.onNodeWithText("Restart", useUnmergedTree = true).assertExists()
        rule.onNodeWithText("Ops", useUnmergedTree = true).assertExists()
    }
}
