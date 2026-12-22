package dev.botdot.app.data

/**
 * The runs that could not finish, as Home's Needs you says them (the web page's homeFailed): each bot whose newest run that
 * said something ended in an error, and that is not at work again, newest first. They are no wait: "Waiting on me" counts
 * asks, cards and unread (decision 2026-12-07), so nothing here goes into [Waiting].
 */
object FailedRows {
    /** A bot and its run that could not finish: [text] says what stopped it plainly, [retry] whether Try again is offered. */
    data class Row(val bot: Bot, val run: Run, val text: String, val retry: Boolean)

    /** The rows for [bots] and their [recent] runs (newest first, as `GET /api/runs` sends them); [features]: what this botdot offers (`run-retry`). */
    fun of(bots: List<Bot>, recent: List<Run>, features: Collection<String>?): List<Row> {
        val newest = recent.filterNot { it.quiet }.groupBy { it.botId }.mapValues { it.value.first() }
        return bots.mapNotNull { b ->
            val r = newest[b.id] ?: return@mapNotNull null
            if (r.status != "error" || b.running) null else Row(b, r, words(r), offersRetry(r, features))
        }.sortedByDescending { it.run.startedAt }
    }

    /** What stopped it, in plain words: the server's sentence (`failure.text`), else the run's problem, else "Couldn't finish". */
    fun words(r: Run): String = r.failure?.text?.trim()?.ifEmpty { null } ?: r.problem?.trim()?.ifEmpty { null } ?: tr("Couldn't finish")
}
