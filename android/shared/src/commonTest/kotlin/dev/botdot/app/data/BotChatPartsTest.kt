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
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.withContext
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlin.test.fail

/**
 * What a bot's chat says beside its runs for both phones (#2338): the empty chat and its jobs, the notes that wait, the
 * buttons of its top bar, and each run's folds, notes, steered messages and chip, as Android's BotChatScreen draws them.
 */
class BotChatPartsTest {
    private class FakeBotdot(answer: suspend (String, String) -> Pair<Int, String>) {
        private val lock = Mutex()
        private val took = mutableListOf<Pair<String, String>>()
        val api = Api("https://botdot.test", MockEngine { req ->
            val asked = req.method.value to req.url.encodedPath.removePrefix("/api")
            lock.withLock { took += asked }
            val (status, body) = answer(asked.first, asked.second)
            respond(body, HttpStatusCode.fromValue(status), headersOf(HttpHeaders.ContentType, ContentType.Application.Json.toString()))
        })
        suspend fun asked(): List<Pair<String, String>> = lock.withLock { took.toList() }
    }

    private fun TestScope.chat(fake: FakeBotdot, features: List<String> = emptyList(), bot: String = """{"id":"b1","name":"Ops"}"""): BotChat {
        val store = Store(backgroundScope, MutableStateFlow(fake.api))
        runCurrent()
        store.version.set(VersionInfo(features = features))
        store.bots.set(listOf(Api.JSON.decodeFromString(Bot.serializer(), bot), Bot("b2", "Fleet Doctor", color = "#ff0000")))
        return BotChat(backgroundScope, fake.api, store, MutableSharedFlow(), "b1")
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

    private val jobs = """{"id":"b1","name":"Ops","computer":"linux","jobs":[{"id":"j1","name":"News"},{"id":"j2","name":"Tidy","enabled":false},{"id":"j3","name":"Mail","approved":false}]}"""

    @Test fun anEmptyChatOffersTheJobsThatRunAndRunNowSaysWhatBotdotDid() = runTest {
        val fake = FakeBotdot { m, p ->
            when {
                p == "/runs" -> 200 to "[]"
                m == "POST" && p == "/bots/b1/jobs/j1/run" -> 200 to """{"queued":true}"""
                else -> 404 to "{}"
            }
        }
        val chat = chat(fake, bot = jobs)
        chat.start()
        until("it is loaded") { chat.state.value.loaded }
        assertTrue(chat.state.value.empty)
        assertEquals(listOf("j1" to "News"), chat.state.value.jobs.map { it.id to it.name }, "a paused job and one that waits for the OK are not offered")
        chat.runJob("j1")
        until("it says") { chat.state.value.notice == "It will run as soon as the bot is free" }
        assertTrue(fake.asked().any { it == ("POST" to "/bots/b1/jobs/j1/run") })
    }

    @Test fun aChatWithARunOrANoteIsNotEmpty() = runTest {
        val fake = FakeBotdot { _, p ->
            when (p) {
                "/runs" -> 200 to "[]"
                "/bots/b1/inbox" -> 200 to """[{"fromId":"b2","from":"Fleet","text":"Look","at":"2026-12-18T09:00:00Z","later":true}]"""
                else -> 404 to "{}"
            }
        }
        val chat = chat(fake, features = listOf(NotesWake.FEATURE))
        chat.start()
        until("the note is in") { chat.state.value.waiting.isNotEmpty() }
        assertFalse(chat.state.value.empty)
        val notes = assertNotNull(chat.state.value.notes)
        assertEquals("Notes waiting:", notes.heading)
        assertEquals(listOf("Fleet Doctor"), notes.who.map { it.name }, "the bot as it is named now")
        assertTrue(notes.later)
        assertTrue(chat.state.value.notesFoot.startsWith("Oldest "))
        assertTrue(chat.state.value.runsNotes)
    }

    @Test fun theTopBarHasFilesItsScreenAndItsJobsWhereBotdotHasThem() = runTest {
        val fake = FakeBotdot { _, p -> if (p == "/runs") 200 to "[]" else 404 to "{}" }
        val chat = chat(fake, features = listOf(FilesExplorer.FEATURE, STEER), bot = jobs)
        chat.start()
        until("it is loaded") { chat.state.value.loaded }
        val s = chat.state.value
        assertTrue(s.showsFiles)
        assertTrue(s.showsScreen)
        assertTrue(s.hasJobs)
        assertTrue(s.jobsWait, "Mail waits for the OK")
        assertTrue(s.steers)
        assertFalse(s.runsNotes)
    }

    @Test fun anOlderBotdotHasNoFilesAndABotWithoutAComputerNoScreen() = runTest {
        val fake = FakeBotdot { _, p -> if (p == "/runs") 200 to "[]" else 404 to "{}" }
        val chat = chat(fake)
        chat.start()
        until("it is loaded") { chat.state.value.loaded }
        val s = chat.state.value
        assertFalse(s.showsFiles)
        assertFalse(s.showsScreen)
        assertFalse(s.hasJobs)
        assertFalse(s.steers)
        assertNull(s.notes)
    }

    @Test fun eachRunSaysWhatFoldsAndWhatItReadAndWhatSteeredIt() = runTest {
        val long = "First.\\n\\n" + "More words. ".repeat(60)
        val fake = FakeBotdot { _, p ->
            if (p == "/runs") 200 to """[
                {"id":"r3","botId":"b1","status":"success","prompt":"Do it","result":"$long","customPrompt":true,"startedAt":"2026-12-18T09:02:00Z",
                 "steered":[{"id":"s1","text":"Faster"}],"inbox":[{"fromId":"b2","from":"Fleet","text":"Note"}]},
                {"id":"r2","botId":"b1","status":"success","prompt":"Check","result":"Fine","startedAt":"2026-12-18T09:01:00Z",
                 "fromBot":{"id":"b2","name":"Fleet"},"trigger":"bot","sentTo":{"id":"b2","name":"Fleet"}},
                {"id":"r1","botId":"b1","status":"success","prompt":"","result":"Up","trigger":"watch","watchName":"Price","startedAt":"2026-12-18T09:00:00Z"}
            ]""" else 404 to "{}"
        }
        val chat = chat(fake)
        chat.start()
        until("its runs") { chat.state.value.runs.size == 3 }
        val (r3, r2, r1) = chat.state.value.runs
        assertEquals("First.", r3.folded)
        assertEquals(listOf("Faster"), r3.steered.map { it.text })
        assertEquals("Read a note from", r3.notes?.heading)
        assertEquals(listOf("Fleet Doctor"), r3.notes?.who?.map { it.name })
        assertNull(r3.from)
        assertEquals("Message from", r2.from?.lead)
        assertEquals("Replied to", r2.exchange?.lead)
        assertEquals("Price · ${chatClock("2026-12-18T09:00:00Z")}", r1.chip)
        assertNull(r1.notes)
    }
}
