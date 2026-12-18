package dev.botdot.app.data

import io.ktor.client.engine.mock.MockEngine
import io.ktor.client.engine.mock.respond
import io.ktor.http.ContentType
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpStatusCode
import io.ktor.http.content.TextContent
import io.ktor.http.headersOf
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue
import kotlin.test.fail
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.emptyFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

/** The Chief's cards answered from the shared ChiefDesk against a fake botdot (#2341), as Android's ChiefChatModel answers them. */
class ChiefCardsTalkTest {
    private class FakeBotdot(val features: List<String>, answer: suspend (method: String, path: String, body: String) -> Pair<Int, String>) {
        private val lock = Mutex()
        private val took = mutableListOf<Pair<String, String>>()
        val api = Api("https://botdot.test", MockEngine { req ->
            val path = req.url.encodedPath.removePrefix("/api")
            val body = (req.body as? TextContent)?.text.orEmpty()
            lock.withLock { took += "${req.method.value} $path" to body }
            val (status, text) = if (path == "/version") 200 to """{"features":${features.joinToString(",", "[", "]") { "\"$it\"" }}}""" else answer(req.method.value, path, body)
            respond(text, HttpStatusCode.fromValue(status), headersOf(HttpHeaders.ContentType, ContentType.Application.Json.toString()))
        })
        suspend fun asked(): List<String> = lock.withLock { took.map { it.first } }
        suspend fun bodiesOf(call: String): List<String> = lock.withLock { took.filter { it.first == call }.map { it.second } }
    }

    private suspend fun TestScope.until(what: String, done: suspend () -> Boolean) {
        repeat(400) {
            if (done()) return
            advanceTimeBy(50)
            runCurrent()
            withContext(Dispatchers.Default) { delay(5) }
        }
        fail("never: $what")
    }

    private fun TestScope.desk(fake: FakeBotdot): ChiefDesk {
        val store = Store(backgroundScope, MutableStateFlow(fake.api))
        store.version.set(VersionInfo(features = fake.features))
        return ChiefDesk(backgroundScope, fake.api, store, emptyFlow())
    }

    private fun chat(messages: String) = """{"id":"c1","messages":[$messages],"total":1}"""

    @Test fun aKeptMailCardsButtonTapsTheServersRouteNotAMessage() = runTest {
        var state = "ready"
        val fake = FakeBotdot(listOf(MailCard.PREPARED)) { method, path, _ ->
            when {
                path == "/chief" -> 200 to """{"chats":[{"id":"c1","title":"Mail"}]}"""
                method == "POST" && path == "/chief/chats/c1/messages/0/prepared" -> { state = "sent"; 200 to "{}" }
                path == "/chief/chats/c1" -> 200 to chat("""{"role":"chief","text":"Drafted","draft":{"to":"a@example.test","state":"${if (state == "sent") "sent" else "draft"}"},"prepared":{"kind":"mail","state":"$state"}}""")
                else -> 404 to "{}"
            }
        }
        val desk = desk(fake)
        desk.start()
        until("the card") { desk.state.value.messages.singleOrNull()?.mail != null }
        assertTrue(desk.mail(0, "Send now"))
        assertEquals("""{"answer":"yes"}""", fake.bodiesOf("POST /chief/chats/c1/messages/0/prepared").single())
        assertTrue(fake.asked().none { it == "POST /chief/chats/c1/messages" }, "no message to the Chief: ${fake.asked()}")
        until("read again: sent") { desk.state.value.messages.single().mail?.sent == true }
    }

