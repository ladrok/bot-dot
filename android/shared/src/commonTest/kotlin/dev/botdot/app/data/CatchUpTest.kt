package dev.botdot.app.data

import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.emptyPreferences
import io.ktor.client.engine.mock.MockEngine
import io.ktor.client.engine.mock.respond
import io.ktor.http.ContentType
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpStatusCode
import io.ktor.http.headersOf
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest

/** The catch-up line (CatchUp, ADR 299): shown after 4 hours away and not after 3, kept until what it points to or the Chief's chat is opened, never back for the same thing. */
class CatchUpTest {
    private val h = 3_600_000L
    private val line = CatchUpLine("abc123abc123", "Web Surfer and Coder wait for your OK", CatchUpTarget("needs"))
    private val bot = CatchUpLine("k2", "Research's report is ready", CatchUpTarget("bot", "research"))

    private fun away(hours: Double): CatchUp.Kept {
        val first = CatchUp.came(CatchUp.Kept(), 1_000 * h)
        return CatchUp.came(first, 1_000 * h + (hours * h).toLong())
    }

    @Test fun afterFourHoursAwayTheLineShowsAfterThreeItDoesNot() {
        assertEquals(line, CatchUp.shown(away(4.0), line))
        assertNull(CatchUp.shown(away(3.99), line))
    }

    @Test fun theFirstTimeInFrontIsNotBeingAway() {
        assertNull(CatchUp.shown(CatchUp.came(CatchUp.Kept(), 1_000 * h), line))
    }

    @Test fun timeInFrontCountsAsBeingThere() {
        var k = CatchUp.came(CatchUp.Kept(), 0)
        for (i in 1..5) k = CatchUp.seen(k, i * h)
        k = CatchUp.came(k, 5 * h + h / 2)
        assertNull(CatchUp.shown(k, line))
    }

    @Test fun theLineStaysUntilWhatItPointsToIsOpened() {
        var k = away(5.0)
        k = CatchUp.came(k, k.front!! + h / 10)
        assertEquals(line, CatchUp.shown(k, line), "back a little later: still there")
        assertNull(CatchUp.opened(k, line, CatchUp.Opened.Bot("research")), "a bot is not what a Needs you line points to")
        val done = assertNotNull(CatchUp.opened(k, line, CatchUp.Opened.Needs))
        assertNull(CatchUp.shown(done, line))
    }

    @Test fun whenTheFirstReadAfterComingBackHasNoLineTheLineIsOffForTheRestOfTheVisit() {
        val k = away(5.0)
        val off = assertNotNull(CatchUp.settled(k, null), "nothing waited when the owner came back")
        assertFalse(off.on)
        assertNull(CatchUp.shown(off, line), "a card that arrives twenty minutes later is not a catch-up")
        assertNull(CatchUp.shown(CatchUp.came(off, k.front!! + h / 3), line))
        assertFalse(assertNotNull(CatchUp.settled(k, CatchUpLine())).on, "a line with no words is none")
    }

    @Test fun aLineOnTheFirstReadAfterComingBackStaysAndNothingIsOnToSettle() {
        val k = away(5.0)
        assertNull(CatchUp.settled(k, line), "a line: it stays until it is opened")
        assertNull(CatchUp.settled(CatchUp.Kept(), null), "nothing is on: nothing changes")
    }

    @Test fun comingBackTurnsTheLineOnOnlyOnTheTurnItHappens() {
        assertTrue(CatchUp.turnedOn(CatchUp.Kept(0, false), away(5.0)))
        assertFalse(CatchUp.turnedOn(away(5.0), CatchUp.came(away(5.0), 1_000 * h + 6 * h)), "already on from an earlier visit")
        assertFalse(CatchUp.turnedOn(CatchUp.Kept(), away(3.0)))
    }

    @Test fun aLineThatPointsToABotGoesWhenThatBotIsOpenedAndTheChiefsChatEndsAnyLine() {
        val k = away(5.0)
        assertNull(CatchUp.opened(k, bot, CatchUp.Opened.Bot("mail")))
        assertNull(CatchUp.opened(k, bot, CatchUp.Opened.Needs))
        assertFalse(CatchUp.opened(k, bot, CatchUp.Opened.Bot("research"))!!.on)
        assertFalse(CatchUp.opened(k, bot, CatchUp.Opened.Chief)!!.on)
        assertFalse(CatchUp.opened(k, null, CatchUp.Opened.Chief)!!.on, "the Chief's chat ends it also when none was drawn")
        assertNull(CatchUp.opened(CatchUp.Kept(), line, CatchUp.Opened.Chief), "nothing is on: nothing changes")
    }

