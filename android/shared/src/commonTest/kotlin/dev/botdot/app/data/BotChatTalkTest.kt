package dev.botdot.app.data

import io.ktor.client.engine.mock.MockEngine
import io.ktor.client.engine.mock.respond
import io.ktor.http.ContentType
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpStatusCode
import io.ktor.http.content.TextContent
import io.ktor.http.headersOf
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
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
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlin.test.fail

/**
 * A bot's chat (BotChat) talking to a fake botdot (Ktor's MockEngine, as NeedsDeskTest): what it asks botdot for and
 * what it then shows, for Take back, Stop, the feed, older runs, a waiting message's turn, and a send with a file.
 */
class BotChatTalkTest {
    private data class Asked(val method: String, val path: String, val query: String, val body: String)

    /** A botdot that answers each request with [answer] (status, JSON) and keeps what it was asked. */
    private class FakeBotdot(answer: suspend (Asked) -> Pair<Int, String>) {
        private val lock = Mutex()
        private val took = mutableListOf<Asked>()
        val api = Api("https://botdot.test", MockEngine { req ->
            val asked = Asked(req.method.value, req.url.encodedPath.removePrefix("/api"), req.url.encodedQuery, (req.body as? TextContent)?.text.orEmpty())
            lock.withLock { took += asked }
            val (status, body) = answer(asked)
            respond(body, HttpStatusCode.fromValue(status), headersOf(HttpHeaders.ContentType, ContentType.Application.Json.toString()))
        })
        suspend fun asked(): List<Asked> = lock.withLock { took.toList() }
    }

    private val events = MutableSharedFlow<FeedEvent>(extraBufferCapacity = 8)

    private fun TestScope.chat(fake: FakeBotdot): Pair<Store, BotChat> {
        val store = Store(backgroundScope, MutableStateFlow(fake.api))
        store.version.set(VersionInfo(features = emptyList()))
        return store to BotChat(backgroundScope, fake.api, store, events, "b1")
    }

    /** Waits (the chat's own timers on the test's clock, botdot's answers on real threads) until [done]. */
    private suspend fun TestScope.until(what: String, done: suspend () -> Boolean) = waitUntil(what, advanceBy = 50, done = done)

    private fun run(id: String, status: String = "success", prompt: String = "hi", result: String = "ok") =
        """{"id":"$id","botId":"b1","status":"$status","prompt":"$prompt","result":"$result","startedAt":"2026-11-14T09:00:00Z"}"""

    private fun bot(queued: String = "[]") = Api.JSON.decodeFromString(Bot.serializer(), """{"id":"b1","name":"Ops","queued":$queued}""")

    @Test fun takeBackTakesAWaitingMessageOffBotdotAndPutsItBackInTheBox() = runTest {
        var waits = """[{"id":"q1","text":"Later please"}]"""
        val fake = FakeBotdot { a ->
            when {
                a.method == "DELETE" && a.path == "/bots/b1/queued/q1" -> { waits = "[]"; 200 to """{"text":"Later please","attachments":[]}""" }
                a.path == "/bots" -> 200 to """[{"id":"b1","name":"Ops","queued":$waits}]"""
                else -> 200 to "[]"
            }
        }
        val (store, chat) = chat(fake)
        store.bots.set(listOf(bot(waits)))
        chat.start()
        until("the message waits") { chat.state.value.queued.map { it.id } == listOf("q1") }
        chat.takeBack(chat.state.value.queued.single())
        until("it is taken back") { fake.asked().any { it.method == "DELETE" && it.path == "/bots/b1/queued/q1" } && chat.state.value.queued.isEmpty() }
        assertEquals("Later please", chat.takeFailed(), "its words come back into the box")
    }

    @Test fun stopAsksBotdotToStopTheRunThatGoesOn() = runTest {
        val fake = FakeBotdot { a ->
            when {
                a.method == "POST" && a.path == "/runs/r1/stop" -> 200 to "{}"
                a.path == "/runs" -> 200 to "[${run("r1", status = "running", result = "")}]"
                else -> 404 to "{}"
            }
        }
        val (_, chat) = chat(fake)
        chat.start()
        until("the run is at work") { chat.state.value.running }
        chat.stopRun()
        until("stop is asked") { fake.asked().any { it.method == "POST" && it.path == "/runs/r1/stop" } }
        until("the notice says so") { chat.state.value.notice == "Stopping…" }
    }

    @Test fun aRunEventOfThisBotReadsItsNewestRunsAgain() = runTest {
        var newer = false
        val fake = FakeBotdot { a ->
            if (a.path == "/runs") 200 to if (newer) "[${run("r2", result = "Done")},${run("r1")}]" else "[${run("r1")}]" else 404 to "{}"
        }
        val (_, chat) = chat(fake)
        chat.start()
        until("its first page") { chat.state.value.runs.map { it.run.id } == listOf("r1") }
        newer = true
        events.emit(FeedEvent(null, "run_end", buildJsonObject { put("botId", "b1") }))
        until("the new run is in") { chat.state.value.runs.map { it.run.id } == listOf("r2", "r1") }
        events.emit(FeedEvent(null, "run_end", buildJsonObject { put("botId", "other") }))
        val asks = fake.asked().size
        advanceTimeBy(1_000); runCurrent()
        assertEquals(asks, fake.asked().size, "another bot's run asks nothing")
    }

