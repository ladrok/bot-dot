package dev.botdot.app.data

import dev.botdot.app.answerview.ViewDraw
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.double
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull

/** A chart's scale, stacking and marks (#2572), by the table the web page's kitPlot is checked against (test/chart-plot.test.js). */
class ChartCasesTest {
    @Test fun everyCaseHasTheWebPagesPlot() {
        val table = Json.parseToJsonElement(fixture("chartCases")).jsonObject
        assertEquals(table.getValue("dot").jsonPrimitive.double, BoardChart.DOT)
        val cases = table.getValue("cases").jsonArray.map { it.jsonObject }
        for (c in cases) {
            val name = c.getValue("name").jsonPrimitive.content
            val block = Api.JSON.decodeFromJsonElement(Block.serializer(), c.getValue("block"))
            val plot = BoardChart.plot(block) { "t$it" }
            if (c.getValue("plot") is JsonNull) {
                assertNull(plot, name)
                assertEquals(c.getValue("none").jsonPrimitive.content, BoardChart.none(block), name)
                continue
            }
            val want = c.getValue("plot").jsonObject
            assertNotNull(plot, name)
            assertEquals(listOf(want.getValue("lo").jsonPrimitive.double, want.getValue("hi").jsonPrimitive.double), listOf(plot.lo, plot.hi), "$name: the scale")
            assertEquals(want.getValue("axis").jsonArray.map { it.jsonPrimitive.content }, listOf(plot.axisLo, plot.axisHi), "$name: the axis")
            assertEquals(want.getValue("zero").jsonPrimitive.boolean, plot.zero, "$name: the line at zero")
            assertEquals(numbers(want.getValue("marks").jsonArray), plot.marks.map { listOf(it.line.toDouble(), it.run.toDouble(), it.at.toDouble(), it.from, it.to) }, "$name: the marks")
            assertEquals(numbers(want["dots"]?.jsonArray ?: JsonArray(emptyList())), plot.dots.map { listOf(it.line.toDouble(), it.at.toDouble()) }, "$name: the dots")
        }
    }

    @Test fun everySeriesHasTheWebPagesColour() {
        val table = Json.parseToJsonElement(fixture("chartCases")).jsonObject.getValue("colors").jsonArray.map { it.jsonObject }
        for (c in table) {
            val series = c.getValue("series").jsonArray.map { ChartSeries(listOf(1.0, 2.0), color = it.jsonPrimitive.contentOrNull) }
            val block = Block(type = "chart", points = listOf(1.0, 2.0), color = c["block"]?.jsonPrimitive?.content, series = series)
            assertEquals(c.getValue("colors").jsonArray.map { it.jsonPrimitive.contentOrNull }, BoardChart.colors(block, c["tile"]?.jsonPrimitive?.content), c.getValue("name").jsonPrimitive.content)
        }
    }

    /** #2592: the first is the chart's own, the mention blue on a page and in an answer. */
    @Test fun anAnswersSeriesHaveTheWebPagesColours() {
        val want = Json.parseToJsonElement(fixture("chartCases")).jsonObject.getValue("answerColors").jsonArray.map { it.jsonPrimitive.content }
        assertEquals(want, (0..5).map { ViewDraw.seriesColor(it) ?: "mention" })
        assertEquals(want, (6..11).map { ViewDraw.seriesColor(it) ?: "mention" }, "the same again")
        assertEquals(listOf(5 to false, 6 to true), listOf(5, 6).map { it to ViewDraw.seriesAgain(it) }, "and fainter")
    }

    private fun numbers(rows: JsonArray): List<List<Double>> = rows.map { r -> r.jsonArray.map { it.jsonPrimitive.double } }
}
