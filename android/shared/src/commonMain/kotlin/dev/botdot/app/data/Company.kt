package dev.botdot.app.data

import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/**
 * The Company (#669, #674; docs/api.md "The Company", ADR 110-112): a place of its own beside the bots, behind the
 * switch "Bots | Company". The owner says what they work on (a site, or an idea in one sentence) with its sources,
 * then goes through the setup's steps About, Team and Start; the server holds every answer, and the app saves each
 * one with PATCH as it is given. Everything here is somebody's text: drawn as text, never as markup.
 */
@Serializable
data class Company(
    val id: String,
    val name: String = "",
    val kind: String = "idea",
    val start: String = "",
    val phase: String = "setup",
    val conversation: Boolean = false,
    val creationZone: String = "",
    val creationSent: Boolean = false,
    val creationReview: String? = null,
    val firstStep: String = "",
    val day: Int? = null,
    val startedAt: String? = null,
    val sources: List<CompanySource> = emptyList(),
    val about: List<AboutCard> = emptyList(),
    /** What its setup asks, screen by screen (#805), on a botdot with `project-screens`; null before, or once it runs. */
    val screens: List<SetupScreen>? = null,
    val stories: List<StoryGroup> = emptyList(),
    val swot: Swot? = null,
    val goal: String = "",
    val never: List<String> = emptyList(),
    val time: String = "",
    /** The target delivery date (#792): a day as YYYY-MM-DD, "none" for no date, "" while not answered. */
    val deliverBy: String = "",
    val suggestions: Suggestions? = null,
    /** The Chief's proposed bots, kept whole: a PATCH of the proposal sends each as it came, with what the app does not draw. */
    val proposal: List<JsonObject>? = null,
    /** The objectives and cards Create puts on its board (#810, [ProjectStarter]), while it is set up. */
    val starter: Starter? = null,
    val teams: List<CompanyTeam> = emptyList(),
    /** Its own bots in no team (`project-bots`, ADR 233), by id. */
    val bots: List<String> = emptyList(),
    val teamChat: List<TeamLine> = emptyList(),
    val canUndo: Boolean = false,
    val facts: Int = 0,
    val objectives: List<Objective> = emptyList(),
    val todos: List<Todo> = emptyList(),
    val events: List<ProjectEvent> = emptyList(),
    val plan: WeekPlan? = null,
    val dispatch: ProjectDispatch? = null,
    val checkins: List<Checkin> = emptyList(),
    val checkin: CheckinDue? = null,
    val suggestion: Suggested? = null,
    val decisions: List<Decision> = emptyList(),
    val updates: ProjectUpdateSetting? = null,
    val lastUpdate: ProjectUpdateReceipt? = null,
    val standup: StandupSetting? = null,
    val standupToday: Standup? = null,
    /** Several projects (#689, #701, #702): its letter's colour in the list, archived (folded under Archived), its folder. */
    val color: String? = null,
    val archived: Boolean = false,
    val folder: ProjectFolder? = null,
    /** Its own Chief chat (`project-chief`), the one botdot's turns about it go to; null until it is made. */
    val chiefChat: String? = null,
    /** The bot the owner picked to run the project in that chat (`project-lead`, ADR 227); null: the Chief does. */
    val lead: String? = null,
    /** The cards made by Claude on its board (#776), on a botdot with `project-cards`. */
    val cards: List<ProjectCard> = emptyList(),
    /** The pieces on its board (#780, [ProjectBoard]); null on a project made before, which shows them all. */
    val board: List<String>? = null,
    /** Where the owner put each tile of its board (#784, [BoardCanvas]); null while botdot places them. */
    val layout: Map<String, List<Double>>? = null,
    /** The Vault logins its cards call the owner's own servers with (#804, [ProjectLogins]). */
    val logins: List<ProjectLogin> = emptyList(),
    /** An ongoing project (#925, shape "ops": a home, a car): no 90 days, no delivery date, a monthly review for the check-ins. */
    val ongoing: Boolean = false,
) {
    val running: Boolean get() = phase == "running"
    val site: Boolean get() = kind == "site"
    fun card(key: String): AboutCard? = about.firstOrNull { it.key == key }
    /** The proposal as the Team step draws it. */
    fun proposed(): List<Proposed>? = proposal?.map { Api.JSON.decodeFromJsonElement(Proposed.serializer(), it) }
}

