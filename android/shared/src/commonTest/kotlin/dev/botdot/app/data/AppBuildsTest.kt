package dev.botdot.app.data

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/**
 * The Board's Building card (ADR 354, #2249), as the web page's board.js draws it (test/app-builds-web.test.js): the builds
 * `GET /api/dashboard` lists, their last steps, and Try again on a failed one when botdot offers it.
 */
class AppBuildsTest {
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
}