    @Test fun aPreparedCardsButtonSendsItsAnswerAndARefusalIsSaid() = runTest {
        var refuse = false
        val fake = FakeBotdot(listOf(MailCard.PREPARED, MailCard.PREPARED_CARDS)) { method, path, _ ->
            when {
                path == "/chief" -> 200 to """{"chats":[{"id":"c1","title":"Invite"}]}"""
                method == "POST" && path == "/chief/chats/c1/messages/0/prepared" -> if (refuse) 409 to """{"error":"Already answered"}""" else 200 to "{}"
                path == "/chief/chats/c1" -> 200 to chat("""{"role":"chief","text":"An invitation","prepared":{"kind":"invite","state":"ready","lines":["Dinner"],
                    "card":{"title":"Invitation","status":"Waiting","buttons":[{"answer":"accept","label":"Accept","primary":true},{"answer":"decline","label":"Decline"}]}}}""")
                else -> 404 to "{}"
            }
        }
        val desk = desk(fake)
        desk.start()
        until("the card") { desk.state.value.messages.singleOrNull()?.prepared != null }
        assertFalse(desk.tapPrepared(0, "explode"), "only the card's own answers")
        assertTrue(desk.tapPrepared(0, "accept"))
        assertEquals("""{"answer":"accept"}""", fake.bodiesOf("POST /chief/chats/c1/messages/0/prepared").single())
        refuse = true
        val before = desk.state.value.noticeCount
        assertFalse(desk.tapPrepared(0, "decline"))
        assertTrue(desk.state.value.noticeCount > before && desk.state.value.notice == "Already answered", "${desk.state.value.notice}")
    }

    @Test fun theRememberTheseCardSendsTheLinesKeptOrNotNow() = runTest {
        var refuse = false
        val fake = FakeBotdot(listOf(FACTS_CARD)) { method, path, _ ->
            when {
                path == "/chief" -> 200 to """{"chats":[{"id":"c1","title":"Mail"}]}"""
                method == "POST" && path == "/chief/chats/c1/messages/0/facts" -> if (refuse) 409 to """{"error":"Put away"}""" else 200 to "{}"
                path == "/chief/chats/c1" -> 200 to chat("""{"role":"chief","text":"From your mail","facts":{"lines":["A","B","C"]}}""")
                else -> 404 to "{}"
            }
        }
        val desk = desk(fake)
        desk.start()
        until("the card") { desk.state.value.messages.singleOrNull()?.facts != null }
        assertTrue(desk.answerFacts(0, listOf(0, 2)))
        assertTrue(desk.answerFacts(0, null))
        val sent = fake.bodiesOf("POST /chief/chats/c1/messages/0/facts").map { Api.JSON.parseToJsonElement(it).jsonObject }
        assertEquals("remember", sent[0]["action"]!!.jsonPrimitive.content)
        assertEquals("[0,2]", sent[0]["keep"].toString())
        assertEquals("dismiss", sent[1]["action"]!!.jsonPrimitive.content)
        refuse = true
        assertFalse(desk.answerFacts(0, listOf(1)))
        assertEquals("Put away", desk.state.value.notice)
    }

    @Test fun aQuickAnswerGoesWithTheMessagesAnswerKeyAndCanBePutAway() = runTest {
        val fake = FakeBotdot(listOf(CHOICES_DISMISS)) { method, path, _ ->
            when {
                path == "/chief" -> 200 to """{"chats":[{"id":"c1","title":"Plan"}]}"""
                method == "POST" && path == "/chief/chats/c1/messages" -> 200 to chat("""{"role":"chief","text":"Shall I?","choices":["Yes","No"],"yes":0,"answerKey":"k-123"}""")
                method == "PUT" && path == "/chief/chats/c1/messages/0/choices-dismissed" -> 200 to "{}"
                path == "/chief/chats/c1" -> 200 to chat("""{"role":"chief","text":"Shall I?","choices":["Yes","No"],"yes":0,"answerKey":"k-123","unasked":true}""")
                else -> 404 to "{}"
            }
        }
        val desk = desk(fake)
        desk.start()
        until("the answers") { desk.state.value.messages.singleOrNull()?.quickAnswers?.isNotEmpty() == true }
        val line = desk.state.value.messages.single()
        assertEquals(listOf("Yes", "No"), line.quickAnswers)
        assertEquals(0, line.yes)
        assertTrue(line.canDismiss)
        assertFalse(desk.choose(0, "Maybe"), "only its own answers")
        Outbox.of("chief").untilFree() // one outbox for all the Chief's chats: another test's send still on its way would refuse this one
        assertTrue(desk.choose(0, "Yes"))
        val body = Api.JSON.parseToJsonElement(fake.bodiesOf("POST /chief/chats/c1/messages").single()).jsonObject
        assertEquals("Yes", body["text"]!!.jsonPrimitive.content)
        assertEquals("k-123", body["key"]!!.jsonPrimitive.content, "the key its notification sends with: sent once")
        desk.dismissChoices(0, true)
        assertTrue(desk.state.value.messages.single().dismissed, "away at once")
        assertEquals("""{"dismissed":true}""", fake.bodiesOf("PUT /chief/chats/c1/messages/0/choices-dismissed").single())
    }

