package dev.botdot.app.data

import kotlin.math.floor
import kotlin.math.roundToInt

/*
 * A chart block's plot (line, area, bar or stacked; #2472), worked out once for both phones as the web page's kitChart
 * and wireCharts work it out (public/blocks.js): its series, the scale, the point a tap or a drag picks and what the
 * tooltip says there. The Android app's KitChart and the iPhone's ChartBlock draw it; bars across ("hbar") are drawn
 * from the block's `bars`.
 */

/** One series as drawn: its name in the legend ("" for none) and its [points], null for a gap. Its colour is [BoardChart.colors]'. */
data class ChartLine(val label: String, val points: List<Double?>)

/**
 * One value drawn: of series [line], the [at]th point, in the [run]th unbroken stretch of its line; it reaches from
 * [from] to [to] (a bar from zero; a stacked bar from where the one before it on its side of zero ends; a line's point is at [to]).
 */
data class ChartMark(val line: Int, val run: Int, val at: Int, val from: Double, val to: Double)

/**
 * A chart's plot: its [style] ("line", "area", "bar" or "stacked"), [count] points along it, the scale from [lo] to [hi],
 * each point's name (a label, or a time by the clock; "" for none) and the names at its two ends ([first], [last]: null
 * when the points have none).
 */
data class ChartPlot(
    val style: String,
    val lines: List<ChartLine>,
    val marks: List<ChartMark>,
    val count: Int,
    val lo: Double,
    val hi: Double,
    val names: List<String>,
    val unit: String,
    val first: String?,
    val last: String?,
) {
    /** Bars side by side or stacked, each in its band; else lines from edge to edge. */
    val bars: Boolean get() = style == "bar" || style == "stacked"

    /** The area under the line, faint: an area chart, or a chart of one line. */
    val filled: Boolean get() = !bars && (style == "area" || lines.size == 1)

    /** There are bars on both sides of zero: it has a line of its own, unbroken, across the plot. */
    val zero: Boolean get() = bars && lo < 0 && hi > 0

    /** The points of a line with no other in their stretch: each a dot ([BoardChart.DOT]), since a line of one point has no length. */
    val dots: List<ChartMark> get() = if (bars) emptyList() else marks.groupBy { it.line to it.run }.values.filter { it.size == 1 }.map { it.single() }

    /** The numbers of the axis at the top and at the bottom, with the unit. */
    val axisHi: String get() = BoardKit.num(hi) + suffix
    val axisLo: String get() = BoardKit.num(lo) + suffix

    private val suffix: String get() = if (unit.isEmpty()) "" else " $unit"

    /** The point a tap or a drag at [fraction] of the plot's width picks: the band it is in, or the nearest point. */
    fun index(fraction: Double): Int {
        val f = fraction.coerceIn(0.0, 1.0)
        return if (bars) floor(f * count).toInt().coerceIn(0, count - 1) else (f * (count - 1)).roundToInt().coerceIn(0, count - 1)
    }

    /** Where point [i] stands, as a fraction of the plot's width: its band's middle, or its place on the line. */
    fun at(i: Int): Double = if (bars) (i + 0.5) / count else if (count > 1) i.toDouble() / (count - 1) else 0.0

    /** What the tooltip says at point [i]: every series' value there with its name and the unit, "·" when none has one. */
    fun tip(i: Int): String = lines.mapNotNull { l -> l.points.getOrNull(i)?.let { v -> (if (l.label.isNotEmpty()) "${l.label} " else "") + BoardKit.num(v) + suffix } }
        .joinToString(" · ").ifEmpty { "·" }
}

object BoardChart {
    /** A value alone between two gaps is a round dot this wide (dp, points), three times its line: the web page's KIT_DOT. */
    const val DOT = 6.0

    /** [b]'s series as drawn: from `series`, or (one line, or an older server) from `points`. */
    fun lines(b: Block): List<ChartLine> = if (b.series.isNotEmpty()) b.series.map { ChartLine(it.label.orEmpty(), it.points) } else listOf(ChartLine("", b.points))

    /**
     * The colours the series after the first take in turn when they have none of their own: the mention blue, ok, warn and
     * violet, each with what it looks like (light, dark), to tell when another colour is too close to it.
     */
    private val PALETTE = listOf("#378add" to listOf(0x378add), "ok" to listOf(0x2f9e6e, 0x45c78e), "warn" to listOf(0xc98a1c, 0xe2a846), "#8b7cf6" to listOf(0x8b7cf6))

    /** Two colours no further apart than this (in red, green and blue) are read as one: a bot's green and ok, its amber and warn. */
    private const val SAME = 48