    @Test fun scrolledToTheTopTheRunsBeforeAreRead() = runTest {
        val page = (40 downTo 1).joinToString(",") { run("n$it") }
        val fake = FakeBotdot { a ->
            when {
                a.path == "/runs" && "before=n1" in a.query -> 200 to "[${run("o1")}]"
                a.path == "/runs" -> 200 to "[$page]"
                else -> 404 to "{}"
            }
        }
        val (_, chat) = chat(fake)
        chat.start()
        until("its first page") { chat.state.value.runs.size == 40 }
        chat.loadOlder()
        until("the page before") { chat.state.value.runs.lastOrNull()?.run?.id == "o1" }
        assertEquals(41, chat.state.value.runs.size)
    }

    @Test fun aWaitingMessageWhoseTurnCameIsShownUntilItsRunIsIn() = runTest {
        var waits = """[{"id":"q1","text":"Later please"}]"""
        val fake = FakeBotdot { a ->
            when {
                a.path == "/runs/q1" -> 200 to run("q1", status = "running", prompt = "Later please", result = "")
                a.path == "/runs" -> 200 to "[]" // the list has not caught up yet: the run is found by its id
                a.path == "/bots" -> 200 to """[{"id":"b1","name":"Ops","queued":$waits}]"""
                else -> 404 to "{}"
            }
        }
        val (store, chat) = chat(fake)
        store.bots.set(listOf(bot(waits)))
        chat.start()
        until("the message waits") { chat.state.value.queued.isNotEmpty() }
        waits = "[]"
        store.bots.set(listOf(bot())) // its turn came: it left the list without being taken back
        until("its run is in the chat") { chat.state.value.runs.any { it.run.id == "q1" } }
        assertTrue(chat.state.value.started.isEmpty(), "drawn once: as its run, not also as the message on its way")
        assertTrue(chat.state.value.queued.isEmpty())
    }

    @Test fun aSentMessageCarriesItsFileAndLeavesTheBoxEmpty() = runTest {
        var sent = false
        val fake = FakeBotdot { a ->
            when {
                a.method == "POST" && a.path == "/bots/b1/run" -> { sent = true; 200 to run("r9", status = "running", prompt = "Look at this", result = "") }
                a.path == "/runs" -> 200 to if (sent) "[${run("r9", status = "running", prompt = "Look at this", result = "")}]" else "[]"
                else -> 404 to "{}"
            }
        }
        val (_, chat) = chat(fake)
        chat.start()
        val file = Attachment("photo.jpeg", "f1")
        chat.pick(file)
        assertTrue(chat.send("Look at this"))
        val post = fake.asked().single { it.method == "POST" && it.path == "/bots/b1/run" }
        assertTrue("\"prompt\":\"Look at this\"" in post.body, post.body)
        assertTrue("\"file\":\"f1\"" in post.body, post.body)
        assertEquals(emptyList(), chat.state.value.files)
        until("its run is in the chat") { chat.state.value.runs.any { it.run.id == "r9" } }
    }

    @Test fun aRunFoundWhileTheFirstPageIsOnItsWayStaysWhenThatPageComes() = runTest {
        var waits = """[{"id":"q1","text":"Later please"}]"""
        val asked = CompletableDeferred<Unit>()
        val late = CompletableDeferred<Unit>()
        val fake = FakeBotdot { a ->
            when {
                a.path == "/runs/q1" -> 200 to run("q1", status = "running", prompt = "Later please", result = "")
                // The first page is from before q1 began, and comes last. Only it has r1, which tells when it is in.
                a.path == "/runs" -> if (asked.complete(Unit)) { late.await(); 200 to "[${run("r1")}]" } else 200 to "[]"
                a.path == "/bots" -> 200 to """[{"id":"b1","name":"Ops","queued":$waits}]"""
                else -> 404 to "{}"
            }
        }
        val (store, chat) = chat(fake)
        store.bots.set(listOf(bot(waits)))
        chat.start()
        until("the first page is asked for") { asked.isCompleted && chat.state.value.queued.isNotEmpty() }
        waits = "[]"
        store.bots.set(listOf(bot())) // its turn came
        until("its run is in the chat") { chat.state.value.runs.any { it.run.id == "q1" } }
        late.complete(Unit)
        until("the first page is in") { chat.state.value.runs.any { it.run.id == "r1" } }
        assertEquals(listOf("q1", "r1"), chat.state.value.runs.map { it.run.id }, "the run stays beside the page")
        chat.stop()
    }