@Serializable
data class ProjectDispatch(
    val id: String,
    val manager: String? = null,
    val approved: Boolean = false,
    val steps: List<ProjectDispatchStep> = emptyList(),
    val result: String? = null,
)

@Serializable
data class ProjectDispatchStep(
    val bot: String,
    val team: String? = null,
    val task: String,
    val approvals: List<String> = emptyList(),
    val tools: List<String> = emptyList(),
    val status: String? = null,
    val available: ProjectDispatchCapabilities? = null,
)

@Serializable
data class ProjectDispatchCapabilities(
    val tools: List<String> = emptyList(),
    val connections: List<String> = emptyList(),
    val computer: Boolean = false,
)

/** A source; [upload] a file's, kept as it came so a PATCH of the sources keeps the file (#701). */
@Serializable
data class CompanySource(val id: String = "", val kind: String = "file", val name: String = "", val url: String? = null, val size: Long = 0, val upload: JsonObject? = null)

@Serializable
data class AboutCard(val key: String, val question: String = "", val answer: String = "", val chips: List<String>? = null, val open: Boolean = false, val basis: String? = null)

@Serializable
data class StoryGroup(val who: String, val items: List<Story> = emptyList())

@Serializable
data class Story(val text: String, val start: Boolean = true)

@Serializable
data class Swot(
    val strengths: List<String> = emptyList(),
    val weaknesses: List<String> = emptyList(),
    val opportunities: List<String> = emptyList(),
    val threats: List<String> = emptyList(),
    val firstTest: String = "",
)

@Serializable
data class Suggestions(val goal: List<String> = emptyList(), val never: List<String> = emptyList(), val time: List<String> = emptyList(), val basis: String? = null)

/** A team (#669); [report] how often its lead reports (#696): daily, twice-weekly, weekly or none, and [lastReport] its latest. */
@Serializable
data class CompanyTeam(
    val id: String = "",
    val name: String = "",
    val color: String? = null,
    val bots: List<String> = emptyList(),
    val lead: String? = null,
    val report: String? = null,
    val lastReport: TeamReport? = null,
)

/** A lead's latest report (#696): plain text in lines, when, and the bot that wrote it. */
@Serializable
data class TeamReport(val text: String = "", val at: String? = null, val bot: String? = null)

/**
 * An objective of the 90 days (#669): its number now and the one aimed at, in its colour (a team of that colour moves
 * it). How it is shown (#690): [display] pace, bar or status (null: the app picks), [steps] the checklist of one with no
 * number, [done] the tick of one with neither, [history] its last value of each day it changed. [source] the connected app
 * its number is read from (#699).
 */
@Serializable
data class Objective(
    val id: String = "",
    val name: String = "",
    val target: Double = 0.0,
    val current: Double = 0.0,
    val color: String? = null,
    val onTrack: Boolean = false,
    val display: String? = null,
    val steps: List<ObjectiveStep> = emptyList(),
    val done: Boolean = false,
    val history: List<DayValue> = emptyList(),
    val source: ObjectiveSource? = null,
)

/** Where an objective's number is read from (#699): the app, what is read there, when it last gave a number, why the last try failed. */
@Serializable
data class ObjectiveSource(val app: String = "", val what: String = "", val every: String = "daily", val readAt: String? = null, val triedAt: String? = null, val failed: String? = null)

@Serializable
data class ObjectiveStep(val text: String = "", val done: Boolean = false)

@Serializable
data class DayValue(val day: Int = 0, val value: Double = 0.0)

/**
 * An item of the project's To-do (#672, #692): [bot] the bot it is for (none: the owner), [due] a day "YYYY-MM-DD",
 * [repeat] how it comes back once ticked, [by] who added it, [doneAt] when it was ticked.
 */
