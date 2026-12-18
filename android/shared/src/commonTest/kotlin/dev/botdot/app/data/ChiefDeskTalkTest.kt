package dev.botdot.app.data

import dev.botdot.app.answerview.ViewChats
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
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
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
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

/** The Chief's chat (ChiefDesk) talking to a fake botdot (Ktor's MockEngine, as BotChatTalkTest). */
class ChiefDeskTalkTest {
    private class FakeBotdot(answer: suspend (method: String, path: String) -> Pair<Int, String>) {
        private val lock = Mutex()
        private val took = mutableListOf<String>()
        private val bodies = mutableListOf<Pair<String, String>>()
        val api = Api("https://botdot.test", MockEngine { req ->
            val path = req.url.encodedPath.removePrefix("/api")
            lock.withLock { took += "${req.method.value} $path"; bodies += path to ((req.body as? TextContent)?.text.orEmpty()) }
            val (status, body) = answer(req.method.value, path)
            respond(body, HttpStatusCode.fromValue(status), headersOf(HttpHeaders.ContentType, ContentType.Application.Json.toString()))
        })
        suspend fun asked(): List<String> = lock.withLock { took.toList() }
        suspend fun bodiesOf(path: String): List<String> = lock.withLock { bodies.filter { it.first == path }.map { it.second } }
    }

    private suspend fun TestScope.until(what: String, done: suspend () -> Boolean) = waitUntil(what, advanceBy = 50, done = done)

    @Test fun aSendThatEndsAfterTheChatWasLeftFollowsNoReply() = runTest {
        val answer = CompletableDeferred<Unit>()
        var sent = false
        val replying = """{"id":"c1","messages":[{"role":"user","text":"Plan my week"},{"role":"chief","text":"","pending":true}],"busy":true,"total":2}"""
        val fake = FakeBotdot { method, path ->
            when {
                path == "/chief" -> 200 to """{"chats":[{"id":"c1","title":"Week"}]}"""
                method == "POST" && path == "/chief/chats/c1/messages" -> { answer.await(); sent = true; 200 to replying }
                path == "/chief/chats/c1" -> 200 to if (sent) replying else """{"id":"c1","messages":[],"total":0}"""
                else -> 404 to "{}"
            }
        }
        val store = Store(backgroundScope, MutableStateFlow(fake.api))
        runCurrent() // the Store takes its botdot first, which clears what it holds: what is set here comes after
        store.version.set(VersionInfo(features = emptyList()))
        val desk = ChiefDesk(backgroundScope, fake.api, store, emptyFlow())
        desk.start()
        until("the latest chat is read") { desk.state.value.chatId == "c1" && desk.state.value.loaded }
        val sending = backgroundScope.async { desk.send("Plan my week") }
        until("the message is on its way") { fake.asked().any { it.startsWith("POST") } }
        desk.stop() // the owner went back while it was sent
        answer.complete(Unit)
        assertTrue(sending.await(), "the send goes on")
        advanceTimeBy(1_000); runCurrent()
        withContext(Dispatchers.Default) { delay(100) }
        assertTrue(fake.asked().none { it.endsWith("/stream") }, "no reply's stream is opened for a chat that was left: ${fake.asked()}")
    }

    @Test fun aNotificationsConversationOpensNotTheLatest() = runTest {
        val fake = FakeBotdot { _, path ->
            when (path) {
                "/chief" -> 200 to """{"chats":[{"id":"c1","title":"Latest"},{"id":"c2","title":"Older"}]}"""
                "/chief/chats/c2" -> 200 to """{"id":"c2","messages":[{"role":"chief","text":"From the notification"}],"total":1}"""
                "/chief/chats/c1" -> 200 to """{"id":"c1","messages":[],"total":0}"""
                else -> 404 to "{}"
            }
        }
        val store = Store(backgroundScope, MutableStateFlow(fake.api))
        runCurrent() // the Store takes its botdot first, which clears what it holds: what is set here comes after
        store.version.set(VersionInfo(features = emptyList()))
        val desk = ChiefDesk(backgroundScope, fake.api, store, emptyFlow(), startChat = "c2")
        desk.start()
        until("its conversation is read") { desk.state.value.loaded }
        assertTrue(desk.state.value.chatId == "c2", "the notification's conversation")
        assertTrue(desk.state.value.messages.single().text == "From the notification")
        assertTrue(fake.asked().none { it.endsWith("/chief/chats/c1") }, "the latest is not read: ${fake.asked()}")
    }

