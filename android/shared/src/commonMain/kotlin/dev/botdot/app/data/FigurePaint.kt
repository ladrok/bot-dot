package dev.botdot.app.data

/**
 * A bot's mark as a list of things to paint, in the definition's own units, for a phone that paints them as they
 * come (the iOS app's Canvas, ADR 242): what Android's ui/BotFigure.kt drawFigure draws, still or at a time on the
 * clock ([figureAt]). The tile in the bot's muted colour with its icon and the ring or dot of its state; without a tile,
 * the head with its face and hat, each layer in its place. public/figure.js is the reference.
 */
object FigurePaint {
    /**
     * One thing to paint. [color] is 0xRRGGBB and [alpha] its strength (0 to 1); [stroke] null fills it, else it is a
     * line that wide.
     */
    sealed interface Op {
        /** A circle; [cut]: it clears what was painted under it (the gap around a tile's dot), as much as [alpha]. */
        data class Circle(val x: Float, val y: Float, val r: Float, val color: Int, val stroke: Float? = null, val cut: Boolean = false, val alpha: Float = 1f) : Op
        /** A path of [steps] (M, L, Q, C, Z with their points), filled or stroked with round ends; only its first [trim] of the way drawn. */
        class Shape(val steps: List<Step>, val color: Int, val stroke: Float? = null, val alpha: Float = 1f, val trim: Float = 1f) : Op
        class RoundRect(val x: Float, val y: Float, val width: Float, val height: Float, val radius: Float, val color: Int) : Op
        /** An arc of the circle at ([x], [y]) of radius [r], from [start] degrees for [sweep] degrees (0 is right, clockwise). */
        class Arc(val x: Float, val y: Float, val r: Float, val start: Float, val sweep: Float, val color: Int, val width: Float, val alpha: Float = 1f) : Op
        /** What follows until [Pop] is moved: a point (x, y) goes to (a·x + c·y + e, b·x + d·y + f). */
        class Push(val a: Float, val b: Float, val c: Float, val d: Float, val e: Float, val f: Float) : Op
        data object Pop : Op
    }

    /** What to paint: the part [view] (x, y, width, height) of the definition fills the canvas, faded to [opacity]. */
    class Drawing(val view: List<Float>, val opacity: Float, val ops: List<Op>)

    /** A bot's mark in its [state] (null: the default), as on Home, still. [dark]: drawn on a dark background. */
    fun figure(def: FigureDef, color: String?, state: String?, outfit: kotlinx.serialization.json.JsonElement?, dark: Boolean = true): Drawing =
        figureAt(def, color, state, outfit, dark, null, null)

    /**
     * A bot's mark as Android's BotFigure draws it at [seconds] on the clock (null: still, with reduced motion): a head
     * where its state's movement is then (a blink, a working face), a tile's ring turned as far as it has; and a tile
     * part of the way through the move of a change of state ([moment], from [FigureDef.moment]; null: none).
     */
    fun figureAt(def: FigureDef, color: String?, state: String?, outfit: kotlinx.serialization.json.JsonElement?, dark: Boolean, seconds: Double?, moment: Moment?): Drawing {
        val tones = tones(def, color, dark)
        val hat = def.wears(outfit)
        val ops = mutableListOf<Op>()
        val tile = def.tile
        if (tile != null) tile(tile, hat, tones, def.signal(state), def.box, ops, seconds, moment)
        else head(def, def.face(state), def.layers(state, seconds), hat, tones, ops)
        return Drawing(listOf(0f, 0f, def.box.first, def.box.second), moment?.opacity ?: def.opacity(state), ops)
    }

    /**
     * Whether a mark in [state] moves while it stays in it, so it needs a clock: a tile whose state turns a ring, a head
     * whose state has a movement (an idle head between its blinks asks for none: [FigureDef.nextMove]).
     */
    fun moves(def: FigureDef, state: String?): Boolean =
        if (def.tile != null) def.signal(state)?.ring != null else def.nextMove(state, 0.0) != null

    /** How long a tile moves after its bot's state changes, in seconds (0: it doesn't, as a head or a tile without motion). */
    fun changeSeconds(def: FigureDef): Double = def.tile?.motion?.longest ?: 0.0

    /**
     * A bot's picture for where a notification or the home-screen widget shows it: its mark in the default state, framed
     * so that a crop to a circle cuts nothing ([FigureDef.portrait]), as Android's figureBitmap draws it.
     */
    fun portrait(def: FigureDef, color: String?, outfit: kotlinx.serialization.json.JsonElement?, dark: Boolean): Drawing =
        Drawing(def.portrait(def.wears(outfit)).toList(), 1f, figure(def, color, null, outfit, dark).ops)

    /** The small mark beside a name and in Needs you: the head and its hat (or the tile and its icon), no face, no state. */
    fun small(def: FigureDef, color: String?, outfit: kotlinx.serialization.json.JsonElement?, dark: Boolean = true): Drawing {
        val tones = tones(def, color, dark)
        val hat = def.wears(outfit)
        val ops = mutableListOf<Op>()
        val tile = def.tile
        if (tile != null) tile(tile, hat, tones, null, def.box, ops) else head(def, null, null, hat, tones, ops)
        return Drawing(def.small.toList(), 1f, ops)
    }

    /** A colour as the apps take it: "#RRGGBB" (or "#AARRGGBB", its alpha left out) as 0xRRGGBB; null for anything else. */
    fun colorOf(hex: String?): Int? {
        val h = hex?.trim()?.removePrefix("#") ?: return null
        if (h.length != 6 && h.length != 8) return null
        return h.takeLast(6).toIntOrNull(16)
    }