    @Test fun aSentMessagesRunStaysWhenTheFirstPageComesAfterIt() = runTest {
        val asked = CompletableDeferred<Unit>()
        val late = CompletableDeferred<Unit>()
        val going = run("r9", status = "running", prompt = "Look at this", result = "")
        val fake = FakeBotdot { a ->
            when {
                a.method == "POST" && a.path == "/bots/b1/run" -> 200 to going
                a.path == "/runs" -> if (asked.complete(Unit)) { late.await(); 200 to "[${run("r1")}]" } else 200 to "[$going]"
                else -> 404 to "{}"
            }
        }
        val (_, chat) = chat(fake)
        chat.start()
        until("the first page is asked for") { asked.isCompleted }
        assertTrue(chat.send("Look at this"))
        assertEquals(listOf("r9"), chat.state.value.runs.map { it.run.id })
        late.complete(Unit)
        until("the first page is in") { chat.state.value.runs.any { it.run.id == "r1" } }
        assertEquals(listOf("r9", "r1"), chat.state.value.runs.map { it.run.id }, "the run stays beside the page")
        chat.stop()
    }

    @Test fun aSentMessagesRunStaysWhenALookAtTheNewestRunsComesAfterIt() = runTest {
        var looks = false
        val asked = CompletableDeferred<Unit>()
        val late = CompletableDeferred<Unit>()
        val going = run("r9", status = "running", prompt = "Look at this", result = "")
        var sent = false
        val fake = FakeBotdot { a ->
            when {
                a.method == "POST" && a.path == "/bots/b1/run" -> { sent = true; 200 to going }
                // The look the feed asked for is from before r9 began; its r1 reads otherwise, which tells when it is in.
                a.path == "/runs" && looks && asked.complete(Unit) -> { late.await(); 200 to "[${run("r1", result = "as the look read it")}]" }
                a.path == "/runs" -> 200 to if (sent) "[$going,${run("r1")}]" else "[${run("r1")}]"
                else -> 404 to "{}"
            }
        }
        val (_, chat) = chat(fake)
        chat.start()
        until("its first page") { chat.state.value.runs.map { it.run.id } == listOf("r1") }
        looks = true
        events.emit(FeedEvent(null, "run_end", buildJsonObject { put("botId", "b1") }))
        until("the newest runs are asked for") { asked.isCompleted }
        assertTrue(chat.send("Look at this"))
        assertEquals(listOf("r9", "r1"), chat.state.value.runs.map { it.run.id })
        late.complete(Unit)
        until("the look is in") { chat.state.value.runs.any { it.run.result == "as the look read it" } }
        assertEquals(listOf("r9", "r1"), chat.state.value.runs.map { it.run.id }, "the run stays beside what the look brought")
        chat.stop()
    }

    @Test fun aRunBotdotNoLongerHasGoesWhenTheChatIsReadAgain() = runTest {
        var gone = false
        val fake = FakeBotdot { a -> if (a.path == "/runs") 200 to if (gone) "[${run("r1")}]" else "[${run("r2", status = "running", result = "")},${run("r1")}]" else 404 to "{}" }
        val (_, chat) = chat(fake)
        chat.start()
        until("its first page") { chat.state.value.runs.map { it.run.id } == listOf("r2", "r1") }
        gone = true
        events.emit(FeedEvent(null, "reset", buildJsonObject {}))
        until("the run is gone") { chat.state.value.runs.map { it.run.id } == listOf("r1") }
        chat.stop()
    }

    @Test fun olderRunsReadWhileTheNewestPageIsOnItsWayAreNotPutAboveIt() = runTest {
        fun at(id: String, hour: String, result: String = "ok") =
            """{"id":"$id","botId":"b1","status":"success","prompt":"hi","result":"$result","startedAt":"2026-11-14T$hour:00:00Z"}"""
        fun page(result: String) = (40 downTo 1).joinToString(",", "[", "]") { at("n$it", "09", result) }
        var again = false
        val asked = CompletableDeferred<Unit>()
        val late = CompletableDeferred<Unit>()
        val fake = FakeBotdot { a ->
            when {
                a.path == "/runs" && "before=n1" in a.query -> 200 to "[${at("o1", "08")}]"
                a.path == "/runs" && again -> { asked.complete(Unit); late.await(); 200 to page("read again") }
                a.path == "/runs" -> 200 to page("ok")
                else -> 404 to "{}"
            }
        }
        val (_, chat) = chat(fake)
        chat.start()
        until("its first page") { chat.state.value.runs.size == 40 }
        again = true
        events.emit(FeedEvent(null, "reset", buildJsonObject {}))
        until("the newest page is asked for again") { asked.isCompleted }
        chat.loadOlder()
        until("the page before") { chat.state.value.runs.lastOrNull()?.run?.id == "o1" }
        late.complete(Unit)
        until("the newest page is in") { chat.state.value.runs.any { it.run.result == "read again" } }
        assertEquals((40 downTo 1).map { "n$it" }, chat.state.value.runs.map { it.run.id }, "from scratch: older runs are read again as the chat is scrolled")
        chat.stop()
    }

