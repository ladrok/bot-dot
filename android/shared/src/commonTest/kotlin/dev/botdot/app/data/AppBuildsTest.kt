package dev.botdot.app.data

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/**
 * The Board's Building card (ADR 354, #2249, ADR 360), as the web page's board.js draws it (test/app-builds-web.test.js): the
 * builds `GET /api/dashboard` lists, what each run does now and for how long, their last steps, and Try again on a failed one
 * when botdot offers it.
 */
class AppBuildsTest {
    private fun board(building: String) = Api.JSON.decodeFromString(Dashboard.serializer(), """{"tiles":[],"building":[$building]}""")
    private val started = "2026-12-11T18:01:30.000Z"
    private val startedMs = kotlin.time.Instant.parse(started).toEpochMilliseconds()

    private val board = """{"sections":[],"tiles":[],"building":[
        {"id":"a1","title":"Shopping list","ask":"a list","state":"building","steps":[{"kind":"write","what":"index.html"},{"kind":"write","what":"app.js"},{"kind":"write","what":"app.css"},{"kind":"try","what":""},{"kind":"publish","what":""}]},
        {"id":"a2","title":"","ask":"a habit tracker","state":"failed","steps":[],"error":"Took too long","change":true,"later":1}
    ]}"""

    @Test fun theBoardListsItsBuildsAndAnOlderBoardNone() {
        val d = Api.JSON.decodeFromString(Dashboard.serializer(), board)
        assertEquals(listOf("a1", "a2"), d.building.map { it.id })
        assertEquals("a habit tracker", d.building[1].name, "a build with no title is named by its ask")
        assertTrue(d.building[1].failed)
        assertEquals("Took too long", d.building[1].error)
        assertEquals(emptyList(), Api.JSON.decodeFromString(Dashboard.serializer(), """{"sections":[],"tiles":[]}""").building)
    }

    @Test fun theCardShowsTheLastFourStepsInWords() {
        val b = Api.JSON.decodeFromString(Dashboard.serializer(), board).building[0]
        assertEquals(listOf("Writing app.js", "Writing app.css", "Trying it", "Putting it on the Board"), AppBuilds.steps(b).map(AppBuilds::stepWords))
        assertEquals("Building", AppBuilds.badge(b))
        assertEquals("Stop", AppBuilds.endWords(b))
    }

    @Test fun tryAgainIsOnAFailedBuildOnlyWhenBotdotOffersIt() {
        val (going, failed) = Api.JSON.decodeFromString(Dashboard.serializer(), board).building
        assertTrue(AppBuilds.canTryAgain(listOf(AppBuilds.AGAIN), failed))
        assertFalse(AppBuilds.canTryAgain(listOf(AppBuilds.AGAIN), going), "not one at work")
        assertFalse(AppBuilds.canTryAgain(listOf("app-builds"), failed), "an older botdot builds none again")
        assertFalse(AppBuilds.canTryAgain(null, failed))
        assertEquals("Dismiss", AppBuilds.endWords(failed))
        assertEquals("Not built", AppBuilds.badge(failed))
        val tried = AppBuilds.tried(listOf(going, failed), "a2")
        assertEquals(listOf("building", "building"), tried.map { it.state })
        assertEquals(null, tried[1].error)
        assertEquals(going, tried[0], "only the one tried changes")
    }

    @Test fun aBuildSaysWhatItDoesNowAndForHowLong() {
        val b = board("""{"id":"a1","title":"To-do","ask":"a todo list","state":"building","steps":[{"kind":"write","what":"index.html"}],"startedAt":"$started","now":{"kind":"write","what":"app.js","at":"$started"}}""").building.single()
        assertEquals("Writing app.js", AppBuilds.doing(b))
        assertEquals("4 min", AppBuilds.elapsed(b, startedMs + 4 * 60_000 + 5_000))
        assertEquals("12s", AppBuilds.elapsed(b, startedMs + 12_000))
        assertEquals(listOf("Writing index.html"), AppBuilds.steps(b).map(AppBuilds::stepWords))
        val tried = AppBuilds.tried(listOf(b.copy(state = "failed", error = "It stopped making progress")), "a1").single()
        assertEquals(listOf(null, null, ""), listOf(tried.startedAt, tried.now, AppBuilds.elapsed(tried, startedMs)), "a try again starts its clock anew")
    }

    @Test fun eachKindHasItsWords() {
        fun said(kind: String, what: String = "") = AppBuilds.stepWords(AppBuildStep(kind, what))
        assertEquals("Thinking…", said("thinking"))
        assertEquals("Reading the files", said("read"))
        assertEquals("Writing a file", said("write"))
        assertEquals("Trying it", said("try"))
        assertEquals("Putting it on the Board", said("publish"))
        assertEquals("", said("dancing"), "a kind it does not know says nothing")
    }

    @Test fun aFailedBuildAndAnOlderBotdotSayNoLiveLine() {
        val failed = board("""{"id":"a2","ask":"a habit tracker","state":"failed","startedAt":"$started","error":"Took too long","elapsedMs":1800000}""").building.single()
        assertTrue(failed.failed)
        assertEquals("", AppBuilds.doing(failed))
        val older = board("""{"id":"a3","title":"x","ask":"x","state":"building","steps":[{"kind":"try","what":""}]}""").building.single()
        assertEquals("", AppBuilds.doing(older))
        assertEquals("", AppBuilds.elapsed(older, startedMs))
        assertEquals(emptyList(), board("").building)
    }
}
