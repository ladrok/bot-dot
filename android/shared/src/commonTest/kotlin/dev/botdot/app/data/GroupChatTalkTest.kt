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
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlin.test.fail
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
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.put

/**
 * A group's chat (GroupChat) talking to a fake botdot (Ktor's MockEngine, as BotChatTalkTest): a send to the group,
 * each member's turn under its own name with its line, a tapped answer with its question above it, the notes, Stop
 * all, and a chat that was left following no run.
 */
class GroupChatTalkTest {
    private data class Asked(val method: String, val path: String, val query: String, val body: String)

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

    private fun TestScope.chat(fake: FakeBotdot, features: List<String> = emptyList()): Pair<Store, GroupChat> {
        val store = Store(backgroundScope, MutableStateFlow(fake.api))
        runCurrent() // the Store takes its botdot first, and starts from nothing: what is set here comes after
        store.version.set(VersionInfo(features = features))
        store.bots.set(listOf(bot("b1", "Coder", "#7f77dd"), bot("b2", "Reviewer", "#d4537e")))
        store.groups.set(Group.list("""[{"id":"g1","name":"Dev","members":["b1","b2"]}]"""))
        return store to GroupChat(backgroundScope, fake.api, store, events, "g1")
    }

    private suspend fun TestScope.until(what: String, done: suspend () -> Boolean) = waitUntil(what, advanceBy = 50, done = done)

    private fun bot(id: String, name: String, color: String) = Api.JSON.decodeFromString(Bot.serializer(), """{"id":"$id","name":"$name","color":"$color"}""")

    private fun reply(id: String, botId: String, result: String, at: String, extra: String = "") =
        """{"type":"reply","id":"$id","at":"$at","run":{"id":"$id","botId":"$botId","status":"success","result":"$result","startedAt":"$at","groupMessageId":"m1"$extra}}"""

    private fun message(id: String, text: String, at: String, extra: String = "") = """{"type":"message","id":"$id","text":"$text","at":"$at"$extra}"""

    private fun page(items: List<String>, working: String = "[]", asks: String = "null", limit: String = "null") =
        """{"items":[${items.joinToString(",")}],"more":false,"working":$working,"asks":$asks,"limit":$limit}"""

    @Test fun aMessageSentToTheGroupGoesToBotdotAndStandsInTheChat() = runTest {
        var sent = false
        val fake = FakeBotdot { a ->
            when {
                a.method == "POST" && a.path == "/group-chats/g1/messages" -> { sent = true; 200 to message("m1", "Ship it?", "2026-11-14T09:00:00Z", ""","to":["b1","b2"]""") }
                a.path == "/group-chats/g1/chat" -> 200 to page(if (sent) listOf(message("m1", "Ship it?", "2026-11-14T09:00:00Z")) else emptyList())
                else -> 404 to "{}"
            }
        }
        val (_, chat) = chat(fake)
        chat.start()
        until("the chat is read") { chat.state.value.loaded }
        assertTrue("Coder and Reviewer" in chat.state.value.empty, chat.state.value.empty)
        assertTrue(chat.state.value.showsEmpty)
        assertEquals(4, chat.state.value.room, "a group of two takes four more")
        assertTrue(chat.send("Ship it?"))
        val post = fake.asked().single { it.method == "POST" }
        assertTrue("\"text\":\"Ship it?\"" in post.body, post.body)
        until("the message is in the chat") { chat.state.value.rows.map { it.id } == listOf("m1") }
        assertNull(chat.state.value.sent, "drawn once: as the server's message, not also as the one on its way")
        assertEquals("Ship it?", chat.state.value.rows.single().message?.message?.text)
    }

    @Test fun anAnswerViewsSendGoesAsTheOwnersOwnMessageWithItsKeyAndTheChatReadsItAfterTheReply() = runTest {
        var sent = false
        val first = listOf(message("m1", "Plan it", "2026-11-14T09:00:00Z"), reply("r1", "b1", "Budget?", "2026-11-14T09:01:00Z"))
        val fake = FakeBotdot { a ->
            when {
                a.method == "POST" && a.path == "/group-chats/g1/messages" -> { sent = true; 200 to message("m2", "Budget: 500", "2026-11-14T09:02:00Z") }
                a.path == "/group-chats/g1/chat" -> 200 to page(if (sent) first + message("m2", "Budget: 500", "2026-11-14T09:02:00Z") else first)
                else -> 404 to "{}"
            }
        }
        val (_, chat) = chat(fake)
        chat.start()
        until("the chat is read") { chat.state.value.rows.size == 2 }
        assertTrue(chat.state.value.viewChat.isNewest("r1"), "the member's reply is the one a view answers")
        assertTrue(chat.sendView("Budget: 500", "k-view"))
        val post = fake.asked().single { it.method == "POST" }
        assertTrue("\"text\":\"Budget: 500\"" in post.body && "\"key\":\"k-view\"" in post.body, post.body)
        until("the chat reads it after the reply") { chat.state.value.viewChat.mine("r1") == listOf("Budget: 500") }
    }

