package dev.botdot.app.ui

import android.app.Application
import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.width
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotSelected
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.onChild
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
import dev.botdot.app.data.Group
import dev.botdot.app.data.Keypad
import dev.botdot.app.data.ListLayout
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * The list and the main panel of a wide window (ADR 283): from 840 dp the list stands left of the main panel, which is Home
 * or the chat that is open; a row opens its chat there and stays lit, the Board row and Esc lead back (to Home, to the
 * Chief), digits open the rows that hold them, a heading folds its page, and a row pressed, held and dragged moves with the
 * list's update. The list, its rows and the panes are the app's own; the chats and Home are stand-ins, as no botdot server runs here.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], application = Application::class, qualifiers = "w1280dp-h800dp")
class ListPanelUiTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()

    // A server without the Board: bots only, on two pages.
    private val bots = listOf(
        Bot(id = "coder", name = "Coder", color = "#378add", group = "Work", order = 1),
        Bot(id = "reviewer", name = "Reviewer", color = "#1d9e75", group = "Work", order = 2),
        Bot(id = "cook", name = "Cook", color = "#e24b4a", group = "House"),
    )
    private val pages = Keypad.pages(bots, emptyList()) // House: Cook; Work: Coder, Reviewer
    private fun look(k: Keypad.Key) = (k as Keypad.Key.OfBot).bot.let { KeyLook(it.name, "Ready", it.color) }

    /**
     * The list and the main panel as MainActivity lays them out from 840 dp, with the NavHost of stand-in chats: [onMove] is
     * what a dragged row sends.
     */
    @Composable
    private fun Wide(relay: KeyRelay = KeyRelay(), width: Int = 1280, list: List<Keypad.Page> = pages, onMove: suspend (Keypad.Key, ListLayout.Place) -> Unit = { _, _ -> }, lookOf: (Keypad.Key) -> KeyLook = ::look, catchUp: (@Composable () -> Unit)? = null) {
        val nav = rememberNavController()
        val entry by nav.currentBackStackEntryAsState()
        val route = entry?.destination?.route
        val active = when {
            route == "home" -> BOARD
            route?.startsWith("chief") == true -> CHIEF_ROW
            else -> entry?.arguments?.getString("id")
        }
        var folded by remember { mutableStateOf(setOf<String>()) }
        val open = { k: Keypad.Key -> nav.openBeside("bot/${k.id}") }
        val chief = { nav.openBeside("chief/latest") }
        KeypadKeys(relay, list, keysShown = true, onKey = open, onChief = chief, onSearch = {}, folded = folded)
        Row(Modifier.fillMaxSize()) {
            HomePanes(Keypad.home(width), width, listShown = true, projectPage = false, page = {},
                list = {
                    Box(Modifier.width(320.dp).fillMaxHeight()) {
                        PanelList(list, active, lookOf, folded, onFold = { page -> Keypad.foldName(page)?.let { folded = if (it in folded) folded - it else folded + it } },
                            onKey = open, onMove = onMove, digitsShown = true) {
                            topGroup(active, "Chief of Staff", chiefBusy = false, chiefUnread = 0,
                                onBoard = { nav.popBackStack("home", inclusive = false) }, onChief = chief, catchUp = catchUp)
                        }
                    }
                },
            ) { m ->
                NavHost(nav, startDestination = "home", modifier = m) {
                    composable("home") { Text("The Home page") }
                    composable("bot/{id}") { e -> Text("The chat of ${e.arguments?.getString("id")}") }
                    composable("chief/{id}") { Text("The Chief's chat") }
                }
            }
        }
    }

    @Test @Config(qualifiers = "w840dp-h600dp")
    fun at840TheListAndTheMainPanelShowAndNoKeypad() {
        rule.setContent { Wide(width = 840) }
        // The top group first, then the pages as rows, each under its heading, numbered across the pages.
        val board = rule.onNodeWithTag(NAV_BOARD).assertIsDisplayed().getUnclippedBoundsInRoot()
        rule.onNodeWithText("Needs you").assertDoesNotExist() // Home shows what waits on top: the list has no row of its own for it
        val chief = rule.onNodeWithText("Chief of Staff").assertIsDisplayed().getUnclippedBoundsInRoot()
        val cook = rule.onNodeWithText("Cook").assertIsDisplayed().getUnclippedBoundsInRoot()
        val work = rule.onNodeWithText("Work").assertIsDisplayed().getUnclippedBoundsInRoot()
        val coder = rule.onNodeWithText("Coder").assertIsDisplayed().getUnclippedBoundsInRoot()
        val reviewer = rule.onNodeWithText("Reviewer").assertIsDisplayed().getUnclippedBoundsInRoot()
        assertTrue("Home, the Chief, then the bots' rows", board.bottom <= chief.top && chief.bottom <= cook.top)
        assertTrue("Work's heading over its rows, one row under the other", cook.bottom <= work.top && work.bottom <= coder.top && coder.bottom <= reviewer.top)
        assertEquals("rows are in one column", coder.left, reviewer.left)
        rule.onNodeWithText("3").assertIsDisplayed() // Reviewer, the third row
        // The main panel is Home, to the right of the list; no keypad and no last place.
        val panel = rule.onNodeWithText("The Home page").assertIsDisplayed().getUnclippedBoundsInRoot()
        assertTrue("the panel is right of the list", panel.left >= reviewer.right)
        rule.onNodeWithText("Ask the Chief for a bot").assertDoesNotExist()
        rule.onNodeWithTag(NAV_BOARD).assertIsSelected() // Home is open: the Home row is lit
    }

    @Test @Config(qualifiers = "w700dp-h600dp")
    fun at700TheListBesideTheChatShowsAsBefore() {
        rule.setContent {
            Row(Modifier.fillMaxSize()) {
                HomePanes(Keypad.home(700), 700, listShown = true, projectPage = false, page = {}, list = { Text("The list", Modifier.width(300.dp)) }) { m -> Box(m) { Text("The Chief's chat") } }
            }
        }
        rule.onNodeWithText("The list").assertIsDisplayed()
        rule.onNodeWithText("The Chief's chat").assertIsDisplayed()
    }

    @Test @Config(qualifiers = "w700dp-h600dp")
    fun at700TheOwnerCanHideTheListButFrom840ItIsAlwaysThere() {
        rule.setContent {
            Row(Modifier.fillMaxSize()) {
                HomePanes(Keypad.home(700), 700, listShown = false, projectPage = false, page = {}, list = { Text("The list at 700") }) { m -> Box(m) { Text("The chat") } }
                HomePanes(Keypad.home(900), 900, listShown = false, projectPage = false, page = {}, list = { Text("The list at 900") }) { m -> Box(m) { Text("The main panel") } }
            }
        }
        rule.onNodeWithText("The list at 700").assertDoesNotExist()
        rule.onNodeWithText("The list at 900").assertIsDisplayed()
    }

    @Test @Config(qualifiers = "w1280dp-h800dp")
    fun aProjectsSpaceKeepsItsPageAndItsChatColumnAndHasNoList() {
        rule.setContent {
            Row(Modifier.fillMaxSize()) {
                HomePanes(Keypad.home(1280), 1280, listShown = true, projectPage = true, page = { m -> Box(m) { Text("The project's page") } }, list = { Text("The list") }) { m -> Box(m.testTag("chat-column")) { Text("The project's chat") } }
            }
        }
        val page = rule.onNodeWithText("The project's page").assertIsDisplayed().getUnclippedBoundsInRoot()
        val chat = rule.onNodeWithText("The project's chat").assertIsDisplayed().getUnclippedBoundsInRoot()
        assertTrue("the page, then the chat in its column", page.right <= chat.left)
        assertEquals("the chat's column is what Keypad.chatWidth says", Keypad.chatWidth(1280).toFloat(), rule.onNodeWithTag("chat-column").getUnclippedBoundsInRoot().let { it.right - it.left }.value, 0.5f)
        rule.onNodeWithText("The list").assertDoesNotExist()
    }

    @Test fun aRowOpensItsChatInTheMainPanelAndStaysLitAndTheBoardRowLeadsBackToHome() {
        rule.setContent { Wide() }
        rule.onNodeWithText("Cook").performClick()
        rule.onNodeWithText("The chat of cook").assertIsDisplayed()
        rule.onNodeWithText("The Home page").assertDoesNotExist()
        rule.onNodeWithText("Cook").assertIsSelected()
        rule.onNodeWithTag(NAV_BOARD).assertIsNotSelected()

        // Another row, on another page, takes its place in the panel.
        rule.onNodeWithText("Coder").performClick()
        rule.onNodeWithText("The chat of coder").assertIsDisplayed()
        rule.onNodeWithText("The chat of cook").assertDoesNotExist()
        rule.onNodeWithText("Cook").assertIsNotSelected()

        // The Home row leads back to Home; Back from a chat does too.
        rule.onNodeWithTag(NAV_BOARD).performClick()
        rule.onNodeWithText("The Home page").assertIsDisplayed()
        rule.onNodeWithTag(NAV_BOARD).assertIsSelected()
        rule.onNodeWithText("Reviewer").performClick()
        rule.waitForIdle()
        rule.runOnUiThread { rule.activity.onBackPressedDispatcher.onBackPressed() }
        rule.onNodeWithText("The Home page").assertIsDisplayed()
    }

    @Test fun theCatchUpLineStandsUnderTheChiefRowAndAboveTheBotsAndNothingIsThereWithoutOne() {
        var opened = 0
        rule.setContent { Wide(catchUp = { CatchUpRow(dev.botdot.app.data.CatchUpLine("k1", "Research's report is ready", dev.botdot.app.data.CatchUpTarget("bot", "research"))) { opened++ } }) }
        val chief = rule.onNodeWithTag(NAV_CHIEF).getUnclippedBoundsInRoot()
        val line = rule.onNodeWithTag(CATCH_UP).getUnclippedBoundsInRoot()
        val cook = rule.onNodeWithText("Cook").getUnclippedBoundsInRoot()
        assertTrue("under the Chief's row", chief.bottom <= line.top)
        assertTrue("above the bots' rows", line.bottom <= cook.top)
        rule.onNodeWithTag(CATCH_UP).performClick()
        assertEquals(1, opened)
    }

    @Test fun withNoCatchUpLineTheListHasNone() {
        rule.setContent { Wide() }
        rule.onAllNodesWithTag(CATCH_UP).assertCountEquals(0)
    }

    @Test fun theChiefRowOpensTheChiefInThePanelAndTheHomeRowLeadsBackToHome() {
        rule.setContent { Wide() }
        rule.onNodeWithText("Chief of Staff").performClick()
        rule.onNodeWithText("The Chief's chat").assertIsDisplayed()
        rule.onNodeWithText("Chief of Staff").assertIsSelected()
        rule.onNodeWithTag(NAV_BOARD).assertIsNotSelected()
        rule.onNodeWithTag(NAV_BOARD).performClick()
        rule.onNodeWithText("The Home page").assertIsDisplayed()
        rule.onNodeWithText("Home", useUnmergedTree = true).assertExists() // the top group's row is called Home
    }

    @Test fun aDigitOpensARowAndEscBringsTheChiefBack() {
        val relay = KeyRelay()
        rule.setContent { Wide(relay) }
        // Counted across the pages: 1 is Cook on Home, 3 is Reviewer on Work.
        assertEquals(false, relay.handler!!(Keypad.Press("Tab"), false))
        rule.runOnUiThread { relay.handler!!(Keypad.Press("3"), false) }
        rule.onNodeWithText("The chat of reviewer").assertIsDisplayed()
        rule.onNodeWithText("Reviewer").assertIsSelected()
        // A digit typed into a message box stays there; Esc leaves it for the Chief.
        rule.runOnUiThread { relay.handler!!(Keypad.Press("1"), true) }
        rule.onNodeWithText("The chat of reviewer").assertIsDisplayed()
        rule.runOnUiThread { relay.handler!!(Keypad.Press("Escape"), true) }
        rule.onNodeWithText("The Chief's chat").assertIsDisplayed()
        rule.onNodeWithText("The chat of reviewer").assertDoesNotExist()
        rule.onNodeWithText("Chief of Staff").assertIsSelected()
    }

    @Test fun aRowIsOneLineAndSaysItsStateAtTheEndOnlyWhenItIsNotQuiet() {
        fun status(k: Keypad.Key) = (k as Keypad.Key.OfBot).bot.let {
            when (it.id) {
                "cook" -> KeyLook(it.name, "Dinner at 7", it.color, status = Keypad.status(last = "success"), time = "18:02")
                "coder" -> KeyLook(it.name, "Fixing the build", it.color, "working", status = Keypad.status(running = true), time = "2 min")
                else -> KeyLook(it.name, "Which branch?", it.color, asks = true, status = Keypad.status(needs = true))
            }
        }
        rule.setContent { Wide(lookOf = ::status) }
        // Working and Needs you say so; Done is quiet. No time on its face, no second line.
        rule.onAllNodesWithTag(KEY_STATE, useUnmergedTree = true).assertCountEquals(2)
        rule.onNodeWithText("Done", useUnmergedTree = true).assertDoesNotExist()
        rule.onNodeWithText("Working", useUnmergedTree = true).assertIsDisplayed()
        rule.onAllNodesWithText("Needs you", useUnmergedTree = true).assertCountEquals(1)
        rule.onNodeWithText("18:02").assertDoesNotExist()
        // What it does now is what TalkBack reads, not a line under its name.
        rule.onNodeWithText("Fixing the build", useUnmergedTree = true).assertDoesNotExist()
        rule.onNodeWithContentDescription("Working, 2 min: Fixing the build", useUnmergedTree = true).assertExists()
        // Not what Cook last said, nor what Reviewer asks: the status holds that.
        rule.onNodeWithText("Dinner at 7").assertDoesNotExist()
        rule.onNodeWithText("Which branch?").assertDoesNotExist()
        // One line: the name and its state stand level.
        val name = rule.onNodeWithText("Coder").getUnclippedBoundsInRoot()
        val state = rule.onNodeWithText("Working", useUnmergedTree = true).getUnclippedBoundsInRoot()
        assertEquals(name.top.value, state.top.value, (name.bottom - name.top).value)
    }

    @Test fun anIdleRowSaysNothingOneThatFailedSaysSoAndUnreadIsSaidOnceAsText() {
        fun status(k: Keypad.Key) = (k as Keypad.Key.OfBot).bot.let {
            when (it.id) {
                "cook" -> KeyLook(it.name, "", it.color, status = Keypad.status())
                "coder" -> KeyLook(it.name, "", it.color, status = Keypad.status(last = "error"))
                else -> KeyLook(it.name, "", it.color, unread = 2, status = Keypad.status(unread = 2))
            }
        }
        rule.setContent { Wide(lookOf = ::status) }
        rule.onNodeWithText("Idle", useUnmergedTree = true).assertDoesNotExist()
        rule.onNodeWithText("Couldn't finish", useUnmergedTree = true).assertIsDisplayed()
        rule.onNodeWithText("2 unread", useUnmergedTree = true).assertIsDisplayed()
        rule.onNodeWithContentDescription("New replies", useUnmergedTree = true).assertDoesNotExist() // said once, not as dots in the bot's colour
    }

    @Test fun tappingAHeadingFoldsItsPageAndTheDigitsCountOnlyTheRowsShown() {
        val relay = KeyRelay()
        rule.setContent { Wide(relay) }
        rule.onNodeWithTag(FOLDED_BUSY, useUnmergedTree = true).assertDoesNotExist()
        rule.onNodeWithText("House").performClick() // Home's page, which holds Cook
        rule.onNodeWithText("Cook").assertDoesNotExist()
        rule.onNodeWithText("House").assertIsDisplayed() // its heading stays
        rule.runOnUiThread { relay.handler!!(Keypad.Press("1"), false) }
        rule.onNodeWithText("The chat of coder").assertIsDisplayed() // 1 is the first row shown: Coder on Work
        rule.onNodeWithText("Work").performClick()
        rule.onNodeWithText("Coder").assertDoesNotExist()
        assertEquals(false, relay.handler!!(Keypad.Press("1"), false)) // no row is shown
        rule.onNodeWithText("House").performClick()
        rule.onNodeWithText("Cook").assertIsDisplayed()
    }

    @Test fun aFoldedPageSaysWhenOneOfItsBotsWorks() {
        val working = listOf(bots[0].copy(running = true), bots[1], bots[2])
        val withWork = Keypad.pages(working, emptyList())
        rule.setContent { Wide(list = withWork) }
        rule.onNodeWithText("Work").performClick()
        rule.onNodeWithTag(FOLDED_BUSY, useUnmergedTree = true).assertIsDisplayed()
    }

    @Test fun thePinnedRowsStandRightUnderTheTopGroupWithNoHeading() {
        val pinned = Keypad.pages(listOf(bots[0].copy(pinned = 1), bots[1], bots[2]), emptyList())
        rule.setContent { Wide(list = pinned) }
        val chief = rule.onNodeWithTag(NAV_CHIEF).getUnclippedBoundsInRoot()
        val coder = rule.onNodeWithText("Coder").getUnclippedBoundsInRoot()
        val home = rule.onNodeWithText("House").getUnclippedBoundsInRoot()
        assertTrue("Coder, pinned, is the first row under the top group", chief.bottom <= coder.top && coder.bottom <= home.top)
        rule.onNodeWithText("Pinned").assertDoesNotExist()
    }

    /** Presses and holds the row [name], drags it onto the node with the text [onto] and lets go, as a finger would. */
    private fun drag(name: String, onto: String) {
        val from = rule.onNodeWithText(name).fetchSemanticsNode().boundsInRoot
        val to = rule.onNodeWithText(onto).fetchSemanticsNode().boundsInRoot
        rule.onNodeWithText(name).performTouchInput {
            down(center)
            advanceEventTime(viewConfiguration.longPressTimeoutMillis + 100)
            val end = to.center - from.topLeft
            for (step in 1..10) moveTo(center + (end - center) * (step / 10f))
            up()
        }
        rule.waitForIdle()
    }

    private fun sent(k: Keypad.Key, place: ListLayout.Place) = "${k.id} ${ListLayout.change(place, group = k is Keypad.Key.OfGroup, pinned = k.pinned)}"

    @Test fun aRowDraggedOntoAnotherRowSendsTheListsUpdateAndOpensNoChat() {
        val moves = mutableListOf<String>()
        rule.setContent { Wide(onMove = { k, p -> moves += sent(k, p) }) }
        drag("Reviewer", onto = "Cook")
        assertEquals("a row of another page: its place there", 1, moves.size)
        assertTrue(moves.last().startsWith("reviewer {\"group\":\"House\""))
        rule.onNodeWithText("The Home page").assertIsDisplayed() // and no chat was opened
    }

    @Test fun aRowWhoseSaveChangedNothingGoesBackWhereItWas() {
        rule.setContent { Wide(onMove = { _, _ -> }) } // the save failed: the same pages again
        val before = rule.onNodeWithText("Reviewer").fetchSemanticsNode().boundsInRoot
        drag("Reviewer", onto = "Cook")
        assertEquals(before, rule.onNodeWithText("Reviewer").fetchSemanticsNode().boundsInRoot)
    }

    // Where a dragged row landed is a pure rule: the page it stands under and its place there.
    private fun landing(order: List<String>, id: String, folded: Set<String> = emptySet()) = landing(order, id, pages, folded)

    @Test fun aRowLandsUnderTheHeadingAboveItAtItsPlaceThere() {
        // pages: 0 Home [cook], 1 Work [coder, reviewer]
        assertNull("where it was", landing(listOf("page:0", "cook", "page:1", "coder", "reviewer"), "reviewer"))
        assertEquals(ListLayout.Place.In("Work", 1), landing(listOf("page:0", "cook", "page:1", "reviewer", "coder"), "reviewer"))
        assertEquals("under Home's heading, first there", ListLayout.Place.In("House", 1), landing(listOf("page:0", "reviewer", "cook", "page:1", "coder"), "reviewer"))
        assertEquals("after Cook", ListLayout.Place.In("House", 2), landing(listOf("page:0", "cook", "reviewer", "page:1", "coder"), "reviewer"))
    }

    @Test fun aRowLeftUnderAFoldedHeadingGoesLastThere() {
        // Home is folded, so the list shows none of its rows: a row left under its heading is last there, after Cook.
        assertEquals(ListLayout.Place.In("House", 2), landing(listOf("page:0", "reviewer", "page:1", "coder"), "reviewer", folded = setOf("House")))
    }

    @Test fun aGroupsRowMovesLikeABotsAndPinnedRowsAreOneOrder() {
        val team = Group(id = "g1", name = "Growth Team", membersValue = JsonArray(listOf(JsonPrimitive("coder"), JsonPrimitive("reviewer"))), pinned = 2)
        val withTeam = Keypad.pages(listOf(bots[0].copy(pinned = 1), bots[1], bots[2]), listOf(team), shared = true)
        // Pinned: Coder, Growth Team; Home: Cook; Work: Reviewer.
        assertEquals(listOf("Pinned", "House", "Work"), withTeam.map { it.name })
        val order = listOf("page:0", "group:g1", "coder", "page:1", "cook", "page:2", "reviewer")
        assertEquals("above Coder on the Pinned page: first", ListLayout.Place.Pinned(1), landing(order, "group:g1", withTeam, emptySet()))
    }
}
