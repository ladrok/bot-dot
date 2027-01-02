package dev.botdot.app.data

import io.ktor.client.engine.mock.MockEngine
import io.ktor.client.engine.mock.respond
import io.ktor.http.ContentType
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpStatusCode
import io.ktor.http.content.TextContent
import io.ktor.http.headersOf
import kotlinx.coroutines.async
import kotlinx.coroutines.launch
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runTest
import kotlinx.io.IOException
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * A bot's computer screen (#1371): where it opens, its page, "I'm done" and what it sends, as Android's LiveScreen and
 * the iPhone's ScreenView draw it (ComputerScreen, ScreenDesk). A fake botdot answers: Ktor's MockEngine under the Api.
 */
class ComputerScreenTest {
    private data class Sent(val method: String, val path: String, val body: String)

    private class FakeBotdot(answer: suspend (Sent) -> Pair<Int, String>) {
        private val lock = Mutex()
        private val took = mutableListOf<Sent>()
        val api = Api("https://botdot.test", MockEngine { req ->
            val sent = Sent(req.method.value, req.url.encodedPath.removePrefix("/api"), (req.body as? TextContent)?.text.orEmpty())
            lock.withLock { took += sent }
            val (status, body) = answer(sent)
            respond(body, HttpStatusCode.fromValue(status), headersOf(HttpHeaders.ContentType, ContentType.Application.Json.toString()))
        })
        suspend fun posts(): List<Sent> = lock.withLock { took.filter { it.method == "POST" } }
    }

    private val running = """{"state":"running"}"""
    private val off = """{"state":"running","screenOff":{"text":"Its screen is off.","start":"Turn it on"}}"""

    private fun TestScope.desk(botdot: FakeBotdot, features: List<String> = listOf(SCREEN_DONE)) =
        ScreenDesk(botdot.api, "b", backgroundScope, MutableStateFlow(VersionInfo(features = features))).also { it.open() }

    private suspend fun ScreenDesk.settled(): ScreenState = state.first { !it.waiting }

    @Test fun aRunningComputerOpensItsScreenWatchingOnly() = runTest {
        val botdot = FakeBotdot { 200 to running }
        val desk = desk(botdot)
        val s = desk.settled()
        assertEquals(ComputerScreen.RUNNING, s.state)
        assertEquals("https://botdot.test/computer/b/vnc.html?autoconnect=1&reconnect=1&resize=scale&show_dot=1&view_only=1&path=computer%2Fb%2Fwebsockify", s.url)
        assertEquals("Take control", s.controlLabel)
        assertFalse(s.handBack, "I'm done only while the owner has control")
        assertTrue(botdot.posts().isEmpty(), "a running computer is not started again")
    }

    @Test fun takingControlSendsTapsToItsScreenAndShowsDone() = runTest {
        val desk = desk(FakeBotdot { 200 to running })
        desk.settled()
        desk.control()
        val s = desk.state.first { it.control }
        assertTrue(s.url.orEmpty().contains("view_only=0"))
        assertEquals("Stop controlling", s.controlLabel)
        assertTrue(s.handBack)
    }

    @Test fun noDoneOnABotdotWithoutScreenDone() = runTest {
        val desk = desk(FakeBotdot { 200 to running }, features = emptyList())
        desk.settled()
        desk.control()
        assertFalse(desk.state.first { it.control }.handBack)
        assertFalse(ComputerScreen.canHandBack(ComputerScreen.RUNNING, true, null))
        assertFalse(ComputerScreen.canHandBack(ComputerScreen.STARTING, true, listOf(SCREEN_DONE)))
    }

    @Test fun aStoppedComputerIsStarted() = runTest {
        val botdot = FakeBotdot { r -> if (r.method == "GET") 200 to """{"state":"stopped"}""" else 200 to "{}" }
        val s = desk(botdot).settled()
        assertEquals(ComputerScreen.RUNNING, s.state)
        assertEquals(listOf(Sent("POST", "/bots/b/computer", """{"action":"start"}""")), botdot.posts())
    }

    @Test fun aComputerThatCannotStartSaysWhy() = runTest {
        val botdot = FakeBotdot { r -> if (r.method == "GET") 200 to """{"state":"stopped"}""" else 409 to """{"error":"No free computer."}""" }
        val s = desk(botdot).settled()
        assertEquals(ComputerScreen.ERROR, s.state)
        assertTrue(s.failed)
        assertEquals("No free computer.", s.errorLine)
        assertNull(s.url)
        assertEquals("Couldn't start its computer.", ComputerScreen.errorLine(null))
    }

