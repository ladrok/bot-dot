package dev.botdot.app.data

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertSame
import kotlin.test.assertTrue
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.async
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.emptyFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest

/** What the shared Chief chat (ChiefDesk) took over from Android's own ChiefChatModel (ADR 375). */
class ChiefDeskAndroidRulesTest {
    private suspend fun TestScope.until(what: String, done: suspend () -> Boolean) = waitUntil(what, advanceBy = 50, done = done)

    private fun TestScope.desk(api: () -> Api?, startChat: String? = null, startNew: Boolean = false): ChiefDesk {
        val store = Store(backgroundScope, MutableStateFlow(api()))
        runCurrent() // the Store takes its botdot first, which clears what it holds: what is set here comes after
        store.version.set(VersionInfo(features = listOf(MESSAGE_KEY)))
        return ChiefDesk(backgroundScope, api, store, emptyFlow(), startChat, drafts = ChiefDrafts(api) { ChiefPicked() }, startNew = startNew)
    }

    private fun chat(id: String, vararg texts: String) =
        """{"id":"$id","messages":[${texts.joinToString(",") { """{"role":"user","text":"$it"}""" }}],"total":${texts.size}}"""

    @Test fun aNewConversationOpensEmptyWhateverTheLatestIs() = runTest {
        val server = FakeServer { t -> if (t.path == "/api/chief") 200 to """{"chats":[{"id":"c1","title":"Week"}]}""" else 200 to chat("c1", "Old") }
        val desk = desk({ server.api }, startNew = true)
        assertTrue(desk.state.value.loaded, "nothing to wait for")
        desk.start()
        runCurrent()
        assertNull(desk.state.value.chatId)
        assertTrue(server.sent().none { "/chats/c1" in it.path }, "the latest is not read: ${server.sent()}")
        assertNull(desk.openedOn().chatId, "what was shared goes to the new one")
    }

    @Test fun aConversationPickedWhileTheListLoadsStaysOpen() = runTest {
        val list = CompletableDeferred<Unit>()
        val server = FakeServer { t ->
            when (t.path) {
                "/api/chief" -> { list.await(); 200 to """{"chats":[{"id":"c1","title":"Latest"},{"id":"c2","title":"Trip"}]}""" }
                "/api/chief/chats/c1" -> 200 to chat("c1", "Latest")
                "/api/chief/chats/c2" -> 200 to chat("c2", "Trip")
                else -> 404 to "{}"
            }
        }
        val desk = desk({ server.api })
        desk.start()
        until("the list is asked") { server.sent().any { it.path == "/api/chief" } }
        desk.open("c2")
        list.complete(Unit)
        until("the picked one") { desk.state.value.chat?.id == "c2" }
        runCurrent()
        assertEquals("c2", desk.state.value.chatId)
        assertTrue(server.sent().none { it.path == "/api/chief/chats/c1" }, "the latest is not put in its place: ${server.sent()}")
        assertEquals("c2", desk.openedOn().chatId)
    }

    @Test fun whatIsSharedWaitsForTheConversationTheChatOpensOn() = runTest {
        val server = FakeServer { t ->
            when (t.path) {
                "/api/chief" -> 200 to """{"chats":[{"id":"c1","title":"Latest"}]}"""
                else -> 200 to chat(t.path.substringAfterLast('/'), "Hi")
            }
        }
        val desk = desk({ server.api })
        val opened = backgroundScope.async { desk.openedOn() }
        runCurrent()
        assertFalse(opened.isCompleted, "the latest is not known yet")
        desk.start()
        until("the latest") { desk.state.value.chat?.id == "c1" }
        desk.open("c2") // the owner goes on to another one
        assertEquals("c1", opened.await().chatId)
        assertSame(desk.box, desk.box)
        assertEquals("c2", desk.box.chatId)
    }

    @Test fun aSendGoesToTheConversationItWasWrittenInAndIsNotDrawnInAnother() = runTest {
        val answer = CompletableDeferred<Unit>()
        val server = FakeServer { t ->
            when {
                t.method == "POST" && t.path == "/api/chief/chats/c1/messages" -> { answer.await(); 200 to chat("c1", "Plan my week") }
                t.path == "/api/chief" -> 200 to """{"chats":[{"id":"c1","title":"Week"},{"id":"c2","title":"Trip"}]}"""
                t.path == "/api/chief/chats/c1" -> 200 to chat("c1")
                t.path == "/api/chief/chats/c2" -> 200 to chat("c2", "Trip")
                else -> 404 to "{}"
            }
        }
        val desk = desk({ server.api }, startChat = "c1")
        desk.start()
        until("c1") { desk.state.value.chat?.id == "c1" }
        val from = desk.box
        val sending = backgroundScope.async { desk.post(from, "Plan my week", emptyList(), box = true, key = null) }
        until("it is on its way") { server.posts().isNotEmpty() }
        assertEquals("Plan my week", desk.state.value.sent?.text)
        desk.open("c2")
        until("c2") { desk.state.value.chat?.id == "c2" }
        assertNull(desk.state.value.sent, "drawn in its own conversation only")
        answer.complete(Unit)
        assertTrue(sending.await())
        assertEquals(listOf("Trip"), desk.state.value.chat!!.messages.map { it.text })
        assertEquals("/api/chief/chats/c1/messages", server.posts().single().path)
    }

    @Test fun anotherConversationsPageIsNotDrawnAsThisOne() = runTest {
        val server = FakeServer { t -> if (t.path == "/api/chief") 200 to """{"chats":[]}""" else 200 to chat("other", "Not this one") }
        val desk = desk({ server.api }, startChat = "c1")
        desk.start()
        until("it says it could not be read") { desk.state.value.failed != null }
        assertNull(desk.state.value.chat)
        assertFalse(desk.state.value.loaded)
    }

    @Test fun signedOutItAsksNothingAndASendComesBackToTheBox() = runTest {
        val desk = desk({ null }, startChat = "c1")
        val said = mutableListOf<String>()
        backgroundScope.launch { desk.notices.collect { said += it } }
        desk.start()
        runCurrent()
        assertFalse(desk.state.value.loaded)
        assertEquals(emptyList(), said)
        val from = desk.box
        assertFalse(desk.post(from, "Hello", emptyList(), box = true, key = null))
        assertEquals("Hello", from.outbox.back?.text)
    }
}