    @Test fun aSendThatEndsAfterTheChatWasLeftFollowsNoRun() = runTest {
        val answer = CompletableDeferred<Unit>()
        var sent = false
        val going = run("r9", status = "running", prompt = "Look", result = "")
        val fake = FakeBotdot { a ->
            when {
                a.method == "POST" && a.path == "/bots/b1/run" -> { answer.await(); sent = true; 200 to going }
                a.path == "/runs" -> 200 to if (sent) "[$going]" else "[]" // botdot lists the run that goes on
                else -> 404 to "{}"
            }
        }
        val (_, chat) = chat(fake)
        chat.start()
        val sending = backgroundScope.async { chat.send("Look") }
        until("the message is on its way") { fake.asked().any { it.method == "POST" } }
        chat.stop() // the owner went back while it was sent
        answer.complete(Unit)
        assertTrue(sending.await(), "the send goes on")
        advanceTimeBy(1_000); runCurrent()
        withContext(Dispatchers.Default) { delay(100) }
        assertTrue(fake.asked().none { it.path.endsWith("/stream") }, "no run's stream is opened for a chat that was left: ${fake.asked().map { it.path }}")
    }

    @Test fun aReplyToATaskGoesWithTheNextMessageAndThenIsGone() = runTest {
        val fake = FakeBotdot { a ->
            when {
                a.path == "/runs" -> 200 to """[${run("r1", prompt = "Plan my week\\nwith care")},""" +
                    """{"id":"s1","botId":"b1","kind":"script","status":"success","prompt":"tidy","startedAt":"2026-11-14T08:00:00Z"}]"""
                a.method == "POST" && a.path == "/bots/b1/run" -> 200 to run("r2", status = "running", prompt = "And Friday")
                else -> 404 to "{}"
            }
        }
        val store = Store(backgroundScope, MutableStateFlow(fake.api))
        runCurrent() // the store reads its botdot afresh once it runs: what is set comes after
        store.version.set(VersionInfo(features = listOf("reply-to")))
        val chat = BotChat(backgroundScope, fake.api, store, events, "b1")
        chat.start()
        until("its runs") { chat.state.value.runs.size == 2 }
        assertTrue(chat.replies("r1"))
        assertFalse(chat.replies("s1"), "a script's run takes no reply")
        chat.replyTo("r1")
        assertEquals("Reply to: Plan my week", chat.state.value.replying)
        assertTrue(chat.send("And Friday"))
        val post = fake.asked().single { it.method == "POST" }
        assertTrue("\"replyTo\":\"r1\"" in post.body, post.body)
        assertNull(chat.state.value.replying, "sent: the next message is a new one")
        chat.replyTo("r1")
        chat.clearReply()
        assertNull(chat.state.value.replying)
        chat.stop()
    }

    @Test fun aBotdotWithoutRepliesOffersNone() = runTest {
        val fake = FakeBotdot { a -> if (a.path == "/runs") 200 to "[${run("r1")}]" else 404 to "{}" }
        val (_, chat) = chat(fake)
        chat.start()
        until("its run") { chat.state.value.runs.size == 1 }
        assertFalse(chat.replies("r1"))
        chat.replyTo("r1")
        assertNull(chat.state.value.replying)
        chat.stop()
    }

    @Test fun aReplyOnAnEarlierRoundRepliesToTheNewestWithTheFirstRequest() = runTest {
        val fake = FakeBotdot { a ->
            when {
                a.path == "/runs" -> 200 to """[
                    {"id":"r2","botId":"b1","status":"success","prompt":"And Friday?","result":"Friday too","replyTo":"r1","startedAt":"2026-11-14T09:05:00Z"},
                    {"id":"r1","botId":"b1","status":"success","prompt":"Plan my week","result":"Planned","startedAt":"2026-11-14T09:00:00Z"}]"""
                a.method == "POST" && a.path == "/bots/b1/run" -> 200 to run("r3", status = "running", prompt = "And Saturday")
                else -> 404 to "{}"
            }
        }
        val store = Store(backgroundScope, MutableStateFlow(fake.api))
        runCurrent()
        store.version.set(VersionInfo(features = listOf("reply-to")))
        val chat = BotChat(backgroundScope, fake.api, store, events, "b1")
        chat.start()
        until("its rounds") { chat.state.value.runs.size == 2 }
        chat.replyTo("r1") // the block's earlier round, pressed
        assertEquals("Reply to: Plan my week", chat.state.value.replying, "the block's first request")
        assertTrue(chat.send("And Saturday"))
        val post = fake.asked().single { it.method == "POST" }
        assertTrue("\"replyTo\":\"r2\"" in post.body, "to the newest round: ${post.body}")
    }