    @Test fun eachMembersTurnHasItsLineAndItsReplyStandsUnderItsName() = runTest {
        var done = false
        val fake = FakeBotdot { a ->
            when {
                a.path == "/group-chats/g1/chat" -> 200 to if (done) page(listOf(message("m1", "Ship it?", "2026-11-14T09:00:00Z"), reply("r1", "b1", "Tests pass.", "2026-11-14T09:01:00Z")))
                    else page(listOf(message("m1", "Ship it?", "2026-11-14T09:00:00Z", ""","next":["b2"]""")), working = """[{"botId":"b1","runId":"r1","messageId":"m1","openingLine":"Running the tests"}]""")
                else -> 404 to "{}"
            }
        }
        val (store, chat) = chat(fake)
        chat.start()
        until("the member is at work") { chat.state.value.turns.isNotEmpty() }
        val turn = chat.state.value.turns.single()
        assertEquals("Coder · Running the tests…", turn.line)
        assertEquals("#7f77dd", turn.color)
        assertEquals(listOf("Reviewer"), chat.state.value.next.map { it.name }, "who is next, of the message at work")
        // The feed says the turn waits for the owner's OK (TurnLines): its line says so.
        store.handle(FeedEvent(null, "group_run_waits", buildJsonObject { put("groupId", "g1"); put("botId", "b1"); put("runId", "r1"); put("waitingFor", "ok") }))
        until("its line waits for the OK") { chat.state.value.turns.firstOrNull()?.held == true }
        assertEquals("Coder · Waiting for your OK", chat.state.value.turns.single().line)
        done = true
        events.emit(FeedEvent(null, "group_run_finished", buildJsonObject { put("groupId", "g1"); put("botId", "b1"); put("id", "r1") }))
        until("its reply is in") { chat.state.value.rows.any { it.reply != null } }
        val r = chat.state.value.rows.last().reply!!
        assertEquals("Coder", r.name)
        assertEquals("Tests pass.", r.reply)
        assertTrue(chat.state.value.turns.isEmpty())
        events.emit(FeedEvent(null, "group_run_finished", buildJsonObject { put("groupId", "other"); put("id", "x") }))
        val asks = fake.asked().size
        advanceTimeBy(1_000); runCurrent()
        assertEquals(asks, fake.asked().size, "another group's event asks nothing")
    }

    @Test fun aTappedAnswerShowsTheQuestionItAnswersAboveIt() = runTest {
        var answered = false
        val asking = reply("r1", "b1", "Ship it now or wait?", "2026-11-14T09:01:00Z", ""","choices":["Now","Wait"],"yes":0""")
        val other = reply("r2", "b2", "Looks fine to me.", "2026-11-14T09:02:00Z")
        val answer = message("m2", "Now", "2026-11-14T09:03:00Z", ""","question":{"runId":"r1","botId":"b1","botName":"Coder","text":"Ship it now or wait?"}""")
        val fake = FakeBotdot { a ->
            when {
                a.method == "POST" && a.path == "/group-chats/g1/messages" -> { answered = true; 200 to answer }
                a.path == "/group-chats/g1/chat" -> 200 to if (answered) page(listOf(asking, other, answer))
                    else page(listOf(asking, other), asks = """{"botId":"b1","botName":"Coder","text":"Ship it now or wait?","runId":"r1"}""")
                else -> 404 to "{}"
            }
        }
        val (_, chat) = chat(fake)
        chat.start()
        until("the question is open") { chat.state.value.rows.firstOrNull()?.reply?.choices == listOf("Now", "Wait") }
        assertEquals(0, chat.state.value.rows.first().reply?.yes)
        assertTrue(chat.state.value.rows[1].reply!!.choices.isEmpty(), "only the reply that asks has buttons")
        assertTrue(chat.answer("Now"))
        until("the answer is in") { chat.state.value.rows.size == 3 }
        val m = chat.state.value.rows.last().message!!
        assertEquals("Ship it now or wait?", m.question?.text, "another member's reply stands between: the question is above it")
        assertEquals("#7f77dd", m.questionColor)
        assertTrue(chat.state.value.rows.first().reply!!.choices.isEmpty(), "answered: the buttons go")
    }

    @Test fun theSmallCrossPutsAMembersAnswersAwayAndUndoBringsThemBack() = runTest {
        var saved = true
        var kept: String? = null
        val asking = reply("r1", "b1", "Ship it now or wait?", "2026-11-14T09:01:00Z", ""","choices":["Now","Wait"],"yes":0""")
        val fake = FakeBotdot { a ->
            when {
                a.method == "PUT" && a.path == "/runs/r1/choices-dismissed" -> if (saved) { kept = a.body; 200 to """{"ok":true}""" } else 500 to """{"error":"no"}"""
                a.path == "/group-chats/g1/chat" -> 200 to page(listOf(asking), asks = """{"botId":"b1","botName":"Coder","text":"Ship it now or wait?","runId":"r1"}""")
                else -> 404 to "{}"
            }
        }
        val (_, chat) = chat(fake, features = listOf("choices-dismiss"))
        chat.start()
        until("the question is open") { chat.state.value.rows.firstOrNull()?.reply?.choices == listOf("Now", "Wait") }
        val shown = chat.state.value.rows.first().reply!!
        assertTrue(shown.canDismiss && !shown.dismissed)
        chat.dismissChoices("r1", true)
        assertTrue(chat.state.value.rows.first().reply!!.dismissed, "away at once, though the list botdot sent says nothing of it")
        assertEquals("""{"dismissed":true}""", kept)
        chat.dismissChoices("r1", false)
        assertFalse(chat.state.value.rows.first().reply!!.dismissed)
        assertEquals("""{"dismissed":false}""", kept)
        // Not kept on botdot: the row is as it was before the tap, and the error reaches the caller.
        saved = false
        try { chat.dismissChoices("r1", true); fail("the error was thrown") } catch (e: ApiException) { /* as expected */ }
        assertFalse(chat.state.value.rows.first().reply!!.dismissed)
        chat.stop()
    }