    @Test fun itDoesNotComeBackForTheSameThingButDoesForAnother() {
        val closed = CatchUp.opened(away(5.0), line, CatchUp.Opened.Chief)!!
        val again = CatchUp.came(CatchUp.came(closed, closed.front!! + 1), closed.front!! + 7 * h)
        assertTrue(again.on)
        assertNull(CatchUp.shown(again, line), "the same thing")
        assertEquals(line.text, CatchUp.shown(again, line.copy(key = "other0other0"))?.text, "another thing")
    }

    @Test fun noLineOrOneWithoutWordsShowsNothing() {
        assertNull(CatchUp.shown(away(5.0), null))
        assertNull(CatchUp.shown(away(5.0), CatchUpLine("k", "")))
    }

    @Test fun aRouteOfTheAppSaysWhatItOpens() {
        assertEquals(CatchUp.Opened.Chief, CatchUp.opens("chief/latest"))
        assertEquals(CatchUp.Opened.Needs, CatchUp.opens("needs"))
        assertEquals(CatchUp.Opened.Bot("b1"), CatchUp.opens("bot/b1"))
        assertNull(CatchUp.opens("group/g1"))
        assertNull(CatchUp.opens("bot/"))
    }

    @Test fun aDestinationOfTheNavigationSaysWhatItOpens() {
        // Whatever way a chat was opened (list, notification, a link inside a chat), the destination on screen is what ends the line.
        assertEquals(CatchUp.Opened.Bot("b1"), CatchUp.openedBy("bot/{id}?attach={attach}", "b1"))
        assertEquals(CatchUp.Opened.Chief, CatchUp.openedBy("chief/{id}?attach={attach}", "latest"))
        assertEquals(CatchUp.Opened.Needs, CatchUp.openedBy("needs", null))
        assertNull(CatchUp.openedBy("bot/{id}?attach={attach}", ""), "a bot with no id")
        assertNull(CatchUp.openedBy("group/{id}", "g1"))
        assertNull(CatchUp.openedBy("home", null))
        assertNull(CatchUp.openedBy(null, null))
    }

    @Test fun theServersFieldIsReadAndAnOlderServerHasNone() {
        val json = kotlinx.serialization.json.Json { ignoreUnknownKeys = true; explicitNulls = false; coerceInputValues = true }
        val with = json.decodeFromString<ChiefOverview>("""{"chief":{},"chats":[],"busy":false,"unread":0,"catchUp":{"key":"k","text":"Coder waits for your OK","target":{"kind":"needs"}}}""")
        assertEquals(CatchUpLine("k", "Coder waits for your OK", CatchUpTarget("needs")), with.catchUp)
        assertNull(json.decodeFromString<ChiefOverview>("""{"chief":{},"chats":[],"busy":false,"unread":1}""").catchUp)
    }

    private class Memory : DataStore<Preferences> {
        private val now = MutableStateFlow(emptyPreferences())
        override val data = now
        override suspend fun updateData(transform: suspend (t: Preferences) -> Preferences): Preferences = transform(now.value).also { now.value = it }
    }

    @Test fun whatIsKeptOnTheDeviceSurvivesAndNothingKeptIsNotAway() = runTest {
        val settings = Settings(Memory())
        assertEquals(CatchUp.Kept(), settings.catchUp.first())
        settings.changeCatchUp { CatchUp.came(it, 0) }
        settings.changeCatchUp { CatchUp.came(it, 5 * h) }
        assertEquals(CatchUp.Kept(5 * h, true, ""), settings.catchUp.first())
        settings.changeCatchUp { CatchUp.opened(it, line, CatchUp.Opened.Chief) }
        assertEquals(CatchUp.Kept(5 * h, false, line.key), settings.catchUp.first())
        settings.changeCatchUp { CatchUp.opened(it, line, CatchUp.Opened.Chief) } // nothing is on: nothing changes
        assertEquals(CatchUp.Kept(5 * h, false, line.key), settings.catchUp.first())
    }