    private fun TestScope.desk(fake: FakeBotdot): ChiefDesk {
        val store = Store(backgroundScope, MutableStateFlow(fake.api))
        runCurrent() // the Store takes its botdot first, which clears what it holds: what is set here comes after
        store.version.set(VersionInfo(features = emptyList()))
        return ChiefDesk(backgroundScope, fake.api, store, emptyFlow())
    }

    @Test fun theListIsItsConversationsAndNewChatOpensAnEmptyOne() = runTest {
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
        until("the latest is read") { desk.state.value.messages.singleOrNull()?.text == "Your week" }
        assertEquals(listOf("Week", "Trip"), desk.state.value.chats.map { it.title })
        desk.open("c2")
        until("the other conversation") { desk.state.value.chatId == "c2" && desk.state.value.messages.singleOrNull()?.text == "Your trip" }
        val asked = fake.asked().size
        desk.open(null)
        runCurrent()
        val s = desk.state.value
        assertNull(s.chatId, "New chat: none until the first message makes it")
        assertTrue(s.loaded && s.messages.isEmpty())
        assertEquals(asked, fake.asked().size, "nothing is read for a new chat")
    }

    @Test fun anEmptyChatOffersTheChiefsOwnJobsThatAreOnAndATapRunsOne() = runTest {
        val fake = FakeBotdot { method, path ->
            when {
                path == "/chief" -> 200 to """{"chats":[{"id":"c1","title":"Week"}]}"""
                path == "/chief/chats/c1" -> 200 to """{"id":"c1","messages":[],"total":0}"""
                path == "/chief/jobs" -> 200 to """{"jobs":[{"id":"j1","name":"Morning brief"},{"id":"j2","name":"Paused one","on":false}]}"""
                method == "POST" && path == "/chief/jobs/j1/run" -> 200 to "{}"
                else -> 404 to "{}"
            }
        }
        val store = Store(backgroundScope, MutableStateFlow(fake.api))
        runCurrent() // the Store takes its botdot first, which clears what it holds: what is set here comes after
        store.version.set(VersionInfo(features = listOf(ChiefJobs.FEATURE)))
        val desk = ChiefDesk(backgroundScope, fake.api, store, emptyFlow())
        desk.start()
        until("its jobs are read") { desk.state.value.jobs.isNotEmpty() }
        assertTrue(desk.state.value.empty)
        assertEquals(listOf("Morning brief"), desk.state.value.jobs.map { it.name }, "only the jobs that are on")
        desk.runJob("j1")
        until("it says it started") { desk.state.value.notice == "Started" }
        assertTrue(fake.asked().contains("POST /chief/jobs/j1/run"))
    }

    @Test fun aChatWithMessagesIsNotEmptyAndABotdotWithoutTheChiefsJobsIsNotAsked() = runTest {
        val fake = FakeBotdot { _, path ->
            when (path) {
                "/chief" -> 200 to """{"chats":[{"id":"c1","title":"Week"},{"id":"c2","title":"Trip"}]}"""
                "/chief/chats/c1" -> 200 to """{"id":"c1","messages":[{"role":"chief","text":"Your week"}],"total":1}"""
                "/chief/chats/c2" -> 200 to """{"id":"c2","messages":[],"total":0}"""
                else -> 404 to "{}"
            }
        }
        val desk = desk(fake)
        desk.start()
        until("the latest is read") { desk.state.value.messages.isNotEmpty() }
        assertFalse(desk.state.value.empty)
        desk.open("c2")
        until("the empty one is read") { desk.state.value.chatId == "c2" && desk.state.value.empty }
        advanceTimeBy(1_000); runCurrent()
        assertTrue(desk.state.value.jobs.isEmpty())
        assertTrue(fake.asked().none { it.contains("/chief/jobs") }, "no chief-jobs: nothing asked")
    }

