package dev.botdot.app.data

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** A chart block's plot (#2472), as the web page's kitChart and wireCharts work it out, for both phones. */
class BoardChartTest {
    private val clock: (Long) -> String = { "t$it" }

    @Test fun anOlderServersPointsAreOneLineInTheChartsColour() {
        val p = BoardChart.plot(Block(type = "chart", points = listOf(2.0, 4.0, 3.0), color = "ok"), clock)!!
        assertEquals(1, p.lines.size)
        assertEquals("", p.lines[0].label)
        assertNull(p.lines[0].color, "the block's colour is already the chart's")
        assertEquals(-1, p.lines[0].slot, "the first line takes the chart's own colour")
        assertEquals(2.0, p.lo); assertEquals(4.0, p.hi)
        assertTrue(p.filled, "one line: the area under it, faint, as on the web page")
    }

    @Test fun severalSeriesTakeThePaletteInTurnAndNameTheLegend() {
        val b = Block(type = "chart", series = listOf(ChartSeries(listOf(1.0, 2.0), "In"), ChartSeries(listOf(3.0, 1.0), "Out"), ChartSeries(listOf(0.0, 5.0), "Lost", "warn")))
        val p = BoardChart.plot(b, clock)!!
        assertEquals(listOf(-1, 0, 1), p.lines.map { it.slot })
        assertEquals("warn", p.lines[2].color)
        assertEquals(listOf("In", "Out", "Lost"), p.lines.map { it.label })
        assertFalse(p.filled, "several lines: no area under them")
        assertTrue(BoardChart.plot(b.copy(style = "area"), clock)!!.filled)
    }

    @Test fun aChartWithTooFewPointsHasNoPlot() {
        assertNull(BoardChart.plot(Block(type = "chart", points = listOf(1.0)), clock))
        assertNull(BoardChart.plot(Block(type = "chart"), clock))
        assertNull(BoardChart.plot(Block(type = "chart", series = listOf(ChartSeries(listOf(null, null)))), clock))
        assertEquals(1, BoardChart.plot(Block(type = "chart", style = "bar", points = listOf(4.0)), clock)!!.count, "one bar is drawn")
        assertNull(BoardChart.plot(Block(type = "chart", style = "hbar", points = listOf(1.0, 2.0)), clock), "bars across are drawn from `bars`")
    }

    @Test fun barsStandOnZeroAndStackedOnesReachTheirSum() {
        val bars = BoardChart.plot(Block(type = "chart", style = "bar", series = listOf(ChartSeries(listOf(3.0, 5.0)), ChartSeries(listOf(4.0, 2.0)))), clock)!!
        assertEquals(0.0, bars.lo); assertEquals(5.0, bars.hi)
        assertTrue(bars.bars)
        val stacked = BoardChart.plot(Block(type = "chart", style = "stacked", series = listOf(ChartSeries(listOf(3.0, 5.0)), ChartSeries(listOf(4.0, null)))), clock)!!
        assertEquals(0.0, stacked.lo); assertEquals(7.0, stacked.hi)
        assertEquals(listOf(0.0 to 3.0, 3.0 to 7.0, 0.0 to 5.0), stacked.marks.map { it.from to it.to }, "each bar starts where the one under it ends")
        assertEquals(listOf(0.0 to 3.0, 0.0 to 5.0), bars.marks.filter { it.line == 0 }.map { it.from to it.to })
    }

    @Test fun aFlatLineGetsRoomAboveAndBelow() {
        val p = BoardChart.plot(Block(type = "chart", points = listOf(2.0, 2.0)), clock)!!
        assertEquals(1.0, p.lo); assertEquals(3.0, p.hi)
        val bar = BoardChart.plot(Block(type = "chart", style = "bar", points = listOf(0.0, 0.0)), clock)!!
        assertEquals(0.0, bar.lo); assertEquals(1.0, bar.hi)
    }

    @Test fun aGapBreaksTheLineIntoRuns() {
        val p = BoardChart.plot(Block(type = "chart", points = emptyList(), series = listOf(ChartSeries(listOf(1.0, 2.0, null, 4.0, 5.0)))), clock)!!
        assertEquals(listOf(0, 0, 1, 1), p.marks.map { it.run })
        assertEquals(listOf(0, 1, 3, 4), p.marks.map { it.at })
    }

    @Test fun aTapPicksThePointUnderItAndTheTooltipSaysEverySeriesThere() {
        val b = Block(type = "chart", unit = "°C", labels = listOf("Mon", "Tue", "Wed"), series = listOf(ChartSeries(listOf(20.0, 21.5, 19.0), "In"), ChartSeries(listOf(5.0, null, 4.0), "Out")))
        val p = BoardChart.plot(b, clock)!!
        assertEquals(0, p.index(0.2)); assertEquals(1, p.index(0.5)); assertEquals(2, p.index(1.4))
        assertEquals(0.5, p.at(1))
        assertEquals("Tue", p.names[1])
        assertEquals("In 21.5 °C", p.tip(1), "a gap says nothing")
        assertEquals("In 20 °C · Out 5 °C", p.tip(0))
        assertEquals("Mon" to "Wed", p.first to p.last)
        val bars = BoardChart.plot(b.copy(style = "bar"), clock)!!
        assertEquals(0, bars.index(0.3)); assertEquals(1, bars.index(0.34)); assertEquals(2, bars.index(1.0))
        assertEquals(0.5, bars.at(1))
        assertEquals("20 °C", BoardChart.plot(Block(type = "chart", unit = "°C", points = listOf(10.0, 20.0)), clock)!!.axisHi)
    }

    @Test fun timesNameThePointsByTheClock() {
        val p = BoardChart.plot(Block(type = "chart", points = listOf(1.0, 2.0), times = listOf(1L, 2L)), clock)!!
        assertEquals(listOf("t1", "t2"), p.names)
        assertEquals("t1" to "t2", p.first to p.last)
        assertEquals("2", p.tip(1))
        assertEquals("·", BoardChart.plot(Block(type = "chart", series = listOf(ChartSeries(listOf(1.0, 2.0, null)))), clock)!!.tip(2))
        val none = BoardChart.plot(Block(type = "chart", points = listOf(1.0, 2.0)), clock)!!
        assertNull(none.first); assertEquals("", none.names[0])
        assertEquals("2", none.axisHi); assertEquals("1", none.axisLo)
    }
}
