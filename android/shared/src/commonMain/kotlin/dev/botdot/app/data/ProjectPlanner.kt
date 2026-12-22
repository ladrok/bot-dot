package dev.botdot.app.data

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlin.time.Clock
import kotlinx.datetime.DateTimeUnit
import kotlinx.datetime.LocalDate
import kotlinx.datetime.TimeZone
import kotlinx.datetime.YearMonth
import kotlinx.datetime.isoDayNumber
import kotlinx.datetime.minus
import kotlinx.datetime.plus
import kotlinx.datetime.todayIn
import kotlinx.datetime.toLocalDateTime

/**
 * The project's To-do (#692), calendar (#695), standup (#698) and decisions (#694) on Android, with the rules the web
 * page has (public/company-todo.js, company-calendar.js, company-floor.js). This file draws nothing (ui/CompanyTodo.kt
 * and ui/CompanyCalendar.kt do). Days are "YYYY-MM-DD" strings, as the server sends them (docs/api.md "The Company").
 */
object ProjectTodo {
    const val FEATURE = "project-todos"
    /** A server with it records progress on an item (ADR 286): `doing`, a note and a result. */
    const val PROGRESS = "todo-progress"
    val FILTERS = listOf("all", "you", "bots", "done")
    /** The Done filter shows this many. */
    const val DONE = 30

    fun today(now: LocalDate = Clock.System.todayIn(TimeZone.currentSystemDefault())): String = now.toString()

    /**
     * What a filter shows. All: every open item; You: the owner's open items; Bots: the bots' open items; Done: the
     * done ones, newest first. Open items by their due day, the earliest first, those without one after them in the
     * order they were added. [keep]: the ids of items ticked a moment ago, which the open filters still show (#1882:
     * they are done, and are drawn so, "Done · Undo").
     */
    fun shown(todos: List<Todo>, filter: String, keep: Set<String> = emptySet()): List<Todo> {
        if (filter == "done") return todos.filter { it.done }.sortedByDescending { it.doneAt ?: it.at ?: "" }.take(DONE)
        return todos.filter { (!it.done || it.id in keep) && when (filter) { "you" -> it.bot == null; "bots" -> it.bot != null; else -> true } }
            .withIndex().sortedWith(compareBy<IndexedValue<Todo>>({ it.value.due ?: "9999-99-99" }, { it.index })).map { it.value }
    }

    enum class Due { TODAY, TOMORROW, LATE, LATER }

    fun dueKind(due: String?, now: String = today()): Due? = when {
        due.isNullOrEmpty() -> null
        due == now -> Due.TODAY
        due < now -> Due.LATE
        due == LocalDate.parse(now).plus(1, DateTimeUnit.DAY).toString() -> Due.TOMORROW
        else -> Due.LATER
    }

    /** The rhythms the When picker offers: none, daily, weekly, monthly, every N days. */
    val RHYTHMS = listOf("", "day", "week", "month", "days")

    /** The repeat a rhythm picked in When gives: weekly on [due]'s weekday (today's without one), every 2 days to start. */
    fun rhythm(every: String, due: String?, now: LocalDate = Clock.System.todayIn(TimeZone.currentSystemDefault())): Repeat? = when (every) {
        "" -> null
        "week" -> Repeat("week", days = listOf(weekday(due?.let(LocalDate::parse) ?: now)))
        "days" -> Repeat("days", n = 2)
        else -> Repeat(every)
    }

    /**
     * The repeat a rhythm button of When gives while the item has [repeat] and [due]: the same rhythm again keeps what it has (Weekly on its
     * days, Every N days at its N); another one is [rhythm]'s. Web: pickRhythm in public/company-todo.js.
     */
    fun rhythmPick(every: String, repeat: Repeat?, due: String?, now: LocalDate = Clock.System.todayIn(TimeZone.currentSystemDefault())): Repeat? =
        if (every.isNotEmpty() && repeat?.every == every) repeat else rhythm(every, due, now)

    /** A weekday as the server counts it: 0 is Sunday. */
    fun weekday(d: LocalDate): Int = d.dayOfWeek.isoDayNumber % 7

    /** A weekday flipped in a weekly repeat; the last one stays. */
    fun flipDay(r: Repeat, day: Int): Repeat {
        val days = r.days.orEmpty()
        val now = if (day in days) days - day else days + day
        return if (now.isEmpty()) r else r.copy(days = now)
    }

    fun everyN(r: Repeat, n: Int): Repeat = r.copy(n = n.coerceIn(2, 365))

