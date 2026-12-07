package dev.botdot.app.data

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlin.time.Clock
import kotlin.time.Instant
import kotlin.time.Duration.Companion.seconds
import kotlinx.datetime.DateTimeUnit
import kotlinx.datetime.LocalDate
import kotlinx.datetime.TimeZone
import kotlinx.datetime.isoDayNumber
import kotlinx.datetime.plus
import kotlinx.datetime.toLocalDateTime

/**
 * The Company's home as an office floor (#672, #675; web: public/company-floor.js): the rules of who sits where. This
 * file draws nothing (ui/CompanyHome.kt does):
 *   - a room per team: its lead at the head, the team's asks as one count on the lead, the members that work or ask
 *     at a desk (asks first), the idle ones as heads on a bench.
 *   - the bots in no team, each on its own on the floor.
 *   - a team's objective: the objective of the team's colour.
 *   - "@Bot text" in Add a task: that bot's task.
 *   - how each objective is shown (#690): its display, its pace against the line to the target, its chart, day 1.
 */
object CompanyFloor {
    /**
     * The bots "+" offers to add to [team]: the account's bots not in it, those in no other team of [c] first,
     * each with the name of the other team it is in (it stays in that team too, ADR 199), or null.
     */
    fun addable(c: Company, team: CompanyTeam, bots: List<Bot>): List<Pair<Bot, String?>> {
        val other = c.teams.filter { it.id != team.id }.flatMap { t -> t.bots.map { it to t.name } }.toMap()
        return bots.filter { it.id !in team.bots }.map { it to other[it.id] }.sortedBy { it.second != null }
    }

    /** Days 30, 60 and 90: the check-ins on the line under the header. */
    val DAYS = listOf(30, 60, 90)
    const val DAYS_ALL = 90

    enum class Seat { ASKS, WORKING, IDLE }

    /** What the app knows of each bot: how many things of it wait for the owner, and whether a run of it goes. */
    class Info(val asks: (String) -> Int, val working: (String) -> Boolean)

    data class Sat(val bot: Bot, val seat: Seat)

    /** One team's room: [count] what the team's bots wait on, shown on the lead; [desks] the others that ask or work, those that ask first; [bench] the idle ones. */
    data class Room(val team: CompanyTeam, val lead: Sat, val count: Int, val desks: List<Sat>, val bench: List<Sat>) {
        val size: Int get() = 1 + desks.size + bench.size
        /** A team of one: its bot leads without a crown. */
        val solo: Boolean get() = size == 1
    }

    data class Floor(val rooms: List<Room>)

    fun seatOf(b: Bot, info: Info): Seat = if (info.asks(b.id) > 0) Seat.ASKS else if (info.working(b.id)) Seat.WORKING else Seat.IDLE

    /** Bots the team names that are gone are left out; a team left with none has no room. */
    fun room(team: CompanyTeam, bots: List<Bot>, info: Info): Room? {
        val byId = bots.associateBy { it.id }
        val members = team.bots.mapNotNull { byId[it] }.map { Sat(it, seatOf(it, info)) }
        if (members.isEmpty()) return null
        val lead = members.firstOrNull { it.bot.id == team.lead } ?: members.first()
        val others = members.filter { it !== lead }
        return Room(
            team, lead, members.sumOf { info.asks(it.bot.id) },
            others.filter { it.seat == Seat.ASKS } + others.filter { it.seat == Seat.WORKING },
            others.filter { it.seat == Seat.IDLE },
        )
    }

    /** One room per team, in the company's order. The account's bots in no team stay in Bots, on no project's floor (#816). */
    fun floor(c: Company, bots: List<Bot>, info: Info): Floor = Floor(c.teams.mapNotNull { room(it, bots, info) })

    /** A team's objective: the one of its colour, or null. */
    fun objectiveOf(team: CompanyTeam?, objectives: List<Objective>): Objective? {
        val color = team?.color?.lowercase() ?: return null
        return objectives.firstOrNull { it.color?.lowercase() == color }
    }

    /** How far an objective is, 0 to 1. */
    fun ratio(o: Objective): Float = if (o.target > 0) (o.current / o.target).toFloat().coerceIn(0f, 1f) else 0f

    /** A number as the board writes it: 23, 6.1. */
    fun num(d: Double): String = if (d == kotlin.math.floor(d) && !d.isInfinite() && kotlin.math.abs(d) < 1e15) d.toLong().toString() else d.toString()

