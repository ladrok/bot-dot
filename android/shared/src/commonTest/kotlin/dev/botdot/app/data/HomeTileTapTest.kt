package dev.botdot.app.data

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** What a tap on a tile of Home does, and what the Board's page shows for a tile Home opened it at (ADR 283, #1892). */
class HomeTileTapTest {
    private fun dash(json: String): Dashboard = Api.JSON.decodeFromString(Dashboard.serializer(), json)

    private val board = """{"sections":["Home","Garden"],"tiles":[
        {"id":"lamp","kind":"switch","title":"Lamp","section":"Home","bot":"keeper","look":{"dot":{"filled":false},"tap":"toggle"}},
        {"id":"tv","kind":"switch","title":"TV","section":"Home","look":{"dot":{"filled":true},"tap":"toggle"},"confirm":"off"},
        {"id":"bell","kind":"button","title":"Doorbell","section":"Home","look":{"tap":"act"}},
        {"id":"temp","kind":"value","title":"Temperature","section":"Garden","look":{"face":[{"type":"value","text":"21.5"}],"tap":"refresh"}},
        {"id":"note","kind":"note","title":"Plan","look":{"tap":"panel"}},
        {"id":"odd","kind":"switch","title":"Odd","look":{"tap":"panel"}},
        {"id":"g","kind":"group","title":"Lights","section":"Garden","look":{"tap":"group"}},
        {"id":"g1","kind":"switch","title":"Hall","parent":"g","section":"Garden","look":{"dot":{"filled":true},"tap":"toggle"}}
        ]}"""
    private val tiles = dash(board).tiles.associateBy { it.id }
    private val bots = setOf("keeper")

    @Test fun aSwitchOrAButtonActsWhereItStandsAndNoOtherTileDoes() {
        for (id in listOf("lamp", "tv", "bell", "g1")) assertTrue(BoardTap.actsInPlace(tiles.getValue(id)), id)
        for (id in listOf("temp", "note", "odd", "g")) assertFalse(BoardTap.actsInPlace(tiles.getValue(id)), "$id opens on the Board")
    }

    @Test fun aTapOnHomeIsTheBoardPagesTapForASwitchAndAButton() {
        assertEquals(HomeTap.Send(true), HomeTap.of(tiles.getValue("lamp"), false, bots), "an off switch turns on")
        assertEquals(HomeTap.Send(false), HomeTap.of(tiles.getValue("g1"), false, bots), "an on one turns off")
        assertEquals(HomeTap.Send(null), HomeTap.of(tiles.getValue("bell"), false, bots), "a button runs")
        assertEquals(HomeTap.Ask(false), HomeTap.of(tiles.getValue("tv"), false, bots), "a tile that asks first asks")
        assertEquals(HomeTap.Send(false), HomeTap.of(tiles.getValue("tv"), false, bots, asked = true))
    }

    @Test fun anyOtherTileOpensTheBoardAtIt() {
        for (id in listOf("temp", "note", "odd", "g")) assertEquals(HomeTap.OnBoard(id), HomeTap.of(tiles.getValue(id), false, bots))
    }

    @Test fun aTileThatWaitsForTheOwnersOkOpensNeedsYou() {
        for (id in listOf("lamp", "bell", "temp", "g")) assertEquals(HomeTap.Needs, HomeTap.of(tiles.getValue(id), true, bots), id)
    }

    @Test fun theBoardPageShowsTheHeadingAndTheGroupOfTheTileHomeOpenedItAt() {
        val d = dash(board)
        assertEquals(TileReveal("", null), BoardKit.reveal(d, "lamp", ""), "nothing is hiding it")
        assertEquals(TileReveal("Home", null), BoardKit.reveal(d, "lamp", "Home"), "its heading is shown: it stays")
        assertEquals(TileReveal("", null), BoardKit.reveal(d, "lamp", "Garden"), "another heading is shown: all of them")
        assertEquals(TileReveal("Garden", "g"), BoardKit.reveal(d, "g1", "Garden"), "a tile in a group opens the group")
        assertEquals(TileReveal("", "g"), BoardKit.reveal(d, "g1", "Home"), "and the heading of the group, not another")
        assertEquals(TileReveal("", null), BoardKit.reveal(d, "note", "Home"), "a tile under no heading is under All")
        assertNull(BoardKit.reveal(d, "gone", ""), "a tile that is gone")
        assertNull(BoardKit.reveal(null, "lamp", ""))
        // With the group open and no filter, the tile is a cell of the page: it can be scrolled to.
        assertTrue("g1" in BoardKit.layout(d, "", setOf("g")))
    }
}