    /** Daily, Weekly on days, Monthly, Every N days: [names] gives a weekday's short name (0 Sunday). */
    fun rhythmLabel(r: Repeat, names: (Int) -> String): String = when {
        r.every == "day" || (r.every == "week" && r.days?.size == 7) -> tr("Daily")
        r.every == "week" -> r.days.orEmpty().joinToString(", ") { names(it) }
        r.every == "month" -> tr("Monthly")
        else -> tr("Every {n} days", "n" to (r.n ?: 2))
    }

    // ---------- editing an item (#1882) ----------

    /**
     * What an edit asks for: only what is set. [text]; [bot] (a bot's id, "" the owner); [due] ("" no date); [repeat], or
     * [stopRepeat] to stop it. The web page has the same (public/company-todo.js `changes`).
     */
    data class Edit(val text: String? = null, val bot: String? = null, val due: String? = null, val repeat: Repeat? = null, val stopRepeat: Boolean = false)

    /** Only an open item can be edited. */
    fun editable(t: Todo): Boolean = !t.done

    /**
     * `PUT /api/company/todos/:id` for [e]: the fields that differ from [t], none when nothing does. Never `by`: botdot takes
     * it from who is signed in, and an owner's edit takes ADR 278's `textBy` off by itself. The text is the trimmed one,
     * and an empty text is no change.
     */
    fun changes(t: Todo, e: Edit): JsonObject = buildJsonObject {
        e.text?.trim()?.takeIf { it.isNotEmpty() && it != t.text }?.let { put("text", it) }
        e.bot?.takeIf { it != (t.bot ?: "") }?.let { put("bot", it) }
        e.due?.takeIf { it != (t.due ?: "") }?.let { put("due", it) }
        if (e.stopRepeat) { if (t.repeat != null) put("repeat", JsonNull) } else e.repeat?.takeIf { it != t.repeat }?.let { put("repeat", repeatJson(it)) }
    }

    /** What the quick picks over an item's When sheet are. */
    enum class Quick { TOMORROW, NEXT_WEEK, NO_DATE, STOP_REPEAT }

    private fun addDays(day: String, n: Int): String = LocalDate.parse(day).plus(n, DateTimeUnit.DAY).toString()

    /** The Monday after [now]: a week on from a Monday. */
    fun nextMonday(now: String): String = addDays(now, 8 - LocalDate.parse(now).dayOfWeek.isoDayNumber)

    /**
     * The picks to offer for [t]: Tomorrow, Next week (the Monday after today), No date (only for an item with a day and no
     * repeat: a repeat's day is its rhythm's) and Stop repeating (only for a repeat); one that would change nothing is left out.
     */
    fun quickPicks(t: Todo, now: String = today()): List<Quick> {
        if (!editable(t)) return emptyList()
        return listOfNotNull(
            Quick.TOMORROW.takeIf { t.due != addDays(now, 1) },
            Quick.NEXT_WEEK.takeIf { t.due != nextMonday(now) },
            Quick.NO_DATE.takeIf { !t.due.isNullOrEmpty() && t.repeat == null },
            Quick.STOP_REPEAT.takeIf { t.repeat != null },
        )
    }

    /** The edit a pick makes. */
    fun quickEdit(q: Quick, now: String = today()): Edit = when (q) {
        Quick.TOMORROW -> Edit(due = addDays(now, 1))
        Quick.NEXT_WEEK -> Edit(due = nextMonday(now))
        Quick.NO_DATE -> Edit(due = "")
        Quick.STOP_REPEAT -> Edit(stopRepeat = true)
    }

    /** A pick's words. */
    fun quickWords(q: Quick): String = when (q) {
        Quick.TOMORROW -> tr("Tomorrow")
        Quick.NEXT_WEEK -> tr("Next week")
        Quick.NO_DATE -> tr("No date")
        Quick.STOP_REPEAT -> tr("Stop repeating")
    }

    enum class Start { TODAY, LATER }

    /**
     * Whether the owner's change made a bot start on the item, as the phone says it ("{bot} starts on it today", or "on that
     * day"). [before] is the item as it was, [after] the item as botdot answered, since settle() may move the day (a repeat
     * given to an undated item makes it due today; a weekly or monthly rhythm moves a day onto its own). ADR 190 and #1870:
     * the owner's own move of the day or of the bot starts it again on its day (it clears `started`), and botdot looks every
     * 15 minutes. An undated item, one for the owner, one another added, an edit that moved neither, and a day before
     * yesterday (an old list is not started) start nothing.
     */
    fun startLine(before: Todo, after: Todo?, now: String = today()): Start? {
        if (after == null || before.by != "you") return null
        val bot = after.bot.takeUnless { it.isNullOrEmpty() }
        val due = after.due.takeUnless { it.isNullOrEmpty() }
        if (bot == null || due == null) return null
        val moved = (after.bot ?: "") != (before.bot ?: "") || (after.due ?: "") != (before.due ?: "")
        if (!moved || due < addDays(now, -1)) return null
        return if (due <= now) Start.TODAY else Start.LATER
    }

