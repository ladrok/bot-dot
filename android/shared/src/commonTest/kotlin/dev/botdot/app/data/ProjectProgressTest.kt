package dev.botdot.app.data

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * A to-do's progress (#1890, ADR 286) and a late to-do on the calendar (ADR 116), for both phones: "Working" is what a bot or the
 * Chief recorded (`doing`), a note stands under the text, a result is a tap target, a late copy leads the tile's next list, and a
 * swipe on a row is offered by one rule. The web page has the same rules (public/company-todo.js, company-calendar.js,
 * test/todo-progress-web.test.js). A Wednesday is 2026-12-09.
 */
class ProjectProgressTest {
    private val now = "2026-12-09"
    private val doing = TodoDoing("b1", "2026-12-09T08:00:00.000Z")
    private fun item(id: String = "t1", bot: String? = null, due: String? = null, done: Boolean = false, started: String? = null, by: String? = "you",
                     doing: TodoDoing? = null, note: String? = null, result: TodoResult? = null) =
        Todo(id = id, text = "Send the numbers", bot = bot, due = due, done = done, started = started, by = by, doing = doing, note = note, result = result)

    // ---------- the fields are read from what the server sends ----------

    @Test fun theProgressFieldsAreReadFromWhatTheServerSends() {
        val c = CompanySetup.of("""{"id":"c1","phase":"running","todos":[{"id":"x","text":"t","done":false,"bot":"b1","doing":{"by":"b1","since":"2026-12-09T08:00:00.000Z"},
            "note":"Waiting for the API key","noteBy":"b1","result":{"kind":"run","ref":"r9","bot":"b2"}}]}""")
        val t = c.todos.single()
        assertEquals(TodoDoing("b1", "2026-12-09T08:00:00.000Z"), t.doing)
        assertEquals(listOf("Waiting for the API key", "b1"), listOf(t.note, t.noteBy))
        assertEquals(TodoResult("run", "r9", "b2"), t.result)
        assertNull(CompanySetup.of("""{"id":"c1","todos":[{"id":"y","text":"t"}]}""").todos.single().doing, "an older server sends none")
    }

    // ---------- the chip ----------

    @Test fun withProgressWorkingIsWhatTheBotRecordedNotThatItRunsSomething() {
        val idle = Bot("b1", "Demo")
        val running = Bot("b1", "Demo", running = true)
        fun chip(t: Todo, bot: Bot? = null) = ProjectTodo.chip(t, bot, now, progress = true)
        assertEquals(ProjectTodo.Chip.WORKING, chip(item(bot = "b1", due = now, doing = doing), idle), "recorded as doing: working although the bot is idle")
        assertEquals(ProjectTodo.Chip.DUE, chip(item(bot = "b1", due = now), running), "its bot runs something else: its day")
        assertEquals(ProjectTodo.Chip.SENT, chip(item(bot = "b1", due = now, started = now), running), "started, running, but it did not say it is on it: sent")
        assertEquals(ProjectTodo.Chip.WORKING, chip(item(bot = "b1", due = "2026-12-01", doing = doing), idle), "doing beats late")
        assertNull(chip(item(bot = "b1", done = true, doing = doing), idle), "a done item is not worked on")
        assertEquals(ProjectTodo.Chip.WORKING, chip(item(doing = TodoDoing("chief", "2026-12-09T08:00:00.000Z"))), "the Chief's too")
    }

    @Test fun withoutProgressTheChipIsAsItWasStartedFromTheItemTodayAndRunning() {
        assertEquals(ProjectTodo.Chip.WORKING, ProjectTodo.chip(item(bot = "b1", due = now, started = now), Bot("b1", "Demo", running = true), now))
        assertEquals(ProjectTodo.Chip.DUE, ProjectTodo.chip(item(bot = "b1", due = now, doing = doing), Bot("b1", "Demo"), now), "doing is not read")
    }

    // ---------- the panel's rows ----------

