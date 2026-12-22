package dev.botdot.app.ui

import android.app.Application
import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Column
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import dev.botdot.app.data.Api
import dev.botdot.app.data.Company
import dev.botdot.app.data.CompanyHeld
import dev.botdot.app.data.CompanySetup
import dev.botdot.app.data.CompanySetupDesk
import dev.botdot.app.data.Store
import dev.botdot.app.data.VersionInfo
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.buildJsonObject
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], application = Application::class, qualifiers = "w411dp-h891dp")
class ProjectCreationUiTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()

    @Test fun aLongFirstStepCannotHideTheReviewAction() {
        var reviews = 0
        val c = Company(id = "p", conversation = true, start = "Plan the launch", firstStep = "A long first step. ".repeat(100), proposal = listOf(buildJsonObject {}))
        rule.setContent { ProjectCreationIntro(c, onChat = {}, onReview = { reviews++ }) {} }
        rule.onNodeWithText("Review first step").performScrollTo().assertIsDisplayed().performClick()
        assertEquals(1, reviews)
    }

    @Test fun theReviewShowsTheEffectiveAssignmentToolsAndSchedule() {
        // The proposal as botdot sends it, through the shared desk that makes the review's cards of it (#2356).
        val c = CompanySetup.of("""{"id":"p","phase":"setup","conversation":true,"creationZone":"UTC","proposal":[
            {"key":"p","prompt":"Read drafts. Never publish.","tools":["Read","Write"],"cron":"0 9 * * *","schedule":"Every day at 09:00"}]}""")
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        try {
            val store = Store(scope, MutableStateFlow(null))
            val desk = CompanySetupDesk(store, Api("https://botdot.invalid"), scope)
            store.version.set(VersionInfo(features = listOf(CompanySetup.FEATURE, CompanySetupDesk.CONVERSATION)))
            store.company.set(CompanyHeld(c))
            desk.review()
            val card = runBlocking { withTimeout(20_000) { desk.state.first { it.cards.isNotEmpty() } } }.cards.single()
            rule.setContent { Column { CreationBotDetails(card) } }
        } finally { scope.cancel() }
        rule.onNodeWithText("Read drafts. Never publish.").assertIsDisplayed()
        rule.onNodeWithText("Read").assertIsDisplayed()
        rule.onNodeWithText("Write").assertIsDisplayed()
        rule.onNodeWithText("Every day at 09:00 · UTC").assertIsDisplayed()
    }
}
