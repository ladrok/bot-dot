package dev.botdot.app.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import dev.botdot.app.data.Block
import dev.botdot.app.data.BoardChart
import dev.botdot.app.data.BoardKit
import dev.botdot.app.data.Bot
import dev.botdot.app.data.Tile
import dev.botdot.app.data.tr
import kotlin.math.abs

/*
 * The block kit (like the web page's public/blocks.js), drawn: a kpi (a number with its change, a sparkline and a bar), a
 * chart (line, area, bar, stacked, horizontal bars, with gridlines, a legend and a tooltip on tap), status pills and a
 * callout. lib/tile-blocks.js fills them in, and the rules are the shared layer's BoardKit.
 */

private val VIOLET = Color(0xFF8B7CF6)

/** How strong the area under a line is, as on the web page (style.css) and the iPhone (ChartBlock). */
private const val AREA_ALPHA = 0.14f

/** A level's colours: its words and its soft background. */
@Composable
internal fun levelColors(level: String?): Pair<Color, Color> {
    val p = LocalPaper.current
    return when (BoardKit.level(level)) {
        "ok" -> p.okText to p.okSoft
        "warn" -> p.warnText to p.warnSoft
        "err" -> p.err to p.errSoft
        "plan" -> p.muted to p.sunk
        else -> p.mention to p.mention.copy(alpha = 0.14f)
    }
}

@Composable
fun KitStatus(b: Block) {
    val (fg, bg) = levelColors(b.level)
    Row(Modifier.clip(Radius.pill).background(bg).padding(horizontal = Space.s12, vertical = Space.s4), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(6.dp).clip(CircleShape).background(fg))
        Spacer(Modifier.size(6.dp))
        Text(b.text.orEmpty(), color = fg, fontSize = Type.s12, maxLines = 1)
    }
}

@Composable
fun KitCallout(b: Block) {
    val p = LocalPaper.current
    val lv = BoardKit.level(b.level)
    val (fg, bg) = if (lv == "info" || lv == "plan") p.text to p.sunk else levelColors(lv)
    val shape = Radius.card
    Column(Modifier.fillMaxWidth().clip(shape).background(bg).padding(horizontal = Space.s16, vertical = Space.s12)) {
        b.title?.let { Text(it, color = fg, fontSize = Type.s14, fontWeight = FontWeight.SemiBold) }
        MarkdownText(b.text.orEmpty(), color = p.text, copy = false)
    }
}

/** A sparkline: the line, and the area under it, faint. */
@Composable
fun KitSpark(points: List<Double>, color: Color, modifier: Modifier) {
    if (points.size < 2) return
    Canvas(modifier) {
        val lo = points.min(); val span = (points.max() - lo).takeIf { it > 0 } ?: 1.0
        val line = Path()
        val area = Path()
        points.forEachIndexed { i, v ->
            val x = size.width * i / (points.size - 1)
            val y = size.height - 2.dp.toPx() - ((v - lo) / span).toFloat() * (size.height - 4.dp.toPx())
            if (i == 0) { line.moveTo(x, y); area.moveTo(x, size.height); area.lineTo(x, y) } else { line.lineTo(x, y); area.lineTo(x, y) }
        }
        area.lineTo(size.width, size.height); area.close()
        drawPath(area, color.copy(alpha = AREA_ALPHA))
        drawPath(line, color, style = Stroke(2.dp.toPx(), cap = StrokeCap.Round, join = StrokeJoin.Round))
    }
}

/**
 * A kpi: the number big with its unit and "of N", the line under it (its change, or what `sub` says), a sparkline
 * beside it (not when [compact]: half a phone's width) and a bar under it. A value with its recent values is drawn the same.
 * [small]: a card of the strip over the keys (#397): a smaller number, its sparkline under it.
 * [stacked]: a cell of a row's grid: its sparkline under it at the cell's width, the number (not words) and its change each on one line.
 */
