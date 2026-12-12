package dev.botdot.app.ui

import androidx.activity.ComponentActivity
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import dev.botdot.app.BotDotApp
import dev.botdot.app.data.ChiefChatSummary
import dev.botdot.app.data.ChiefOverview
import dev.botdot.app.data.Dashboard
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], application = BotDotApp::class)
class HomeQuestionUiTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()

    @Test @Config(qualifiers = "w390dp-h844dp") fun phone() = resumeQuestion(wide = false)
    @Test @Config(qualifiers = "w1280dp-h800dp") fun wide() = resumeQuestion(wide = true)

    private fun resumeQuestion(wide: Boolean) {
        val app = rule.activity.application as BotDotApp
        val opened = mutableListOf<String>()
        val question = "Czym się zajmujesz?"
        rule.runOnIdle {
            app.store.bots.set(emptyList())
            app.store.dashboard.set(Dashboard())
            app.store.chief.set(ChiefOverview())
        }
        rule.setContent {
            CompositionLocalProvider(LocalChiefName provides "Alfred") {
                if (wide) HomePage(app, onAllTiles = {}, onTile = {}, onChat = { opened += "chief/$it" },
                    onGroup = {}, scrollToToday = false, onScrolled = {})
                else HomeScreen(app, sections = true, onBot = {}, onGroup = {}, onChief = {}, onNew = {},
                    onDashboard = {}, onHit = {}, onNeedsYou = {}, onOpen = { opened += it })
            }
        }
        // Setup has returned to Home. Its first chat may arrive after the initial empty list.
        rule.onNodeWithText(question).assertDoesNotExist()
        val first = ChiefChatSummary(id = "first", firstQuestion = question)
        rule.runOnIdle { app.store.chief.set(ChiefOverview(chats = listOf(ChiefChatSummary("other"), first))) }
        assertEquals(emptyList<String>(), opened)
        rule.onNodeWithText(question).assertIsDisplayed().performClick()
        assertEquals(listOf("chief/first"), opened)
        rule.runOnIdle { app.store.chief.set(ChiefOverview(chats = listOf(first.copy(firstQuestion = null)))) }
        rule.onNodeWithText(question).assertDoesNotExist()
    }
}
