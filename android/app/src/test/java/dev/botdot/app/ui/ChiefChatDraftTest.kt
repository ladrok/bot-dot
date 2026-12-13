package dev.botdot.app.ui

import android.net.Uri
import androidx.activity.ComponentActivity
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import dev.botdot.app.BotDotApp
import dev.botdot.app.data.Api
import dev.botdot.app.data.ChiefChatSummary
import dev.botdot.app.data.ChiefOverview
import java.io.File
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.flow.MutableStateFlow
import mockwebserver3.Dispatcher
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import mockwebserver3.RecordedRequest
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** The real Chief screen and the requests its Send button makes (#2269). */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], application = BotDotApp::class, qualifiers = "w400dp-h800dp")
class ChiefChatDraftTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()
    private val app get() = rule.activity.application as BotDotApp
    private val server = MockWebServer()
    private val reads = CopyOnWriteArrayList<String>()
    private val messages = CopyOnWriteArrayList<RecordedRequest>()
    private val release = CountDownLatch(1)
    private val waiting = CountDownLatch(1)
    @Volatile private var hold = ""
    @Volatile private var refuse = ""

    @Before fun start() {
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                val path = request.url.encodedPath
                if (path == "/api/read") {
                    reads += request.body!!.utf8()
                    return MockResponse.Builder().body("""{"ok":true,"repeatMs":10000}""").build()
                }
                if (path == "/api/version") return MockResponse.Builder().body("""{"features":["unread"]}""").build()
                if (path == refuse && request.url.queryParameter("limit") == "1") {
                    return MockResponse.Builder().body("""{"id":"work","unread":1,"firstUnread":0,"messages":[{"role":"chief","text":"Hello work."}]}""").build()
                }
                if (path.endsWith("/messages")) messages += request
                if (path == hold) {
                    waiting.countDown()
                    release.await(30, TimeUnit.SECONDS)
                }
                val id = path.substringAfterLast("/")
                val data = when (path) {
                    refuse -> return MockResponse.Builder().code(422).body("""{"error":"Try later."}""").build()
                    "/api/chief" -> """{"chats":[{"id":"work","title":"Work"},{"id":"holidays","title":"Holidays"}]}"""
                    "/api/uploads" -> """{"name":"work.pdf","file":"uploads/work.pdf","size":5}"""
                    "/api/chief/chats" -> """{"id":"created","messages":[]}"""
                    else -> """{"id":"$id","messages":[{"role":"chief","text":"Hello $id."}]}"""
                }
                return MockResponse.Builder().addHeader("Content-Type", "application/json").body(data).build()
            }
        }
        server.start()
        rule.runOnIdle {
            (app.api as MutableStateFlow<Api?>).value = Api(server.url("/").toString().trimEnd('/'), app.session)
        }
    }

    @After fun stop() {
        release.countDown()
        server.close()
    }

    private fun launchChief(start: String, withFile: Boolean, words: String) {
        val files = if (withFile) listOf(Uri.fromFile(File(app.cacheDir, "work.pdf").apply { writeText("hello") })) else emptyList()
        rule.setContent {
            ChiefScreen(app, start, files, words, onSettings = {}, onNeeds = {}, onBot = {}, onScreen = {}, onSkills = {}, onBack = {})
        }
    }

    private fun show(withFile: Boolean = false, words: String = "", start: String = "work") {
        launchChief(start, withFile, words)
        see("Hello work.")
        see("Holidays")
    }

    private fun see(text: String) = rule.waitUntil(10_000) {
        rule.onAllNodesWithText(text, substring = true).fetchSemanticsNodes().isNotEmpty()
    }
    private fun readyFile() {
        see("work.pdf")
        rule.waitUntil(10_000) { rule.onAllNodesWithText("uploading…", substring = true).fetchSemanticsNodes().isEmpty() }
    }
    private fun waitForRequest() = rule.waitUntil(10_000) { rule.waitForIdle(); waiting.count == 0L }
    private fun open(title: String) = rule.onNodeWithText(title).performClick()
    private fun newChat() = rule.onNodeWithContentDescription("New chat").performClick()
    private fun box() = rule.onNode(hasSetTextAction())
    private fun send() = rule.onNodeWithContentDescription("Send").performClick()

    private fun posted(index: Int, id: String, text: String, vararg files: String): String {
        rule.waitUntil(10_000) { rule.waitForIdle(); messages.size > index }
        val request = messages[index]
        assertEquals("POST", request.method)
        assertEquals("/api/chief/chats/$id/messages", request.url.encodedPath)
        val body = JSONObject(request.body!!.utf8())
        assertEquals(text, body.getString("text"))
        val attachments = body.getJSONArray("attachments")
        assertEquals(files.toList(), List(attachments.length()) { attachments.getJSONObject(it).getString("file") })
        return body.getString("key").also { assertTrue(it.isNotBlank()) }
    }

    @Test fun aFailedOpenReportsNothingUntilRetryShowsTheChat() {
        refuse = "/api/chief/chats/work"
        rule.runOnIdle {
            app.resumed.value = true
            app.store.version.set(dev.botdot.app.data.VersionInfo(features = listOf("unread")))
        }
        launchChief("work", false, "")
        see("Try again")
        rule.waitForIdle()
        assertTrue(reads.isEmpty())
        assertTrue(app.notifier.visibleChat != "chief:work")
        refuse = ""
        open("Try again")
        see("Hello work.")
        rule.waitUntil(10_000) { rule.waitForIdle(); reads.isNotEmpty() }
        assertEquals("chief:work", JSONObject(reads.first()).getString("chat"))
    }

    @Test fun switchingBackRestoresTheTextAndFileOnce() {
        show(withFile = true)
        readyFile()
        box().performTextInput("Work only")
        open("Holidays")
        see("Hello holidays.")
        rule.onNodeWithText("work.pdf").assertDoesNotExist()
        box().performTextInput("Time off")
        send()
        posted(0, "holidays", "Time off")
        open("Work")
        box().assertTextEquals("Work only")
        rule.onAllNodesWithText("work.pdf").assertCountEquals(1)
        send()
        posted(1, "work", "Work only", "uploads/work.pdf")
    }

    @Test fun aNewChatKeepsItsUnsentFirstMessageAndStartsFreshAfterSending() {
        show(words = "Shared into Work", start = "latest")
        box().assertTextEquals("Shared into Work")
        newChat()
        box().performTextInput("First message")
        open("Work")
        box().assertTextEquals("Shared into Work")
        newChat()
        box().assertTextEquals("First message")
        send()
        posted(0, "created", "First message")
        see("Hello created.")
        newChat()
        rule.onNodeWithText("Message the Chief…").assertExists()
    }

    @Test fun anUploadThatFinishesWhileAwayStaysWithItsDraft() {
        hold = "/api/uploads"
        show(withFile = true)
        waitForRequest()
        open("Holidays")
        see("Hello holidays.")
        release.countDown()
        box().performTextInput("Away")
        send()
        posted(0, "holidays", "Away")
        open("Work")
        readyFile()
        send()
        posted(1, "work", "", "uploads/work.pdf")
    }

    @Test fun aFailedListStillLetsTheOwnerStartANewChatWithTheSharedWordsAndFile() {
        refuse = "/api/chief"
        launchChief("latest", withFile = true, words = "Which files can I remove?")
        see("Try again")
        newChat()
        box().assertTextEquals("Which files can I remove?")
        readyFile()
        send()
        posted(0, "created", "Which files can I remove?", "uploads/work.pdf")
    }

    @Test fun aFailureAfterSwitchingGivesOnlyWorkItsMessageAndRetryKeyBack() {
        hold = "/api/chief/chats/work/messages"
        refuse = hold
        show(withFile = true)
        readyFile()
        box().performTextInput("One copy")
        send()
        waitForRequest()
        val key = posted(0, "work", "One copy", "uploads/work.pdf")
        open("Holidays")
        see("Hello holidays.")
        release.countDown()
        box().performTextInput("Time off")
        send()
        posted(1, "holidays", "Time off")
        open("Work")
        see("Your message is still here.")
        refuse = ""
        box().assertTextEquals("One copy")
        send()
        assertEquals(key, posted(2, "work", "One copy", "uploads/work.pdf"))
    }

    @Test fun aSlowOrFailedSwitchNeverOffersSendForAnUnseenConversation() {
        hold = "/api/chief/chats/holidays"
        refuse = hold
        show()
        box().performTextInput("Work only")
        open("Holidays")
        waitForRequest()
        rule.onNodeWithContentDescription("Send").assertDoesNotExist()
        release.countDown()
        see("Try again")
        rule.onNodeWithContentDescription("Send").assertDoesNotExist()
        refuse = ""
        open("Try again")
        see("Hello holidays.")
        box().performTextInput("Away")
        send()
        posted(0, "holidays", "Away")
        open("Work")
        box().assertTextEquals("Work only")
    }

    @Test fun makingANewChatWhileAwayDoesNotMoveTheScreenOrTheRetry() {
        hold = "/api/chief/chats"
        refuse = "/api/chief/chats/created/messages"
        show()
        newChat()
        box().performTextInput("First")
        send()
        waitForRequest()
        open("Work")
        box().performTextInput("Still at work")
        release.countDown()
        val key = posted(0, "created", "First")
        send()
        posted(1, "work", "Still at work")
        // The feed brings the newly created chat into the list.
        rule.runOnIdle {
            app.store.chief.set(ChiefOverview(chats = listOf(ChiefChatSummary("created", "Created"))))
        }
        open("Created")
        see("Your message is still here.")
        refuse = ""
        send()
        assertEquals(key, posted(2, "created", "First"))
    }

    @Test fun signingInAgainAtTheSameAddressStartsWithNoDraft() {
        show(withFile = true, words = "Shared privately")
        readyFile()
        box().performTextInput("Work only")
        rule.runOnIdle {
            val url = app.api.value!!.baseUrl
            app.session.answered(url, true, null, 200, listOf("botdot_session=another-account")) { "" }
        }
        see("Hello work.")
        rule.onNodeWithText("work.pdf").assertDoesNotExist()
        box().performTextInput("Other account")
        send()
        posted(0, "work", "Other account")
    }
}