    private val steps = """{"steps":[{"text":"Read the brief","status":"done"},{"text":"Draft it","status":"doing","doing":"Writing the intro"},{"text":"Send it","status":"todo"}]}"""

    /** A plan memory kept in a map, as the phone keeps it in its defaults. */
    private class Kept : PlanMemory.Keep {
        val map = HashMap<String, String>()
        override fun read(key: String) = map[key]
        override fun write(key: String, value: String) { map[key] = value }
    }

    @Test fun theRunAtWorksPlanIsDockedFoldedAndItsFoldIsKept() = runTest {
        val fake = FakeBotdot { a ->
            if (a.path == "/runs") 200 to """[{"id":"r1","botId":"b1","status":"running","prompt":"hi","startedAt":"2026-11-14T09:00:00Z","plan":$steps}]"""
            else 404 to "{}"
        }
        val keep = Kept()
        val store = Store(backgroundScope, MutableStateFlow(fake.api))
        store.version.set(VersionInfo(features = emptyList()))
        val chat = BotChat(backgroundScope, fake.api, store, events, "b1", PlanMemory(keep))
        chat.start()
        until("the plan") { chat.state.value.plan != null }
        val dock = chat.state.value.plan!!
        assertFalse(dock.stopped)
        assertTrue(dock.folded, "folded by default: the phone's one line")
        assertEquals("step 2 of 3", dock.stepLine)
        assertEquals("1 of 3", dock.doneLine)
        assertEquals("Writing the intro", dock.now)
        chat.foldPlan(false)
        assertFalse(chat.state.value.plan!!.folded)
        assertFalse(PlanMemory(keep).folded("bot:b1"), "kept: open again next time")
        chat.stop()
    }

    @Test fun aPlanStoppedBeforeItWasDoneSaysWhereAndIsDismissedForGood() = runTest {
        val fake = FakeBotdot { a ->
            if (a.path == "/runs") 200 to """[{"id":"r2","botId":"b1","status":"error","prompt":"hi","startedAt":"2026-11-14T09:00:00Z","plan":$steps}]"""
            else 404 to "{}"
        }
        val keep = Kept()
        val store = Store(backgroundScope, MutableStateFlow(fake.api))
        store.version.set(VersionInfo(features = emptyList()))
        val chat = BotChat(backgroundScope, fake.api, store, events, "b1", PlanMemory(keep))
        chat.start()
        until("the plan") { chat.state.value.plan != null }
        val dock = chat.state.value.plan!!
        assertTrue(dock.stopped)
        assertEquals("Stopped at step 2 of 3", dock.stoppedLine)
        assertEquals("1 step done", dock.doneSteps)
        assertEquals("Draft it", dock.stoppedAt)
        assertEquals("1 step not started", dock.notStarted)
        chat.dismissPlan()
        assertNull(chat.state.value.plan)
        assertTrue(PlanMemory(keep).dismissed("r2"), "kept: gone next time too")
        chat.stop()
    }

    @Test fun theNewestRepliesChoicesAndQuestionsAreAnsweredToItsRun() = runTest {
        val asking = """{"id":"r2","botId":"b1","status":"success","prompt":"hi","result":"Ship now?","choices":["Now","Wait"],"yes":0,
            "questions":["When?","Where?"],"questionChoices":[["Mon"],null],"startedAt":"2026-11-14T09:01:00Z"}"""
        val fake = FakeBotdot { a ->
            when {
                a.path == "/runs" -> 200 to "[$asking,${run("r1", result = "Old")}]"
                a.method == "POST" && a.path == "/bots/b1/run" -> 200 to run("r3", status = "running", prompt = "Now")
                else -> 404 to "{}"
            }
        }
        val (_, chat) = chat(fake)
        chat.start()
        until("its runs") { chat.state.value.runs.size == 2 }
        val (newest, older) = chat.state.value.runs
        assertEquals(listOf("Now", "Wait"), newest.choices)
        assertEquals(0, newest.yes)
        assertEquals(listOf("When?", "Where?"), newest.questions)
        assertEquals(listOf(listOf("Mon"), emptyList()), newest.questionChoices)
        assertTrue(older.choices.isEmpty() && older.questions.isEmpty(), "only the newest reply's")
        assertTrue(chat.answer("r2", "Now"))
        assertFalse(chat.answerQuestions("r2", listOf("", " ")), "every box empty: nothing sent")
        assertTrue(chat.answerQuestions("r2", listOf("Mon", "")))
        val posts = fake.asked().filter { it.method == "POST" }
        assertEquals(2, posts.size)
        assertTrue(posts.all { "\"answers\":\"r2\"" in it.body }, "each answers its run: ${posts.map { it.body }}")
        assertTrue("\"prompt\":\"Now\"" in posts[0].body)
        assertTrue("When?\\n→ Mon\\n\\nWhere?\\n→ –" in posts[1].body, posts[1].body)
    }

