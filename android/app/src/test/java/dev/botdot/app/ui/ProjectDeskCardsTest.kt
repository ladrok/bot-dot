package dev.botdot.app.ui

import android.app.Application
import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import dev.botdot.app.data.Api
import dev.botdot.app.data.CompanyHeld
import dev.botdot.app.data.CompanySetup
import dev.botdot.app.data.ProjectCards
import dev.botdot.app.data.ProjectDesk
import dev.botdot.app.data.Store
import dev.botdot.app.data.VersionInfo
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableStateFlow
import mockwebserver3.Dispatcher
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import mockwebserver3.RecordedRequest
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.util.concurrent.atomic.AtomicInteger

/**
 * Android's cards drawn from the shared ProjectDesk (ADR 242, #1878): a question card whose answer botdot refuses
 * unlocks for another try, because the desk's answer says whether it went.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], application = Application::class)
class ProjectDeskCardsTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()

    private val asking = """{"id":"p1","name":"Kitchen","phase":"running","cards":[{"id":"k1","ask":"Quotes","state":"asking","questions":[{"q":"Which period?","choices":["Week","Month"]}],"answers":[]}]}"""
    private val answers = AtomicInteger()
    private lateinit var server: MockWebServer
    private val storeScope = CoroutineScope(SupervisorJob())

    @Before fun start() {
        server = MockWebServer()
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                val path = request.url.encodedPath
                val (code, body) = when {
                    // The first answer is refused; the project read again after it is the same.
                    path.endsWith("/company/cards/k1/answer") -> if (answers.incrementAndGet() == 1) 500 to """{"error":"The Chief is busy."}""" else 200 to asking
                    else -> 200 to asking
                }
                return MockResponse.Builder().code(code).addHeader("Content-Type", "application/json").body(body).build()
            }
        }
        server.start()
    }

    @After fun stop() {
        storeScope.cancel()
        server.close()
    }

    @Test fun aRefusedAnswerUnlocksTheDesksQuestionCard() {
        val api = Api(server.url("/").toString().trimEnd('/'))
        val store = Store(storeScope, MutableStateFlow(null))
        store.version.set(VersionInfo(features = listOf(CompanySetup.FEATURE, ProjectCards.FEATURE)))
        store.bots.set(emptyList())
        store.groups.set(emptyList())
        store.chief.set(dev.botdot.app.data.ChiefOverview())
        store.needs.set(dev.botdot.app.data.Needs())
        store.company.set(CompanyHeld(CompanySetup.of(asking)))
        var held: ProjectDesk? = null
        rule.setContent {
            val scope = rememberCoroutineScope()
            val desk = androidx.compose.runtime.remember { ProjectDesk(store, api, scope).also { held = it } }
            val s by desk.state.collectAsState()
            val drafts = androidx.compose.runtime.remember { ProjectDrafts() }
            val st = CardsState(desk, s, scope, drafts) {}
            st.slots().firstOrNull()?.let { CardSlot(st, it, Modifier.fillMaxWidth()) }
        }
        rule.waitUntil(5_000) { rule.onAllNodesWithTextExists("Week") }
        val desk = held!!
        rule.onNodeWithText("Week").performClick()
        rule.waitUntil(5_000) { desk.state.value.noticeCount > 0 }
        assertEquals("The Chief is busy.", desk.state.value.notice)
        rule.waitForIdle()
        rule.onNodeWithText("Month").performClick()
        rule.waitUntil(5_000) { answers.get() == 2 }
        assertEquals("the refusal unlocked the choices: the second answer went", 2, answers.get())
    }

    private fun androidx.compose.ui.test.junit4.AndroidComposeTestRule<*, *>.onAllNodesWithTextExists(text: String): Boolean =
        onAllNodes(androidx.compose.ui.test.hasText(text)).fetchSemanticsNodes().isNotEmpty()
}
