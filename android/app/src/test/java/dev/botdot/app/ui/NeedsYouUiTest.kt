package dev.botdot.app.ui

import android.app.Application
import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import dev.botdot.app.data.Api
import dev.botdot.app.data.Bot
import dev.botdot.app.data.LoginRequest
import dev.botdot.app.data.Needs
import dev.botdot.app.data.NeedsDesk
import dev.botdot.app.data.Store
import dev.botdot.app.data.needsGroups
import java.util.concurrent.CopyOnWriteArrayList
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableStateFlow
import mockwebserver3.Dispatcher
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import mockwebserver3.RecordedRequest
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** Needs you's cards as Android draws the shared ones (NeedsDesk, ADR 377): what waits and what a tap sends are its own tests'. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], application = Application::class, qualifiers = "w400dp-h1200dp")
class NeedsYouUiTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()
    private val server = MockWebServer()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private val sent = CopyOnWriteArrayList<Pair<String, String>>()
    private val store = Store(scope, MutableStateFlow(null))

    @Before fun start() {
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                if (request.method == "POST") sent += request.url.encodedPath to request.body?.utf8().orEmpty()
                return MockResponse.Builder().code(200).addHeader("Content-Type", "application/json").body("""{"id":"r9"}""").build()
            }
        }
        server.start()
        store.groups.set(emptyList())
        store.bots.set(emptyList())
        store.needs.set(Needs())
    }

    @After fun stop() {
        scope.cancel()
        server.close()
    }

    private fun show() {
        rule.setContent {
            // In the screen's own scope, as rememberNeeds makes them.
            val here = rememberCoroutineScope()
            val desk = remember { NeedsDesk(store, Api(server.url("/").toString().trimEnd('/')), here) }
            val hands = remember { NeedsHands(desk, scope, rule.activity, here) }
            val state by desk.state.collectAsState()
            Column(Modifier.verticalScroll(rememberScrollState())) { needsGroups(state.cards).forEach { CardGroup(it, hands) } }
        }
    }

    @Test fun aBotsOwnQuestionIsACardAnsweredInPlace() {
        store.bots.set(listOf(Api.JSON.decodeFromString(Bot.serializer(), """{"id":"mail","name":"Mail Sorter","asks":{"text":"Archive the old mail?","runId":"r9"}}""")))
        show()
        rule.onNodeWithText("Archive the old mail?").assertExists()
        rule.onNodeWithText("Send").assertIsNotEnabled()
        rule.onNode(hasSetTextAction()).performTextInput("Yes, all of it")
        rule.onNodeWithText("Send").performClick()
        rule.waitUntil(5_000) { sent.isNotEmpty() }
        val (path, body) = sent.single()
        assertEquals("/api/bots/mail/run", path)
        assertTrue(body, body.contains("Yes, all of it") && body.contains("\"answers\":\"r9\""))
        rule.waitUntil(5_000) { rule.onAllNodes(hasSetTextAction()).fetchSemanticsNodes().isEmpty() }
        rule.onNodeWithText("Yes, all of it").assertExists() // faded, with what was said
    }

    @Test fun aChangedJobShowsItsSentenceAndOpensToTheWholeChange() {
        store.bots.set(listOf(Api.JSON.decodeFromString(Bot.serializer(), """{"id":"ops","name":"Ops","jobs":[{"id":"j1","name":"Disk check","kind":"script","cron":"0 9 * * *","approved":true,"script":"df -h","change":{"at":"x","by":"bot","script":"df -h /","summary":"It looks at the main disk alone."}}]}""")))
        show()
        rule.onNodeWithText("It looks at the main disk alone.").assertExists()
        rule.onNodeWithText("df -h /").assertDoesNotExist()
        rule.onNodeWithText("Tap to see the full change").performClick()
        rule.onNodeWithText("df -h /").assertExists()
        rule.onNodeWithText("Tap to see the full change").assertDoesNotExist()
        // "Always approve" on a script asks first; Cancel sends nothing.
        rule.onNodeWithText("Always approve").performClick()
        rule.runOnIdle { assertTrue(sent.isEmpty()) }
    }

    @Test fun aLoginsCardTakesASecretAndSaveWaitsForIt() {
        store.needs.set(Needs(requests = listOf(Api.JSON.decodeFromString(LoginRequest.serializer(), """{"id":"r2","site":"shop.example","bot":{"id":"b","name":"B"}}"""))))
        show()
        rule.onNodeWithText("A login for shop.example").assertExists()
        rule.onNodeWithText("Save").assertIsNotEnabled()
        rule.onNodeWithText("Decline").performClick()
        rule.waitUntil(5_000) { sent.isNotEmpty() }
        assertEquals("/api/vault/requests/r2" to """{"action":"decline"}""", sent.single())
        assertTrue(rule.onAllNodes(hasText("A login for shop.example")).fetchSemanticsNodes().size <= 1)
    }
}
