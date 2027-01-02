package dev.botdot.app.ui

import android.app.Application
import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Column
import androidx.compose.material3.Text
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import dev.botdot.app.data.AiNotice
import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** The AI notice as Android shows it (AiNoticeDialog), and that what is sent from a notification does not go round it. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], application = Application::class, qualifiers = "w360dp-h640dp", fontScale = 2f)
class AiNoticeDialogTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()

    @Test fun theNoticeHasItsFactsAndTwoAnswersAlsoOnASmallPhoneWithLargeText() {
        val said = mutableListOf<String>()
        rule.setContent { BotDotTheme { Column { Text("Chats"); AiNoticeDialog(onContinue = { said += "continue" }, onLater = { said += "later" }) } } }
        rule.onNodeWithText(AiNotice.text).assertIsDisplayed()
        rule.onNodeWithText("Continue").assertIsDisplayed().performClick()
        rule.onNodeWithText("Not now").assertIsDisplayed().performClick()
        assertEquals(listOf("continue", "later"), said)
    }

    @Test fun everySendOfTheAppPassesTheNotice() {
        val src = File("src/main/java/dev/botdot/app").takeIf { it.exists() } ?: File("android/app/src/main/java/dev/botdot/app")
        assertTrue("the app's one connection asks first", File(src, "BotDotApp.kt").readText().contains("Api(it, session).apply { consent = aiConsent::ask }"))
        val receivers = File(src, "feed/Receivers.kt").readText()
        for (send in listOf("PushNotices.reply(", "PushNotices.sendAnswer(", "PushNotices.answer("))
            assertTrue("$send after the check", Regex("""aiConsent\.mustBeAccepted\(\)[^\n]*\n\s*""" + Regex.escape(send)).containsMatchIn(receivers))
    }
}
