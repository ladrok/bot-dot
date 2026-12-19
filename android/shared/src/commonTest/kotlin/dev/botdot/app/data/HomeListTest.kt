package dev.botdot.app.data

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** Where a row of Home's list lands when the iPhone's list lets it go (ListLayout.moved), as Android's drag saves it. */
class HomeListTest {
    private val bots = listOf(
        Bot(id = "a", name = "A", pinned = 1),
        Bot(id = "b", name = "B", pinned = 2),
        Bot(id = "c", name = "C", group = "Work", order = 1),
        Bot(id = "d", name = "D", group = "Work", order = 2),
    )
    private val rows = ListLayout.rows(bots, emptyList(), emptySet())
    private val order = rows.pins + rows.layout // a, b, PINS, g:Work, c, d

    @Test fun theListIsDrawnPinnedFirst() = assertEquals(listOf("a", "b", ListLayout.PINS, "g:Work", "c", "d"), order)

    @Test fun aRowLetGoWhereItWasSavesNothing() = assertNull(ListLayout.moved(order, "c", bots, emptyList(), false))

    @Test fun aPinnedBotMovedAmongThePinnedTakesThatPlace() {
        val m = ListLayout.moved(listOf("b", "a", ListLayout.PINS, "g:Work", "c", "d"), "a", bots, emptyList(), false)!!
        assertEquals("a", m.bot)
        assertEquals("""{"pinned":2}""", m.change.toString())
    }

    @Test fun aBotLetGoAboveTheLineIsPinnedLast() {
        val m = ListLayout.moved(listOf("a", "b", "d", ListLayout.PINS, "g:Work", "c"), "d", bots, emptyList(), false)!!
        assertEquals("""{"pinned":3}""", m.change.toString())
    }

    @Test fun aPinnedBotLetGoInACategoryLeavesThePinned() {
        val m = ListLayout.moved(listOf("b", ListLayout.PINS, "g:Work", "a", "c", "d"), "a", bots, emptyList(), false)!!
        assertEquals("""{"group":"Work","order":1,"pinned":0}""", m.change.toString())
    }

    @Test fun aBotMovedInItsCategoryTakesItsNewOrder() {
        val m = ListLayout.moved(listOf("a", "b", ListLayout.PINS, "g:Work", "d", "c"), "d", bots, emptyList(), false)!!
        assertEquals("""{"group":"Work","order":1}""", m.change.toString())
    }
}

/** A bot's mark as the iPhone paints it (FigurePaint), from the definition every app draws from (lib/figure.json). */
class FigurePaintTest {
    private val def = FigureDef.parse(fixture("figureDefinition"))

    @Test fun aColourIsReadAsTheAppsReadIt() {
        assertEquals(0x1D9E75, FigurePaint.colorOf("#1d9e75"))
        assertEquals(0x1D9E75, FigurePaint.colorOf("#ff1d9e75"))
        assertNull(FigurePaint.colorOf("teal"))
        assertNull(FigurePaint.colorOf(null))
    }

    @Test fun aTileIsItsMutedSquareItsIconAndItsStatesSignal() {
        val working = FigurePaint.figure(def, "#1d9e75", "working", null)
        // lib/figure.json mutes a tile 25% towards #3d3c38: #1d9e75 is #258666.
        assertEquals(0x258666, (working.ops.first() as FigurePaint.Op.RoundRect).color)
        assertTrue(working.ops.none { it is FigurePaint.Op.Arc }, "lib/figure.json gives working no ring")
        assertEquals(listOf(0f, 0f, 24f, 24f), working.view, "lib/figure.json's box")
        assertTrue(working.ops.none { it is FigurePaint.Op.Circle && it.cut }, "working has no dot")
        // lib/figure.json: needs_you's dot is #e0a23a, cut out of the tile.
        val needs = FigurePaint.figure(def, "#1d9e75", "needs_you", null)
        assertTrue(needs.ops.any { it is FigurePaint.Op.Circle && it.cut })
        assertTrue(needs.ops.any { it is FigurePaint.Op.Circle && !it.cut && it.color == 0xE0A23A })
        val failed = FigurePaint.figure(def, "#1d9e75", "failed", null)
        assertTrue(failed.ops.any { it is FigurePaint.Op.Circle && !it.cut && it.color == 0xD9534F })
    }

    @Test fun theSmallMarkShowsNoState() {
        val small = FigurePaint.small(def, null, null)
        assertEquals(listOf(-1f, -1f, 26f, 26f), small.view, "lib/figure.json's tile.small.view")
        assertTrue(small.ops.none { it is FigurePaint.Op.Arc || (it is FigurePaint.Op.Circle && it.cut) })
        assertEquals(0x75746E, (small.ops.first() as FigurePaint.Op.RoundRect).color, "a bot without a colour is grey (#888780), muted")
    }

    @Test fun aPortraitIsTheFigureInItsDefaultStateFramedAsANotificationsPicture() {
        // The widget's heads (ADR 301), as Android's figureBitmap: the default state, framed by FigureDef.portrait.
        val tile = FigurePaint.portrait(def, "#1d9e75", null, dark = false)
        assertEquals(listOf(0f, 0f, 24f, 24f), tile.view, "a tile's portrait is its box")
        assertEquals(FigurePaint.figure(def, "#1d9e75", null, null, dark = false).ops.size, tile.ops.size)
        assertEquals(1f, tile.opacity)
        val bare = FigurePaint.portrait(FigureDef.BARE, "#1d9e75", null, dark = true)
        assertEquals(listOf(4.5f, 9f, 15f, 15f), bare.view, "the bare head fills the picture")
        assertTrue(bare.ops.any { it is FigurePaint.Op.Circle && it.color == 0x1D9E75 })
    }

