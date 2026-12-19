package dev.botdot.app.data

import io.ktor.client.engine.mock.MockEngine
import io.ktor.client.engine.mock.respond
import io.ktor.http.ContentType
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpStatusCode
import io.ktor.http.headersOf
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/**
 * The Chief's watches under its chat on both phones (ChiefWatches, ADR 248, ADR 311), as the web page draws them:
 * read from `GET /api/chief/watches`, again on the feed's `watches` event with no bot, and a stop that is gone at once.
 */
class ChiefWatchesTest {
    private data class Asked(val method: String, val path: String)

    private class FakeBotdot(answer: suspend (Asked) -> Pair<Int, String>) {
        private val lock = Mutex()
        private val took = mutableListOf<Asked>()
        val api = Api("https://botdot.test", MockEngine { req ->
            val asked = Asked(req.method.value, req.url.encodedPath.removePrefix("/api"))
            lock.withLock { took += asked }
            val (status, body) = answer(asked)
            respond(body, HttpStatusCode.fromValue(status), headersOf(HttpHeaders.ContentType, ContentType.Application.Json.toString()))
        })
        suspend fun asked(): List<Asked> = lock.withLock { took.toList() }
        suspend fun reads() = asked().count { it.method == "GET" && it.path == "/chief/watches" }
    }

    private val events = MutableSharedFlow<FeedEvent>(extraBufferCapacity = 8)
    private val said = mutableListOf<String>()

    private fun TestScope.watches(fake: FakeBotdot, features: List<String> = listOf("watches")): ChiefWatches {
        val store = Store(backgroundScope, MutableStateFlow(fake.api))
        runCurrent() // the store reads its botdot afresh once it runs: what is set comes after
        store.version.set(VersionInfo(features = features))
        return ChiefWatches(backgroundScope, { fake.api }, store) { said += it }.also { it.follow(events) }
    }

    private suspend fun TestScope.until(what: String, done: suspend () -> Boolean) = waitUntil(what, advanceBy = 50, done = done)

    private val one = """[{"id":"w1","name":"Answer from Ana","until":"2026-12-22T09:00:00Z","state":"no mail yet","auto":"noreply"}]"""

    @Test fun theChiefsWatchesAreReadFromBotdot() = runTest {
        val fake = FakeBotdot { a -> if (a.path == "/chief/watches") 200 to one else 404 to "{}" }
        val w = watches(fake)
        until("its watch is in") { w.list.value.size == 1 }
        assertEquals("Answer from Ana", w.list.value.single().name)
        assertEquals("2026-12-22T09:00:00Z", w.list.value.single().until)
    }

    @Test fun anOlderBotdotIsAskedForNone() = runTest {
        val fake = FakeBotdot { 200 to one }
        val w = watches(fake, features = emptyList())
        advanceTimeBy(1_000); runCurrent()
        assertEquals(emptyList(), w.list.value)
        assertEquals(0, fake.reads(), "no watches are asked of a botdot that has none")
    }

    @Test fun theFeedsWatchesEventWithNoBotReadsThemAgainAndABotsDoesNot() = runTest {
        var list = "[]"
        val fake = FakeBotdot { a -> if (a.path == "/chief/watches") 200 to list else 404 to "{}" }
        val w = watches(fake)
        until("read once") { fake.reads() == 1 }
        events.emit(FeedEvent(null, "watches", buildJsonObject { put("botId", "b1") }))
        advanceTimeBy(1_000); runCurrent()
        assertEquals(1, fake.reads(), "a bot's watches are its chat's")
        list = one
        events.emit(FeedEvent(null, "watches", buildJsonObject { put("botId", JsonNull) }))
        until("the Chief's are read again") { w.list.value.size == 1 }
    }

    @Test fun aStoppedWatchGoesAtOnceAndIsAskedOfBotdot() = runTest {
        val fake = FakeBotdot { a ->
            when {
                a.method == "GET" && a.path == "/chief/watches" -> 200 to one
                a.method == "DELETE" && a.path == "/chief/watches/w1" -> 200 to """{"ok":true}"""
                else -> 404 to "{}"
            }
        }
        val w = watches(fake)
        until("it watches") { w.list.value.isNotEmpty() }
        w.stop("w1")
        assertEquals(emptyList(), w.list.value, "gone before botdot answered")
        until("botdot is told") { fake.asked().any { it.method == "DELETE" && it.path == "/chief/watches/w1" } }
        assertTrue(said.isEmpty())
    }

    @Test fun aStopBotdotRefusesIsSaidAndTheWatchComesBack() = runTest {
        val fake = FakeBotdot { a ->
            when {
                a.method == "GET" && a.path == "/chief/watches" -> 200 to one
                a.method == "DELETE" -> 500 to """{"error":"Disk full"}"""
                else -> 404 to "{}"
            }
        }
        val w = watches(fake)
        until("it watches") { w.list.value.isNotEmpty() }
        w.stop("w1")
        until("it is back as botdot has it") { w.list.value.size == 1 && said.isNotEmpty() }
        assertEquals("Disk full", said.single())
    }

    @Test fun theChiefsChatOnTheIphoneHasThemAndStopsOne() = runTest {
        val fake = FakeBotdot { a ->
            when {
                a.method == "GET" && a.path == "/chief/watches" -> 200 to one
                a.method == "DELETE" && a.path == "/chief/watches/w1" -> 200 to """{"ok":true}"""
                a.path == "/chief" -> 200 to """{"chats":[]}"""
                else -> 404 to "{}"
            }
        }
        val store = Store(backgroundScope, MutableStateFlow(fake.api))
        runCurrent()
        store.version.set(VersionInfo(features = listOf("watches")))
        val desk = ChiefDesk(backgroundScope, fake.api, store, events)
        desk.start()
        until("the chat has its watch") { desk.state.value.watches.map { it.id } == listOf("w1") }
        desk.stopWatch("w1")
        until("gone from the chat") { desk.state.value.watches.isEmpty() }
        until("botdot is told") { fake.asked().any { it.method == "DELETE" && it.path == "/chief/watches/w1" } }
        desk.stop()
    }
}