    @Test fun aSuggestionIsApprovedOnceOrDeclined() = runTest {
        var declined = false
        val fake = FakeBotdot { method, path ->
            val status = if (declined) "dismissed" else "pending"
            when {
                path == "/chief" -> 200 to """{"chats":[{"id":"c1","title":"Week"}]}"""
                method == "POST" && path == "/chief/chats/c1/dismiss" -> { declined = true; 200 to "{}" }
                method == "POST" && path == "/chief/chats/c1/messages" -> 200 to """{"id":"c1","messages":[],"total":0}"""
                path == "/chief/chats/c1" -> 200 to """{"id":"c1","messages":[{"role":"suggestion","text":"Add a cook","status":"$status","from":{"id":"b1","name":"Fleet Doctor"}}],"total":1}"""
                else -> 404 to "{}"
            }
        }
        val desk = desk(fake)
        desk.start()
        until("the suggestion") { desk.state.value.messages.singleOrNull()?.suggests == true }
        assertTrue(desk.approve(0))
        assertTrue(desk.approve(0))
        val approvals = fake.bodiesOf("/chief/chats/c1/messages")
        assertEquals(2, approvals.size)
        assertTrue(approvals.all { PLAN_APPROVAL in it }, "Approved. Go ahead.")
        assertEquals(1, approvals.map { Api.JSON.parseToJsonElement(it).jsonObject.getValue("key").jsonPrimitive.content }.toSet().size, "the same card: one key, taken once")
        desk.decline()
        until("declined") { desk.state.value.messages.single().declined }
        assertFalse(desk.state.value.messages.single().suggests)
    }

    @Test fun anAnswerViewsSendGoesAsTheOwnersOwnMessageWithItsKeyAndTheChatReadsItAfterTheReply() = runTest {
        var sent = false
        val before = """{"id":"c1","messages":[{"role":"user","text":"Plan my trip"},{"role":"chief","text":"Budget?"}],"total":2}"""
        val after = """{"id":"c1","messages":[{"role":"user","text":"Plan my trip"},{"role":"chief","text":"Budget?"},{"role":"user","text":"Budget: 500"}],"total":3}"""
        val fake = FakeBotdot { method, path ->
            when {
                path == "/chief" -> 200 to """{"chats":[{"id":"c1","title":"Trip"}]}"""
                method == "POST" && path == "/chief/chats/c1/messages" -> { sent = true; 200 to after }
                path == "/chief/chats/c1" -> 200 to if (sent) after else before
                else -> 404 to "{}"
            }
        }
        val desk = desk(fake)
        desk.start()
        until("the chat is read") { desk.state.value.loaded && desk.state.value.messages.size == 2 }
        val id = ViewChats.chiefId("c1", 1)
        assertTrue(desk.state.value.viewChat.isNewest(id), "the Chief's reply is the one a view answers")
        assertTrue(desk.sendView("Budget: 500", "k-view"))
        val body = fake.bodiesOf("/chief/chats/c1/messages").single()
        assertTrue("Budget: 500" in body && "\"key\":\"k-view\"" in body, body)
        until("the chat reads it after the reply") { desk.state.value.viewChat.mine(id) == listOf("Budget: 500") }
    }

