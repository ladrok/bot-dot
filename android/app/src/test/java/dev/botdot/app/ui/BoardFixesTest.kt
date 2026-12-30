package dev.botdot.app.ui

import android.app.Application
import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.down
import androidx.compose.ui.test.moveBy
import androidx.compose.ui.test.up
import androidx.compose.ui.test.advanceEventTime
import androidx.compose.ui.unit.dp
import dev.botdot.app.data.BoardCanvas
import dev.botdot.app.data.ProjectCard
import dev.botdot.app.data.Api
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * Android's board fixes (#1872): a refused answer unlocks the question card (Tidy up's refusal is ProjectDeskTest's), and a long press in
 * a text field is the field's, not the tile's (ADR 130).
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], application = Application::class, qualifiers = "w1100dp-h900dp")
class BoardFixesTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()

    private val asking = Api.JSON.decodeFromString<ProjectCard>("""{"id":"k1","ask":"Quotes","state":"asking","questions":[{"q":"Which period?","choices":["Week","Month"]}],"answers":[]}""")

    @Test fun aRefusedAnswerUnlocksTheQuestionCardForAnotherTry() {
        val sent = mutableListOf<String>()
        var done: ((Boolean) -> Unit)? = null
        rule.setContent { var typed by androidx.compose.runtime.remember { androidx.compose.runtime.mutableStateOf("") }
            QuestionsCard(Modifier.fillMaxWidth(), asking, typed, { typed = it }, onAnswer = { text, d -> sent += text; done = d }, onClose = {}) }
        rule.onNodeWithText("Week").performClick()
        rule.onNodeWithText("Month").performClick()
        assertEquals("locked while the answer is on its way", listOf("Week"), sent)
        rule.runOnUiThread { done!!(false) }
        rule.onNodeWithText("Month").performClick()
        assertEquals("a refusal unlocks it", listOf("Week", "Month"), sent)
        rule.runOnUiThread { done!!(true) }
        rule.onNodeWithText("Week").performClick()
        assertEquals("an accepted answer stays locked until the card changes", listOf("Week", "Month"), sent)
    }

    @Test fun fieldBoundsHoldWhatFieldsPutThere() {
        val fields = FieldBounds()
        val key = Any()
        fields.put(key, androidx.compose.ui.geometry.Rect(10f, 10f, 110f, 50f))
        assertTrue(fields.holds(Offset(60f, 30f)))
        assertFalse(fields.holds(Offset(60f, 80f)))
        fields.remove(key)
        assertFalse(fields.holds(Offset(60f, 30f)))
    }

    /** A canvas of one To-do tile, holding a field and a button's worth of plain body; each long press then drag, answered with the layouts saved. */
    private fun board(refused: androidx.compose.runtime.MutableState<Int> = mutableStateOf(0)): MutableList<Map<String, BoardCanvas.R>> {
        val saves = mutableListOf<Map<String, BoardCanvas.R>>()
        rule.setContent {
            var text by remember { mutableStateOf("") }
            BoardCanvasView(listOf(Tile("todo") { m, _ -> Column(m) {
                Field(text, { text = it }, modifier = Modifier.fillMaxWidth().testTag("field"))
                Box(Modifier.fillMaxWidth().height(80.dp).testTag("body"))
            } }), mapOf("todo" to BoardCanvas.R(0, 0, 600, 400)), refused.value) { saves += it }
        }
        return saves
    }

    private fun longPressAndDrag(tag: String) = rule.onNodeWithTag(tag).performTouchInput {
        down(center)
        advanceEventTime(viewConfiguration.longPressTimeoutMillis + 100)
        moveBy(Offset(0f, 120f))
        up()
    }

    @Test fun aLongPressOutsideAFieldPicksTheTileUp() {
        val saves = board()
        longPressAndDrag("body")
        rule.waitForIdle()
        assertEquals("the tile moved and was saved", 1, saves.size)
    }

    @Test fun aLongPressInAFieldIsTheFieldsAndTheTileStaysWhereItIs() {
        val saves = board()
        longPressAndDrag("field")
        rule.waitForIdle()
        assertTrue("nothing moved, nothing saved: " + saves, saves.isEmpty())
    }

    // The canvas remembers the places of a dragged tile until the board it was drawn from changes, and a refused save changes
    // nothing it can see: the desk counts the refusal (ProjectState.arrangeRefused) and the tile goes back (#1884).
    @Test fun aRefusedSaveBringsTheTileBackToTheSavedBoard() {
        val refused = mutableStateOf(0)
        val saves = board(refused)
        val at = { rule.onNodeWithTag("body").fetchSemanticsNode().positionInRoot.y }
        val before = at()
        longPressAndDrag("body")
        rule.waitForIdle()
        assertEquals(1, saves.size)
        assertTrue("the tile moved down: $before to ${at()}", at() > before)
        refused.value = 1
        rule.waitForIdle()
        assertEquals("the refused arrangement is not left on screen", before, at(), 0.5f)
    }
}