@Serializable
data class Todo(
    val id: String = "",
    val text: String = "",
    val bot: String? = null,
    val done: Boolean = false,
    val due: String? = null,
    val repeat: Repeat? = null,
    val at: String? = null,
    val by: String? = null,
    val doneAt: String? = null,
    /** The day botdot started the item's bot on it (ADR 190): the item's day, or the day it was added without one. */
    val started: String? = null,
    /** Who wrote its text when that was not the owner (ADR 278): "chief" or a bot's id. */
    val textBy: String? = null,
    /** Who ticked it, kept while it is done (#1887): "you", "chief" or a bot's id. */
    val doneBy: String? = null,
    /** Who works on it and since when (ADR 286; open items only): "Working" on its row is this, never that its bot runs something. */
    val doing: TodoDoing? = null,
    /** Where it stands, one plain line of at most 140 characters, and who wrote it (ADR 286). Drawn as text, never as markup. */
    val note: String? = null,
    val noteBy: String? = null,
    /** What came out of it (ADR 286): a file of the project's folder, a card of its board or a run. */
    val result: TodoResult? = null,
)

/** Who works on a to-do item ("chief" or a bot's id) and since when (an ISO time), as a bot or the Chief recorded it (ADR 286). */
@Serializable
data class TodoDoing(val by: String = "", val since: String = "")

/** What came out of a to-do item (ADR 286): [kind] `file` (its [ref] a path from the project's folder), `card` (a card's id) or `run` (a run's id, with [bot], the bot that made the run: its chat is where the run is; an item from before has none). */
@Serializable
data class TodoResult(val kind: String = "", val ref: String = "", val bot: String? = null)

/** How a to-do item repeats (#692): every day, on weekdays ([days], 0 is Sunday), on a day of the month, or every [n] days. */
@Serializable
data class Repeat(val every: String = "day", val days: List<Int>? = null, val day: Int? = null, val n: Int? = null)

/** An event of the project's calendar (#695): its day, its time or none (whole-day), who added it. */
@Serializable
data class ProjectEvent(val id: String = "", val title: String = "", val day: String = "", val time: String? = null, val by: String? = null)

/** A decision the owner made (#694): [by] "you", "chief", "bot" or "checkin" (then [day] and [decision] as a check-in's). */
@Serializable
data class Decision(val id: String = "", val text: String = "", val why: String? = null, val at: String? = null, val by: String = "you", val bot: String? = null, val day: Int? = null, val decision: String? = null)

/** When the morning standup runs (#698). */
@Serializable
data class StandupSetting(val on: Boolean = true, val time: String = "09:00")

/** Today's standup (#698): each team lead's three lines; a lead without [StandupLead.at] did not answer. */
@Serializable
data class Standup(val day: String = "", val leads: List<StandupLead> = emptyList())

@Serializable
data class StandupLead(val team: String = "", val bot: String = "", val done: String? = null, val next: String? = null, val blocked: String? = null, val asks: Boolean = false, val at: String? = null)

/** The week's plan the Chief drafts (#673): each item with the objective it moves, approved or waiting for the owner. */
@Serializable
data class WeekPlan(val items: List<PlanItem> = emptyList(), val approved: Boolean = false, val week: String? = null, val converted: Boolean = false)

/** An item of the week's plan: the objective it moves, and the team that does it (#696). */
@Serializable
data class PlanItem(val text: String = "", val objective: String? = null, val team: String? = null)

/** A check-in the owner answered: day 30, 60 or 90, and keep, change or stop. */
@Serializable
data class Checkin(val day: Int = 0, val decision: String = "")

/** The check-in that waits for the owner (#673): its day, and each objective on track or behind. */
@Serializable
data class CheckinDue(val day: Int = 0, val objectives: List<Objective> = emptyList())

/** The bot the Chief suggests as the company grows (#673), with why and the team it would join. */
@Serializable
data class Suggested(val name: String = "", val description: String = "", val why: String = "", val team: String? = null)

/** `POST /api/company/checkins`: the company, and with Stop how many jobs it switched off. */
@Serializable
data class CheckinAnswer(val company: Company, val paused: Int = 0)

@Serializable
data class TeamLine(val who: String = "chief", val text: String = "", val undo: Boolean = false)