@Composable
fun KitKpi(b: Block, color: Color, compact: Boolean, small: Boolean = false, stacked: Boolean = false) {
    val p = LocalPaper.current
    // A number stays on one line in a row's cell; a value in words keeps its two.
    val oneLine = stacked && !BoardKit.isWords(b.text)
    Column(verticalArrangement = Arrangement.spacedBy(Space.s8)) {
        Row(verticalAlignment = Alignment.Bottom) {
            Column(Modifier.weight(1f, fill = false), verticalArrangement = Arrangement.spacedBy(Space.s4)) {
                b.label?.let { Text(it, color = p.muted, fontSize = Type.s12, maxLines = if (stacked) 2 else Int.MAX_VALUE, overflow = TextOverflow.Ellipsis) }
                Text(buildAnnotatedString {
                    append(b.text?.ifEmpty { "·" } ?: "·")
                    b.unit?.let { withStyle(SpanStyle(fontSize = Type.s16, fontWeight = FontWeight.Normal, color = p.faint)) { append(" $it") } }
                    b.of?.let { withStyle(SpanStyle(fontSize = Type.s16, fontWeight = FontWeight.Normal, color = p.faint)) { append("  " + tr("of {total}", "total" to it)) } }
                }, color = if (b.type == "value" && b.color != null) tint(b.color, p.text, words = true) else p.text, fontSize = if (small || BoardKit.isWords(b.text)) Type.s20 else Type.s32, fontWeight = FontWeight.SemiBold, lineHeight = if (small || BoardKit.isWords(b.text)) Type.s24 else Type.s32, maxLines = if (small || oneLine) 1 else 2, softWrap = !(small || oneLine), overflow = TextOverflow.Ellipsis)
                b.delta?.let { d ->
                    Text(BoardKit.deltaLine(b), fontSize = Type.s12, color = when (d.good) { true -> p.okText; false -> p.err; null -> p.faint },
                        maxLines = if (stacked) 1 else Int.MAX_VALUE, overflow = TextOverflow.Ellipsis)
                }
                b.sub?.let { Text(it, fontSize = Type.s12, color = tint(b.subColor, p.muted, words = true)) }
            }
            if (b.points.size >= 2 && !compact && !stacked) {
                Spacer(Modifier.size(12.dp))
                KitSpark(b.points, color, Modifier.weight(1f).height(44.dp))
            }
        }
        if (small && b.points.size >= 2) KitSpark(b.points, color, Modifier.fillMaxWidth().height(22.dp))
        else if (stacked && b.points.size >= 2) KitSpark(b.points, color, Modifier.fillMaxWidth().height(36.dp))
        b.ratio?.let { r ->
            Box(Modifier.fillMaxWidth().height(6.dp).clip(Radius.pill).background(p.sunk)) {
                Box(Modifier.fillMaxWidth(r.toFloat().coerceIn(0f, 1f)).height(6.dp).clip(Radius.pill).background(color))
            }
        }
    }
}

