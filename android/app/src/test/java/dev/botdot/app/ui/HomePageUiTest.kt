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
import androidx.compose.ui.test.assertIsDisplayed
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
}
