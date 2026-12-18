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
 * The "New" line and the jump to a message in the three chats both phones share (#2339), as Android's NewReplies and
 * `app.jump`: the line is placed where botdot says the new replies begin, before the chat is reported read; a message
 * further back is brought in; a group's reply folded under its team's answer opens its fold.
 */
class ChatNewLineTest {
    private class FakeBotdot(answer: suspend (path: String, query: String) -> Pair<Int, String>) {
        private val lock = Mutex()
        private val reads = mutableListOf<String?>()
        private val asked = mutableListOf<String>()
        val api = Api("https://botdot.test", MockEngine { req ->
            val path = req.url.encodedPath.removePrefix("/api")
            lock.withLock { asked += "$path?${req.url.encodedQuery}" }
            if (path == "/read") {
                val chat = Api.JSON.parseToJsonElement((req.body as TextContent).text).jsonObject["chat"]
                lock.withLock { reads += if (chat == null || chat is JsonNull) null else chat.toString().trim('"') }
                return@MockEngine respond("""{"ok":true}""", HttpStatusCode.OK, headersOf(HttpHeaders.ContentType, ContentType.Application.Json.toString()))
            }
            val (status, body) = answer(path, req.url.encodedQuery)
            respond(body, HttpStatusCode.fromValue(status), headersOf(HttpHeaders.ContentType, ContentType.Application.Json.toString()))
        })
        /** What the app said is on screen, in order: a chat, or null for none. */
        suspend fun reported(): List<String?> = lock.withLock { reads.toList() }
        suspend fun asked(): List<String> = lock.withLock { asked.toList() }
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

    // The chats wait for botdot a moment at most (ASK_MS): on the clock, not the test's, which jumps past it at once.
    private suspend fun <T> real(call: suspend () -> T): T = withContext(Dispatchers.Default) { call() }

    private suspend fun TestScope.settle() {
        repeat(10) { advanceTimeBy(50); runCurrent(); withContext(Dispatchers.Default) { delay(5) } }
    }

    private fun TestScope.setUp(fake: FakeBotdot): Pair<Store, ReadReport> {
        val store = Store(backgroundScope, MutableStateFlow(fake.api))
        runCurrent()
        store.version.set(VersionInfo(features = listOf("unread", "groups")))
        val reading = ReadReport(backgroundScope, MutableStateFlow(true), MutableStateFlow(true), post = { fake.api.read("test", it) })
        return store to reading
    }

    private fun run(id: String, at: String) = """{"id":"$id","botId":"b1","status":"success","result":"Reply $id","startedAt":"$at","customPrompt":true,"prompt":"Ask $id"}"""

    @Test fun aBotsChatPlacesItsLineBeforeItIsReadAndItGoesWhenTheChatIsLeft() = runTest {
        val fake = FakeBotdot { path, _ ->
            when (path) {
                "/bots/b1" -> 200 to """{"id":"b1","name":"Coder","color":"#7f77dd","unread":1,"firstUnread":"r2"}"""
                "/runs" -> 200 to "[${run("r2", "2026-12-18T10:00:00Z")},${run("r1", "2026-12-18T09:00:00Z")}]"
                else -> 404 to "[]"
            }
        }
        val (store, reading) = setUp(fake)
        val chat = BotChat(backgroundScope, fake.api, store, emptyFlow(), "b1", PlanMemory(), reading)
        chat.start()
        settle()
        assertTrue(fake.reported().isEmpty(), "not read before its line is placed")
        assertTrue(real { chat.arrive() }, "the line is placed")
        assertEquals("r2", chat.state.value.newFirst)
        until("the chat is reported") { fake.reported().lastOrNull() == "bot:b1" }
        assertTrue(chat.reachNew())
        chat.clearNew()
        assertNull(chat.state.value.newFirst)
        until("the report ends") { fake.reported().lastOrNull() == null }
    }

    @Test fun aBotsChatGoesBackPagesToTheRunItJumpsTo() = runTest {
        val fake = FakeBotdot { path, query ->
            when {
                path == "/runs" && "before=r1" in query -> 200 to "[${run("r0", "2026-12-17T08:00:00Z")}]"
                path == "/runs" -> 200 to (BotChat.PAGE downTo 1).joinToString(",", "[", "]") { run("r$it", "2026-12-18T${(it / 4).toString().padStart(2, '0')}:${(it % 4 * 10).toString().padStart(2, '0')}:00Z") }
                else -> 404 to "[]"
            }
        }
        val (store, reading) = setUp(fake)
        val chat = BotChat(backgroundScope, fake.api, store, emptyFlow(), "b1", PlanMemory(), reading)
        chat.start()
        assertTrue(chat.goTo("r0"), "an older page brought it in")
        assertTrue(chat.state.value.shown.any { it.id == "r0" })
        assertFalse(chat.goTo("gone"), "a run that isn't in the chat")
    }

    @Test fun theChiefsChatPlacesItsLineAboveTheMessageBotdotNamesAndIsReadOnlyAfter() = runTest {
        val fake = FakeBotdot { path, query ->
            when {
                path == "/chief" -> 200 to """{"chats":[{"id":"c1","title":"Week","unread":1,"firstUnread":2}]}"""
                path == "/chief/chats/c1" && query == "limit=1" -> 200 to """{"id":"c1","messages":[{"role":"chief","text":"Third"}],"offset":3,"total":4,"unread":2,"firstUnread":2}"""
                path == "/chief/chats/c1" && "offset=2" in query -> 200 to """{"id":"c1","messages":[{"role":"chief","text":"Second"},{"role":"user","text":"Hi"}],"offset":2,"total":4}"""
                path == "/chief/chats/c1" -> 200 to """{"id":"c1","messages":[{"role":"user","text":"Hi"},{"role":"chief","text":"Third"}],"offset":2,"total":4}"""
                else -> 404 to "{}"
            }
        }
        val (store, reading) = setUp(fake)
        val desk = ChiefDesk(backgroundScope, fake.api, store, emptyFlow(), null, PlanMemory(), reading)
        desk.start()
        until("the chat is read") { desk.state.value.loaded && desk.state.value.chatId == "c1" }
        settle()
        assertTrue(fake.reported().none { it != null }, "not read before its line is placed: ${fake.reported()}")
        assertTrue(real { desk.arrive() })
        assertEquals(2, desk.state.value.newAt, "above the message botdot named, the first loaded at or after it")
        until("the chat is reported") { fake.reported().lastOrNull() == "chief:c1" }
        assertTrue(desk.reachNew())
        desk.clearNew()
        assertNull(desk.state.value.newAt)
        until("the report ends") { fake.reported().lastOrNull() == null }
    }

    @Test fun theChiefsChatBringsInAnOlderMessageItJumpsTo() = runTest {
        val fake = FakeBotdot { path, query ->
            when {
                path == "/chief/chats/c1" && "offset=1" in query -> 200 to """{"id":"c1","messages":[{"role":"chief","text":"Second"}],"offset":1,"total":4}"""
                path == "/chief/chats/c1" -> 200 to """{"id":"c1","messages":[{"role":"user","text":"Hi"},{"role":"chief","text":"Third"}],"offset":2,"total":4}"""
                else -> 404 to "{}"
            }
        }
        val (store, reading) = setUp(fake)
        val desk = ChiefDesk(backgroundScope, fake.api, store, emptyFlow(), "c1", PlanMemory(), reading)
        desk.start()
        assertTrue(desk.reachIndex(1))
        assertEquals(listOf(1, 2, 3), desk.state.value.messages.map { it.index })
        assertFalse(desk.reachIndex(9), "past the end of the chat")
    }

    private fun groupPage(items: List<String>, more: Boolean = false) = """{"items":[${items.joinToString(",")}],"more":$more,"working":[]}"""
    private fun reply(id: String, botId: String, at: String) =
        """{"type":"reply","id":"$id","at":"$at","run":{"id":"$id","botId":"$botId","status":"success","result":"Reply $id","startedAt":"$at","groupMessageId":"m1"}}"""

    @Test fun aGroupsChatPlacesItsLineAndAJumpOpensTheFoldItsReplyIsIn() = runTest {
        val fake = FakeBotdot { path, _ ->
            when (path) {
                "/group-chats/g1" -> 200 to """{"id":"g1","name":"Dev","members":["b1","b2"],"unread":2,"firstUnread":"r1"}"""
                "/group-chats/g1/chat" -> 200 to groupPage(listOf(
                    """{"type":"message","id":"m1","text":"Ship it?","at":"2026-12-18T09:00:00Z","answer":"r2"}""",
                    reply("r1", "b1", "2026-12-18T09:01:00Z"), reply("r2", "b2", "2026-12-18T09:02:00Z"),
                ))
                else -> 404 to "{}"
            }
        }
        val (store, reading) = setUp(fake)
        store.groups.set(Group.list("""[{"id":"g1","name":"Dev","members":["b1","b2"]}]"""))
        val chat = GroupChat(backgroundScope, fake.api, store, emptyFlow(), "g1", reading)
        chat.start()
        settle()
        assertTrue(fake.reported().isEmpty(), "not read before its line is placed")
        assertTrue(real { chat.arrive() })
        assertEquals("r1", chat.state.value.newFirst)
        until("the chat is reported") { fake.reported().lastOrNull() == "group:g1" }
        assertTrue(chat.state.value.rows.none { it.id == "r1" }, "folded under the team's answer")
        assertTrue(chat.goTo("r1"))
        assertTrue(chat.state.value.rows.any { it.id == "r1" }, "its fold opened")
        chat.clearNew()
        assertNull(chat.state.value.newFirst)
        until("the report ends") { fake.reported().lastOrNull() == null }
    }

    @Test fun aGroupsChatReadsFurtherBackForALineAPageDoesNotReach() = runTest {
        val fake = FakeBotdot { path, query ->
            when {
                path == "/group-chats/g1/chat" && "limit=200" in query -> 200 to groupPage(listOf(reply("r0", "b1", "2026-12-18T08:00:00Z"), reply("r1", "b1", "2026-12-18T09:01:00Z")))
                path == "/group-chats/g1/chat" -> 200 to groupPage(listOf(reply("r1", "b1", "2026-12-18T09:01:00Z")), more = true)
                else -> 404 to "{}"
            }
        }
        val (store, reading) = setUp(fake)
        val chat = GroupChat(backgroundScope, fake.api, store, emptyFlow(), "g1", reading)
        chat.start()
        assertTrue(chat.goTo("r0"))
        assertTrue(fake.asked().any { "limit=200" in it })
    }

    @Test fun aGroupsChatOpensAgainOnTheRepliesItKept() = runTest {
        // A jump or the line opens a group's chat a second time: its kept page (#2067) is drawn as it is made, and a
        // reply in it reads what the owner put away (choicesPut), which must be there by then.
        val fake = FakeBotdot { _, _ -> 404 to "{}" }
        val (store, reading) = setUp(fake)
        store.chatPages.keepGroup(fake.api.baseUrl, "g1", GroupChatPage.of(groupPage(listOf(reply("g1", "b1", "2026-12-18T09:01:00Z")))).items, false, store.chatPages.generation)
        val chat = GroupChat(backgroundScope, fake.api, store, emptyFlow(), "g1", reading)
        assertEquals(listOf("g1"), chat.state.value.rows.map { it.id })
    }

    @Test fun aJumpIsTakenOnceByTheChatItNames() {
        val jump = ChatJump()
        jump.hit = ChatHit(runId = "r1", bot = BotRef(id = "b1"))
        assertNull(jump.bot("b2"), "another bot's chat")
        assertNull(jump.group("g1"))
        assertEquals("r1", jump.bot("b1"))
        assertNull(jump.hit, "taken")
        jump.hit = ChatHit(chatId = "c1", index = 4)
        assertNull(jump.chief("c2"))
        assertEquals(4, jump.chief("c1"))
        jump.hit = ChatHit(runId = "r9", bot = BotRef(id = "b1"), group = GroupRef("g1", "Dev"))
        assertNull(jump.bot("b1"), "a member's turn is the group's, not the bot's own chat")
        assertEquals("r9", jump.group("g1"))
        jump.question(Keypad.Wait.Question(group = true, id = "g1", runId = "r5"))
        assertEquals("r5", jump.group("g1"))
        jump.question(Keypad.Wait.Question(group = false, id = "b1", runId = "r6"))
        assertEquals("r6", jump.bot("b1"))
        jump.hit = ChatHit(runId = "old", bot = BotRef(id = "b1"))
        jump.question(Keypad.Wait.Question(group = false, id = "b1", runId = null))
        assertNull(jump.hit, "a question without its run opens the chat at its end")
    }
}
