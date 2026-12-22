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
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * What a bot's chat says beside its runs for both phones (#2338): the empty chat and its jobs, the notes that wait, the
 * buttons of its top bar, and each run's folds, notes, steered messages and chip.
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

    private suspend fun TestScope.until(what: String, done: suspend () -> Boolean) = waitUntil(what, advanceBy = 50, done = done)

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
        assertEquals(listOf("Fleet" to "#ff0000"), notes.who.map { it.name to it.color }, "the name it was left under, the bot's colour now")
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
        assertEquals(listOf("Fleet" to "#ff0000"), r3.notes?.who?.map { it.name to it.color })
        assertNull(r3.from)
        assertEquals("Message from", r2.from?.lead)
        assertEquals("Replied to", r2.exchange?.lead)
        assertEquals("Price · ${chatClock("2026-12-18T09:00:00Z")}", r1.chip)
        assertNull(r1.notes)
    }

    private fun ran(id: String, from: String, to: String, more: String = "", status: String = "success") =
        """{"id":"$id","botId":"b1","botName":"Ops","status":"$status","prompt":"Ask $id","result":"Reply $id","customPrompt":true,"startedAt":"2026-12-18T$from:00Z","endedAt":"2026-12-18T$to:00Z"$more}"""

    /** The chat once it holds [runs], newest first as botdot sends them. */
    private suspend fun TestScope.loaded(vararg runs: String, features: List<String> = emptyList(), bot: String = """{"id":"b1","name":"Ops"}"""): BotChat {
        val chat = chat(FakeBotdot { _, p -> if (p == "/runs") 200 to runs.joinToString(",", "[", "]") else if (p.endsWith("/choices-dismissed")) 200 to "{}" else 404 to "{}" }, features, bot)
        chat.start()
        until("its runs") { chat.state.value.shown.size == runs.size }
        return chat
    }

    @Test fun aReplyThatEndedLastStandsLastAndItsAnswersWithIt() = runTest {
        val yes = ""","choices":["Yes","No"],"yes":0"""
        // r1 worked while r2 came and went: r1's reply is the last in the chat, as on the web page (#460).
        val s = loaded(ran("r2", "09:05", "09:06", yes), ran("r1", "09:00", "09:10", yes)).state.value
        assertEquals(listOf("r2", "r1"), s.rows.map { it.run.id })
        assertEquals(listOf("r2", "r1"), s.runs.map { it.run.id }, "newest first, as botdot sent them")
        assertEquals(listOf(emptyList(), listOf("Yes", "No")), s.rows.map { it.choices })
    }

    @Test fun aRunThatRepliesToAnotherIsAFurtherRoundOfItsBlock() = runTest {
        val s = loaded(ran("r3", "09:20", "09:21", ""","replyTo":"r1""""), ran("r2", "09:10", "09:11"), ran("r1", "09:00", "09:01")).state.value
        assertEquals(listOf(listOf("r2"), listOf("r1", "r3")), s.blocks.map { b -> b.map { it.id } })
        assertEquals(listOf("r2" to false, "r1" to false, "r3" to true), s.rows.map { it.run.id to it.further })
    }

    @Test fun anAnswerQuotesItsQuestionUnlessTheReplyThatAskedIsDrawnRightAboveIt() = runTest {
        // Drawn: r1, r3 (answers r1), r2, which started before r3 and ended after it.
        val apart = loaded(ran("r3", "09:06", "09:07", ""","answers":"r1""""), ran("r2", "09:05", "09:30"), ran("r1", "09:00", "09:01")).state.value
        assertEquals(listOf("r1", "r3", "r2"), apart.rows.map { it.run.id })
        assertNull(apart.view("r3")?.quote, "the reply that asked is right above it, though r2 started between them")
        // Drawn: r2, r1 (ended last of the two), r3 (answers r2).
        val between = loaded(ran("r3", "09:20", "09:21", ""","answers":"r2""""), ran("r2", "09:05", "09:06"), ran("r1", "09:00", "09:10")).state.value
        assertEquals("r2", between.view("r3")?.quote?.runId, "r1's reply stands between them")
    }

    @Test fun theNewLineStandsAboveWhatStartedARunAndUnderTheOwnersOwnWords() = runTest {
        val s = loaded(ran("r3", "09:10", "09:11", ""","kind":"reminder""""), ran("r2", "09:05", "09:06", ""","jobName":"News""""), ran("r1", "09:00", "09:01")).state.value
        assertEquals(listOf("r1" to false, "r2" to true, "r3" to false), s.rows.map { it.run.id to it.newAbove })
    }

    @Test fun onlyTheLastRunOfTheChatOffersWhatToDoAboutItsFailureInPlainWords() = runTest {
        val failure = ""","problem":"It said: df","error":"df","failure":{"text":"Not connected.","retry":true}"""
        val s = loaded(ran("r2", "09:05", "09:06", failure, "error"), ran("r1", "09:00", "09:01", failure, "error"), features = listOf(RUN_RETRY)).state.value
        assertEquals(listOf("It said: df", "Not connected."), s.rows.map { it.ended }, "the older one has no Details for what was said")
        assertNull(s.rows[0].fail)
        assertTrue(assertNotNull(s.rows[1].fail).retry)
    }

    /** The views are kept while nothing they are made from changes, and made again when something does. */
    @Test fun aRunsViewIsMadeAgainOnlyWhenWhatItIsDrawnFromChanges() = runTest {
        val chat = loaded(ran("r1", "09:00", "09:01", ""","choices":["Yes"],"yes":0"""), features = listOf(CHOICES_DISMISS))
        val first = chat.state.value.view("r1")
        chat.edited() // published again, nothing changed
        assertTrue(first === chat.state.value.view("r1"))
        chat.dismissChoices("r1", true)
        assertTrue(assertNotNull(chat.state.value.view("r1")).dismissed)
    }

    @Test fun whatBotdotCanDoAndTheChiefsNameReachAChatThatIsOpen() = runTest {
        val fake = FakeBotdot { _, p -> if (p == "/runs") 200 to "[${ran("r1", "09:00", "09:01", ""","startedBy":"chief"""")}]" else 404 to "{}" }
        val store = Store(backgroundScope, MutableStateFlow(fake.api))
        runCurrent()
        store.bots.set(listOf(Bot("b1", "Ops")))
        val chat = BotChat(backgroundScope, fake.api, store, MutableSharedFlow(), "b1")
        chat.start()
        until("its run") { chat.state.value.shown.size == 1 }
        assertFalse(chat.state.value.showsFiles)
        store.version.set(VersionInfo(features = listOf(FilesExplorer.FEATURE)))
        until("its Files") { chat.state.value.showsFiles }
        store.handle(FeedEvent(null, "chief_name", kotlinx.serialization.json.buildJsonObject { put("name", kotlinx.serialization.json.JsonPrimitive("Ada")) }))
        until("the Chief's name") { chat.state.value.rows.single().from?.who?.single()?.name == "Ada" }
    }

    /** The language switched elsewhere, and a newer dictionary of the same language, reach the words of a chat that is open. */
    @Test fun theAppsLanguageReachesAChatThatIsOpen() = runTest {
        fun words(steered: String) = kotlinx.serialization.json.buildJsonObject { put("Steered", kotlinx.serialization.json.JsonPrimitive(steered)) }
        val chat = loaded(ran("r1", "09:00", "09:01", ""","steered":[{"id":"s1","text":"Shorter"}]"""))
        fun foot() = chat.state.value.rows.single().steered.single().foot
        assertEquals("Steered", foot())
        try {
            I18n.use("pl", words("Dopisane"))
            until("the words in Polish") { foot() == "Dopisane" }
            I18n.use("pl", words("Dodane w trakcie"))
            until("the newer dictionary's words") { foot() == "Dodane w trakcie" }
        } finally { I18n.use("en", null) }
    }
}