    /** How much of the line under the header is filled on [day]: the days gone. */
    fun gone(day: Int): Float = ((day - 1).coerceIn(0, DAYS_ALL)).toFloat() / DAYS_ALL

    /**
     * The task the owner typed: [text] (without the words of a day or a rhythm), its [bot], its [due] day ("" for none), its [repeat] (null
     * for none) and the [match], the [start, end) of those words in what was typed (null for none).
     */
    data class Task(val text: String, val bot: String?, val due: String = "", val repeat: Repeat? = null, val match: Pair<Int, Int>? = null)

    /**
     * What a day or a rhythm is read with (#1890). [today]: the day on the owner's calendar ("2026-12-06"). [words]: the words of every
     * offered language but English that the server hands out ([I18n.phrases]) when left out. [due] and [repeat]: what the owner picked by
     * hand, which win: words for them are left in the text. [skip]: the words the owner dropped, which stay plain text.
     */
    data class When(val today: String, val words: Map<String, List<String>>? = null, val due: String = "", val repeat: Repeat? = null, val skip: String = "")

    /**
     * "@Bot text": the bot whose name follows the @ (the longest that fits, any case) and the rest as the task. Anything else is the
     * owner's own task. With [when_], one day or rhythm at the end of the task is read out of it ("Call the bank tomorrow", "@Bookkeeper
     * invoices every Monday", "pay rent 12 Dec": today, tomorrow, a weekday, a day and its month, daily, monthly, every <weekday>);
     * a phrase that would leave no task is no phrase. Web: task() in public/company-floor.js, with the same cases (test/fixtures/quick-add-cases.json).
     */
    fun task(input: String, bots: List<Bot>, when_: When? = null): Task {
        val typed = input.trim()
        val lead = if (typed.isNotEmpty()) input.indexOf(typed) else 0
        var text = typed
        var bot: String? = null
        var at = lead
        if (typed.startsWith("@")) {
            val after = typed.substring(1)
            val fits = bots.filter { b ->
                b.name.isNotEmpty() && after.startsWith(b.name, ignoreCase = true) && (after.length == b.name.length || after[b.name.length].isWhitespace())
            }.maxByOrNull { it.name.length }
            val tail = fits?.let { after.substring(it.name.length) }.orEmpty()
            if (fits != null && tail.isNotBlank()) { text = tail.trim(); bot = fits.id; at = lead + 1 + fits.name.length + (tail.length - tail.trimStart().length) }
        }
        if (when_ == null || when_.today.isEmpty() || text.isEmpty()) return Task(text, bot)
        val found = phraseAt(text, when_) ?: return Task(text, bot)
        if ((found.due.isNotEmpty() && when_.due.isNotEmpty()) || (found.repeat != null && when_.repeat != null)) return Task(text, bot)
        val rest = text.substring(0, found.start).trimEnd { it.isWhitespace() || it == ',' || it == ';' || it == ':' }
        if (rest.isEmpty() || (when_.skip.isNotEmpty() && norm(text.substring(found.start)) == norm(when_.skip))) return Task(text, bot)
        return Task(rest, bot, found.due, found.repeat, at + found.start to at + text.length)
    }

    /** What adding a typed task gives: its [task], the [due] day and [repeat] that were picked by hand, else those read, and the words that were [read] as typed ("" for none). */
    class Adding(val task: Task, val due: String?, val repeat: Repeat?, val read: String)

    /**
     * What adding [input] gives, with the day [due] and the [repeat] the owner picked by hand, which win (words for them stay in the text);
     * [when_]'s own due and repeat are replaced by them. The Add row's preview and what it sends are this one thing.
     */
    fun adding(input: String, bots: List<Bot>, due: String?, repeat: Repeat?, when_: When): Adding {
        val t = task(input, bots, when_.copy(due = due.orEmpty(), repeat = repeat))
        return Adding(t, due?.takeIf { it.isNotEmpty() } ?: t.due.takeIf { it.isNotEmpty() }, repeat ?: t.repeat, t.match?.let { input.substring(it.first, it.second) }.orEmpty())
    }

    /** What opening When over typed words leaves: the typed text without the words that were read, and the day and rhythm now picked. */
    class TakenOver(val typed: String, val due: String?, val repeat: Repeat?)

