package dev.botdot.app.data

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.addJsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import kotlin.io.encoding.Base64
import kotlin.time.Instant

/**
 * Feedback (#216, ADR 048): beside Settings, the owner reports a bug or asks for a feature. It goes to the front door,
 * never to botdot, and the admin of this machine reads it on the admin page. The app sends what the owner typed and,
 * since #223 (ADR 048), up to [SHOTS_MAX] screenshots they added, when the front door says it takes them. The front door
 * adds the rest, which [intro] names.
 */
object Feedback {
    enum class Kind(val wire: String) { BUG("bug"), FEATURE("feature"); val label: String get() = when (this) { BUG -> tr("Bug"); FEATURE -> tr("Feature request") } }

    /** At most this many screenshots in one report, each at most [SHOT_BYTES], as PNG, JPEG or WebP (the front door's limits). */
    const val SHOTS_MAX = 3
    const val SHOT_BYTES = 5 * 1024 * 1024

    /** The form's own words: its title, what it says of who reads it ([shotsOn]: and the screenshots), its field's placeholder. */
    val TITLE: String get() = tr("Feedback")
    fun intro(shotsOn: Boolean): String = intro(shotsOn, developers = false)

    /** The same, when the front door sends Feedback to botdot's developers ([developers], #1566). No default: the iPhone calls these. */
    fun intro(shotsOn: Boolean, developers: Boolean): String = if (developers) tr("botdot's developers read it. Its text may be published without personal details; screenshots never are. Also sent: which app you use, botdot's version and a random id. A self-hosted machine adds its own random token, a managed one your account's name and the time.")
        else if (shotsOn) tr("The admin of this machine reads it and sees each screenshot whole, as it is. Also sent: your account's name, the time, which app you use and botdot's version.")
        else tr("The admin of this machine reads it. Also sent: your account's name, the time, which app you use and botdot's version.")
    val PLACEHOLDER: String get() = tr("What happened, or what you would like")
    /** Picked past [SHOTS_MAX]. */
    val TOO_MANY: String get() = tr("At most {max} screenshots go in one report.", "max" to SHOTS_MAX)

    /** Whether to show Feedback: behind a front door (`accounts`) that says it goes to an admin page or to the developers. */
    fun on(features: List<String>?, session: JsonObject?): Boolean =
        features?.contains("accounts") == true && flag(session, "feedback")

    /**
     * Whether the front door sends Feedback to botdot's developers (ADR 259, #1566), its session's `feedbackTo`: then the
     * form says they read it. An older front door leaves the field out, and the form says what it said before.
     */
    fun toDevelopers(session: JsonObject?): Boolean =
        (session?.get("feedbackTo") as? JsonPrimitive)?.let { it.isString && it.content == DEVELOPERS } == true

    /**
     * Whether the front door lists this owner's reports, My reports (#1568, ADR 259), its session's `feedbackReports`.
     * An older front door leaves the field out, and the form has no My reports.
     */
    fun reportsOn(session: JsonObject?): Boolean = flag(session, "feedbackReports")

    /** Where a report stands, as the relay last said it (`GET /front-door/feedback`, `status`). */
    enum class Status(val wire: String) {
        SENT("sent"), SEEN("seen"), FIXED("fixed"), WONT_FIX("wontfix");
        val label: String get() = when (this) { SENT -> tr("Sent"); SEEN -> tr("Seen"); FIXED -> tr("Fixed"); WONT_FIX -> tr("Won't fix") }
    }

