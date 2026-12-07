package dev.botdot.app.ui

import android.app.Application
import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import dev.botdot.app.data.ProjectUpdateCard
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * A project update drawn as a card of the block kit (#1755; web: test/project-update-card-web.test.js): folded to its head
 * and pills at first, then, unfolded, only the sections that have something, in the design's order, with the faint line for
 * the rest. The data it is read from is [dev.botdot.app.data.ProjectUpdateCardTest].
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], application = Application::class, qualifiers = "w411dp-h891dp")
class ProjectUpdateCardUiTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()

    private val busy = """{"project":{"id":"p1","name":"Qwotz Development"},"since":"2026-11-24T09:00:00.000Z","summary":"1 needs you, 1 blocker, 2 done, 2 in progress",
        "pills":[{"level":"warn","text":"1 needs you"},{"level":"err","text":"1 blocker"},{"level":"ok","text":"2 done"},{"level":"info","text":"2 in progress"}],
        "needs":[{"botId":"qa","cardId":"ask9","name":"QA Tester","text":"May I sign in to staging?"}],
        "blockers":[{"botId":"infra","runId":"r5","name":"Infra Admin","text":"No access to OVH"}],
        "goals":[{"id":"v1","name":"Version 1.0","value":"4","of":"of 6 steps","ratio":0.6667,"level":"ok"}],
        "done":[{"id":"a","text":"Groq removed"},{"id":"b","text":"QA tests written up"}],"decisions":[{"id":"d1","text":"Mail goes through Brevo"}],
        "work":[{"botId":"infra","name":"Infra Admin","text":"Plan the **database** copy","state":"working"},{"name":"Mail","text":"Decide on Brevo","state":"planned"}],
        "replies":[{"botId":"qa","runId":"r9","name":"QA Tester","text":"Three new issues","at":"2026-11-25T08:41:00.000Z"}]}"""
    private val quiet = """{"project":{"id":"p1","name":"Qwotz Development"},"since":"","summary":"Nothing needs you",
        "pills":[{"level":"ok","text":"Nothing needs you"},{"level":"ok","text":"No blockers"}],"needs":[],"blockers":[],"goals":[],"done":[],"decisions":[],"work":[],"replies":[],
        "quiet":"Nothing marked done, no goal figures, no new decisions, nothing in progress, no new replies or reports."}"""
    private fun card(s: String) = ProjectUpdateCard.of(Json.parseToJsonElement(s))!!
    private val opened = mutableListOf<String>()
    private val projects = mutableListOf<String>()
    private fun show(c: ProjectUpdateCard, key: String = "k1") = rule.setContent {
        CompositionLocalProvider(LocalProjectUpdateWays provides ProjectUpdateWays(null, { opened += it }, { projects += it })) { Column { ProjectUpdateCardUi(c, key) } }
    }

    @Test fun theCardStartsFoldedToItsHeadAndPills() {
        show(card(busy))
        rule.onNodeWithText("Qwotz Development").assertExists()
        rule.onNodeWithText("1 needs you").assertExists()
        rule.onNodeWithText("1 blocker").assertExists()
        rule.onNodeWithText("2 in progress").assertExists()
        rule.onAllNodesWithText("May I sign in to staging?").assertCountEquals(0)
        rule.onAllNodesWithText("Needs you").assertCountEquals(0)
    }

    @Test fun aTapUnfoldsTheSectionsInTheDesignsOrderAndAnotherFoldsThem() {
        show(card(busy))
        rule.onNodeWithText("Qwotz Development").performClick()
        for (t in listOf("Needs you", "May I sign in to staging?", "QA Tester asks", "Blockers", "Infra Admin failed", "Goals", "Version 1.0", "of 6 steps", "Done", "Groq removed", "In progress", "Working", "To-do", "Decisions", "Mail goes through Brevo", "Latest replies"))
            rule.onNodeWithText(t).assertExists()
        rule.onNodeWithText("Qwotz Development").performClick()
        rule.onAllNodesWithText("Needs you").assertCountEquals(0)
    }

    @Test fun theButtonsOpenTheCardTheChatAndTheBoard() {
        show(card(busy))
        rule.onNodeWithText("Qwotz Development").performClick()
        rule.onNodeWithText("Open card").performClick()
        rule.onNodeWithText("Open chat").performClick()
        rule.onNodeWithText("Board").performClick()
        assertEquals(listOf("needs", "bot/infra"), opened)
        assertEquals(listOf("p1"), projects)
    }

    // A row that points to the chat the card is drawn in has no chat to open: its button reads Reply and asks the chat for its
    // newest message and its message box (ChatHere); a row for another chat opens it as before.
    private fun showIn(route: String, c: ProjectUpdateCard = card(busy.replace("\"cardId\":\"ask9\",", ""))): ChatHere {
        val here = ChatHere(route)
        rule.setContent {
            CompositionLocalProvider(LocalChatHere provides here, LocalProjectUpdateWays provides ProjectUpdateWays(null, { opened += it }, { projects += it })) { Column { ProjectUpdateCardUi(c, "k1") } }
        }
        rule.onNodeWithText("Qwotz Development").performClick() // unfolds
        return here
    }

    @Test fun inTheChatItPointsToOpenChatReadsReplyAndGoesToTheNewestMessage() {
        opened.clear()
        val here = showIn("bot/qa")
        rule.onAllNodesWithText("Open chat").assertCountEquals(1) // Infra Admin's blocker is another chat
        rule.onNodeWithText("Reply").performClick()
        assertEquals(1, here.asked)
        assertEquals("not the chat that is open already", emptyList<String>(), opened)
        rule.onNodeWithText("Open chat").performClick()
        assertEquals(listOf("bot/infra"), opened)
        assertEquals(1, here.asked)
    }

    @Test fun aRowOfTheChatItIsDrawnInTakesTheOwnerToItsEndToo() {
        opened.clear()
        val rows = card("""{"project":{"id":"p1","name":"Qwotz Development"},"since":"","summary":"2 in progress","pills":[],"needs":[],"blockers":[],"goals":[],"done":[],"decisions":[],
            "work":[{"botId":"infra","name":"Infra Admin","text":"Plan the copy","state":"working"}],"replies":[{"botId":"qa","runId":"r9","name":"QA Tester","text":"Three new issues"}]}""")
        val here = showIn("bot/infra", rows)
        rule.onNodeWithText("Plan the copy").performClick() // the In progress row of Infra Admin: the chat it is drawn in
        assertEquals(1, here.asked)
        assertEquals(emptyList<String>(), opened)
        rule.onNodeWithText("Three new issues").performClick() // the Latest replies row of QA Tester: another chat
        assertEquals(listOf("bot/qa"), opened)
        assertEquals(1, here.asked)
    }

    @Test fun anUpdateDrawnOutsideAChatKeepsItsOpenChatButtons() {
        opened.clear()
        show(card(busy.replace("\"cardId\":\"ask9\",", "")))
        rule.onNodeWithText("Qwotz Development").performClick()
        rule.onAllNodesWithText("Reply").assertCountEquals(0)
        rule.onAllNodesWithText("Open chat").assertCountEquals(2)
    }

    @Test fun anUpdateWithNothingInItsSectionsIsOneLineUnderItsPills() {
        show(card(quiet))
        rule.onNodeWithText("Nothing needs you").assertExists()
        rule.onNodeWithText("No blockers").assertExists()
        rule.onNodeWithText("Qwotz Development").performClick()
        rule.onNodeWithText("Nothing marked done", substring = true).assertExists()
    }

    @Test fun aBlockerWithNowhereToGoHasNoButtonAndTheNotesStandAtTheFoot() {
        show(card(busy.replace("\"blockers\":[{\"botId\":\"infra\",\"runId\":\"r5\",\"name\":\"Infra Admin\",\"text\":\"No access to OVH\"}]", "\"notes\":[\"No new recorded team report: Ops.\"],\"blockers\":[{\"name\":\"Members\",\"text\":\"HubSpot is not connected\"}]")))
        rule.onNodeWithText("Qwotz Development").performClick()
        rule.onNodeWithText("Members failed").assertExists()
        rule.onAllNodesWithText("Open chat").assertCountEquals(0)
        rule.onNodeWithText("No new recorded team report: Ops.").assertExists()
    }

    @Test fun aQuestionWithNoCardIsOpenChatAndOpensItsChat() {
        opened.clear()
        show(card(busy.replace("\"cardId\":\"ask9\",", "")))
        rule.onNodeWithText("Qwotz Development").performClick()
        rule.onAllNodesWithText("Open card").assertCountEquals(0)
        rule.onAllNodesWithText("Open chat").assertCountEquals(2)
        rule.onAllNodesWithText("Open chat")[0].performClick()
        assertEquals(listOf("bot/qa"), opened)
    }

    @Test fun nothingABotWroteBecomesMarkup() {
        val evil = card(busy.replace("Plan the **database** copy", "<img src=x onerror=alert(1)> **bold**"))
        show(evil)
        rule.onNodeWithText("Qwotz Development").performClick()
        rule.onNodeWithText("<img src=x onerror=alert(1)> bold", substring = true).assertExists()
    }

    // A Needs you row follows its card (#1810): while it waits, Open card opens that card's chat; once it does not, the row is
    // faded, says so and has no button. A row without a card is unchanged.
    private fun showWith(c: ProjectUpdateCard, cards: Map<String, String>?) {
        rule.setContent {
            CompositionLocalProvider(LocalProjectUpdateWays provides ProjectUpdateWays(null, { opened += it }, { projects += it }, cards)) { Column { ProjectUpdateCardUi(c, "k1") } }
        }
        rule.onNodeWithText("Qwotz Development").performClick() // unfolds
    }

    @Test fun aCardThatWaitsOpensItsChat() {
        showWith(card(busy), mapOf("ask9" to "bot/qa"))
        rule.onNodeWithText("QA Tester asks").assertExists()
        rule.onAllNodesWithText("This no longer waits for your OK.").assertCountEquals(0)
        rule.onNodeWithText("Open card").performClick()
        assertEquals("that card's chat, not the Needs you page", listOf("bot/qa"), opened)
    }

    @Test fun aCardThatIsAnsweredIsFadedWithNoButton() {
        showWith(card(busy), emptyMap())
        rule.onNodeWithText("QA Tester asks").assertExists()
        rule.onNodeWithText("May I sign in to staging?").assertExists()
        rule.onNodeWithText("This no longer waits for your OK.").assertExists()
        rule.onAllNodesWithText("Open card").assertCountEquals(0)
        rule.onNodeWithText("1 needs you").assertExists()
    }

    @Test fun beforeTheAppHasReadItsCardsTheRowStaysAsRecorded() {
        showWith(card(busy), null)
        rule.onNodeWithText("Open card").performClick()
        assertEquals(listOf("needs"), opened)
        rule.onAllNodesWithText("This no longer waits for your OK.").assertCountEquals(0)
    }

    @Test fun theRowFollowsItsCardWhileTheCardIsOpen() {
        val cards = androidx.compose.runtime.mutableStateOf<Map<String, String>?>(mapOf("ask9" to "needs"))
        rule.setContent {
            CompositionLocalProvider(LocalProjectUpdateWays provides ProjectUpdateWays(null, { opened += it }, { }, cards.value)) { Column { ProjectUpdateCardUi(card(busy), "k1") } }
        }
        rule.onNodeWithText("Qwotz Development").performClick() // unfolds
        rule.onNodeWithText("Open card").assertExists()
        rule.runOnIdle { cards.value = emptyMap() }
        rule.onAllNodesWithText("Open card").assertCountEquals(0)
        rule.onNodeWithText("This no longer waits for your OK.").assertExists()
    }
}
