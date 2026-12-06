package dev.botdot.app.data

import dev.botdot.app.data.BoardCanvas.R
import kotlinx.coroutines.runBlocking
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/**
 * The board as a free canvas on Android (#784): the same cases as test/board-canvas.test.js for the web page's
 * rules (public/board-canvas.js), the layout read from botdot, and a drop sending the whole layout with PUT.
 */
class BoardCanvasTest {
    private lateinit var server: MockWebServer
    private lateinit var api: Api

    @Before fun start() {
        server = MockWebServer()
        server.start()
        api = Api(server.url("/").toString().trimEnd('/'))
    }

    @After fun stop() = server.close()

    private fun clear(l: Map<String, R>) {
        for (a in l.keys) for (b in l.keys) if (a < b) assertFalse("$a and $b overlap", BoardCanvas.hits(l.getValue(a), l.getValue(b)))
    }

    @Test fun twoFingersZoomOneToFourTimesWithTheCanvasHeldInside() {
        assertEquals(1.0, BoardCanvas.zoomIn(0.5), 0.0)
        assertEquals(4.0, BoardCanvas.zoomIn(9.0), 0.0)
        assertEquals(2.5, BoardCanvas.zoomIn(2.5), 0.0)
        // At 2 times on a view 800 by 600: at most 800 left and 600 up, never past the top left.
        assertEquals(-800.0 to -600.0, BoardCanvas.panIn(2.0, 800.0, 600.0, -2000.0, -2000.0))
        assertEquals(0.0 to 0.0, BoardCanvas.panIn(2.0, 800.0, 600.0, 50.0, 10.0))
        assertEquals(-300.0 to -100.0, BoardCanvas.panIn(2.0, 800.0, 600.0, -300.0, -100.0))
        assertEquals("all of it: no pan", 0.0 to 0.0, BoardCanvas.panIn(1.0, 800.0, 600.0, -300.0, -100.0))
    }

    @Test fun aButtonOfFixedHeightMovesWhereverItIsPressedAndNeverResizesTallOrShort() {
        val l = mapOf("new-card" to R(0, 0, 392, 64), "new-team" to R(400, 0, 392, 64), "goal:a" to R(0, 80, 592, 260))
        for (id in listOf("new-card" to 0, "new-team" to 400)) {
            val x = id.second.toDouble()
            assertEquals(id.first to null, BoardCanvas.held(l, x + 200.0, 32.0))
            assertEquals("its top, in the middle: moves", id.first to null, BoardCanvas.held(l, x + 200.0, 10.0))
            assertEquals("its bottom: moves", id.first to null, BoardCanvas.held(l, x + 200.0, 60.0))
            assertEquals("its right side: width only", id.first to "e", BoardCanvas.held(l, x + 385.0, 10.0))
            assertEquals("its left side: width only", id.first to "w", BoardCanvas.held(l, x + 5.0, 60.0))
        }
        assertEquals("a tall tile still resizes from its top edge", "goal:a" to "n", BoardCanvas.held(l, 300.0, 90.0))
    }

    @Test fun aHeldTileMovesFromItsMiddleAndResizesFromNearItsEdges() {
        val l = mapOf("goal:a" to R(0, 0, 592, 260), "files" to R(608, 0, 392, 260))
        assertEquals("goal:a" to null, BoardCanvas.held(l, 300.0, 100.0))
        assertEquals("goal:a" to "s", BoardCanvas.held(l, 300.0, 250.0))
        assertEquals("goal:a" to "se", BoardCanvas.held(l, 580.0, 250.0))
        assertEquals("files" to "w", BoardCanvas.held(l, 615.0, 100.0))
        // From the top too, as the web's edgeAt does (n, ne, nw).
        assertEquals("goal:a" to "n", BoardCanvas.held(l, 300.0, 10.0))
        assertEquals("goal:a" to "nw", BoardCanvas.held(l, 10.0, 10.0))
        assertEquals("goal:a" to "ne", BoardCanvas.held(l, 580.0, 10.0))
        assertEquals("files" to "nw", BoardCanvas.held(l, 615.0, 10.0))
        assertEquals("files" to "sw", BoardCanvas.held(l, 615.0, 250.0))
        assertNull(BoardCanvas.held(l, 1100.0, 100.0))
        assertNull("never arranged", BoardCanvas.arranged(listOf(BoardCanvas.FEATURE), null, l.keys.toList()))
        assertEquals(listOf("goal:a", "files"), BoardCanvas.readOrder(listOf(BoardCanvas.FEATURE), mapOf("files" to listOf(608.0, 0.0, 392.0, 260.0), "goal:a" to listOf(0.0, 0.0, 592.0, 260.0)), l.keys.toList()))
    }

