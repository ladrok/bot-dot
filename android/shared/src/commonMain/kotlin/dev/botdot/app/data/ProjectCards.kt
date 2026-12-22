package dev.botdot.app.data

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlin.time.Clock
import kotlin.time.Instant

/**
 * A card made by Claude on a project's board (#776; docs/api.md "Cards made by Claude", ADR 123; web:
 * public/project-cards.js). [state] is asking (its [questions] wait for [answers]; none yet while the Chief is asked),
 * building ([step] what the run does now, [steps] how many it did), ready or failed ([error] why; a failed refresh keeps
 * [body]). [changing] while a built card waits for the answers of a Change. All of it is plain text, drawn as text.
 * [readAt] is the last try that drew a body and [triedAt] the last try (docs/api.md): [ProjectCards.age] says how fresh the value is.
 */
@Serializable
data class ProjectCard(
    val id: String = "",
    val ask: String = "",
    val title: String = "",
    val state: String = "asking",
    val at: String? = null,
    val answers: List<CardAnswer> = emptyList(),
    val apps: List<String> = emptyList(),
    val questions: List<CardQuestion>? = null,
    val body: CardBody? = null,
    val step: CardStep? = null,
    val steps: Int = 0,
    val error: String? = null,
    /** When the card's body was last read (an ISO time), and when it was last tried: later than [readAt] after a refresh that failed. */
    val readAt: String? = null,
    val triedAt: String? = null,
    /** A failed card's host of the owner's own that no login of the project reaches (#804, [ProjectLogins]). */
    val needsLogin: String? = null,
    val changing: Boolean = false,
    /**
     * How many builds are before it in the line, the one under way counting one (0 starts next): only a card that waits
     * for its run has it (`card-queue`, #1880). Cards are built one at a time, across every project.
     */
    val queued: Int? = null,
    /** Its text drawn this many times its normal size ([ProjectCards.TEXT_SIZES], card-text-size). */
    val textSize: Double = 1.0,
    /** How often it is read again: day, week, month or manual (`card-cadence`, #1886); null from a botdot that does not send it. */
    val every: String? = null,
) {
    val name: String get() = title.ifBlank { ask }
    val asking: Boolean get() = state == "asking"
    val building: Boolean get() = state == "building"
    val failed: Boolean get() = state == "failed"
    /** Its last refresh failed over the body it keeps: failed, with a body, tried after the body was read. */
    val stale: Boolean get() = failed && body != null && instant(triedAt)?.let { t -> instant(readAt)?.let { t > it } } == true
    /** In the line of builds: it waits its turn, and cannot be refreshed again meanwhile. */
    val waiting: Boolean get() = queued != null
    /** The question that waits for its answer: null while the Chief is asked or once all are answered. */
    val next: CardQuestion? get() = questions?.getOrNull(answers.size)
}

@Serializable
data class CardQuestion(val q: String = "", val choices: List<String> = emptyList())

@Serializable
data class CardAnswer(val q: String = "", val a: String = "")

@Serializable
data class CardStep(val kind: String = "", val what: String? = null)

/** What a card shows: [show] number, spark, bars, list or table; [value] its big number as text, [sub] beside it. */
@Serializable
data class CardBody(
    val show: String = "number",
    val value: String = "",
    val sub: String? = null,
    val tone: String? = null,
    val points: List<Double> = emptyList(),
    val bars: List<CardBar> = emptyList(),
    val list: List<CardItem> = emptyList(),
    val rows: List<CardRow> = emptyList(),
)

@Serializable
data class CardBar(val label: String = "", val value: Double = 0.0)

@Serializable
data class CardItem(val text: String = "", val ref: String? = null, val tag: String? = null, val level: String? = null, val url: String? = null)

@Serializable
data class CardRow(val label: String = "", val value: String = "", val change: String? = null, val tone: String? = null)

private fun instant(iso: String?): Instant? = iso?.let { runCatching { Instant.parse(it) }.getOrNull() }

object ProjectCards {
    /** The board's tile of [s] (#784, [BoardCanvas]): its card's, or New card's. */
    fun tileOf(s: Slot): String = when (s) {
        is Slot.Card -> "card:${s.card.id}"
        is Slot.Questions -> "card:${s.card.id}"
        is Slot.Removed -> "card:${s.card.id}"
        is Slot.Ask -> s.card?.let { "card:${it.id}" } ?: "new-card"
        Slot.New -> "new-card"
    }

    const val FEATURE = "project-cards"
    /** A project has at most this many cards. */
    const val MAX = 12

    /** The row of cards shows a list card's first 5 items and a table's first 6 rows; an arranged board as many as fit. */
    const val FLOW_LIST = 5
    const val FLOW_ROWS = 6

