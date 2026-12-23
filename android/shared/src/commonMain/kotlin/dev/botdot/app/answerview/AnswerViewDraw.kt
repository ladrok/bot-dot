package dev.botdot.app.answerview

import dev.botdot.app.data.Api
import dev.botdot.app.data.Block
import dev.botdot.app.data.ChartBar
import dev.botdot.app.data.ChartSeries
import dev.botdot.app.data.DocumentView
import dev.botdot.app.data.tr
import dev.botdot.app.data.trn
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlin.math.abs
import kotlin.math.max

// What each phone draws of an answer view (#1626, ADR 264), decided once for both (ADR 242): a KPI's change and the line a
// screen reader says for it, a chart's kind and its numbers, a pie's shares, a gauge's dial, how many columns fit, where a
// picture is fetched from. Android draws these in Compose (AnswerViewUi.kt, AnswerCharts.kt) and the iOS app in SwiftUI
// (AnswerView*.swift); neither works them out itself.

/** A KPI as it is drawn: its words, its recent [points], the arrow of its change ([good]: whether the change is good, null when the bot didn't say). */
class ViewKpi(
    val label: String, val value: String, val unit: String?, val of: String?, val points: List<Double>,
    val arrow: String?, val good: Boolean?, val sub: String?, val spoken: String,
) {
    /** "of N", as it follows the value. */
    val ofTotal: String? get() = of?.let { tr("of {total}", "total" to it) }
}

/** A progress bar: how full it is (0 to 1), its label, the words at its end and what a screen reader says. */
class ViewProgress(val share: Double, val label: String, val shown: String, val spoken: String)

/** A gauge: its value on a dial from [lo] to [hi], how far round it is (0 to 1), and the words drawn. */
class ViewGauge(val share: Double, val label: String, val value: String, val lo: String, val hi: String)

/** A slice of a pie: its words, its value, its share of the whole (0 to 1) and the line under the pie that says both. */
class ViewSlice(val label: String, val value: Double, val share: Double, val text: String)

/** An item of a list of a component (a step, a key and value, an event, a row of a comparison, a picture of a gallery): its props read as the node's are. */
class ViewItem(val props: JsonObject) {
    fun text(name: String): String? = props.text(name)
    fun number(name: String): Double? = props.number(name)
    fun flag(name: String): Boolean = props.flag(name) == true
    fun media(name: String): ViewMedia? = props.media(name)
    /** A list in it as the words each holds (a number as its digits, anything else as nothing). */
    fun cells(name: String): List<String> = (props[name] as? JsonArray).orEmpty().map { (it as? JsonPrimitive)?.takeIf { p -> p !is JsonNull }?.content.orEmpty() }
}

private fun JsonArray?.orEmpty(): List<kotlinx.serialization.json.JsonElement> = this ?: emptyList()

/** A series of a scatter: its name (empty: none in the legend) and its dots. */
class ViewScatterSeries(val label: String, val dots: List<ViewDot>)

/** A point of a scatter, placed in its box: [x] from the left and [y] from the bottom, each 0 to 1. */
class ViewDot(val x: Double, val y: Double)

/** A scatter: each series' dots, and the words at the ends of its axes. */
class ViewScatter(val series: List<ViewScatterSeries>, val xFrom: String, val xTo: String, val yRange: String)

object ViewDraw {
    /** The items of a component's list [name] (`items`, `rows`, `slices`), each read as [ViewItem]. */
    fun items(n: ViewNode, name: String): List<ViewItem> = n.objects(name).map { ViewItem(it) }

    /** The numbers of a sparkline or a KPI, without the ones that can't be read. */
    fun points(n: ViewNode): List<Double> = n.numbers("points").filterNotNull()

    /** Which columns of a table are set to the right. */
    fun rightColumns(n: ViewNode): List<Boolean> = n.objects("columns").map { it.text("align") == "right" }

    /** The space a layout's `gap` names, in points (dp on Android). */
    fun gap(name: String?): Int = when (name) { "s" -> 8; "l" -> 24; else -> 12 }

