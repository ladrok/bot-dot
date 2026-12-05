package dev.botdot.app.data

import kotlinx.datetime.LocalDate
import kotlinx.datetime.TimeZone
import org.junit.Assert.assertEquals
import org.junit.Test

/** Home's Activity tab (ADR 283): today's runs, newest first, in the owner's day, with no quiet or waiting one, and what one line says. */
class TodayRunsTest {
    private val utc = TimeZone.UTC
    private val today = LocalDate(2026, 12, 5)
    private fun run(id: String, at: String, status: String = "success", result: String? = null, quiet: Boolean = false, jobName: String? = null) =
        Run(id = id, botId = "b", botName = "Inbox Sorter", status = status, result = result, startedAt = at, quiet = quiet, jobName = jobName)

    @Test fun onlyTodaysRunsNewestFirst() {
        val runs = listOf(
            run("late", "2026-12-05T19:00:00Z"), run("noon", "2026-12-05T12:00:00Z"),
            run("last-night", "2026-12-04T23:59:59Z"), run("tomorrow", "2026-12-06T00:00:00Z"), run("early", "2026-12-05T00:00:00Z"),
        )
        assertEquals(listOf("late", "noon", "early"), TodayRuns.of(runs, today, utc).map { it.id })
        // Whatever order the app kept them in.
        assertEquals(listOf("late", "noon", "early"), TodayRuns.of(runs.reversed(), today, utc).map { it.id })
    }

    @Test fun aQuietRunAndOneStillWaitingItsTurnAreLeftOut() {
        val runs = listOf(
            run("did", "2026-12-05T10:00:00Z"), run("quiet", "2026-12-05T11:00:00Z", quiet = true),
            run("waiting", "2026-12-05T12:00:00Z", "queued"), run("working", "2026-12-05T13:00:00Z", "running"),
        )
        assertEquals(listOf("working", "did"), TodayRuns.of(runs, today, utc).map { it.id })
    }

    @Test fun theDayIsTheOwnersNotUtc() {
        // 23:30 in Warsaw (UTC+1) on the 5th is 22:30 UTC; 00:30 on the 6th there is the 5th, 23:30 UTC, in UTC.
        val warsaw = TimeZone.of("Europe/Warsaw")
        assertEquals(LocalDate(2026, 12, 6), TodayRuns.startedOn("2026-12-05T23:30:00Z", warsaw))
        assertEquals(LocalDate(2026, 12, 5), TodayRuns.startedOn("2026-12-05T23:30:00Z", utc))
        assertEquals(listOf("a"), TodayRuns.of(listOf(run("a", "2026-12-05T23:30:00Z"), run("b", "2026-12-05T22:00:00Z")), LocalDate(2026, 12, 6), warsaw).map { it.id })
    }

    @Test fun aTimeThatDoesNotReadIsNotToday() {
        assertEquals(emptyList<String>(), TodayRuns.of(listOf(run("x", ""), run("y", "yesterday")), today, utc).map { it.id })
        assertEquals(emptyList<String>(), TodayRuns.of(emptyList(), today, utc).map { it.id })
    }

    @Test fun aLineSaysWhatTheRunDid() {
        assertEquals("Working…", TodayRuns.said(run("r", "x", "running")))
        assertEquals("Sorted 14 emails", TodayRuns.said(run("r", "x", result = "Sorted 14 emails")))
        assertEquals("one line, whatever the words", "Sorted 14 emails and wrote a note", TodayRuns.said(run("r", "x", result = "Sorted 14 emails\nand wrote a note")))
        assertEquals("Done", TodayRuns.said(run("r", "x", result = "")))
        assertEquals("Morning round", TodayRuns.said(run("r", "x", result = "", jobName = "Morning round")))
        assertEquals("Stopped", TodayRuns.said(run("r", "x", "stopped")))
        assertEquals("Stopped", TodayRuns.said(run("r", "x", "interrupted")))
        assertEquals("Couldn't finish", TodayRuns.said(run("r", "x", "error")))
        assertEquals(120, TodayRuns.said(run("r", "x", result = "word ".repeat(60))).length)
    }
}
