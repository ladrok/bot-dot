package dev.botdot.app.data

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest

/**
 * A tap on a tile of Home's page (ADR 283, #2436), as Android's homeTap: a waiting tile is for Needs you, a switch or a
 * button acts in place, any other tile opens the Board at that tile, which the Board shows (BoardDesk.reveal).
 */
class HomeTileTapsTest {
    private val board = """{"sections":["Home","Garden"],"tiles":[
        {"id":"t1","kind":"switch","title":"Lamp","section":"Home","bot":"keeper","look":{"dot":{"filled":false},"tap":"toggle"},"confirm":"on"},
        {"id":"t2","kind":"button","title":"Doorbell","section":"Home","look":{"tap":"act"}},
        {"id":"t3","kind":"value","title":"Temperature","section":"Garden","look":{"tap":"refresh"},"bot":"keeper"},
        {"id":"g","kind":"group","title":"Lights","look":{"tap":"group"}},
        {"id":"g1","kind":"switch","title":"Hall","parent":"g","bot":"keeper","look":{"dot":{"filled":true},"tap":"toggle"}}
        ],"pending":[{"id":"t2","kind":"button","title":"Doorbell"}]}"""

    private fun TestScope.store(): Store {
        val store = Store(backgroundScope, MutableStateFlow(null))
        store.bots.set(listOf(Api.JSON.decodeFromString(Bot.serializer(), """{"id":"keeper","name":"Home Keeper"}""")))
        store.version.set(VersionInfo(features = listOf(TileAsk.FEATURE)))
        store.dashboard.set(Api.JSON.decodeFromString(Dashboard.serializer(), board))
        return store
    }

    @Test fun aWaitingTileIsForNeedsYouAndAnotherOpensTheBoardAtIt() = runTest {
        val taps = HomeTileTaps(backgroundScope, FakeServer { 200 to "{}" }.api, store())
        assertEquals(HomeTap.Needs, taps.tap("t2", asked = false))
        assertEquals(HomeTap.OnBoard("t3"), taps.tap("t3", asked = false))
        assertEquals("t3", taps.takeBoardTile())
        assertNull(taps.takeBoardTile(), "once")
        assertEquals(HomeTap.Quiet, taps.tap("gone", asked = false))
    }

    @Test fun aSwitchAsksFirstThenActsInPlace() = runTest {
        val server = FakeServer { t -> if (t.path.endsWith("/tap")) 200 to """{"queued":true}""" else 200 to board }
        val store = store()
        val taps = HomeTileTaps(backgroundScope, server.api, store)
        assertEquals(HomeTap.Ask(true), taps.tap("t1", asked = false))
        assertTrue(server.posts().isEmpty(), "nothing sent before the yes")
        assertEquals(HomeTap.Send(true), taps.tap("t1", asked = true))
        val sent = server.posts().single()
        assertEquals("/api/dashboard/tiles/t1/tap", sent.path)
        assertEquals("""{"on":true}""", sent.body)
        assertEquals(true, store.dashboard.value.value!!.tiles.first { it.id == "t1" }.look?.dot?.filled, "on at once")
        assertEquals("Home Keeper will do it when it is free", taps.words.value.said["t1"])
    }

    @Test fun aButtonThatWorkedPopsOnce() = runTest {
        val server = FakeServer { 200 to "{}" }
        val store = store()
        store.dashboard.update { d -> d.copy(pending = emptyList()) }
        val taps = HomeTileTaps(backgroundScope, server.api, store)
        assertEquals(HomeTap.Send(null), taps.tap("t2", asked = false))
        assertEquals(setOf("t2"), taps.words.value.popped)
    }

    @Test fun aRefusedTapSaysBotdotsWords() = runTest {
        val server = FakeServer { t -> if (t.path.endsWith("/tap")) 409 to """{"error":"It is offline"}""" else 200 to board }
        val taps = HomeTileTaps(backgroundScope, server.api, store())
        val e = assertFailsWith<Exception> { taps.tap("g1", asked = false) }
        assertEquals("It is offline", e.message)
    }

    @Test fun theBoardShowsTheTileHomeAskedFor() = runTest {
        val store = store()
        val desk = BoardDesk(store, FakeServer { 200 to board }.api, backgroundScope)
        runCurrent()
        desk.filter("Garden")
        assertTrue(desk.reveal("t1"))
        runCurrent()
        assertEquals("", desk.state.value.filter, "Lamp is under Home: all headings shown")
        assertTrue(desk.reveal("g1"))
        runCurrent()
        assertTrue(desk.state.value.rows.flatten().any { it.key == "g1" }, "its group opened")
        assertFalse(desk.reveal("gone"))
        desk.close()
    }
}