    @Test fun anAnswerViewsSendGoesAsTheOwnersOwnMessageWithItsKeyAndTheChatReadsItAfterTheReply() = runTest {
        var sent = false
        // The owner's own messages: each run's prompt is what they wrote.
        fun mine(id: String, prompt: String, at: Int, status: String = "success") =
            """{"id":"$id","botId":"b1","status":"$status","prompt":"$prompt","customPrompt":true,"result":"ok","startedAt":"2026-11-14T09:0$at:00Z"}"""
        val fake = FakeBotdot { a ->
            when {
                a.path == "/runs" -> 200 to (if (sent) "[${mine("r3", "Budget: 500", 3)},${mine("r2", "Plan", 2)},${mine("r1", "hi", 1)}]" else "[${mine("r2", "Plan", 2)},${mine("r1", "hi", 1)}]")
                a.method == "POST" && a.path == "/bots/b1/run" -> { sent = true; 200 to mine("r3", "Budget: 500", 3, status = "running") }
                else -> 404 to "{}"
            }
        }
        val (_, chat) = chat(fake)
        chat.start()
        until("its runs") { chat.state.value.runs.size == 2 }
        val read = chat.state.value.viewChat
        assertTrue(read.isNewest("r2") && !read.isNewest("r1"), "the newest whole reply is the one a view answers")
        assertTrue(chat.sendView("Budget: 500", "k-view"))
        val post = fake.asked().single { it.method == "POST" }
        assertTrue("\"prompt\":\"Budget: 500\"" in post.body && "\"key\":\"k-view\"" in post.body, post.body)
        assertTrue("answers" !in post.body, "a view's message is the owner's own, no answer to a question: ${post.body}")
        until("the chat reads it after the reply") { "Budget: 500" in chat.state.value.viewChat.mine("r2") }
    }

    @Test fun theSmallCrossPutsTheNewestRepliesAnswersAwayAndUndoBringsThemBack() = runTest {
        var saved = true
        val bodies = mutableListOf<String>()
        val asking = """{"id":"r2","botId":"b1","status":"success","prompt":"hi","result":"Ship now?","choices":["Now","Wait"],"yes":0,"startedAt":"2026-11-14T09:01:00Z"}"""
        val fake = FakeBotdot { a ->
            when {
                a.method == "PUT" && a.path == "/runs/r2/choices-dismissed" -> if (saved) { bodies += a.body; 200 to """{"ok":true}""" } else 500 to """{"error":"no"}"""
                a.path == "/runs" -> 200 to "[$asking,${run("r1", result = "Old")}]"
                else -> 404 to "{}"
            }
        }
        val (store, chat) = chat(fake)
        runCurrent()
        store.version.set(VersionInfo(features = listOf("choices-dismiss")))
        chat.start()
        until("its runs") { chat.state.value.runs.size == 2 }
        val (newest, older) = chat.state.value.runs
        assertTrue(newest.canDismiss && !newest.dismissed)
        assertFalse(older.canDismiss, "only a reply with answers to put away")
        chat.dismissChoices("r2", true)
        assertTrue(chat.state.value.runs.first().dismissed, "away at once, before botdot's list says so")
        assertEquals(listOf("Now", "Wait"), chat.state.value.runs.first().choices, "the answers stay: Undo needs them")
        chat.dismissChoices("r2", false)
        assertFalse(chat.state.value.runs.first().dismissed)
        assertEquals(listOf("""{"dismissed":true}""", """{"dismissed":false}"""), bodies)
        assertTrue(fake.asked().none { it.method == "POST" }, "nothing was sent to the bot")
        // Not kept on botdot: as it was before the tap, and the caller hears of it.
        saved = false
        try { chat.dismissChoices("r2", true); fail("the error was thrown") } catch (e: ApiException) { /* as expected */ }
        assertFalse(chat.state.value.runs.first().dismissed)
        chat.stop()
    }

    @Test fun aReplyWhoseAnswersWerePutAwayKeepsItsRowForUndoThoughItsQuestionHasEnded() = runTest {
        // Putting the answers away ends the question on botdot (no `asks` for the run, none on the bot): the reply is no
        // longer answerable here, yet its row stays so that "Answers hidden · Undo" has something to bring back.
        val away = """{"id":"r1","botId":"b1","status":"success","prompt":"hi","result":"Ship now?","choices":["Now","Wait"],"yes":0,"choicesDismissed":true,"startedAt":"2026-11-14T09:01:00Z"}"""
        val kept = """{"id":"r0","botId":"b1","status":"success","prompt":"hi","result":"Ship later?","choices":["Now","Wait"],"yes":0,"startedAt":"2026-11-14T09:00:00Z"}"""
        val fake = FakeBotdot { a -> if (a.path == "/runs") 200 to "[${run("r2")},$away,$kept]" else 404 to "{}" }
        val (store, chat) = chat(fake)
        runCurrent()
        store.version.set(VersionInfo(features = listOf("choices-dismiss")))
        chat.start()
        until("its runs") { chat.state.value.runs.size == 3 }
        val (_, dismissed, plain) = chat.state.value.runs
        assertEquals(listOf("Now", "Wait"), dismissed.choices)
        assertTrue(dismissed.dismissed && dismissed.canDismiss)
        assertTrue(plain.choices.isEmpty() && !plain.dismissed, "an older reply with answers nobody put away asks nothing: no row")
        chat.stop()
    }