/** A chart. [axes]: the numbers of its axes (not on a small tile's face; the tooltip says them). A tap or a drag shows the tooltip. */
@Composable
fun KitChart(b: Block, color: Color, axes: Boolean) {
    val p = LocalPaper.current
    val palette = listOf(p.mention, p.ok, p.warn, VIOLET)
    // The plot, worked out in the shared layer as for the iPhone (BoardChart); null: nothing to draw.
    val plot = BoardChart.plot(b)
    val all = BoardChart.lines(b)
    // A series' own colour, else the chart's (the first) or the palette's in turn.
    val colors = all.map { l -> l.color?.let { tint(it, color) } ?: if (l.slot < 0) color else palette[l.slot % palette.size] }
    val legend = all.indices.filter { all[it].label.isNotEmpty() }
    Column(verticalArrangement = Arrangement.spacedBy(Space.s8)) {
        if (b.text != null || legend.isNotEmpty()) Row(verticalAlignment = Alignment.CenterVertically) {
            Text(b.text.orEmpty(), color = p.muted, fontSize = Type.s12, modifier = Modifier.weight(1f))
            legend.forEach { k ->
                Box(Modifier.size(8.dp).clip(RoundedCornerShape(2.dp)).background(colors[k]))
                Text(" ${all[k].label}", color = p.muted, fontSize = Type.s12, modifier = Modifier.padding(end = Space.s12))
            }
        }
        if (b.style == "hbar") {
            if (b.bars.isEmpty()) Text("·", color = p.faint)
            b.bars.forEach { bar ->
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(bar.label, color = p.text, fontSize = Type.s14, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(0.35f))
                    Box(Modifier.weight(0.5f).height(8.dp).clip(Radius.pill).background(p.sunk)) {
                        Box(Modifier.fillMaxWidth(bar.ratio.toFloat().coerceIn(0f, 1f)).height(8.dp).clip(Radius.pill).background(color))
                    }
                    Text(bar.text, color = p.muted, fontSize = Type.s12, fontFamily = GeistMono, modifier = Modifier.padding(start = Space.s12))
                }
            }
            return@Column
        }
        if (plot == null) { Text("·", color = p.faint); return@Column }
        val lines = plot.lines.mapIndexed { k, l -> l to colors[k] }
        val n = plot.count
        val bars = plot.bars
        val lo = plot.lo
        val hi = plot.hi
        var picked by remember(b) { mutableStateOf<Int?>(null) }
        val grid = p.line2
        val cursor = p.line2
        val pad = if (axes) 34.dp else 0.dp
        BoxWithConstraints(Modifier.fillMaxWidth().height(if (axes) 120.dp else 72.dp)) {
            val plotWidth = maxWidth - pad
            fun index(x: Float, w: Float): Int = plot.index((x / w).toDouble())
            Canvas(
                Modifier.padding(start = pad).fillMaxSize()
                    .pointerInput(n, bars) { detectTapGestures { o -> picked = index(o.x, size.width.toFloat()) } }
                    .pointerInput(n, bars) { detectHorizontalDragGestures { change, _ -> change.consume(); picked = index(change.position.x, size.width.toFloat()) } },
            ) {
                val h = size.height
                fun y(v: Double) = (h - (v - lo) / (hi - lo) * h).toFloat()
                val dash = PathEffect.dashPathEffect(floatArrayOf(3.dp.toPx(), 4.dp.toPx()))
                listOf(0f, 0.5f, 1f).forEach { f -> drawLine(grid, Offset(0f, f * h), Offset(size.width, f * h), 1f, pathEffect = dash) }
                if (bars) {
                    val w = size.width / n
                    val gap = minOf(w * 0.25f, 4.dp.toPx())
                    for (i in 0 until n) {
                        var base = 0.0
                        lines.forEachIndexed { k, (l, c) ->
                            val v = l.points.getOrNull(i) ?: return@forEachIndexed
                            if (plot.style == "stacked") {
                                drawRect(c, Offset(i * w + gap / 2, y(base + v)), Size(w - gap, y(base) - y(base + v))); base += v
                            } else {
                                val bw = (w - gap) / lines.size
                                drawRect(c, Offset(i * w + gap / 2 + k * bw, y(maxOf(v, 0.0))), Size(bw, abs(y(v) - y(0.0))))
                            }
                        }
                    }
                } else plot.marks.groupBy { it.line to it.run }.forEach { (stretch, marks) ->
                    // Each unbroken stretch by itself: a gap ends the line and the area under it.
                    val c = colors[stretch.first]
                    val points = marks.map { Offset(plot.at(it.at).toFloat() * size.width, y(it.to)) }
                    if (plot.filled) {
                        val area = Path()
                        area.moveTo(points.first().x, h)
                        points.forEach { area.lineTo(it.x, it.y) }
                        area.lineTo(points.last().x, h)
                        area.close()
                        drawPath(area, c.copy(alpha = AREA_ALPHA))
                    }
                    val line = Path()
                    line.moveTo(points.first().x, points.first().y)
                    points.forEach { line.lineTo(it.x, it.y) } // the first point too: a stretch of one is a round dot
                    drawPath(line, c, style = Stroke(2.dp.toPx(), cap = StrokeCap.Round, join = StrokeJoin.Round))
                }
                picked?.let { i ->
                    val x = plot.at(i).toFloat() * size.width
                    drawLine(cursor, Offset(x, 0f), Offset(x, h), 1.dp.toPx())
                }
            }
            if (axes) {
                Text(plot.axisHi, color = p.faint, fontSize = Type.s12, fontFamily = GeistMono, modifier = Modifier.align(Alignment.TopStart).width(30.dp))
                Text(plot.axisLo, color = p.faint, fontSize = Type.s12, fontFamily = GeistMono, modifier = Modifier.align(Alignment.BottomStart).width(30.dp))
            }
            picked?.let { i ->
                val density = LocalDensity.current
                val frac = plot.at(i).toFloat()
                val words = plot.tip(i)
                val tipWidth = 150.dp
                val x = (pad + plotWidth * frac - tipWidth / 2).coerceIn(0.dp, maxOf(0.dp, maxWidth - tipWidth))
                Column(
                    Modifier.offset { IntOffset(with(density) { x.roundToPx() }, 0) }.width(tipWidth).raised(Radius.small, p.fill).padding(horizontal = Space.s12, vertical = Space.s8),
                ) {
                    plot.names.getOrNull(i)?.takeIf { it.isNotEmpty() }?.let { Text(it, color = p.text, fontSize = Type.s12, fontWeight = FontWeight.SemiBold) }
                    Text(words, color = p.text, fontSize = Type.s12)
                }
            }
        }
        val first = plot.first
        val last = plot.last
        if (axes && first != null && last != null) Row(Modifier.fillMaxWidth().padding(start = pad)) {
            Text(first, color = p.faint, fontSize = Type.s12, fontFamily = GeistMono, modifier = Modifier.weight(1f))
            Text(last, color = p.faint, fontSize = Type.s12, fontFamily = GeistMono)
        }
    }
}
