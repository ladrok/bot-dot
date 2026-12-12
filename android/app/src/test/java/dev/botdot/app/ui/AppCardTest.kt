package dev.botdot.app.ui

import android.app.Application
import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import dev.botdot.app.data.AppData
import dev.botdot.app.data.AppDataRead
import dev.botdot.app.data.AppDataSource
import dev.botdot.app.data.AppSaved
import dev.botdot.app.data.Tile
import dev.botdot.app.data.TileApp
import dev.botdot.app.data.TilePage
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.serialization.json.JsonElement
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * An interactive page's tile on the Board is its app (ADR 353, #2227; the web page's card: test/app-cards-web.test.js): the card's head
 * says it is an app and its menu is the web's, Change it… starts the Chief's message with the page mentioned, and Reset asks first.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], application = Application::class)
class AppCardTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()

    private val frame = "https://botdot.example:8443/tester/eyJiIjoieCJ9.Mh-vGYCwj8o_kg6d_uCGX8KYlH0uH0yG/index.html"
    private val tile = Tile(id = "t1", kind = "page", title = "Grocery list", page = TilePage("b1", "groceries", kind = "interactive", version = 2), app = TileApp(frame, rev = null))
    private val data = AppData(CoroutineScope(Dispatchers.Unconfined), object : AppDataSource {
        override suspend fun read(botId: String, slug: String) = AppDataRead()
        override suspend fun save(botId: String, slug: String, data: JsonElement, source: String, base: String?) = AppSaved()
    })

    private fun draw(told: MutableList<String> = mutableListOf(), full: MutableList<Boolean> = mutableListOf(), said: MutableList<String> = mutableListOf()) = rule.setContent {
        AppCard(tile, data, api = null, botName = "Home Ops", canChange = true, modifier = Modifier, onFull = { full += true }, onChange = { told += it }, onChanged = {}, tell = { said += it })
    }

    @Test fun theCardSaysItIsAnAppAndItsMenuIsTheWebs() {
        draw()
        rule.onNodeWithText("Grocery list").assertExists()
        rule.onNodeWithText("App").assertExists()
        rule.onNodeWithContentDescription("More").performClick()
        listOf("Open full screen", "Change it…", "Versions", "Reset its data…", "Remove from Board").forEach { rule.onNodeWithText(it).assertExists() }
    }

    @Test fun changeItStartsTheChiefsMessageWithThePageMentioned() {
        val told = mutableListOf<String>()
        draw(told)
        rule.onNodeWithContentDescription("More").performClick()
        rule.onNodeWithText("Change it…").performClick()
        assertEquals(listOf("@HomeOps/GroceryList "), told)
    }

    @Test fun fullScreenOpensThePage() {
        val full = mutableListOf<Boolean>()
        draw(full = full)
        rule.onNodeWithContentDescription("More").performClick()
        rule.onNodeWithText("Open full screen").performClick()
        assertTrue(full.single())
    }

    @Test fun resetAsksFirstAndCancelLeavesTheDataAlone() {
        val said = mutableListOf<String>()
        draw(said = said)
        rule.onNodeWithContentDescription("More").performClick()
        rule.onNodeWithText("Reset its data…").performClick()
        rule.onNodeWithText("Reset the data of “Grocery list”?").assertExists()
        rule.onNodeWithText("Everything the app saved is erased, on all your devices, and the app starts empty.").assertExists()
        rule.onNodeWithText("Cancel").performClick()
        rule.onNodeWithText("Reset the data of “Grocery list”?").assertDoesNotExist()
        assertEquals(emptyList<String>(), said)
    }
}
