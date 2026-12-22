package dev.botdot.app.data

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.buildJsonObject

/** What the shared group chat (GroupChat) took over from Android's own GroupChatModel (ADR 375). */
class GroupChatAndroidRulesTest {
    private val events = MutableSharedFlow<FeedEvent>(extraBufferCapacity = 8)

    private fun TestScope.chat(api: () -> Api?, features: List<String> = emptyList(), group: String = "g1"): Pair<Store, GroupChat> {
        val store = Store(backgroundScope, MutableStateFlow(api()))
        runCurrent() // the Store takes its botdot first, and starts from nothing: what is set here comes after
        store.version.set(VersionInfo(features = features))
        store.bots.set(listOf(Api.JSON.decodeFromString(Bot.serializer(), """{"id":"b1","name":"Coder","color":"#7f77dd"}""")))
        store.groups.set(Group.list("""[{"id":"$group","name":"Dev","members":["b1"]}]"""))
        return store to GroupChat(backgroundScope, api, store, events, group)
    }

    private suspend fun TestScope.until(what: String, done: suspend () -> Boolean) = waitUntil(what, advanceBy = 50, done = done)

    private fun at(n: Int) = "2026-11-14T09:${n.toString().padStart(2, '0')}:00Z"
    private fun message(n: Int) = """{"type":"message","id":"m$n","text":"Message $n","at":"${at(n)}"}"""
    private fun page(items: List<String>, more: Boolean = false, working: String = "[]") = """{"items":[${items.joinToString(",")}],"more":$more,"working":$working}"""

    private val chatPath = "/api/group-chats/g1/chat"
    private fun limitOf(query: String) = Regex("limit=(\\d+)").find(query)!!.groupValues[1].toInt()

    @Test fun onlyAChatThatIsDrawnFollowsItsRepliesAsTheyAreWritten() = runTest {
        val server = FakeServer { t -> if (t.path == chatPath) 200 to page(emptyList(), working = """[{"botId":"b1","runId":"r1"}]""") else 404 to "{}" }
        val (_, chat) = chat({ server.api }, listOf(ReplyDraft.FEATURE))
        chat.drawn(false)
        chat.start()
        until("the member at work") { chat.state.value.turns.isNotEmpty() }
        assertTrue(server.sent().none { it.path.endsWith("/stream") }, "it stands under another screen: ${server.sent()}")
        chat.drawn(true)
        until("its reply is followed") { server.sent().any { it.path == "/api/runs/r1/stream" } }
    }

    @Test fun aSendThatFailsAfterTheChatWasReopenedTakesItsBubbleAwayThereToo() = runTest {
        val answer = CompletableDeferred<Unit>()
        val server = FakeServer { t ->
            when {
                t.path.endsWith("/chat") -> 200 to page(emptyList())
                t.path.endsWith("/messages") -> { answer.await(); 400 to """{"error":"No"}""" }
                else -> 404 to "{}"
            }
        }
        val (store, left) = chat({ server.api }, group = "gReopened")
        left.start()
        val sending = launch { left.submit("Hello", emptyList()) }
        until("it is on its way") { left.state.value.sent != null }
        left.stop()
        val again = GroupChat(backgroundScope, { server.api }, store, events, "gReopened")
        again.start()
        until("it is drawn there too") { again.state.value.sent != null }
        answer.complete(Unit)
        sending.join()
        until("the bubble goes") { again.state.value.sent == null }
        assertEquals("Hello", again.state.value.back?.text, "its words are back for the box")
    }

    @Test fun featuresThatComeAfterTheChatStartItsDrafts() = runTest {
        val server = FakeServer { t -> if (t.path == chatPath) 200 to page(emptyList(), working = """[{"botId":"b1","runId":"r1"}]""") else 404 to "{}" }
        val (store, chat) = chat({ server.api })
        chat.start()
        until("the member at work") { chat.state.value.turns.isNotEmpty() }
        assertTrue(server.sent().none { it.path.endsWith("/stream") }, "a botdot without drafts")
        store.version.set(VersionInfo(features = listOf(ReplyDraft.FEATURE)))
        until("its reply is followed") { server.sent().any { it.path == "/api/runs/r1/stream" } }
    }

    @Test fun aChatTakenFurtherBackIsReadAgainAsFarBack() = runTest {
        // Sixty messages: the newest fifty are read first, and a jump to the third needs them all.
        val all = (0 until 60).map(::message)
        val server = FakeServer { t ->
            if (t.path == chatPath && "before=" !in t.query) limitOf(t.query).let { 200 to page(all.takeLast(it), more = it < all.size) } else 404 to "{}"
        }
        val (_, chat) = chat({ server.api })
        chat.start()
        until("its newest page") { chat.state.value.items.size == 50 }
        assertEquals("m10", chat.state.value.items.first().id)
        assertFalse(chat.goTo("nowhere"), "no such message")
        assertEquals(60, chat.state.value.items.size, "it looked as far back as one read goes")
        val reads = server.sent().count { it.path == chatPath }
        events.emit(FeedEvent(null, "reset", buildJsonObject {}))
        until("read again after a reconnect") { server.sent().count { it.path == chatPath } > reads }
        assertEquals(200, limitOf(server.sent().last { it.path == chatPath }.query))
        assertEquals(60, chat.state.value.items.size)
    }

    @Test fun aMessageWithTheCallersOwnFilesGoesAndWhatFailsIsForItsBox() = runTest {
        var sent = false
        var refuse = false
        val server = FakeServer { t ->
            when {
                t.method == "POST" && refuse -> 409 to """{"error":"The group is gone"}"""
                t.method == "POST" -> { sent = true; 200 to message(1) }
                t.path == "/api/group-chats/files/chat" -> 200 to page(if (sent) listOf(message(1)) else emptyList())
                else -> 404 to "{}"
            }
        }
        val (_, chat) = chat({ server.api }, group = "files")
        chat.start()
        until("the chat is read") { chat.state.value.loaded }
        assertTrue(chat.submit("Message 1", listOf(Attachment("a.pdf", "u1/a.pdf")), key = "k1"))
        assertTrue("u1/a.pdf" in server.posts().single().body, server.posts().single().body)
        assertEquals(listOf("m1"), chat.state.value.items.map { it.id }, "it is in the chat")
        refuse = true
        assertFalse(chat.submit("Another", emptyList()))
        assertEquals("Another", chat.outbox.back?.text)
        assertNull(chat.state.value.sent)
    }

    @Test fun notConnectedItAsksNothingAndSaysSoOnlyWhenTheOwnerActs() = runTest {
        val (_, chat) = chat({ null }, group = "offline")
        val said = mutableListOf<String>()
        backgroundScope.launch { chat.notices.collect { said += it } }
        chat.start()
        runCurrent()
        assertFalse(chat.state.value.loaded)
        assertEquals(emptyList(), said)
        assertFalse(chat.submit("Hello", emptyList()))
        assertEquals("Hello", chat.outbox.back?.text, "the words come back to the box")
    }
}