    @Test fun theBoardAPhoneSendsTidyUpIsItsTilesInTheOrderTheyTakeFreeSpots() {
        val f = listOf(BoardCanvas.FEATURE, ProjectFiles.FEATURE)
        fun company(layout: String = "") = CompanySetup.of("""{"id":"p1","name":"Kitchen","phase":"running","day":12$layout}""")
        val ids = BoardCanvas.tiles(f, company(), false, false, null, true)
        assertTrue(ids.containsAll(listOf("days", "todo", "files")))
        // Never arranged: every tile shown, each at a place (the first free spots, as the column and a long press take them).
        val seen = BoardCanvas.seen(f, company(), null, true)!!
        assertEquals(ids.toSet(), seen.keys)
        assertEquals(BoardCanvas.raw(BoardCanvas.complete(null, ids)), seen)
        // Arranged, or without the canvas, or with no tile: nothing, and Tidy up sends what it always sent.
        assertNull(BoardCanvas.seen(f, company(""","layout":{"days":[0,0,1200,140]}"""), null, true))
        assertNull(BoardCanvas.seen(emptyList(), company(), null, true))
        assertNull("no tile", BoardCanvas.seen(f, CompanySetup.of("""{"id":"p1","phase":"running","board":[]}"""), null, false))
    }

    @Test fun kinds() {
        assertEquals("calendar", BoardCanvas.kindOf("calendar"))
        assertEquals("goal", BoardCanvas.kindOf("goal:o1"))
        assertEquals("new-card", BoardCanvas.kindOf("new-card"))
        assertNull(BoardCanvas.kindOf("goal"))
        assertNull(BoardCanvas.kindOf("calendar:x"))
        assertNull(BoardCanvas.kindOf("desk:1"))
        assertNull(BoardCanvas.kindOf("room:a/b"))
        assertNull(BoardCanvas.kindOf(""))
    }

    @Test fun fitKeepsTheCanvasAndTheSmallestSize() {
        assertEquals(R(1200 - 420, 0, 420, 260), BoardCanvas.fit("calendar", 1100.4, -5.0, 10.0, 10.0))
        assertEquals(R(0, 20, 1200, 300), BoardCanvas.fit("todo", 10.6, 20.2, 5000.0, 300.0))
    }

    @Test fun aCoveredTileSlidesDownAndPushesTheNext() {
        val l = mapOf("a" to R(0, 100, 400, 200), "b" to R(0, 216, 400, 200), "c" to R(0, 432, 400, 200))
        val out = BoardCanvas.settle(l, "a")
        assertEquals(R(0, 100, 400, 200), out["a"])
        assertEquals(R(0, 316, 400, 200), out["b"])
        assertEquals(R(0, 532, 400, 200), out["c"])
        clear(out)
    }

    @Test fun tilesApartStayAndNothingIsPulledUp() {
        val l = mapOf("a" to R(0, 0, 400, 200), "b" to R(416, 0, 400, 200), "c" to R(0, 900, 400, 100))
        assertEquals(l, BoardCanvas.settle(l, "a"))
    }

    @Test fun dragMovesAndResizes() {
        val l = mapOf("calendar" to R(0, 0, 600, 300), "todo" to R(616, 0, 400, 400))
        val moved = BoardCanvas.drag(l, "calendar", null, 500.0, 0.0)
        assertEquals(R(500, 0, 600, 300), moved["calendar"])
        assertEquals(316, moved.getValue("todo").y)
        clear(moved)
        val grown = BoardCanvas.drag(l, "calendar", "se", 200.0, 50.0)
        assertEquals(R(0, 0, 800, 350), grown["calendar"])
        assertEquals(366, grown.getValue("todo").y)
        clear(grown)
        assertEquals(R(280, 0, 420, 300), BoardCanvas.drag(mapOf("calendar" to R(100, 0, 600, 300)), "calendar", "w", 500.0, 0.0)["calendar"])
    }