    @Test fun aMembersAnswersPutAwayEndTheGroupsQuestionYetTheirRowStaysForUndo() = runTest {
        val away = reply("r1", "b1", "Ship it now or wait?", "2026-11-14T09:01:00Z", ""","choices":["Now","Wait"],"yes":0,"choicesDismissed":true""")
        val fake = FakeBotdot { a -> if (a.path == "/group-chats/g1/chat") 200 to page(listOf(away)) else 404 to "{}" } // asks: null
        val (_, chat) = chat(fake, features = listOf("choices-dismiss"))
        chat.start()
        until("the reply is read") { chat.state.value.rows.firstOrNull()?.reply != null }
        val shown = chat.state.value.rows.first().reply!!
        assertEquals(listOf("Now", "Wait"), shown.choices)
        assertTrue(shown.dismissed && shown.canDismiss)
        chat.stop()
    }

    @Test fun aBotdotWithoutTheFeatureOffersNoCross() = runTest {
        val asking = reply("r1", "b1", "Ship it now or wait?", "2026-11-14T09:01:00Z", ""","choices":["Now","Wait"],"yes":0,"choicesDismissed":true""")
        val fake = FakeBotdot { a -> if (a.path == "/group-chats/g1/chat") 200 to page(listOf(asking), asks = """{"botId":"b1","botName":"Coder","text":"?","runId":"r1"}""") else 404 to "{}" }
        val (_, chat) = chat(fake)
        chat.start()
        until("the question is open") { chat.state.value.rows.firstOrNull()?.reply?.choices == listOf("Now", "Wait") }
        val shown = chat.state.value.rows.first().reply!!
        assertFalse(shown.canDismiss)
        assertTrue(shown.dismissed, "what botdot kept is read all the same")
        chat.stop()
    }

    @Test fun theNotesAreReadAndANewOneIsAdded() = runTest {
        var notes = """{"items":[{"id":"n1","kind":"fact","text":"Deploys on Fridays","by":"owner","at":"2026-11-01T09:00:00Z"}]}"""
        val fake = FakeBotdot { a ->
            when {
                a.method == "POST" && a.path == "/group-chats/g1/notes" -> {
                    notes = """{"items":[{"id":"n1","kind":"fact","text":"Deploys on Fridays","by":"owner","at":"2026-11-01T09:00:00Z"},{"id":"n2","kind":"decision","text":"Ship on Monday","by":"owner","at":"2026-11-14T09:00:00Z"}]}"""
                    200 to notes
                }
                a.path == "/group-chats/g1/notes" -> 200 to notes
                a.path == "/group-chats/g1/chat" -> 200 to page(emptyList())
                else -> 404 to "{}"
            }
        }
        val (_, chat) = chat(fake, features = listOf(GroupNotes.FEATURE))
        chat.start()
        until("the notes are read") { chat.state.value.notes?.map { it.id } == listOf("n1") }
        assertTrue(chat.addNote("decision", "  Ship   on Monday "), "saved")
        until("the new note is in") { chat.state.value.notes?.map { it.id } == listOf("n2", "n1") } // decisions first
        assertTrue("\"text\":\"Ship on Monday\"" in fake.asked().single { it.method == "POST" }.body)
    }

    @Test fun stopAllAsksBotdotToStopTheGroup() = runTest {
        val fake = FakeBotdot { a ->
            when {
                a.method == "POST" && a.path == "/group-chats/g1/stop" -> 200 to "{}"
                a.path == "/group-chats/g1/chat" -> 200 to page(emptyList(), working = """[{"botId":"b1","runId":"r1"}]""")
                else -> 404 to "{}"
            }
        }
        val (_, chat) = chat(fake)
        chat.start()
        until("a member is at work") { chat.state.value.turns.isNotEmpty() }
        chat.stopAll()
        until("stop is asked") { fake.asked().any { it.method == "POST" && it.path == "/group-chats/g1/stop" } }
    }

    @Test fun stopOnOneMemberStopsThatRunAlone() = runTest {
        val fake = FakeBotdot { a ->
            when {
                a.method == "POST" && a.path == "/runs/r6/stop" -> 200 to "{}"
                a.path == "/group-chats/g1/chat" -> 200 to page(emptyList(), working = """[{"botId":"b1","runId":"r5"},{"botId":"b1","runId":"r6"}]""")
                else -> 404 to "{}"
            }
        }
        val (_, chat) = chat(fake)
        chat.start()
        until("two runs are at work") { chat.state.value.turns.size == 2 }
        chat.stopMember("r6")
        until("that run's stop is asked") { fake.asked().any { it.method == "POST" && it.path == "/runs/r6/stop" } }
        assertTrue(fake.asked().none { it.path == "/group-chats/g1/stop" || it.path == "/runs/r5/stop" }, "the group and the other run are not stopped")
    }