/** A bot the Chief proposed for the team (#671): its card on the Team step. */
@Serializable
data class Proposed(
    val key: String,
    val name: String = "",
    val description: String = "",
    val owns: List<String> = emptyList(),
    val connects: List<String> = emptyList(),
    val routines: String = "",
    val routinesOn: Boolean = true,
    val asksFirst: String = "rules",
    val preview: String = "",
    val team: String = "",
    val color: String? = null,
    val from: String? = null,
    val bot: String? = null,
    /** [bot] is one of the owner's bots that joins as it is (ADR 244): nothing is made or set of it. */
    val existing: Boolean = false,
    val computer: Boolean = false,
    val logins: List<Need> = emptyList(),
    val ssh: List<Need> = emptyList(),
    val prompt: String = "",
    val tools: List<String> = emptyList(),
    val cron: String? = null,
    val schedule: String? = null,
)

/** A Vault login or SSH key a proposed bot must reach (#808): what the Chief named, and the entry once one is matched or picked. */
@Serializable
data class Need(val need: String = "", val id: String? = null, val name: String? = null)

/** What the Chief suggests for one group's stories: `POST /api/company/stories/suggest`. */
@Serializable
data class StoryIdeas(val stories: List<String> = emptyList(), val group: String = "")

/** The company as the app holds it: [company] null when the account has none, or the server has no Company. */
data class CompanyHeld(val company: Company?)

/** A source picked on the start screen before Go: a link, or a file on its way up ([upload] once it is there). */
@Serializable
data class SourceDraft(val id: String, val kind: String, val name: String, val url: String? = null, val size: Long = 0, val upload: Attachment? = null, val failed: Boolean = false) {
    val uploading: Boolean get() = kind == "file" && upload == null && !failed
}

/**
 * One screen of a new idea's setup as the server sends it (#805): a `question` ([key], its [question], the [label]
 * its answer shows on in the review, the [basis] of its chips), `stories`, `delivery` or `review` (with the SWOT when
 * [swot]).
 */
@Serializable
data class SetupScreen(val screen: String, val key: String? = null, val question: String? = null, val label: String? = null, val basis: String? = null, val swot: Boolean = false, val draft: Boolean = false)

/** Where a new idea's setup stands on the About step: one of its questions, the stories, the delivery date or the review. */
sealed interface AboutScreen {
    /** The [index]th of the setup's questions ([CompanySetup.questions]). */
    data class Question(val index: Int) : AboutScreen
    data object Stories : AboutScreen
    /** The delivery date as its own question (#800), after the stories. */
    data object Delivery : AboutScreen
    data object Review : AboutScreen
}

object CompanySetup {
    const val FEATURE = "company"
    /** Several projects (#689, ADR 120): `GET /api/company/list` answers them all. */
    const val MANY = "projects-many"
    const val ABOUT = "company-about"
    const val TEAM = "company-team"
    /** A project started empty (#788): no setup, no team; it opens on its blank board. */
    const val EMPTY = "project-empty"
    /** The target delivery date (#792): `deliverBy` on the project. */
    const val DELIVERY = "project-delivery"
    /** The setup's steps, as the bar shows them. */
    val STEPS = listOf("about", "team", "start")
    /** The setup's screens from the server (#805): `screens` on the project. */
    const val SCREENS_FEATURE = "project-screens"
    /** The five questions a server before #805 asks every new idea (lib/company-chief.js IDEA). */
    val IDEA = listOf("who", "today", "why", "signal", "test")
    /** The words for the groups of "I want my <who> to…". */
    val WHO = listOf("users", "customers", "clients", "members", "students", "team", "partners")
    /** What "Asks first" may be. */
    val ASKS = listOf("rules", "every", "never")
    /** Several chips picked for one answer are joined with this. */
    const val SEP = "; "
    const val MAX_SOURCES = 20

    fun shows(features: Collection<String>?): Boolean = features != null && FEATURE in features

    private val OUT = Json { encodeDefaults = true; explicitNulls = false }

    fun of(answer: String): Company = Api.JSON.decodeFromString(Company.serializer(), answer)
    /** `GET /api/company` and the feed's `company` event: `{ company }`, the company or null. */
    fun held(element: JsonElement?): CompanyHeld =
        CompanyHeld((element as? JsonObject)?.let { Api.JSON.decodeFromJsonElement(Company.serializer(), it) })
    fun held(answer: String): CompanyHeld = held((Api.JSON.parseToJsonElement(answer) as? JsonObject)?.get("company"))