    /** What the phone says of [start]: the bot's name in it. */
    fun startWords(start: Start, bot: String): String =
        if (start == Start.TODAY) tr("{bot} starts on it today", "bot" to bot) else tr("{bot} starts on it on that day", "bot" to bot)

    /** `POST /api/company/todos`: the text, and whom it is for, its due day and how it repeats when they are set. */
    fun addBody(text: String, bot: String?, due: String?, repeat: Repeat?): JsonObject = buildJsonObject {
        put("text", text)
        if (bot != null) put("bot", bot)
        if (!due.isNullOrEmpty()) put("due", due)
        if (repeat != null) put("repeat", repeatJson(repeat))
    }

    private fun repeatJson(r: Repeat): JsonObject = buildJsonObject {
        put("every", r.every)
        r.days?.let { put("days", JsonArray(it.map { d -> JsonPrimitive(d) })) }
        r.day?.let { put("day", it) }
        r.n?.let { put("n", it) }
    }

    /** [due]'s kind as of today, and the repeat a rhythm gives as of today: for a phone that has no LocalDate to pass. */
    fun dueToday(due: String?): Due? = dueKind(due)
    fun rhythmToday(every: String, due: String?): Repeat? = rhythm(every, due)

    // ---------- what a row says (#1887; web: public/company-todo.js, the same rules) ----------

    /**
     * An item's one chip: its bot [WORKING] on it (started from this item today, and running), [SENT] (started from it today, not
     * running), [LATE] (its day has passed), [DUE] (its day: a done item's too, it keeps no late state), or none for an item with
     * no day. A repeat is not a chip, it is the mark [repeats] says: a repeating item shows its day and its lateness like any other.
     */
    enum class Chip { WORKING, SENT, LATE, DUE }

    /** The owner's item for a bot that was started on its bot today (ADR 190: only their item starts one; a day long past says Late, not Sent). */
    private fun startedToday(t: Todo, now: String): Boolean =
        !t.done && t.by == "you" && !t.bot.isNullOrEmpty() && t.started == now && (t.due.isNullOrEmpty() || t.due == now)

    /**
     * With [progress] (a server with `todo-progress`, ADR 286) "Working" is what a bot or the Chief recorded on the item
     * (`doing`), never that its bot runs something; started from the item today and not said to be on it, it was sent.
     */
    fun chip(t: Todo, bot: Bot?, now: String = today(), progress: Boolean = false): Chip? = when {
        progress && !t.done && t.doing != null -> Chip.WORKING
        progress && startedToday(t, now) -> Chip.SENT
        !progress && startedToday(t, now) -> if (bot?.running == true) Chip.WORKING else Chip.SENT
        t.due.isNullOrEmpty() -> null
        !t.done && dueKind(t.due, now) == Due.LATE -> Chip.LATE
        else -> Chip.DUE
    }

    /** What a chip says; [day] says a day as the phone writes it ("3 Dec", Today, Tomorrow). Late is in words, not only the warning colour. */
    fun chipWords(chip: Chip, t: Todo, day: (String) -> String): String = when (chip) {
        Chip.WORKING -> tr("Working")
        Chip.SENT -> tr("Sent")
        Chip.LATE -> tr("Late · {day}", "day" to day(t.due.orEmpty()))
        Chip.DUE -> day(t.due.orEmpty())
    }

    fun repeats(t: Todo): Boolean = t.repeat != null

    // ---------- progress (#1890, ADR 286) ----------

    /** The item's one line of where it stands: plain text, "" for none. */
    fun note(t: Todo): String = t.note?.trim().orEmpty()

    /** What the item came out with, as a tap target: its [kind], its [ref] and its [name] (a file's, a card's title; none for a run) and for a run [bot], the bot that made it (null: the app cannot say whose chat it is in). */
    data class Result(val kind: String, val ref: String, val name: String, val bot: String? = null)

