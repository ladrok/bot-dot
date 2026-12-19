package dev.botdot.app.data

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.async
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.emptyFlow
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * The iPhone's Chief chat (ChiefDesk) keeps a draft per conversation and per account, as Android's ChiefChatModel
 * (ChiefDrafts, #2269, #2449): the words left unsent, the files picked, a failed message and its key.
 */
class ChiefDeskDraftsTest {
    private fun TestScope.desk(api: Api, drafts: ChiefDrafts<ChiefPicked> = ChiefDrafts({ api }) { ChiefPicked() }): ChiefDesk {
        val store = Store(backgroundScope, MutableStateFlow(api))
        runCurrent() // the Store takes its botdot first, which clears what it holds: what is set here comes after
        store.version.set(VersionInfo(features = listOf(MESSAGE_KEY)))
        return ChiefDesk(backgroundScope, api, store, emptyFlow(), drafts = drafts)
    }

    @Test fun wordsLeftUnsentStayWithTheConversationTheyWereTypedIn() = runTest {
        val desk = desk(unreachableApi())
        desk.open("c1")
        assertEquals("", desk.takeUnsent()) // the box shows c1
        val first = desk.state.value.draftKey
        desk.open("c2")
        assertNotEquals(first, desk.state.value.draftKey, "another conversation: the box takes its own draft")
        desk.leave("For the first", first) // the box still held what was typed in c1
        desk.leave("Lost", "an unknown draft") // a key this chat never showed keeps nothing
        assertEquals("", desk.takeUnsent(), "nothing of c1 in c2")
        desk.leave("For the second")
        desk.open("c1")
        assertEquals(first, desk.state.value.draftKey)
        assertEquals("For the first", desk.takeUnsent())
        desk.open("c2")
        assertEquals("For the second", desk.takeUnsent())
    }

    @Test fun aFailedMessageAndItsFilesComeBackOnlyInTheirConversation() = runTest {
        val desk = desk(unreachableApi())
        desk.open("c1")
        val photo = Attachment("photo.jpeg", "f1")
        desk.pick(photo)
        assertFalse(desk.send("Plan my week"))
        desk.open("c2")
        assertNull(desk.state.value.back, "c2's box has no failed message")
        assertNull(desk.state.value.note)
        assertNull(desk.takeFailed())
        val doc = Attachment("doc.pdf", "f2")
        desk.pick(doc)
        desk.open("c1")
        assertEquals(emptyList(), desk.state.value.files, "the photo went with the message, the doc is c2's")
        assertTrue(desk.state.value.note != null, "why it failed, above c1's box")
        assertEquals("Plan my week", desk.takeFailed())
        assertEquals(listOf(photo), desk.state.value.files)
        desk.open("c2")
        assertEquals(listOf(doc), desk.state.value.files)
    }

    @Test fun aRetryInItsConversationKeepsItsKeyAfterAnotherOpened() = runTest {
        var fail = true
        val server = FakeServer { t ->
            when {
                t.method == "POST" && t.path == "/api/chief/chats/c1/messages" ->
                    if (fail) { fail = false; 504 to "{}" } else 200 to """{"id":"c1","messages":[{"role":"user","text":"Hi"}],"total":1}"""
                t.path == "/api/chief/chats/c1" -> 200 to """{"id":"c1","messages":[],"total":0}"""
                t.path == "/api/chief/chats/c2" -> 200 to """{"id":"c2","messages":[],"total":0}"""
                else -> 404 to "{}"
            }
        }
        val desk = desk(server.api)
        desk.open("c1")
        assertFalse(desk.send("Hi"))
        desk.open("c2")
        assertNull(desk.takeFailed(), "the failed message is c1's")
        desk.open("c1")
        assertEquals("Hi", desk.takeFailed())
        assertTrue(desk.send("Hi"))
        val posts = server.posts().filter { it.path.endsWith("/messages") }
        assertEquals(listOf("/api/chief/chats/c1/messages", "/api/chief/chats/c1/messages"), posts.map { it.path })
        val keys = posts.map { Api.JSON.parseToJsonElement(it.body).jsonObject["key"]!!.jsonPrimitive.content }
        assertEquals(keys[0], keys[1], "sent again as it was: botdot takes it once")
    }

    @Test fun aFirstMessageGoesToTheChatItMadeWhileAnotherIsOpen() = runTest {
        val made = CompletableDeferred<Unit>()
        val server = FakeServer { t ->
            when {
                t.method == "POST" && t.path == "/api/chief/chats" -> { made.await(); 200 to """{"id":"new1","messages":[]}""" }
                t.method == "POST" && t.path == "/api/chief/chats/new1/messages" -> 200 to """{"id":"new1","messages":[{"role":"user","text":"Hello"}],"total":1}"""
                t.path == "/api/chief/chats/new1" -> 200 to """{"id":"new1","messages":[{"role":"user","text":"Hello"}],"total":1}"""
                t.path == "/api/chief/chats/c2" -> 200 to """{"id":"c2","messages":[],"total":0}"""
                else -> 404 to "{}"
            }
        }
        val desk = desk(server.api)
        desk.open(null)
        val box = desk.state.value.draftKey
        val sending = backgroundScope.async { desk.send("Hello") }
        waitUntil("the chat is being made") { server.posts().any { it.path == "/api/chief/chats" } }
        desk.open("c2") // the owner went to another conversation meanwhile
        made.complete(Unit)
        assertTrue(sending.await())
        assertEquals(listOf("/api/chief/chats", "/api/chief/chats/new1/messages"), server.posts().map { it.path }, "nothing posted to c2")
        assertEquals("c2", desk.state.value.chatId)
        desk.open("new1")
        assertEquals(box, desk.state.value.draftKey, "the new chat's draft is the one its first message went from")
    }

    @Test fun anotherAccountSeesNoneOfTheDrafts() = runTest {
        val api = unreachableApi()
        val mine = ChiefDrafts({ api }) { ChiefPicked() }
        val first = desk(api, mine)
        first.open("c1")
        first.leave("Private")
        assertEquals("Private", desk(api, mine).also { it.open("c1") }.takeUnsent(), "the same account's chat opened again")
        first.leave("Private")
        val theirs = desk(api, ChiefDrafts({ api }) { ChiefPicked() })
        theirs.open("c1")
        assertEquals("", theirs.takeUnsent())
    }
}
