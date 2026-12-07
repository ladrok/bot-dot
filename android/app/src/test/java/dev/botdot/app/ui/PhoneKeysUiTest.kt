package dev.botdot.app.ui

import dev.botdot.app.data.Keypad
import dev.botdot.app.data.without
import dev.botdot.app.data.ListLayout
import android.app.Application
import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.width
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotSelected
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.unit.dp
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import dev.botdot.app.data.Bot
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * A phone's home (#498): the pages are sections of keys, a key's chat is full screen, and a category's heading folds its
 * page. A key is quiet (#636): its head, its name and one dot. The sections and their keys are the app's own; the chats and
 * the Board are stand-ins, as no botdot server runs here. The list of a wide window is [ListPanelUiTest]'s.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], application = Application::class, qualifiers = "w390dp-h800dp")
class PhoneKeysUiTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()

    // A server without groups and without the Board: bots only, on two pages.
    private val bots = listOf(
        Bot(id = "coder", name = "Coder", color = "#378add", group = "Work", order = 1),
        Bot(id = "reviewer", name = "Reviewer", color = "#1d9e75", group = "Work", order = 2),
        Bot(id = "cook", name = "Cook", color = "#e24b4a", group = "Home"),
    )
    private val pages = Keypad.pages(bots, emptyList()) // Home: Cook; Work: Coder, Reviewer
    private fun look(k: Keypad.Key) = (k as Keypad.Key.OfBot).bot.let { KeyLook(it.name, "Ready", it.color) }

    @Test @Config(qualifiers = "w390dp-h800dp")
    fun onAPhoneTappingACategorysHeadingFoldsItsPage() {
        rule.setContent {
            var folded by remember { mutableStateOf(setOf("Work")) } // folded in the list
            KeypadSections(pages, ::look, onKey = {}, onChief = {}, modifier = Modifier.fillMaxSize(), folded = folded,
                onFold = { page -> Keypad.foldName(page)?.let { folded = if (it in folded) folded - it else folded + it } })
        }
        rule.onNodeWithText("Work").assertIsDisplayed()
        rule.onNodeWithText("Coder").assertDoesNotExist()
        rule.onNodeWithText("Cook").assertIsDisplayed()
        rule.onNodeWithText("Work").performClick()
        rule.onNodeWithText("Coder").assertIsDisplayed()
    }

    /** A phone's home, as MainActivity lays it out below 600 dp: the sections are the NavHost's home, and a chat takes the whole screen. */
    @Composable
    private fun Phone() {
        val nav = rememberNavController()
        NavHost(nav, startDestination = "home", modifier = Modifier.fillMaxSize()) {
            composable("home") {
                KeypadSections(pages, ::look, onKey = { k -> nav.navigate("bot/${k.id}") }, onChief = { nav.navigate("chief") }, modifier = Modifier.fillMaxSize()) { Text("The Board") }
            }
            composable("bot/{id}") { e -> Text("The chat of ${e.arguments?.getString("id")}") }
            composable("chief") { Text("The Chief's chat") }
        }
    }

    @Test @Config(qualifiers = "w390dp-h800dp")
    fun onAPhoneThePagesAreSectionsOfKeysUnderTheBoardAndOverTheChiefsMessageBox() {
        rule.setContent { Phone() }
        val board = rule.onNodeWithText("The Board").assertIsDisplayed().getUnclippedBoundsInRoot()
        val home = rule.onNodeWithText("Home").assertIsDisplayed().getUnclippedBoundsInRoot()
        val work = rule.onNodeWithText("Work").assertIsDisplayed().getUnclippedBoundsInRoot()
        val chief = rule.onNodeWithTag(CHIEF_FIELD).assertIsDisplayed().getUnclippedBoundsInRoot()
        assertTrue("the Board, then the pages side by side in order", board.bottom <= home.top && home.right <= work.left && home.top == work.top)
        // A section's keys stand in a row: Coder and Reviewer side by side.
        val coder = rule.onNodeWithText("Coder").assertIsDisplayed().getUnclippedBoundsInRoot()
        val reviewer = rule.onNodeWithText("Reviewer").assertIsDisplayed().getUnclippedBoundsInRoot()
        assertEquals(coder.top, reviewer.top)
        assertTrue(coder.right <= reviewer.left)
        assertTrue("Work's keys under its name", work.bottom <= coder.top)
        assertTrue("then the Chief's field", coder.bottom <= chief.top)
        // No digits and no counts on a phone.
        rule.onAllNodesWithText("1").assertCountEquals(0)
    }

    @Test @Config(qualifiers = "w390dp-h800dp")
    fun onAPhoneAKeyOpensItsChatFullScreenAndBackReturnsToTheSections() {
        rule.setContent { Phone() }
        rule.onNodeWithText("Coder").performClick()
        rule.onNodeWithText("The chat of coder").assertIsDisplayed()
        rule.onNodeWithText("Work").assertDoesNotExist()
        rule.runOnUiThread { rule.activity.onBackPressedDispatcher.onBackPressed() }
        rule.onNodeWithText("Work").assertIsDisplayed()
        rule.onNodeWithText("The chat of coder").assertDoesNotExist()
        rule.onNodeWithTag(CHIEF_FIELD).performClick()
        rule.onNodeWithText("The Chief's chat").assertIsDisplayed()
    }

    @Test @Config(qualifiers = "w411dp-h900dp")
    fun onAPhoneTheKeysAreColumnsOfOneGridAcrossTheWidthAndTheirStatusLinesStandLevel() {
        val names = listOf("Infra Admin", "bot-dot Manager", "Relationship Agent", "QA Tester", "Venice Coder")
        val infra = names.mapIndexed { n, name -> Bot(id = "b$n", name = name, color = "#378add", group = "Infra", order = n + 1) }
        val lone = Bot(id = "lone", name = "Cook", color = "#e24b4a", group = "Home")
        val grid = Keypad.pages(infra + lone, emptyList())
        rule.setContent { KeypadSections(grid, ::look, onKey = {}, onChief = {}, modifier = Modifier.fillMaxSize()) }
        val keys = names.map { rule.onNodeWithText(it).getUnclippedBoundsInRoot() }
        val width = 411.dp
        // Four to a row, all as wide, the row as far from the right edge as from the left.
        val (first, second, third, fourth) = keys
        assertEquals(first.top, fourth.top)
        listOf(second, third, fourth).forEach { assertEquals((first.right - first.left).value, (it.right - it.left).value, 0.5f) }
        assertEquals((first.left).value, (width - fourth.right).value, 4f)
        // The fifth starts the next row, under the first.
        assertTrue(keys[4].top >= first.bottom)
        assertEquals(first.left.value, keys[4].left.value, 0.5f)
        // A name on one line and a name on two: the status lines of a row stand level, and every name is two lines tall.
        val states = rule.onAllNodesWithTag(KEY_STATE, useUnmergedTree = true).fetchSemanticsNodes().map { it.boundsInRoot }
        val firstRow = rule.onNodeWithText("Infra Admin").fetchSemanticsNode().boundsInRoot
        val row = states.filter { it.top > firstRow.top && it.bottom <= firstRow.bottom }
        assertEquals("Infra's first row: four status lines", 4, row.size)
        assertEquals("level", 1, row.map { it.top }.distinct().size)
        val nameHeights = rule.onAllNodesWithTag(KEY_NAME, useUnmergedTree = true).fetchSemanticsNodes().map { it.boundsInRoot.height }
        assertEquals(1, nameHeights.distinct().size)
    }

    @Test @Config(qualifiers = "w411dp-h900dp")
    fun onAPhoneWhatAWorkingBotDoesIsOnItsKeyAndTheKeysFadeOverTheChiefsField() {
        fun status(k: Keypad.Key) = (k as Keypad.Key.OfBot).bot.let {
            if (it.id == "coder") KeyLook(it.name, "Checking the thermostats in every room", it.color, "working", status = Keypad.status(running = true), time = "2 min")
            else KeyLook(it.name, "", it.color, status = Keypad.status())
        }
        rule.setContent { KeypadSections(pages, ::status, onKey = {}, onChief = {}, modifier = Modifier.fillMaxSize()) }
        // Its words whole on the key (how many lines they wrap to is the Play screenshots' to show: this runner measures no fonts).
        rule.onNodeWithText("Checking the thermostats in every room", useUnmergedTree = true).assertIsDisplayed()
        val fade = rule.onNodeWithTag(SECTIONS_FADE).getUnclippedBoundsInRoot()
        val chief = rule.onNodeWithTag(CHIEF_FIELD).getUnclippedBoundsInRoot()
        assertTrue("the fade sits right over the Chief's field", fade.bottom <= chief.top)
    }

    @Test @Config(qualifiers = "w390dp-h800dp")
    fun theCatchUpLineStandsOverTheChiefsFieldAndATapOpensWhatItPointsTo() {
        var opened = 0
        rule.setContent {
            val line = dev.botdot.app.data.CatchUpLine("k1", "Coder waits for your OK", dev.botdot.app.data.CatchUpTarget("needs"))
            KeypadSections(pages, ::look, onKey = {}, onChief = {}, modifier = Modifier.fillMaxSize(), aboveChief = { CatchUpRow(line) { opened++ } })
        }
        rule.onNodeWithTag(CATCH_UP).assertIsDisplayed()
        rule.onNodeWithText("Coder waits for your OK").assertIsDisplayed()
        val line = rule.onNodeWithTag(CATCH_UP).getUnclippedBoundsInRoot()
        val chief = rule.onNodeWithTag(CHIEF_FIELD).getUnclippedBoundsInRoot()
        assertTrue("the line is over the Chief's field", line.bottom <= chief.top)
        rule.onNodeWithTag(CATCH_UP).performClick()
        assertEquals(1, opened)
    }

    @Test @Config(qualifiers = "w390dp-h800dp")
    fun withNoCatchUpLineThereIsNone() {
        rule.setContent { KeypadSections(pages, ::look, onKey = {}, onChief = {}, modifier = Modifier.fillMaxSize()) }
        rule.onAllNodesWithTag(CATCH_UP).assertCountEquals(0)
    }
}