    fun creationText(text: String): String = text.trim().replace(Regex("\\s+"), " ")

    /** `POST /api/company`: what the owner works on, and the sources that are ready (a file still on its way is left out). */
    fun startBody(start: String, sources: List<SourceDraft>, creationKey: String? = null): JsonObject = buildJsonObject {
        put("start", if (creationKey != null) creationText(start) else start.trim())
        if (creationKey != null) { put("conversation", true); put("key", creationKey) }
        put("sources", sourcesJson(sources))
    }

    /** `POST /api/company` for an empty project (#788): named [name], with the sources added on the start screen. */
    fun emptyBody(name: String, sources: List<SourceDraft> = emptyList()): JsonObject = buildJsonObject {
        put("empty", true)
        put("name", name)
        put("sources", sourcesJson(sources))
    }

    private fun sourcesJson(sources: List<SourceDraft>) = buildJsonArray {
        sources.forEach { s ->
            when {
                s.kind == "link" && s.url != null -> add(buildJsonObject { put("kind", "link"); put("url", s.url); put("name", s.name) })
                s.kind == "file" && s.upload != null -> add(buildJsonObject { put("kind", "file"); put("name", s.name); put("upload", OUT.encodeToJsonElement(Attachment.serializer(), s.upload)) })
            }
        }
    }

    /** A link as the owner typed it, named without its scheme. */
    fun link(id: String, typed: String): SourceDraft? {
        val url = typed.trim().takeIf { it.isNotEmpty() } ?: return null
        return SourceDraft(id, "link", url.replace(Regex("^https?://", RegexOption.IGNORE_CASE), ""), url)
    }

    /** The step on screen: Start once the team is made, else the one last chosen, else About. */
    fun stepOf(c: Company, chosen: String?): String = if (c.running) "start" else chosen?.takeIf { it in STEPS } ?: "about"

    /** A new idea's screens: the server's (#805), or as a server before it asks: the five questions, the stories, the delivery date, the review with the SWOT. */
    fun screens(c: Company): List<SetupScreen> = c.screens ?: (IDEA.map { SetupScreen("question", key = it) } +
        listOf(SetupScreen("stories"), SetupScreen("delivery"), SetupScreen("review", swot = true)))
    /** The keys of its questions, in the order it asks them. */
    fun questions(c: Company): List<String> = screens(c).filter { it.screen == "question" }.mapNotNull { it.key }
    fun hasStories(c: Company): Boolean = screens(c).any { it.screen == "stories" }
    fun hasSwot(c: Company): Boolean = screens(c).lastOrNull { it.screen == "review" }?.swot == true
    /**
     * Whether going on to [to] starts the SWOT: past the questions and the stories, once the answers it is written from
     * are all given. It is written once, so one started after the first question kept only that answer (#2383).
     */
    fun startsSwot(to: AboutScreen): Boolean = to !is AboutScreen.Question && to != AboutScreen.Stories
    /**
     * The SWOT's answer [r] taken over the project shown [now]: its SWOT and the count of facts it adds to, so what
     * was saved while it was written stays (#2383).
     */
    fun withSwot(now: Company?, r: Company): Company = if (now != null && now.id == r.id) now.copy(swot = r.swot, facts = r.facts) else r
    /** The question screen of [key], with its words and its basis, or null. */
    fun questionScreen(c: Company, key: String): SetupScreen? = screens(c).firstOrNull { it.screen == "question" && it.key == key }

    /**
     * Where a new idea starts on the About step: the first question neither answered nor skipped; then the review
     * once the SWOT is written (or, in a setup without one, the delivery date is set); else the screen after the
     * questions. [delivery] false: the project is asked for no delivery date (an ongoing one, #925, or an older server).
     */
    fun startScreen(c: Company, delivery: Boolean): AboutScreen {
        if (c.site) return AboutScreen.Review
        val i = questions(c).indexOfFirst { c.card(it)?.open == true }
        if (i >= 0) return AboutScreen.Question(i)
        if (if (hasSwot(c)) c.swot != null else c.deliverBy.isNotEmpty()) return AboutScreen.Review
        return after(c, AboutScreen.Question(questions(c).size - 1), delivery)
    }