    @Test fun completePlacesNewTilesAtTheFirstFreeSpot() {
        val out = BoardCanvas.complete(mapOf("calendar" to R(0, 0, 600, 300), "goal:gone" to R(0, 400, 400, 200)), listOf("calendar", "new-card"))
        assertEquals(setOf("calendar", "new-card"), out.keys)
        assertEquals(R(0, 0, 600, 300), out["calendar"])
        assertEquals(R(616, 0, 392, 64), out["new-card"])
        assertEquals(R(0, 316, 392, 560), BoardCanvas.complete(mapOf("calendar" to R(0, 0, 1000, 300)), listOf("calendar", "todo"))["todo"])
    }

    @Test fun newCardAndNewTeamAreAsTallAsAButton() {
        assertEquals(R(0, 700, 200, 64), BoardCanvas.fit("new-card", 0.0, 700.0, 200.0, 340.0))
        assertEquals(R(0, 0, 1200, 64), BoardCanvas.fit("new-team", 0.0, 0.0, 1500.0, 900.0))
        assertEquals(R(0, 0, 492, 64), BoardCanvas.drag(mapOf("new-card" to R(0, 0, 392, 64)), "new-card", "se", 100.0, 300.0)["new-card"])
        assertEquals(R(0, 700, 200, 64), BoardCanvas.complete(mapOf("new-card" to R(0, 700, 200, 340)), listOf("new-card"))["new-card"])
    }

    @Test fun grownDrawsATileThatNeedsMoreRoomAndSlidesWhatItCovers() {
        val layout = mapOf("new-card" to R(1000, 0, 200, 64), "todo" to R(800, 80, 392, 560))
        val out = BoardCanvas.grown(layout, "new-card", 392, 200)
        assertEquals(R(808, 0, 392, 200), out["new-card"])
        assertEquals(216, out.getValue("todo").y)
        clear(out)
        assertEquals(layout, BoardCanvas.grown(layout, "new-card", 100, 40))
        assertEquals(layout, BoardCanvas.grown(layout, "gone", 392, 200))
    }

    @Test fun heightIsTheLowestBottom() {
        assertEquals(0, BoardCanvas.height(emptyMap()))
        assertEquals(30, BoardCanvas.height(mapOf("a" to R(0, 10, 5, 20), "b" to R(0, 0, 5, 5))))
    }

    @Test fun aColumnReadsFromTheTopThenLeftToRight() {
        val l = mapOf("todo" to R(800, 0, 392, 560), "goal:o1" to R(0, 0, 592, 260), "card:k" to R(0, 276, 392, 220), "new-card" to R(408, 276, 392, 64), "days" to R(0, 600, 1200, 140))
        assertEquals(listOf("goal:o1", "todo", "card:k", "new-card", "days"), BoardCanvas.order(l))
        assertEquals(emptyList<String>(), BoardCanvas.order(emptyMap()))
    }

    @Test fun aBoardUnderTheMinimumScaleIsAColumn() {
        // ADR 273: the canvas is never drawn under 0.8 of its size, so under 960 dp the board is one column.
        assertEquals(0.8, BoardCanvas.MIN_SCALE, 0.0)
        assertTrue("a phone", BoardCanvas.column(390.0))
        assertTrue("a window with the chat open", BoardCanvas.column(850.0))
        assertTrue(BoardCanvas.column(959.0))
        assertFalse("exactly the minimum scale: the canvas", BoardCanvas.column(960.0))
        assertFalse(BoardCanvas.column(1300.0))
        assertFalse("an unknown width keeps the canvas", BoardCanvas.column(0.0))
    }

    @Test fun theLayoutIsReadAndSentWhole() = runBlocking {
        val c = CompanySetup.of("""{"id":"c1","phase":"running","layout":{"calendar":[0,0,600,300],"desk":[0,0,1,1]}}""")
        assertEquals(mapOf("calendar" to R(0, 0, 600, 300)), BoardCanvas.of(c.layout))
        assertNull(BoardCanvas.of(CompanySetup.of("""{"id":"c1","phase":"running"}""").layout))
        server.enqueue(MockResponse.Builder().code(200).addHeader("Content-Type", "application/json").body("""{"id":"c1","phase":"running","layout":{"todo":[0,0,400,400]}}""").build())
        val back = api.setLayout(BoardCanvas.raw(mapOf("todo" to R(0, 0, 400, 400))))
        val req = server.takeRequest()
        assertEquals("PUT", req.method)
        assertEquals("/api/company/layout", req.target)
        assertEquals("""{"layout":{"todo":[0,0,400,400]}}""", req.body?.utf8())
        assertEquals(mapOf("todo" to R(0, 0, 400, 400)), BoardCanvas.of(back.layout))
    }
}