    /** A spacer's height, in points. */
    fun spacer(size: String?): Int = when (size) { "s" -> 8; "l" -> 32; else -> 16 }

    /** The narrowest a column of a grid or a KPI of a stat row is drawn, in points. */
    const val COLUMN = 140

    /** Below this width a row's children go one under the other, and a gallery has two columns, not three. */
    const val WIDE = 480

    /** A grid's columns on [width] points: [columns], or [wide] on a roomy screen, but never one under [COLUMN] points wide. */
    fun gridColumns(columns: Int, width: Double, space: Double, wide: Int = columns): Int {
        val fit = ((width + space) / (COLUMN + space)).toInt().coerceAtLeast(1)
        return minOf(maxOf(columns, if (width >= WIDE) wide else 1), fit).coerceAtLeast(1)
    }

    /** A stat row's columns: all its [count] KPIs in one row when each has [COLUMN] points, else one to a line, never two and an orphan. */
    fun statColumns(count: Int, width: Double, space: Double): Int {
        val fit = ((width + space) / (COLUMN + space)).toInt()
        return if (count <= fit) count.coerceAtLeast(1) else 1
    }

    /** Whether a row's children are only badges and statuses, which wrap as pills. */
    fun pills(n: ViewNode): Boolean = n.children.orEmpty().let { kids -> kids.isNotEmpty() && kids.all { it.type == "badge" || it.type == "status" } }

    /** Where a chart's, a table's or a KPI's numbers came from; "No source" where the bot gave none; null for a component that has no source. */
    fun source(n: ViewNode): String? = n.text("source")?.let { tr("Source: {source}", "source" to it) } ?: if (n.noSource) tr("No source") else null

    /** What a step's state is called. */
    fun stepState(state: String?): String = when (state) { "done" -> tr("Done"); "current" -> tr("Now"); else -> tr("To do") }

    fun kpi(n: ViewNode): ViewKpi {
        val points = n.numbers("points").filterNotNull()
        val label = n.text("label").orEmpty()
        val value = n.text("value").orEmpty()
        val unit = n.text("unit")
        val of = n.text("of")
        val change = if (points.size >= 2) points.last() - points.first() else null
        val dir = change?.let { if (it > 0) "up" else if (it < 0) "down" else "flat" }
        val moved = change?.takeIf { it != 0.0 }?.let { if (it > 0) tr("Up {amount}", "amount" to viewNumber(it)) else tr("Down {amount}", "amount" to viewNumber(abs(it))) }
        val source = source(n)
        val spoken = listOfNotNull(label, value + (unit?.let { " $it" } ?: ""), moved, of?.let { tr("of {total}", "total" to it) }, n.text("sub"), source).joinToString(", ")
        val arrow = if (change != null && dir != "flat") (if (dir == "up") "▲ " else "▼ ") + viewNumber(abs(change)) else null
        val good = n.text("good")?.let { it == dir }
        return ViewKpi(label, value, unit, of, points, arrow, if (arrow == null) null else good, n.text("sub"), spoken)
    }

    fun progress(n: ViewNode): ViewProgress {
        val value = (n.number("value") ?: 0.0).coerceIn(0.0, 100.0)
        val label = n.text("label").orEmpty()
        val shown = n.text("text") ?: "${viewNumber(value)}%"
        return ViewProgress(value / 100.0, label, shown, "$label, $shown")
    }

    /** What kind of chart a chart-like component is, in words. */
    fun chartKind(n: ViewNode): String = when (n.type) {
        "chart" -> when (n.text("style")) { "area" -> tr("Area chart"); "bar" -> tr("Bar chart"); "stacked" -> tr("Stacked bar chart"); "hbar" -> tr("Horizontal bar chart"); else -> tr("Line chart") }
        "pie" -> if (n.flag("donut") == true) tr("Donut chart") else tr("Pie chart")
        "scatter" -> tr("Scatter chart")
        "histogram" -> tr("Histogram")
        "heatmap" -> tr("Heatmap")
        "sparkline" -> tr("Sparkline")
        else -> tr("Gauge")
    }

