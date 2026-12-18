package dev.botdot.app.data

/**
 * The grid of the Board's numbers over the keys (#397, #636, #1505), on Android and on the iPhone: columns of one grid, a value in words two of
 * them wide and a long one the whole row, a note's text the whole row on a phone, as many rows as it takes.
 */
object BoardGrid {
    /** Below this width the Board's numbers stand without their sparklines, three a row. */
    const val PHONE = 480f

    /** From this width a note's text takes two columns, else the whole row, as the web page's (list.js: side 520 px). */
    const val NOTE_WIDE = 520f

    /** How many columns the Board's numbers have in [width] dp (points on the iPhone): three on a phone, else one per 160, two to four. */
    fun columns(width: Float): Int = if (width < PHONE) 3 else (width / 160f).toInt().coerceIn(2, 4)

    /** How many of [cols] columns a number takes: one; a value in words two (three columns or more), and a long one, over 18 characters, the whole row, as the web page's. */
    fun span(text: String?, cols: Int): Int = when {
        !BoardKit.isWords(text) || cols < 3 -> 1
        text.orEmpty().trim().length > 18 -> cols
        else -> 2
    }

    /** How many of [cols] columns a note's text takes in [width]: the whole row on a phone and a narrow keypad, two columns where wide (#1505). */
    fun noteSpan(cols: Int, width: Float): Int = if (width >= NOTE_WIDE) minOf(2, cols) else cols

    /** How many of [cols] columns the tile [t] takes in [width]: a note's text by [noteSpan], else its number by [span]. */
    fun spanOf(t: Tile, cols: Int, width: Float): Int = if (stripNote(t) != null) noteSpan(cols, width) else span(stripKpi(t)?.text, cols)

    /** The rows of a grid of [cols] columns, the tiles in their order taking [spans] columns each: a tile that no longer fits starts the next row. */
    fun rows(spans: List<Int>, cols: Int): List<List<Int>> {
        val rows = mutableListOf<MutableList<Int>>()
        var used = cols
        spans.forEachIndexed { i, span ->
            val s = span.coerceIn(1, cols)
            if (used + s > cols) { rows += mutableListOf<Int>(); used = 0 }
            rows.last() += i
            used += s
        }
        return rows
    }
}

/**
 * The grid of a phone's keys on Home (#498, #636), on Android and on the iPhone: as many keys of [KEY] wide as fit with [GAP] between,
 * never fewer than three columns, every key of every page a column of it, so the keys line up row under row and fill the width.
 */
object KeyGrid {
    /** A phone key's least width, in dp (points on the iPhone). */
    const val KEY = 80f

    /** The gap between a phone's keys, across a row and between the pages side by side in it. */
    const val GAP = 4f

    /** How many keys a row [width] wide holds. */
    fun columns(width: Float): Int = ((width + GAP) / (KEY + GAP)).toInt().coerceAtLeast(3)

    /** How wide each key is in a row [width] wide with [gap] between keys: a column of [columns], whole units, so a full row never wraps. */
    fun keyWidth(width: Float, gap: Float, columns: Int): Float = kotlin.math.floor((width - gap * (columns - 1)) / columns)
}
