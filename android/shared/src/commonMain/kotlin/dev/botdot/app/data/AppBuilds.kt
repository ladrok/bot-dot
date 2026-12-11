package dev.botdot.app.data

import kotlinx.serialization.Serializable

/** One step of an app's build: a file written ([kind] `write`, [what] its path), the try, or the publish (ADR 354). */
@Serializable
data class AppBuildStep(val kind: String = "", val what: String = "")

/**
 * An app the Chief is building onto the Board, or failed to (ADR 354): one of `GET /api/dashboard`'s `building`. A failed
 * one has its [error] in the owner's language until it is dismissed or tried again (#2249).
 */
@Serializable
data class AppBuild(
    val id: String,
    val title: String = "",
    val ask: String = "",
    val state: String = "building",
    val steps: List<AppBuildStep> = emptyList(),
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

    /** The steps shown: the last four, the newest at work while it builds. */
    fun steps(b: AppBuild): List<AppBuildStep> = b.steps.takeLast(4)

    fun stepWords(s: AppBuildStep): String = when (s.kind) {
        "write" -> tr("Writing {file}", "file" to s.what)
        "try" -> tr("Trying it")
        else -> tr("Putting it on the Board")
    }

    /** The badge: at work, or not built. */
    fun badge(b: AppBuild): String = if (b.failed) tr("Not built") else tr("Building")

    /** The ✕: Stop ends one at work, Dismiss clears a failed one. */
    fun endWords(b: AppBuild): String = if (b.failed) tr("Dismiss") else tr("Stop")

    /** Try again, on a failed one, when its botdot builds one again. */
    fun canTryAgain(features: Collection<String>?, b: AppBuild): Boolean = b.failed && features != null && AGAIN in features

    /** The card after a Try again the server took: at work, its line and old steps gone, until the Board is read again. */
    fun tried(list: List<AppBuild>, id: String): List<AppBuild> =
        list.map { if (it.id == id) it.copy(state = "building", steps = emptyList(), error = null) else it }
}