    /** A chart as a screen reader says it: its kind, its title and how many points, and where the numbers are. */
    fun chartSpoken(n: ViewNode): String {
        val table = n.dataTable()
        // A heatmap's points are its cells that hold a number (the catalog's counts: "points"), not its rows.
        val points = if (n.type == "heatmap") table?.rows?.sumOf { r -> r.drop(1).count { it.isNotEmpty() } } else table?.rows?.size
        return listOfNotNull(chartKind(n), n.text("title") ?: n.text("label"), points?.let { trn(it, "{n} point", "{n} points") }).joinToString(", ") + ". " + tr("Data shows the numbers as a table.")
    }

    /** A row of a table as a screen reader says it: each cell after its column's heading. */
    fun rowSpoken(head: List<String>, row: List<String>): String =
        row.mapIndexed { i, c -> (head.getOrNull(i)?.takeIf { it.isNotEmpty() }?.let { "$it: " }.orEmpty()) + c }.joinToString(", ")

    /** A row of a comparison as a screen reader says it: its label, then each option's value. */
    fun comparisonSpoken(options: List<String>, row: ViewItem): String {
        val values = row.cells("values")
        return row.text("label").orEmpty() + ": " + options.mapIndexed { i, o -> "$o ${values.getOrNull(i).orEmpty()}" }.joinToString(", ")
    }

    /** What a checklist's item is: done or to do. */
    fun doneState(done: Boolean): String = if (done) tr("Done") else tr("To do")

    /** A product's line under its name: its price and its store. */
    fun productLine(o: ViewItem): String = listOfNotNull(o.text("price"), o.text("store")).filter { it.isNotEmpty() }.joinToString(" · ")

    /**
     * The colour names the series of a chart and the slices of a pie take in turn (#2592), the web page's --av-s0 to
     * --av-s5 (test/fixtures/chart-cases.json, `answerColors`); null: the chart's own, the mention blue. No red: it would say
     * that a series is an error.
     */
    private val SERIES_COLORS = listOf(null, "ok", "warn", "mention-text", "muted", "text")

    /** The colour name of series or slice [i]; from the seventh ([seriesAgain]) they come again, fainter. */
    fun seriesColor(i: Int): String? = SERIES_COLORS[i % SERIES_COLORS.size]

    /** Whether [i] is past the six colours. */
    fun seriesAgain(i: Int): Boolean = i >= SERIES_COLORS.size

    /** A chart's series, in order: named in the legend when the bot named them, a gap as null. */
    private fun series(n: ViewNode): List<ChartSeries> = n.objects("series").mapIndexed { i, s ->
        ChartSeries((s["points"] as? JsonArray).orEmpty().map { it.asNumber() }, s.text("label")?.takeIf { it.isNotEmpty() }, seriesColor(i))
    }

    /** A chart or a histogram as the block kit's chart block, drawn as the Board's (BoardChart, #2560, #2571). */
    fun chart(n: ViewNode): Block {
        if (n.type == "histogram") return histogram(n)
        val style = n.text("style")
        val across = style == "hbar" // drawn from its bars alone, all in one colour: series would add a legend of colours it has not
        return Block(
            type = "chart", text = n.text("title"), unit = n.text("unit"), style = style?.takeIf { it != "line" },
            series = if (across) emptyList() else series(n), labels = n.strings("labels"), bars = if (across) bars(n) else emptyList(),
        )
    }

    /** A horizontal bar chart's bars, series after series, each as long as its share of the largest; a missing value has none. */
    private fun bars(n: ViewNode): List<ChartBar> {
        val all = series(n)
        val labels = n.strings("labels")
        val unit = n.text("unit")
        val top = all.flatMap { it.points }.filterNotNull().maxOrNull()?.takeIf { it > 0 } ?: 1.0
        return all.flatMap { s ->
            val of = s.label?.takeIf { all.size > 1 }?.let { " ($it)" }.orEmpty()
            s.points.mapIndexedNotNull { i, v -> v?.let { ChartBar((labels.getOrNull(i) ?: "${i + 1}") + of, viewNumber(it) + (unit?.let { u -> " $u" } ?: ""), (it / top).coerceAtLeast(0.0)) } }
        }
    }