    /**
     * The tone a card's change or note is drawn in: "ok" (green), "bad" (red) or "muted" (grey). The server sends only
     * these three (lib/project-cards.js TONES); anything else, and none, is "muted" as on the web page, so a phone
     * never checks for a word the server does not send.
     */
    fun tone(t: String?): String = if (t == "ok" || t == "bad") t else "muted"

    /** How many of a card's [n] lines are measured: all on an arranged board ([fit]), else the first [flow]. */
    fun shownLines(n: Int, flow: Int, fit: Boolean): Int = if (fit) n else minOf(n, flow)

    fun shows(features: Collection<String>?, c: Company): Boolean = features != null && FEATURE in features && c.running

    /** Whether the page header's Add card (web: ProjectCards.canAdd) shows: cards on a running project that has fewer than [MAX]. */
    fun canAdd(features: Collection<String>?, c: Company): Boolean = shows(features, c) && c.cards.size < MAX

    /** One place in the cards row: a card, its questions, the ask field (a new card's, or a card's Change), or New card. */
    sealed interface Slot {
        val wide: Boolean
        /** Wide for a table, a list, or larger text, so its number still fits. */
        data class Card(val card: ProjectCard) : Slot { override val wide get() = card.body?.show == "table" || card.body?.show == "list" || card.textSize > 1.0 }
        data class Questions(val card: ProjectCard) : Slot { override val wide get() = true }
        /** The ask field: [card] null for a new card, else the card being changed. */
        data class Ask(val card: ProjectCard?) : Slot { override val wide get() = true }
        data object New : Slot { override val wide get() = false }
        /** A card removed a moment ago: "Removed · Undo" stands in its place until its DELETE is sent (#1882). */
        data class Removed(val card: ProjectCard) : Slot { override val wide get() = false }
    }

    /**
     * The row's slots in order: [open] is "new", a card's id (its Change) or null. New card goes once there are 12.
     * Cards the owner closed ([closing], X on the questions) or removed ([removing]) leave the row at once, before the
     * server answers: a closed Change is the card it was again, a new card that is closed goes. A removed card that is
     * [held] (its DELETE waits for Undo) is [Slot.Removed] in its place; once sent it leaves the row.
     */
    fun slots(cards: List<ProjectCard>, open: String?, closing: Set<String> = emptySet(), removing: Set<String> = emptySet(), held: Set<String> = emptySet()): List<Slot> {
        val shown = cards.take(MAX).filter { k -> (k.id !in removing || k.id in held) && !(k.id in closing && k.asking && !k.changing) }.map { k ->
            when {
                k.id in removing -> Slot.Removed(k)
                open == k.id -> Slot.Ask(k)
                k.asking && k.id in closing -> Slot.Card(k.copy(state = "ready"))
                k.asking -> Slot.Questions(k)
                else -> Slot.Card(k)
            }
        }
        val tail = when {
            open == NEW -> Slot.Ask(null)
            cards.size >= MAX -> null
            else -> Slot.New
        }
        return shown + listOfNotNull(tail)
    }

    const val NEW = "new"

    /** The slots two to a line, as a phone has them: a wide one takes a line of its own, a half one left alone keeps its half. */
    fun lines(slots: List<Slot>): List<List<Slot>> {
        val out = mutableListOf<List<Slot>>()
        var half: Slot? = null
        for (s in slots) {
            if (s.wide) {
                half?.let { out += listOf(it); half = null }
                out += listOf(s)
            } else if (half == null) half = s
            else { out += listOf(half!!, s); half = null }
        }
        half?.let { out += listOf(it) }
        return out
    }

    /**
     * How fresh a card's value is, in the line under its body (#1881, as the web page draws it): "Updated 3h ago"; after a
     * refresh that failed over the body it keeps, "Couldn't refresh · from 2d ago"; "Updating…" while it is read again.
     * Empty while the card asks, with nothing to show, or with no time to say.
     */
    fun age(k: ProjectCard, now: Instant): String {
        if (k.asking || k.body == null || instant(k.readAt) == null) return ""
        if (k.building) return tr("Updating…")
        val ago = NotesWake.ago(k.readAt, now)
        return if (k.stale) tr("Couldn't refresh · from {when}", "when" to ago) else tr("Updated {when}", "when" to ago)
    }

    /** [age] now: for iOS, which has no Instant of its own to pass. */
    fun age(k: ProjectCard): String = age(k, Clock.System.now())

    /** The one line of [age] an arranged board keeps room for when it counts how many lines of a card fit. */
    const val AGE_LINES = 1
    fun ageLines(k: ProjectCard, now: Instant): Int = if (age(k, now).isEmpty()) 0 else AGE_LINES

