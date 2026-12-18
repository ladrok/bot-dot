package dev.botdot.app.answerview

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonPrimitive
import kotlin.math.roundToInt

/**
 * What the inputs of an answer view do with a tap or a drag (#1628, ADR 265), for both phones: the value an input keeps
 * ([ViewForm.start]'s raw, as the web page's input holds it), made from what the screen's control gives, and where a slider
 * stops. The screens only draw; Swift has no JSON of kotlinx's own, so it makes each raw value here.
 */
object ViewInputs {
    /** A text box, a choice, a date ("YYYY-MM-DD") or a time ("HH:MM"): [maxLength] characters at most (0: as it is). */
    fun text(v: String, maxLength: Int = 0): JsonElement = JsonPrimitive(if (maxLength > 0) v.take(maxLength) else v)

    /** What a text box or a textarea keeps: 200 characters in a box, 2000 in a textarea. */
    fun typed(n: ViewNode, v: String): JsonElement = text(v, if (n.type == "textarea") 2000 else 200)

    /** A number box keeps what is typed as typed ("1." on the way to "1.5"), 24 characters at most; the form reads it as a number. */
    fun numberTyped(v: String): JsonElement = text(v, 24)

    /** What a number box shows: what was typed, else the number it holds, else nothing. */
    fun numberBox(n: ViewNode, raw: JsonElement?): String =
        (raw as? JsonPrimitive)?.content ?: (ViewForm.start(n, raw) as? Held.Num)?.v?.let { viewNumber(it) }.orEmpty()

    fun number(v: Double): JsonElement = JsonPrimitive(v)
    fun flag(v: Boolean): JsonElement = JsonPrimitive(v)
    fun grade(v: Int): JsonElement = JsonPrimitive(v)

    /** A multi-select with [option] ticked ([on]) or not: the picks in the options' order. */
    fun toggled(n: ViewNode, picked: List<String>, option: String, on: Boolean): JsonElement =
        JsonArray(n.strings("options").filter { x -> if (x == option) on else x in picked }.map { JsonPrimitive(it) })

    /** A range whose low end moved to [low]: the high end is pushed up with it. */
    fun spanFrom(span: Held.Span, low: Double): JsonElement = pair(low, maxOf(low, span.high))

    /** A range whose high end moved to [high]: the low end is pushed down with it. */
    fun spanTo(span: Held.Span, high: Double): JsonElement = pair(minOf(span.low, high), high)

    private fun pair(a: Double, b: Double) = JsonArray(listOf(JsonPrimitive(a), JsonPrimitive(b)))

    /** [v] moved to the nearest [step] from [lo] (none: as it is) and kept between the ends. */
    fun snap(v: Double, lo: Double, hi: Double, step: Double?): Double {
        val x = if (step != null && step > 0) lo + ((v - lo) / step).roundToInt() * step else v
        return minOf(maxOf(x, lo), hi)
    }

    /** The stops a slider has between its ends for [step]: none for a smooth one, and none when they would be too many to tell apart. */
    fun stops(lo: Double, hi: Double, step: Double?): Int {
        if (step == null || step <= 0) return 0
        val n = ((hi - lo) / step).roundToInt() - 1
        return if (n in 1..100) n else 0
    }

    /** A slider's step: the bot's, when it is above 0. */
    fun step(n: ViewNode): Double? = n.number("step")?.takeIf { it > 0 }

    /** The address a link opens: an https one only; null for any other, which is not drawn. */
    fun linkUrl(n: ViewNode): String? = n.text("url")?.takeIf { it.startsWith("https://") }

    /** The choice made in each quiz and poll of a view that picks them together ([ViewForm.picking]), by its path: what Send sends. */
    fun chosen(root: ViewNode, values: Map<String, JsonElement>): Map<String, String> =
        ViewForm.questions(root).mapNotNull { q -> (values[q.path] as? JsonPrimitive)?.content?.let { q.path to it } }.toMap()
}
