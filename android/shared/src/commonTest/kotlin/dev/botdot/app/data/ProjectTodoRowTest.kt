package dev.botdot.app.data

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * What a to-do row says (#1887, ADR 115, ADR 190): its one chip is the due day, late in words, a repeating item's too (the
 * repeat is a small mark beside it); "Working" only when its bot was started from this item today; "Sent" when it was and the
 * bot is not running; who added, edited and ticked it; the words that name what the controls act on; and whether adding the
 * item starts its bot, and when. The web page has the same rules (public/company-todo.js, test/company-todo-row.test.js).
 * A Wednesday is 2026-12-09.
 */
class ProjectTodoRowTest {
    private val now = "2026-12-09"
    private fun item(
        id: String = "t1", text: String = "Send the numbers", bot: String? = null, due: String? = null, repeat: Repeat? = null, by: String? = "you",
        done: Boolean = false, started: String? = null, textBy: String? = null, doneBy: String? = null, doneAt: String? = null,
    ) = Todo(id = id, text = text, bot = bot, due = due, repeat = repeat, by = by, done = done, started = started, textBy = textBy, doneBy = doneBy, doneAt = doneAt)

    private val idle = Bot("b1", "Demo")
    private val running = Bot("b1", "Demo", running = true)
    private fun chip(t: Todo, bot: Bot? = null) = ProjectTodo.chip(t, bot, now)

    // ---------- the chip ----------

    @Test fun anOpenItemWithADueDayShowsItAndLateInWords() {
        assertEquals(ProjectTodo.Chip.DUE, chip(item(due = now)))
        assertEquals(ProjectTodo.Chip.DUE, chip(item(due = "2026-12-10")))
        assertEquals(ProjectTodo.Chip.DUE, chip(item(due = "2027-01-02")))
        assertEquals(ProjectTodo.Chip.LATE, chip(item(due = "2026-12-02")))
        assertEquals("Late · 2 Dec", ProjectTodo.chipWords(ProjectTodo.Chip.LATE, item(due = "2026-12-02")) { "2 Dec" })
        assertEquals("2 Dec", ProjectTodo.chipWords(ProjectTodo.Chip.DUE, item(due = "2026-12-02")) { "2 Dec" })
    }

    @Test fun aRepeatingItemShowsItsDueDayAndItsLatenessLikeAnyOther() {
        val week = Repeat("week", days = listOf(3))
        assertEquals(ProjectTodo.Chip.LATE, chip(item(due = "2026-12-02", repeat = week)), "a week overdue: late, not the rhythm")
        assertEquals(ProjectTodo.Chip.DUE, chip(item(due = now, repeat = Repeat("day"))))
        assertEquals("Repeats Daily", ProjectTodo.repeatWords(Repeat("day")) { "x" })
        assertEquals("Repeats Mon, Wed", ProjectTodo.repeatWords(Repeat("week", days = listOf(1, 3))) { if (it == 1) "Mon" else "Wed" })
        assertTrue(ProjectTodo.repeats(item(repeat = week)))
        assertTrue(!ProjectTodo.repeats(item()))
    }

    @Test fun anItemWithoutADayHasNoChipAndADoneItemKeepsNoLateState() {
        assertNull(chip(item()))
        assertEquals(ProjectTodo.Chip.DUE, chip(item(done = true, due = "2026-12-02")))
        assertNull(chip(item(done = true)))
    }

    @Test fun workingOnlyWhenTheBotWasStartedFromThisItemToday() {
        val sent = item(bot = "b1", due = now, started = now)
        assertEquals(ProjectTodo.Chip.WORKING, chip(sent, running))
        assertEquals(ProjectTodo.Chip.DUE, chip(item(bot = "b1", due = now), running), "its bot runs something else: the day")
        assertEquals(ProjectTodo.Chip.LATE, chip(item(bot = "b1", due = "2026-12-02", repeat = Repeat("day")), running), "a repeat the bot does not work on: its lateness")
        assertEquals(ProjectTodo.Chip.WORKING, chip(item(bot = "b1", started = now), running), "undated, started today")
        assertNull(chip(item(bot = "b1", started = "2026-12-08"), running), "undated, started yesterday: the bot runs something else")
        assertEquals(ProjectTodo.Chip.LATE, chip(item(bot = "b1", due = "2026-12-08", started = "2026-12-08"), running), "started on a day before today")
        assertEquals(ProjectTodo.Chip.DUE, chip(item(bot = "b1", due = now, started = now, done = true), running), "a done item never works")
    }

