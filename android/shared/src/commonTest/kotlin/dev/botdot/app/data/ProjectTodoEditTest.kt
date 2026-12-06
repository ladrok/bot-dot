package dev.botdot.app.data

import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * Editing a to-do after it was added (#1882): what a change sends (only what differs, never `by`), the quick picks of
 * the date chip, when the phone says that a bot starts on the item (ADR 190), and which items stay drawn a moment after
 * a tick ("Done · Undo"). The web page has the same rules (public/company-todo.js, test/company-todo-edit.test.js); a
 * Wednesday is 2026-12-09 and a Monday 2026-12-07.
 */
class ProjectTodoEditTest {
    private val now = "2026-12-09"
    private fun item(
        text: String = "Send the numbers", bot: String? = null, due: String? = null, repeat: Repeat? = null, by: String? = "you",
        done: Boolean = false, id: String = "t1", doneAt: String? = null,
    ) = Todo(id = id, text = text, bot = bot, due = due, repeat = repeat, by = by, done = done, doneAt = doneAt)

    private fun JsonObject.keys() = keys.toList().sorted()

    // ---------- what a change sends ----------

    @Test fun aChangeNamesOnlyTheFieldsThatDiffer() {
        val t = item(bot = "b1", due = "2026-12-10")
        assertEquals(JsonObject(emptyMap()), ProjectTodo.changes(t, ProjectTodo.Edit(text = "Send the numbers", bot = "b1", due = "2026-12-10")), "nothing differs")
        assertEquals(JsonObject(mapOf("text" to JsonPrimitive("Send the new numbers"))), ProjectTodo.changes(t, ProjectTodo.Edit(text = "Send the new numbers")))
        assertEquals(JsonObject(mapOf("bot" to JsonPrimitive("b2"))), ProjectTodo.changes(t, ProjectTodo.Edit(bot = "b2")))
        assertEquals(JsonObject(mapOf("due" to JsonPrimitive("2026-12-11"))), ProjectTodo.changes(t, ProjectTodo.Edit(due = "2026-12-11")))
    }

    @Test fun aChangeNeverCarriesByAndTheTextIsTheTrimmedOne() {
        val sent = ProjectTodo.changes(item(), ProjectTodo.Edit(text = "  Fix the typo  "))
        assertEquals(listOf("text"), sent.keys())
        assertEquals(JsonPrimitive("Fix the typo"), sent["text"])
        assertFalse("by" in sent)
    }

    @Test fun anEmptyTextIsNoChange() {
        assertTrue(ProjectTodo.changes(item(), ProjectTodo.Edit(text = "   ")).isEmpty())
    }

    @Test fun theOwnerIsTheBotEmptyAndNoDateIsTheDueEmpty() {
        val t = item(bot = "b1", due = "2026-12-10")
        assertEquals(JsonPrimitive(""), ProjectTodo.changes(t, ProjectTodo.Edit(bot = ""))["bot"])
        assertEquals(JsonPrimitive(""), ProjectTodo.changes(t, ProjectTodo.Edit(due = ""))["due"])
        assertTrue(ProjectTodo.changes(item(), ProjectTodo.Edit(bot = "", due = "")).isEmpty(), "the owner and no date, already")
    }

    @Test fun aRepeatSentIsTheRepeatAndStoppingItIsNull() {
        val week = Repeat("week", days = listOf(1))
        val set = ProjectTodo.changes(item(), ProjectTodo.Edit(repeat = week))
        assertEquals(listOf("every", "days"), (set["repeat"] as JsonObject).keys.toList())
        assertEquals(JsonNull, ProjectTodo.changes(item(repeat = week), ProjectTodo.Edit(stopRepeat = true))["repeat"])
        assertTrue(ProjectTodo.changes(item(repeat = week), ProjectTodo.Edit(repeat = Repeat("week", days = listOf(1)))).isEmpty())
        assertTrue(ProjectTodo.changes(item(), ProjectTodo.Edit(stopRepeat = true)).isEmpty(), "it does not repeat")
        assertEquals(listOf("repeat"), ProjectTodo.changes(item(repeat = week), ProjectTodo.Edit(repeat = Repeat("week", days = listOf(1, 4)))).keys())
    }

    @Test fun onlyAnOpenItemCanBeEdited() {
        assertTrue(ProjectTodo.editable(item()))
        assertFalse(ProjectTodo.editable(item(done = true)))
    }

    // ---------- the quick picks of the date chip ----------

    private fun picks(t: Todo, at: String = now) = ProjectTodo.quickPicks(t, at)

    @Test fun theQuickPicksAreTomorrowNextWeekAndNoDateWithStopRepeatingWhenItRepeats() {
        assertEquals(listOf(ProjectTodo.Quick.TOMORROW, ProjectTodo.Quick.NEXT_WEEK, ProjectTodo.Quick.NO_DATE), picks(item(due = "2026-12-09")))
        assertEquals(listOf(ProjectTodo.Quick.TOMORROW, ProjectTodo.Quick.NEXT_WEEK), picks(item()), "no date to take away")
        assertEquals(listOf(ProjectTodo.Quick.TOMORROW, ProjectTodo.Quick.NEXT_WEEK, ProjectTodo.Quick.STOP_REPEAT), picks(item(due = "2026-12-09", repeat = Repeat("day"))))
    }

    @Test fun eachPickSendsOneField() {
        fun edit(q: ProjectTodo.Quick, at: String = now) = ProjectTodo.quickEdit(q, at)
        assertEquals(ProjectTodo.Edit(due = "2026-12-10"), edit(ProjectTodo.Quick.TOMORROW))
        assertEquals(ProjectTodo.Edit(due = "2026-12-14"), edit(ProjectTodo.Quick.NEXT_WEEK), "the Monday after a Wednesday")
        assertEquals(ProjectTodo.Edit(due = ""), edit(ProjectTodo.Quick.NO_DATE))
        assertEquals(ProjectTodo.Edit(stopRepeat = true), edit(ProjectTodo.Quick.STOP_REPEAT))
    }

    @Test fun nextWeekIsAMondayAfterTodayAlsoFromAMondayAndASunday() {
        fun next(at: String) = ProjectTodo.quickEdit(ProjectTodo.Quick.NEXT_WEEK, at).due
        assertEquals("2026-12-14", next("2026-12-07"), "from a Monday: a week on")
        assertEquals("2026-12-14", next("2026-12-13"), "from a Sunday: the next day")
        assertEquals("2027-01-04", next("2026-12-31"), "over the new year")
    }

    @Test fun aPickThatWouldChangeNothingIsNotOffered() {
        assertFalse(ProjectTodo.Quick.TOMORROW in picks(item(due = "2026-12-10")), "already tomorrow")
        assertFalse(ProjectTodo.Quick.NEXT_WEEK in picks(item(due = "2026-12-14")), "already next Monday")
        assertFalse(ProjectTodo.Quick.NO_DATE in picks(item(due = "2026-12-10", repeat = Repeat("day"))), "a repeat's day is its rhythm's")
    }

    @Test fun aDoneItemHasNoPicks() {
        assertTrue(picks(item(done = true, due = "2026-12-09")).isEmpty())
    }

    // ---------- the start line (ADR 190) ----------
    // Worked out from the item as it was and as botdot answered it: [after] stands for the answer to a change.

    private fun start(t: Todo, after: Todo?) = ProjectTodo.startLine(t, after, now)

    @Test fun theOwnerMovingAnItemForABotToTodayOrEarlierSaysItStartsToday() {
        val t = item(bot = "b1", due = "2026-12-20")
        assertEquals(ProjectTodo.Start.TODAY, start(t, t.copy(due = "2026-12-09")))
        assertEquals(ProjectTodo.Start.TODAY, start(t, t.copy(due = "2026-12-08")), "yesterday starts too")
    }

    @Test fun aLaterDaySaysItStartsOnThatDay() {
        val t = item(bot = "b1", due = "2026-12-09")
        assertEquals(ProjectTodo.Start.LATER, start(t, t.copy(due = "2026-12-11")))
    }

    @Test fun aDayBeforeYesterdayIsNotStarted() {
        val t = item(bot = "b1", due = "2026-12-20")
        assertNull(start(t, t.copy(due = "2026-12-07")))
    }

    @Test fun anItemForTheOwnerAnUndatedOneAndOneAnotherAddedStartNothing() {
        val owners = item(due = "2026-12-20")
        assertNull(start(owners, owners.copy(due = "2026-12-09")), "for the owner")
        val dated = item(bot = "b1", due = "2026-12-09")
        assertNull(start(dated, dated.copy(due = null)), "No date")
        val undated = item(bot = "b1")
        assertNull(start(undated, undated.copy(text = "New words")), "a text change of an undated item")
        val chiefs = item(bot = "b1", due = "2026-12-20", by = "chief")
        assertNull(start(chiefs, chiefs.copy(due = "2026-12-09")), "the Chief's item")
        val nobodys = item(bot = "b1", due = "2026-12-20", by = null)
        assertNull(start(nobodys, nobodys.copy(due = "2026-12-09")), "an item with no author")
        assertNull(start(dated, null), "no item in the answer")
    }

    @Test fun theOwnersOwnMoveStartsItAgainSoAReassignOfADatedItemSaysSoToo() {
        val t = item(bot = "b1", due = "2026-12-09")
        assertEquals(ProjectTodo.Start.TODAY, start(t, t.copy(bot = "b2")))
        assertNull(start(t, t.copy(bot = null)), "to the owner")
        val owners = item(due = "2026-12-09")
        assertEquals(ProjectTodo.Start.TODAY, start(owners, owners.copy(bot = "b2")), "from the owner to a bot")
        val undated = item(bot = "b1")
        assertNull(start(undated, undated.copy(bot = "b2")), "undated")
    }

    @Test fun anEditThatMovesNeitherTheDayNorTheBotStartsNothing() {
        val t = item(bot = "b1", due = "2026-12-09")
        assertNull(start(t, t.copy(text = "Fix the typo")))
        assertNull(start(t, t.copy(repeat = null)))
        assertNull(start(t, t.copy(due = "2026-12-09")), "the same day")
    }

    @Test fun aRepeatGivenToAnUndatedItemForABotMakesItDueTodayAndTheBotStartsOnItToday() {
        val t = item(bot = "b1")
        assertEquals(ProjectTodo.Start.TODAY, start(t, t.copy(repeat = Repeat("day"), due = now)))
        assertNull(start(item(), item().copy(repeat = Repeat("day"), due = now)), "for the owner")
    }

    @Test fun aWeeklyRhythmThatMovesADatedItemOntoItsOwnDaySaysItStartsOnThatDay() {
        val t = item(bot = "b1", due = "2026-12-09") // a Wednesday
        assertEquals(ProjectTodo.Start.LATER, start(t, t.copy(repeat = Repeat("week", days = listOf(1)), due = "2026-12-14")), "to the next Monday")
        assertNull(start(t, t.copy(repeat = Repeat("week", days = listOf(3)))), "the same weekday: the day stays")
    }

    // ---------- an item ticked stays a moment (Done · Undo) ----------

    @Test fun aTickedItemInTheKeptSetStaysInAllYouOrBotsInThePlaceItsDayGivesIt() {
        val todos = listOf(
            item(id = "a", due = "2026-12-12"),
            item(id = "b", text = "Just ticked", done = true, doneAt = "2026-12-09T09:00:00Z", due = "2026-12-10", bot = "b1"),
            item(id = "c", done = true, doneAt = "2026-12-01T10:00:00Z"),
            item(id = "d", text = "Open for a bot", bot = "b1"),
        )
        fun ids(filter: String, keep: Set<String> = emptySet()) = ProjectTodo.shown(todos, filter, keep).map { it.id }
        assertEquals(listOf("a", "d"), ids("all"), "without a set the open ones only")
        assertEquals(listOf("b", "a", "d"), ids("all", setOf("b")))
        assertEquals(listOf("b", "d"), ids("bots", setOf("b")))
        assertEquals(listOf("a"), ids("you", setOf("b")), "not a bot item: not in You")
        assertEquals(listOf("b", "c"), ids("done", setOf("b")), "Done lists it as it always does")
    }

    @Test fun theNumberByToDoIsTheOpenItemsNotAKeptOne() {
        val bots = emptyList<Bot>()
        val c = Company(id = "c", todos = listOf(item(id = "a"), item(id = "b", done = true, doneAt = "2026-12-09T09:00:00Z")))
        val p = ProjectTodo.panel(c, bots, "all", listOf(ProjectTodo.FEATURE), ProjectTodo.Held(done = setOf("b")))
        assertEquals(listOf("a", "b"), p.rows.map { it.todo.id })
        assertEquals(1, p.count)
        assertEquals(listOf(ProjectTodo.Hold.NONE, ProjectTodo.Hold.DONE), p.rows.map { it.hold })
    }

    @Test fun aDeletedItemIsALineWhileItsUndoStandsAndGoneOnceSent() {
        val c = Company(id = "c", todos = listOf(item(id = "a"), item(id = "b")))
        fun rows(held: ProjectTodo.Held) = ProjectTodo.panel(c, emptyList(), "all", listOf(ProjectTodo.FEATURE), held).rows.map { it.todo.id to it.hold }
        assertEquals(listOf("a" to ProjectTodo.Hold.NONE, "b" to ProjectTodo.Hold.DELETED), rows(ProjectTodo.Held(deleted = setOf("b"))))
        assertEquals(listOf("a" to ProjectTodo.Hold.NONE), rows(ProjectTodo.Held(deleted = setOf("b"), sent = setOf("b"))))
        assertEquals(1, ProjectTodo.panel(c, emptyList(), "all", listOf(ProjectTodo.FEATURE), ProjectTodo.Held(deleted = setOf("b"))).count, "a deleted item is not counted")
    }

    @Test fun anUndoneTickIsDrawnOpenWhileBotdotAnswers() {
        val c = Company(id = "c", todos = listOf(item(id = "a", done = true, doneAt = "2026-12-09T09:00:00Z")))
        val row = ProjectTodo.panel(c, emptyList(), "all", listOf(ProjectTodo.FEATURE), ProjectTodo.Held(done = setOf("a"), reopening = setOf("a"))).rows.single()
        assertEquals(ProjectTodo.Hold.NONE, row.hold)
        assertFalse(row.todo.done)
    }
}
