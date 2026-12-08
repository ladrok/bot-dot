package dev.botdot.app.ui

import dev.botdot.app.data.Keypad
import dev.botdot.app.data.without
import dev.botdot.app.data.ListLayout
import dev.botdot.app.data.Bot
import dev.botdot.app.data.Company
import dev.botdot.app.data.CompanyTeam
import dev.botdot.app.data.Group
import dev.botdot.app.data.Waiting
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The keypad of a wide window (#494, #496): its pages, cut from the list's own order, and what a key of a hardware
 * keyboard does on it. The cases are the spec's, the same as the web page's.
 */
class KeypadTest {
    private fun bot(id: String, category: String = "", order: Int = 0, pinned: Int = 0, hotkey: Int? = null) = Bot(id = id, name = id.replaceFirstChar { it.uppercase() }, group = category, order = order, pinned = pinned, hotkey = hotkey)
    private fun group(id: String, category: String = "", order: Int = 0, pinned: Int = 0) =
        Group.list("""[{"id":"$id","name":"${id.uppercase()}","members":["a","b"],"category":"$category","order":$order,"pinned":$pinned}]""").single()

    /** Each page as its name, then its keys: a bot's id, or a group's row. */
    private fun read(pages: List<Keypad.Page>) = pages.map { p -> "${p.name}: ${p.keys.joinToString(" ") { it.id }}" }

    // Pages

    @Test fun withNoCategoryEveryBotIsOnOnePageCalledOther() {
        val pages = Keypad.pages(listOf(bot("cook"), bot("ann")), emptyList())
        assertEquals(listOf("Other: ann cook"), read(pages))
        assertEquals(Keypad.Kind.OTHER, pages.single().kind)
    }

    @Test fun thePinnedBotsThenThePinnedGroupsAreTheFirstPage() {
        val pages = Keypad.pages(
            listOf(bot("news", pinned = 2), bot("fleet", pinned = 1), bot("cook", "Home")),
            listOf(group("dev", pinned = 2), group("ops", pinned = 1), group("kitchen", "Home")),
        )
        assertEquals(listOf("Pinned: fleet news group:ops group:dev", "Home: cook group:kitchen"), read(pages))
        assertEquals(listOf(Keypad.Kind.PINNED, Keypad.Kind.CATEGORY), pages.map { it.kind })
    }

    @Test fun withOneOrderThePinnedPageHoldsBotsAndGroupsByTheirPlace() {
        val pages = Keypad.pages(
            listOf(bot("news", pinned = 3), bot("fleet", pinned = 1), bot("cook", "Home")),
            listOf(group("dev", pinned = 4), group("ops", pinned = 2), group("kitchen", "Home")),
            shared = true,
        )
        assertEquals(listOf("Pinned: fleet group:ops news group:dev", "Home: cook group:kitchen"), read(pages))
        assertEquals(listOf(true, false), pages.map { it.shared })
    }

    @Test fun eachCategoryIsAPageFromAToZAndOtherIsLast() {
        val pages = Keypad.pages(listOf(bot("loose"), bot("coder", "work"), bot("cook", "Home"), bot("saver", "Money")), emptyList())
        assertEquals(listOf("Home: cook", "Money: saver", "work: coder", "Other: loose"), read(pages))
        assertEquals(listOf(Keypad.Kind.CATEGORY, Keypad.Kind.CATEGORY, Keypad.Kind.CATEGORY, Keypad.Kind.OTHER), pages.map { it.kind })
    }

    @Test fun botsInTheirOrderAndThoseNeverPlacedAfterThemFromAToZ() {
        val pages = Keypad.pages(listOf(bot("zed", "Home"), bot("cook", "Home", order = 2), bot("ann", "Home"), bot("lights", "Home", order = 1)), emptyList())
        assertEquals(listOf("Home: lights cook ann zed"), read(pages))
    }

    @Test fun aCategorysGroupsStandAfterItsBots() {
        val pages = Keypad.pages(listOf(bot("cook", "Home", order = 1), bot("lights", "Home", order = 2)),
            listOf(group("evening", "Home", order = 2), group("dinner", "Home", order = 1), group("budget", "Money")))
        assertEquals(listOf("Home: cook lights group:dinner group:evening", "Money: group:budget"), read(pages))
    }

    @Test fun aPageWithNoKeyIsLeftOut() {
        // Nothing pinned: no Pinned page. A category whose bots are all pinned: no page for it.
        assertEquals(listOf("Home: cook"), read(Keypad.pages(listOf(bot("cook", "Home")), emptyList())))
        assertEquals(listOf("Pinned: fleet", "Home: cook"), read(Keypad.pages(listOf(bot("fleet", "Ops", pinned = 1), bot("cook", "Home")), emptyList())))
        assertEquals(emptyList<String>(), read(Keypad.pages(emptyList(), emptyList())))
    }

    @Test fun aPageKeepsAllItsKeysPastNine() {
        val bots = (1..11).map { bot("b%02d".format(it), "Home", order = it) }
        val page = Keypad.pages(bots, listOf(group("crew", "Home"))).single()
        assertEquals(bots.map { it.id } + "group:crew", page.keys.map { it.id })
    }

    // Keys

    private fun press(key: String, ctrl: Boolean = false, shift: Boolean = false, alt: Boolean = false, meta: Boolean = false) = Keypad.Press(key, ctrl, shift, alt, meta)
    private fun on(p: Keypad.Press, typing: Boolean = false, keys: Int = 9) = Keypad.action(p, typing, (1..keys).toSet())

    @Test fun aDigitOpensTheKeyWithItsNumber() {
        for (n in 1..9) assertEquals(Keypad.Action.Open(n), on(press("$n")))
    }

    @Test fun aDigitTypedIntoAFieldStaysThere() {
        for (n in 1..9) assertEquals(Keypad.Action.None, on(press("$n"), typing = true))
    }

    @Test fun aDigitPastTheKeysOfAllThePagesDoesNothing() {
        assertEquals(Keypad.Action.Open(4), on(press("4"), keys = 4))
        assertEquals(Keypad.Action.None, on(press("5"), keys = 4))
        assertEquals(Keypad.Action.None, on(press("1"), keys = 0))
    }

    @Test fun aDigitOpensOnlyWhereAKeyHasIt() {
        assertEquals(Keypad.Action.Open(7), Keypad.action(press("7"), typing = false, digits = setOf(2, 7)))
        assertEquals(Keypad.Action.None, Keypad.action(press("3"), typing = false, digits = setOf(2, 7)))
    }

    // Digits (#366): a bot's own hotkey, else the free digits by place

    /** Each digit with the id of the key it opens. */
    private fun read(digits: Map<Int, Keypad.Key>) = digits.map { (d, k) -> "$d ${k.id}" }

    @Test fun withNoHotkeyTheFirstNineShownKeysGetOneToNine() {
        val pages = Keypad.pages((1..11).map { bot("b${it.toString().padStart(2, '0')}") }, emptyList())
        val digits = Keypad.digits(pages, Keypad.shownKeys(pages, emptySet()))
        assertEquals((1..9).map { "$it b${it.toString().padStart(2, '0')}" }, read(digits))
        assertEquals(0, Keypad.digitOf(digits, pages.single().keys[9]))
    }

    @Test fun aBotsOwnHotkeyIsItsAndTheFreeDigitsGoToTheRestGroupsToo() {
        val pages = Keypad.pages(listOf(bot("a", order = 1), bot("b", order = 2, hotkey = 1), bot("c", order = 3), bot("d", order = 4, hotkey = 3)), listOf(group("g")))
        val digits = Keypad.digits(pages, Keypad.shownKeys(pages, emptySet()))
        assertEquals(listOf("1 b", "2 a", "3 d", "4 c", "5 group:g"), read(digits))
    }

    @Test fun aHotkeyWorksFromAFoldedPageWhoseKeysTakeNoFreeDigit() {
        val pages = Keypad.pages(listOf(bot("news", pinned = 1), bot("cook", "Home", hotkey = 2), bot("lights", "Home")), emptyList())
        val digits = Keypad.digits(pages, Keypad.shownKeys(pages, setOf("Home")))
        assertEquals(listOf("1 news", "2 cook"), read(digits))
    }

    @Test fun aDigitWithAModifierDoesNothing() {
        assertEquals(Keypad.Action.None, on(press("2", ctrl = true)))
        assertEquals(Keypad.Action.None, on(press("2", shift = true)))
        assertEquals(Keypad.Action.None, on(press("2", alt = true)))
        assertEquals(Keypad.Action.None, on(press("2", meta = true)))
    }

    @Test fun tabIsLeftAloneEveryPageIsOnScreen() {
        assertEquals(Keypad.Action.None, on(press("Tab")))
        assertEquals(Keypad.Action.None, on(press("Tab", shift = true)))
        assertEquals(Keypad.Action.None, on(press("Tab"), typing = true))
    }

    @Test fun escapeBringsTheChiefBackAlsoFromAField() {
        assertEquals(Keypad.Action.Chief, on(press("Escape")))
        assertEquals(Keypad.Action.Chief, on(press("Escape"), typing = true))
    }

    @Test fun ctrlKSearchesAlsoFromAField() {
        assertEquals(Keypad.Action.Search, on(press("K", ctrl = true)))
        assertEquals(Keypad.Action.Search, on(press("K", ctrl = true), typing = true))
        assertEquals("a plain K is a letter", Keypad.Action.None, on(press("K")))
    }

    // Moves (#499): where a dragged key lands, the same cases as the web page's

    private val movePages = Keypad.pages(
        listOf(bot("news", "Work", pinned = 1), bot("lights", pinned = 2), bot("garden", "Home", order = 1), bot("mail", "Home", order = 2), bot("cook", "Home", order = 3), bot("notes")),
        listOf(group("evening", pinned = 1), group("kitchen", "Home", order = 1), group("porch", "Home", order = 2)),
    )
    /** Drags the key [id] and drops it on the page [to]: on its key at [at], or on its heading (no [at]). */
    private fun move(id: String, to: Int, at: Int? = null) = Keypad.move(movePages, movePages.flatMap { it.keys }.single { it.id == id }, to, at)
    private fun pinned(at: Int) = ListLayout.Place.Pinned(at)
    private fun inside(category: String, at: Int) = ListLayout.Place.In(category, at)

    @Test fun thePagesTheMovesStartFrom() {
        assertEquals(listOf("Pinned: news lights group:evening", "Home: garden mail cook group:kitchen group:porch", "Other: notes"), read(movePages))
    }

    @Test fun aKeyDroppedOnAnotherKeyOfItsPageTakesItsPlaceAmongItsOwnKind() {
        assertEquals(inside("Home", 1), move("cook", 1, 0))
        assertEquals(inside("Home", 3), move("garden", 1, 2))
        assertEquals(inside("Home", 2), move("garden", 1, 1))
        assertEquals("a group onto the first group", inside("Home", 1), move("group:porch", 1, 3))
        assertEquals(pinned(1), move("lights", 0, 0))
        assertEquals(pinned(2), move("news", 0, 1))
    }

    @Test fun botsStayBeforeGroupsOnAPage() {
        assertEquals("a bot onto a group: the last bot", inside("Home", 3), move("garden", 1, 4))
        assertEquals("a group onto a bot: the first group", inside("Home", 1), move("group:porch", 1, 0))
        assertEquals(pinned(2), move("news", 0, 2))
    }

    @Test fun aKeyDroppedWhereItIsOrOnItsOwnHeadingWhenLastThereDoesNotMove() {
        assertNull(move("mail", 1, 1))
        assertNull(move("group:kitchen", 1, 3))
        assertNull(move("lights", 0, 1))
        assertNull("the last bot of its page", move("cook", 1))
        assertNull(move("group:evening", 0))
        assertNull(move("lights", 0, 2))
    }

    @Test fun onItsOwnPagesHeadingAKeyGoesLastThere() {
        assertEquals(inside("Home", 3), move("mail", 1))
        assertEquals(inside("Home", 2), move("group:kitchen", 1))
        assertEquals(pinned(2), move("news", 0))
    }

    @Test fun onAnotherPagesHeadingAKeyGoesLastThere() {
        assertEquals("onto Pinned: pinned last", pinned(3), move("mail", 0))
        assertEquals("a group: last of the pinned groups", pinned(2), move("group:kitchen", 0))
        assertEquals(inside("Home", 4), move("notes", 1))
        assertEquals("a pinned group to a category", inside("Home", 3), move("group:evening", 1))
        assertEquals("a pinned bot onto Other", inside("", 2), move("lights", 2))
        assertEquals(inside("", 2), move("cook", 2))
    }

    @Test fun aKeyDroppedOnAKeyOfAnotherPageTakesItsPlaceThere() {
        assertEquals(inside("Home", 2), move("notes", 1, 1))
        assertEquals(pinned(1), move("mail", 0, 0))
    }

    @Test fun aKeyOnNoPageOrAPageThatIsNotThereMovesNothing() {
        assertNull(Keypad.move(movePages, Keypad.Key.OfBot(bot("ghost", "Home")), 1))
        assertNull(Keypad.move(movePages, movePages[1].keys[0], 7))
    }

    // Moves on a Pinned page of one order (#276): a group before a bot, a bot after a group

    private val sharedPages = Keypad.pages(
        listOf(bot("news", "Work", pinned = 1), bot("lights", pinned = 2), bot("garden", "Home", order = 1), bot("mail", "Home", order = 2)),
        listOf(group("evening", pinned = 3), group("kitchen", "Home", order = 1)),
        shared = true,
    )
    private fun sharedMove(id: String, to: Int, at: Int? = null) = Keypad.move(sharedPages, sharedPages.flatMap { it.keys }.single { it.id == id }, to, at)

    @Test fun onAPinnedPageOfOneOrderAKeyLandsWhereItIsDropped() {
        assertEquals(listOf("Pinned: news lights group:evening", "Home: garden mail group:kitchen"), read(sharedPages))
        assertEquals("a group onto the first bot: first", pinned(1), sharedMove("group:evening", 0, 0))
        assertEquals("a group between two bots", pinned(2), sharedMove("group:evening", 0, 1))
        assertEquals("a bot onto the group after it: below it", pinned(3), sharedMove("news", 0, 2))
        assertEquals("a group from a category, between two bots", pinned(2), sharedMove("group:kitchen", 0, 1))
        assertEquals("on the Pinned heading: last of them all", pinned(4), sharedMove("group:kitchen", 0))
        assertEquals("a bot from a category, onto a group: before it", pinned(3), sharedMove("mail", 0, 2))
        assertNull("onto its own key", sharedMove("lights", 0, 1))
        assertNull("the last one, on its own heading", sharedMove("group:evening", 0))
        // In a category the bots still stand before the groups.
        assertEquals(inside("Home", 1), sharedMove("mail", 1, 0))
        assertEquals("a pinned group onto a bot there: the first group", inside("Home", 1), sharedMove("group:evening", 1, 0))
    }

    // The update a move sends: the list's drag's (ListLayout.change), for a bot and for a group

    @Test fun aMoveSendsTheListsUpdate() {
        assertEquals("""{"pinned":3}""", ListLayout.change(pinned(3), group = false, pinned = false).toString())
        assertEquals("""{"pinned":2}""", ListLayout.change(pinned(2), group = true, pinned = true).toString())
        assertEquals("""{"group":"Home","order":2}""", ListLayout.change(inside("Home", 2), group = false, pinned = false).toString())
        assertEquals("""{"category":"","order":1}""", ListLayout.change(inside("", 1), group = true, pinned = false).toString())
        assertEquals("out of the pinned ones: unpinned too", """{"group":"Home","order":4,"pinned":0}""", ListLayout.change(inside("Home", 4), group = false, pinned = true).toString())
        assertEquals("""{"category":"Home","order":3,"pinned":0}""", ListLayout.change(inside("Home", 3), group = true, pinned = true).toString())
    }

    // Folding a page (#171): with the list's folded categories, "" for Other; Pinned never folds

    @Test fun aFoldedCategoryOrOtherShowsNoKeyAndTheDigitsCountOnlyTheKeysShown() {
        val pages = Keypad.pages(listOf(bot("news", pinned = 1), bot("cook", "Home"), bot("lights", "Home"), bot("saver", "Money"), bot("loose")), emptyList())
        assertEquals(listOf(null, "Home", "Money", ""), pages.map(Keypad::foldName))
        assertEquals(listOf(false, true, false, true), pages.map { Keypad.isFolded(it, setOf("Home", "")) })
        assertEquals(listOf("news", "saver"), Keypad.shownKeys(pages, setOf("Home", "")).map { it.id })
        assertEquals(listOf("news", "cook", "lights", "saver", "loose"), Keypad.shownKeys(pages, emptySet()).map { it.id })
        assertEquals("a category named Pinned is not the Pinned page", false, Keypad.isFolded(pages[0], setOf("Pinned")))
    }

    @Test fun aKeyDroppedOnAFoldedPagesHeadingGoesLastThere() {
        val pages = Keypad.pages(listOf(bot("cook", "Home", order = 1), bot("lights", "Home", order = 2), bot("saver", "Money")), emptyList())
        assertEquals(inside("Home", 3), Keypad.move(pages, pages[1].keys.single(), to = 0))
    }

    // Width

    @Test fun aListAndOneMainPanelAreTheHomeFrom840AndTheListBesideTheChatFrom600() {
        assertEquals(Keypad.Home.PHONE, Keypad.home(599))
        assertEquals(Keypad.Home.LIST, Keypad.home(600))
        assertEquals(Keypad.Home.LIST, Keypad.home(839))
        assertEquals(Keypad.Home.PANEL, Keypad.home(840))
    }

    // A key's status words are muted, its colour in the dot; only Needs you keeps colour and weight (#724)
    @Test fun onlyNeedsYouIsLoud() {
        assertEquals(listOf(Keypad.StatusKind.NEEDS), Keypad.StatusKind.values().filter { Keypad.loud(it) })
    }

    // A key's status (#397): the web page's cases (test/keypad.test.js)

    @Test fun aKeysStatusIsWorkingThenNeedsYouThenUnreadThenWhatItsLastRunDid() {
        assertEquals(Keypad.Status(Keypad.StatusKind.WORKING, "Working"), Keypad.status(running = true, needs = true, unread = 3, last = "error"))
        assertEquals(Keypad.Status(Keypad.StatusKind.WORKING, "Working"), Keypad.status(running = true, runs = 1))
        assertEquals(Keypad.Status(Keypad.StatusKind.WORKING, "Working ×2"), Keypad.status(running = true, runs = 2))
        assertEquals(Keypad.Status(Keypad.StatusKind.DONE, "Done"), Keypad.status(runs = 2, last = "success"))
        assertEquals(Keypad.Status(Keypad.StatusKind.NEEDS, "Needs you"), Keypad.status(needs = true, unread = 3))
        assertEquals(Keypad.Status(Keypad.StatusKind.UNREAD, "2 unread"), Keypad.status(unread = 2, last = "success"))
        assertEquals(Keypad.Status(Keypad.StatusKind.DONE, "Done"), Keypad.status(last = "success"))
        assertEquals(Keypad.Status(Keypad.StatusKind.FAILED, "Couldn't finish"), Keypad.status(last = "error"))
        assertEquals(Keypad.Status(Keypad.StatusKind.FAILED, "Couldn't finish"), Keypad.status(last = "interrupted"))
        assertEquals("the owner stopped it", Keypad.Status(Keypad.StatusKind.IDLE, "Idle"), Keypad.status(last = "stopped"))
        assertEquals(Keypad.Status(Keypad.StatusKind.IDLE, "Idle"), Keypad.status())
    }

    // A bot with a job that will run says Watching where it would say Idle (ADR 187)
    @Test fun aBotWithAJobSaysWatching() {
        assertEquals(Keypad.Status(Keypad.StatusKind.IDLE, "Watching, last 07:12"), Keypad.status(watching = true, last = "success", seen = true, lastTime = "07:12"))
        assertEquals(Keypad.Status(Keypad.StatusKind.IDLE, "Watching"), Keypad.status(watching = true))
        assertEquals("an unseen result comes first", Keypad.Status(Keypad.StatusKind.DONE, "Done"), Keypad.status(watching = true, last = "success"))
        assertEquals(Keypad.Status(Keypad.StatusKind.FAILED, "Couldn't finish"), Keypad.status(watching = true, last = "error"))
    }

    @Test fun aFinishedRunTheOwnerHasSeenSaysIdle() {
        assertEquals(Keypad.Status(Keypad.StatusKind.IDLE, "Idle"), Keypad.status(last = "success", seen = true))
        assertEquals(Keypad.Status(Keypad.StatusKind.FAILED, "Couldn't finish"), Keypad.status(last = "error", seen = true))
        assertEquals("Needs you stays until the owner acts", Keypad.Status(Keypad.StatusKind.NEEDS, "Needs you"), Keypad.status(needs = true, last = "success", seen = true))
        assertEquals(Keypad.Status(Keypad.StatusKind.UNREAD, "1 unread"), Keypad.status(unread = 1, last = "success", seen = true))
        assertEquals(Keypad.Status(Keypad.StatusKind.WORKING, "Working"), Keypad.status(running = true, last = "success", seen = true))
    }

    @Test fun seenWhenTheChatWasReadAtOrAfterTheRunEnded() {
        assertTrue(Keypad.seen("2026-11-03T08:00:01.000Z", "2026-11-03T08:00:00.000Z"))
        assertTrue(Keypad.seen("2026-11-03T08:00:00.000Z", "2026-11-03T08:00:00.000Z"))
        assertFalse("a run that ended after the last read: Done", Keypad.seen("2026-11-03T07:59:59.000Z", "2026-11-03T08:00:00.000Z"))
        assertFalse("a server without readAt", Keypad.seen(null, "2026-11-03T08:00:00.000Z"))
        assertFalse(Keypad.seen("2026-11-03T08:00:00.000Z", null))
    }

    @Test fun howLongARunHasBeenGoing() {
        assertEquals("<1 min", Keypad.since(0))
        assertEquals("<1 min", Keypad.since(-5_000))
        assertEquals("<1 min", Keypad.since(59_999))
        assertEquals("2 min", Keypad.since(125_000))
        assertEquals("1 h", Keypad.since(3_600_000))
        assertEquals("1 h 5 min", Keypad.since(3_900_000))
    }

    // Waiting on me (#2074), as the web page's

    @Test fun aKeyWaitsOnTheOwnerWhileItAsksOrHasACardOrUnreadReplies() {
        assertTrue(Keypad.waits(needs = true))
        assertTrue(Keypad.waits(unread = 2))
        assertFalse(Keypad.waits())
    }

    @Test fun onlyKeepsTheKeysAskedForInTheirOrderAndDropsAPageLeftEmptyButPinnedStaysWhole() {
        val pages = Keypad.pages(listOf(bot("a", "Work"), bot("b", "Work"), bot("c", "Home"), bot("d", pinned = 1), bot("e", pinned = 2)), listOf(group("ops", "Work")))
        val kept = setOf("b", "group:ops")
        assertEquals(listOf("Pinned: d e", "Work: b group:ops"), read(Keypad.only(pages) { it.id in kept }))
        assertEquals(listOf("Pinned: d e", "Home: c", "Work: a b group:ops"), read(pages))
        assertEquals(listOf("Pinned: d e"), read(Keypad.only(pages) { false }))
        assertEquals(emptyList<Keypad.Page>(), Keypad.only(Keypad.pages(listOf(bot("a", "Work")), emptyList())) { false })
    }

    @Test fun nothingWaitsWhenNoneWaitsAndOnlyPinnedIsShown() {
        val pages = Keypad.pages(listOf(bot("a", "Work"), bot("d", pinned = 1)), emptyList())
        val pinnedOnly = Keypad.only(pages) { false }
        assertTrue(Keypad.nothingWaits(pinnedOnly, waiting = 0))
        assertTrue(Keypad.nothingWaits(emptyList(), waiting = 0))
        assertFalse("a pinned bot that waits", Keypad.nothingWaits(pinnedOnly, waiting = 1))
        assertFalse("the open chat shown in its category", Keypad.nothingWaits(pages, waiting = 0))
    }

    // Where a key that says Needs you leads, as the web page's keypad.js, waitTarget

    private val project = Company(id = "p1", teams = listOf(CompanyTeam(id = "t1", bots = listOf("infra", "reviewer", "coder"), lead = "infra")))
    private fun team(asks: String? = null) = Group.list("""[{"id":"g-dev","name":"Qwotz Dev","members":["infra","reviewer","coder"],"team":"t1"${asks?.let { ""","asks":$it""" } ?: ""}}]""").single()
    private fun lead(k: Keypad.Key, waiting: List<Waiting> = emptyList(), asking: Map<String, String?> = emptyMap(), groups: List<Group> = listOf(team())) =
        Keypad.waitTarget(k, waiting, asking, groups, listOf(project))
    private val reviewer = Keypad.Key.OfBot(bot("reviewer"))

    @Test fun aBotThatAsksLeadsToItsQuestionInItsChat() {
        assertEquals(Keypad.Wait.Question(false, "reviewer", "run-7"), lead(reviewer, asking = mapOf("reviewer" to "run-7")))
        // A server that sends no run: its chat only.
        assertEquals(Keypad.Wait.Question(false, "reviewer", null), lead(reviewer, asking = mapOf("reviewer" to null)))
    }

    @Test fun aBotWithACardLeadsToTheChatTheCardStandsIn() {
        assertEquals(Keypad.Wait.Card(Keypad.Place.BOT, "reviewer"), lead(reviewer, waiting = listOf(Waiting(null, "", bot = "reviewer"))))
        assertEquals("a card asked in a group stands in that group only", Keypad.Wait.Card(Keypad.Place.GROUP, "g-dev"), lead(reviewer, waiting = listOf(Waiting(null, "", bot = "reviewer", group = "g-dev"))))
        assertEquals("one the Chief asked, in the Chief's chat", Keypad.Wait.Card(Keypad.Place.CHIEF), lead(reviewer, waiting = listOf(Waiting(null, "", bot = "reviewer", chief = true))))
    }

    @Test fun theQuestionComesBeforeACardAndTheFirstCardBeforeTheOthers() {
        val cards = listOf(Waiting(null, "", bot = "reviewer", group = "g-dev"), Waiting(null, "", bot = "reviewer"))
        assertEquals(Keypad.Wait.Question(false, "reviewer", "r1"), lead(reviewer, cards, mapOf("reviewer" to "r1")))
        assertEquals(Keypad.Wait.Card(Keypad.Place.GROUP, "g-dev"), lead(reviewer, cards))
    }

    @Test fun aBotThatWaitsForNothingLeadsNowhere() {
        assertNull(lead(Keypad.Key.OfBot(bot("infra")), listOf(Waiting(null, "", bot = "coder")), mapOf("reviewer" to "r1")))
    }

    @Test fun aGroupLeadsToTheQuestionAMemberPutInItOrACardAskedInIt() {
        val asked = team("""{"botId":"infra","botName":"Infra Admin","text":"Ship it?","runId":"run-9"}""")
        assertEquals(Keypad.Wait.Question(true, "g-dev", "run-9"), lead(Keypad.Key.OfGroup(asked), groups = listOf(asked)))
        assertEquals(Keypad.Wait.Card(Keypad.Place.GROUP, "g-dev"), lead(Keypad.Key.OfGroup(team()), listOf(Waiting(null, "", bot = "coder", group = "g-dev"))))
    }

    @Test fun aTeamChatThatSaysNeedsYouForAMembersOwnQuestionLeadsToThatQuestionInItsChat() {
        // The report: Issue Reviewer asks in its own chat; its team's chat says Needs you, and nothing in the chat says why.
        val asking = mapOf("reviewer" to "run-3")
        assertEquals(Keypad.Wait.Question(false, "reviewer", "run-3"), lead(Keypad.Key.OfGroup(team()), asking = asking))
        assertEquals("the same rule says the group waits", setOf("g-dev"), dev.botdot.app.data.Spaces.teamKeysWaiting(listOf(project), emptyList(), listOf(team()), asking.keys.toList()))
    }

    @Test fun aTeamChatThatSaysNeedsYouForAMembersCardLeadsToTheCardWhereItStands() {
        assertEquals(Keypad.Wait.Card(Keypad.Place.BOT, "infra"), lead(Keypad.Key.OfGroup(team()), listOf(Waiting(null, "", bot = "infra"))))
    }

    @Test fun severalMembersWaitingLeadsToTheFirstAsTheTeamCountsThem() {
        val asking = mapOf("coder" to "r-c", "reviewer" to "r-r")
        assertEquals(Keypad.Wait.Question(false, "reviewer", "r-r"), lead(Keypad.Key.OfGroup(team()), listOf(Waiting(null, "", bot = "reviewer")), asking))
        assertEquals(Keypad.Wait.Question(false, "coder", "r-c"), lead(Keypad.Key.OfGroup(team()), asking = asking))
    }

    @Test fun aGroupThatIsNoTeamsChatOrWhoseTeamWaitsForNothingLeadsNowhere() {
        val plain = Group.list("""[{"id":"g-x","name":"X","members":["a","b"]}]""").single()
        assertNull(lead(Keypad.Key.OfGroup(plain), asking = mapOf("a" to "r"), groups = listOf(plain)))
        assertNull(lead(Keypad.Key.OfGroup(team())))
        assertNull(lead(Keypad.Key.OfGroup(team()), asking = mapOf("stranger" to "r")))
    }
}