    @Test fun theNewestRepliesQuestionsAreAnsweredInOneMessage() = runTest {
        val fake = FakeBotdot { method, path ->
            when {
                path == "/chief" -> 200 to """{"chats":[{"id":"c1","title":"Week"}]}"""
                method == "POST" && path == "/chief/chats/c1/messages" -> 200 to """{"id":"c1","messages":[],"total":0}"""
                path == "/chief/chats/c1" -> 200 to """{"id":"c1","messages":[
                    {"role":"chief","text":"Earlier","questions":["Old?"]},
                    {"role":"chief","text":"Two things","questions":["When?","Where?"],"questionChoices":[["Mon","Tue"],null]}],"total":2}"""
                else -> 404 to "{}"
            }
        }
        val desk = desk(fake)
        desk.start()
        until("the questions") { desk.state.value.messages.size == 2 }
        val (older, newest) = desk.state.value.messages
        assertTrue(older.questions.isEmpty(), "only the newest reply asks")
        assertEquals(listOf("When?", "Where?"), newest.questions)
        assertEquals(listOf(listOf("Mon", "Tue"), emptyList()), newest.choices)
        assertFalse(desk.answer(newest.index, listOf(" ", "")), "every box empty: nothing sent")
        assertTrue(desk.answer(newest.index, listOf("Mon", "")))
        val sent = fake.bodiesOf("/chief/chats/c1/messages").single()
        assertEquals("When?\n→ Mon\n\nWhere?\n→ –", Api.JSON.parseToJsonElement(sent).jsonObject.getValue("text").jsonPrimitive.content)
    }

    @Test fun anotherConversationsCardsAreItsOwn() = runTest {
        val suggestion = """{"role":"suggestion","text":"Add a cook","status":"pending","from":{"id":"b1","name":"Fleet Doctor"}}"""
        val fake = FakeBotdot { method, path ->
            when {
                path == "/chief" -> 200 to """{"chats":[{"id":"c1","title":"Week"},{"id":"c2","title":"Trip"}]}"""
                method == "POST" && path.endsWith("/messages") -> 200 to """{"id":"x","messages":[],"total":0}"""
                path == "/chief/chats/c1" -> 200 to """{"id":"c1","messages":[$suggestion],"total":1}"""
                path == "/chief/chats/c2" -> 200 to """{"id":"c2","messages":[$suggestion],"total":1}"""
                else -> 404 to "{}"
            }
        }
        val desk = desk(fake)
        desk.start()
        until("c1's suggestion") { desk.state.value.chatId == "c1" && desk.state.value.messages.singleOrNull()?.suggests == true }
        assertTrue(desk.approve(0))
        desk.open("c2")
        until("c2's suggestion") { desk.state.value.chatId == "c2" && desk.state.value.messages.singleOrNull()?.suggests == true }
        assertTrue(desk.approve(0))
        fun key(b: String) = Api.JSON.parseToJsonElement(b).jsonObject.getValue("key").jsonPrimitive.content
        val k1 = key(fake.bodiesOf("/chief/chats/c1/messages").single())
        val k2 = key(fake.bodiesOf("/chief/chats/c2/messages").single())
        assertTrue(k1 != k2, "the same place in another conversation is another card: its own key")
    }

    @Test fun aMailCardsButtonIsSentOnceAndItsChipsOpenTheirBot() = runTest {
        val fake = FakeBotdot { method, path ->
            when {
                path == "/chief" -> 200 to """{"chats":[{"id":"c1","title":"Week"}]}"""
                path == "/bots" -> 200 to """[{"id":"b1","name":"Coder","computer":"linux"}]"""
                path == "/runs/r1" -> 200 to """{"id":"r1","botId":"b1","status":"success"}"""
                method == "POST" && path == "/chief/chats/c1/messages" -> 200 to """{"id":"c1","messages":[],"total":0}"""
                path == "/chief/chats/c1" -> 200 to """{"id":"c1","messages":[{"role":"chief","text":"Drafted","questions":["Send it?"],
                    "actions":[{"kind":"run","text":"Started Coder","runId":"r1"},{"kind":"created","text":"Created Gone","botId":"b9"}],
                    "draft":{"to":"ann@example.test","subject":"Dinner","text":"Friday?"}}],"total":1}"""
                else -> 404 to "{}"
            }
        }
        val desk = desk(fake)
        desk.start()
        until("the card") { desk.state.value.messages.singleOrNull()?.mail != null }
        val line = desk.state.value.messages.single()
        assertTrue(line.questions.isEmpty(), "the card's buttons in place of the answer boxes")
        assertFalse(desk.mail(line.index, "Delete it"), "only the card's own buttons")
        assertTrue(desk.mail(line.index, "Send now"))
        assertTrue(desk.mail(line.index, "Send now"))
        val sent = fake.bodiesOf("/chief/chats/c1/messages").map { Api.JSON.parseToJsonElement(it).jsonObject }
        assertEquals(listOf("Send now", "Send now"), sent.map { it.getValue("text").jsonPrimitive.content })
        assertEquals(1, sent.map { it.getValue("key").jsonPrimitive.content }.toSet().size, "one card: one key, taken once")

        val (run, gone) = line.chips
        assertEquals(ChiefDesk.ChipBot("b1", "Coder", screen = true), desk.chipBot(run), "by its run, to the screen of a Linux computer")
        val notices = desk.state.value.noticeCount
        assertNull(desk.chipBot(gone))
        assertEquals("This bot is no longer available", desk.state.value.notice)
        assertEquals(notices + 1, desk.state.value.noticeCount)
    }