    /** The item's result as a tap target: null for none, and for a card that is no longer on the board. */
    fun result(t: Todo, cards: List<ProjectCard>): Result? {
        val r = t.result?.takeIf { it.ref.isNotEmpty() } ?: return null
        return when (r.kind) {
            "file" -> Result("file", r.ref, r.ref.substringAfterLast('/'))
            "card" -> cards.firstOrNull { it.id == r.ref }?.let { Result("card", r.ref, it.title) }
            "run" -> Result("run", r.ref, "", r.bot?.takeIf { it.isNotBlank() })
            else -> null
        }
    }

    /** Where a tap on a result goes (ADR 286): a [File] opens in Files over the project's folder, a [Run] in the chat of the bot that made it. */
    sealed class Opens {
        data class File(val folder: String, val path: String) : Opens()
        data class Run(val bot: String, val runId: String) : Opens() {
            /** The chat opens at the run (ChatJump). */
            val hit: ChatHit get() = ChatHit(runId = runId, bot = BotRef(id = bot))
        }
    }

    /** What a tap on [r] opens: null for a card (named only), a file of a project with no folder, and a run no bot is said to have made. */
    fun opens(r: Result, folder: String?): Opens? = when (r.kind) {
        "file" -> folder?.let { Opens.File(it, r.ref) }
        "run" -> r.bot?.let { Opens.Run(it, r.ref) }
        else -> null
    }

    /** What a result button says: the file's name, the card's title, or "Run". */
    fun resultWords(r: Result): String = r.name.ifEmpty { tr("Run") }

    /** What a result button is named for TalkBack: "Open q3.md". */
    fun resultOpenWords(r: Result): String = tr("Open {name}", "name" to resultWords(r))

    /** What a swipe on a row offers (see [swipes]). */
    data class Swipes(val toEnd: Boolean, val toStart: Boolean)

    /**
     * Which way a row may be swiped (#1890). Toward the end toggles done (ticks an open item, unticks a done one); toward the start
     * deletes, and only on the full To-do ([full], the condition that shows the X). Not where tiles are moved ([tilesMove]: the board
     * canvas; the flow and the column under [BoardCanvas.column] are not), and not on a row held for Undo ([hold]).
     */
    fun swipes(full: Boolean, tilesMove: Boolean, hold: Hold): Swipes {
        val on = !tilesMove && hold == Hold.NONE
        return Swipes(toEnd = on, toStart = on && full)
    }

    /** What ticking the item says: "Done" for an open one, "Not done" for a done one (a swipe's action for TalkBack). */
    fun tickWords(t: Todo): String = if (t.done) tr("Not done") else tr("Done")

    /** The name of the repeat mark: "Repeats Daily". */
    fun repeatWords(r: Repeat, names: (Int) -> String): String = tr("Repeats {rhythm}", "rhythm" to rhythmLabel(r, names))

    /** Whom an item is for, said as well as drawn. */
    fun forWords(bot: Bot?): String = if (bot != null) tr("For {name}", "name" to bot.name) else tr("For you")

    /** What Delete acts on: its name is the item's. */
    fun deleteWords(t: Todo): String = tr("Delete {name}", "name" to t.text)

    /** Whether adding an item for a bot starts it: [NOW] (no day, or one that is today or has passed) or [LATER] (that day, ADR 190). */
    enum class StartsBot { NOW, LATER }

    /** The first day an item added now gets: the day it has, or its rhythm's first (a weekly one on one of its weekdays, a monthly one on its day), as botdot makes it whole; "" for none. */
    fun firstDay(repeat: Repeat?, due: String?, now: String = today()): String {
        val from = due?.takeIf { it.isNotEmpty() } ?: if (repeat != null) now else return ""
        if (repeat == null) return from
        val date = LocalDate.parse(from)
        if (repeat.every == "week" && !repeat.days.isNullOrEmpty() && weekday(date) !in repeat.days) {
            for (n in 1..7) if (weekday(date.plus(n, DateTimeUnit.DAY)) in repeat.days) return date.plus(n, DateTimeUnit.DAY).toString()
        }
        if (repeat.every == "month") {
            val day = repeat.day ?: date.day
            fun at(first: LocalDate): LocalDate = LocalDate(first.year, first.month, minOf(day, first.plus(1, DateTimeUnit.MONTH).minus(1, DateTimeUnit.DAY).day))
            val first = LocalDate(date.year, date.month, 1)
            val same = at(first)
            return (if (same >= date) same else at(first.plus(1, DateTimeUnit.MONTH))).toString()
        }
        return from
    }

    fun startsBot(bot: String?, due: String?, now: String = today(), repeat: Repeat? = null): StartsBot? {
        if (bot.isNullOrEmpty()) return null
        val day = firstDay(repeat, due, now)
        return if (day.isEmpty() || day <= now) StartsBot.NOW else StartsBot.LATER
    }