    @Test fun eachOfTwoMembersAtWorkHasAStopOfItsOwnAndOneAloneHasNone() = runTest {
        var working = """[{"botId":"b1","runId":"r5"},{"botId":"b2","runId":"r6"}]"""
        val fake = FakeBotdot { a ->
            when (a.path) {
                "/group-chats/g1/chat" -> 200 to page(emptyList(), working = working)
                else -> 404 to "{}"
            }
        }
        val (_, chat) = chat(fake)
        chat.start()
        until("two runs are at work") { chat.state.value.turns.size == 2 }
        assertEquals(listOf(true, true), chat.state.value.turns.map { it.stops })
        assertEquals(listOf("Stop Coder", "Stop Reviewer"), chat.state.value.turns.map { it.stopLabel })
        working = """[{"botId":"b1","runId":"r5"}]"""
        chat.load()
        until("one is left") { chat.state.value.turns.size == 1 }
        assertFalse(chat.state.value.turns.single().stops, "one alone: Stop all ends it")
    }

    @Test fun aBotOutsideTheGroupThatATurnAskedIsOneFoldedLineAboveItsReply() = runTest {
        val asked = ""","asked":[{"id":"b2","name":"Reviewer","color":"#111111","text":"Is **the PR** ready?","reply":"Yes,\n  merged."},""" +
            """{"id":"b9","name":"Mail Steward","color":"#123456","text":"Any mail?"},{"id":"b8","name":"Quiet","text":"  "}]"""
        val fake = FakeBotdot { a ->
            when (a.path) {
                "/group-chats/g1/chat" -> 200 to page(listOf(message("m1", "Ship it?", "2026-11-14T09:00:00Z"), reply("r1", "b1", "Shipped.", "2026-11-14T09:01:00Z", asked)))
                else -> 404 to "{}"
            }
        }
        val (_, chat) = chat(fake)
        chat.start()
        until("the reply is in") { chat.state.value.rows.any { it.reply != null } }
        val folds = chat.state.value.rows.last().reply!!.asked
        assertEquals(listOf("Reviewer", "Mail Steward"), folds.map { it.who.name }, "an ask with no words is none")
        assertEquals("#d4537e", folds[0].who.color, "a bot that is there now: its colour now")
        assertEquals("b2", folds[0].who.id)
        assertEquals("Yes, merged.", folds[0].peek, "the first words of its answer")
        assertEquals("Yes,\n  merged.", folds[0].reply)
        assertEquals("#123456", folds[1].who.color, "a bot the app does not know: the colour it came with")
        assertNull(folds[1].reply)
        assertEquals("Any mail?", folds[1].peek, "no answer yet: the question's words")
        assertEquals(2, folds.map { it.key }.toSet().size, "each ask its own key")
    }

    @Test fun aRepliesFilePathsOpenWhereBotdotHasTheViewer() = runTest {
        val failed = """{"type":"reply","id":"r2","at":"2026-11-14T09:02:00Z","run":{"id":"r2","botId":"b2","status":"error","error":"Broke","startedAt":"2026-11-14T09:02:00Z","groupMessageId":"m1"}}"""
        val fake = FakeBotdot { a ->
            when (a.path) {
                "/group-chats/g1/chat" -> 200 to page(listOf(message("m1", "Ship it?", "2026-11-14T09:00:00Z"), reply("r1", "b1", "See out/report.md", "2026-11-14T09:01:00Z"), failed, reply("r3", "", "See a.md", "2026-11-14T09:03:00Z")))
                else -> 404 to "{}"
            }
        }
        val (store, chat) = chat(fake, listOf(DocumentView.FEATURE))
        chat.start()
        until("the replies are in") { chat.state.value.rows.count { it.reply != null } == 3 }
        val (done, broke, nobody) = chat.state.value.rows.mapNotNull { it.reply }
        assertTrue(done.paths, "a reply's paths open in the viewer")
        assertFalse(broke.paths, "a reply that failed has no paths to open")
        assertFalse(nobody.paths, "a reply of no bot has no folder to open them from")
        store.version.set(VersionInfo(features = emptyList()))
        until("a botdot without the viewer") { chat.state.value.rows.mapNotNull { it.reply }.none { it.paths } }
    }

    @Test fun aSendThatEndsAfterTheChatWasLeftFollowsNoRun() = runTest {
        val answer = CompletableDeferred<Unit>()
        var sent = false
        val fake = FakeBotdot { a ->
            when {
                a.method == "POST" && a.path == "/group-chats/g1/messages" -> { answer.await(); sent = true; 200 to message("m1", "Look", "2026-11-14T09:00:00Z") }
                // botdot lists the member at work on it
                a.path == "/group-chats/g1/chat" -> 200 to page(if (sent) listOf(message("m1", "Look", "2026-11-14T09:00:00Z")) else emptyList(), working = if (sent) """[{"botId":"b1","runId":"r1","messageId":"m1"}]""" else "[]")
                else -> 404 to "{}"
            }
        }
        val (_, chat) = chat(fake, features = listOf(ReplyDraft.FEATURE))
        chat.start()
        until("the chat is read") { chat.state.value.loaded }
        val sending = backgroundScope.async { chat.send("Look") }
        until("the message is on its way") { fake.asked().any { it.method == "POST" } }
        chat.stop() // the owner went back while it was sent
        answer.complete(Unit)
        assertTrue(sending.await(), "the send goes on")
        advanceTimeBy(1_000); runCurrent()
        withContext(Dispatchers.Default) { delay(100) }
        assertTrue(fake.asked().none { it.path.endsWith("/stream") }, "no run's stream is opened for a chat that was left: ${fake.asked().map { it.path }}")
    }

