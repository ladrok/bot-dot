package dev.botdot.app.ui

import android.app.Application
import androidx.activity.ComponentActivity
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertIsNotSelected
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** The list's "Waiting on me" (#2074): All or Waiting on me with how many wait, and what it says when nothing waits. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], application = Application::class)
class WaitingSwitchUiTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()

    @Test fun theSwitchSaysWhichIsOnCountsWhatWaitsAndTurns() {
        var kept = false
        rule.setContent {
            var on by remember { mutableStateOf(false) }
            WaitingSwitch(on, 4) { on = it; kept = it }
        }
        rule.onNodeWithText("All").assertIsSelected()
        rule.onNodeWithText("4").assertExists()
        rule.onNodeWithText("Waiting on me").performClick()
        assertEquals(true, kept)
        rule.onNodeWithText("All").assertIsNotSelected()
    }

    @Test fun nothingWaitingSaysSoAndShowAllTurnsItOff() {
        var all = 0
        rule.setContent { NothingWaits { all++ } }
        rule.onNodeWithText("No bot waits on you.").assertExists()
        rule.onNodeWithText("Show all").performClick()
        assertEquals(1, all)
    }
}