    /**
     * Opening When over typed words takes them over: the day and rhythm that were read become the owner's picks and the words leave the typed
     * text (the "@Bot" stays), so the picks of When act on them: flipping a weekday, Weekly and None work on what was read, and None is no
     * rhythm though the words said one. With nothing read, the picks and the text stay as they were. Web: takeOver() in public/company-floor.js.
     */
    fun takeOver(input: String, bots: List<Bot>, due: String?, repeat: Repeat?, when_: When): TakenOver {
        val a = adding(input, bots, due, repeat, when_)
        val m = a.task.match
        if (a.read.isEmpty() || m == null) return TakenOver(input, due?.takeIf { it.isNotEmpty() }, repeat)
        return TakenOver(input.substring(0, m.first).trimEnd { it.isWhitespace() || it == ',' || it == ';' || it == ':' }, a.due, a.repeat)
    }

    // ---------- a day or a rhythm at the end of a task (#1890; web: the same in public/company-floor.js) ----------

    private class Phrase(val start: Int, val due: String, val repeat: Repeat?)

    private val EN = mapOf(
        "today" to listOf("today"), "tomorrow" to listOf("tomorrow", "tmrw"), "notAfter" to emptyList(), "daily" to listOf("daily", "every day", "everyday"), "monthly" to listOf("monthly", "every month"),
        "every" to listOf("every", "each"), "on" to listOf("on", "by", "next", "this"), "of" to listOf("of"), "dayWord" to listOf("st", "nd", "rd", "th"),
        "sunday" to listOf("sunday"), "monday" to listOf("monday", "mon"), "tuesday" to listOf("tuesday", "tue", "tues"), "wednesday" to listOf("wednesday"),
        "thursday" to listOf("thursday", "thu", "thur", "thurs"), "friday" to listOf("friday", "fri"), "saturday" to listOf("saturday"),
        "january" to listOf("january", "jan"), "february" to listOf("february", "feb"), "march" to listOf("march", "mar"), "april" to listOf("april", "apr"), "may" to listOf("may"),
        "june" to listOf("june", "jun"), "july" to listOf("july", "jul"), "august" to listOf("august", "aug"), "september" to listOf("september", "sep", "sept"),
        "october" to listOf("october", "oct"), "november" to listOf("november", "nov"), "december" to listOf("december", "dec"),
    )
    private val WEEKDAYS = listOf("sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday")
    private val MONTHS = listOf("january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december")

    // Letters are compared one UTF-16 unit to one, so a place in the folded text is a place in the typed one: a dotted or dotless i is i
    // (Turkish "İ", "ı"), a curly apostrophe is a straight one.
    private fun fold(s: String): String = buildString(s.length) { for (c in s) append(when (c) { 'İ', 'ı' -> 'i'; '’' -> '\''; else -> c.lowercaseChar() }) }
    private fun norm(s: String): String = fold(s).replace(Regex("\\s+"), " ").trim()
    private fun isAlnum(c: Char) = c.isLetterOrDigit()
    private fun isDigit(c: Char) = c in '0'..'9'
    // Chinese and Japanese letters: written without spaces, so a word there may stand against its neighbour.
    private fun isCjk(c: Char?): Boolean { val n = c?.code ?: return false; return n in 0x3040..0x30ff || n in 0x3400..0x4dbf || n in 0x4e00..0x9fff || n in 0xf900..0xfaff }

    private fun folded(list: List<String>): List<String> = list.map { norm(it) }.filter { it.isNotEmpty() }.distinct().sortedByDescending { it.length }

    /** One kind's phrases, English's and the other languages', folded, the longest first. */
    private fun listsOf(w: When): Map<String, List<String>> = EN.mapValues { (k, en) ->
        folded(en + (if (w.words == null) I18n.phrases(k) else w.words[k].orEmpty()))
    }

    /**
     * The words of each language but English, by language ("every@pl" of the words the server hands out): pl to every to its words. Null
     * when the server hands out none (an older server: every language's words then go with any).
     */
    private fun groupsOf(w: When): Map<String, Map<String, List<String>>>? {
        val keys = if (w.words == null) I18n.phraseKinds() else w.words.keys
        val groups = HashMap<String, HashMap<String, List<String>>>()
        for (key in keys) {
            val at = key.indexOf('@')
            if (at <= 0) continue
            groups.getOrPut(key.substring(at + 1)) { HashMap() }[key.substring(0, at)] = folded(if (w.words == null) I18n.phrases(key) else w.words[key].orEmpty())
        }
        return groups.ifEmpty { null }
    }