    @Test fun aReplyBotdotKeptDismissedIsReadDismissedAndAnOlderBotdotOffersNoCross() = runTest {
        val asking = """{"id":"r2","botId":"b1","status":"success","prompt":"hi","result":"Ship now?","choices":["Now","Wait"],"choicesDismissed":true,"startedAt":"2026-11-14T09:01:00Z"}"""
        val fake = FakeBotdot { a -> if (a.path == "/runs") 200 to "[$asking]" else 404 to "{}" }
        val (_, chat) = chat(fake) // features: none
        chat.start()
        until("its runs") { chat.state.value.runs.size == 1 }
        val newest = chat.state.value.runs.first()
        assertTrue(newest.dismissed)
        assertFalse(newest.canDismiss, "no choices-dismiss in features: no ×")
        chat.stop()
    }

    /** A reply with choices and a question box, [asks] when it says it asks. */
    private fun choosing(id: String, at: String, status: String = "success", asks: Boolean = false) =
        """{"id":"$id","botId":"b1","status":"$status","prompt":"hi","result":"Ship?","choices":["Yes","No"],"yes":0,""" +
            """"questions":["When?"],"asks":$asks,"startedAt":"2026-11-14T09:0$at:00Z"}"""

    /** The chat's replies, newest first, each with whether its choices and boxes show. */
    private suspend fun TestScope.answerable(runs: List<String>, asksRuns: List<String>): List<Pair<String, Boolean>> {
        val open = asksRuns.drop(1).joinToString(",") { """{"runId":"$it"}""" }
        val asks = asksRuns.firstOrNull()?.let { """{"text":"Ship?","runId":"$it","open":[$open]}""" } ?: "null"
        val fake = FakeBotdot { a -> if (a.path == "/runs") 200 to runs.joinToString(",", "[", "]") else 404 to "{}" }
        val (store, chat) = chat(fake)
        runCurrent()
        store.bots.set(listOf(Api.JSON.decodeFromString(Bot.serializer(), """{"id":"b1","name":"Ops","queued":[],"asks":$asks}""")))
        chat.start()
        until("its runs") { chat.state.value.runs.size == runs.size }
        chat.stop()
        return chat.state.value.runs.map { it.run.id to (it.choices.isNotEmpty() && it.questions.isNotEmpty()) }
    }

    @Test fun anOpenQuestionOlderThanTheNewestReplyIsStillAnswered() = runTest {
        assertEquals(listOf("r3" to false, "r2" to true), answerable(listOf(choosing("r3", "3", asks = true), choosing("r2", "2")), listOf("r2")))
    }

    @Test fun theNewestReplyThatAsksIsAnsweredOnlyWhereTheBotKeepsItsQuestion() = runTest {
        assertEquals(listOf("r3" to false), answerable(listOf(choosing("r3", "3", asks = true)), emptyList()), "asks, but not among the bot's questions")
    }

    @Test fun aNewestReplyStillRunningOrFailedIsNotAnswered() = runTest {
        assertEquals(listOf("r5" to false), answerable(listOf(choosing("r5", "5", status = "running")), emptyList()))
        assertEquals(listOf("r6" to false), answerable(listOf(choosing("r6", "6", status = "error")), emptyList()))
        assertEquals(listOf("r7" to false), answerable(listOf(choosing("r7", "7", status = "error")), listOf("r7")), "a failed one, even asked in")
    }
    @Test fun aRunsStepLineFollowsItsLineItsStepsAndItsWaitAndAPlainFinishedRunHasNone() = runTest {
        val working = """{"id":"r1","botId":"b1","status":"running","prompt":"Ship it","startedAt":"2026-11-14T09:00:00Z","steps":{"count":2,"rows":[{"text":"Reading a.js"}]}}"""
        val asking = """{"id":"r3","botId":"b1","status":"running","prompt":"Deploy","startedAt":"2026-11-14T09:01:00Z","waitingFor":"ok"}"""
        val fake = FakeBotdot { a -> if (a.path == "/runs") 200 to "[$asking,$working,${run("r2")}]" else 200 to "[]" }
        val (store, chat) = chat(fake)
        chat.start()
        until("the runs are read") { chat.state.value.runs.size == 3 }
        fun steps(id: String) = chat.state.value.runs.first { it.run.id == id }.steps
        assertNull(steps("r2"), "a plain finished run has no step line")
        with(steps("r1")!!) {
            assertEquals(2, count, "the run's own count")
            assertFalse(held)
            assertEquals("Working, 2 steps", label)
        }
        assertTrue(steps("r3")!!.held, "it waits for the owner's OK (waitsForOk)")
        assertEquals(OpeningLine.WAITING_FOR_OK, steps("r3")!!.now)
        store.lines.say("bot:b1", "Reading a.js", "r1")
        until("its line comes") { steps("r1")?.label == "Reading a.js, 2 steps" }
        store.lines.counted("r1", 5)
        until("its count, the larger") { steps("r1")?.count == 5 }
        store.lines.counted("r1", 1)
        until("never under its own") { steps("r1")?.count == 2 }
        store.lines.waiting("bot:b1", "r1", true)
        until("it waits (heldRuns)") { steps("r1")?.held == true }
        assertEquals("${OpeningLine.WAITING_FOR_OK}, 2 steps", steps("r1")!!.label)
    }

