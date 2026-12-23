package dev.botdot.app.ui

import dev.botdot.app.data.FailedRows
import dev.botdot.app.data.HomeTab
import android.app.Application
import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.assertHasClickAction
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assert
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertIsNotSelected
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onChild
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import dev.botdot.app.data.Bot
import dev.botdot.app.data.Run
import dev.botdot.app.data.Tile
import dev.botdot.app.data.TileLook
import dev.botdot.app.data.Waiting
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * Home's page (ADR 283), the parts a botdot server is not needed for: the Board's tiles, a run that could not finish, and a line of Activity. The page's data is the app's own
 * store, as for the list.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], application = Application::class, qualifiers = "w1280dp-h800dp")
class HomePageUiTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()

    private val coder = Bot(id = "coder", name = "Coder", color = "#378add")

    @Test fun aTileIsALargeValueWithNoButtonUnderIt() {
        val tile = Tile(id = "builds", title = "Builds", bot = "coder", look = TileLook(short = "3"))
        rule.setContent { HomeTile(tile, "#378add", coder) }
        rule.onNodeWithText("Builds").assertIsDisplayed()
        rule.onNodeWithText("3").assertIsDisplayed()
        rule.onNodeWithText("Open Coder").assertDoesNotExist()
    }

    @Test fun aRunThatCouldNotFinishSaysWhatWentWrongWithDetailsAndTryAgain() {
        val run = Run(id = "r1", botId = "coder", botName = "Coder", status = "error", startedAt = "2026-12-22T09:05:00Z")
        var details = 0
        var again = 0
        rule.setContent { FailedLine(FailedRows.Row(coder, run, "The site said no", true), coder, onDetails = { details++ }, onRetry = { again++ }) }
        rule.onNodeWithTag(FAILED_ROW).assertIsDisplayed()
        rule.onNodeWithText("The site said no").assertIsDisplayed()
        rule.onNodeWithText("Details").performClick()
        rule.onNodeWithText("Try again").performClick()
        assertEquals(listOf(1, 1), listOf(details, again))
    }

    @Test fun aRunTheServerCannotTryAgainHasNoTryAgain() {
        val run = Run(id = "r1", botId = "coder", botName = "Coder", status = "error", startedAt = "2026-12-22T09:05:00Z")
        rule.setContent { FailedLine(FailedRows.Row(coder, run, "The site said no", false), coder, onDetails = {}, onRetry = {}) }
        rule.onNodeWithText("Try again").assertDoesNotExist()
        rule.onNodeWithText("Details").assertIsDisplayed()
    }

    @Test fun theListsRowCountsWhatWaitsAndARunThatCouldNotFinishIsNoWait() {
        // Both are waitingCount: one per card that waits; a failed run is a row of Needs you, not a wait.
        val waiting = listOf(Waiting(color = null, text = "Send 3 reminders"), Waiting(color = "#378add", text = "Install ripgrep"))
        assertEquals(2, waitingCount(waiting))
        assertEquals(0, waitingCount(emptyList()))
    }

    @Test fun theTabTheOwnerLeftOpenComesBackAndAnUnknownOneIsNeedsYou() {
        assertEquals(HomeTab.ACTIVITY, HomeTab.of("activity"))
        assertEquals(HomeTab.NEEDS, HomeTab.of("needs"))
        assertEquals(HomeTab.NEEDS, HomeTab.of(null))
        assertEquals(HomeTab.NEEDS, HomeTab.of("a tab of a newer app"))
    }

    @Test fun aLineOfActivityIsTheBotsHeadWhatItDidAndTheTime() {
        val run = Run(id = "r1", botId = "coder", botName = "Coder", status = "success", result = "Opened a pull request", startedAt = "2026-12-05T09:05:00Z")
        rule.setContent { Column(Modifier.fillMaxSize()) { ActivityLine(run, coder) } }
        rule.onNodeWithTag(ACTIVITY_LINE).assertIsDisplayed()
        rule.onNodeWithText("Coder  Opened a pull request").assertIsDisplayed()
    }

    // ---------- Tiles that act (#1892) ----------

    private fun switchTile(on: Boolean) = Tile(id = "lamp", kind = "switch", title = "Lamp", bot = "coder", look = TileLook(dot = dev.botdot.app.data.TileDot(filled = on, big = true), tap = "toggle"))

    @Test fun aSwitchOnHomeIsASwitchThatSaysWhetherItIsOnAndTapsWhereItStands() {
        var taps = 0
        rule.setContent { var on by remember { mutableStateOf(false) }; HomeTile(switchTile(on), "#378add", coder, onTap = { taps++; on = !on }) }
        rule.onNodeWithTag(HOME_TILE).assertIsOff().assert(SemanticsMatcher.expectValue(SemanticsProperties.Role, Role.Switch))
        rule.onNodeWithTag(HOME_TILE).performClick()
        assertEquals(1, taps)
        rule.onNodeWithTag(HOME_TILE).assertIsOn()
    }

    @Test fun aButtonTileAndAnyOtherTileAreButtonsForTalkBackAndTheKeyboard() {
        var taps = 0
        val button = Tile(id = "bell", kind = "button", title = "Doorbell", look = TileLook(dot = dev.botdot.app.data.TileDot(filled = true, big = true), tap = "act"))
        rule.setContent { HomeTile(button, "#378add", coder, onTap = { taps++ }) }
        rule.onNodeWithTag(HOME_TILE).assertHasClickAction().assert(SemanticsMatcher.expectValue(SemanticsProperties.Role, Role.Button)).performClick()
        assertEquals(1, taps)
    }

    @Test fun aTileSaysWhatItWaitsForOrWhatATapJustSaidUnderItsValue() {
        val tile = Tile(id = "lamp", kind = "switch", title = "Lamp", look = TileLook(dot = dev.botdot.app.data.TileDot(filled = false, big = true), tap = "toggle"))
        rule.setContent { Column { HomeTile(tile, "#378add", coder, waiting = true); HomeTile(tile.copy(id = "tv"), "#378add", coder, said = "Asked Coder") } }
        rule.onNodeWithText("Waiting for your OK").assertIsDisplayed()
        rule.onNodeWithText("Asked Coder").assertIsDisplayed()
    }

    @Test fun aTapOnHomeActsOpensTheBoardOrGoesToNeedsYouAsTheTileSays() {
        val bell = Tile(id = "bell", kind = "button", title = "Doorbell", look = TileLook(tap = "act"))
        val tv = Tile(id = "tv", kind = "switch", title = "TV", confirm = "off", look = TileLook(dot = dev.botdot.app.data.TileDot(filled = true), tap = "toggle"))
        val value = Tile(id = "temp", kind = "value", title = "Temperature", look = TileLook(tap = "refresh"))
        fun tapped(t: Tile, waiting: Boolean = false, asked: Boolean = false): List<String> {
            val seen = mutableListOf<String>()
            homeTap(t, waiting, listOf(coder), onNeeds = { seen += "needs" }, onTile = { seen += "board:$it" }, onAsk = { seen += "ask:$it" }, onSend = { seen += "send:$it" }, asked = asked)
            return seen
        }
        assertEquals("a button runs where it is", listOf("send:null"), tapped(bell))
        assertEquals("a switch that asks first asks", listOf("ask:false"), tapped(tv))
        assertEquals(listOf("send:false"), tapped(tv, asked = true))
        assertEquals("any other tile opens the Board at it", listOf("board:temp"), tapped(value))
        assertEquals("a tile that waits for the OK goes to Needs you", listOf("needs"), tapped(bell, waiting = true))
    }
}