    @Test fun aBotdotThatCannotBeReachedEndsTheCheckWithWhy() = runTest {
        val asked = CompletableDeferred<Unit>()
        val refused = CompletableDeferred<Unit>()
        val botdot = FakeBotdot { asked.complete(Unit); refused.await(); throw IOException("Connection refused") }
        val desk = desk(botdot)
        asked.await()
        assertEquals(ComputerScreen.CHECKING, desk.state.value.state, "only while the first request has no answer")
        refused.complete(Unit)
        val s = desk.settled()
        assertEquals(ComputerScreen.ERROR, s.state)
        assertEquals("Can't reach botdot. Check the connection, or Tailscale if you use it. (Connection refused)", s.errorLine)
        assertNull(s.url)
        assertFalse(s.handBack)
    }

    @Test fun itsOwnScreenOffIsStartedOnlyWhenAsked() = runTest {
        var on = false
        val botdot = FakeBotdot { r -> if (r.method == "POST") { on = true; 200 to "{}" } else 200 to (if (on) running else off) }
        val desk = desk(botdot)
        val s = desk.settled()
        assertEquals(ComputerScreen.OFF, s.state)
        assertTrue(s.off)
        assertFalse(s.canControl)
        assertEquals("Its screen is off.", s.offLine)
        assertEquals("Turn it on", s.startLabel)
        assertTrue(botdot.posts().isEmpty())
        desk.start()
        assertEquals(ComputerScreen.RUNNING, desk.state.first { it.state == ComputerScreen.RUNNING }.state)
        assertEquals(listOf(Sent("POST", "/bots/b/computer", """{"action":"start"}""")), botdot.posts())
        assertEquals("Start its screen", ComputerScreen.startLabel(null))
    }

    @Test fun doneHandsTheScreenBackAndCloses() = runTest {
        val botdot = FakeBotdot { r -> if (r.method == "POST") 200 to """{"ok":true,"status":"started","text":"It carries on."}""" else 200 to running }
        val desk = desk(botdot)
        desk.settled()
        assertFalse(desk.done(), "nothing is sent before the owner has control")
        desk.control()
        desk.state.first { it.control }
        assertTrue(desk.done())
        assertTrue(desk.state.first { it.closed }.closed)
        assertEquals(listOf(Sent("POST", "/bots/b/computer/done", "{}")), botdot.posts())
    }

    @Test fun doneTappedTwiceIsSentOnce() = runTest {
        val botdot = FakeBotdot { r -> if (r.method == "POST") 200 to """{"ok":true}""" else 200 to running }
        val desk = desk(botdot)
        desk.settled()
        desk.control()
        desk.state.first { it.control }
        val first = async { desk.done() }
        val second = async { desk.done() }
        assertEquals(1, listOf(first.await(), second.await()).count { it })
        assertEquals(1, botdot.posts().size)
    }

    @Test fun doneTappedTwiceFromTwoThreadsAtOnceIsSentOnceEveryTime() = runTest {
        repeat(200) { round ->
            val botdot = FakeBotdot { r -> if (r.method == "POST") 200 to """{"ok":true}""" else 200 to running }
            val desk = desk(botdot)
            desk.settled()
            desk.control()
            desk.state.first { it.control }
            val taps = List(2) { async(Dispatchers.Default) { desk.done() } }
            assertEquals(1, taps.awaitAll().count { it }, "round $round: one tap hands it back")
            assertEquals(1, botdot.posts().size, "round $round: sent once")
        }
    }

    @Test fun aHandBackCancelledOnItsWaySaysNothingAndCanBeTappedAgain() = runTest {
        val held = CompletableDeferred<Unit>()
        val botdot = FakeBotdot { r -> if (r.method == "POST") { held.await(); 200 to """{"ok":true}""" } else 200 to running }
        val desk = desk(botdot)
        desk.settled()
        desk.control()
        desk.state.first { it.control }
        val tap = launch(Dispatchers.Default) { desk.done() }
        desk.state.first { !it.handBack } // on its way
        tap.cancelAndJoin() // the screen left while it was sent
        val after = desk.state.first { it.handBack }
        assertNull(after.notice, "cancelled is not a failure: no notice")
        assertFalse(after.closed)
        held.complete(Unit)
    }