    /**
     * The `every` and `on` words that go with the weekday or month [kind] written as [f] from [start] to [end]: English's, and those of each
     * language that writes it so, or all of them when the words are not by language. "Call her Monday": Turkish "her" is not with "Monday".
     */
    private fun pairedWith(f: String, start: Int, end: Int, kind: String, l: Map<String, List<String>>, groups: Map<String, Map<String, List<String>>>?): Pair<List<String>, List<String>> {
        if (groups == null) return l.getValue("every") to l.getValue("on")
        val text = norm(f.substring(start, end))
        val langs = groups.values.filter { text in it[kind].orEmpty() }
        return folded(EN.getValue("every") + langs.flatMap { it["every"].orEmpty() }) to folded(EN.getValue("on") + langs.flatMap { it["on"].orEmpty() })
    }

    /**
     * The words after which the tomorrow written as [f] from [start] to [end] means something else (Spanish "por la mañana", German "am Morgen":
     * the morning): those of each language that writes it so, or all of them when the words are not by language.
     */
    private fun notAfterFor(f: String, start: Int, end: Int, l: Map<String, List<String>>, groups: Map<String, Map<String, List<String>>>?): List<String> {
        if (groups == null) return l.getValue("notAfter")
        val text = norm(f.substring(start, end))
        return folded(groups.values.filter { text in it["tomorrow"].orEmpty() }.flatMap { it["notAfter"].orEmpty() })
    }

    private fun skipSpaces(f: String, from: Int): Int { var i = from; while (i > 0 && f[i - 1].isWhitespace()) i--; return i }

    /** Where [p] starts when [f] ends with it at [end] (a space in [p] is any run of spaces), or -1. */
    private fun endsAt(f: String, end: Int, p: String): Int {
        var i = end
        for (j in p.length downTo 1) {
            if (p[j - 1] == ' ') { if (i == 0 || !f[i - 1].isWhitespace()) return -1; i = skipSpaces(f, i) } else { if (i == 0 || f[i - 1] != p[j - 1]) return -1; i-- }
        }
        return i
    }

    /**
     * The start of the longest phrase of [list] that ends at [end], as a word of its own (it starts a word, or against Chinese or Japanese
     * letters), or -1. [bare]: with no word boundary before it (a day's "th" after its number).
     */
    private fun find(f: String, end: Int, list: List<String>, bare: Boolean = false): Int {
        var best = -1
        for (p in list) {
            val s = endsAt(f, end, p)
            if (s < 0 || (best >= 0 && s >= best)) continue
            if (!bare && s > 0 && isAlnum(f[s - 1]) && !isCjk(f[s - 1]) && !isCjk(p[0])) continue
            best = s
        }
        return best
    }

    /** The start of a phrase of [list] that stands before [i], apart from it by a space (or against it in Chinese or Japanese), or -1. */
    private fun before(f: String, i: Int, list: List<String>): Int {
        val e = skipSpaces(f, i)
        val s = find(f, e, list)
        return if (s >= 0 && (e < i || isCjk(f[e - 1]) || isCjk(f[i]))) s else -1
    }

    /** The earliest start of a phrase of any of [kinds] ending at [end]: its start and the kind's place in [kinds], or null. */
    private fun longest(f: String, end: Int, l: Map<String, List<String>>, kinds: List<String>): Pair<Int, Int>? {
        var best: Pair<Int, Int>? = null
        kinds.forEachIndexed { at, k -> val s = find(f, end, l.getValue(k)); if (s >= 0 && (best == null || s < best!!.first)) best = s to at }
        return best
    }

    /** A day number of one or two digits that ends at [end]: its start and the number, or null. */
    private fun digitsAt(f: String, end: Int): Pair<Int, Int>? {
        var s = end
        while (s > 0 && isDigit(f[s - 1]) && end - s < 2) s--
        if (s == end || (s > 0 && isDigit(f[s - 1]))) return null
        return s to f.substring(s, end).toInt()
    }