    /**
     * What the Add button says: "Send to {bot}" when adding sends the bot to work now, "Add · starts {bot} on {day}" when it starts
     * on a later day, else "Add". The bot is the one a typed "@Bot text" names, or else [who] (the Who pick); [day] writes a day.
     */
    fun addWords(typed: String, bots: List<Bot>, who: String?, due: String?, repeat: Repeat?, now: String = today(), day: (String) -> String): String {
        val bot = (CompanyFloor.task(typed, bots).bot ?: who)?.let { id -> bots.firstOrNull { it.id == id } } ?: return tr("Add")
        return when (startsBot(bot.id, due, now, repeat)) {
            StartsBot.NOW -> tr("Send to {bot}", "bot" to bot.name)
            StartsBot.LATER -> tr("Add · starts {bot} on {day}", "bot" to bot.name, "day" to day(firstDay(repeat, due, now)))
            null -> tr("Add")
        }
    }

    /**
     * What the Add row shows for what is typed (#1890): the day and rhythm that adding would give ([due], [repeat]: the owner's pick, else
     * the words read), the words that were [read] ("" for none; the row can drop them, which stay text), and what the button says.
     */
    class Preview(val due: String?, val repeat: Repeat?, val read: String, val addWords: String)

    fun preview(typed: String, bots: List<Bot>, who: String?, due: String?, repeat: Repeat?, dropped: String, now: String = today(), day: (String) -> String): Preview {
        val a = CompanyFloor.adding(typed, bots, due, repeat, CompanyFloor.When(today = now, skip = dropped))
        return Preview(a.due, a.repeat, a.read, addWords(typed, bots, who, a.due, a.repeat, now, day))
    }

    /** Opening When over typed words (#1890): see [CompanyFloor.takeOver]. */
    fun takeOver(typed: String, bots: List<Bot>, due: String?, repeat: Repeat?, dropped: String, now: String = today()): CompanyFloor.TakenOver =
        CompanyFloor.takeOver(typed, bots, due, repeat, CompanyFloor.When(today = now, skip = dropped))

    /** Who added, edited or ticked an item. */
    enum class By { TICKED, EDITED, ADDED }
    data class Attribution(val kind: By, val who: String, val at: String? = null)

    /**
     * Who ticked a done item when that was not the owner, else who wrote its text (`textBy`, ADR 278), else who added it (`by`); null
     * for the owner's own. [Attribution.who] is "chief" or a bot's id.
     */
    fun attribution(t: Todo): Attribution? = when {
        t.done && !t.doneBy.isNullOrEmpty() && t.doneBy != "you" -> Attribution(By.TICKED, t.doneBy, t.doneAt)
        !t.textBy.isNullOrEmpty() && t.textBy != "you" -> Attribution(By.EDITED, t.textBy)
        !t.by.isNullOrEmpty() && t.by != "you" -> Attribution(By.ADDED, t.by)
        else -> null
    }

    /** "Added by the Chief", "Edited by Bookkeeper", "Ticked by Bookkeeper · 3h ago"; a bot that is gone is "a bot". */
    fun attributionWords(a: Attribution, bots: List<Bot>, now: kotlin.time.Instant = Clock.System.now()): String {
        val name = if (a.who == "chief") tr("the Chief") else bots.firstOrNull { it.id == a.who }?.name ?: tr("a bot")
        return when (a.kind) {
            By.TICKED -> tr("Ticked by {name} · {when}", "name" to name, "when" to NotesWake.ago(a.at, now))
            By.EDITED -> tr("Edited by {name}", "name" to name)
            By.ADDED -> tr("Added by {name}", "name" to name)
        }
    }

    /** How an item is drawn: as it is, ticked a moment ago ("Done · Undo"), or deleted and waiting for its DELETE ("Deleted · Undo"). */
    enum class Hold { NONE, DONE, DELETED }

    /**
     * What the page keeps for Undo (#1882, [ProjectDesk]): [done] the ids ticked a moment ago, [reopening] those among them
     * being ticked off again (drawn open while botdot answers), [deleted] those deleted and waiting for Undo, [sent] those
     * among them whose DELETE went (drawn no more).
     */
    data class Held(val done: Set<String> = emptySet(), val reopening: Set<String> = emptySet(), val deleted: Set<String> = emptySet(), val sent: Set<String> = emptySet())