    @Test fun aTapAfterTheScreenWentBackSendsNothing() = runTest {
        val botdot = FakeBotdot { r -> if (r.method == "POST") 200 to """{"ok":true}""" else 200 to running }
        val desk = desk(botdot)
        desk.settled()
        desk.control()
        desk.state.first { it.control }
        assertTrue(desk.done())
        assertFalse(desk.done(), "it went back already: a late second tap does nothing")
        // state is derived (stateIn): read it once it has the screen closed, not as it was a moment before.
        assertFalse(desk.state.first { it.closed }.handBack, "and I'm done no longer shows")
        assertEquals(1, botdot.posts().size)
    }

    @Test fun doneRefusedClosesTheScreenAndCarriesItsWords() = runTest {
        val botdot = FakeBotdot { r -> if (r.method == "POST") 409 to """{"error":"It is working."}""" else 200 to running }
        val desk = desk(botdot)
        desk.settled()
        desk.control()
        desk.state.first { it.control }
        assertFalse(desk.done(), "it did not go back to the bot")
        val s = desk.state.first { it.closed }
        assertEquals("It is working.", s.notice, "the server's words outlive the screen")
        assertEquals(1, s.noticeId)
        assertFalse(s.handBack, "and I'm done no longer shows")
        assertFalse(desk.done(), "closed: a late second tap sends nothing")
        assertEquals(1, botdot.posts().size)
    }

    @Test fun doneThatFailedOnTheNetworkClosesTheScreenToo() = runTest {
        val botdot = FakeBotdot { r -> if (r.method == "POST") throw RuntimeException("No connection") else 200 to running }
        val desk = desk(botdot)
        desk.settled()
        desk.control()
        desk.state.first { it.control }
        assertFalse(desk.done())
        val s = desk.state.first { it.closed }
        assertEquals("No connection", s.notice)
    }

    @Test fun thePageCarriesTheSessionCookie() {
        val keep = object : Session.Keep {
            val kept = mutableMapOf<String, String?>()
            override fun read(server: String) = kept[server]
            override fun write(server: String, token: String?) { kept[server] = token }
        }
        val api = Api("https://botdot.test", Session(keep))
        assertNull(ComputerScreen.cookie(api), "no session: no cookie")
        keep.write("https://botdot.test", "abc")
        val c = ComputerScreen.cookie(api)
        assertEquals(ComputerScreen.Cookie("botdot_session", "abc", true), c)
        assertEquals("botdot_session=abc; Path=/; Secure; HttpOnly", c?.header)
        assertNull(ComputerScreen.cookie(Api("https://botdot.test")))
    }

    // The owner's own PC (ADR 335): its screen is the viewer's page, whose own notes say a PC that is away, a screen that is off
    // and a connector that is too old; it is never started like the account's computer.
    @Test fun anOwnPcShowsItsViewerEvenWhileTheyArentThere() = runTest {
        val botdot = FakeBotdot { 200 to """{"kind":"own","state":"stopped","screen":"away"}""" }
        val s = desk(botdot).settled()
        assertEquals(ComputerScreen.RUNNING, s.state, "the viewer says the PC is away")
        assertTrue(s.url.orEmpty().contains("/computer/b/vnc.html"))
        assertTrue(botdot.posts().isEmpty(), "an own PC is not started from the app")
    }

    @Test fun anOwnPcWhoseScreenIsOffOffersToStartIt() = runTest {
        val botdot = FakeBotdot { 200 to """{"kind":"own","state":"running","screen":"off","screenOff":{"text":"Its screen is off.","start":"Turn it on"}}""" }
        val s = desk(botdot).settled()
        assertEquals(ComputerScreen.OFF, s.state)
        assertEquals("Turn it on", ComputerScreen.startLabel(s.info))
    }

    @Test fun theScreenOfAnOwnPcIsOfferedOnlyByAServerThatCarriesItsViewer() {
        val own = Bot(id = "b", name = "Ann", computer = "own")
        assertFalse(ComputerScreen.shows(own, listOf("own-pc")))
        assertFalse(ComputerScreen.shows(own, null))
        assertTrue(ComputerScreen.shows(own, listOf("own-pc", ComputerScreen.OWN_PC_VIEWER)))
        assertTrue(ComputerScreen.shows(Bot(id = "b", name = "Ann", computer = "linux"), null))
        assertFalse(ComputerScreen.shows(Bot(id = "b", name = "Ann", computer = "boat"), listOf(ComputerScreen.OWN_PC_VIEWER)))
        assertFalse(ComputerScreen.shows(null, listOf(ComputerScreen.OWN_PC_VIEWER)))
    }

