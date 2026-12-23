package dev.botdot.app.answerview

import dev.botdot.app.data.BoardChart
import dev.botdot.app.data.fixture
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertIs
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** What both phones draw of an answer view (ADR 242): worked out once here, drawn by Compose and by SwiftUI. */
class AnswerViewDrawTest {
    private val views = assertNotNull(AnswerViews.of(fixture("uiCatalog")))
    private fun node(root: String) = assertIs<ViewResult.Drawn>(views.validate("""{"alt":"A","root":$root}""")).root

    @Test fun aKpiSaysItsChangeAndWhetherItIsGood() {
        val k = ViewDraw.kpi(node("""{"type":"kpi","label":"Revenue","value":"12","unit":"k","of":"20","points":[3,5,8],"good":"up","sub":"this week","source":"Stripe"}"""))
        assertEquals("▲ 5", k.arrow)
        assertEquals(true, k.good)
        assertEquals(listOf(3.0, 5.0, 8.0), k.points)
        assertEquals("Revenue, 12 k, Up 5, of 20, this week, Source: Stripe", k.spoken)
        val down = ViewDraw.kpi(node("""{"type":"kpi","label":"Errors","value":"4","points":[9,4],"good":"up","source":"s"}"""))
        assertEquals("▼ 5", down.arrow)
        assertEquals(false, down.good, "it went down, and up is good")
        val unsaid = ViewDraw.kpi(node("""{"type":"kpi","label":"Visits","value":"4","points":[1,3]}"""))
        assertNull(unsaid.good, "the bot didn't say which way is good")
        assertEquals("No source", ViewDraw.source(node("""{"type":"kpi","label":"Visits","value":"4"}""")))
        assertEquals("Visits, 4, Up 2, No source", unsaid.spoken)
        val flat = ViewDraw.kpi(node("""{"type":"kpi","label":"Same","value":"4","points":[2,2],"good":"up","source":"s"}"""))
        assertNull(flat.arrow)
        assertNull(flat.good)
    }

    // #2560: an answer's chart is the block kit's, so both phones draw it as the Board's.
    @Test fun aChartIsTheBlockKitsChart() {
        val b = ViewDraw.chart(node("""{"type":"chart","style":"area","title":"Sales","unit":"k","labels":["Q1","Q2","Q3"],"series":[{"label":"EU","points":[-1,null,4]},{"points":[3,4,5]},{"points":[1,1,1]}],"source":"s"}"""))
        assertEquals("Sales", b.text)
        assertEquals(listOf("EU", null, null), b.series.map { it.label }, "a series the bot didn't name has no legend")
        assertEquals(listOf(null, "ok", "warn"), b.series.map { it.color }, "colours by its number, the first the chart's own")
        val six = ViewDraw.chart(node("""{"type":"chart","series":[${List(6) { """{"points":[1,2]}""" }.joinToString()}],"source":"s"}"""))
        assertEquals((0..5).map { ViewDraw.seriesColor(it) }, BoardChart.colors(six, null), "a chart's six are a pie's (#2592)")
        val plot = assertNotNull(BoardChart.plot(b))
        assertTrue(plot.filled)
        assertEquals(-1.0, plot.lo, "down to the lowest value")
        assertEquals("5 k", plot.axisHi)
        assertEquals(listOf(0, 1), plot.marks.filter { it.line == 0 }.map { it.run }, "a gap breaks the line")
        assertEquals("EU 4 k · 5 k · 1 k", plot.tip(2))
        assertEquals(false, assertNotNull(BoardChart.plot(ViewDraw.chart(node("""{"type":"chart","series":[{"points":[1,2]},{"points":[2,1]}],"source":"s"}""")))).filled, "several lines: no area")
        assertEquals(listOf(0.5, 1.0), ViewDraw.chart(node("""{"type":"chart","style":"hbar","series":[{"points":[2,4]}],"source":"s"}""")).bars.map { it.ratio })
    }

    @Test fun aProgressBarIsFullToItsValue() {
        val p = ViewDraw.progress(node("""{"type":"progress","label":"Done","value":140}"""))
        assertEquals(1.0, p.share)
        assertEquals("Done, 100%", p.spoken)
        assertEquals("3 of 4", ViewDraw.progress(node("""{"type":"progress","label":"Steps","value":75,"text":"3 of 4"}""")).shown)
    }

    @Test fun aChartIsSaidByItsKindTitleAndPoints() {
        val c = node("""{"type":"chart","style":"bar","title":"Sales","labels":["Q1","Q2"],"series":[{"label":"EU","points":[1,null]},{"points":[3,4]}],"source":"s"}""")
        assertEquals("Bar chart, Sales, 2 points. Data shows the numbers as a table.", ViewDraw.chartSpoken(c))
        assertEquals("Price: A 10, B 12", ViewDraw.comparisonSpoken(listOf("A", "B"), ViewDraw.items(node("""{"type":"comparison","options":["A","B"],"rows":[{"label":"Price","values":["10",12]}]}"""), "rows").single()))
        assertEquals("Store: Kraków, Sales: 12", ViewDraw.rowSpoken(listOf("Store", "Sales"), listOf("Kraków", "12")))
        assertEquals("Donut chart", ViewDraw.chartKind(node("""{"type":"pie","donut":true,"slices":[{"label":"A","value":1}],"source":"s"}""")))
    }