    /** The day [n] of month [m] (1-12) that comes next from [today] (today itself counts); 29 February waits for a leap year. */
    private fun nextDate(today: String, m: Int, n: Int): String {
        val y = today.substring(0, 4).toInt()
        for (k in 0..8) {
            val day = runCatching { LocalDate(y + k, m, n).toString() }.getOrNull() ?: continue
            if (day >= today) return day
        }
        return ""
    }

    private fun plusDays(day: String, n: Int): String = LocalDate.parse(day).plus(n, DateTimeUnit.DAY).toString()

    /** The phrase at the end of [body]: where it starts, its day and its rhythm, or null. */
    private fun phraseAt(body: String, w: When): Phrase? {
        val f = fold(body)
        val l = listsOf(w)
        val groups = groupsOf(w)
        val end = f.length
        val dow = LocalDate.parse(w.today).dayOfWeek.isoDayNumber % 7
        fun ons(from: Int, on: List<String>): Int { var s = from; repeat(2) { val b = before(f, s, on); if (b < 0) return s; s = b }; return s }
        // A weekday, with "every" before it: a weekly rhythm, else its next day.
        longest(f, end, l, WEEKDAYS)?.let { (start, d) ->
            val (everyWords, onWords) = pairedWith(f, start, end, WEEKDAYS[d], l, groups)
            val s = ons(start, onWords)
            val every = before(f, s, everyWords)
            if (every >= 0) return Phrase(every, "", Repeat(every = "week", days = listOf(d)))
            return Phrase(s, plusDays(w.today, ((d - dow + 6) % 7) + 1), null)
        }
        // A day and its month: "Dec 12", "3rd of January", "12. Dezember", "12月5日".
        var date: Triple<Int, Int, Int>? = null // start, month, day
        var dateOn = l.getValue("on")
        val suffix = find(f, end, l.getValue("dayWord"), true)
        val first = digitsAt(f, if (suffix >= 0) suffix else end) ?: if (suffix >= 0) digitsAt(f, end) else null
        if (first != null) {
            val p = first.first
            val e = skipSpaces(f, p)
            val m = longest(f, e, l, MONTHS)
            if (m != null && (e < p || isCjk(f[e - 1]) || isCjk(f[p]))) { date = Triple(m.first, m.second + 1, first.second); dateOn = pairedWith(f, m.first, e, MONTHS[m.second], l, groups).second }
        }
        if (date == null) {
            val m = longest(f, end, l, MONTHS)
            if (m != null) {
                var e = skipSpaces(f, m.first)
                val of = find(f, e, l.getValue("of"))
                if (of >= 0 && e > of) e = skipSpaces(f, of)
                if (e > 0 && f[e - 1] == '.') e--
                val dw = find(f, e, l.getValue("dayWord"), true)
                val d = digitsAt(f, if (dw >= 0) dw else e)
                if (d != null) { date = Triple(d.first, m.second + 1, d.second); dateOn = pairedWith(f, m.first, end, MONTHS[m.second], l, groups).second }
            }
        }
        if (date != null) {
            val day = nextDate(w.today, date.second, date.third)
            return if (day.isNotEmpty()) Phrase(ons(date.first, dateOn), day, null) else null
        }
        val word = longest(f, end, l, listOf("today", "tomorrow", "daily", "monthly")) ?: return null
        // Spanish "mañana" and German or Dutch "morgen" are the morning too: not tomorrow after the words that make it one ("por la mañana").
        if (word.second == 1 && before(f, word.first, notAfterFor(f, word.first, end, l, groups)) >= 0) return null
        return when (word.second) {
            0 -> Phrase(word.first, w.today, null)
            1 -> Phrase(word.first, plusDays(w.today, 1), null)
            2 -> Phrase(word.first, "", Repeat(every = "day"))
            else -> Phrase(word.first, "", Repeat(every = "month"))
        }
    }

    // ---------- how an objective is shown (#690; web: the same names in public/company-floor.js) ----------

    /** The features that the goal cards (#690) and the leads' plan items and reports (#696) need. */
    const val DISPLAY = "company-display"
    const val LEADS = "company-leads"
    val DISPLAYS = listOf("pace", "bar", "status")
    /** How often a lead reports: "" none. */
    val RHYTHMS = listOf("", "daily", "twice-weekly", "weekly")

