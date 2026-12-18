package dev.botdot.app.data

import io.ktor.client.engine.mock.MockEngine
import io.ktor.client.engine.mock.respond
import io.ktor.http.ContentType
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpStatusCode
import io.ktor.http.headersOf
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * A bot's desktop on boat.dev (#564), as Android's BoatScreen and the iPhone's BoatView draw it (BoatPage, BoatDesk):
 * asked for when it opens and again while it is open, which keeps the machine on. A fake botdot answers.
 */
class BoatPageTest {
    /** Answers each ask with [answer] of how many came before it; [at] is the test's clock, so the gaps between asks are kept. */
    private class FakeBotdot(private val at: () -> Long = { 0L }, private val answer: (String, Int) -> Pair<Int, String>) {
        private val lock = Mutex()
        private val took = mutableListOf<String>()
        private val times = mutableListOf<Long>()
        val api = Api("https://botdot.test", MockEngine { req ->
            val sent = "${req.method.value} ${req.url.encodedPath.removePrefix("/api")}"
            val n = lock.withLock {
                took += sent
                if (sent == DESKTOP) times += at()
                times.size - 1
            }
            val (status, body) = answer(sent, n)
            respond(body, HttpStatusCode.fromValue(status), headersOf(HttpHeaders.ContentType, ContentType.Application.Json.toString()))
        })
        suspend fun asks(): Int = lock.withLock { times.size }
        /** The time between one ask for the desktop and the next. */
        suspend fun gaps(): List<Long> = lock.withLock { times.zipWithNext { a, b -> b - a } }
        suspend fun sent(): List<String> = lock.withLock { took.toList() }
    }

    private companion object {
        const val DESKTOP = "POST /bots/b/computer/desktop"
    }

    private fun running(url: String) = """{"state":"running","url":"$url"}"""

    private fun TestScope.desk(botdot: FakeBotdot, features: List<String> = listOf(SCREEN_DONE)) =
        BoatDesk(botdot.api, "b", backgroundScope, MutableStateFlow(VersionInfo(features = features))).also { it.open() }

    @Test fun itShowsOnlyForAMachineOnBoatDevOnABotdotThatHandsOutItsDesktop() {
        val boat = Bot(id = "b", name = "Ann", computer = "boat")
        assertTrue(BoatPage.opens(boat, listOf(BoatPage.FEATURE)))
        assertFalse(BoatPage.opens(boat, emptyList()))
        assertFalse(BoatPage.opens(boat, null))
        assertFalse(BoatPage.opens(Bot(id = "b", name = "Ann", computer = "linux"), listOf(BoatPage.FEATURE)))
        assertTrue(ComputerScreen.offers(boat, listOf(BoatPage.FEATURE)))
        assertTrue(ComputerScreen.offers(Bot(id = "b", name = "Ann", computer = "own"), listOf(ComputerScreen.OWN_PC_VIEWER)))
        assertFalse(ComputerScreen.offers(boat, emptyList()))
    }

    @Test fun aStartingMachineIsAskedAgainSoonThenItsDesktopShowsWatchingOnly() = runTest {
        val botdot = FakeBotdot({ testScheduler.currentTime }) { _, n -> if (n == 0) 200 to """{"state":"starting"}""" else 200 to running("https://boat.dev/s/1") }
        val desk = desk(botdot)
        val starting = desk.state.value
        assertNull(starting.url)
        assertEquals("Starting…", starting.waitLine)
        assertFalse(starting.canControl)
        waitUntil("its desktop shows") { desk.state.value.url != null }
        val s = desk.state.value
        assertEquals("https://boat.dev/s/1", s.url)
        assertFalse(s.control)
        assertFalse(s.handBack, "I'm done only while the owner has control")
        assertEquals(BoatPage.STARTING_MS, botdot.gaps().first())
    }

    @Test fun whileItRunsItIsAskedEveryFewMinutesAndKeepsTheAddressItShows() = runTest {
        val botdot = FakeBotdot({ testScheduler.currentTime }) { _, n -> 200 to running("https://boat.dev/s/${n + 1}") }
        val desk = desk(botdot)
        waitUntil("asked three times") { botdot.asks() >= 3 }
        assertTrue(botdot.gaps().all { it == BoatPage.ASK_AGAIN_MS }, "every four minutes: ${botdot.gaps()}")
        assertEquals("https://boat.dev/s/1", desk.state.value.url, "the stream shown stays until it stops showing")
    }

    @Test fun aFailureSaysWhyAndEndsControl() = runTest {
        // Read by the engine on its own thread: a StateFlow, so each ask sees the latest answer.
        val answer = MutableStateFlow(200 to running("https://boat.dev/s/1"))
        val botdot = FakeBotdot { _, _ -> answer.value }
        val desk = desk(botdot)
        waitUntil("its desktop shows") { desk.state.value.url != null }
        desk.control()
        assertEquals("Stop controlling", desk.state.first { it.control }.controlLabel)
        answer.value = 409 to """{"error":"Its machine is gone."}"""
        waitUntil("it says why") { desk.state.value.error != null }
        val s = desk.state.value
        assertNull(s.url)
        assertFalse(s.control)
        assertEquals("Its machine is gone.", s.error)
        answer.value = 200 to """{"state":"starting"}"""
        waitUntil("it starts again") { desk.state.value.error == null }
        assertNull(desk.state.value.url)
    }

    @Test fun anHttpAddressIsNotShown() = runTest {
        val botdot = FakeBotdot { _, _ -> 200 to running("http://boat.dev/s/1") }
        val desk = desk(botdot)
        waitUntil("asked twice") { botdot.asks() >= 2 }
        assertNull(desk.state.value.url)
        assertNull(desk.state.value.error)
    }

    @Test fun imDoneHandsTheScreenBackAndClosesIt() = runTest {
        val botdot = FakeBotdot { s, _ -> if (s == DESKTOP) 200 to running("https://boat.dev/s/1") else 200 to "{}" }
        val desk = desk(botdot)
        desk.state.first { it.url != null }
        assertFalse(desk.done(), "nothing is sent before the owner has control")
        desk.control()
        assertEquals("I'm done", desk.state.first { it.handBack }.doneLabel)
        assertTrue(desk.done())
        val s = desk.state.first { it.closed }
        assertFalse(s.handBack)
        assertNull(s.notice)
        assertTrue(botdot.sent().any { it == "POST /bots/b/computer/done" })
        assertFalse(desk.done(), "sent once")
    }

    @Test fun imDoneThatDidNotGoBackStillClosesAndSaysWhy() = runTest {
        val botdot = FakeBotdot { s, _ -> if (s == DESKTOP) 200 to running("https://boat.dev/s/1") else 409 to """{"error":"Its run already ended."}""" }
        val desk = desk(botdot)
        desk.state.first { it.url != null }
        desk.control()
        desk.state.first { it.handBack }
        assertFalse(desk.done())
        val s = desk.state.first { it.closed }
        assertEquals("Its run already ended.", s.notice)
        assertEquals(1, s.noticeId)
    }

    @Test fun anOlderBotdotOffersNoDone() = runTest {
        val desk = desk(FakeBotdot { _, _ -> 200 to running("https://boat.dev/s/1") }, features = emptyList())
        desk.state.first { it.url != null }
        desk.control()
        assertFalse(desk.state.first { it.control }.handBack)
    }
}
