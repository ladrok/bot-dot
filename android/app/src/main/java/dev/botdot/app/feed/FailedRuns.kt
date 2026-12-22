package dev.botdot.app.feed

import dev.botdot.app.data.Bot
import dev.botdot.app.data.Run
import java.time.Duration
import java.time.Instant

/**
 * The failure the permanent notification names ("Reader: Morning news didn't finish"). A quiet run (`quiet`,
 * docs/api.md) has nothing for the owner: a repeated failure of a job, or any run of a job they asked to hear nothing
 * about (ADR 378). It is passed over wherever it came from, the feed or a fetched list.
 */
internal object FailedRuns {
    /** [known] (each bot's latest finished run that was not quiet) once the feed told of [run]. */
    fun after(known: Map<String, Run>, run: Run): Map<String, Run> = if (run.quiet) known else known + (run.botId to run)

    /** The one to keep of a bot's [runs] as botdot lists them, newest first; null when none has ended with something for the owner. */
    fun latest(runs: List<Run>): Run? = runs.firstOrNull { !it.isRunning && !it.quiet }

    /** The newest failure of the last 24 hours among the bots whose figure says "failed", or null. */
    fun toSay(bots: List<Bot>, known: Map<String, Run>, now: Instant): Run? {
        val dayAgo = now.minus(Duration.ofHours(24))
        return bots.filter { it.state == "failed" }.mapNotNull { known[it.id] }
            .filter { !it.quiet && it.status == "error" && runCatching { Instant.parse(it.endedAt ?: it.startedAt) }.getOrNull()?.isAfter(dayAgo) == true }
            .maxByOrNull { it.startedAt }
    }
}