    /** A bot's tones: its colour (grey without one), its deep tone on this background, and the definition's white and ink. */
    private class Tones(val main: Int, val deep: Int, val white: Int, val ink: Int) {
        fun of(t: Tone) = when (t) { Tone.MAIN -> main; Tone.DEEP -> deep; Tone.WHITE -> white; Tone.INK -> ink }
    }

    private fun tones(def: FigureDef, color: String?, dark: Boolean): Tones {
        val main = colorOf(color) ?: FigureDef.GREY
        return Tones(main, FigureDef.deep(main, dark), def.white, def.ink)
    }

    /**
     * The tile, as Android's drawTile: its ring turned as far as [seconds] says (null: still, from the top), and part of
     * the way through [moment] (the old ring or dot going, the new one coming, the pulse, the check of a run that ended well).
     */
    private fun tile(t: FigureTile, icon: List<Mark>, tones: Tones, signal: Signal?, box: Pair<Float, Float>, ops: MutableList<Op>, seconds: Double? = null, moment: Moment? = null) {
        val r = t.rect
        val m = moment ?: Moment()
        val motion = t.motion
        ops += Op.RoundRect(r[0], r[1], r[2], r[3], r[4], t.muted(tones.main))
        if (m.icon > 0f) marks(icon, Tones(t.ink, t.ink, t.ink, t.ink), ops, m.icon)
        if (m.checkAlpha > 0f && motion != null && m.check > 0f) {
            val steps = motion.check.mapIndexed { i, (x, y) -> Step(if (i == 0) 'M' else 'L', floatArrayOf(x, y)) }
            ops += Op.Shape(steps, t.ink, stroke = motion.doneWidth, alpha = m.checkAlpha, trim = m.check)
        }
        val d = t.dot
        // A dot, cut out of what is behind the tile: as large as [grow], or as strong as [grow] when it only fades.
        fun dotAt(color: Int, grow: Float) {
            val k = if (m.dotFades) 1f else grow
            val a = if (m.dotFades) grow else 1f
            if (k <= 0f || a <= 0f) return
            val scaled = k != 1f
            if (scaled) ops += Op.Push(k, 0f, 0f, k, d[0] * (1 - k), d[1] * (1 - k))
            ops += Op.Circle(d[0], d[1], d[2] + d[3], 0, cut = true, alpha = a) // the gap: what is behind shows through
            ops += Op.Circle(d[0], d[1], d[2], color, alpha = a)
            if (scaled) ops += Op.Pop
        }
        val dot = signal?.dot
        if (dot != null) dotAt(dot, m.dot)
        m.dotWasColor?.takeIf { m.dotWas > 0f }?.let { dotAt(it, m.dotWas) }
        val pulse = m.pulse
        if (dot != null && pulse != null && motion != null && pulse > 0f) {
            // One thin circle in the dot's colour, from the dot outwards, fading as it goes.
            ops += Op.Circle(d[0], d[1], d[2] * (1 + (motion.pulseGrow - 1) * pulse), dot, stroke = motion.pulseWidth, alpha = 0.8f * (1 - pulse))
        }
        // Still, the arc starts at the top, as the web page draws it before it turns.
        val turn = if (seconds == null) 0.0 else (seconds % t.ringSeconds) / t.ringSeconds * 360.0
        fun ringOf(color: Int, alpha: Float) {
            if (alpha > 0f) ops += Op.Arc(box.first / 2, box.second / 2, t.ringR, (-90.0 + turn).toFloat(), t.ringArc * 360f, color, t.ringWidth, alpha)
        }
        signal?.ring?.let { ringOf(it, m.ring) }
        m.ringWasColor?.let { ringOf(it, m.ringWas) }
    }

    private fun head(def: FigureDef, face: Face?, layers: Layers?, hat: List<Mark>, tones: Tones, ops: MutableList<Op>) {
        layer(layers?.head, def.pivotHead, ops) {
            marks(listOf(def.head), tones, ops)
            if (face != null) layer(layers?.eyes, def.pivotEyes, ops) {
                marks(face.eyes, tones, ops)
                layer(layers?.pupils, 0.0 to 0.0, ops) { marks(face.pupils, tones, ops) }
            }
            marks(hat, tones, ops) // last: over the head and the face
        }
    }

    private val REST = Place()

    private inline fun layer(place: Place?, pivot: Pair<Double, Double>, ops: MutableList<Op>, draw: () -> Unit) {
        if (place == null || place == REST) return draw()
        val m = place.matrix(pivot.first, pivot.second)
        ops += Op.Push(m[0], m[1], m[2], m[3], m[4], m[5])
        draw()
        ops += Op.Pop
    }

    private fun marks(marks: List<Mark>, tones: Tones, ops: MutableList<Op>, alpha: Float = 1f) {
        for (m in marks) when (m) {
            is Mark.Disc -> {
                m.fill?.let { ops += Op.Circle(m.x, m.y, m.r, tones.of(it), alpha = alpha) }
                m.stroke?.let { ops += Op.Circle(m.x, m.y, m.r, tones.of(it), stroke = m.width, alpha = alpha) }
            }
            is Mark.Outline -> {
                m.fill?.let { ops += Op.Shape(m.steps, tones.of(it), alpha = alpha) }
                m.stroke?.let { ops += Op.Shape(m.steps, tones.of(it), stroke = m.width, alpha = alpha) }
            }
        }
    }
}
