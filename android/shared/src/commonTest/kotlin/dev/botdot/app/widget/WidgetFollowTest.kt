package dev.botdot.app.widget

import dev.botdot.app.data.Api
import dev.botdot.app.data.BitwardenStatus
import dev.botdot.app.data.Bot
import dev.botdot.app.data.BotRef
import dev.botdot.app.data.ChiefOverview
import dev.botdot.app.data.Dashboard
import dev.botdot.app.data.FeedEvent
import dev.botdot.app.data.Needs
import dev.botdot.app.data.Store
import io.ktor.client.engine.mock.MockEngine
import io.ktor.client.engine.mock.respond
import io.ktor.http.ContentType
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpStatusCode
import io.ktor.http.headersOf
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * What keeps the home-screen widget (ADR 301), the same for Android's widget and the iPhone's: the feed's unasked line,
 * the heads of what waits from the app's store, the Chief's chats read for the line, and nothing kept of an account
 * that is signed out. A fake botdot answers ([MockEngine] under the shared Api), here and in the iOS simulator alike.
 */
class WidgetFollowTest {
    private val server = "https://botdot.test"
    private val chats = """{"chats":[{"id":"old","updatedAt":"2026-12-01T00:00:00Z"},{"id":"c1","updatedAt":"2026-12-07T09:00:00Z"}]}"""
    private val c1 = """{"id":"c1","messages":[{"role":"chief","text":"## Your brief\nmore","at":"2026-12-07T08:00:00Z","unasked":true},{"role":"user","text":"thanks","at":"2026-12-07T09:00:00Z"}]}"""

    private val api = Api(server, MockEngine { req ->
        val body = when (req.url.encodedPath.removePrefix("/api")) {
            "/chief" -> chats
            "/chief/chats/c1" -> c1
            "/chief/chats/old" -> """{"id":"old","messages":[]}"""
            else -> return@MockEngine respond("{}", HttpStatusCode.NotFound)
        }
        respond(body, HttpStatusCode.OK, headersOf(HttpHeaders.ContentType, ContentType.Application.Json.toString()))
    })

    private class Fixture(val follow: WidgetFollow, val store: Store, val events: MutableSharedFlow<FeedEvent>, val keep: WidgetKeep, val placed: MutableStateFlow<Boolean>) {
        var draws = 0
    }

    private fun TestScope.fixture(): Fixture {
        var text: String? = null
        val keep = WidgetKeep(object : WidgetKeep.Disk { override fun read() = text; override fun write(value: String?) { text = value } })
        val store = Store(backgroundScope, MutableStateFlow(null))
        val events = MutableSharedFlow<FeedEvent>()
        val placed = MutableStateFlow(true)
        lateinit var f: Fixture
        val follow = WidgetFollow(keep, store, events, { api }, { placed.value }, { f.draws++ })
        f = Fixture(follow, store, events, keep, placed)
        return f
    }

    private fun unasked(text: String, chat: String = "c9", at: String = "2026-12-07T10:00:00Z") =
        FeedEvent("boot.9", "chief_reply", Json.parseToJsonElement("""{"chatId":"$chat","status":"success","text":"$text","unasked":true,"at":"$at"}""").jsonObject)

    private fun Store.allRead(needs: Needs = Needs()) {
        bots.set(listOf(Bot(id = "news", name = "News", color = "#1d9e75")))
        chief.set(ChiefOverview())
        this.needs.set(needs)
        dashboard.set(Dashboard())
    }

    @Test fun theChiefsUnaskedReplyOnTheFeedIsTheLineAndTheWidgetDraws() = runTest {
        val f = fixture()
        backgroundScope.launch { f.follow.follow() }
        runCurrent()
        f.events.emit(unasked("Fresh news\nmore"))
        runCurrent()
        assertEquals("Fresh news", f.keep.read()?.line?.text)
        assertEquals("chief:c9", f.keep.read()?.line?.chat)
        assertEquals(server, f.keep.read()?.server)
        assertTrue(f.draws > 0)
    }

    @Test fun whatWaitsInTheStoreIsTheHeadsAndAnAnsweredCardTakesItsHeadAway() = runTest {
        val f = fixture()
        backgroundScope.launch { f.follow.follow() }
        f.store.allRead(Needs(bitwarden = BitwardenStatus(configured = true, unlocked = false, wantedBy = BotRef("news"))))
        runCurrent()
        assertEquals(listOf("news"), f.keep.read()?.heads?.map { it.bot })
        assertEquals("News", f.keep.read()?.heads?.single()?.name)
        f.store.needs.set(Needs())
        runCurrent()
        assertEquals(emptyList(), f.keep.read()?.heads)
    }