    @Test fun sentWhenTheBotWasStartedFromThisItemTodayAndIsNotRunningNeverForWhatAnotherAdded() {
        assertEquals(ProjectTodo.Chip.SENT, chip(item(bot = "b1", due = now, started = now), idle))
        assertEquals(ProjectTodo.Chip.SENT, chip(item(bot = "b1", started = now), idle))
        assertEquals(ProjectTodo.Chip.DUE, chip(item(bot = "b1", due = now, started = now, by = "chief"), idle), "the Chief added it: nothing was sent")
        assertEquals(ProjectTodo.Chip.DUE, chip(item(bot = "b1", due = now, started = now, by = "b2"), idle), "a bot added it")
        assertEquals(ProjectTodo.Chip.LATE, chip(item(bot = "b1", due = "2026-12-02", started = "2026-12-02"), idle), "a day long past: its lateness, not Sent")
        assertEquals(ProjectTodo.Chip.DUE, chip(item(due = now, started = now)), "nobody to send it to")
        assertEquals("Sent", ProjectTodo.chipWords(ProjectTodo.Chip.SENT, item()) { it })
        assertEquals("Working", ProjectTodo.chipWords(ProjectTodo.Chip.WORKING, item()) { it })
    }

    @Test fun theBotsRowCarriesItsWordsForThePanel() {
        val c = Company(id = "c", todos = listOf(item(id = "a", bot = "b1", due = "2026-12-02", repeat = Repeat("day")), item(id = "b", due = now)))
        val rows = ProjectTodo.panel(c, listOf(running), "all", listOf(ProjectTodo.FEATURE)).rows
        assertEquals(listOf(true, false), rows.map { it.repeats })
        assertEquals(listOf("For Demo", "For you"), rows.map { it.forWords })
        assertEquals(listOf("Delete Send the numbers", "Delete Send the numbers"), rows.map { it.deleteWords })
    }

    // ---------- does adding it start its bot, and when ----------

    @Test fun withABotAndNoDayOrTodayOrEarlierItStartsNowALaterDayOnThatDayNoBotNever() {
        assertEquals(ProjectTodo.StartsBot.NOW, ProjectTodo.startsBot("b1", null, now))
        assertEquals(ProjectTodo.StartsBot.NOW, ProjectTodo.startsBot("b1", "", now))
        assertEquals(ProjectTodo.StartsBot.NOW, ProjectTodo.startsBot("b1", now, now))
        assertEquals(ProjectTodo.StartsBot.NOW, ProjectTodo.startsBot("b1", "2026-12-01", now), "a day before today")
        assertEquals(ProjectTodo.StartsBot.LATER, ProjectTodo.startsBot("b1", "2026-12-10", now))
        assertNull(ProjectTodo.startsBot(null, "", now))
        assertNull(ProjectTodo.startsBot("", "2026-12-10", now))
    }

    @Test fun aRepeatingItemReadsByTheFirstDayItsRhythmGives() {
        val thu = Repeat("week", days = listOf(4)) // 2026-12-10, a Thursday
        assertEquals("2026-12-10", ProjectTodo.firstDay(thu, null, now))
        assertEquals(ProjectTodo.StartsBot.LATER, ProjectTodo.startsBot("b1", null, now, thu))
        assertEquals(ProjectTodo.StartsBot.NOW, ProjectTodo.startsBot("b1", null, now, Repeat("day")))
        assertEquals(ProjectTodo.StartsBot.LATER, ProjectTodo.startsBot("b1", "2026-12-20", now, Repeat("days", n = 3)))
        assertEquals("2027-01-05", ProjectTodo.firstDay(Repeat("month", day = 5), null, now))
        assertEquals("2026-12-15", ProjectTodo.firstDay(Repeat("month", day = 15), null, now))
        assertEquals(now, ProjectTodo.firstDay(Repeat("week", days = listOf(3)), null, now))
        assertEquals("2026-12-12", ProjectTodo.firstDay(null, "2026-12-12", now))
        assertEquals("", ProjectTodo.firstDay(null, null, now))
    }