    /** How many ticks a new idea's screens have under the step bar (#800): one a screen. */
    fun count(c: Company): Int = screens(c).size

    /** Which tick [s] is: 0 to [count] - 1, the review the last one (an ongoing project's screens have no delivery date). */
    fun tick(c: Company, s: AboutScreen): Int {
        val q = questions(c).size
        val stories = if (hasStories(c)) 1 else 0
        return when (s) {
            is AboutScreen.Question -> s.index
            AboutScreen.Stories -> q
            AboutScreen.Delivery -> q + stories
            AboutScreen.Review -> count(c) - 1
        }
    }

    /** The screen after [s] on a new idea's way; [delivery] false: the server has no delivery date (#792). */
    fun after(c: Company, s: AboutScreen, delivery: Boolean): AboutScreen = when (s) {
        is AboutScreen.Question -> if (s.index + 1 < questions(c).size) AboutScreen.Question(s.index + 1)
            else if (hasStories(c)) AboutScreen.Stories else if (delivery) AboutScreen.Delivery else AboutScreen.Review
        AboutScreen.Stories -> if (delivery) AboutScreen.Delivery else AboutScreen.Review
        else -> AboutScreen.Review
    }

    /** The screen before [s] on a new idea's way, or null on the first; [delivery] false: the server has no delivery date (#792). */
    fun before(c: Company, s: AboutScreen, delivery: Boolean): AboutScreen? {
        val last = AboutScreen.Question(questions(c).size - 1)
        return when (s) {
            is AboutScreen.Question -> if (s.index > 0) AboutScreen.Question(s.index - 1) else null
            AboutScreen.Stories -> last
            AboutScreen.Delivery -> if (hasStories(c)) AboutScreen.Stories else last
            AboutScreen.Review -> if (delivery) AboutScreen.Delivery else if (hasStories(c)) AboutScreen.Stories else last
        }
    }

    /** The previous question's answer, shown as a chip over [key]'s question (#800): what its chips build on; null on the first or when skipped. */
    fun previous(c: Company, key: String): String? {
        val keys = questions(c)
        val i = keys.indexOf(key).takeIf { it > 0 } ?: return null
        return split(c.card(keys[i - 1])?.answer.orEmpty()).firstOrNull()
    }

    /**
     * The review's rows (#800), one list: a new idea's answers and its stories (where it has them), a site's cards as it read them,
     * then the goal, what the team never does without asking, the time (an idea's only) and the delivery date.
     */
    fun reviewKeys(c: Company, delivery: Boolean): List<String> = buildList {
        if (c.site) c.about.forEach { add("about:" + it.key) }
        else {
            questions(c).forEach { add("about:$it") }
            if (hasStories(c)) add("stories")
        }
        add("goal"); add("never")
        if (!c.site) add("time")
        if (delivery) add("deliverBy")
    }

    /**
     * What a question's chips are made from (#787): the basis its screen carries (#805), or, from a server before it,
     * as lib/company-chief.js `basis` hashes it: the answers before [key] in [IDEA]'s order (any other key, the
     * review's: all five). Chips of another basis are asked for again.
     */
    fun basis(c: Company, key: String): String {
        val screen = questionScreen(c, key) ?: screens(c).lastOrNull { it.screen == "review" }.takeIf { key !in questions(c) }
        screen?.basis?.let { return it }
        val i = IDEA.indexOf(key).let { if (it < 0) IDEA.size else it }
        val text = IDEA.take(i).joinToString("\n") { k -> c.card(k)?.answer.orEmpty() }
        var h = 5381L
        for (ch in text) h = ((h * 33) xor ch.code.toLong()) and 0xFFFFFFFFL
        return h.toString(16)
    }

    fun split(answer: String): List<String> = answer.split(SEP).map { it.trim() }.filter { it.isNotEmpty() }

