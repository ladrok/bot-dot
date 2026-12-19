package dev.botdot.app.data

import kotlin.math.floor
import kotlin.math.roundToInt

/*
 * A chart block's plot (line, area, bar or stacked; #2472), worked out once for both phones as the web page's kitChart
 * and wireCharts work it out (public/blocks.js): its series, the scale, the point a tap or a drag picks and what the
 * tooltip says there. The Android app's KitChart and the iPhone's ChartBlock draw it; bars across ("hbar") are drawn
 * from the block's `bars`.
 */

/**
 * One series as drawn: its name in the legend ("" for none), its own colour name (null: by its place), [slot]: -1 for
 * the chart's own colour (the first series), else its place in the phone's palette of four. [points]: null is a gap.
 */
data class ChartLine(val label: String, val color: String?, val slot: Int, val points: List<Double?>)

/**
 * One value drawn: of series [line], the [at]th point, in the [run]th unbroken stretch of its line; it reaches from
 * [from] to [to] (a bar from zero, a stacked bar from the top of the one under it; a line's point is at [to]).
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
    /**
     * [b]'s series as drawn: from `series`, or (one line, or an older server) from `points`, in the chart's own colour
     * (the block's `color` is already the chart's, so the line has none of its own).
     */
    fun lines(b: Block): List<ChartLine> = if (b.series.isNotEmpty()) b.series.mapIndexed { i, s -> ChartLine(s.label.orEmpty(), s.color, if (i == 0) -1 else (i - 1) % 4, s.points) }
        else listOf(ChartLine("", null, -1, b.points))

    /** [b]'s plot; null when there is nothing to draw ("·"): bars across, fewer than two points (one bar is drawn), no value. */
    fun plot(b: Block, clock: (Long) -> String = BoardKit::clock): ChartPlot? {
        if (b.style == "hbar") return null
        val style = b.style?.takeIf { it in setOf("area", "bar", "stacked") } ?: "line"
        val bars = style == "bar" || style == "stacked"
        val lines = lines(b)
        val n = lines.maxOf { it.points.size }
        if (n < 2 && !(n == 1 && bars)) return null
        val vals = lines.flatMap { it.points }.filterNotNull()
        if (vals.isEmpty()) return null
        var lo = vals.min()
        var hi = vals.max()
        if (style == "stacked") { lo = 0.0; hi = (0 until n).maxOf { i -> lines.sumOf { it.points.getOrNull(i) ?: 0.0 } } }
        if (bars) lo = minOf(lo, 0.0)
        if (hi == lo) { hi += 1; if (!bars) lo -= 1 }
        val marks = mutableListOf<ChartMark>()
        if (bars) for (i in 0 until n) {
            var base = 0.0
            lines.forEachIndexed { k, l ->
                val v = l.points.getOrNull(i) ?: return@forEachIndexed
                if (style == "stacked") { marks += ChartMark(k, 0, i, base, base + v); base += v } else marks += ChartMark(k, 0, i, 0.0, v)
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
        val names = (0 until n).map { i -> b.labels.getOrNull(i) ?: b.times.getOrNull(i)?.let(clock) ?: "" }
        val ends = when {
            b.labels.isNotEmpty() -> b.labels.first() to b.labels.last()
            b.times.isNotEmpty() -> clock(b.times.first()) to clock(b.times.last())
            else -> null
        }
        return ChartPlot(style, lines, marks, n, lo, hi, names, b.unit.orEmpty(), ends?.first, ends?.second)
    }
}