    /**
     * One item as the panel draws it: the item, whom it is for (null: the owner), its chip, its [hold], whether it [repeats], the words
     * that name its head, its Delete, and who added, edited or ticked it ([by], null for the owner's own).
     */
    class Row(
        val todo: Todo, val bot: Bot?, val chip: Chip?, val hold: Hold = Hold.NONE,
        val repeats: Boolean = false, val forWords: String = "", val deleteWords: String = "", val by: String? = null,
        /** The item's note (ADR 286): plain text, "" for none; and its result, a tap target. Both only from a server with [PROGRESS]. */
        val note: String = "", val result: Result? = null,
    )

    /**
     * The To-do panel (#692; Android's TodoPanel) under [filter]: its title, its items, and the number by its title,
     * the open items. What waits for the owner (a card, a bot's question) is not here: Needs you shows it, once
     * (#1833). Before [FEATURE] it is the older "You" list: every open task and the last five done.
     */
    class Panel(
        val full: Boolean,
        val title: String,
        val filter: String,
        val rows: List<Row>,
        val count: Int,
        /** Whom an item may be for, beside the owner. */
        val forBots: List<Bot>,
        /** The week's plan above the items (on All and You): its rows, whether it waits for Approve; null for none. */
        val plan: WeekPlan? = null,
        val planRows: List<ProjectPlan.Row> = emptyList(),
        /** The owner's decisions (#694, company-decisions): the last five, newest first; null: no section. */
        val decisions: List<Decision>? = null,
        /** An ongoing project: a check-in's decision is its monthly review. */
        val ongoing: Boolean = false,
    )

    fun panel(c: Company, bots: List<Bot>, filter: String, features: Collection<String>?, held: Held = Held()): Panel {
        val f = features.orEmpty()
        val full = FEATURE in f
        val progress = full && PROGRESS in f
        val showsPlan = !full || filter == "all" || filter == "you"
        val items = if (full) shown(c.todos, filter, held.done) else CompanyFloor.todos(c.todos)
        val rows = items.filter { it.id !in held.sent }.map { t0 ->
            val deleted = t0.id in held.deleted
            val lingers = full && t0.done && t0.id in held.done && t0.id !in held.reopening && filter != "done"
            val t = if (t0.id in held.reopening) t0.copy(done = false) else t0
            bots.firstOrNull { it.id == t.bot }.let { b ->
                Row(t, b, if (full) chip(t, b, progress = progress) else null, if (deleted) Hold.DELETED else if (lingers) Hold.DONE else Hold.NONE,
                    repeats = repeats(t), forWords = forWords(b), deleteWords = deleteWords(t), by = if (full && !lingers) attribution(t)?.let { attributionWords(it, bots) } else null,
                    note = if (progress) note(t) else "", result = if (progress) result(t, c.cards) else null)
            }
        }
        return Panel(
            full = full, title = if (full) tr("To-do") else tr("You"), filter = filter, rows = rows,
            count = if (filter == "done") 0 else rows.count { !it.todo.done && it.hold == Hold.NONE },
            forBots = projectBots(c, bots),
            plan = if (showsPlan) ProjectPlan.of(c) else null,
            planRows = if (showsPlan) ProjectPlan.rows(c) else emptyList(),
            decisions = if (ProjectDecisions.FEATURE in f) ProjectDecisions.shown(c.decisions) else null,
            ongoing = c.ongoing,
        )
    }

    /** The bots an item may be for: the project's, or every bot while it has no team. */
    fun projectBots(c: Company, bots: List<Bot>): List<Bot> {
        val ids = c.teams.flatMap { it.bots }.toSet()
        return bots.filter { it.id in ids }.ifEmpty { bots }
    }
}

/** One thing on a day of the calendar (#695): an event, a check-in, a to-do item or a job's run. */
@Serializable
data class CalendarItem(
    val kind: String = "event",
    val id: String? = null,
    val day: String = "",
    val time: String? = null,
    val title: String = "",
    val by: String? = null,
    val bot: String? = null,
    val n: Int? = null,
    /** A check-in that is an ongoing project's monthly review (#925). */
    val monthly: Boolean = false,
    val decision: String? = null,
    val done: Boolean = false,
    val repeat: Repeat? = null,
    val ahead: Boolean = false,
    val runs: Int? = null,
    /** A late to-do carried over to today (#1890): this copy is on today, and [due] is the day it was due. */
    val late: Boolean = false,
    val due: String? = null,
)

@Serializable
data class CalendarAnswer(val from: String = "", val to: String = "", val items: List<CalendarItem> = emptyList())

object ProjectCalendar {
    const val FEATURE = "project-calendar"
    /** The tile lists this many items to come. */
    const val NEXT = 5
    /** A day of the month shows this many dots. */
    const val IN_DAY = 3