    @Test fun theQuestionsCardIsNamedByItsChatAndMessageAsOnAndroid() = runTest {
        val fake = FakeBotdot(emptyList()) { _, path, _ ->
            when (path) {
                "/chief" -> 200 to """{"chats":[{"id":"c1","title":"Plan"}]}"""
                "/chief/chats/c1" -> 200 to """{"id":"c1","messages":[{"role":"chief","text":"Earlier","questions":["Why?"],"at":"2026-12-18T08:00:00Z"},
                    {"role":"chief","text":"Two things","questions":["When?","Where?"],"at":"2026-12-18T09:00:00Z"}],"total":2}"""
                else -> 404 to "{}"
            }
        }
        val desk = desk(fake)
        desk.start()
        until("read") { desk.state.value.messages.size == 2 }
        val (older, newest) = desk.state.value.messages
        assertEquals("chief:c1:2026-12-18T09:00:00Z", newest.questionsOf, "its unsent answers are kept under this name (CardDrafts)")
        assertEquals(null, older.questionsOf, "a closed card has no box")
    }

    @Test fun anAnsweredMessageHasNoButtons() = runTest {
        val fake = FakeBotdot(emptyList()) { _, path, _ ->
            when (path) {
                "/chief" -> 200 to """{"chats":[{"id":"c1","title":"Plan"}]}"""
                "/chief/chats/c1" -> 200 to chat("""{"role":"chief","text":"Shall I?","choices":["Yes","No"],"questions":["When?"],"answered":{"text":"Yes"}}""")
                else -> 404 to "{}"
            }
        }
        val desk = desk(fake)
        desk.start()
        until("read") { desk.state.value.messages.isNotEmpty() }
        val line = desk.state.value.messages.single()
        assertTrue(line.quickAnswers.isEmpty())
        assertTrue(line.questions.isEmpty())
    }

    @Test fun eachMessageNamesTheCardsThatStandUnderIt() = runTest {
        val fake = FakeBotdot(emptyList()) { _, path, _ ->
            when (path) {
                "/chief" -> 200 to """{"chats":[{"id":"c1","title":"Plan"}]}"""
                "/chief/chats/c1" -> 200 to """{"id":"c1","messages":[{"role":"chief","text":"Asked","cards":["a1b2c3d4"]},{"role":"user","text":"ok","cards":["0000ffff"]},
                    {"role":"report","text":"Again","cards":["a1b2c3d4","0000ffff"]},{"role":"chief","text":"Failed","error":"x","cards":["11112222"]}],"total":4}"""
                else -> 404 to "{}"
            }
        }
        val desk = desk(fake)
        desk.start()
        until("read") { desk.state.value.messages.size == 4 }
        assertEquals(listOf(emptyList(), emptyList(), listOf("a1b2c3d4", "0000ffff"), emptyList()), desk.state.value.messages.map { it.cards })
    }
}