    /**
     * One of the owner's reports sent to the developers: its [status], and when fixed the public [issue] (its number, only
     * for a botdot issue address) and the developers' [note], which is drawn as text and never as markup. [fixed] (#1569): the
     * account runs the update that fixed it; [fixedSeen]: the owner closed that notice, in this app or another.
     */
    data class Report(val id: String, val created: String, val kind: Kind, val text: String, val status: Status, val issue: Int?, val note: String?,
                      val fixed: Boolean = false, val fixedSeen: Boolean = false) {
        /** The public issue's address, built from its number: only ever botdot's own repository. */
        val issueLink: String? get() = issue?.let { "https://github.com/ladrok/bot-dot/issues/$it" }
        val issueLabel: String? get() = issue?.let { tr("Public issue #{n}", "n" to it) }
        /** The day it was sent, as a row shows it ("3 Nov"), in the account's language. */
        val day: String get() = runCatching { formatDate(Instant.parse(created), I18n.shortDay, I18n.language) }.getOrDefault("")
        /** The Fixed notice's line (#1569), as the web page says it: "Fixed: your report from 3 Nov". */
        val fixedLine: String get() = tr("Fixed: your report from {date}", "date" to day)
        /** The first words of what the owner wrote, as the notice shows them: one line, cut at a word, "…" when there is more. */
        val firstWords: String get() {
            val one = text.trim().replace(Regex("\\s+"), " ")
            if (one.length <= FIRST_WORDS) return one
            val cut = one.take(FIRST_WORDS)
            return cut.take(maxOf(cut.lastIndexOf(' '), 1)).trimEnd() + "…"
        }
        /** The kind and the day, as the row's second line. */
        val sub: String get() = listOf(kind.label, day).filter { it.isNotEmpty() }.joinToString(" · ")
    }

    private const val FIRST_WORDS = 80
    private val FIXED_ID = Regex("^[0-9a-f]{32}$")

    /** The reports whose Fixed notice is still to be said (#1569): the account runs the fix and the owner has not closed it. Shown once, in every app. */
    fun fixedNotices(reports: List<Report>): List<Report> = reports.filter { it.fixed && !it.fixedSeen && FIXED_ID.matches(it.id) }

    private val ISSUE = Regex("^https://github\\.com/(?:Kordal|ladrok)/bot-dot/issues/([1-9][0-9]{0,8})$")

    /** The reports `GET /front-door/feedback` answered, newest first; one that has no id, text or kind is left out. An unknown status is Sent. */
    fun reports(answer: JsonObject?): List<Report> = (answer?.get("reports") as? JsonArray).orEmpty().mapNotNull { e ->
        val o = e as? JsonObject ?: return@mapNotNull null
        fun str(k: String) = (o[k] as? JsonPrimitive)?.takeIf { it.isString }?.content
        val kind = Kind.entries.firstOrNull { it.wire == str("kind") } ?: return@mapNotNull null
        val id = str("id")?.takeIf { it.isNotEmpty() } ?: return@mapNotNull null
        val text = str("text") ?: return@mapNotNull null
        Report(id, str("created").orEmpty(), kind, text, Status.entries.firstOrNull { it.wire == str("status") } ?: Status.SENT,
            str("issue")?.let { ISSUE.matchEntire(it)?.groupValues?.get(1)?.toIntOrNull() }, str("note")?.trim()?.takeIf { it.isNotEmpty() },
            (o["fixed"] as? JsonPrimitive)?.let { !it.isString && it.content == "true" } == true, (o["fixedSeen"] as? JsonPrimitive)?.let { !it.isString && it.content == "true" } == true)
    }

    /** What My reports shows: the reports, or [said], why they couldn't be loaded. */
    data class MyReports(val reports: List<Report>, val said: String?)

    /**
     * A managed machine's owner answers about Feedback for themselves (#1571, ADR 259): Settings shows the switch only
     * where the session's `feedbackAsk` is a boolean (a machine that doesn't ask leaves it out, as does an older front
     * door), and the switch is on when Feedback goes to the developers. Null: no switch.
     */
    fun answer(features: List<String>?, session: JsonObject?): Boolean? {
        if (features?.contains("accounts") != true) return null
        val ask = session?.get("feedbackAsk") as? JsonPrimitive ?: return null
        if (ask.isString || (ask.content != "true" && ask.content != "false")) return null
        return toDevelopers(session)
    }

    /** Whether the form offers "Add screenshot": the front door says it takes them. An older one leaves the field out. */
    fun shotsOn(session: JsonObject?): Boolean = flag(session, "feedbackScreenshots")

    private fun flag(session: JsonObject?, name: String) =
        (session?.get(name) as? JsonPrimitive)?.let { !it.isString && it.content == "true" } == true

