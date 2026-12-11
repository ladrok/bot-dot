package dev.botdot.app.data

import kotlinx.serialization.Serializable
import kotlin.time.Instant

/*
 * An app the Chief is building onto the Board, or failed to (ADR 354, ADR 360): `building` of GET /api/dashboard, drawn as
 * a "Building" card above the tiles, as the web page's is (public/board.js buildingHTML). While it builds it says what its
 * run does now ([AppBuild.now]: thinking, reading the files, writing a file, trying it, putting it on the Board) and for how
 * long ([AppBuild.startedAt]); Stop ends it, Dismiss clears a failed one (DELETE /api/app-builds/:id), and Try again builds a
 * failed one anew (#2249).
 */

/** One step of a build's run: [kind] `thinking`, `read`, `write` (its file in [what]), `try` or `publish`. */
@Serializable
data class AppBuildStep(val kind: String = "", val what: String = "", val at: String? = null)

/** A build on the Board: [state] `building` or `failed` (with [error], in the owner's language, until it is dismissed or tried again). */
@Serializable
data class AppBuild(
    val id: String,
    val title: String = "",
    val ask: String = "",
    val state: String = "building",
    val steps: List<AppBuildStep> = emptyList(),
    val startedAt: String? = null,
    val now: AppBuildStep? = null,
    val error: String? = null,
    val change: Boolean = false,
) {
    val failed: Boolean get() = state == "failed"

    /** Its name on the card: the title, or what was asked while it has none. */
    val name: String get() = title.ifBlank { ask }
}

/** The Building card's words and what it offers, as the web page's board.js draws it. */
object AppBuilds {
    /** `features` of a botdot that builds a failed app again (`POST /api/app-builds/:id/again`, #2249). */
    const val AGAIN = "app-build-again"

    /** A step in words ("Writing app.js", "Thinking…"), as the web page says it; "" for a kind it does not know. */
    fun stepWords(s: AppBuildStep): String = when (s.kind) {
        "write" -> if (s.what.isNotEmpty()) tr("Writing {file}", "file" to s.what) else tr("Writing a file")
        "try" -> tr("Trying it")
        "publish" -> tr("Putting it on the Board")
        "read" -> tr("Reading the files")
        "thinking" -> tr("Thinking…")
        else -> ""
    }

    /** The steps shown under the line of what it does now: the last four it knows how to say. */
    fun steps(b: AppBuild): List<AppBuildStep> = b.steps.takeLast(4).filter { stepWords(it).isNotEmpty() }

    /** What the run does now, in words, or "" from an older botdot that does not say (its newest step is then the one at work). */
    fun doing(b: AppBuild): String = if (b.failed) "" else b.now?.let { stepWords(it) }.orEmpty()

    /** How long it has been at it as of [nowMs] ("4 min"), or "" when botdot did not say when it started. */
    fun elapsed(b: AppBuild, nowMs: Long): String {
        val start = b.startedAt?.let { runCatching { Instant.parse(it).toEpochMilliseconds() }.getOrNull() } ?: return ""
        val s = maxOf(0L, (nowMs - start) / 1000)
        return when { s < 60 -> "${s}s"; s < 3600 -> "${s / 60} min"; else -> "${s / 3600} h" } // as BoardKit.ageWords says an age
    }

    /** The badge: at work, or not built. */
    fun badge(b: AppBuild): String = if (b.failed) tr("Not built") else tr("Building")

    /** The ✕: Stop ends one at work, Dismiss clears a failed one. */
    fun endWords(b: AppBuild): String = if (b.failed) tr("Dismiss") else tr("Stop")

    /** Try again, on a failed one, when its botdot builds one again. */
    fun canTryAgain(features: Collection<String>?, b: AppBuild): Boolean = b.failed && features != null && AGAIN in features

    /** The card after a Try again the server took: at work, its line, old steps and clock gone, until the Board is read again. */
    fun tried(list: List<AppBuild>, id: String): List<AppBuild> =
        list.map { if (it.id == id) it.copy(state = "building", steps = emptyList(), error = null, startedAt = null, now = null) else it }
}
