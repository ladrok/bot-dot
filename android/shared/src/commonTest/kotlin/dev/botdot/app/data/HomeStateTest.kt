package dev.botdot.app.data

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest

/**
 * Home on both phones (HomeState, ADR 376): "Waiting on me", a key that says Needs you opening what waits, a group's key
 * with its members' turns, the catch-up line, a key dropped in its place, and Home following the Store and what the
 * phone keeps ([homeStates]).
 */
class HomeStateTest {
    private fun bot(id: String, name: String, more: String = "") =
        Api.JSON.decodeFromString(Bot.serializer(), """{"id":"$id","name":"$name"$more}""")
    private fun group(id: String, name: String, more: String = "") =
        Group.list("""[{"id":"$id","name":"$name","members":["a","b"]$more}]""").single()

    private fun home(
        bots: List<Bot>, groups: List<Group> = emptyList(), waiting: List<Waiting> = emptyList(), waitingOnly: Boolean = false,
        turns: Map<String, TurnLine> = emptyMap(), catchUp: CatchUpLine? = null, kept: CatchUp.Kept = CatchUp.Kept(),
    ) = HomeState(bots, groups, emptyList(), null, null, waiting, emptyMap(), null, signInNeeded = false, chiefName = "", chiefUnread = 0, chiefBusy = false,
        folded = emptySet(), projects = emptyList(), turnLines = turns, catchUpLine = catchUp, kept = kept, waitingOnly = waitingOnly)