    /** The owner's or the Chief's pick, else a pace chart for an objective with a target and its status for one without. */
    fun displayOf(o: Objective): String = o.display?.takeIf { it in DISPLAYS } ?: if (o.target > 0) "pace" else "status"

    enum class Pace { AHEAD, ON, BEHIND }

    /**
     * Where an objective with a target stands against the straight line from 0 on day 1 to its target on day 90: ahead
     * once it is a tenth of the target past the line (or past it at all on day 1, when the line is at 0), on track at or
     * past the line, else behind. Null without a target or a day.
     */
    fun pace(o: Objective, day: Int?): Pace? {
        if (o.target <= 0 || day == null || day <= 0) return null
        val expected = o.target * (minOf(day, DAYS_ALL) - 1) / (DAYS_ALL - 1)
        return when {
            o.current >= expected + o.target / 10 || (expected == 0.0 && o.current > 0) -> Pace.AHEAD
            o.current >= expected -> Pace.ON
            else -> Pace.BEHIND
        }
    }

    /** A point of the pace chart, both ways 0 to 1 (y down, as a canvas draws it). */
    data class Point(val x: Float, val y: Float)

    /**
     * The pace chart: [line] from 0 on day 1 to the target on day 90; [actual] the objective's history before today and
     * its current value today; [ticks] the x of days 30, 60 and 90. The top is the target or the highest value.
     */
    data class Chart(val line: Pair<Point, Point>, val actual: List<Point>, val ticks: List<Pair<Int, Float>>)

    fun chart(o: Objective, day: Int?): Chart {
        val today = (day ?: 1).coerceIn(1, DAYS_ALL)
        val points = o.history.filter { it.day < today } + DayValue(today, o.current)
        val top = maxOf(o.target, points.maxOf { it.value }).takeIf { it > 0 } ?: 1.0
        fun x(d: Int) = (d - 1).toFloat() / (DAYS_ALL - 1)
        fun y(v: Double) = (1 - maxOf(0.0, v) / top).toFloat()
        return Chart(Point(x(1), y(0.0)) to Point(x(DAYS_ALL), y(o.target)), points.map { Point(x(it.day), y(it.value)) }, DAYS.map { it to x(it) })
    }

    /** Day 1 of a running company, when a chart would be a flat line: the home shows where it starts instead. */
    fun firstDay(c: Company): Boolean = c.running && (c.day ?: 0) <= 1

    /** The day of the first check-in (day 30), from the day the company started. */
    fun checkinDate(startedAt: String?, zone: TimeZone = TimeZone.currentSystemDefault()): LocalDate? = startedAt?.let {
        runCatching { (Instant.parse(it) + (29L * 86_400).seconds).toLocalDateTime(zone).date }.getOrNull()
    }

    /** Where its number comes from (#699): the app and when it last gave a number, that its last read failed, or that the first read waits. Null without a source. */
    fun sourceLine(o: Objective, now: Instant = Clock.System.now()): String? {
        val s = o.source?.takeIf { it.app.isNotEmpty() } ?: return null
        val at = s.readAt?.let { NotesWake.ago(it, now) }?.takeIf { it.isNotEmpty() }
        val whenWords = if (s.failed != null) tr("Couldn't update") else at ?: tr("Updating…")
        return "${CompanySetup.appName(s.app)} · $whenWords"
    }

    /** How many of an objective's steps are done. */
    fun stepsDone(o: Objective): Int = o.steps.count { it.done }

    /** The steps with the [i]th ticked or not: sent whole, as the server keeps them. */
    fun ticked(o: Objective, i: Int, done: Boolean): List<ObjectiveStep> = o.steps.mapIndexed { x, s -> if (x == i) s.copy(done = done) else s }

    /** `PUT /api/company/objectives/:id`: the fields given, the steps whole. */
    fun objectiveBody(display: String? = null, steps: List<ObjectiveStep>? = null, done: Boolean? = null): JsonObject = buildJsonObject {
        if (display != null) put("display", display)
        if (steps != null) put("steps", JsonArray(steps.map { s -> buildJsonObject { put("text", s.text); put("done", s.done) } }))
        if (done != null) put("done", done)
    }

    /** The owner's tasks as You lists them: those not done, then the last five done. */
    fun todos(all: List<Todo>): List<Todo> = all.filter { !it.done } + all.filter { it.done }.takeLast(5)
}