    /** A histogram as a bar chart: a bar for each bin, named by its range in words, as high as how many values fall in it. The unit is the values', so it stands with the ranges. */
    private fun histogram(n: ViewNode): Block {
        val bins = n.histogramBins()
        val unit = n.text("unit")?.let { " $it" }.orEmpty()
        return Block(
            type = "chart", text = n.text("title"), style = "bar", series = listOf(ChartSeries(bins.map { it.third.toDouble() })),
            labels = bins.map { tr("{lo} to {hi}", "lo" to viewNumber(it.first), "hi" to viewNumber(it.second)) + unit },
        )
    }

    fun gauge(n: ViewNode): ViewGauge {
        val lo = n.number("min") ?: 0.0
        val hi = (n.number("max") ?: 100.0).let { if (it > lo) it else lo + 1 }
        val value = n.number("value") ?: lo
        return ViewGauge(((value - lo) / (hi - lo)).coerceIn(0.0, 1.0), n.text("label").orEmpty(), viewNumber(value) + (n.text("unit")?.let { " $it" } ?: ""), viewNumber(lo), viewNumber(hi))
    }

    /** A pie's slices, none below nothing; with no whole to share, each a share of nothing. */
    fun slices(n: ViewNode): List<ViewSlice> {
        val raw = n.objects("slices").map { it.text("label").orEmpty() to max(0.0, it.number("value") ?: 0.0) }
        val total = raw.sumOf { it.second }
        val unit = n.text("unit")?.let { " $it" }.orEmpty()
        return raw.map { (label, v) -> ViewSlice(label, v, if (total > 0) v / total else 0.0, viewNumber(v) + unit + if (total > 0) ", ${viewNumber(v / total * 100)}%" else "") }
    }

    /** A scatter's dots in their box, or null when it has none to place. */
    fun scatter(n: ViewNode): ViewScatter? {
        val series = n.objects("series").map { s ->
            s.text("label").orEmpty() to (s["points"] as? JsonArray).orEmpty().mapNotNull { e ->
                val o = e as? JsonObject ?: return@mapNotNull null
                val x = o.number("x") ?: return@mapNotNull null
                val y = o.number("y") ?: return@mapNotNull null
                x to y
            }
        }
        val all = series.flatMap { it.second }
        if (all.isEmpty()) return null
        val x0 = all.minOf { it.first }; val x1 = all.maxOf { it.first }.let { if (it > x0) it else x0 + 1 }
        val y0 = all.minOf { it.second }; val y1 = all.maxOf { it.second }.let { if (it > y0) it else y0 + 1 }
        return ViewScatter(
            series.map { (label, pts) -> ViewScatterSeries(label, pts.map { (x, y) -> ViewDot((x - x0) / (x1 - x0), (y - y0) / (y1 - y0)) }) },
            listOfNotNull(n.text("xLabel"), viewNumber(x0)).joinToString(" "), viewNumber(x1),
            listOfNotNull(n.text("yLabel"), tr("{lo} to {hi}", "lo" to viewNumber(y0), "hi" to viewNumber(y1))).joinToString(": "),
        )
    }

    /** The API path a picture is fetched from: an https one through botdot ("/product-image"), a bot's file only where the reply opens its paths and has a bot. */
    fun picturePath(media: ViewMedia, botId: String?, linkFilePaths: Boolean): String? = when {
        !media.isFile -> "/product-image?url=" + Api.enc(media.value)
        linkFilePaths && botId != null -> DocumentView.pathFile(botId, media.value)
        else -> null
    }

    /** A file's title: the bot's, else its name. */
    fun fileTitle(n: ViewNode): String = n.text("title") ?: n.media("src")?.value?.substringAfterLast('/').orEmpty()

    /** The site of an https address, as a link card shows it. */
    fun host(url: String): String = url.removePrefix("https://").substringBefore('/').substringBefore('?')
}