    private val pinned = bot("p", "Pip", ""","pinned":1""")
    private val asking = bot("a", "Ada", ""","group":"Work","asks":{"text":"Which one?","runId":"r7"}""")
    private val unread = bot("u", "Una", ""","group":"Work","unread":2""")
    private val quiet = bot("q", "Quin", ""","group":"Work"""")
    private val carded = bot("c", "Cy", ""","group":"Home"""")

    private fun key(s: HomeState, id: String) = s.keypad.flatMap { it.keys }.single { it.id == id }

    @Test fun waitingOnMeKeepsWhatWaitsAndPinnedWhole() {
        val bots = listOf(pinned, asking, unread, quiet, carded)
        val waiting = listOf(Waiting(null, "Cy wants a login", bot = "c"))
        val all = home(bots, waiting = waiting)
        assertEquals(3, all.waitingCount, "the one that asks, the unread one and the one a card waits for")
        assertEquals(listOf("p", "c", "a", "q", "u"), all.sections.flatMap { p -> p.keys.map { it.id } })
        val only = home(bots, waiting = waiting, waitingOnly = true)
        assertEquals(listOf("p", "c", "a", "u"), only.sections.flatMap { p -> p.keys.map { it.id } }, "Pinned stays whole; Quin waits for nothing")
        assertFalse(only.nothingWaits)
        val none = home(listOf(pinned, quiet), waitingOnly = true)
        assertTrue(none.nothingWaits, "only Pinned is left: it says nothing waits")
        assertFalse(home(listOf(pinned, quiet)).nothingWaits, "with All it says nothing")
    }

    @Test fun aKeyThatSaysNeedsYouOpensWhatWaits() {
        val s = home(listOf(asking, unread, carded), waiting = listOf(Waiting(null, "Cy wants a login", bot = "c")))
        assertEquals(Keypad.Wait.Question(false, "a", "r7"), s.opens(key(s, "a")), "the question, at its reply")
        assertEquals(Keypad.Wait.Card(Keypad.Place.BOT, "c"), s.opens(key(s, "c")), "the card, at the end of its chat")
        assertNull(s.opens(key(s, "u")), "unread is not Needs you: its own chat")
        val g = home(listOf(bot("a", "Ada"), bot("b", "Bo")), groups = listOf(group("g1", "Dev", ""","asks":{"botId":"a","text":"Ship it?","runId":"r9"}""")))
        assertEquals(Keypad.Wait.Question(true, "g1", "r9"), g.opens(key(g, "group:g1")))
    }

    @Test fun aGroupsKeySaysWhoWorksAndWhatAndAsks() {
        val bots = listOf(bot("a", "Ada"), bot("b", "Bo"))
        val working = home(bots, groups = listOf(group("g1", "Dev", ""","working":["a"]""")), turns = mapOf("run1" to TurnLine("g1", "a", "Reading the diff")))
        val k = key(working, "group:g1")
        assertEquals(Keypad.StatusKind.WORKING, working.status(k).kind)
        assertEquals("Ada: Reading the diff…", working.keyState(k))
        val asks = home(bots, groups = listOf(group("g1", "Dev", ""","asks":{"botId":"b","text":"Ship it?"}""")))
        val ka = key(asks, "group:g1")
        assertEquals(Keypad.StatusKind.NEEDS, asks.status(ka).kind)
        assertTrue(asks.waits(ka))
        assertEquals(asks.status(ka).text, asks.keyState(ka), "not working: its status's words")
    }

    @Test fun aWorkingBotsKeySaysWhatItDoes() {
        val b = bot("w", "Wes", ""","running":true""")
        val s = HomeState(listOf(b), emptyList(), emptyList(), null, null, emptyList(), mapOf("bot:w" to "Reading mail"), null, signInNeeded = false, chiefName = "", chiefUnread = 0,
            chiefBusy = false, folded = emptySet(), projects = emptyList(), turnLines = emptyMap(), catchUpLine = null, kept = CatchUp.Kept(), waitingOnly = false)
        val k = key(s, "w")
        assertEquals(Keypad.StatusKind.WORKING, s.status(k).kind)
        assertEquals(s.keyLine(k), s.keyState(k))
        assertTrue(s.keyState(k).isNotBlank())
    }

    @Test fun theCatchUpLineShowsWhileItIsOnAndLeadsToWhatItPointsTo() {
        val line = CatchUpLine("k1", "Ada finished the report", CatchUpTarget("bot", "a"))
        val bots = listOf(asking)
        assertNull(home(bots, catchUp = line).catchUp, "off: not shown")
        val on = home(bots, catchUp = line, kept = CatchUp.Kept(front = 1, on = true))
        assertEquals(line, on.catchUp)
        assertEquals(CatchUp.Opened.Bot("a"), on.catchUpOpens(line))
        assertNull(home(bots, catchUp = line, kept = CatchUp.Kept(front = 1, on = true, done = "k1")).catchUp, "opened already")
        assertEquals(CatchUp.Opened.Chief, on.catchUpOpens(CatchUpLine("k2", "x", CatchUpTarget("bot", "gone"))), "a bot that is gone: the Chief")
        assertEquals(CatchUp.Opened.Needs, on.catchUpOpens(CatchUpLine("k3", "x", CatchUpTarget("needs"))))
    }

    @Test fun aKeyDroppedOnAnotherPageTakesItsPlaceThere() {
        val s = home(listOf(pinned, asking, unread, carded))
        val home = s.sections.indexOfFirst { it.name == "Home" }
        assertEquals(ListLayout.Place.In("Home", 1), s.drop(key(s, "a"), home, 0))
        assertEquals(ListLayout.Place.Pinned(2), s.drop(key(s, "a"), 0, null), "on Pinned's keys: last there")
    }

    @Test fun aHardwareKeyboardsDigitsOpenTheKeysAsAndroidsDo() {
        val bots = listOf(pinned, asking, unread, quiet, carded)
        val s = home(bots)
        assertEquals(listOf("p", "c", "a", "q", "u"), s.digits.values.map { it.id }, "1 to 5 in reading order")
        assertEquals(3, s.digitOf(key(s, "a")))
        assertEquals(Keypad.Action.Open(3), s.press("3", ctrl = false, typing = false, searching = false))
        assertEquals(Keypad.Action.None, s.press("6", ctrl = false, typing = false, searching = false), "no key has 6")
        assertEquals(Keypad.Action.None, s.press("3", ctrl = false, typing = true, searching = false), "a text field keeps it")
        assertEquals(Keypad.Action.None, s.press("3", ctrl = false, typing = false, searching = true), "the search's results stand in the keys' place")
        assertEquals(Keypad.Action.Chief, s.press("Escape", ctrl = false, typing = true, searching = true))
        assertEquals(Keypad.Action.Search, s.press("K", ctrl = true, typing = true, searching = false))
        assertEquals(Keypad.Action.None, s.press("K", ctrl = false, typing = false, searching = false))
        val waiting = listOf(Waiting(null, "Cy wants a login", bot = "c"))
        val only = home(bots, waiting = waiting, waitingOnly = true)
        assertEquals(s.digits.values.map { it.id }, only.digits.values.map { it.id }, "Waiting on me counts every page, as Android's list")
        val folded = HomeState(bots, emptyList(), emptyList(), null, null, emptyList(), emptyMap(), null, signInNeeded = false, chiefName = "", chiefUnread = 0, chiefBusy = false,
            folded = setOf("Work"), projects = emptyList(), turnLines = emptyMap(), catchUpLine = null, kept = CatchUp.Kept(), waitingOnly = false)
        assertEquals(listOf("p", "c"), folded.digits.values.map { it.id }, "a folded page's keys get none")
        assertEquals(0, folded.digitOf(key(folded, "a")))
    }

    @Test fun theOpenChatsRowStaysWhileOnlyWhatWaitsIsShown() {
        // The owner opened Una's chat from the list beside it: that read its replies, and nothing waits any more.
        val read = home(listOf(pinned, bot("u", "Una", ""","group":"Work""""), quiet), waitingOnly = true)
        assertEquals(listOf("p"), read.sections.flatMap { p -> p.keys.map { it.id } }, "no chat beside the list: Una's key is gone")
        assertEquals(listOf("p", "u"), read.sections("u").flatMap { p -> p.keys.map { it.id } }, "the open chat's row stays")
        assertTrue(read.nothingWaits)
        assertFalse(read.nothingWaits("u"), "it still shows a row, so it does not say that nothing waits")
        assertTrue(read.nothingWaits("p"), "a pinned one is always there")
        val g = home(listOf(bot("a", "Ada"), bot("b", "Bo")), groups = listOf(group("g1", "Dev")), waitingOnly = true)
        assertEquals(listOf("group:g1"), g.sections("group:g1").flatMap { p -> p.keys.map { it.id } }, "a group's too, by its row")
        assertEquals(3, home(listOf(pinned, asking, quiet)).sections("a").sumOf { it.keys.size }, "with All every key is there anyway")
    }

    @Test fun homeFollowsTheStoreAndWhatThePhoneKeeps() = runTest {
        val store = Store(backgroundScope, MutableStateFlow(null))
        runCurrent()
        store.bots.set(listOf(asking, unread, quiet))
        assertEquals(3, homeNow(store).keypad.sumOf { it.keys.size }, "what the Store holds is there in the first frame")
        val kept = MutableStateFlow(HomeKept())
        var now: HomeState? = null
        backgroundScope.launch { homeStates(store, kept).collect { now = it } }
        runCurrent()
        assertEquals(listOf("a", "q", "u"), now!!.sections.flatMap { p -> p.keys.map { it.id } })
        assertEquals(2, now!!.waitingCount, "a bot's own question and unread replies wait")
        kept.value = HomeKept(folded = setOf("Work"), waitingOnly = true, tab = HomeTab.ACTIVITY)
        runCurrent()
        assertEquals(listOf("a", "u"), now!!.sections.flatMap { p -> p.keys.map { it.id } })
        assertTrue(now!!.isFolded("Work"))
        assertEquals(HomeTab.ACTIVITY, now!!.homeTab)
        store.bots.set(listOf(quiet))
        store.chief.set(ChiefOverview(unread = 2, busy = true))
        runCurrent()
        assertEquals(2, now!!.chiefUnread)
        assertTrue(now!!.chiefBusy)
        assertEquals(0, now!!.waitingCount)
    }
}
