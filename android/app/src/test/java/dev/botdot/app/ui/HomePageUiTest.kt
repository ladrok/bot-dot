package dev.botdot.app.ui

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
 * Home's page (ADR 283), the parts a botdot server is not needed for: the Board's tiles as large values each with the button
 * that opens the bot that keeps it, the Today tabs with their count, and a line of Activity. The page's data is the app's own
 * store, as for the list.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], application = Application::class, qualifiers = "w1280dp-h800dp")
class HomePageUiTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()

    private val coder = Bot(id = "coder", name = "Coder", color = "#378add")

    @Test fun aTileIsALargeValueWithTheButtonThatOpensTheBotThatKeepsIt() {
        var opened = 0
        val tile = Tile(id = "builds", title = "Open builds", bot = "coder", look = TileLook(short = "3"))
        rule.setContent { HomeTile(tile, "#378add", coder, onOpen = { opened++ }) }
        rule.onNodeWithText("Open builds").assertIsDisplayed()
        rule.onNodeWithText("3").assertIsDisplayed()
        rule.onNodeWithText("Open Coder").assertIsDisplayed()
        rule.onNodeWithTag(HOME_OPEN).performClick()
        assertEquals(1, opened)
    }

    @Test fun aTileOfNoBotIsOpenedInTheChiefsChat() {
        val tile = Tile(id = "weather", title = "Weather", look = TileLook(short = "12°"))
        rule.setContent { HomeTile(tile, "#888780", keeper = null, onOpen = {}) }
        rule.onNodeWithText("Open ${"Chief of Staff"}").assertIsDisplayed()
    }

    @Test fun theTabsAreNeedsYouWithItsCountAndActivityAndOneIsSelected() {
        val picked = mutableListOf<HomeTab>()
        rule.setContent {
            var tab by remember { mutableStateOf(HomeTab.NEEDS) }
            HomeTabs(tab, needs = 3) { picked += it; tab = it }
        }
        rule.onNodeWithTag("$HOME_TAB-needs").assertIsSelected()
        rule.onNodeWithTag("$HOME_TAB-activity").assertIsNotSelected()
        rule.onNodeWithTag(COUNT_HOT, useUnmergedTree = true).onChild().assertTextEquals("3")
        rule.onNodeWithTag("$HOME_TAB-activity").performClick()
        assertEquals(listOf(HomeTab.ACTIVITY), picked)
        rule.onNodeWithTag("$HOME_TAB-activity").assertIsSelected()
        rule.onNodeWithTag("$HOME_TAB-needs").assertIsNotSelected()
    }

    @Test fun noCountIsShownWhileNothingWaits() {
        rule.setContent { HomeTabs(HomeTab.NEEDS, needs = 0) {} }
        rule.onNodeWithTag(COUNT_HOT, useUnmergedTree = true).assertDoesNotExist()
    }

    @Test fun theListsRowAndTheTabCountTheSameThing() {
        // Both are waitingCount: one per card that waits.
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
        var opened = 0
        rule.setContent { var on by remember { mutableStateOf(false) }; HomeTile(switchTile(on), "#378add", coder, onOpen = { opened++ }, onTap = { taps++; on = !on }) }
        rule.onNodeWithTag(HOME_TILE).assertIsOff().assert(SemanticsMatcher.expectValue(SemanticsProperties.Role, Role.Switch))
        rule.onNodeWithTag(HOME_TILE).performClick()
        assertEquals(1, taps)
        rule.onNodeWithTag(HOME_TILE).assertIsOn()
        assertEquals("the button under the tile is the one that opens the bot", 0, opened)
    }

    @Test fun aButtonTileAndAnyOtherTileAreButtonsForTalkBackAndTheKeyboard() {
        var taps = 0
        val button = Tile(id = "bell", kind = "button", title = "Doorbell", look = TileLook(dot = dev.botdot.app.data.TileDot(filled = true, big = true), tap = "act"))
        rule.setContent { HomeTile(button, "#378add", coder, onOpen = {}, onTap = { taps++ }) }
        rule.onNodeWithTag(HOME_TILE).assertHasClickAction().assert(SemanticsMatcher.expectValue(SemanticsProperties.Role, Role.Button)).performClick()
        assertEquals(1, taps)
    }

    @Test fun aTileSaysWhatItWaitsForOrWhatATapJustSaidUnderItsValue() {
        val tile = Tile(id = "lamp", kind = "switch", title = "Lamp", look = TileLook(dot = dev.botdot.app.data.TileDot(filled = false, big = true), tap = "toggle"))
        rule.setContent { Column { HomeTile(tile, "#378add", coder, onOpen = {}, waiting = true); HomeTile(tile.copy(id = "tv"), "#378add", coder, onOpen = {}, said = "Asked Coder") } }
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
