package dev.botdot.app.data

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * A room's unread state, kept by the front door (#2292): the rooms with news in Home's row and dots on their rows,
 * the "New" line where the room's firstUnread was when it opened, and the room read while it is on screen in front.
 */
class RoomsUnreadTest {
    private fun room(id: String, unread: Int, first: String?) =
        """{"id":"$id","name":"Room $id","by":"ann","members":[{"account":"ann"}],"last":{"id":"m3","account":"bob","text":"Hi"},"unread":$unread,"firstUnread":${first?.let { "\"$it\"" } ?: "null"}}"""

    /** A front door that keeps what was read, as the real one: once r1 is read, it says so. */
    private fun server(unreadOn: Boolean = true): FakeServer {
        var read = false
        return FakeServer { t ->
            if (t.method == "POST" && t.path == "/front-door/rooms/r1/read") read = true
            when (t.method to t.path) {
                "GET" to "/front-door/session" -> 200 to """{"rooms":true,"roomUnread":$unreadOn,"account":"ann"}"""
                "GET" to "/front-door/rooms" -> 200 to """{"rooms":[${if (read) room("r1", 0, null) else room("r1", 2, "m2")},${room("r2", 0, null)}],"invites":[]}"""
                "GET" to "/front-door/rooms/r1/messages" -> 200 to """{"messages":[{"id":"m1","account":"ann","text":"Hey"},{"id":"m2","account":"bob","text":"Yo"},{"id":"m3","account":"bob","text":"Hi"}],"more":false}"""
                "POST" to "/front-door/rooms/r1/read" -> 200 to """{"room":${room("r1", 0, null)}}"""
                else -> 404 to """{"error":"No such thing"}"""
            }
        }
    }

    private fun TestScope.hub(s: FakeServer, front: Boolean = true) =
        RoomsHub(backgroundScope, MutableStateFlow(s.api), MutableStateFlow(VersionInfo(features = listOf("accounts"))), MutableStateFlow(front))

    private suspend fun TestScope.until(ready: suspend () -> Boolean) {
        repeat(400) {
            runCurrent()
            if (ready()) return
            withContext(Dispatchers.Default) { delay(5) }
        }
        throw AssertionError("never ready")
    }

    private fun body(t: Took): JsonObject = Api.JSON.parseToJsonElement(t.body).jsonObject

    @Test fun theListShowsTheRoomsWithNewsAndHomesRowCountsThem() = runTest {
        val s = server()
        val desk = RoomsDesk(hub(s), s.api, backgroundScope) { it.orEmpty() }
        until { desk.state.value.loaded }
        assertEquals(listOf(2, 0), desk.state.value.rooms.map { it.unread })
        assertEquals("1 new", desk.state.value.row)
    }

    @Test fun anInvitationIsSaidBeforeTheNews() {
        assertEquals("1 invitation", RoomWords.rowLine(1, 3))
        assertEquals("3 new", RoomWords.rowLine(0, 3))
        assertNull(RoomWords.rowLine(0, 0))
    }

    @Test fun aRoomOpenedInFrontIsReadAndKeepsItsNewLine() = runTest {
        val s = server()
        val hub = hub(s)
        val chat = RoomChatDesk(backgroundScope, s.api, hub, "r1", MutableSharedFlow()) { it.orEmpty() }
        until { hub.list.value != null }
        chat.start()
        until { chat.state.value.loaded && s.posts().isNotEmpty() }
        val read = s.posts().single()
        assertEquals("/front-door/rooms/r1/read", read.path)
        assertEquals("m3", body(read).getValue("message").jsonPrimitive.content)
        until { hub.list.value?.rooms?.first()?.unread == 0 }
        assertEquals("m2", chat.state.value.newFirst, "the line stays above the first unread while the room is open")
        chat.stop()
        assertNull(hub.open.value)
    }

    @Test fun aLineFurtherBackThanThePageAsksForMore() = runTest {
        val s = server()
        val hub = hub(s, front = false)
        until { hub.list.value != null }
        hub.opened("r1")
        until { hub.open.value?.placed == true }
        assertTrue(hub.lineBeyond("r1", listOf(RoomMessage(id = "m3"))))
        assertTrue(!hub.lineBeyond("r1", listOf(RoomMessage(id = "m2"), RoomMessage(id = "m3"))))
        assertTrue(!hub.lineBeyond("r2", emptyList()), "only the open room")
    }

    @Test fun aRoomOpenedBehindAnotherAppIsNotRead() = runTest {
        val s = server()
        val hub = hub(s, front = false)
        val chat = RoomChatDesk(backgroundScope, s.api, hub, "r1", MutableSharedFlow()) { it.orEmpty() }
        until { hub.list.value != null }
        chat.start()
        until { chat.state.value.loaded }
        assertTrue(s.posts().isEmpty())
        assertEquals("m2", chat.state.value.newFirst)
    }

    @Test fun aReadThatFailsBringsTheCountBack() = runTest {
        val s = FakeServer { t ->
            when (t.method to t.path) {
                "GET" to "/front-door/session" -> 200 to """{"rooms":true,"roomUnread":true,"account":"ann"}"""
                "GET" to "/front-door/rooms" -> 200 to """{"rooms":[${room("r1", 2, "m2")}],"invites":[]}"""
                else -> 500 to """{"error":"Down"}"""
            }
        }
        val hub = hub(s)
        until { hub.list.value != null }
        hub.opened("r1")
        until { s.posts().isNotEmpty() }
        until { hub.list.value?.rooms?.first()?.unread == 2 }
        hub.closed("r1")
    }

    @Test fun aFrontDoorFromBeforeMarksNothing() = runTest {
        val s = server(unreadOn = false)
        val hub = hub(s)
        val chat = RoomChatDesk(backgroundScope, s.api, hub, "r1", MutableSharedFlow()) { it.orEmpty() }
        until { hub.list.value != null }
        chat.start()
        until { chat.state.value.loaded }
        assertTrue(s.posts().isEmpty())
        assertNull(chat.state.value.newFirst)
    }

    @Test fun aNewMessageEventCarriesTheRoomsCount() {
        val a = RoomsAnswer(listOf(Room(id = "r1", name = "R")))
        val ev = FeedEvent(null, "room_message", Api.JSON.parseToJsonElement("""{"roomId":"r1","message":{"id":"m9","account":"bob","text":"Hi"},"unread":4,"firstUnread":"m6"}""").jsonObject)
        val r = Rooms.applied(a, ev).rooms.single()
        assertEquals(4, r.unread)
        assertEquals("m6", r.firstUnread)
        assertEquals("m9", r.last?.id)
        // An older front door says no count: the room keeps its own.
        val old = FeedEvent(null, "room_message", Api.JSON.parseToJsonElement("""{"roomId":"r1","message":{"id":"m10","account":"bob","text":"Hi"}}""").jsonObject)
        assertEquals(4, Rooms.applied(RoomsAnswer(listOf(r)), old).rooms.single().unread)
    }
}