    fun monday(day: LocalDate): LocalDate = day.minus(day.dayOfWeek.isoDayNumber - 1, DateTimeUnit.DAY)

    /** The seven days of a day's week, Monday first. */
    fun week(day: LocalDate): List<LocalDate> = (0..6).map { monday(day).plus(it, DateTimeUnit.DAY) }

    /** A month's days in whole weeks, from the Monday on or before its 1st to the Sunday on or after its last day. */
    fun month(ym: YearMonth): List<LocalDate> {
        val first = monday(ym.firstDay)
        val last = ym.lastDay.let { it.plus(7 - it.dayOfWeek.isoDayNumber, DateTimeUnit.DAY) }
        return generateSequence(first) { it.plus(1, DateTimeUnit.DAY) }.takeWhile { it <= last }.toList()
    }

    fun byDay(items: List<CalendarItem>): Map<String, List<CalendarItem>> = items.groupBy { it.day }

    /** A late copy of an open to-do (#1890): on its server's today, with [CalendarItem.due] the day it was due. A day lists an id once: the copy on its own day is as it was. */
    fun isLate(x: CalendarItem): Boolean = x.late

    /** The day a late item was due, for "Late since {day}"; null for any other item. */
    fun since(x: CalendarItem): String? = x.due?.takeIf { isLate(x) && it.isNotEmpty() }

    /** "Late since 2 Dec" ([day] writes a day as the phone does) for a late copy; null for any other item. */
    fun lateWords(x: CalendarItem, day: (String) -> String): String? = since(x)?.let { tr("Late since {day}", "day" to day(it)) }

    /**
     * What is still to come from [now]: open items only, the late ones at the top (kept whatever day the server counted as today: its
     * clock may differ from the phone's), then today's first, in the server's order. [apart]: the to-dos are left out, since a To-do
     * card on the same board lists them (the week's dots and the month still count them).
     */
    fun next(items: List<CalendarItem>, now: String, n: Int = NEXT, apart: Boolean = false): List<CalendarItem> {
        val open = items.filter { !it.done && !(apart && it.kind == "todo") && (isLate(it) || it.day >= now) }
        return (open.filter { isLate(it) } + open.filter { !isLate(it) }).take(n)
    }

    /** A check-in's dot is gold, the project's own accent otherwise. */
    const val CHECKIN_COLOR = "#f5c542"
    const val PROJECT_COLOR = "#8e7cff"

    /** The colour of an item's dot: its bot's, a check-in's gold, else the project's accent. */
    fun colorOf(x: CalendarItem, bots: List<Bot>): String {
        val id = if (x.kind == "event") x.by else x.bot
        return bots.firstOrNull { it.id == id }?.color ?: if (x.kind == "checkin") CHECKIN_COLOR else PROJECT_COLOR
    }

    /** What an item is called: a check-in by its day (an ongoing project's is its monthly review), anything else by its title. */
    fun titleOf(x: CalendarItem): String = if (x.kind == "checkin") (if (x.monthly) tr("Monthly review") else tr("Day {n} check-in", "n" to (x.n ?: 0))) else x.title

    /** Its line in the tile's list, as the owner reads it: its time today, Tomorrow; null for a later day (the phone names it). */
    fun whenOf(x: CalendarItem, today: String): String? = when (x.day) {
        today -> x.time ?: tr("Today")
        runCatching { LocalDate.parse(today).plus(1, DateTimeUnit.DAY).toString() }.getOrNull() -> tr("Tomorrow")
        else -> null
    }

    /** It repeats, or it is a job that runs more than once that day: a repeat mark beside it. */
    fun repeats(x: CalendarItem): Boolean = x.repeat != null || (x.runs ?: 0) > 1

    /** Only events are the owner's to change here: a to-do, a check-in and a job have their own places. */
    fun editable(x: CalendarItem): Boolean = x.kind == "event"

    /** Who an item belongs to: who added an event, the bot of a job or to-do ("you" for the owner's), null for a check-in. */
    fun whoOf(x: CalendarItem): String? = when (x.kind) {
        "event" -> x.by ?: "you"
        "job" -> x.bot
        "todo" -> x.bot ?: "you"
        else -> null
    }

    /** What the tile, the month and the feed's changes are made of: asked again when it changes. */
    fun sourceKey(c: Company, bots: List<Bot>, today: String): List<Any?> {
        val ids = c.teams.flatMap { it.bots }.toSet()
        val jobs = bots.filter { it.id in ids }.map { b -> b.id to b.jobs.map { listOf(it.id, it.name, it.words, it.nextRunAt, it.enabled, it.approved) } }
        return listOf(c.id, c.day, c.events, c.todos, c.checkins, c.teams, jobs, today)
    }