    /** The colour of [PALETTE] that [color] (a theme name or "#rrggbb") looks like, by its name there; null for none. */
    private fun like(color: String): String? {
        PALETTE.firstOrNull { it.first == color.lowercase() }?.let { return it.first }
        val c = color.takeIf { it.startsWith("#") }?.let(FigurePaint::colorOf) ?: return null
        fun near(p: Int) = listOf(16, 8, 0).sumOf { s -> val d = ((c shr s) and 0xff) - ((p shr s) and 0xff); d * d } <= SAME * SAME
        return PALETTE.firstOrNull { it.second.any(::near) }?.first
    }

    /**
     * The colour of each of [b]'s series (#2581), a theme name or "#rrggbb"; null: the chart's own. A series has its own
     * ("bot" is the chart's), the first without one the chart's, and the others the palette's in turn, but for those the
     * chart already shows, so none looks like another. [tile]: the colour of the tile the chart is on, for a block without
     * one; null: the mention blue, as on a page and in an answer. The web page's kitColors says the same
     * (test/fixtures/chart-cases.json, `colors`).
     */
    fun colors(b: Block, tile: String?): List<String?> {
        if (b.series.isEmpty()) return listOf(null) // the block's colour is already the chart's
        fun named(c: String?) = c?.takeIf { it.isNotEmpty() && it != "bot" }
        val chart = named(b.color) ?: tile ?: "#378add"
        // Given a colour, or the chart's own; null: takes one of the palette.
        val given = b.series.mapIndexed { i, s -> named(s.color) ?: chart.takeIf { i == 0 || !s.color.isNullOrEmpty() } }
        val shown = given.mapNotNull { it?.let(::like) }
        // All shown: only with more series than a server sends today.
        val free = PALETTE.map { it.first }.filter { it !in shown }.ifEmpty { PALETTE.map { it.first } }
        var next = 0
        return b.series.mapIndexed { i, s -> named(s.color) ?: if (given[i] != null) null else free[next++ % free.size] }
    }

    /** What stands where [b] has nothing to draw: a sentence when it has no value, a faint dot when it has one that makes no line. */
    fun none(b: Block): String = if (lines(b).any { l -> l.points.any { it != null } }) "·" else tr("Nothing to show")

    /**
     * [b]'s plot; null when there is nothing to draw ([none] says what stands there): bars across, fewer than two points (one bar is drawn), no value.
     * Bars side by side stand on zero; stacked, the values over zero pile up from it and those below zero down from it, so
     * the scale of bars always holds zero. The web page's kitPlot says the same (test/fixtures/chart-cases.json).
     */
    fun plot(b: Block, clock: (Long) -> String = BoardKit::clock): ChartPlot? {
        if (b.style == "hbar") return null
        val style = b.style?.takeIf { it in setOf("area", "bar", "stacked") } ?: "line"
        val bars = style == "bar" || style == "stacked"
        val lines = lines(b)
        val n = lines.maxOf { it.points.size }
        if (n < 2 && !(n == 1 && bars)) return null
        val marks = mutableListOf<ChartMark>()
        if (bars) for (i in 0 until n) {
            var up = 0.0
            var down = 0.0
            lines.forEachIndexed { k, l ->
                val v = l.points.getOrNull(i) ?: return@forEachIndexed
                val from = if (style != "stacked") 0.0 else if (v < 0) down else up
                if (v < 0) down = from + v else up = from + v
                marks += ChartMark(k, 0, i, from, from + v)
            }
        } else lines.forEachIndexed { k, l ->
            var run = 0
            var gap = false
            l.points.forEachIndexed { i, v ->
                if (v == null) { gap = true; return@forEachIndexed }
                if (gap && marks.any { it.line == k }) run++
                gap = false
                marks += ChartMark(k, run, i, v, v)
            }
        }
        if (marks.isEmpty()) return null
        var lo = marks.minOf { it.to }
        var hi = marks.maxOf { it.to }
        if (bars) { lo = minOf(lo, 0.0); hi = maxOf(hi, 0.0) }
        if (hi == lo) { hi += 1; if (!bars) lo -= 1 }
        val names = (0 until n).map { i -> b.labels.getOrNull(i) ?: b.times.getOrNull(i)?.let(clock) ?: "" }
        val ends = when {
            b.labels.isNotEmpty() -> b.labels.first() to b.labels.last()
            b.times.isNotEmpty() -> clock(b.times.first()) to clock(b.times.last())
            else -> null
        }
        return ChartPlot(style, lines, marks, n, lo, hi, names, b.unit.orEmpty(), ends?.first, ends?.second)
    }
}