    @Test fun anOpenChatFollowsTheDraftOfEachMemberAtWork() = runTest {
        val fake = FakeBotdot { a ->
            when {
                a.path == "/group-chats/g1/chat" -> 200 to page(emptyList(), working = """[{"botId":"b2","runId":"r1"}]""")
                else -> 404 to "{}"
            }
        }
        val (_, chat) = chat(fake, features = listOf(ReplyDraft.FEATURE))
        chat.start()
        until("its stream is followed") { fake.asked().any { it.path == "/runs/r1/stream" } }
        chat.stop()
    }

    @Test fun whatBotdotRefusesInThePanelIsSaidThereAndATypedNoteIsKept() = runTest {
        val fake = FakeBotdot { a ->
            when {
                a.method == "POST" && a.path == "/group-chats/g1/notes" -> 400 to """{"error":"That note is too long."}"""
                a.method == "PUT" && a.path == "/group-chats/g1" -> 409 to """{"error":"A group with that name already exists."}"""
                a.method == "DELETE" && a.path == "/group-chats/g1" -> 500 to """{"error":"Couldn't erase its chat."}"""
                a.path == "/group-chats/g1/notes" -> 200 to """{"items":[]}"""
                a.path == "/group-chats/g1/chat" -> 200 to page(emptyList())
                a.path == "/group-chats" -> 200 to """[{"id":"g1","name":"Dev","members":["b1","b2"]}]"""
                else -> 404 to "{}"
            }
        }
        val (_, chat) = chat(fake, features = listOf(GroupNotes.FEATURE))
        chat.start()
        until("the notes are read") { chat.state.value.notes != null }
        assertFalse(chat.addNote("decision", "Too long"), "not saved: the box keeps it")
        assertEquals("That note is too long.", chat.state.value.panelError)
        chat.rename("Dev team")
        until("the rename is refused") { chat.state.value.panelError == "A group with that name already exists." }
        assertFalse(chat.delete())
        assertEquals("Couldn't erase its chat.", chat.state.value.panelError)
        assertEquals(0, chat.state.value.noticeCount, "nothing is said over the chat, behind the panel")
        chat.panelOpened()
        assertNull(chat.state.value.panelError, "opened again: the old refusal is gone")
    }

    @Test fun goOnClearsTheLimitLineAndARefusalIsSaidOverTheChat() = runTest {
        var stopped = true
        var refuse = false
        val fake = FakeBotdot { a ->
            when {
                a.method == "POST" && a.path == "/group-chats/g1/go-on" ->
                    if (refuse) 409 to """{"error":"The group is not stopped."}""" else { stopped = false; 200 to """{"wentOn":true,"messages":[]}""" }
                a.path == "/group-chats/g1/chat" -> 200 to page(emptyList(), limit = if (stopped) """{"replies":20,"waits":["b2"],"messages":["m1"],"text":"Stopped after 20 replies."}""" else "null")
                else -> 404 to "{}"
            }
        }
        val (_, chat) = chat(fake)
        chat.start()
        until("the limit line is drawn") { chat.state.value.limit == "The group stopped after 20 replies without you. Reviewer is next." }
        chat.goOn()
        until("the line goes") { chat.state.value.limit == null }
        refuse = true
        chat.goOn()
        until("the refusal is said") { chat.state.value.notice == "The group is not stopped." }
        assertEquals(1, chat.state.value.noticeCount)
    }

    @Test fun aTakenBackMessageLeavesTheChatAndItsWordsComeBackInTheBox() = runTest {
        var gone = false
        val fake = FakeBotdot { a ->
            when {
                a.method == "DELETE" && a.path == "/group-chats/g1/messages/m1" -> { gone = true; 200 to """{"text":"Ship it?"}""" }
                a.path == "/group-chats/g1/chat" -> 200 to page(if (gone) emptyList() else listOf(message("m1", "Ship it?", "2026-11-14T09:00:00Z", ""","canTakeBack":true""")))
                else -> 404 to "{}"
            }
        }
        val (_, chat) = chat(fake)
        chat.start()
        until("the message is in the chat") { chat.state.value.rows.map { it.id } == listOf("m1") }
        chat.takeBack(chat.state.value.rows.single().message!!.message)
        until("it leaves the chat") { chat.state.value.rows.isEmpty() }
        assertEquals("Ship it?", chat.takeFailed(), "its words are back in the box")
    }

    @Test fun takeOutAndAddSendTheMembersTheGroupIsLeftWith() = runTest {
        val fake = FakeBotdot { a ->
            when {
                a.method == "PUT" && a.path == "/group-chats/g1" -> 200 to """{"id":"g1","name":"Dev","members":["b1","b2"]}"""
                a.path == "/group-chats/g1/chat" -> 200 to page(emptyList())
                a.path == "/group-chats" -> 200 to """[{"id":"g1","name":"Dev","members":["b1","b2"]}]"""
                else -> 404 to "{}"
            }
        }
        val (_, chat) = chat(fake, features = listOf(GROUPS))
        chat.start()
        until("the chat is read") { chat.state.value.loaded }
        chat.takeOut("b2")
        until("the take-out is sent") { fake.asked().count { it.method == "PUT" } == 1 }
        assertEquals("""{"members":["b1"]}""", fake.asked().single { it.method == "PUT" }.body)
        chat.add(listOf("b2", "b3", "b1"))
        until("the add is sent") { fake.asked().count { it.method == "PUT" } == 2 }
        assertEquals("""{"members":["b1","b2","b3"]}""", fake.asked().filter { it.method == "PUT" }[1].body, "after its members, none twice")
        assertNull(chat.state.value.panelError)
    }