    /**
     * Why a stale card could not be refreshed, for its line on demand (a tap) and its accessibility label: its error, or,
     * where it needs a login the project has none of ([login]), that. Null for a card that is not stale.
     */
    fun staleWhy(k: ProjectCard, login: Boolean = false): String? = when {
        !k.stale -> null
        login && k.needsLogin != null -> tr("No login for {host}", "host" to k.needsLogin)
        else -> k.error ?: tr("Could not build it")
    }

    /**
     * How often a card is read again, as text on its menu (#1886, `every`): "Updates weekly". Never a picker: the owner says
     * it in their words when they ask for the card or change it. Null from a botdot that sends no `every`.
     */
    fun everyLine(k: ProjectCard): String? = when (k.every) {
        "day" -> tr("Updates daily")
        "week" -> tr("Updates weekly")
        "month" -> tr("Updates monthly")
        "manual" -> tr("Updates only when you refresh it")
        else -> null
    }

    /** The building card's live line. */
    fun stepText(s: CardStep?): String = when {
        s == null -> tr("Starting")
        s.kind == "search" -> s.what?.takeIf { it.isNotBlank() }?.let { tr("Searching {what}", "what" to it) } ?: tr("Searching")
        else -> s.what?.takeIf { it.isNotBlank() }?.let { tr("Reading {what}", "what" to it) } ?: tr("Reading")
    }

    /** How far the building card's bar is, 0 to 1: a step at a time, never full before it is built. */
    fun progress(steps: Int): Float = minOf(92, 12 + steps * 14) / 100f

    /** What a card in the line of builds says (#1880): "Starts next", or how many are ahead. Null in no line. */
    fun queueLine(k: ProjectCard): String? = k.queued?.let { if (it <= 0) tr("Starts next") else tr("Waiting its turn · {n} ahead", "n" to it) }

    /** The questions' dashes: one per question once there are two or more, done, now or to come. */
    fun dashes(k: ProjectCard): List<String> {
        val qs = k.questions.orEmpty()
        if (qs.size < 2) return emptyList()
        return qs.indices.map { i -> if (i < k.answers.size) "done" else if (i == k.answers.size) "now" else "next" }
    }

    /** A bar's height in its card, 0 to 1 of the highest; a sliver at least, so a zero still shows. */
    fun barHeights(bars: List<CardBar>): List<Float> {
        val hi = maxOf(bars.maxOfOrNull { it.value } ?: 0.0, 1.0)
        return bars.map { maxOf(0.04f, (it.value / hi).toFloat().coerceIn(0f, 1f)) }
    }

    /**
     * A spark's line in words, for a screen reader (#1888, web: `sparkLabel` in public/project-cards.js): where it starts and
     * ends, its lowest and highest point, built from the numbers. Null under two points, as the line is then not drawn.
     */
    fun sparkSummary(points: List<Double>): String? {
        val pts = points.filter { it.isFinite() }
        if (pts.size < 2) return null
        return tr("From {first} to {last}, low {lo}, high {hi}", "first" to BoardKit.num(pts.first()), "last" to BoardKit.num(pts.last()), "lo" to BoardKit.num(pts.min()), "hi" to BoardKit.num(pts.max()))
    }

    /** A bar in words: its label and value ("Mon: 3"), for a screen reader (#1888, web: each bar's aria-label). */
    fun barLabel(b: CardBar): String = tr("{label}: {value}", "label" to b.label, "value" to BoardKit.num(b.value))

    /** The tone the last bar is drawn in: the card's ("ok", "bad"), else "muted", so a falling series does not end on good news (#1888). */
    fun lastBarTone(tone: String?): String = tone(tone)

    /** A card built a moment ago: it was building and is ready now (a green outline for a few seconds). */
    fun justBuilt(before: List<ProjectCard>, now: List<ProjectCard>): Set<String> {
        val was = before.filter { it.building }.map { it.id }.toSet()
        return now.filter { it.id in was && it.state == "ready" }.map { it.id }.toSet()
    }

    fun askBody(ask: String): JsonObject = buildJsonObject { put("ask", ask.trim()) }
    fun textSizeBody(size: Double): JsonObject = buildJsonObject { put("textSize", size) }

    /** How large a card's text can be drawn (card-text-size): its normal size times one of these, from its menu. */
    const val TEXT_SIZE = "card-text-size"
    val TEXT_SIZES = listOf(1.0, 1.25, 1.5, 2.0)

    /** The size one step ([by] -1 or 1) from [now], or null at the end; a size botdot does not know counts as 1. */
    fun stepSize(now: Double, by: Int): Double? = TEXT_SIZES.getOrNull(TEXT_SIZES.indexOf(now).coerceAtLeast(0) + by)
    fun answerBody(text: String): JsonObject = buildJsonObject { put("text", text.trim()) }
}
