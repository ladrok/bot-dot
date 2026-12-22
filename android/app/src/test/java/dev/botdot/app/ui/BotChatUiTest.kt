package dev.botdot.app.ui

import android.graphics.Bitmap
import androidx.activity.ComponentActivity
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasScrollToIndexAction
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToIndex
import dev.botdot.app.BotDotApp
import dev.botdot.app.data.Api
import dev.botdot.app.data.Bot
import dev.botdot.app.data.VersionInfo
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
import org.robolectric.annotation.GraphicsMode
import java.io.File
import java.util.concurrent.CopyOnWriteArrayList

/**
 * The real bot chat, drawn from the shared [dev.botdot.app.data.RunView] (#2371): what folds, what it read, what steered
 * it, its chips, and an empty chat's jobs. With BOT_CHAT_SHOTS set to a folder, each scene is also kept there as a picture.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], application = BotDotApp::class, qualifiers = "w400dp-h900dp-xhdpi")
class BotChatUiTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()
    private val app get() = rule.activity.application as BotDotApp
    private val server = MockWebServer()
    private val asked = CopyOnWriteArrayList<String>()
    @Volatile private var runs = "[]"
    @Volatile private var inbox = "[]"
    @Volatile private var features = listOf("ended-by", "reply-to", "notes-wake", "steer", "run-retry", "choices-dismiss", "watches", "files-explorer", "memory-chips")

    @Before fun start() {
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                val path = request.url.encodedPath
                asked += "${request.method} $path"
                val json = when {
                    path == "/api/version" -> """{"features":[${features.joinToString { "\"$it\"" }}]}"""
                    path == "/api/runs" -> if (request.url.queryParameter("before") == null) runs else "[]"
                    path == "/api/bots" -> BOTS
                    path == "/api/bots/b1/inbox" -> inbox
                    path == "/api/bots/b1/watches" -> """[{"id":"w1","name":"Ferry price","until":"2030-01-02T10:00:00Z"}]"""
                    path == "/api/bots/b1/jobs/j1/run" -> """{"queued":true}"""
                    path.endsWith("/choices-dismissed") -> "{}"
                    else -> return MockResponse.Builder().code(404).body("{}").build()
                }
                return MockResponse.Builder().addHeader("Content-Type", "application/json").body(json).build()
            }
        }
        server.start()
        rule.runOnIdle {
            app.store.version.set(VersionInfo(features = features))
            app.store.bots.set(Api.JSON.decodeFromString<List<Bot>>(BOTS))
            (app.api as MutableStateFlow<Api?>).value = Api(server.url("/").toString().trimEnd('/'), app.session)
        }
    }

    @After fun stop() = server.close()

    private fun show() = rule.setContent {
        BotDotTheme { BotChatScreen(app, "b1", emptyList(), "", onJobs = {}, onSettings = {}, onScreen = {}, onNeeds = {}, onBack = {}) }
    }

    private fun see(text: String) = rule.waitUntil(10_000) { rule.onAllNodesWithText(text, substring = true).fetchSemanticsNodes().isNotEmpty() }

    private fun shot(name: String) {
        val dir = System.getenv("BOT_CHAT_SHOTS") ?: return
        rule.waitForIdle()
        File(dir).mkdirs()
        File(dir, "$name.png").outputStream().use { rule.onRoot().captureToImage().asAndroidBitmap().compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    @Test fun whatFoldsWhatItReadAndWhatSteeredItAreDrawn() {
        runs = RUNS
        inbox = """[{"fromId":"b2","from":"Fleet Doctor","text":"Disk is fine","at":"2026-01-02T09:00:00Z","later":true}]"""
        show()
        see("Notes waiting: ")
        shot("1-newest")
        rule.onNodeWithText("Ferry price").assertIsDisplayed()
        rule.onNodeWithText("Run now").assertIsDisplayed()
        rule.onNodeWithText("Ask the Chief to fix it").assertExists()
        rule.onNodeWithText("Your photos folder is not connected.").assertExists()
        rule.onNodeWithText("Read notes from ", substring = true).performClick()
        see("The backup is done")
        shot("2-notes-open")
        rule.onNodeWithText("Read notes from ", substring = true).performClick()
        rule.onNodeWithText("Messaged ", substring = true).performClick()
        see("Please fix the build")
        rule.onNodeWithText("I asked for a fix.").assertExists()
        shot("3-between-bots-open")
        rule.onNode(hasScrollToIndexAction()).performScrollToIndex(9)
        see("⏰ News")
        shot("4-oldest")
        listOf("⏰ Scheduled run", "▶ Ran its main assignment", "Replied to ").forEach { rule.onNodeWithText(it, substring = true).assertIsDisplayed() }
    }

    /** Put away, the bot's question ends (`asks` goes from it), and "Answers hidden · Undo" still stands where they were. */
    @Test fun undoStaysOnceTheQuestionPutAwayHasEnded() {
        runs = """[{"id":"r1","botId":"b1","botName":"Ops","status":"success","customPrompt":true,"prompt":"Book it","result":"Shall I book?","asks":true,"choices":["Yes","No"],"yes":0,"startedAt":"2026-01-02T09:00:00Z","endedAt":"2026-01-02T09:00:18Z"}]"""
        val asking = Api.JSON.decodeFromString<List<Bot>>(BOTS).map { if (it.id == "b1") it.copy(asksValue = ASKS) else it }
        rule.runOnIdle { app.store.bots.set(asking) }
        show()
        see("No")
        rule.mainClock.autoAdvance = false
        rule.onNodeWithContentDescription("Dismiss suggested answers").performClick()
        rule.runOnIdle { app.store.bots.set(Api.JSON.decodeFromString<List<Bot>>(BOTS)) }
        rule.mainClock.advanceTimeBy(500)
        rule.onNodeWithText("Undo").assertIsDisplayed()
    }

    @Test fun anEmptyChatRunsAJobOfTheBot() {
        show()
        see("News")
        shot("5-empty")
        assertTrue("a paused job is not offered", rule.onAllNodesWithText("Tidy").fetchSemanticsNodes().isEmpty())
        rule.onNodeWithText("News").performClick()
        see("It will run as soon as the bot is free")
        assertTrue("POST /api/bots/b1/jobs/j1/run" in asked)
    }

    @Test fun answersPutAwayStayAwayFromABotdotThatDoesNotSayItKeepsThem() {
        runs = """[{"id":"r1","botId":"b1","botName":"Ops","status":"success","customPrompt":true,"prompt":"Book it","result":"Shall I book?","choices":["Yes","No"],"choicesDismissed":true,"startedAt":"2026-01-02T09:00:00Z","endedAt":"2026-01-02T09:00:18Z"}]"""
        features = emptyList()
        rule.runOnIdle { app.store.version.set(VersionInfo()) }
        show()
        see("Shall I book?")
        rule.waitForIdle()
        rule.onNodeWithText("Yes").assertDoesNotExist()
    }

    private companion object {
        val ASKS = Api.JSON.decodeFromString<Bot>("""{"id":"b1","name":"Ops","asks":{"runId":"r1","text":"Shall I book?","open":[{"runId":"r1"}]}}""").asksValue
        const val BOTS = """[{"id":"b1","name":"Ops","color":"#378add","computer":"linux","jobs":[{"id":"j1","name":"News"},{"id":"j2","name":"Tidy","enabled":false}]},
            {"id":"b2","name":"Fleet Doctor","color":"#e24b4a"},{"id":"b3","name":"Coder","color":"#2a9d5c"}]"""
        val LONG = "First paragraph of a long reply.\\n\\n" + "More words. ".repeat(60)
        fun run(id: String, minute: String, more: String) = """{"id":"$id","botId":"b1","botName":"Ops","status":"success","customPrompt":true,"startedAt":"2026-01-02T09:$minute:00Z","endedAt":"2026-01-02T09:$minute:18Z",$more}"""
        val RUNS = listOf(
            """{"id":"r9","botId":"b1","botName":"Ops","status":"error","prompt":"Copy my photos","customPrompt":true,"startedAt":"2026-01-02T09:40:00Z","endedAt":"2026-01-02T09:41:07Z","error":"df: /mnt/photos","problem":"It said: df: /mnt/photos","failure":{"text":"Your photos folder is not connected.","retry":true}}""",
            run("r8", "35", """"prompt":"Tell me about the fleet","result":"$LONG","inbox":[{"fromId":"b2","from":"Fleet Doctor","color":"#e24b4a","text":"The backup is done","at":"2026-01-02T08:00:00Z"},{"from":"Motion","text":"Called","call":true}],"steered":[{"id":"s1","text":"Shorter, please","at":"2026-01-02T09:35:05Z"},{"id":"s2","text":"Look at the logs too","at":"2026-01-02T09:35:07Z","fromBot":{"id":"b3","name":"Coder"}}]"""),
            run("r7", "30", """"prompt":"Is the build fine?","trigger":"bot","fromBot":{"id":"b2","name":"Fleet Doctor"},"result":"I asked for a fix.","sentToAll":[{"id":"b3","name":"Coder","text":"Please fix the build"},{"id":"b2","name":"Fleet Doctor"}]"""),
            run("r6", "25", """"prompt":"Check the disks","startedBy":"chief","result":"All disks are fine.""""),
            run("r5", "20", """"prompt":"","trigger":"watch","watchName":"Ferry price","result":"The price fell.""""),
            run("r4", "15", """"prompt":"","trigger":"schedule","result":"Nothing new.""""),
            run("r3", "10", """"prompt":"","customPrompt":false,"result":"Did the rounds.""""),
            run("r2", "05", """"prompt":"","jobName":"News","trigger":"schedule","result":"Three headlines.""""),
            run("r1", "01", """"prompt":"Good morning","result":"Good morning!""""),
        ).joinToString(",", "[", "]").replace(""""customPrompt":true,"startedAt":"2026-01-02T09:10""", """"startedAt":"2026-01-02T09:10""")
    }
}
