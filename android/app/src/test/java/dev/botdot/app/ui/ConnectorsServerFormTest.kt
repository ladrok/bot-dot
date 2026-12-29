package dev.botdot.app.ui

import androidx.activity.ComponentActivity
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import dev.botdot.app.BotDotApp
import dev.botdot.app.data.Api
import dev.botdot.app.data.Apps
import dev.botdot.app.data.Ask
import dev.botdot.app.data.Needs
import dev.botdot.app.data.VersionInfo
import java.util.concurrent.CopyOnWriteArrayList
import kotlinx.coroutines.flow.MutableStateFlow
import mockwebserver3.Dispatcher
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import mockwebserver3.RecordedRequest
import org.junit.After
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** Connectors with an MCP server the Chief proposed (#2621): its form filled in, on top of a long list; the rules are ServerFormTest's. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], application = BotDotApp::class, qualifiers = "w411dp-h800dp")
class ConnectorsServerFormTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()
    private val app get() = rule.activity.application as BotDotApp
    private val server = MockWebServer()
    private val posts = CopyOnWriteArrayList<String>()
    @Volatile private var configured = true
    @Volatile private var refuse = false
    @Volatile private var added = false
    private val note = "Your Chief of Staff suggested this one. Check the address, add its key if it needs one, then press Add."

    private fun card(id: String, name: String) = """{"id":"$id","kind":"connect-app","mode":"server","name":"$name","serverUrl":"https://mcp.${name.lowercase()}.example/mcp"}"""
    private fun asks() = if (added) "[]" else "[${card("a1", "Linear")},${card("a2", "Docs")}]"

    @Before fun start() {
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                val path = request.url.encodedPath.removePrefix("/api")
                var code = 200
                val answer = when {
                    path == "/connectors" -> """{"configured":$configured,"connections":[${(1..20).joinToString(",") { """{"id":"c$it","toolkit":"app$it","status":"ACTIVE"}""" }}]}"""
                    path == "/connectors/servers" && request.method == "POST" -> {
                        posts += request.body?.utf8().orEmpty()
                        if (refuse) { code = 400; """{"error":"The server refused the key."}""" } else { added = true; """{"id":"mcp-1","name":"Docs","url":"https://mcp.docs.example/mcp"}""" }
                    }
                    path == "/connectors/servers" -> """{"servers":[]}"""
                    path == "/asks" -> asks()
                    path == "/version" -> """{"features":["${Apps.CUSTOM_SERVERS}"]}"""
                    else -> "[]"
                }
                return MockResponse.Builder().code(code).addHeader("Content-Type", "application/json").body(answer).build()
            }
        }
        server.start()
    }

    @After fun stop() = server.close()

    private fun show(opened: String?) {
        rule.runOnIdle {
            @Suppress("UNCHECKED_CAST") (app.api as MutableStateFlow<Api?>).value = Api(server.url("/").toString().trimEnd('/'), app.session)
            app.store.version.set(VersionInfo(features = listOf(Apps.CUSTOM_SERVERS)))
            app.store.needs.set(Needs(asks = Ask.list(asks())))
        }
        rule.setContent { BotDotTheme { ConnectorsScreen(app, opened = opened) {} } }
    }

    private fun there(text: String) = rule.onAllNodesWithText(text).fetchSemanticsNodes().isNotEmpty()
    private fun until(done: () -> Boolean) = rule.waitUntil(20_000) { rule.waitForIdle(); done() }

    @Test fun theCardsServerIsFilledInAndInViewAboveALongList() {
        show("a2")
        until { there("https://mcp.docs.example/mcp") }
        rule.onNodeWithText("Docs").assertIsDisplayed()
        rule.onNodeWithText(note).assertIsDisplayed()
        rule.onNodeWithText("Add").assertIsDisplayed()
    }

    @Test fun withoutAComposioKeyARefusalKeepsWhatWasTypedAndAnAddEmptiesAndClosesTheForm() {
        configured = false
        refuse = true
        show("a2")
        until { there("https://mcp.docs.example/mcp") }
        rule.onNodeWithText(note).assertIsDisplayed()
        rule.onNodeWithText("Key, if it needs one").performTextInput("k1")
        rule.onNodeWithText("Add").performClick()
        until { there("The server refused the key.") }
        assertTrue(there("https://mcp.docs.example/mcp"))
        refuse = false
        rule.onNodeWithText("Add").performClick()
        until { posts.size == 2 && !there(note) && !there("Key, if it needs one") }
        assertTrue(posts.toString(), posts.all { "\"key\":\"k1\"" in it })
        assertTrue(there("Add by address"))
    }
}
