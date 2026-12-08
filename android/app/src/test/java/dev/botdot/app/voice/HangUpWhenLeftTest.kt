package dev.botdot.app.voice

import android.app.Application
import androidx.activity.ComponentActivity
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** A voice conversation ends when its chat leaves the screen, not only when the app goes to the background (ADR 328). */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], application = Application::class)
class HangUpWhenLeftTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()

    @Test fun the_chat_closing_in_the_sheet_hangs_up_while_its_screen_stays_open() {
        var hangUps = 0
        var shown by mutableStateOf(true)
        rule.setContent { if (shown) HangUpWhenLeft { hangUps++ } }
        rule.waitForIdle()
        assertEquals(0, hangUps)
        shown = false // the sheet is closed, or another chat is docked: the activity is still RESUMED
        rule.waitForIdle()
        assertEquals(1, hangUps)
    }

    @Test fun staying_in_the_chat_does_not_hang_up() {
        var hangUps = 0
        var again by mutableStateOf(0)
        rule.setContent { again.let { HangUpWhenLeft { hangUps++ } } } // drawn again with a new lambda
        again++
        rule.waitForIdle()
        assertEquals(0, hangUps)
    }
}