    @Test fun theAddButtonSaysItSendsTheBotOrStartsItOnADay() {
        val bots = listOf(Bot("b1", "Demo"), Bot("b2", "Ada"))
        fun label(typed: String, who: String? = null, due: String? = null, repeat: Repeat? = null) = ProjectTodo.addWords(typed, bots, who, due, repeat, now) { "D:$it" }
        assertEquals("Add", label("plain words"))
        assertEquals("Send to Demo", label("@Demo write the report"), "\"@Bot text\" names the bot")
        assertEquals("Send to Ada", label("write the report", who = "b2"), "the Who pick does too")
        assertEquals("Send to Demo", label("@Demo write it", who = "b2"), "a typed @Bot beats the pick")
        assertEquals("Add · starts Ada on D:2026-12-12", label("write it", who = "b2", due = "2026-12-12"))
        assertEquals("Add · starts Ada on D:2026-12-10", label("write it", who = "b2", repeat = Repeat("week", days = listOf(4))), "a repeat counts from its first day")
        assertEquals("Add", label("write it", due = "2026-12-12"), "no bot: nothing starts")
    }

    // ---------- who added, edited and ticked it ----------

    @Test fun aDoneItemSaysWhoTickedItWhenThatWasNotTheOwner() {
        assertEquals(ProjectTodo.Attribution(ProjectTodo.By.TICKED, "b1", "2026-12-08T10:00:00Z"), ProjectTodo.attribution(item(done = true, doneBy = "b1", doneAt = "2026-12-08T10:00:00Z")))
        assertEquals("chief", ProjectTodo.attribution(item(done = true, doneBy = "chief"))?.who)
        assertNull(ProjectTodo.attribution(item(done = true, doneBy = "you")), "the owner ticked their own")
    }

    @Test fun anItemSaysWhoEditedItsTextFirstThenWhoAddedItNeverTheOwner() {
        assertEquals(ProjectTodo.Attribution(ProjectTodo.By.ADDED, "chief"), ProjectTodo.attribution(item(by = "chief")))
        assertEquals(ProjectTodo.Attribution(ProjectTodo.By.EDITED, "chief"), ProjectTodo.attribution(item(by = "b1", textBy = "chief")), "edited comes first")
        assertEquals(ProjectTodo.Attribution(ProjectTodo.By.EDITED, "b2"), ProjectTodo.attribution(item(by = "you", textBy = "b2")), "an owner's item a bot reworded")
        assertNull(ProjectTodo.attribution(item()))
        assertNull(ProjectTodo.attribution(item(by = null)), "an old item with no by")
    }

    @Test fun aDoneItemTheOwnerTickedStillSaysWhoAddedIt() {
        assertEquals(ProjectTodo.Attribution(ProjectTodo.By.ADDED, "b1"), ProjectTodo.attribution(item(done = true, doneBy = "you", by = "b1")))
    }

    @Test fun theLineNamesTheChiefABotOrABotThatIsGone() {
        val bots = listOf(Bot("b1", "Bookkeeper"))
        assertEquals("Added by the Chief", ProjectTodo.attributionWords(ProjectTodo.Attribution(ProjectTodo.By.ADDED, "chief"), bots))
        assertEquals("Edited by Bookkeeper", ProjectTodo.attributionWords(ProjectTodo.Attribution(ProjectTodo.By.EDITED, "b1"), bots))
        assertEquals("Added by a bot", ProjectTodo.attributionWords(ProjectTodo.Attribution(ProjectTodo.By.ADDED, "gone"), bots), "a bot that is gone")
        assertEquals("Ticked by Bookkeeper · 3h ago", ProjectTodo.attributionWords(ProjectTodo.Attribution(ProjectTodo.By.TICKED, "b1", "2026-12-08T10:00:00Z"), bots, kotlin.time.Instant.parse("2026-12-08T13:00:30Z")))
    }

    @Test fun theNewFieldsAreReadFromWhatTheServerSends() {
        val c = CompanySetup.of("""{"id":"c1","phase":"running","todos":[{"id":"x","text":"t","done":true,"started":"2026-12-09","textBy":"chief","doneBy":"b1","by":"you"}]}""")
        val t = c.todos.single()
        assertEquals(listOf("2026-12-09", "chief", "b1"), listOf(t.started, t.textBy, t.doneBy))
    }
}