    @Test fun aMailCardsBotOpensOnceReadAgainOrIsSaidToBeGone() = runTest {
        var bots = "[]"
        val fake = FakeBotdot { _, path ->
            when (path) {
                "/chief" -> 200 to """{"chats":[{"id":"c1","title":"Week"}]}"""
                "/bots" -> 200 to bots
                "/chief/chats/c1" -> 200 to """{"id":"c1","messages":[
                    {"role":"chief","text":"Drafted","draft":{"to":"a@example.test","botId":"b1","bot":"Mailer"}},
                    {"role":"chief","text":"Again","draft":{"to":"a@example.test","botId":"b9","bot":"Old"}}],"total":2}"""
                else -> 404 to "{}"
            }
        }
        val desk = desk(fake)
        desk.start()
        until("the cards") { desk.state.value.messages.size == 2 }
        val (made, gone) = desk.state.value.messages
        assertEquals("b1", made.mail!!.botId, "named even before the list knows it")
        bots = """[{"id":"b1","name":"Mailer","computer":"linux"}]"""
        assertEquals(ChiefDesk.ChipBot("b1", "Mailer", screen = true), desk.mailBot(made.index), "the list read again: it is there")
        assertNull(desk.mailBot(gone.index))
        assertEquals("This bot is no longer available", desk.state.value.notice)
    }

    @Test fun aChipGainsItsLiveScreenOnceTheBotsListComes() = runTest {
        val bots = kotlinx.coroutines.CompletableDeferred<Unit>()
        val fake = FakeBotdot { _, path ->
            when (path) {
                "/chief" -> 200 to """{"chats":[{"id":"c1","title":"Week"}]}"""
                "/bots" -> { bots.await(); 200 to """[{"id":"b1","name":"Coder","computer":"linux"}]""" }
                "/chief/chats/c1" -> 200 to """{"id":"c1","messages":[{"role":"chief","text":"On it",
                    "actions":[{"kind":"run","text":"Started Coder","botId":"b1"}]}],"total":1}"""
                else -> 404 to "{}"
            }
        }
        val desk = desk(fake)
        desk.start()
        until("the chat, before the bots") { desk.state.value.messages.singleOrNull()?.chips?.size == 1 }
        assertEquals("", desk.state.value.messages.single().chips.single().after, "the bot's computer not known yet")
        bots.complete(Unit)
        until("drawn again with the bots") { desk.state.value.messages.single().chips.single().after.isNotEmpty() }
        assertEquals(" · View live screen", desk.state.value.messages.single().chips.single().after)
    }

    @Test fun theChiefsReplyBeingWrittenDocksItsPlan() = runTest {
        val plan = """{"steps":[{"text":"Look","status":"doing","doing":"Reading"},{"text":"Answer","status":"todo"}]}"""
        val fake = FakeBotdot { _, path ->
            when (path) {
                "/chief" -> 200 to """{"chats":[{"id":"c1","title":"Week"}]}"""
                "/chief/chats/c1" -> 200 to """{"id":"c1","messages":[{"role":"user","text":"Plan it"},{"role":"chief","text":"","pending":true,"plan":$plan}],"total":2}"""
                else -> 404 to "{}"
            }
        }
        val desk = desk(fake)
        desk.start()
        until("the plan") { desk.state.value.plan != null }
        assertEquals("step 1 of 2", desk.state.value.plan!!.stepLine)
        assertEquals("Reading", desk.state.value.plan!!.now)
        desk.foldPlan(false)
        assertFalse(desk.state.value.plan!!.folded)
    }

