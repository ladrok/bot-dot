package dev.botdot.app.data

import io.ktor.client.engine.mock.MockEngine
import io.ktor.client.engine.mock.respond
import io.ktor.http.ContentType
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpStatusCode
import io.ktor.http.headersOf
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * What stands under a reply for both phones (#2408), as Android's chats draw it: the Reconnect cards, the plan folded,
 * the screenshots, "Open as document" and the question an answer quotes.
 */
class ReplyExtrasTest {
    private fun api(answer: (String, String) -> Pair<Int, String>) = Api("https://botdot.test", MockEngine { req ->
        val (status, body) = answer(req.method.value, req.url.encodedPath.removePrefix("/api"))
        respond(body, HttpStatusCode.fromValue(status), headersOf(HttpHeaders.ContentType, ContentType.Application.Json.toString()))
    })

    private fun TestScope.chat(runs: String, features: List<String> = emptyList(), asks: List<Ask> = emptyList()): BotChat {
        val api = api { _, p -> if (p == "/runs") 200 to runs else 404 to "{}" }
        val store = Store(backgroundScope, MutableStateFlow(api))
        runCurrent()
        store.version.set(VersionInfo(features = features))
        store.bots.set(listOf(Bot("b1", "Ops")))
        store.needs.set(Needs(asks = asks))
        return BotChat(backgroundScope, api, store, MutableSharedFlow(), "b1")
    }

    private suspend fun TestScope.until(what: String, done: suspend () -> Boolean) = waitUntil(what, advanceBy = 50, done = done)

    @Test fun whetherAReplyIsADocumentIsTheRuleTheWebPageShares() {
        val cases = (Json.parseToJsonElement(fixture("documentCases")) as JsonObject)["cases"]!!.jsonArray
        cases.forEach { c ->
            val o = c.jsonObject
            assertEquals(o["long"]!!.jsonPrimitive.boolean, DocumentExport.isDocument(o["text"]!!.jsonPrimitive.content), o["name"]!!.jsonPrimitive.content)
        }
    }

    @Test fun aDocumentIsTitledByItsFirstHeadingElseItsFirstLine() {
        assertEquals("Ads budget", DocumentExport.documentTitle("Intro\n\n## **Ads** budget\n\ntext"))
        assertEquals("Recommendation: use Meta. It is the only one.", DocumentExport.documentTitle("**Recommendation: use Meta.** It is the only one."))
        assertEquals("Document", DocumentExport.documentTitle("   "))
        val opening = DocumentView.ofDocument("# Plan\n\nWords here", "Ops")
        assertEquals("Plan", opening.name)
        assertEquals("Ops", opening.from)
        assertEquals("# Plan\n\nWords here", opening.text)
        assertEquals("Ops · 4 words", DocumentView.documentSubtitle("Ops", "# Plan\n\nWords here"))
    }

    private val plan = """"plan":{"steps":[{"text":"Read","status":"done"},{"text":"Write","status":"done"}]}"""

    @Test fun aRunHasItsReconnectCardsPlanScreenshotsAndOpenAsDocument() = runTest {
        val chat = chat("""[
            {"id":"r3","botId":"b1","status":"stopped","prompt":"Go","startedAt":"2026-12-18T09:03:00Z","reconnect":[{"app":"gmail","name":"Gmail"}],$plan},
            {"id":"r2","botId":"b1","status":"error","error":"Gmail is signed out","prompt":"Mail","startedAt":"2026-12-18T09:02:00Z","reconnect":[{"app":"gmail","name":"Gmail"}]},
            {"id":"r1","botId":"b1","status":"success","prompt":"Look","result":"Done.","startedAt":"2026-12-18T09:01:00Z","endedAt":"2026-12-18T09:01:30Z","screenshots":2,
             "reconnect":[{"app":"slack"},{"app":"gmail","name":"Gmail"}],$plan}
        ]""", features = listOf(DocumentExport.FEATURE), asks = listOf(Ask("a1", kind = "connect-app", appValue = JsonPrimitive("gmail"), bot = BotRef("b1", "Ops"))))
        chat.start()
        until("its runs") { chat.state.value.runs.size == 3 }
        val (r3, r2, r1) = chat.state.value.runs
        assertEquals(listOf("slack"), r1.reconnect.map { it.label }, "Gmail's card in Needs you connects it; Slack has no name of its own")
        assertEquals(2, r1.plan?.done)
        assertTrue(r1.screenshots)
        assertTrue(r1.document)
        assertTrue(r2.reconnect.isEmpty(), "Gmail's card in Needs you")
        assertFalse(r2.document, "a problem is no document")
        assertTrue(r3.reconnect.isEmpty(), "a stopped run says only that")
        assertEquals(2, r3.plan?.total, "a stopped run's finished plan folds under it")
        assertFalse(r3.screenshots)
    }

    @Test fun theDocksPlanIsNotFoldedUnderItsReplyToo() = runTest {
        val chat = chat("""[{"id":"r1","botId":"b1","status":"stopped","prompt":"Go","startedAt":"2026-12-18T09:00:00Z",
            "plan":{"steps":[{"text":"Read","status":"done"},{"text":"Write","status":"todo"}]}}]""")
        chat.start()
        until("its run") { chat.state.value.runs.size == 1 }
        assertEquals("r1", chat.state.value.plan?.view?.id)
        assertNull(chat.state.value.runs.single().plan, "the dock says it was stopped")
        chat.dismissPlan()
        assertEquals(2, chat.state.value.runs.single().plan?.total, "dismissed, it folds under the run")
        assertFalse(chat.state.value.runs.single().document, "a botdot without document-export")
    }

    @Test fun anAnswerQuotesItsQuestionUnlessItsReplyStandsRightAboveIt() = runTest {
        val chat = chat("""[
            {"id":"r3","botId":"b1","status":"success","prompt":"Wait","answers":"r1","customPrompt":true,"result":"OK","startedAt":"2026-12-18T09:03:00Z"},
            {"id":"r2","botId":"b1","status":"success","prompt":"Other","customPrompt":true,"result":"Fine","startedAt":"2026-12-18T09:02:00Z"},
            {"id":"r1","botId":"b1","status":"success","prompt":"Plan","customPrompt":true,"result":"Done.\n\nShould I post both?","choices":["Post both","Wait"],"startedAt":"2026-12-18T09:01:00Z"}
        ]""")
        chat.start()
        until("its runs") { chat.state.value.runs.size == 3 }
        assertEquals(AnswerQuote.Quote("r1", "Should I post both?"), chat.state.value.runs[0].quote)
        assertNull(chat.state.value.runs[1].quote)

        val next = chat("""[
            {"id":"r2","botId":"b1","status":"success","prompt":"Wait","answers":"r1","customPrompt":true,"result":"OK","startedAt":"2026-12-18T09:02:00Z"},
            {"id":"r1","botId":"b1","status":"success","prompt":"Plan","customPrompt":true,"result":"Should I post both?","startedAt":"2026-12-18T09:01:00Z"}
        ]""")
        next.start()
        until("its runs") { next.state.value.runs.size == 2 }
        assertNull(next.state.value.runs[0].quote, "the question stands right above it")
    }

    /** What a fake botdot was asked, by path: added on the engine's threads, read under the same lock. */
    private class Asked {
        private val lock = Mutex()
        private val paths = mutableListOf<String>()
        suspend fun add(path: String) = lock.withLock { paths += path }
        suspend fun all(): List<String> = lock.withLock { paths.toList() }
    }

    /**
     * A chat on a botdot that answers [runs], Needs you's [asks] when given, and nothing else; Needs you not yet read.
     * What was asked of it is in [asked].
     */
    private fun TestScope.unread(runs: String, asked: Asked, asks: String? = null): Pair<Store, BotChat> {
        val api = Api("https://botdot.test", MockEngine { req ->
            val path = req.url.encodedPath.removePrefix("/api")
            asked.add(path)
            val body = when (path) { "/runs" -> runs; "/asks" -> asks; else -> null }
            respond(body ?: "{}", if (body != null) HttpStatusCode.OK else HttpStatusCode.NotFound,
                headersOf(HttpHeaders.ContentType, ContentType.Application.Json.toString()))
        })
        val store = Store(backgroundScope, MutableStateFlow(api))
        runCurrent()
        store.version.set(VersionInfo(features = emptyList()))
        store.bots.set(listOf(Bot("b1", "Ops")))
        return store to BotChat(backgroundScope, api, store, MutableSharedFlow(), "b1")
    }

    @Test fun aChatWithoutReconnectCardsDoesNotMakeTheStoreReadNeedsYou() = runTest {
        val asked = Asked()
        // A stopped run's Reconnect cards are not drawn: they don't make Needs you read either.
        val (_, chat) = unread("""[
            {"id":"r2","botId":"b1","status":"stopped","prompt":"Again","startedAt":"2026-12-18T09:01:00Z","reconnect":[{"app":"gmail","name":"Gmail"}]},
            {"id":"r1","botId":"b1","status":"success","prompt":"Go","result":"Done.","startedAt":"2026-12-18T09:00:00Z"}
        ]""", asked)
        chat.start()
        until("its runs") { chat.state.value.runs.size == 2 }
        assertTrue(chat.state.value.runs.all { it.reconnect.isEmpty() })
        repeat(20) { runCurrent(); withContext(Dispatchers.Default) { delay(5) } }
        val all = asked.all()
        assertTrue(all.none { it.startsWith("/asks") || it.startsWith("/vault/") || it.startsWith("/memory") }, "Needs you was read: $all")
    }

    @Test fun aReconnectCardGoesOnceNeedsYouHasTheAppsCardWhileTheChatIsOpen() = runTest {
        val asked = Asked()
        val (store, chat) = unread("""[{"id":"r1","botId":"b1","status":"success","prompt":"Go","result":"Done.","startedAt":"2026-12-18T09:00:00Z",
            "reconnect":[{"app":"gmail","name":"Gmail"}]}]""", asked,
            asks = """[{"id":"c1","kind":"connect-app","title":"Connect Gmail","app":"gmail","name":"Gmail","mode":"connect","act":{"verb":"connect"},"bot":{"id":"b1","name":"Ops"}}]""")
        chat.start()
        // The card drawn makes the Store read Needs you, whose connect card for the app takes the run's card away.
        until("the card in Needs you, read, connects it") { chat.state.value.runs.singleOrNull()?.reconnect?.isEmpty() == true && store.needs.value.value != null }
        assertTrue(asked.all().any { it == "/asks" })
        store.needs.set(Needs())
        until("answered, the run's card is back") { chat.state.value.runs.single().reconnect.isNotEmpty() }
    }

    @Test fun reconnectOpensTheSignInBotdotGivesOrSaysWhyNot() = runTest {
        val card = ReconnectCard("gmail", "Gmail")
        assertEquals("https://sign.in/x", Reconnects.connect(api { _, _ -> 200 to """{"redirectUrl":"https://sign.in/x"}""" }, card))
        assertNull(Reconnects.connect(api { _, _ -> 200 to """{"redirectUrl":"https://sign.in/x","noAuth":true}""" }, card), "an app without a sign-in")
        val e = assertFailsWith<ApiException> { Reconnects.connect(api { _, _ -> 400 to """{"error":"No Composio key"}""" }, card) }
        assertEquals("No Composio key", Reconnects.failed(card, e.message))
        assertEquals("Couldn't connect Gmail.", Reconnects.failed(card, null))
    }

    @Test fun aChiefReplyOrAReportOpensAsADocumentWhereBotdotExports() {
        val all = listOf(DocumentExport.FEATURE)
        val reply = ChiefMessage("chief", text = "Long words", at = "2026-12-18T09:00:00Z")
        assertEquals("Chief", chiefLine(reply, 1, "", all, chiefName = "Chief").document)
        assertNull(chiefLine(reply, 1, "", emptyList(), chiefName = "Chief").document, "no document-export")
        assertNull(chiefLine(reply.copy(errorValue = JsonPrimitive("It stopped")), 1, "", all, chiefName = "Chief").document, "a failed reply")
        assertNull(chiefLine(reply.copy(pending = true), 1, "", all, chiefName = "Chief").document, "still being written")
        val report = Api.JSON.decodeFromString(ChiefMessage.serializer(), """{"role":"report","text":"Report","from":{"id":"b1","name":"Ops"}}""")
        assertEquals("Ops", chiefLine(report, 2, "", all).document)
        assertNull(chiefLine(report.copy(errorValue = JsonPrimitive(true)), 2, "", all).document, "a task it didn't finish")
        assertNull(chiefLine(ChiefMessage("user", text = "Mine"), 3, "", all).document)
    }
}