    @Test fun aRowCarriesItsNoteAndItsResultOnlyWhereTheServerAnnouncesProgress() {
        val card = ProjectCard(id = "k1", title = "Open issues")
        val c = Company(id = "c", cards = listOf(card), todos = listOf(
            item(id = "a", bot = "b1", doing = doing, note = "Waiting for the API key"),
            item(id = "b", result = TodoResult("card", "k1")),
            item(id = "c", result = TodoResult("card", "gone")),
            item(id = "d", result = TodoResult("file", "reports/q3.md")),
            item(id = "e", bot = "b1", result = TodoResult("run", "r1", "b2")),
            item(id = "f", bot = "b1", result = TodoResult("run", "r2")),
        ))
        val on = ProjectTodo.panel(c, listOf(Bot("b1", "Demo")), "all", listOf(ProjectTodo.FEATURE, ProjectTodo.PROGRESS)).rows.associateBy { it.todo.id }
        assertEquals(ProjectTodo.Chip.WORKING, on.getValue("a").chip)
        assertEquals("Waiting for the API key", on.getValue("a").note)
        assertEquals(ProjectTodo.Result("card", "k1", "Open issues"), on.getValue("b").result)
        assertNull(on.getValue("c").result, "a card that is gone is not drawn")
        assertEquals(ProjectTodo.Result("file", "reports/q3.md", "q3.md"), on.getValue("d").result, "a file by its name")
        assertEquals(ProjectTodo.Result("run", "r1", "", "b2"), on.getValue("e").result, "a run carries the bot that made it, not the item's bot")
        assertNull(on.getValue("f").result?.bot, "an item from before says no bot: no chat to open")
        val off = ProjectTodo.panel(c, listOf(Bot("b1", "Demo")), "all", listOf(ProjectTodo.FEATURE)).rows.associateBy { it.todo.id }
        assertEquals("", off.getValue("a").note, "an older server: no note")
        assertNull(off.getValue("d").result)
    }

    @Test fun aResultsWordsNameTheFileTheCardOrTheRun() {
        assertEquals("q3.md", ProjectTodo.resultWords(ProjectTodo.Result("file", "reports/q3.md", "q3.md")))
        assertEquals("Open issues", ProjectTodo.resultWords(ProjectTodo.Result("card", "k1", "Open issues")))
        assertEquals("Run", ProjectTodo.resultWords(ProjectTodo.Result("run", "r1", "")))
        assertEquals("Open q3.md", ProjectTodo.resultOpenWords(ProjectTodo.Result("file", "reports/q3.md", "q3.md")))
    }

    @Test fun aFileOpensOverTheFolderARunInTheChatOfTheBotThatMadeItACardNowhere() {
        val file = ProjectTodo.Result("file", "reports/q3.md", "q3.md")
        assertEquals(ProjectTodo.Opens.File("acme", "reports/q3.md"), ProjectTodo.opens(file, "acme"))
        assertNull(ProjectTodo.opens(file, null), "a project with no folder: no tap target")
        val run = ProjectTodo.opens(ProjectTodo.Result("run", "r1", "", "b2"), "acme") as ProjectTodo.Opens.Run
        assertEquals("b2", run.bot)
        assertEquals(ChatHit(runId = "r1", bot = BotRef(id = "b2")), run.hit, "the chat opens at the run")
        assertNull(ProjectTodo.opens(ProjectTodo.Result("run", "r2", ""), "acme"), "no bot said: no chat to open")
        assertNull(ProjectTodo.opens(ProjectTodo.Result("card", "k1", "Open issues"), "acme"), "a card is named only")
    }

    // ---------- the overview's working row ----------

    @Test fun aWorkingTodoRowIsDrawnAndOpenedAsWhoIsDoingIt() {
        val got = kotlinx.serialization.json.Json { ignoreUnknownKeys = true }.decodeFromString<List<OverviewEntry>>(
            """[{"id":"t1","kind":"todo","chatId":"ch1","name":"Chief of Staff","state":"working","text":"Send it","note":"On it","at":"2026-12-09T08:00:00.000Z"},
                {"id":"t2","kind":"todo","botId":"b1","name":"Demo","state":"working","text":"Call","at":"2026-12-09T08:00:00.000Z"}]""")
        val bots = listOf(Bot("b1", "Demo"))
        assertEquals(Overviews.Head.Chief, Overviews.head(got[0], bots), "the Chief's head, not the owner's")
        assertEquals("chief/ch1", got[0].destination(Company(id = "c"), bots, emptyList()), "a tap opens the Chief's chat")
        assertEquals("On it", got[0].note)
        assertEquals(Overviews.Head.Of(bots[0]), Overviews.head(got[1], bots), "a bot's own head")
        assertEquals("bot/b1", got[1].destination(Company(id = "c"), bots, emptyList()), "and its chat")
    }

    // ---------- the calendar's late copies ----------

    private val late = CalendarItem(kind = "todo", id = "o", day = now, due = "2026-12-02", late = true, title = "Call the bank")
    private fun plain(day: String, id: String = "p", done: Boolean = false) = CalendarItem(kind = "todo", id = id, day = day, title = id, done = done)

