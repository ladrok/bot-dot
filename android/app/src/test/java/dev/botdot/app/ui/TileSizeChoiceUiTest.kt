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
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** The four sizes in a Board tile's change sheet (#2053, ADR 323): the web page's words, the tile's own one on, a tap picks. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], application = Application::class)
class TileSizeChoiceUiTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()

    @Test fun theTilesSizeIsOnAndATapPicksAnother() {
        val picked = mutableListOf<String>()
        rule.setContent {
            var now by remember { mutableStateOf("wide") }
            TileSizeChoice(now) { now = it; picked += it }
        }
        rule.onNodeWithContentDescription("Size").assertExists()
        rule.onNodeWithText("Wide").assertIsSelected()
        rule.onNodeWithText("Small").assertIsNotSelected()
        rule.onNodeWithText("Full width").performClick()
        rule.onNodeWithText("Full width").assertIsSelected()
        rule.onNodeWithText("Wide").assertIsNotSelected()
        rule.onNodeWithText("Big").performClick()
        assertEquals(listOf("row", "big"), picked)
    }
}