    @Test fun twoHoldersOfOneStoreNeverWriteOldStateOverNewer() = runTest {
        // The app's screens and its connection service each hold Settings over the one store: a change reads what is kept when it runs, so none writes a stale copy.
        val store = Memory()
        val screen = Settings(store)
        val service = Settings(store)
        screen.changeCatchUp { CatchUp.came(it, 0) }
        service.changeCatchUp { CatchUp.came(it, 5 * h) }
        screen.changeCatchUp { CatchUp.opened(it, line, CatchUp.Opened.Needs) }
        service.changeCatchUp { CatchUp.seen(it, 6 * h) } // it saw the line on before the screen opened it
        assertEquals(CatchUp.Kept(6 * h, false, line.key), service.catchUp.first())
        service.changeCatchUp { CatchUp.came(it, 20 * h) }
        assertEquals(CatchUp.Kept(20 * h, true, line.key), screen.catchUp.first(), "the key opened is not forgotten")
        assertNull(CatchUp.shown(screen.catchUp.first(), line), "and the same line does not come back")
    }

    /** A botdot that answers `GET /api/chief` with [answer]: a status and a body. */
    private fun botdot(answer: () -> Pair<Int, String>) = Api("https://botdot.test", MockEngine { req ->
        val (status, body) = if (req.url.encodedPath == "/api/chief") answer() else 404 to "{}"
        respond(body, HttpStatusCode.fromValue(status), headersOf(HttpHeaders.ContentType, ContentType.Application.Json.toString()))
    })

    private val chiefWithALine = """{"chief":{},"chats":[],"busy":false,"unread":0,"catchUp":{"key":"k","text":"Coder waits for your OK","target":{"kind":"needs"}}}"""
    private val chiefWithNone = """{"chief":{},"chats":[],"busy":false,"unread":0}"""

    @Test fun comingBackAfterHoursReadsTheChiefAndALineStaysUntilItIsOpened() = runTest {
        val settings = Settings(Memory())
        settings.changeCatchUp { CatchUp.came(it, 0) }
        var now = 5 * h
        val store = Store(backgroundScope, MutableStateFlow(botdot { 200 to chiefWithALine }))
        val visit = CatchUpVisit(backgroundScope, store.chief, { now }) { settings }
        visit.front(true)
        waitUntil("the Chief is read") { store.chief.value.value?.catchUp?.key == "k" }
        assertTrue(settings.catchUp.first().on, "a line: it stays")
        visit.opened(CatchUp.Opened.Bot("coder"))
        runCurrent()
        assertTrue(settings.catchUp.first().on, "not what the line points to")
        visit.opened(CatchUp.Opened.Needs)
        waitUntil("the line ends") { !settings.catchUp.first().on }
        assertEquals("k", settings.catchUp.first().done)
        now = 6 * h
        visit.front(false)
        waitUntil("when the app was left is kept") { settings.catchUp.first().front == 6 * h }
    }

    @Test fun aReadWithNoLineEndsItForTheVisitAndOneThatFailsIsTriedAgainAMinuteLater() = runTest {
        val settings = Settings(Memory())
        settings.changeCatchUp { CatchUp.came(it, 0) }
        var works = false
        val store = Store(backgroundScope, MutableStateFlow(botdot { if (works) 200 to chiefWithNone else 500 to "{}" }))
        val visit = CatchUpVisit(backgroundScope, store.chief, { 5 * h }) { settings }
        visit.front(true)
        waitUntil("the read failed") { store.chief.error.value != null }
        assertTrue(settings.catchUp.first().on, "a read that failed settles nothing")
        works = true
        waitUntil("the next minute's read settles it", advanceBy = CatchUp.TICK_MS / 4) { !settings.catchUp.first().on }
        visit.front(false)
    }

    @Test fun withNothingKeptOnThePhoneAVisitDoesNothing() = runTest {
        val store = Store(backgroundScope, MutableStateFlow(null))
        val visit = CatchUpVisit(backgroundScope, store.chief, { 0 }) { null }
        visit.front(true)
        visit.opened(CatchUp.Opened.Chief)
        runCurrent()
        assertNull(store.chief.value.value)
    }
}
