package dev.botdot.app.ui

import android.app.Application
import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.width
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.unit.dp
import dev.botdot.app.data.CardBar
import dev.botdot.app.data.CardBody
import dev.botdot.app.data.ProjectCard
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * A card made by Claude is readable by TalkBack without seeing it (#1888; web: test/card-charts-readable-web.test.js,
 * test/board-menus-keyboard-web.test.js): each card's Refresh and More are named after it, the spark and each bar say
 * their values in words (the shared [dev.botdot.app.data.ProjectCards.sparkSummary]), the big number keeps its whole text,
 * and a card on the canvas that has to hide lines says how many ("3 more") instead of cutting them off silently.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], application = Application::class)
class ProjectCardsA11yTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()

    private fun card(body: CardBody) = ProjectCard(id = "k1", ask = "Sales", title = "Sales", state = "ready", body = body)

    private fun draw(body: CardBody) = rule.setContent {
        BoardCard(Modifier.fillMaxWidth(), card(body), fresh = false, size = 1.0, onRefresh = {}, onChange = {}, onRemove = {})
    }

    @Test fun aCardsRefreshAndMoreAreNamedAfterIt() {
        draw(CardBody(value = "7"))
        rule.onNodeWithContentDescription("Refresh Sales").assertExists()
        rule.onNodeWithContentDescription("More for Sales").assertExists()
    }

    @Test fun aSparkSaysWhereItsLineGoes() {
        draw(CardBody(show = "spark", value = "12", points = listOf(3.0, 1.0, 9.0, 5.0)))
        rule.onNodeWithContentDescription("From 3 to 5, low 1, high 9").assertExists()
    }

    @Test fun eachBarSaysItsValue() {
        draw(CardBody(show = "bars", value = "12", bars = listOf(CardBar("Mon", 3.0), CardBar("Tue", 9.0))))
        rule.onNodeWithContentDescription("Mon: 3").assertExists()
        rule.onNodeWithContentDescription("Tue: 9").assertExists()
    }

    @Test fun theBigValueKeepsItsWholeText() {
        draw(CardBody(value = "€12,345"))
        rule.onNodeWithContentDescription("€12,345").assertExists()
    }

    private fun rows(n: Int): List<@Composable () -> Unit> = List(n) { i -> { Text("row $i", Modifier.height(40.dp)) } }

    private fun shown(n: Int) = (0 until n).count { rule.onAllNodesWithText("row $it").fetchSemanticsNodes().isNotEmpty() }

    @Test fun aCardOnTheCanvasSaysHowManyLinesItHides() {
        rule.setContent { Box(Modifier.width(300.dp).height(130.dp)) { FitRows(true, 5, 0, rows(8)) } }
        val n = shown(8)
        assertTrue("some lines fit and some are hidden: $n", n in 1..7)
        rule.onNodeWithText("${8 - n} more").assertExists()
        // What does not fit is not a node at all: the lines measured to find out are probes.
        rule.onAllNodesWithText("row 7").assertCountEquals(0)
    }

    @Test fun aCardThatHoldsAllItsLinesSaysNothing() {
        rule.setContent { Box(Modifier.width(300.dp).height(600.dp)) { FitRows(true, 5, 0, rows(8)) } }
        assertTrue(shown(8) == 8)
        rule.onAllNodesWithText("more", substring = true).assertCountEquals(0)
    }

    @Test fun theRowOfCardsShowsItsFirstLinesAndNoMoreLine() {
        rule.setContent { Box(Modifier.width(300.dp)) { FitRows(false, 5, 0, rows(8)) } }
        assertTrue(shown(8) == 5)
        rule.onAllNodesWithText("more", substring = true).assertCountEquals(0)
    }
}