    /**
     * The reader a form names: botdot's [developers], else the admin. Once a report was refused because someone else reads
     * Feedback now ([moved]), the form asks ([asks]) with [notice] and a box to tick, [yes], and Send works only while it is
     * ticked ([agreed]): pressing Send twice never sends to someone the owner has not seen named.
     */
    data class Reader(val developers: Boolean, val asks: Boolean = false, val agreed: Boolean = false) {
        val maySend: Boolean get() = !asks || agreed
        fun moved(developers: Boolean) = Reader(developers, asks = true)
        fun agree(on: Boolean) = copy(agreed = on)
        val notice: String get() = if (developers) tr("Not sent yet: Feedback now goes to botdot's developers, and they may publish its text.") else tr("Not sent yet: Feedback now goes to the admin of this machine.")
        val yes: String get() = if (developers) tr("Yes, send it to botdot's developers") else tr("Yes, send it to the admin of this machine")
    }

    /**
     * Who reads Feedback now, when [e] is the front door's refusal of a report whose form named another reader: true for
     * botdot's developers, false for the admin. Nothing was sent; the form names the right one and the owner sends it again
     * or not. Null for any other failure.
     */
    fun movedTo(e: Throwable): Boolean? = (e as? ApiException)?.takeIf { it.status == 409 }?.let {
        when (it.feedbackTo) { DEVELOPERS -> true; ADMIN -> false; else -> null }
    }

    /** What the form says when a send failed: who reads it now ([movedTo]), the front door's own sentence, or that it wasn't reached; the text stays. */
    fun failed(e: Throwable, shots: Int = 0): String = movedTo(e).let { moved ->
        if (moved != null) Reader(moved).notice
        else if (e is ApiException && e.said) e.message.orEmpty()
        else if (shots > 0) tr("Couldn't send: {why}. Your text and screenshots are still here.", "why" to (e.message ?: tr("can't reach botdot"))) else tr("Couldn't send: {why}. Your text is still here.", "why" to (e.message ?: tr("can't reach botdot")))
    }

    /** The picture's type from its first bytes (`image/png`, `image/jpeg` or `image/webp`), or null for anything else. */
    fun pictureType(b: ByteArray): String? = when {
        b.size >= 8 && b.copyOfRange(0, 8).contentEquals(byteArrayOf(0x89.toByte(), 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) -> "image/png"
        b.size >= 3 && b[0] == 0xff.toByte() && b[1] == 0xd8.toByte() && b[2] == 0xff.toByte() -> "image/jpeg"
        b.size >= 12 && latin1(b, 0, 4) == "RIFF" && latin1(b, 8, 4) == "WEBP" -> "image/webp"
        else -> null
    }

    /**
     * The name a picked screenshot goes by in the form's sentences: numbered after the [existing] ones the form holds
     * from before this pick, then by its place ([index]) among the pictures picked at once.
     */
    fun shotName(existing: Int, index: Int): String = tr("Screenshot {n}", "n" to (existing + index + 1).toString())

    /** Why a picked file can't go in, in a sentence the form shows, or null when it can. [name]: the file's name. */
    fun refusal(name: String, bytes: ByteArray?): String? = when {
        bytes == null -> tr("Couldn't read {name}.", "name" to name)
        pictureType(bytes) == null -> tr("{name} isn't a PNG, JPEG or WebP picture.", "name" to name)
        bytes.size > SHOT_BYTES -> tr("{name} is {size} MB: each screenshot can be at most 5 MB.", "name" to name, "size" to formatIn("", "%.1f", bytes.size / 1024.0 / 1024.0))
        else -> null
    }

    private fun latin1(b: ByteArray, from: Int, n: Int) = CharArray(n) { (b[from + it].toInt() and 0xff).toChar() }.concatToString()

    private const val DEVELOPERS = "developers"
    private const val ADMIN = "admin"

    /** A report as it is sent, with the reader its form named ([developers], else the admin). */
    fun body(kind: Kind, text: String, developers: Boolean, shots: List<ByteArray> = emptyList()): JsonObject = buildJsonObject {
        put("kind", kind.wire)
        put("text", text)
        put("feedbackTo", if (developers) DEVELOPERS else ADMIN)
        if (shots.isNotEmpty()) putJsonArray("screenshots") { for (s in shots) addJsonObject { put("data", Base64.encode(s)) } }
    }
}