    @Test fun aHorizontalBarIsAsLongAsItsShareOfTheLargest() {
        val bars = ViewDraw.chart(node("""{"type":"chart","style":"hbar","labels":["A","B"],"unit":"k","series":[{"points":[2,4]}],"source":"s"}""")).bars
        assertEquals(listOf("A", "B"), bars.map { it.label })
        assertEquals(listOf("2 k", "4 k"), bars.map { it.text })
        assertEquals(listOf(0.5, 1.0), bars.map { it.ratio })
    }

    @Test fun aHorizontalBarChartOfSeveralSeriesDrawsThemAllAsTheWebPage() {
        val chart = ViewDraw.chart(node("""{"type":"chart","style":"hbar","labels":["A","B"],"series":[{"label":"EU","points":[2,null]},{"label":"US","points":[-1,4]},{"points":[1]}],"source":"s"}"""))
        val bars = chart.bars
        assertTrue(BoardChart.lines(chart).all { it.label.isEmpty() }, "no legend: the bars have one colour")
        assertEquals(listOf("A (EU)", "A (US)", "B (US)", "A"), bars.map { it.label })
        assertEquals(listOf("2", "-1", "4", "1"), bars.map { it.text })
        assertEquals(listOf(0.5, 0.0, 1.0, 0.25), bars.map { it.ratio }, "each its share of the largest of all; below zero none")
    }

    // #2571: a histogram is the block kit's bar chart on both phones.
    @Test fun aHistogramIsABarChartWithABarPerBin() {
        val b = ViewDraw.chart(node("""{"type":"histogram","title":"Ages","unit":"min","values":[1,2,2,3],"bins":2,"source":"s"}"""))
        assertEquals(listOf("1 to 2 min", "2 to 3 min"), b.labels, "the unit is the values', not the counts'")
        assertEquals(listOf(listOf(1.0, 3.0)), b.series.map { it.points })
        val plot = assertNotNull(BoardChart.plot(b))
        assertTrue(plot.bars)
        assertEquals("Ages" to "3", b.text to plot.axisHi)
        assertEquals("1 to 2 min" to "2 to 3 min", plot.first to plot.last)
    }

    @Test fun aPieSaysEachSlicesShare() {
        val s = ViewDraw.slices(node("""{"type":"pie","unit":"€","slices":[{"label":"A","value":1},{"label":"B","value":3},{"label":"C","value":-2}],"source":"s"}"""))
        assertEquals(listOf(0.25, 0.75, 0.0), s.map { it.share })
        assertEquals(listOf("1 €, 25%", "3 €, 75%", "0 €, 0%"), s.map { it.text })
    }

    @Test fun aGaugeStaysOnItsDial() {
        val g = ViewDraw.gauge(node("""{"type":"gauge","label":"Load","value":150,"min":50,"max":100,"unit":"%","source":"s"}"""))
        assertEquals(1.0, g.share)
        assertEquals("150 %", g.value)
        assertEquals("50" to "100", g.lo to g.hi)
    }

    @Test fun aScatterPlacesItsDotsInItsBox() {
        val s = assertNotNull(ViewDraw.scatter(node("""{"type":"scatter","xLabel":"Age","yLabel":"Pay","series":[{"label":"A","points":[{"x":0,"y":10},{"x":4,"y":30}]}],"source":"s"}""")))
        assertEquals(listOf(0.0 to 0.0, 1.0 to 1.0), s.series[0].dots.map { it.x to it.y })
        assertEquals("Age 0", s.xFrom)
        assertEquals("4", s.xTo)
        assertEquals("Pay: 10 to 30", s.yRange)
    }

    @Test fun columnsFitTheWidth() {
        assertEquals(1, ViewDraw.gridColumns(3, 200.0, 12.0), "a phone's narrow card: one")
        assertEquals(2, ViewDraw.gridColumns(3, 320.0, 12.0))
        assertEquals(3, ViewDraw.gridColumns(2, 600.0, 12.0, wide = 3), "roomy: the wide count")
        assertEquals(2, ViewDraw.statColumns(2, 320.0, 16.0))
        assertEquals(1, ViewDraw.statColumns(3, 320.0, 16.0), "never two and an orphan")
    }

    @Test fun aPictureIsFetchedThroughBotdot() {
        assertEquals("/product-image?url=https%3A%2F%2Fx.test%2Fa.png", ViewDraw.picturePath(ViewMedia("https", "https://x.test/a.png"), null, false))
        assertEquals("/bots/b1/path?path=out%2Fa.png", ViewDraw.picturePath(ViewMedia("file", "out/a.png"), "b1", true))
        assertNull(ViewDraw.picturePath(ViewMedia("file", "out/a.png"), "b1", false), "a reply that opens no paths")
        assertNull(ViewDraw.picturePath(ViewMedia("file", "out/a.png"), null, true), "no bot's folder to open it from")
        assertEquals("shop.test", ViewDraw.host("https://shop.test/item?x=1"))
        assertEquals("b.pdf", ViewDraw.fileTitle(node("""{"type":"file","src":"out/b.pdf"}""")))
    }

    @Test fun aListsItemsAreReadForADrawingThatKnowsNoJson() {
        val c = node("""{"type":"comparison","options":["A","B"],"rows":[{"label":"Price","values":["10",12]}]}""")
        val row = ViewDraw.items(c, "rows").single()
        assertEquals("Price", row.text("label"))
        assertEquals(listOf("10", "12"), row.cells("values"))
        assertEquals(listOf(false, true), ViewDraw.rightColumns(node("""{"type":"table","columns":[{"label":"A"},{"label":"B","align":"right"}],"rows":[["x","1"]],"source":"s"}""")))
    }
}