    // Reset, Update, and a bot's old computer of its own (#107), as Android's LiveScreen offers them.
    private val accountComputer = """{"state":"running","reset":{"title":"Reset the account's computer?","text":"Ann and Bo work on it.","yes":"Reset it"},
        "update":{"text":"A newer desktop is ready.","yes":""},"old":{"state":"stopped","folder":"/workspace/old","text":"Its old computer is kept.","copy":"","erase":"","confirm":"Erase its old computer?"}}"""

    @Test fun resetErasesTheAccountsComputerInTheServersWords() = runTest {
        val botdot = FakeBotdot { r -> if (r.path == "/computer/reset") 200 to """{"state":"none","erased":true}""" else 200 to accountComputer }
        val desk = desk(botdot)
        val s = desk.settled()
        assertTrue(s.resets)
        assertEquals("Reset the account's computer?", s.resetWords("Ann").title)
        assertEquals("Reset it", s.resetWords("Ann").yes)
        desk.control()
        desk.reset()
        val after = desk.state.first { it.state == ComputerScreen.RESET }
        assertFalse(after.control, "nothing to control on an erased computer")
        assertEquals("The account's computer was erased. The next computer tool of any bot starts it again, fresh.", after.resetLine)
        assertEquals(listOf("/computer/reset"), botdot.posts().map { it.path })
    }

    @Test fun resetOnAServerFromBeforeErasesTheBotsOwnComputer() = runTest {
        val botdot = FakeBotdot { 200 to running }
        val desk = desk(botdot)
        val s = desk.settled()
        assertEquals("Reset Ann's computer?", s.resetWords("Ann").title)
        assertEquals("Reset", s.resetWords("Ann").yes)
        desk.reset()
        assertEquals("/bots/b/computer" to """{"action":"reset"}""", botdot.posts().single().let { it.path to it.body })
        assertEquals("Its computer was erased. The next run starts from a fresh desktop.", desk.state.first { it.state == ComputerScreen.RESET }.resetLine)
    }

    @Test fun aResetThatFailsKeepsTheScreenAndSaysWhy() = runTest {
        val botdot = FakeBotdot { r -> if (r.method == "POST") 409 to """{"error":"A bot is working on it."}""" else 200 to accountComputer }
        val desk = desk(botdot)
        desk.settled()
        desk.reset()
        val s = desk.state.first { it.toastId == 1 }
        assertEquals(ComputerScreen.RUNNING, s.state)
        assertEquals("A bot is working on it.", s.toast)
        assertEquals(1, s.toastId)
    }

    @Test fun updateMakesTheComputerAgainOrSaysWhyNot() = runTest {
        var answer = """{"state":"running","updated":true}"""
        val botdot = FakeBotdot { r -> if (r.path == "/computer/update") 200 to answer else 200 to accountComputer }
        val desk = desk(botdot)
        val s = desk.settled()
        assertEquals("Update", s.updateLabel, "the server's yes is empty: the app's word")
        assertEquals("A newer desktop is ready.", s.updateText)
        desk.update()
        assertNull(desk.state.first { it.state == ComputerScreen.RUNNING }.toast)
        answer = """{"state":"error","updated":false,"error":"No room for the new desktop."}"""
        desk.update()
        val failed = desk.state.first { it.state == ComputerScreen.ERROR }
        assertEquals("No room for the new desktop.", failed.errorLine)
        assertEquals("No room for the new desktop.", failed.toast)
    }

    @Test fun anOwnPcHasNoReset() = runTest {
        val s = desk(FakeBotdot { 200 to """{"kind":"own","state":"running"}""" }).settled()
        assertFalse(s.resets)
        assertNull(s.updateLabel)
    }

    @Test fun itsOldComputersFilesAreCopiedAndItIsErased() = runTest {
        var erased = false
        val botdot = FakeBotdot { r ->
            when {
                r.body.contains("copy-old") -> 200 to """{"copied":"/workspace/old"}"""
                r.body.contains("reset") -> { erased = true; 200 to "{}" }
                erased -> 200 to running
                else -> 200 to accountComputer
            }
        }
        val desk = desk(botdot)
        val s = desk.settled()
        assertEquals("Its old computer is kept.", s.old?.text)
        assertEquals("Copy its files", s.oldCopy)
        assertEquals("Erase it", s.oldErase)
        desk.copyOld()
        assertEquals("Copied into /workspace/old", desk.state.first { it.toastId == 1 }.toast)
        desk.eraseOld()
        val after = desk.state.first { it.old == null }
        assertEquals(ComputerScreen.RUNNING, after.state, "read again: the old computer is gone, the screen stays")
    }
}