    @Test fun theLatestChatsPlanFoldIsKeptUnderItsOwnId() = runTest {
        val plan = """{"steps":[{"text":"Look","status":"doing","doing":"Reading"},{"text":"Answer","status":"todo"}]}"""
        val fake = FakeBotdot { _, path ->
            when (path) {
                "/chief" -> 200 to """{"chats":[{"id":"c1","title":"Week"}]}"""
                "/chief/chats/c1" -> 200 to """{"id":"c1","messages":[{"role":"chief","text":"","pending":true,"plan":$plan}],"total":1}"""
                else -> 404 to "{}"
            }
        }
        val plans = PlanMemory()
        fun desk(chat: String?): ChiefDesk {
            val store = Store(backgroundScope, MutableStateFlow(fake.api))
            runCurrent() // the Store takes its botdot first, which clears what it holds: what is set here comes after
            store.version.set(VersionInfo(features = emptyList()))
            return ChiefDesk(backgroundScope, fake.api, store, emptyFlow(), chat, plans)
        }
        val latest = desk(null)
        latest.start()
        until("the latest chat's plan") { latest.state.value.plan != null }
        latest.foldPlan(false)
        latest.stop()
        assertFalse(plans.folded("chief:c1"), "kept under the chat's id, not \"chief:\"")
        val again = desk("c1")
        again.start()
        until("the same chat by its id") { again.state.value.plan != null }
        assertFalse(again.state.value.plan!!.folded, "open, as it was left")
        again.stop()
    }

    // What was said in a voice conversation (ADR 328): sent as a message marked `voice`, with no message box to go back to.

    @Test fun aSpokenTurnMadeWhileATypedMessageIsOnItsWayWaitsForItAndIsThenSent() = runTest {
        val release = CompletableDeferred<Unit>()
        var posts = 0
        val fake = FakeBotdot { method, path ->
            when {
                path == "/chief" -> 200 to """{"chats":[{"id":"c1","title":"Week"}]}"""
                method == "POST" && path == "/chief/chats/c1/messages" -> { if (++posts == 1) release.await(); 200 to """{"id":"c1","messages":[],"total":0}""" }
                path == "/chief/chats/c1" -> 200 to """{"id":"c1","messages":[],"total":0}"""
                else -> 404 to "{}"
            }
        }
        val desk = desk(fake)
        desk.start()
        until("the chat is read") { desk.state.value.chatId == "c1" && desk.state.value.loaded }
        val typed = backgroundScope.async { desk.send("typed") }
        until("the typed message is on its way") { fake.bodiesOf("/chief/chats/c1/messages").size == 1 }
        val spoken = backgroundScope.async { desk.sendSpoken("spoken") }
        advanceTimeBy(500); runCurrent()
        withContext(Dispatchers.Default) { delay(50) }
        assertEquals(1, fake.bodiesOf("/chief/chats/c1/messages").size, "the spoken turn waits: it is not sent beside the typed one")
        assertFalse(spoken.isCompleted, "and is not refused either")
        release.complete(Unit)
        until("the spoken turn is sent") { fake.bodiesOf("/chief/chats/c1/messages").size == 2 }
        assertTrue(typed.await(), "the typed message went")
        assertNull(spoken.await(), "the spoken one went")
        val bodies = fake.bodiesOf("/chief/chats/c1/messages").map { Api.JSON.parseToJsonElement(it).jsonObject }
        assertEquals(listOf("typed", "spoken"), bodies.map { it["text"]!!.jsonPrimitive.content }, "in the order they were made")
        assertNull(bodies[0]["voice"], "typed: not marked")
        assertEquals(true, bodies[1]["voice"]?.jsonPrimitive?.boolean, "spoken: marked as spoken")
        val keys = bodies.map { it["key"]!!.jsonPrimitive.content }
        assertTrue(keys[0].isNotEmpty() && keys[1].isNotEmpty() && keys[0] != keys[1], "the spoken turn has a key of its own: $keys")
    }