    @Test fun withNoWidgetPlacedNothingIsReadOrKept() = runTest {
        val f = fixture()
        f.placed.value = false
        backgroundScope.launch { f.follow.follow() }
        f.store.allRead()
        runCurrent()
        f.events.emit(unasked("Fresh news"))
        f.follow.refreshLine()
        runCurrent()
        assertNull(f.keep.read())
        assertEquals(0, f.draws)
    }

    @Test fun theLineIsReadFromTheChiefsChats() = runTest {
        val f = fixture()
        f.follow.refreshLine()
        assertEquals(WidgetLine("Your brief", "chief:c1", kotlin.time.Instant.parse("2026-12-07T08:00:00Z").toEpochMilliseconds()), f.keep.read()?.line)
    }

    @Test fun theScheduleReadsWhatWaitsAndTheLine() = runTest {
        val f = fixture()
        f.store.allRead() // what a read of each part would bring: nothing waits
        f.follow.refreshNow(server)
        assertEquals(emptyList(), f.keep.read()?.heads)
        assertEquals("Your brief", f.keep.read()?.line?.text)
    }

    @Test fun aSignedOutAccountKeepsNothingAndTakesNothingIn() = runTest {
        val f = fixture()
        backgroundScope.launch { f.follow.follow() }
        runCurrent()
        f.events.emit(unasked("Fresh news"))
        runCurrent()
        f.follow.account(server, blocked = true)
        assertNull(f.keep.read())
        f.events.emit(unasked("Later news"))
        runCurrent()
        assertNull(f.keep.read(), "nothing while its sign-in is needed")
        f.follow.account(server, blocked = false)
        f.events.emit(unasked("Back"))
        runCurrent()
        assertEquals("Back", f.keep.read()?.line?.text)
    }

    @Test fun theLastWidgetTakenAwayDeletesWhatWasKept() = runTest {
        val f = fixture()
        f.follow.refreshLine()
        f.follow.removed()
        assertNull(f.keep.read())
    }

    // ---------- the iPhone widget's own read, on its schedule ----------

    private fun keepOf(state: WidgetState?): WidgetKeep {
        var text = state?.let(WidgetModel::encode)
        return WidgetKeep(object : WidgetKeep.Disk { override fun read() = text; override fun write(value: String?) { text = value } })
    }

    @Test fun theWidgetsReadKeepsWhatTheAppKeptFresh() = runTest {
        val keep = keepOf(WidgetState(server, chief = "Alfred"))
        // On a real clock: the read's own time limit would pass at once on the test's virtual one, before the fake answers.
        assertTrue(withContext(Dispatchers.Default) { WidgetRead(api, keep).now() })
        assertEquals("Your brief", keep.read()?.line?.text)
        assertEquals("Alfred", keep.read()?.chief, "what was not read stays as it was")
    }

    @Test fun theWidgetsReadTakesNothingInForAnAccountTheAppKeepsNothingOf() = runTest {
        // Signed out, paused, or another botdot: the app kept nothing for this one, and the widget reads nothing.
        val none = keepOf(null)
        assertFalse(withContext(Dispatchers.Default) { WidgetRead(api, none).now() })
        assertNull(none.read())
        val other = keepOf(WidgetState("https://other.example"))
        assertFalse(withContext(Dispatchers.Default) { WidgetRead(api, other).now() })
        assertEquals("https://other.example", other.read()?.server)
    }

    @Test fun theWidgetsOwnReadIsDueFourTimesADayNotAtEveryRedraw() {
        val h = 60 * 60 * 1000L
        assertTrue(WidgetRead.due(last = 0, now = 10 * h), "never read")
        assertFalse(WidgetRead.due(last = 10 * h, now = 11 * h), "the app redrew it an hour later")
        assertTrue(WidgetRead.due(last = 10 * h, now = 16 * h))
        assertTrue(WidgetRead.due(last = 10 * h, now = 9 * h), "the clock was set back")
    }

    @Test fun theKeepSaysWhetherAnAccountChangeTookSomethingAway() {
        val keep = keepOf(WidgetState(server, chief = "Alfred"))
        assertFalse(keep.account(server, blocked = false))
        assertTrue(keep.account(server, blocked = true))
        assertNull(keep.read())
    }
}