    /** [about] with [key] answered ("" is skipped): closed, and added when the read did not have it. */
    fun answered(about: List<AboutCard>, key: String, answer: String, question: String): List<AboutCard> =
        if (about.any { it.key == key }) about.map { if (it.key == key) it.copy(answer = answer, open = false) else it }
        else about + AboutCard(key, question, answer)

    /** A chip question's picks after a tap on [chip]: on or off, one at a time unless [multi]. */
    fun pick(picked: List<String>, chip: String, multi: Boolean): List<String> =
        if (chip in picked) picked - chip else if (multi) picked + chip else listOf(chip)

    /** The chips a question shows: the Chief's, then what is picked and what the owner wrote, each once. */
    fun chips(chief: List<String>, picked: List<String>, own: List<String>): List<String> = (chief + picked + own).distinct()

    /** [groups] with a story for [who] (a new group when it has none); the first three of a group Start. Null: nothing to add. */
    fun addStory(groups: List<StoryGroup>, who: String, typed: String): List<StoryGroup>? {
        val text = typed.replace(Regex("\\s+"), " ").trim()
        if (text.isEmpty()) return null
        val g = groups.firstOrNull { it.who == who }
        if (g != null && g.items.any { it.text.equals(text, ignoreCase = true) }) return null
        return if (g == null) groups + StoryGroup(who, listOf(Story(text, true)))
        else groups.map { if (it.who == who) it.copy(items = it.items + Story(text, it.items.size < 3)) else it }
    }

    /** [who]'s story [text] to Start or not. */
    fun setStart(groups: List<StoryGroup>, who: String, text: String, start: Boolean): List<StoryGroup> =
        groups.map { g -> if (g.who != who) g else g.copy(items = g.items.map { if (it.text == text) it.copy(start = start) else it }) }

    /** [who]'s story [text] taken off, its group too when it was the last. */
    fun dropStory(groups: List<StoryGroup>, who: String, text: String): List<StoryGroup> =
        groups.map { g -> if (g.who != who) g else g.copy(items = g.items.filter { it.text != text }) }.filter { it.items.isNotEmpty() }

    /** The Chief's ideas for [who] that are not written yet. */
    fun ideas(ideas: List<String>, groups: List<StoryGroup>, who: String): List<String> {
        val have = groups.filter { it.who == who }.flatMap { g -> g.items.map { it.text.lowercase() } }.toSet()
        return ideas.filter { it.lowercase() !in have }
    }

    /** The words the "<who>" chooser offers: the group the Chief finds missing first, then the usual ones not used yet. */
    fun whoWords(groups: List<StoryGroup>, who: String, missing: String): List<String> {
        val used = groups.map { it.who }.toSet()
        return (listOfNotNull(missing.takeIf { it.isNotEmpty() && it != who }) + WHO).distinct().filter { it != who && !(it in used && it != missing) }
    }

    /** The proposal with one bot changed: the fields of [change] laid over it, the rest as it came. */
    fun edited(proposal: List<JsonObject>, key: String, change: Map<String, JsonElement>): List<JsonObject> =
        proposal.map { if (it.keyOf() == key) JsonObject(it + change) else it }

    fun removed(proposal: List<JsonObject>, key: String): List<JsonObject> = proposal.filter { it.keyOf() != key }

    private fun JsonObject.keyOf(): String? = (this["key"] as? JsonPrimitive)?.content