    /** `POST /api/company/events` and `PUT …/:id`: the title, the day, and the time ("" makes it whole-day on a change). */
    fun eventBody(title: String, day: String?, time: String?): JsonObject = buildJsonObject {
        put("title", title)
        if (day != null) put("day", day)
        if (time != null) put("time", time)
    }

    /** A time typed as "9:30", "0930" or "18": "09:30", or null when it is no time; "" is none. */
    fun time(typed: String): String? {
        val t = typed.trim()
        if (t.isEmpty()) return ""
        val m = Regex("""^(\d{1,2})(?:[:.]?(\d{2}))?$""").matchEntire(t) ?: return null
        val h = m.groupValues[1].toInt()
        val min = m.groupValues[2].ifEmpty { "0" }.toInt()
        if (h > 23 || min > 59) return null
        return formatIn("", "%02d:%02d", h, min)
    }
}

object ProjectDecisions {
    const val FEATURE = "company-decisions"
    /** The panel shows the last five, newest first. */
    const val SHOWN = 5

    fun shown(all: List<Decision>): List<Decision> = all.takeLast(SHOWN).reversed()

    data class Typed(val text: String, val why: String)

    private const val REGEX_MARKS = ".*+?^$()[]{}|\\"

    /**
     * "Launch in Polish first because most users are Polish": the decision, and its reason after the first "because" or
     * dash, or another offered language's word for it ([because]: its phrases' `because`, ADR 280, which come with the
     * dictionary; Polish "bo", "ponieważ").
     */
    fun split(input: String, because: List<String> = I18n.phrases("because")): Typed {
        val typed = input.replace(Regex("\\s+"), " ").trim()
        val words = (listOf("because") + because.filter { it.isNotBlank() }.map { w ->
            w.trim().split(Regex("\\s+")).joinToString("\\s+") { part -> part.map { c -> if (c in REGEX_MARKS) "\\$c" else c.toString() }.joinToString("") }
        }).joinToString("|")
        val m = Regex("""^(.+?)\s+(?:$words|[—–-])\s+(.+)$""", RegexOption.IGNORE_CASE).matchEntire(typed)
            ?: return Typed(typed, "")
        return Typed(m.groupValues[1].replace(Regex("[,;:]$"), "").trim(), m.groupValues[2])
    }

    fun addBody(t: Typed): JsonObject = buildJsonObject { put("text", t.text); if (t.why.isNotEmpty()) put("why", t.why) }

    /** A decision's line: a check-in's in words ("Day 30 check-in: Keep going"; an ongoing project's "Monthly review: …"), else its text. */
    fun textOf(d: Decision, ongoing: Boolean): String {
        val word = when (d.decision) { "keep" -> tr("Keep going"); "change" -> tr("Change direction"); "stop" -> tr("Stop"); else -> null }
        if (d.by != "checkin" || d.day == null || word == null) return d.text
        return "${if (ongoing) tr("Monthly review") else tr("Day {n} check-in", "n" to d.day)}: $word"
    }

    /** The day it was made ("2026-11-16") in the phone's time zone; null without a time botdot can read. */
    fun dayOf(d: Decision): String? = d.at?.let { runCatching { kotlin.time.Instant.parse(it).toLocalDateTime(TimeZone.currentSystemDefault()).date.toString() }.getOrNull() }
}

/** The morning standup (#698): its setting stays in a project's settings; its card is no longer drawn in the To-do (#1833). */
object ProjectStandup {
    const val FEATURE = "company-standup"
}

/** The week's plan the Chief drafts (#673) as the To-do shows it: its items, each with its team and the colour of the objective it moves. */
object ProjectPlan {
    class Row(val text: String, val team: CompanyTeam?, val color: String?)

    /** The plan to show: one with items that waits for the owner's Approve; null for none. An approved plan the server made to-dos of (`converted`) is gone: its items are in the list (ADR 326); an older server makes none, so its approved plan still shows. */
    fun of(c: Company): WeekPlan? = c.plan?.takeIf { it.items.isNotEmpty() && !(it.approved && it.converted) }

    fun rows(c: Company): List<Row> = of(c)?.items.orEmpty().map { x ->
        Row(x.text, c.teams.firstOrNull { it.id == x.team }, c.objectives.firstOrNull { it.id == x.objective }?.color)
    }
}