    @Test fun theLateFieldsAreReadFromTheCalendarAnswer() {
        val got = kotlinx.serialization.json.Json { ignoreUnknownKeys = true }.decodeFromString<CalendarAnswer>(
            """{"from":"2026-12-07","to":"2026-12-13","items":[{"kind":"todo","id":"o","day":"2026-12-09","due":"2026-12-02","late":true,"title":"Call the bank","done":false}]}""").items.single()
        assertTrue(ProjectCalendar.isLate(got))
        assertEquals("2026-12-02", ProjectCalendar.since(got))
        assertFalse(ProjectCalendar.isLate(CalendarItem(id = "x")))
        assertNull(ProjectCalendar.since(plain(now)))
    }

    @Test fun withAToDoCardOnTheBoardTheNextListLeavesTheToDosToIt() {
        val items = listOf(plain(now, "a"), CalendarItem(kind = "event", id = "e", day = now, title = "Standup"), late, CalendarItem(kind = "job", id = "j", day = "2026-12-10", title = "Digest"))
        assertEquals(listOf("e", "j"), ProjectCalendar.next(items, now, apart = true).map { it.id })
        assertEquals(listOf("o", "a", "e", "j"), ProjectCalendar.next(items, now).map { it.id }, "without one, the list is as it was")
    }

    @Test fun theNextListKeepsLateItemsAtTheTopEvenWhenTheServersTodayIsNotThisDevices() {
        val items = listOf(plain("2026-12-02", "o"), plain(now, "a"), late, plain("2026-12-10", "b"), plain(now, "d", done = true))
        assertEquals(listOf("o", "a", "b"), ProjectCalendar.next(items, now).map { it.id }, "late first, then what comes: the own-day copy that has passed and the done one are not listed")
        assertTrue(ProjectCalendar.next(items, now).first().late)
        assertEquals("o", ProjectCalendar.next(listOf(late.copy(day = "2026-12-08"), plain("2026-12-10", "b")), now).first().id, "a late copy is listed whatever day the clocks say")
        assertEquals(1, ProjectCalendar.next(listOf(late.copy(day = "2026-12-10")), now).size)
        assertEquals(0, ProjectCalendar.next(listOf(late.copy(done = true)), now).size)
        val many = (0..5).map { plain("2026-12-1$it", "n$it") } + late.copy(id = "x")
        assertEquals(5, ProjectCalendar.next(many, now).size)
        assertEquals("x", ProjectCalendar.next(many, now).first().id)
    }

    @Test fun aDayListsAnIdOnceTheLateCopyIsOnTodayAndItsOwnDayKeepsTheItem() {
        val days = ProjectCalendar.byDay(listOf(plain("2026-12-02", "o"), late))
        assertEquals(1, days.getValue(now).size)
        assertEquals(1, days.getValue("2026-12-02").size)
        assertTrue(ProjectCalendar.isLate(days.getValue(now).single()))
        assertFalse(ProjectCalendar.isLate(days.getValue("2026-12-02").single()))
    }

    @Test fun theLateWordsSaySinceTheDayTheItemWasDue() {
        assertEquals("Late since 2 Dec", ProjectCalendar.lateWords(late) { "2 Dec" })
        assertNull(ProjectCalendar.lateWords(plain(now)) { "x" })
    }

    // ---------- a swipe on a row ----------

    @Test fun towardTheEndTicksOrUnticksAndTowardTheStartDeletesOnlyOnTheFullTodo() {
        val full = ProjectTodo.swipes(full = true, tilesMove = false, hold = ProjectTodo.Hold.NONE)
        assertTrue(full.toEnd); assertTrue(full.toStart)
        val narrow = ProjectTodo.swipes(full = false, tilesMove = false, hold = ProjectTodo.Hold.NONE)
        assertTrue(narrow.toEnd, "the tick is the owner's on every server"); assertFalse(narrow.toStart, "Delete is only on the full To-do (panel.full)")
    }

    @Test fun noSwipeWhereTilesAreMovedOrOnARowHeldForUndo() {
        val moved = ProjectTodo.swipes(full = true, tilesMove = true, hold = ProjectTodo.Hold.NONE)
        assertFalse(moved.toEnd); assertFalse(moved.toStart)
        for (h in listOf(ProjectTodo.Hold.DONE, ProjectTodo.Hold.DELETED)) {
            val held = ProjectTodo.swipes(full = true, tilesMove = false, hold = h)
            assertFalse(held.toEnd); assertFalse(held.toStart)
        }
    }

    @Test fun theSwipesWordsSayWhatTheyDoByTheItem() {
        assertEquals("Done", ProjectTodo.tickWords(item()))
        assertEquals("Not done", ProjectTodo.tickWords(item(done = true)))
        assertEquals("Delete Send the numbers", ProjectTodo.deleteWords(item()))
    }
}