    /** The PATCH of a proposal, about cards or stories: the list as the server keeps it. */
    fun patch(proposal: List<JsonObject>): JsonObject = JsonObject(mapOf("proposal" to JsonArray(proposal)))
    fun patchAbout(about: List<AboutCard>): JsonObject = JsonObject(mapOf("about" to OUT.encodeToJsonElement(ListSerializer(AboutCard.serializer()), about)))
    fun patchStories(groups: List<StoryGroup>): JsonObject = JsonObject(mapOf("stories" to OUT.encodeToJsonElement(ListSerializer(StoryGroup.serializer()), groups)))
    fun patchText(field: String, value: String): JsonObject = buildJsonObject { put(field, value) }
    fun patchLines(field: String, value: List<String>): JsonObject = JsonObject(mapOf(field to JsonArray(value.map(::JsonPrimitive))))
    /** The PATCH of the sources (#701): those kept as they came, then [added] (a link `{ kind, url, name }`, a file `{ kind, name, upload }`). */
    fun patchSources(kept: List<CompanySource>, added: List<JsonObject> = emptyList()): JsonObject =
        JsonObject(mapOf("sources" to JsonArray(kept.map { OUT.encodeToJsonElement(CompanySource.serializer(), it) } + added)))
    /** A link added as a source: named without its scheme. */
    fun linkSource(typed: String): JsonObject? = link("", typed)?.let { s -> buildJsonObject { put("kind", "link"); put("url", s.url); put("name", s.name) } }
    fun fileSource(name: String, upload: Attachment): JsonObject = buildJsonObject { put("kind", "file"); put("name", name); put("upload", OUT.encodeToJsonElement(Attachment.serializer(), upload)) }
    /** The PATCH of the objectives (#701): each as it is, so what the app does not draw is kept by its id. */
    fun patchObjectives(list: List<Objective>): JsonObject = JsonObject(mapOf("objectives" to JsonArray(list.map { OUT.encodeToJsonElement(Objective.serializer(), it) })))

    /** The connected apps a proposed bot needs and the account has not connected: [connected] null while not known. */
    fun missing(p: Proposed, connected: Set<String>?): List<String> = if (connected == null) emptyList() else p.connects.filter { it !in connected }

    /** A bot's copy is in the team already ("Added"). */
    fun added(proposal: List<Proposed>, bot: String): Boolean = proposal.any { it.from == bot }

    /** The server takes the owner's bots into the proposal as they are (ADR 244). */
    const val EXISTING_FEATURE = "setup-existing-bots"
    /** The most of them picked at once. */
    const val JOIN_MOST = 10

    /** The proposal with [picked] bots joining as they are, in the proposal's first team. */
    fun joined(proposal: List<JsonObject>, bots: List<Bot>, picked: List<String>): List<JsonObject> {
        val team = proposal.firstNotNullOfOrNull { (it["team"] as? JsonPrimitive)?.content?.takeIf(String::isNotEmpty) }.orEmpty()
        val there = proposal.mapNotNull { (it["bot"] as? JsonPrimitive)?.content }
        return proposal + (picked - there.toSet()).mapNotNull { id -> bots.firstOrNull { it.id == id } }.map { b ->
            buildJsonObject { put("existing", true); put("bot", b.id); put("name", b.name); put("description", b.description); put("team", team) }
        }
    }

    /** The account's bots "Add existing bot" (Duplicate) and "Add a bot" (as they are, ADR 244) list: not those in the proposal. */
    fun existing(bots: List<Bot>, proposal: List<Proposed>): List<Bot> = bots.filter { b -> proposal.none { it.bot == b.id } }

    private val APP_NAMES = mapOf("gmail" to "Gmail", "googlecalendar" to "Google Calendar", "github" to "GitHub", "slack" to "Slack", "notion" to "Notion",
        "googledocs" to "Google Docs", "googlesheets" to "Google Sheets", "linkedin" to "LinkedIn", "hubspot" to "HubSpot", "stripe" to "Stripe")
    fun appName(slug: String): String = APP_NAMES[slug] ?: slug.replaceFirstChar { it.uppercase() }

    /** A value of the feed's `company` event, or null for an event of another kind. */
    fun event(ev: FeedEvent): CompanyHeld? = if (ev.type == FEATURE && "company" in ev.data) held(ev.data["company"].takeIf { it !is JsonNull }) else null
}

/** One update rhythm, with schedule words supplied by the server. */
@Serializable
data class ProjectUpdateSetting(val every: String = "existing", val schedules: List<String> = emptyList())

@Serializable
data class ProjectUpdateReceipt(val key: String = "", val at: String = "", val botId: String? = null, val chatId: String? = null, val error: String? = null)

object ProjectUpdates {
    const val FEATURE = "project-updates"
    fun choices(setting: ProjectUpdateSetting?) = (if (setting?.every == "existing" || setting == null) listOf("existing") else emptyList()) + listOf("off", "daily", "twice-weekly", "weekly")
}