    @Test fun withoutATileABareHeadIsItsCircle() {
        val bare = FigurePaint.figure(FigureDef.BARE, "#1d9e75", null, null)
        assertTrue(bare.ops.any { it is FigurePaint.Op.Circle && it.color == 0x1D9E75 })
    }

    // The head, as a definition without a tile draws it; and the tile with a ring for working, as a definition may give one.
    private val full = Json.parseToJsonElement(fixture("figureDefinition")).jsonObject
    private val head = FigureDef.parse(JsonObject(full - "tile").toString())
    private val ringed = full["tile"]!!.jsonObject.let { t ->
        FigureDef.parse(JsonObject(full + ("tile" to JsonObject(t + ("states" to JsonObject(t["states"]!!.jsonObject +
            ("working" to Json.parseToJsonElement("""{"ring":"#5fb98f"}"""))))))).toString())
    }
    private fun pushes(d: FigurePaint.Drawing) = d.ops.filterIsInstance<FigurePaint.Op.Push>().map { listOf(it.a, it.b, it.c, it.d, it.e, it.f) }

    @Test fun aHeadMovesWithTheClockAndHoldsItsPoseWithoutIt() {
        // An idle head blinks: part of the way through the stretch that moves, its layers are not where they rest.
        val (wait, run) = head.nextMove("idle", 0.0)!!
        val t = wait + run / 2
        val still = FigurePaint.figure(head, "#1d9e75", "idle", null)
        assertEquals(pushes(still), pushes(FigurePaint.figureAt(head, "#1d9e75", "idle", null, true, null, null)), "no clock: the still pose")
        val moving = FigurePaint.figureAt(head, "#1d9e75", "idle", null, true, t, null)
        assertTrue(pushes(moving) != pushes(still), "it moves")
        assertTrue(FigurePaint.moves(head, "idle"))
        assertTrue(!FigurePaint.moves(head, "paused"), "a paused head never moves")
    }

    @Test fun aRingTurnsOnceEveryRingSeconds() {
        val s = ringed.tile!!.ringSeconds
        fun start(seconds: Double?) = FigurePaint.figureAt(ringed, "#1d9e75", "working", null, true, seconds, null).ops.filterIsInstance<FigurePaint.Op.Arc>().single().start
        assertEquals(-90f, start(null), 0.01f, "still: from the top")
        assertEquals(0f, start(s / 4), 0.01f, "a quarter turn")
        assertEquals(-90f, start(s), 0.01f, "round again")
        assertTrue(FigurePaint.moves(ringed, "working"))
        assertTrue(!FigurePaint.moves(def, "working"), "lib/figure.json gives working no ring: its tile stands still")
        assertTrue(!FigurePaint.moves(def, "idle"))
    }

    @Test fun aTileMovesOnceForAChangeOfStateAsAndroidDrawsIt() {
        assertEquals(1.14, FigurePaint.changeSeconds(def), 0.001, "lib/figure.json's longest move: done's 1.14 seconds")
        assertEquals(0.0, FigurePaint.changeSeconds(head), "a head has no change to move for")
        // Needs you: the dot grew in, then one thin circle goes out from it, fading.
        val needs = FigurePaint.figureAt(def, "#1d9e75", "needs_you", null, true, 0.5, def.moment("idle", "needs_you", 0.5, false))
        val pulse = needs.ops.filterIsInstance<FigurePaint.Op.Circle>().single { it.stroke != null }
        assertEquals(0xE0A23A, pulse.color)
        assertTrue(pulse.alpha in 0f..0.8f && pulse.r > def.tile!!.dot[2])
        // A run that ended well: the icon gives way to a check drawn part of the way.
        val done = FigurePaint.figureAt(def, "#1d9e75", "idle", null, true, 0.2 * 1.14, def.moment("working", "idle", 0.2 * 1.14, false))
        val check = done.ops.filterIsInstance<FigurePaint.Op.Shape>().last()
        assertEquals(0xFFFFFF, check.color)
        assertTrue(check.trim > 0f && check.trim < 1f, "drawn part of the way")
        val fading = FigurePaint.figureAt(def, "#1d9e75", "idle", null, true, 0.05 * 1.14, def.moment("working", "idle", 0.05 * 1.14, false))
        val icon = fading.ops.filterIsInstance<FigurePaint.Op.Shape>()
        assertTrue(icon.isNotEmpty() && icon.all { it.alpha > 0f && it.alpha < 1f }, "the icon fades")
        // Paused fades in: the drawing's opacity is the moment's.
        val paused = FigurePaint.figureAt(ringed, "#1d9e75", "paused", null, true, 0.05, ringed.moment("working", "paused", 0.05, false))
        assertTrue(paused.opacity < 1f && paused.opacity > def.opacity("paused"))
        val gone = paused.ops.filterIsInstance<FigurePaint.Op.Arc>().single()
        assertEquals(0x5FB98F, gone.color)
        assertTrue(gone.alpha < 1f, "the old ring goes")
        // Without a moment the tile is drawn as it stands.
        assertEquals(FigurePaint.figure(def, "#1d9e75", "needs_you", null).ops.size, FigurePaint.figureAt(def, "#1d9e75", "needs_you", null, true, 0.5, null).ops.size)
    }
}
