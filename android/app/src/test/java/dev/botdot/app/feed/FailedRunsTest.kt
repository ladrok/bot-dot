package dev.botdot.app.feed

import dev.botdot.app.data.Api
import dev.botdot.app.data.Bot
import dev.botdot.app.data.Run
import java.time.Instant
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** The permanent notification names no failure the server marks `quiet` (#2534). */
class FailedRunsTest {
    private val now = Instant.parse("2026-12-22T10:00:00Z")
    private fun run(id: String, at: String, more: String = "", bot: String = "b1", status: String = "error") =
        Api.JSON.decodeFromString(Run.serializer(), """{"id":"$id","botId":"$bot","botName":"Reader","jobName":"News","status":"$status","startedAt":"2026-12-22T$at:00Z","endedAt":"2026-12-22T$at:30Z"$more}""")
    private fun bot(id: String, state: String = "failed") = Api.JSON.decodeFromString(Bot.serializer(), """{"id":"$id","name":"Reader","state":"$state"}""")
    private val quiet = ""","quiet":true"""

    @Test fun aQuietFailureOnTheFeedIsNotSaid() {
        val silent = FailedRuns.after(emptyMap(), run("r1", "08:00", quiet))
        assertNull(FailedRuns.toSay(listOf(bot("b1")), silent, now))
        // A job that keeps failing: the first is said, and its quiet repeats do not take its place.
        val told = FailedRuns.after(emptyMap(), run("r1", "08:00", ""","quiet":false"""))
        val again = FailedRuns.after(told, run("r2", "09:00", quiet))
        assertEquals("r1", FailedRuns.toSay(listOf(bot("b1")), again, now)?.id)
    }

    @Test fun aQuietFailureInAFetchedListIsNotSaid() {
        val going = run("r4", "09:30", status = "running")
        assertNull(FailedRuns.latest(listOf(going, run("r3", "09:00", quiet), run("r2", "08:00", quiet))))
        assertEquals("r1", FailedRuns.latest(listOf(going, run("r3", "09:00", quiet), run("r1", "07:00")))?.id)
        // Not even one that was kept as it came.
        assertNull(FailedRuns.toSay(listOf(bot("b1")), mapOf("b1" to run("r3", "09:00", quiet)), now))
    }

    @Test fun theNewestFailureOfTheLastDayIsSaid() {
        val known = mapOf("b1" to run("r1", "07:00"), "b2" to run("r2", "08:00", bot = "b2"), "b3" to run("r3", "09:00", bot = "b3"), "b4" to run("r4", "09:30", bot = "b4", status = "success"))
        val bots = listOf(bot("b1"), bot("b2"), bot("b3", "idle"), bot("b4"))
        assertEquals("a bot whose figure is not failed says nothing", "r2", FailedRuns.toSay(bots, known, now)?.id)
        assertNull("a day later", FailedRuns.toSay(bots, known, now.plusSeconds(24 * 3600)))
    }
}
