package dev.botdot.app.ui

import dev.botdot.app.data.BoardWords
import dev.botdot.app.data.refreshLine
import dev.botdot.app.markdown.Block
import dev.botdot.app.data.stripTiles
import dev.botdot.app.data.stripKpi
import dev.botdot.app.data.stripNote
import dev.botdot.app.data.Dashboard
import dev.botdot.app.data.Tile
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** The Board's name, its strip in the list and its empty page say what the web page says (BOARD-002). */
class BoardWordsTest {
    @Test fun noStripBeforeTheBoardHasLoaded() {
        assertNull(stripTiles(null))
    }

    @Test fun anEmptyBoardHasItsStripWithNoTiles() {
        assertEquals(emptyList<Tile>(), stripTiles(Dashboard()))
    }

    @Test fun aTileWhoseScriptWaitsIsNotOnItYet() {
        val waiting = Tile(id = "t1", title = "Disk", approved = false)
        assertEquals(emptyList<Tile>(), stripTiles(Dashboard(tiles = listOf(waiting), pending = listOf(waiting))))
    }

    @Test fun theStripShowsTheTilesOutsideGroups() {
        val light = Tile(id = "t1", title = "Light")
        val lights = Tile(id = "g", title = "Lights", kind = "group")
        val inside = Tile(id = "t2", title = "Desk", parent = "g")
        assertEquals(listOf(light, lights), stripTiles(Dashboard(tiles = listOf(light, lights, inside))))
    }

    @Test fun theWords() {
        assertEquals("Board · Nothing on it yet", "${BoardWords.NAME} · ${BoardWords.NOTHING}")
        assertEquals("Tiles for the things you use most: a light switch, the temperature, a shopping list, a morning summary.", BoardWords.WHAT_FOR)
        assertEquals("Nothing is on it yet. Tell the Chief or any bot, for example: “Put a shopping list on my board.”", BoardWords.TELL + BoardWords.EXAMPLE)
    }

    /** Add opens the Chief with the words the web page starts its box with (public/board.js, addToBoard). */
    @Test fun addStartsTheChiefsBox() {
        assertEquals("Add", BoardWords.ADD)
        assertEquals("Add a tile", BoardWords.ADD_TILE)
        assertEquals("Put on my Board: ", BoardWords.START)
    }

    /** A tile's pop-up says how often it refreshes, as the web page says it (#42); nothing when it reads nothing. */
    @Test fun howOftenATileRefreshes() {
        val change = " Ask the Chief of Staff to change it."
        assertEquals("Refreshes every minute while the Board is open.$change", refreshLine(Tile(id = "t", every = 60)))
        assertEquals("Refreshes every 15 minutes while the Board is open.$change", refreshLine(Tile(id = "t", every = 900)))
        assertEquals("Refreshes every hour while the Board is open.$change", refreshLine(Tile(id = "t", every = 3600)))
        assertEquals("Refreshes every 2 hours while the Board is open.$change", refreshLine(Tile(id = "t", every = 7200)))
        assertEquals("Refreshes every day while the Board is open.$change", refreshLine(Tile(id = "t", every = 86400)))
        assertEquals("Refreshes every 30 seconds while the Board is open.$change", refreshLine(Tile(id = "t", every = 30)))
        assertEquals("Refreshes only when tapped.$change", refreshLine(Tile(id = "t", every = 0)))
        assertNull(refreshLine(Tile(id = "t")))
    }

    // The strip over the keys (#397): one kpi card per tile, the web page's rule (list.js, stripKpi)

    @Test fun aStripCardIsTheTilesTitleOverItsFirstNumber() {
        val face = listOf(dev.botdot.app.data.Block(type = "text", text = "hi"), dev.botdot.app.data.Block(type = "row", blocks = listOf(dev.botdot.app.data.Block(type = "kpi", text = "62", unit = "%", ratio = 0.62))))
        val disk = stripKpi(Tile(id = "t1", title = "Disk", look = dev.botdot.app.data.TileLook(face = face)))!!
        assertEquals(listOf("Disk", "62", "%", "0.62"), listOf(disk.label, disk.text, disk.unit, disk.ratio.toString()))
        val temp = stripKpi(Tile(id = "t2", title = "Living room", look = dev.botdot.app.data.TileLook(face = listOf(dev.botdot.app.data.Block(type = "value", text = "21.5", unit = "°C", points = listOf(20.7, 21.5))))))!!
        assertEquals(listOf(20.7, 21.5), temp.points)
        val bar = stripKpi(Tile(id = "t3", title = "Backup", look = dev.botdot.app.data.TileLook(face = listOf(dev.botdot.app.data.Block(type = "progress", text = "40 %", unit = "%", ratio = 0.4)))))!!
        assertNull("a bar's text has its unit already", bar.unit)
        assertEquals("a tile with no number: its one-line value", "3 items", stripKpi(Tile(id = "t4", title = "Shopping", look = dev.botdot.app.data.TileLook(short = "3 items")))?.text)
        assertNull("nor that: its dot", stripKpi(Tile(id = "t5", title = "Heating", kind = "switch", look = dev.botdot.app.data.TileLook())))
    }

    // A note's text on the strip (#1505), the web page's rule (list.js, stripKpi, #1502)

    @Test fun aNoteWithTextShowsItsTextOnTheStripAndOneWithoutKeepsItsDot() {
        val text = dev.botdot.app.data.Block(type = "text", text = "Buy milk and bread", markdown = true, lines = 3)
        val note = Tile(id = "n1", title = "QA note", kind = "note", look = dev.botdot.app.data.TileLook(face = listOf(text)))
        assertEquals("a note with text: its text block", "Buy milk and bread", stripNote(note)?.text)
        assertNull("it has no number", stripKpi(note))
        val empty = Tile(id = "n2", title = "Empty note", kind = "note", look = dev.botdot.app.data.TileLook(face = listOf(text.copy(text = ""))))
        assertNull("a note with no text keeps its dot", stripNote(empty))
        val value = Tile(id = "t1", title = "Living room", look = dev.botdot.app.data.TileLook(face = listOf(dev.botdot.app.data.Block(type = "value", text = "21.5", unit = "°C"), text)))
        assertNull("a tile with a number is as before", stripNote(value))
        assertNull("a switch is as before", stripNote(Tile(id = "t2", title = "Heating", kind = "switch", look = dev.botdot.app.data.TileLook())))
        assertNull("a text block that is not markdown is not a note's text", stripNote(note.copy(look = dev.botdot.app.data.TileLook(face = listOf(text.copy(markdown = false))))))
    }

    @Test fun aPageWithNoNumberShowsItsAgeOnTheStrip() {
        val at = java.time.Instant.now().minusSeconds(7200).toString()
        assertEquals("2 h", stripKpi(Tile(id = "t6", title = "Memo", kind = "page", at = at, look = dev.botdot.app.data.TileLook()))?.text)
        assertEquals("its first kpi first", "3/3", stripKpi(Tile(id = "t7", title = "Health", kind = "page", at = at, look = dev.botdot.app.data.TileLook(short = "3/3")))?.text)
    }

    @Test fun theNeedsYouCardCountsWhatWaits() {
        assertEquals("1 needs you", needsCount(1))
        assertEquals("3 need you", needsCount(3))
    }
}
