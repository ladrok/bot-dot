package dev.botdot.app.data

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** The Board tiles on home (#447): as the server names them, else every tile at the top; checked, unchecked and dragged. */
class HomeTilesTest {
    private val led = Tile(id = "led", title = "LED strip")
    private val group = Tile(id = "g", title = "Servers", kind = "group")
    private val cpu = Tile(id = "cpu", title = "Proxmox CPU", parent = "g")
    private val waiting = Tile(id = "w", title = "Disk", approved = false)
    private val tiles = listOf(led, group, cpu, waiting)

    @Test fun onlyFromABotdotThatTakesIt() {
        assertTrue(HomeTiles.shows(listOf("board-blocks", "home-tiles")))
        assertFalse(HomeTiles.shows(listOf("board-blocks")))
        assertFalse(HomeTiles.shows(null))
    }

    @Test fun withoutAChoiceEveryApprovedTileAtTheTop() {
        assertEquals(listOf("led", "g"), HomeTiles.on(Dashboard(tiles = tiles)).map { it.id })
    }

    @Test fun theServersListInItsOrderAlsoATileInAGroup() {
        val dash = Dashboard(tiles = tiles, home = listOf("cpu", "led", "gone"))
        assertEquals(listOf("cpu", "led"), HomeTiles.on(dash).map { it.id })
        assertEquals(listOf("cpu", "led") to listOf("g"), HomeTiles.rows(dash))
    }

    @Test fun checkedUncheckedAndDragged() {
        assertEquals(listOf("led"), HomeTiles.toggle(listOf("led", "g"), "g"))
        assertEquals(listOf("led", "g", "cpu"), HomeTiles.toggle(listOf("led", "g"), "cpu"))
        assertEquals(listOf("g", "cpu", "led"), HomeTiles.move(listOf("led", "g", "cpu"), "led", "cpu"))
        assertEquals(listOf("led", "g"), HomeTiles.move(listOf("led", "g"), "led", "nope"))
    }

    @Test fun steppedOnePlaceByAScreenReadersAction() {
        val on = listOf("led", "g", "cpu")
        assertEquals(listOf("g", "led", "cpu"), HomeTiles.step(on, "g", -1))
        assertEquals(listOf("led", "cpu", "g"), HomeTiles.step(on, "g", 1))
        assertEquals("the first goes no higher", on, HomeTiles.step(on, "led", -1))
        assertEquals("the last goes no lower", on, HomeTiles.step(on, "cpu", 1))
        assertEquals("a tile not on home", on, HomeTiles.step(on, "w", 1))
        assertEquals(listOf(false, true, true), on.map { HomeTiles.canStep(on, it, -1) })
        assertEquals(listOf(true, true, false), on.map { HomeTiles.canStep(on, it, 1) })
    }
}

/** The bot a tile of Home belongs to, whose head the tile shows (ADR 283). */
class TileKeeperTest {
    private val coder = Bot(id = "coder", name = "Coder", color = "#378add")
    private val cook = Bot(id = "cook", name = "Cook", color = "#e24b4a")
    private val bots = listOf(coder, cook)

    @Test fun theBotAATileNames() {
        val t = Tile(id = "t", title = "Builds", bot = "coder")
        assertEquals(coder, tileKeeper(t, listOf(t), bots))
    }

    @Test fun aGroupTakesTheOneBotWhoseTilesAreInIt() {
        val g = Tile(id = "g", title = "Kitchen", kind = "group")
        val tiles = listOf(g, Tile(id = "a", title = "Oven", parent = "g", bot = "cook"), Tile(id = "b", title = "Fridge", parent = "g", bot = "cook"))
        assertEquals(cook, tileKeeper(g, tiles, bots))
        assertEquals("its colour is the same bot's", cook.color, tileColor(g, tiles, bots))
    }

    @Test fun aTileOfNoBotOrOfSeveralIsTheChiefs() {
        val own = Tile(id = "t", title = "Weather")
        assertEquals(null, tileKeeper(own, listOf(own), bots))
        val g = Tile(id = "g", title = "Mixed", kind = "group")
        val mixed = listOf(g, Tile(id = "a", title = "A", parent = "g", bot = "cook"), Tile(id = "b", title = "B", parent = "g", bot = "coder"))
        assertEquals(null, tileKeeper(g, mixed, bots))
        assertEquals("a bot that is gone", null, tileKeeper(Tile(id = "t", title = "Old", bot = "gone"), emptyList(), bots))
    }
}
