package dev.botdot.app.data

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest

/**
 * A tile's size set from the phone (#2053, ADR 323): the four sizes of the web page's change pop, in its words, and
 * PUT /api/dashboard/tiles/:id/size, drawn at once and drawn back when botdot refuses.
 */
class TileSizeTest {
    private val board = """{"sections":[],"tiles":[
        {"id":"a","kind":"value","title":"Temperature","size":"small","look":{"face":[{"type":"value","text":"21"}]}},
        {"id":"b","kind":"value","title":"Rain","wide":true,"look":{"face":[{"type":"value","text":"3"}]}}
        ],"pending":[]}"""

    private fun TestScope.desk(features: List<String>, server: FakeServer): Pair<Store, BoardDesk> {
        val store = Store(backgroundScope, MutableStateFlow(null))
        store.bots.set(emptyList())
        store.version.set(VersionInfo(features = features))
        store.dashboard.set(Api.JSON.decodeFromString(Dashboard.serializer(), board))
        return store to BoardDesk(store, server.api, backgroundScope)
    }

    private fun BoardDesk.cell(key: String) = state.value.rows.flatten().single { it.key == key }

    @Test fun theFourSizesAreTheWebPagesInItsWords() {
        assertEquals(listOf("small", "wide", "big", "row"), TileSize.SIZES)
        assertEquals(listOf("Small", "Wide", "Big", "Full width"), TileSize.SIZES.map { TileSize.words(it) })
        assertEquals("Size", TileSize.LABEL)
    }

    @Test fun aTileFromBeforeSizesIsWideWhenItSaysWide() {
        val wide = Api.JSON.decodeFromString(Tile.serializer(), """{"id":"b","wide":true}""")
        assertEquals("wide", TileSize.of(wide))
        assertEquals("big", TileSize.of(wide.copy(size = "big")))
        assertEquals("small", TileSize.of(wide.copy(wide = false, size = "huge")), "a size it doesn't know is small")
    }

    /** botdot's side: the Board as it has it now ([aSize] for the tile "a"), read by the Board's poll at any moment. */
    private class Botdot(var aSize: String = "small") {
        fun board() = """{"sections":[],"tiles":[
            {"id":"a","kind":"value","title":"Temperature","size":"$aSize","wide":${aSize != "small"}},
            {"id":"b","kind":"value","title":"Rain","wide":true}
            ],"pending":[]}"""
    }

    @Test fun aSizeIsSavedAndDrawnAtOnce() = runTest {
        val botdot = Botdot()
        val server = FakeServer { t ->
            if (t.method == "PUT") { botdot.aSize = "big"; 200 to """{"id":"a","kind":"value","title":"Temperature","size":"big","wide":true}""" } else 200 to botdot.board()
        }
        val (store, desk) = desk(listOf(TileSize.FEATURE), server)
        runCurrent()
        assertTrue(desk.cell("a").sizable)
        assertEquals(1, desk.cell("a").span)
        assertNull(desk.resize("a", "big"))
        val put = server.posts().single { it.method == "PUT" }
        assertEquals("/api/dashboard/tiles/a/size", put.path)
        assertEquals("""{"size":"big"}""", put.body)
        runCurrent()
        assertEquals("big", TileSize.of(store.dashboard.value.value!!.tiles.single { it.id == "a" }))
        assertEquals(2, desk.cell("a").span)
        // The size it has already: nothing is sent.
        assertNull(desk.resize("a", "big"))
        assertEquals(1, server.posts().count { it.method == "PUT" })
    }

    @Test fun aRefusedSizeIsDrawnBackAndSaid() = runTest {
        val botdot = Botdot()
        val server = FakeServer { t -> if (t.method == "PUT") 400 to """{"error":"size is one of small, wide, big, row"}""" else 200 to botdot.board() }
        val (store, desk) = desk(listOf(TileSize.FEATURE), server)
        runCurrent()
        assertEquals("size is one of small, wide, big, row", desk.resize("b", "row"))
        runCurrent()
        val b = store.dashboard.value.value!!.tiles.single { it.id == "b" }
        assertEquals("wide", TileSize.of(b))
        assertEquals("size is one of small, wide, big, row", desk.state.value.notice)
    }

    @Test fun aRefusalDoesNotUndoASizePickedSince() = runTest {
        lateinit var store: Store
        val botdot = Botdot()
        val server = FakeServer { t ->
            if (t.method != "PUT") 200 to botdot.board()
            else {
                // Another size is picked (and taken) while this one is on its way.
                botdot.aSize = "row"
                TileSend.replace(store, store.dashboard.value.value!!.tiles.single { it.id == "a" }.copy(size = "row", wide = true))
                400 to """{"error":"Not now"}"""
            }
        }
        val (s, desk) = desk(listOf(TileSize.FEATURE), server)
        store = s
        // No read of the Board in between: the Board as botdot had it before, read once.
        desk.active(false)
        desk.load()
        assertEquals("Not now", desk.resize("a", "big"))
        assertEquals("row", TileSize.of(store.dashboard.value.value!!.tiles.single { it.id == "a" }))
    }

    @Test fun anOlderBotdotOffersNoSize() = runTest {
        val (_, desk) = desk(emptyList(), FakeServer { 200 to board })
        runCurrent()
        assertFalse(desk.cell("a").sizable)
        assertFalse(TileSize.shows(null))
    }
}