    @Test fun aDeletedGroupLeavesTheStoreAndARefusedOneStays() = runTest {
        var refuse = true
        var deleted = false
        val fake = FakeBotdot { a ->
            when {
                a.method == "DELETE" && a.path == "/group-chats/g1" -> if (refuse) 500 to """{"error":"Couldn't erase its chat."}""" else { deleted = true; 200 to "{}" }
                a.path == "/group-chats/g1/chat" -> 200 to page(emptyList())
                a.path == "/group-chats" -> 200 to if (deleted) "[]" else """[{"id":"g1","name":"Dev","members":["b1","b2"]}]"""
                else -> 404 to "{}"
            }
        }
        val (store, chat) = chat(fake, features = listOf(GROUPS))
        chat.start()
        until("the chat is read") { chat.state.value.loaded }
        assertFalse(chat.delete(), "refused")
        assertEquals(listOf("g1"), store.groups.value.value?.map { it.id }, "a refused group stays")
        refuse = false
        assertTrue(chat.delete())
        assertEquals(emptyList(), store.groups.value.value?.map { it.id }, "gone at once, before botdot's list is read again")
        assertNull(chat.state.value.panelError)
    }

    @Test fun aTeamsAnswerFoldsItsMembersRepliesUnderOneRowThatOpens() = runTest {
        val fake = FakeBotdot { a ->
            if (a.path == "/group-chats/g1/chat") 200 to page(listOf(
                message("m1", "Ship it?", "2026-11-14T09:00:00Z", ""","answer":"r3""""),
                reply("r1", "b1", "Tests pass.", "2026-11-14T09:01:00Z"),
                reply("r2", "b2", "Looks fine.", "2026-11-14T09:02:00Z"),
                reply("r3", "b1", "Ship it.", "2026-11-14T09:03:00Z"),
            )) else 404 to "{}"
        }
        val (_, chat) = chat(fake)
        chat.start()
        until("the chat is read") { chat.state.value.rows.isNotEmpty() }
        val folded = chat.state.value.rows
        assertEquals(listOf("m1", "fold:m1", "r3"), folded.map { it.id }, "the members' replies under one row, the answer after it")
        val f = folded[1].fold!!
        assertEquals("Coder and Reviewer · 2", f.words)
        assertEquals(listOf("#7f77dd", "#d4537e"), f.heads.map { it.color })
        assertFalse(f.open)
        chat.toggleFold("m1")
        until("open") { chat.state.value.rows.size == 5 }
        assertEquals(listOf("m1", "fold:m1", "r1", "r2", "r3"), chat.state.value.rows.map { it.id })
        assertTrue(chat.state.value.rows[1].fold!!.open)
        chat.toggleFold("m1")
        until("closed again") { chat.state.value.rows.size == 3 }
    }

    @Test fun aMembersSeveralQuestionsAreAnsweredInOneMessage() = runTest {
        val asking = reply("r1", "b1", "Two things", "2026-11-14T09:01:00Z", ""","questions":["When?","Where?"],"questionChoices":[["Mon","Tue"],null]""")
        val fake = FakeBotdot { a ->
            when {
                a.method == "POST" && a.path == "/group-chats/g1/messages" -> 200 to message("m2", "x", "2026-11-14T09:02:00Z")
                a.path == "/group-chats/g1/chat" -> 200 to page(listOf(asking), asks = """{"botId":"b1","botName":"Coder","text":"Two things","runId":"r1"}""")
                else -> 404 to "{}"
            }
        }
        val (_, chat) = chat(fake)
        chat.start()
        until("its questions") { chat.state.value.rows.firstOrNull()?.reply?.questions?.isNotEmpty() == true }
        val r = chat.state.value.rows.first().reply!!
        assertEquals(listOf("When?", "Where?"), r.questions)
        assertEquals(listOf(listOf("Mon", "Tue"), emptyList()), r.questionChoices)
        assertFalse(chat.answerQuestions("r1", listOf("", " ")), "every box empty: nothing sent")
        assertTrue(chat.answerQuestions("r1", listOf("Mon", "")))
        assertTrue(chat.answerQuestions("r1", listOf("Mon", "")))
        val posts = fake.asked().filter { it.method == "POST" }
        assertEquals(2, posts.size)
        assertTrue(posts.all { "When?\\n→ Mon\\n\\nWhere?\\n→ –" in it.body }, posts.first().body)
        val keys = posts.map { Api.JSON.parseToJsonElement(it.body).jsonObject.getValue("key").toString() }
        assertEquals(1, keys.toSet().size, "the same answers: one key, taken once")
    }

    @Test fun aGroupsQuestionsCardIsNamedByItsRunAsAndroidNamesIt() = runTest {
        // Android keeps a card's unsent answers under the run's id (Questions(of = r.id)); iOS's QuestionsBox(of:) takes this name.
        val older = reply("r1", "b1", "Two things", "2026-11-14T09:01:00Z", ""","questions":["When?","Where?"]""")
        val asking = reply("r2", "b1", "Two more", "2026-11-14T09:02:00Z", ""","questions":["Who?","How?"]""")
        val fake = FakeBotdot { a ->
            when {
                a.path == "/group-chats/g1/chat" -> 200 to page(listOf(older, asking), asks = """{"botId":"b1","botName":"Coder","text":"Two more","runId":"r2"}""")
                else -> 404 to "{}"
            }
        }
        val (_, chat) = chat(fake)
        chat.start()
        until("its questions") { chat.state.value.rows.any { it.reply?.questions?.isNotEmpty() == true } }
        val replies = chat.state.value.rows.mapNotNull { it.reply }.associateBy { it.id }
        assertEquals("r2", replies.getValue("r2").questionsOf, "the open card: its run's id")
        assertEquals(null, replies.getValue("r1").questionsOf, "a card no longer asking keeps no answers")
    }

    @Test fun aTeamChatsPanelMakesAnotherBotItsLead() = runTest {
        val fake = FakeBotdot { a ->
            when {
                a.method == "PUT" && a.path == "/group-chats/g1" -> 200 to """{"id":"g1","name":"Crew","members":["b1","b2"],"team":"t1","lead":"b2"}"""
                a.path == "/group-chats/g1/chat" -> 200 to page(emptyList())
                else -> 404 to "{}"
            }
        }
        val (store, chat) = chat(fake, features = listOf(Groups.TEAM_CHAT_LEAD))
        store.groups.set(Group.list("""[{"id":"g1","name":"Crew","members":["b1","b2"],"team":"t1","lead":"b1"}]"""))
        chat.start()
        until("the panel picks its lead") { chat.state.value.picksLead }
        chat.makeLead("b1") // the lead already
        chat.makeLead("b9") // not a member
        chat.makeLead("b2")
        until("sent") { fake.asked().any { it.method == "PUT" } }
        assertEquals("""{"lead":"b2"}""", fake.asked().single { it.method == "PUT" }.body)
    }

    @Test fun aTeamChatsPanelPinsItBelowTheChiefAndUnpinsIt() = runTest {
        // botdot as it is: a pin or an unpin is kept, and the group list it answers (which the chat reads again after
        // each change) says so. The botdot has groups: without that feature the Store's read gives no groups at all,
        // and that read, landing after a set of the test, emptied the list (the flake on CI).
        var pinned = 0
        fun list() = """[{"id":"g1","name":"Crew","members":["b1","b2"],"team":"t1","pinned":$pinned}]"""
        val fake = FakeBotdot { a ->
            when {
                a.method == "PUT" && a.path == "/group-chats/g1" -> { pinned = if ("true" in a.body) 1 else 0; 200 to list().removeSurrounding("[", "]") }
                a.path == "/group-chats" -> 200 to list()
                a.path == "/group-chats/g1/chat" -> 200 to page(emptyList())
                else -> 404 to "{}"
            }
        }
        val (store, chat) = chat(fake, features = listOf(GROUPS))
        store.groups.set(Group.list(list()))
        chat.start()
        until("the chat is read") { chat.state.value.loaded }
        assertFalse(chat.state.value.pinned)
        chat.pin(false) // not pinned already: nothing sent
        chat.pin(true)
        until("the switch follows botdot's list") { chat.state.value.pinned }
        assertEquals("""{"pinned":true}""", fake.asked().single { it.method == "PUT" }.body, "last among the pinned ones")
        chat.pin(false)
        until("unpinned") { fake.asked().count { it.method == "PUT" } == 2 && !chat.state.value.pinned }
        assertEquals("""{"pinned":0}""", fake.asked().filter { it.method == "PUT" }[1].body)
    }

    @Test fun aGroupThatIsNoTeamPicksNoLead() = runTest {
        val (_, chat) = chat(FakeBotdot { a -> if (a.path == "/group-chats/g1/chat") 200 to page(emptyList()) else 404 to "{}" }, features = listOf(Groups.TEAM_CHAT_LEAD))
        chat.start()
        until("the chat is read") { chat.state.value.loaded }
        assertFalse(chat.state.value.picksLead, "a group of bots, no team: no lead")
    }

    @Test fun theMemberAtWorksPlanStandsAboveTheBox() = runTest {
        val plan = """{"steps":[{"text":"Read the issue","status":"done"},{"text":"Write the fix","status":"doing","doing":"Fixing the test"},{"text":"Open the PR","status":"todo"}]}"""
        val fake = FakeBotdot { a ->
            if (a.path == "/group-chats/g1/chat") 200 to page(emptyList(), working = """[{"botId":"b1","runId":"r1","plan":$plan}]""") else 404 to "{}"
        }
        val (_, chat) = chat(fake)
        chat.start()
        until("its plan") { chat.state.value.plan != null }
        val p = chat.state.value.plan!!
        assertEquals("Coder", p.name)
        assertEquals("#7f77dd", p.color)
        assertEquals("step 2 of 3", p.stepLine)
        assertEquals("1 of 3", p.doneLine)
        assertEquals("Fixing the test", p.now)
        assertEquals(listOf(Plan.DONE, Plan.DOING, Plan.TODO), p.steps.map { it.status })
    }

    @Test fun aPlanThatChangesWhileTheMemberWorksIsDrawnAtOnce() = runTest {
        val (_, chat) = chat(FakeBotdot { a -> if (a.path == "/group-chats/g1/chat") 200 to page(emptyList(), working = """[{"botId":"b1","runId":"r1"}]""") else 404 to "{}" })
        chat.start()
        until("the member at work") { chat.state.value.turns.isNotEmpty() }
        assertNull(chat.state.value.plan)
        fun plan(plan: String, group: String = "g1") = FeedEvent(null, "group_run_plan", Api.JSON.parseToJsonElement("""{"groupId":"$group","runId":"r1","botId":"b1","plan":$plan}""").jsonObject)
        events.emit(plan("""{"steps":[{"text":"Read the issue","status":"doing"},{"text":"Write the fix","status":"todo"}]}""", group = "g2"))
        runCurrent()
        assertNull(chat.state.value.plan, "another group's")
        events.emit(plan("""{"steps":[{"text":"Read the issue","status":"doing"},{"text":"Write the fix","status":"todo"}]}"""))
        until("its plan, without the chat being read again") { chat.state.value.plan?.stepLine == "step 1 of 2" }
        events.emit(plan("""{"steps":[{"text":"Read the issue","status":"done"},{"text":"Write the fix","status":"doing"}]}"""))
        until("its next step") { chat.state.value.plan?.stepLine == "step 2 of 2" }
        events.emit(plan("null"))
        until("a plan taken away") { chat.state.value.plan == null }
    }

    @Test fun stopHereEndsTheStoppedLineOnABotdotThatHasIt() = runTest {
        var stopped = true
        val fake = FakeBotdot { a ->
            when {
                a.method == "POST" && a.path == "/group-chats/g1/stop-here" -> { stopped = false; 200 to "{}" }
                a.path == "/group-chats/g1/chat" -> 200 to page(emptyList(), limit = if (stopped) """{"replies":12,"waits":["b2"],"messages":["m1"]}""" else "null")
                else -> 404 to "{}"
            }
        }
        val (store, chat) = chat(fake, features = listOf(GROUP_STOP_HERE))
        chat.start()
        until("the limit line is drawn") { chat.state.value.limit != null }
        assertTrue(chat.state.value.canStopHere, "the botdot has group-stop-here")
        chat.stopHere()
        until("the line goes") { chat.state.value.limit == null }
        assertTrue(fake.asked().any { it.method == "POST" && it.path == "/group-chats/g1/stop-here" })
        store.version.set(VersionInfo(features = emptyList()))
        until("a botdot without it offers no Stop here") { !chat.state.value.canStopHere }
    }

    @Test fun aMembersNameOpensItsChatAndItsFooterSaysWhenAndHowLong() = runTest {
        val plain = reply("r1", "b1", "Tests pass.", "2026-11-14T09:00:00Z", ""","endedAt":"2026-11-14T09:07:37Z"""")
        val stepped = reply("r2", "b2", "Reviewed.", "2026-11-14T09:00:00Z", ""","endedAt":"2026-11-14T09:07:37Z","steps":{"count":4,"rows":[{"at":"2026-11-14T09:01:00Z","text":"Read the diff"}]}""")
        val gone = reply("r3", "b9", "Bye.", "2026-11-14T09:08:00Z", ""","botName":"Old"""")
        val fake = FakeBotdot { a -> if (a.path == "/group-chats/g1/chat") 200 to page(listOf(plain, stepped, gone)) else 404 to "{}" }
        val (_, chat) = chat(fake)
        chat.start()
        until("the replies are in") { chat.state.value.rows.size == 3 }
        val (a, b, c) = chat.state.value.rows.map { it.reply!! }
        assertEquals("b1", a.opens, "a member that is there: its name opens its chat")
        assertNull(c.opens, "a bot that is gone: its name is plain text")
        assertNull(a.steps, "no steps: no step line")
        assertTrue(a.footer.endsWith(" · 7m 37s"), a.footer)
        assertEquals(chatClock("2026-11-14T09:07:37Z"), b.footer, "the step line says how long: the footer has the time alone")
        val steps = b.steps!!
        assertEquals(4, steps.count)
        assertEquals(listOf("Read the diff"), steps.timeline.map { it.text })
    }

    @Test fun aWaitingMessageCarriesItsNoTurnLines() = runTest {
        val waiting = message("m1", "Ship it?", "2026-11-14T09:00:00Z", ""","canTakeBack":true,"waitsFor":["b1"],"noTurn":{"paused":[{"id":"b2","name":"Reviewer"}]}""")
        val fake = FakeBotdot { a -> if (a.path == "/group-chats/g1/chat") 200 to page(listOf(waiting)) else 404 to "{}" }
        val (_, chat) = chat(fake)
        chat.start()
        until("it waits") { chat.state.value.waiting.isNotEmpty() }
        assertEquals(listOf("Reviewer is paused and got no turn."), chat.state.value.waiting.single().noTurn)
    }

    @Test fun underAMessageStandsForWhomItWaitsElseWhoHadNothingToAdd() = runTest {
        val unanswered = message("m1", "Anything else?", "2026-11-14T09:00:00Z", ""","silent":["b1","b2"]""")
        val fake = FakeBotdot { a -> if (a.path == "/group-chats/g1/chat") 200 to page(listOf(unanswered)) else 404 to "{}" }
        val (_, chat) = chat(fake)
        chat.start()
        until("it is in") { chat.state.value.rows.isNotEmpty() }
        assertEquals("Coder and Reviewer had nothing to add", chat.state.value.rows.single().message!!.under)
    }
}
