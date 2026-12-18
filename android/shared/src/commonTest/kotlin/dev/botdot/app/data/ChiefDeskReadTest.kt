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
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.jsonObject

/**
 * The Chief's chat reports itself read (ChiefDesk with a ReadReport, as Android's ChiefScreen with NewReplies, #2296):
 * only once the conversation picked is on screen and its "New" line is placed (arrive, #2339), and not while it
 * failed to load and shows Try again.
 */
class ChiefDeskReadTest {
    private class FakeBotdot(answer: suspend (method: String, path: String) -> Pair<Int, String>) {
        private val lock = Mutex()
        private val reads = mutableListOf<String?>()
        val api = Api("https://botdot.test", MockEngine { req ->
            val path = req.url.encodedPath.removePrefix("/api")
            if (path == "/read") {
                val chat = Api.JSON.parseToJsonElement((req.body as TextContent).text).jsonObject["chat"]
                lock.withLock { reads += if (chat == null || chat is JsonNull) null else chat.toString().trim('"') }
                return@MockEngine respond("""{"ok":true}""", HttpStatusCode.OK, headersOf(HttpHeaders.ContentType, ContentType.Application.Json.toString()))
            }
            val (status, body) = answer(req.method.value, path)
            respond(body, HttpStatusCode.fromValue(status), headersOf(HttpHeaders.ContentType, ContentType.Application.Json.toString()))
        })
        /** What the app said is on screen, in order: a chat, or null for none. */
        suspend fun reported(): List<String?> = lock.withLock { reads.toList() }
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

    private suspend fun TestScope.settle() {
        repeat(10) { advanceTimeBy(50); runCurrent(); withContext(Dispatchers.Default) { delay(5) } }
    }

    private fun TestScope.desk(fake: FakeBotdot): ChiefDesk {
        val store = Store(backgroundScope, MutableStateFlow(fake.api))
        store.version.set(VersionInfo(features = listOf("unread")))
        val reading = ReadReport(backgroundScope, MutableStateFlow(true), MutableStateFlow(true), post = { fake.api.read("test", it) })
        return ChiefDesk(backgroundScope, fake.api, store, emptyFlow(), null, PlanMemory(), reading)
    }

    @Test fun theChatIsReadOnlyWhileItIsOnScreen() = runTest {
        val fake = FakeBotdot { _, path ->
            when (path) {
                "/chief" -> 200 to """{"chats":[{"id":"c1","title":"Week","unread":2}]}"""
                "/chief/chats/c1" -> 200 to """{"id":"c1","messages":[{"role":"chief","text":"Your week"}],"total":1}"""
                else -> 404 to "{}"
            }
        }
        val desk = desk(fake)
        settle()
        assertEquals(emptyList(), fake.reported(), "not on screen yet: nothing is read")
        desk.start()
        settle()
        assertEquals(emptyList(), fake.reported(), "not before its line is placed")
        desk.arrive()
        until("the chat is reported") { fake.reported().contains("chief:c1") }
        desk.stop()
        until("the report ends") { fake.reported().lastOrNull() == null && fake.reported().size > 1 }
    }

    @Test fun aChatThatFailedToLoadIsNotReadUntilTryAgainWorks() = runTest {
        var up = false
        val fake = FakeBotdot { _, path ->
            when (path) {
                "/chief" -> 200 to """{"chats":[{"id":"c1","title":"Week","unread":2}]}"""
                "/chief/chats/c1" -> if (up) 200 to """{"id":"c1","messages":[{"role":"chief","text":"Your week"}],"total":1}""" else 500 to """{"error":"Down"}"""
                else -> 404 to "{}"
            }
        }
        val desk = desk(fake)
        desk.start()
        desk.arrive()
        until("it failed") { desk.state.value.failed != null }
        settle()
        assertTrue(fake.reported().none { it != null }, "its new replies stay new: ${fake.reported()}")
        up = true
        desk.load() // Try again
        until("the chat is reported") { fake.reported().contains("chief:c1") }
    }

    @Test fun anotherConversationTakesTheReport() = runTest {
        val fake = FakeBotdot { _, path ->
            when (path) {
                "/chief" -> 200 to """{"chats":[{"id":"c1","title":"Week"},{"id":"c2","title":"Trip"}]}"""
                "/chief/chats/c1" -> 200 to """{"id":"c1","messages":[{"role":"chief","text":"Your week"}],"total":1}"""
                "/chief/chats/c2" -> 200 to """{"id":"c2","messages":[{"role":"chief","text":"Your trip"}],"total":1}"""
                else -> 404 to "{}"
            }
        }
        val desk = desk(fake)
        desk.start()
        desk.arrive()
        until("c1 is reported") { fake.reported().lastOrNull() == "chief:c1" }
        desk.open("c2")
        desk.arrive()
        until("c2 is reported") { fake.reported().lastOrNull() == "chief:c2" }
        desk.open(null)
        until("a new chat reads nothing") { fake.reported().lastOrNull() == null }
    }
}