    // What was said in a voice conversation (ADR 328): sent as a message marked `voice`, with no message box to go back to.

    @Test fun aSpokenTurnMadeWhileATypedMessageIsOnItsWayWaitsForItAndIsThenSent() = runTest {
        val release = CompletableDeferred<Unit>()
        var posts = 0
        val fake = FakeBotdot { a ->
            when {
                a.method == "POST" && a.path == "/bots/b1/run" -> { if (++posts == 1) release.await(); 200 to run("r$posts") }
                else -> 200 to "[]"
            }
        }
        val (_, chat) = chat(fake)
        val typed = backgroundScope.async { chat.submit("typed", emptyList()) }
        until("the typed message is on its way") { fake.asked().any { it.path == "/bots/b1/run" } }
        val spoken = backgroundScope.async { chat.sendSpoken("spoken") }
        advanceTimeBy(500); runCurrent()
        withContext(Dispatchers.Default) { delay(50) }
        assertEquals(1, fake.asked().count { it.path == "/bots/b1/run" }, "the spoken turn waits: it is not sent beside the typed one")
        assertFalse(spoken.isCompleted, "and is not refused either")
        release.complete(Unit)
        until("the spoken turn is sent") { fake.asked().count { it.path == "/bots/b1/run" } == 2 }
        assertTrue(typed.await(), "the typed message went")
        assertNull(spoken.await(), "the spoken one went")
        val bodies = fake.asked().filter { it.path == "/bots/b1/run" }.map { Api.JSON.parseToJsonElement(it.body).jsonObject }
        assertEquals(listOf("typed", "spoken"), bodies.map { it["prompt"]!!.jsonPrimitive.content }, "in the order they were made")
        assertNull(bodies[0]["voice"], "typed: not marked")
        assertEquals(true, bodies[1]["voice"]?.jsonPrimitive?.boolean, "spoken: marked as spoken")
        val keys = bodies.map { it["key"]!!.jsonPrimitive.content }
        assertTrue(keys[0].isNotEmpty() && keys[1].isNotEmpty() && keys[0] != keys[1], "the spoken turn has a key of its own: $keys")
    }

    @Test fun aSpokenTurnThatCutTheVoiceOffSendsWhatWasLeftUnsaidAndOneThatDidNotSendsNothingOfIt() = runTest {
        var posts = 0
        val fake = FakeBotdot { a -> if (a.method == "POST" && a.path == "/bots/b1/run") 200 to run("r${++posts}") else 200 to "[]" }
        val (_, chat) = chat(fake)
        assertNull(chat.sendSpoken("no, go on", unsaid = "The second step is to open the settings."))
        assertNull(chat.sendSpoken("and then"))
        val bodies = fake.asked().filter { it.path == "/bots/b1/run" }.map { Api.JSON.parseToJsonElement(it.body).jsonObject }
        assertEquals("The second step is to open the settings.", bodies[0]["unsaid"]?.jsonPrimitive?.content)
        assertEquals(true, bodies[0]["voice"]?.jsonPrimitive?.boolean)
        assertNull(bodies[1]["unsaid"], "nothing was cut off: nothing is sent")
    }

    @Test fun aSpokenTurnThatFailedSaysWhyAndLeavesTheMessageBoxAlone() = runTest {
        val fake = FakeBotdot { a ->
            if (a.method == "POST" && a.path == "/bots/b1/run") 422 to """{"error":"That is too long"}""" else 200 to "[]"
        }
        val (_, chat) = chat(fake)
        val said = chat.sendSpoken("spoken")
        assertEquals(true, said?.startsWith("Not sent: That is too long."), "the line that says why: $said")
        assertNull(chat.takeFailed(), "its words are not put back in the message box")
        assertNull(chat.state.value.sent, "nothing is left on its way")
        chat.outbox.edited() // the outbox of a chat is kept by the app, so by every test: its note must not outlive this one (BotChatTest reads a fresh chat's)
    }
}