    @Test fun aSpokenTurnThatFailedSaysWhyAndLeavesTheMessageBoxAlone() = runTest {
        val fake = FakeBotdot { method, path ->
            when {
                path == "/chief" -> 200 to """{"chats":[{"id":"c1","title":"Week"}]}"""
                method == "POST" && path == "/chief/chats/c1/messages" -> 422 to """{"error":"That is too long"}"""
                path == "/chief/chats/c1" -> 200 to """{"id":"c1","messages":[],"total":0}"""
                else -> 404 to "{}"
            }
        }
        val desk = desk(fake)
        desk.start()
        until("the chat is read") { desk.state.value.chatId == "c1" && desk.state.value.loaded }
        val said = desk.sendSpoken("spoken")
        assertEquals(true, said?.startsWith("Not sent: That is too long."), "the line that says why: $said")
        assertNull(desk.takeFailed(), "its words are not put back in the message box")
        assertNull(desk.state.value.sent, "nothing is left on its way")
    }

    @Test fun aSpokenTurnThatCutTheVoiceOffSendsWhatWasLeftUnsaid() = runTest {
        val fake = FakeBotdot { method, path ->
            when {
                path == "/chief" -> 200 to """{"chats":[]}"""
                method == "POST" && path == "/chief/chats" -> 200 to """{"id":"c9","messages":[],"total":0}"""
                method == "POST" && path == "/chief/chats/c9/messages" -> 200 to """{"id":"c9","messages":[],"total":0}"""
                path == "/chief/chats/c9" -> 200 to """{"id":"c9","messages":[],"total":0}"""
                else -> 404 to "{}"
            }
        }
        val desk = desk(fake)
        desk.start()
        until("the empty list is read") { desk.state.value.loaded }
        assertNull(desk.sendSpoken("go on", unsaid = "Your meeting with Anna is at three."))
        assertNull(desk.sendSpoken("and then"))
        val bodies = fake.bodiesOf("/chief/chats/c9/messages").map { Api.JSON.parseToJsonElement(it).jsonObject }
        assertEquals("Your meeting with Anna is at three.", bodies[0]["unsaid"]?.jsonPrimitive?.content)
        assertNull(bodies[1]["unsaid"], "nothing was cut off: nothing is sent")
    }

    @Test fun aSpokenTurnWithNoChatOpenMakesOneAndIsSentToIt() = runTest {
        val fake = FakeBotdot { method, path ->
            when {
                path == "/chief" -> 200 to """{"chats":[]}"""
                method == "POST" && path == "/chief/chats" -> 200 to """{"id":"c9","messages":[],"total":0}"""
                method == "POST" && path == "/chief/chats/c9/messages" -> 200 to """{"id":"c9","messages":[{"role":"user","text":"spoken"}],"total":1}"""
                path == "/chief/chats/c9" -> 200 to """{"id":"c9","messages":[{"role":"user","text":"spoken"}],"total":1}"""
                else -> 404 to "{}"
            }
        }
        val desk = desk(fake)
        desk.start()
        until("the empty list is read") { desk.state.value.loaded }
        assertNull(desk.state.value.chatId, "no chat is open")
        assertNull(desk.sendSpoken("spoken"), "it went")
        assertEquals("c9", desk.state.value.chatId, "the new chat is the open one")
        assertEquals(1, fake.asked().count { it == "POST /chief/chats" }, "one chat was made")
        val body = Api.JSON.parseToJsonElement(fake.bodiesOf("/chief/chats/c9/messages").single()).jsonObject
        assertEquals("spoken", body["text"]!!.jsonPrimitive.content)
        assertEquals(true, body["voice"]?.jsonPrimitive?.boolean, "marked as spoken")
    }
}
