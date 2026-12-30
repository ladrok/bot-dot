package dev.botdot.app.data

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

// A project as a phone draws it, for both phones (ADR 242, #1366): the spaces, a project's board, its teams and its
// chats, from the rules of the Android app's Company screens (ui/CompanyHome.kt, ui/ProjectTree.kt,
// ui/ProjectCardsRow.kt, ui/ProjectSettings.kt). The iPhone draws [ProjectState] and hands each tap to [ProjectDesk].

/** The rules of a project's page that Android's Compose code held: both phones read them here. */
object ProjectRules {
    /** A bot's open question, while it is not working: what its key and its row say. */
    fun question(b: Bot): String? = b.asks?.text?.takeIf { !b.running }?.replace('\n', ' ')?.take(120)

    /** What a bot's key says under its name: its question, what it does now while it works, else what it is for. */
    fun lineOf(b: Bot, line: String?): String = question(b) ?: if (b.running) OpeningLine.status(line, working = true) else b.description

    /** The words the project's "New bot" starts a Chief chat with (ADR 233). */
    fun newBotWords(c: Company): String = tr("A new bot for {project}:", "project" to c.name.ifBlank { c.start }) + " "

    /** The words a team's "New bot" starts a Chief chat with. */
    fun newBotWords(c: Company, t: CompanyTeam): String =
        tr("A new bot for the {team} team in {project}:", "team" to t.name, "project" to c.name.ifBlank { c.start }) + " "

    /** The bots a team's "+" offers: those not in it, the ones in another team last and saying which. */
    fun offered(c: Company, t: CompanyTeam, bots: List<Bot>): List<Bot> =
        CompanyFloor.addable(c, t, bots).map { (b, other) -> if (other != null) b.copy(description = tr("In {team}", "team" to other)) else b }

    /** What waits for the owner in the project's own Chief chat: its unread replies and the Chief's cards asked in it. */
    fun chiefWaiting(c: Company, chief: ChiefOverview?, needs: Needs?): Int {
        val id = c.chiefChat ?: return 0
        return (chief?.chats?.firstOrNull { it.id == id }?.unread ?: 0) + needs?.asks.orEmpty().count { it.chatId == id }
    }

    /** The default chat's count (ADR 235): the Chief's whole count for [Spaces.CHIEF], else the project's own chat's. */
    fun chatWaiting(route: String, c: Company, chief: ChiefOverview?, needs: Needs?): Int =
        if (route == Spaces.CHIEF) chief?.unread ?: 0 else chiefWaiting(c, chief, needs)

    /**
     * What a team's row says it is at (ADR 205): who waits, by name, then its chat ("Needs you: Ada, Team chat"), the
     * first two and "+N"; else how many of its bots work; else nothing. [asks] true: it is drawn as waiting.
     */
    data class TeamWord(val text: String, val asks: Boolean)

    /** Whether [b] counts as working in its team's row ("2 working"): the page's [info] says so, or the bot is running. */
    fun working(info: CompanyFloor.Info, b: Bot): Boolean = info.working(b.id) || b.running

    /** How many of a team's [bots] are working, for [teamWord]. */
    fun workingCount(info: CompanyFloor.Info, bots: List<Bot>): Int = bots.count { working(info, it) }

    fun teamWord(w: Spaces.TeamWait, bots: List<Bot>, working: Int): TeamWord {
        val who = w.bots.mapNotNull { id -> bots.firstOrNull { it.id == id }?.name } + if (w.chat > 0) listOf(tr("Team chat")) else emptyList()
        val whoText = if (who.size > 2) "${who.take(2).joinToString(", ")} +${who.size - 2}" else who.joinToString(", ")
        return when {
            who.isNotEmpty() -> TeamWord(tr("Needs you: {who}", "who" to whoText), true)
            working > 0 -> TeamWord(trn(working, "{n} working", "{n} working"), false)
            else -> TeamWord("", false)
        }
    }

    /** A count on a head or a space: "99+" past 99 (Android's ProjectChiefButton). */
    fun countText(n: Int): String = if (n > 99) "99+" else n.toString()

    /** The words "Change direction" on a check-in starts a Chief chat with: the day's, or the ongoing project's monthly review. */
    fun checkinWords(c: Company, day: Int, monthly: Boolean): String {
        val project = c.name.ifBlank { c.start }
        return (if (monthly) tr("Monthly review of {project}: I want to change direction.", "project" to project)
        else tr("Day {n} check-in of {project}: I want to change direction.", "n" to day, "project" to project)) + " "
    }

    /** How long a card's ask may be (Android's ask field). */
    const val ASK_MAX = 200

    /** When a file of the Files tile changed, in this phone's zone ([ProjectFiles.whenOf]). */
    fun fileWhen(at: Long): String = ProjectFiles.whenOf(at)

    /** A team's chat (#697): the group of team [teamId], on a botdot that has team chats; null otherwise. */
    fun teamChat(features: Collection<String>?, groups: List<Group>, teamId: String): String? =
        if (features != null && Groups.TEAM_CHATS in features) Groups.teamChat(groups, teamId)?.id else null

    /** A team's chip under the project's title (web: teamChipsHTML): its bots, the lead first; its chat, which a tap opens; whether something waits in it. */
    data class TeamChip(val team: CompanyTeam, val bots: List<Bot>, val chat: String, val asks: Boolean)

    /** One chip per team that has bots and a chat, in the project's order: a tap opens the team's chat, so the owner needs no second screen. */
    fun teamChips(c: Company, bots: List<Bot>, features: Collection<String>?, groups: List<Group>, waits: Map<String, Spaces.TeamWait>): List<TeamChip> =
        ManyProjects.branches(c, bots).mapNotNull { b ->
            val chat = teamChat(features, groups, b.team.id) ?: return@mapNotNull null
            val w = waits[b.team.id] ?: Spaces.TeamWait()
            TeamChip(b.team, b.bots, chat, w.bots.isNotEmpty() || w.chat > 0)
        }
}

/**
 * A bot's key on a project's page: the bot as it is now, its line, whether it asks, whether it leads its team (the
 * first when none is set, as Android's team panel says "Lead"), and whether its head wears the crown: a lead of more
 * than one.
 */
data class ProjectKey(val bot: Bot, val line: String, val asks: Boolean, val lead: Boolean, val crown: Boolean = false)

/**
 * A team's row: its keys (the lead first), what it is at ([word]), and its chat's group, when there is one. [report]: its
 * lead's latest report, which its panel shows under the bots (`company-leads`, #696); null: none, or a botdot without leads.
 */
data class ProjectTeam(val team: CompanyTeam, val keys: List<ProjectKey>, val word: String, val asks: Boolean, val chat: String?, val objective: Objective?, val report: LatestReport? = null)

/** A team lead's latest report as its panel shows it (Android's Reports): its words, when it came ([time]), and the bot that wrote it, when it is known. */
data class LatestReport(val text: String, val time: String, val bot: Bot?) {
    companion object {
        /** [team]'s latest report, on a botdot with `company-leads` ([features]); null when there is none to show. */
        fun of(team: CompanyTeam, bots: List<Bot>, features: Collection<String>?): LatestReport? {
            if (CompanyFloor.LEADS !in features.orEmpty()) return null
            val r = team.lastReport?.takeIf { it.text.isNotBlank() } ?: return null
            return LatestReport(r.text, chatClock(r.at), bots.firstOrNull { it.id == r.bot })
        }
    }
}

/** The project's default chat (ADR 235), as its field at the bottom shows it. [bot]: the Project Manager's chat; else the Chief's ([route]). */
data class ProjectChat(val route: String, val bot: Bot?, val name: String, val waiting: Int)

/** Everything a project's page draws, at one moment. */
class ProjectState(
    /** The botdot has projects (`company`): the switch of spaces is there, also before the first project. */
    val shows: Boolean,
    /** Every open project as the switch lists it, with what waits in it. */
    val spaces: List<Spaces.Space>,
    /** The project on screen; null before it is read, or while none is. */
    val project: Company?,
    val loaded: Boolean,
    val error: String?,
    val name: String,
    val color: String,
    /** Its gear: the settings, from a botdot with `project-settings`. */
    val settings: Boolean,
    /** Tidy up the board, from a botdot with `board-tidy`, on a running project. */
    val tidy: Boolean,
    /** Its settings' Project updates (`project-updates`), else each lead's report rhythm (`company-leads`); the morning standup (`project-standup`). */
    val updates: Boolean = false,
    val rhythms: Boolean = false,
    val standup: Boolean = false,
    /** Its settings' Vault logins (`project-logins`). */
    val logins: Boolean = false,
    /** A card's menu steps its text size (`card-text-size`, [ProjectCards.TEXT_SIZE]). */
    val sizes: Boolean = false,
    /** Its Overview as a page (ADR 236), from a botdot with `project-overview` but not `overview-board`: drawn again when the features come. */
    val overview: Boolean = false,
    /**
     * The overview is the board (`overview-board`, ADR 245): Needs you at the top when something waits ([needsYou]),
     * then Current work and Blockers ([overviewTop]), and Latest replies at the end ([replies]), from [recorded]; the
     * teams leave the board for its Team entry (ADR 238).
     */
    val board: Boolean = false,
    /** Its teams' rows and own bots on the page; with overview-board on its Team page instead (ADR 238). */
    val teamsOnBoard: Boolean = true,
    /** The Team entry beside the gear, which opens that Team page: with overview-board only (Android's Team button). */
    val teamEntry: Boolean = false,
    val recorded: OverviewState = OverviewState(),
    val needsYou: NeedsYou? = null,
    val overviewTop: List<String> = emptyList(),
    val replies: Boolean = false,
    /** The calendar tile (#695, `project-calendar` and the board's "calendar" piece). */
    val calendar: Boolean = false,
    /** The board's "teams" piece: the bot the Chief suggests (Add or dismiss), and New team. */
    val suggested: Suggested? = null,
    val addsTeam: Boolean = false,
    /** New team's bots to pick from, those in no team first ([ManyProjects.teamCandidates]). */
    val teamCandidates: List<Bot> = emptyList(),
    /** The To-do panel (#692, the board's "todo" piece): what it holds under its filter; null where the board has none. */
    val todo: ProjectTodo.Panel? = null,
    /** An item of the To-do on its way in: Add waits. */
    val adding: Boolean = false,
    /** A check-in's answer on its way ([ProjectDesk.answerCheckin]): its buttons wait. */
    val answeringCheckin: Boolean = false,
    /** The board as the owner arranged it on the canvas (#784): each tile where it stands; null: the usual flow. */
    val canvas: Map<String, BoardCanvas.R>? = null,
    val tidying: Boolean,
    /** The Chief's head beside the gear: the project's own Chief chat (`project-chief`), and what waits there. */
    val chief: Boolean,
    val chiefName: String,
    val chiefWaiting: Int,
    /** The Project Manager's head, from a botdot with `project-manager-bot`. */
    val manager: Bot?,
    /** "Day N of 90" over the board; null when the board doesn't show the days. */
    val day: Int?,
    /** What waits in this project only (#841), what stops its bots' work first. */
    val needs: List<Waiting>,
    /** The objectives on the board, the goal when there are none. */
    val goals: List<Objective>,
    val goal: String,
    /** The cards row (#776): null where the board has no cards. */
    val cards: List<ProjectCards.Slot>?,
    /** The cards built a moment ago: a green outline for a few seconds. */
    val fresh: Set<String>,
    /** Words a card's ask was refused with: back in its field when it opens again. */
    val refused: String?,
    /** The card whose ask is open: [ProjectCards.NEW], a card's id (its Change), or null; a phone keeps it over a new screen ([ProjectDesk.restoreCard]). */
    val asking: String? = null,
    /** Text sizes picked in a card's menu that botdot hasn't answered yet: drawn at once ([textSize]). */
    private val sizing: Map<String, Double> = emptyMap(),
    /** The board's pieces not on it yet, offered under a new card's ask. */
    val pieces: List<String>,
    val teams: List<ProjectTeam>,
    /** The project's own bots in no team (ADR 233), from a botdot with `project-bots`. */
    val ownBots: Boolean,
    val own: List<ProjectKey>,
    /** What "Add bot" offers: the account's bots not in the project. None: the Chief is asked for a new one. */
    val addable: List<Bot>,
    /** A change of the project's own bots is on its way: one at a time, each sends the whole list. */
    val ownSaving: Boolean,
    /** The Files tile: a running project's folder, on a botdot with `project-files`, and its newest files. */
    val filesTile: Boolean,
    val folder: ProjectFolder?,
    /** What botdot last said of the files (null before its first answer, `off` while the computer is), and why the last read failed. */
    val files: RecentFiles?,
    val filesError: String?,
    /** The default chat's field at the bottom; null while it isn't known. */
    val chat: ProjectChat?,
    /** Project Manager choices in the settings: the Chief (null) or one of the project's bots. */
    val leadChoices: List<Bot>,
    /** The account's bots, for a team's editor in the settings (a bot may be in several teams, ADR 199). */
    val bots: List<Bot> = emptyList(),
    /** What a failed tap said, once per [noticeCount]. */
    val notice: String?,
    val noticeCount: Int,
    /**
     * How many times botdot refused a save of the arranged board ([ProjectDesk.arrange]). The canvas remembers the places of a
     * dragged tile until the board it was drawn from changes, and a refusal changes nothing it can see: it starts again from
     * the saved board when this count moves (#1884; web: public/board-canvas-view.js save).
     */
    val arrangeRefused: Int = 0,
    /**
     * The check-in that waits (Android's CheckinCard): the 90-day one under the days line, or, on an ongoing project
     * (days off), its monthly review ([monthly]), which stands alone in the `days` tile and the flow. Null for none.
     */
    val checkin: CheckinDue? = null,
    val monthly: Boolean = false,
    /**
     * The chat the board's pencil opens ([CardEdit.chatOf], ADR 276): the Project Manager's, else the project's own
     * Chief chat; null where the pencil is not drawn (no `card-edit`, the project is not running, no chat to open).
     */
    val editChat: ProjectChats.Open? = null,
    /** A goal's menu has Change ([GoalAsk.shows], `objective-change`) and Remove ([GoalAsk.removes], `objective-remove`). */
    val goalChange: Boolean = false,
    val goalRemove: Boolean = false,
    /** The team chips under the project's title (#1513): with overview-board only, as Android's. */
    val chips: List<ProjectRules.TeamChip> = emptyList(),
    /** A board never arranged on a botdot with `project-layout`: a long press on it may start the canvas ([ProjectDesk.arrangeFirst], ADR 130). */
    val arrangeable: Boolean = false,
    /** The project's dispatch plan card (`project-dispatch`), and an Approve or Stop of it on its way: its buttons wait. */
    val dispatch: ProjectFaces.Dispatch? = null,
    val dispatching: Boolean = false,
    /** How far the files on their way to its sources are ([ProjectSources.add]); null for none. */
    val uploading: String? = null,
) {
    val running: Boolean get() = project?.running == true
    /** The Files tile's one line under its title in place of a list: coming, unavailable, the computer off, none; null with files ([ProjectFiles.line]). */
    val filesLine: String? get() = ProjectFiles.line(files, filesError)
    /** Why the Files tile's last read failed ([ProjectFiles.problem]); null when it did not. */
    val filesProblem: String? get() = ProjectFiles.problem(files, filesError)
    /** On a phone (ADR 147): the arranged board's tiles in the order its column reads them. */
    val order: List<String>? get() = canvas?.let(BoardCanvas::order)
    /** How tall the arranged board's canvas is, in its units. */
    val canvasHeight: Int get() = canvas?.let(BoardCanvas::height) ?: 0
    /** The size card [k]'s text is drawn at: the one just picked in its menu, until botdot answers; else botdot's. */
    fun textSize(k: ProjectCard): Double = sizing[k.id] ?: k.textSize
    /** A failed card that needs a login to one of the owner's servers the project has none for (#804): it names the server and offers Add login. */
    fun addsLogin(k: ProjectCard): Boolean = logins && k.failed && k.needsLogin != null
}

/**
 * The project on a phone's screen, for both phones (ADR 242): what [ProjectState] says, from the shared [Store], and
 * what each tap sends. A change botdot answers is taken into the Store ([Store.tookProject]), so the page and the
 * switch follow it at once; a refused one says why ([ProjectState.notice]) and reads the project again.
 */
class ProjectDesk(
    private val store: Store, private val api: Api, private val scope: CoroutineScope, private val outlive: CoroutineScope = scope,
    /** How long an Undo line stands: [UNDO_MS] of the clock; a test says when its time is over instead. */
    private val wait: suspend (Long) -> Unit = { delay(it) },
) {
    /** What the page holds beside the Store: the card's ask that is open, cards on their way off, the Files tile's files. */
    private data class Local(
        val open: String? = null, val refused: String? = null, val closing: Set<String> = emptySet(), val removing: Set<String> = emptySet(),
        val fresh: Set<String> = emptySet(), val files: ProjectFiles.Read = ProjectFiles.Read(), val tidying: Boolean = false, val ownSaving: Boolean = false,
        /** The projects whose Chief chat is being made: a second tap meanwhile asks nothing. */
        val openingChief: Set<String> = emptySet(),
        val notice: String? = null, val noticeCount: Int = 0, val arrangeRefused: Int = 0,
        /** Each card's text size on its way to botdot: the last one picked, and which pick it was ([sizePicks]). */
        val sizing: Map<String, Pair<Int, Double>> = emptyMap(), val sizePicks: Int = 0,
        /** The project an ask kept over a new screen was open in ([restoreCard]): another one shown first closes it. */
        val restoredFor: String? = null,
        /** The To-do's filter (ProjectTodo.FILTERS), and an item on its way in. */
        val todoFilter: String = "all", val adding: Boolean = false,
        /** What waits for Undo (#1882): to-dos ticked a moment ago and deleted ones, and cards removed (`removing` holds them till their DELETE is answered, `removed` those whose Undo still stands). */
        val held: ProjectTodo.Held = ProjectTodo.Held(), val removed: Set<String> = emptySet(),
        /** A check-in's answer on its way: a second tap meanwhile sends nothing. */
        val answeringCheckin: Boolean = false,
        /** The board's overview tiles' snapshot (overview-board), read while the page is followed. */
        val recorded: OverviewState = OverviewState(),
        /** Goals on their way off: gone from the board before botdot answers, back when it refuses. */
        val removingGoals: Set<String> = emptySet(),
        /** An Approve or Stop of the dispatch plan on its way: a second tap meanwhile sends nothing. */
        val dispatching: Boolean = false,
    )
    private val local = MutableStateFlow(Local())

    /**
     * Checks a flag and sets it in one compare-and-set of [local]: of two taps at once, from any thread, only the one
     * that gets true goes on.
     */
    private inline fun claim(crossinline taken: (Local) -> Boolean, crossinline set: (Local) -> Local): Boolean {
        var won = false
        local.update { if (taken(it)) { won = false; it } else { won = true; set(it) } }
        return won
    }
    private var cardsBefore: List<ProjectCard> = emptyList()
    private var cardsOf: String? = null
    private var filesJob: Job? = null
    private var overviewJob: Job? = null
    private val _state = MutableStateFlow(stateOf(null, emptyList(), null, null, null, emptyList(), null, null, null, emptyMap(), ChiefName.role, Local(), emptyList()))
    /** Everything the page draws; each change of the Store or of a tap here sends a new one. */
    val state: StateFlow<ProjectState> = _state

    init {
        val parts = combine(store.version.value, store.projectList, store.company.value, store.bots.value, store.groups.value) { v, l, c, b, g -> Parts(v, l, c, b, g) }
        val others = combine(store.waiting, store.chief.value, store.needs.value, store.lines.lines, store.chiefName) { w, ch, n, l, name -> Others(w, ch, n, l, name) }
        scope.launch {
            combine(parts, others, store.company.error, local, Underway.going) { p, o, e, x, going -> Drawn(p, o, e, x, going) }.collect { (p, o, e, x, going) ->
                fresh(p.company?.company)
                _state.value = stateOf(p.version, p.list, p.company, p.bots, p.groups, o.waiting, o.chief, o.needs, e, o.lines, o.name, x, going)
            }
        }
    }

    private data class Drawn(val parts: Parts, val others: Others, val error: String?, val local: Local, val going: List<Underway.Going>)
    private class Parts(val version: VersionInfo?, val list: List<Company>, val company: CompanyHeld?, val bots: List<Bot>?, val groups: List<Group>?)
    private class Others(val waiting: List<Waiting>, val chief: ChiefOverview?, val needs: Needs?, val lines: Map<String, String>, val name: String)

    /** A card that was building and is ready now is fresh for four seconds. Another project closes the ask that was open. */
    private fun fresh(c: Company?) {
        if (c == null) return
        if (cardsOf != c.id) {
            local.update { if (cardsOf != null || (it.restoredFor != null && it.restoredFor != c.id)) it.copy(open = null, refused = null, restoredFor = null) else it.copy(restoredFor = null) }
            cardsOf = c.id; cardsBefore = c.cards; return
        }
        val built = ProjectCards.justBuilt(cardsBefore, c.cards)
        cardsBefore = c.cards
        if (built.isEmpty()) return
        local.update { it.copy(fresh = it.fresh + built) }
        scope.launch {
            delay(FRESH_MS)
            local.update { it.copy(fresh = it.fresh - built) }
        }
    }

    private fun stateOf(
        version: VersionInfo?, list: List<Company>, held: CompanyHeld?, botsNow: List<Bot>?, groupsNow: List<Group>?, waiting: List<Waiting>,
        chief: ChiefOverview?, needs: Needs?, error: String?, lines: Map<String, String>, chiefName: String, x: Local, going: List<Underway.Going>,
    ): ProjectState {
        val features = version?.features
        val f = features.orEmpty()
        val bots = botsNow.orEmpty()
        val groups = groupsNow.orEmpty()
        val projects = Spaces.projects(features, list, held?.company)
        val c = held?.company
        fun on(k: String) = c != null && ProjectBoard.shows(c, k)
        val asks = { id: String -> (waiting.count { it.bot == id }) + if (bots.firstOrNull { it.id == id }?.let(ProjectRules::question) != null) 1 else 0 }
        val info = CompanyFloor.Info(asks = asks, working = { id -> bots.firstOrNull { it.id == id }?.running == true }) // as Android's CompanyHome
        fun key(b: Bot, lead: Boolean, crown: Boolean = false) = ProjectKey(b, ProjectRules.lineOf(b, lines["bot:${b.id}"]), asks(b.id) > 0, lead, crown)
        val here = if (c == null) emptyList() else Spaces.underLeads(c, Spaces.needsIn(c, waiting, groups), bots).sortedBy { if (it.act != null) 0 else 1 }
        val waits = if (c == null) emptyMap() else Spaces.teamWaits(c, waiting, groups, bots.filter { ProjectRules.question(it) != null }.map { it.id })
        val teams = if (c == null) emptyList() else ManyProjects.branches(c, bots).map { br ->
            val t = br.team
            val word = ProjectRules.teamWord(waits[t.id] ?: Spaces.TeamWait(), bots, ProjectRules.workingCount(info, br.bots))
            ProjectTeam(t, br.bots.mapIndexed { i, b -> key(b, b.id == t.lead || (t.lead == null && i == 0), b.id == t.lead && br.bots.size > 1) }, word.text, word.asks, ProjectRules.teamChat(features, groups, t.id), CompanyFloor.objectiveOf(t, c.objectives),
                LatestReport.of(t, bots, features))
        }
        val route = Spaces.defaultChat(c, botsNow, features)
        val chat = if (c == null || route == null) null else {
            val manager = route.takeIf { it.startsWith("bot/") }?.removePrefix("bot/")?.let { id -> bots.firstOrNull { it.id == id } }
            if (manager != null) ProjectChat(route, manager, manager.name, manager.unread)
            else ProjectChat(route, null, chiefName, ProjectRules.chatWaiting(route, c, chief, needs))
        }
        val ownBots = ProjectBots.FEATURE in f
        val board = c != null && ProjectOverview.BOARD in f
        val needsYou = if (board && c != null) Overviews.needsYou(c, here, needs, x.recorded.snapshot?.questions().orEmpty()) else null
        val cards = if (c != null && ProjectCards.shows(features, c)) ProjectCards.slots(c.cards, x.open?.takeIf { it == ProjectCards.NEW || c.cards.any { k -> k.id == it } }, x.closing, x.removing, x.removed) else null
        val filesTile = c != null && ProjectFiles.FEATURE in f && on(ProjectFiles.PIECE) && c.phase == "running" && c.folder != null
        return ProjectState(
            shows = CompanySetup.shows(features),
            spaces = Spaces.list(projects, bots, waiting, groups, needs),
            project = c,
            loaded = held != null,
            error = error,
            name = c?.let(ManyProjects::nameOf) ?: tr("New project"),
            color = c?.color ?: ManyProjects.DEFAULT_COLOR,
            settings = c != null && ManyProjects.SETTINGS in f,
            tidy = c != null && c.phase == "running" && ManyProjects.TIDY in f,
            updates = ProjectUpdates.FEATURE in f,
            rhythms = ProjectUpdates.FEATURE !in f && CompanyFloor.LEADS in f,
            standup = ProjectUpdates.FEATURE !in f && ProjectStandup.FEATURE in f,
            overview = c != null && Overviews.page(f),
            board = board,
            teamsOnBoard = !board,
            teamEntry = board,
            recorded = x.recorded,
            needsYou = needsYou,
            overviewTop = if (board) listOf("work", "blockers").filter(::on) else emptyList(),
            replies = board && on("replies"),
            calendar = c != null && ProjectCalendar.FEATURE in f && on("calendar"),
            suggested = c?.suggestion?.takeIf { on("teams") },
            addsTeam = on("teams"),
            teamCandidates = if (c != null && on("teams")) ManyProjects.teamCandidates(c, bots) else emptyList(),
            todo = if (c != null && on("todo")) ProjectTodo.panel(c, bots, x.todoFilter, features, x.held) else null,
            adding = x.adding,
            answeringCheckin = x.answeringCheckin,
            canvas = c?.let { BoardCanvas.arranged(f, it.layout, tilesOf(f, it, board, cards, filesTile, x.removingGoals)) },
            arrangeable = c != null && BoardCanvas.FEATURE in f && BoardCanvas.arranged(f, c.layout, tilesOf(f, c, board, cards, filesTile, x.removingGoals)) == null,
            checkin = c?.takeIf { on("days") || it.ongoing }?.checkin,
            monthly = c != null && !on("days") && c.ongoing,
            editChat = if (c != null) CardEdit.chatOf(c, f.toList(), bots) else null,
            goalChange = GoalAsk.shows(f),
            goalRemove = GoalAsk.removes(f),
            chips = if (c != null && board) ProjectRules.teamChips(c, bots, features, groups, waits) else emptyList(),
            dispatch = c?.dispatch?.takeIf { ProjectFaces.DISPATCH in f }?.let { ProjectFaces.dispatch(it, bots, c.teams) },
            dispatching = x.dispatching,
            logins = c != null && ProjectLogins.FEATURE in f,
            sizes = c != null && ProjectCards.TEXT_SIZE in f,
            tidying = x.tidying,
            chief = c != null && ManyProjects.CHIEF in f,
            chiefName = chiefName,
            chiefWaiting = if (c == null) 0 else ProjectRules.chiefWaiting(c, chief, needs),
            manager = if (c != null && ManyProjects.MANAGER_BOT in f) ManyProjects.manager(c, bots) else null,
            day = c?.day?.takeIf { on("days") },
            needs = here,
            // With "Show as" (#690) the objectives are the board's "goals" piece; before it, always on the whiteboard.
            goals = if (c == null) emptyList() else if (CompanyFloor.DISPLAY !in f || on("goals")) c.objectives.filter { it.id !in x.removingGoals } else emptyList(),
            goal = c?.goal.orEmpty(),
            cards = cards,
            fresh = x.fresh,
            refused = x.refused,
            asking = x.open?.takeIf { it == ProjectCards.NEW || c?.cards.orEmpty().any { k -> k.id == it } },
            sizing = x.sizing.mapValues { it.value.second },
            pieces = if (c != null && x.open == ProjectCards.NEW) ProjectBoard.missing(f, c) else emptyList(),
            teams = teams,
            ownBots = ownBots,
            own = if (c == null || !ownBots) emptyList() else c.bots.mapNotNull { id -> bots.firstOrNull { it.id == id } }.map { key(it, false) },
            addable = if (c == null) emptyList() else ProjectBots.addable(c, bots),
            ownSaving = x.ownSaving,
            filesTile = filesTile,
            folder = c?.folder,
            files = x.files.files,
            filesError = x.files.error,
            chat = chat,
            leadChoices = if (c == null) emptyList() else ManyProjects.leadChoices(c, bots),
            bots = bots,
            notice = x.notice,
            noticeCount = x.noticeCount,
            arrangeRefused = x.arrangeRefused,
            uploading = ProjectSources.words(going, api, c?.id),
        )
    }

    /** The tiles the board has now, a goal on its way off not among them (the arranged board and the first arrange read the same). */
    private fun tilesOf(f: List<String>, c: Company, board: Boolean, cards: List<ProjectCards.Slot>?, files: Boolean, removing: Set<String>): List<String> =
        BoardCanvas.tiles(f, c, false, board, cards, files).filterNot { it.startsWith("goal:") && it.removePrefix("goal:") in removing }

    private fun say(text: String?) = local.update { it.copy(notice = text ?: tr("That didn't work"), noticeCount = it.noticeCount + 1) }

    private fun company(): Company? = store.company.value.value?.company

    /** Shows project [id] (the switch picked it): the Store reads the projects first when it hasn't yet. */
    fun show(id: String) {
        store.showProject(id)
        scope.launch { runCatching { store.company.refresh() } }
    }

    /** Pull to refresh: the project, the bots and what waits. */
    @Throws(Exception::class)
    suspend fun refresh() = coroutineScope {
        listOf(store.company, store.bots, store.groups, store.needs, store.chief).map { async { it.refresh() } }.awaitAll()
        Unit
    }

    /** Sends [block]; its answer is the project as botdot has it now. A refusal says why and reads the project again. Whether it went. */
    private suspend fun call(block: suspend (Api) -> Company): Boolean = try {
        store.tookProject(block(api))
        true
    } catch (e: CancellationException) {
        throw e
    } catch (e: Exception) {
        say(e.message)
        scope.launch { runCatching { store.company.refresh() } }
        false
    }

    // ---------- the head of the page ----------

    /**
     * Tidy up (web: Company.tidyHTML): the project's Chief arranges the board, asked in its chat, whose id comes back ("" for
     * none). A refusal is said; once asked, the project is read again, and its chat opens even when that read fails.
     */
    @Throws(Exception::class)
    suspend fun tidy(): String {
        if (!claim({ it.tidying }) { it.copy(tidying = true) }) return ""
        return try {
            val s = _state.value
            val seen = s.project?.let { c -> BoardCanvas.seen(store.version.value.value?.features.orEmpty(), c, s.cards, s.filesTile) }
            api.tidyBoard(seen).also { if (it.isNotEmpty()) runCatching { store.company.refresh() } }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            say(e.message); ""
        } finally {
            local.update { it.copy(tidying = false) }
        }
    }

    /**
     * The project's own Chief chat (ADR 230), made on the first tap: its id, or "" when it couldn't be opened (said)
     * or is being made by a tap before, which opens it. Android's CompanyUi.openChief has the same rules.
     */
    @Throws(Exception::class)
    suspend fun chiefChat(): String {
        val c = company() ?: return ""
        c.chiefChat?.takeIf { it.isNotEmpty() && (!c.conversation || c.creationSent) }?.let { return it }
        if (!claim({ c.id in it.openingChief }) { it.copy(openingChief = it.openingChief + c.id) }) return ""
        return try {
            val chat = api.projectChiefChat(c.id)
            if (company()?.id == c.id && chat.isNotEmpty()) { store.company.refresh(); chat } else ""
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            say(e.message ?: tr("Couldn't open the chat")); ""
        } finally {
            local.update { it.copy(openingChief = it.openingChief - c.id) }
        }
    }

    // ---------- the cards (#776) ----------

    /** New card, or a card's Change: its ask field opens in its place. [id]: [ProjectCards.NEW] or the card's. */
    fun openCard(id: String) = local.update { it.copy(open = id, refused = null) }

    /** The ask field's Close: nothing is sent. */
    fun closeCard() = local.update { it.copy(open = null) }

    /**
     * The ask that was open in [project], and the words refused in it, as a phone kept them over a new screen (Android's
     * rotation); shown with another project first, it is closed.
     */
    fun restoreCard(project: String?, open: String?, refused: String?) =
        local.update { it.copy(open = open?.takeIf { project != null }, refused = refused, restoredFor = project) }

    /** The ask field's Send: a new card, or the card's Change; whether botdot took it. Refused, the field opens again with the words, unless another project is shown by now (the phone keeps the words of each, #2638). */
    @Throws(Exception::class)
    suspend fun ask(text: String): Boolean {
        val words = text.trim()
        if (words.isEmpty()) return false
        val open = local.value.open ?: return false
        val of = cardsOf
        closeCard()
        val ok = call { if (open == ProjectCards.NEW) it.addCard(words) else it.changeCard(open, words) }
        if (!ok && cardsOf == of) local.update { it.copy(open = open, refused = words) }
        return ok
    }

    /** An answer to a card's question: a choice, or the words typed under them. */
    @Throws(Exception::class)
    suspend fun answer(card: String, text: String): Boolean {
        if (text.isBlank()) return false
        return call { it.answerCard(card, text.trim()) }
    }

    /** X on a card's questions: it leaves the row at once, before the server answers. */
    @Throws(Exception::class)
    suspend fun closeQuestions(card: String) = leave(card, closing = true) { it.cancelCard(card) }

    @Throws(Exception::class)
    suspend fun refreshCard(card: String) { call { it.refreshCard(card) } }

    /**
     * A card's text drawn [size] times its normal size (its menu's small and large A), at once ([ProjectState.textSize]).
     * Whether botdot took it; refused, it said why and the card is drawn at botdot's size again, unless a later step is
     * on its way: an earlier one is overtaken.
     */
    @Throws(Exception::class)
    suspend fun sizeCard(card: String, size: Double): Boolean {
        var mine = 0
        local.update { mine = it.sizePicks + 1; it.copy(sizing = it.sizing + (card to (mine to size)), sizePicks = mine) }
        try { return call { it.sizeCard(card, size) } } finally {
            local.update { if (it.sizing[card]?.first == mine) it.copy(sizing = it.sizing - card) else it }
        }
    }

    /** The week's plan: Approve, or a change asked of the Chief in [text]. True once botdot took it. */
    @Throws(Exception::class)
    suspend fun approvePlan(): Boolean = call { it.approvePlan() }

    @Throws(Exception::class)
    suspend fun changePlan(text: String): Boolean = text.trim().takeIf { it.isNotEmpty() }?.let { t -> call { it.changePlan(t) } } ?: false

    /** Add a decision: [typed] split into the decision and its reason ([ProjectDecisions.split]); nothing typed, nothing sent. */
    @Throws(Exception::class)
    suspend fun addDecision(typed: String): Boolean = ProjectDecisions.split(typed).takeIf { it.text.isNotEmpty() }?.let { d -> call { it.addDecision(d) } } ?: false

    @Throws(Exception::class)
    suspend fun deleteDecision(id: String): Boolean = call { it.deleteDecision(id) }

    /** The To-do's filter: All, You, Bots or Done. */
    fun todoFilter(filter: String) { if (filter in ProjectTodo.FILTERS) local.update { it.copy(todoFilter = filter) } }

    /**
     * An item ticked done, or back open. A tick still goes out at once; the item stays drawn, struck through, for
     * [UNDO_MS] as "Done · Undo" ([ProjectTodo.Held.done]) where the open filters would drop it, and [untickTodo] ticks it off again.
     */
    @Throws(Exception::class)
    suspend fun tickTodo(id: String, done: Boolean) {
        val keep = done && local.value.todoFilter != "done"
        if (keep) local.update { it.copy(held = it.held.copy(done = it.held.done + id, reopening = it.held.reopening - id)) }
        val ok = call { it.tickTodo(id, done) }
        // The line stands [UNDO_MS] from botdot's answer: it shows "Done · Undo" only once the item is done there.
        if (keep && ok) hold("done:$id") { local.update { it.copy(held = it.held.copy(done = it.held.done - id)) } }
        else if (keep) local.update { it.copy(held = it.held.copy(done = it.held.done - id)) }
    }

    /** Undo of a tick: the item is open again (drawn so at once; botdot takes back a repeat's next item). False when the time was over. */
    @Throws(Exception::class)
    suspend fun untickTodo(id: String): Boolean {
        if (!release("done:$id")) return false
        local.update { it.copy(held = it.held.copy(reopening = it.held.reopening + id)) }
        call { it.tickTodo(id, false) }
        local.update { it.copy(held = it.held.copy(done = it.held.done - id, reopening = it.held.reopening - id)) }
        return true
    }

    /**
     * An item's Delete: the owner's alone, on a botdot with the full To-do. It leaves the list at once as "Deleted · Undo"
     * ([ProjectTodo.Held.deleted]); the DELETE is sent after [UNDO_MS], or when the page goes, and [undoDeleteTodo] sends nothing
     * at all: no new id, no repeat chain lost, no second start of its bot (ADR 190). A refusal brings the item back.
     */
    @Throws(Exception::class)
    suspend fun deleteTodo(id: String) {
        val project = company()?.id
        local.update { it.copy(held = it.held.copy(deleted = it.held.deleted + id, sent = it.held.sent - id)) }
        hold("del:$id") {
            local.update { it.copy(held = it.held.copy(sent = it.held.sent + id)) }
            try { call { it.deleteTodo(id, project) } } finally { local.update { it.copy(held = it.held.copy(deleted = it.held.deleted - id, sent = it.held.sent - id)) } }
        }
    }

    /** Undo of a Delete: the item is back and nothing was sent. False when its DELETE had gone. */
    fun undoDeleteTodo(id: String): Boolean {
        if (!release("del:$id")) return false
        local.update { it.copy(held = it.held.copy(deleted = it.held.deleted - id)) }
        return true
    }

    /**
     * An item edited (#1882): only what differs from the item is sent ([ProjectTodo.changes], never `by`); nothing differs, nothing
     * is sent. When the owner's move makes a bot start on it, the notice says so, worked out from the item as botdot answers it
     * ([ProjectTodo.startLine]). Whether it went.
     */
    @Throws(Exception::class)
    suspend fun editTodo(id: String, e: ProjectTodo.Edit): Boolean {
        val t = company()?.todos?.firstOrNull { it.id == id } ?: return false
        val fields = ProjectTodo.changes(t, e)
        if (fields.isEmpty()) return true
        if (!call { it.updateTodo(id, fields) }) return false
        val now = company()?.todos?.firstOrNull { it.id == id }
        val start = ProjectTodo.startLine(t, now)
        if (start != null) say(ProjectTodo.startWords(start, store.bots.value.value.orEmpty().firstOrNull { it.id == now?.bot }?.name.orEmpty()))
        return true
    }

    /**
     * Add a task: [typed] ("@Bot text" gives it to that bot), for [who] (a bot's id; null: the owner), on [due] and
     * repeating as [repeat], with the full To-do; before it, its text and bot only. True when it went in (the field
     * empties); one at a time.
     */
    @Throws(Exception::class)
    suspend fun addTodo(typed: String, who: String?, due: String?, repeat: Repeat?): Boolean = add(CompanyFloor.task(typed, store.bots.value.value.orEmpty()), who, due, repeat)

    /**
     * [addTodo] that also reads a day or a rhythm at the end of [typed] ("Call the bank tomorrow", "@Bookkeeper invoices every Monday", #1890):
     * the day and rhythm the owner picked win, and the words they [dropped] in the Add row stay in the text. The row shows what it understood
     * with [ProjectTodo.preview]; a server without the full To-do takes the text and bot only, so its words are read by nobody.
     */
    @Throws(Exception::class)
    suspend fun addTyped(typed: String, who: String?, due: String?, repeat: Repeat?, dropped: String = ""): Boolean {
        val bots = store.bots.value.value.orEmpty()
        if (ProjectTodo.FEATURE !in store.version.value.value?.features.orEmpty()) return add(CompanyFloor.task(typed, bots), who, due, repeat)
        val a = CompanyFloor.adding(typed, bots, due, repeat, CompanyFloor.When(today = ProjectTodo.today(), skip = dropped))
        return add(a.task, who, a.due, a.repeat)
    }

    private suspend fun add(t: CompanyFloor.Task, who: String?, due: String?, repeat: Repeat?): Boolean {
        if (t.text.isEmpty() || !claim({ it.adding }, { it.copy(adding = true) })) return false
        return try {
            if (ProjectTodo.FEATURE in store.version.value.value?.features.orEmpty()) call { it.addTodo(t.text, t.bot ?: who, due, repeat) }
            else call { it.addTodo(t.text, t.bot) }
        } finally {
            local.update { it.copy(adding = false) }
        }
    }
    /**
     * The arranged board after a tile was moved or resized ([BoardCanvas.drag]): sent whole, and botdot merges it with the
     * tiles this app does not draw (#1884). A refusal is said, the project read again and counted ([ProjectState.arrangeRefused]).
     */
    @Throws(Exception::class)
    suspend fun arrange(layout: Map<String, BoardCanvas.R>): Boolean {
        val went = call { it.setLayout(BoardCanvas.raw(layout)) }
        if (!went) local.update { it.copy(arrangeRefused = it.arrangeRefused + 1) }
        return went
    }

    /**
     * A long press on a board never arranged, where the canvas is drawn (ADR 130, ADR 273): every tile it has is put on
     * the canvas, each at the first free spot in the order the column reads them, and that is saved. False where there
     * is nothing to start (no `project-layout`, already arranged, no tile) or botdot refused (said).
     */
    @Throws(Exception::class)
    suspend fun arrangeFirst(): Boolean {
        val s = _state.value
        val c = s.project ?: return false
        if (!s.arrangeable) return false
        val ids = tilesOf(store.version.value.value?.features.orEmpty(), c, s.board, s.cards, s.filesTile, local.value.removingGoals)
        if (ids.isEmpty()) return false
        return arrange(BoardCanvas.complete(emptyMap(), ids))
    }

    /** What an answer to a check-in came to: whether botdot took it, and for "change" the words the Chief chat starts with. */
    class CheckinResult(val went: Boolean, val words: String)

    /**
     * Keep going, Change direction or Stop on the check-in that waits (Android's CheckinCard): the answer's project is
     * taken into the page; Stop says how many jobs of the project's bots it switched off; Change direction hands back
     * the words that start a Chief chat about it ([ProjectRules.checkinWords]). A refusal says why. One answer at a time
     * ([ProjectState.answeringCheckin]): a tap while one is on its way sends nothing.
     */
    @Throws(Exception::class)
    suspend fun answerCheckin(day: Int, decision: String): CheckinResult {
        val c = company() ?: return CheckinResult(false, "")
        val monthly = !ProjectBoard.shows(c, "days") && c.ongoing
        if (!claim({ it.answeringCheckin }) { it.copy(answeringCheckin = true) }) return CheckinResult(false, "")
        val d = try {
            api.answerCheckin(day, decision)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            say(e.message)
            scope.launch { runCatching { store.company.refresh() } }
            return CheckinResult(false, "")
        } finally {
            local.update { it.copy(answeringCheckin = false) }
        }
        store.tookProject(d.company)
        if (decision == "stop") say(trn(d.paused, "Switched off {n} job of the project's bots.", "Switched off {n} jobs of the project's bots."))
        return CheckinResult(true, if (decision == "change") ProjectRules.checkinWords(c, day, monthly) else "")
    }

    /** A goal's Remove: off the board at once; a refusal puts it back (said). */
    @Throws(Exception::class)
    suspend fun removeGoal(id: String): Boolean {
        local.update { it.copy(removingGoals = it.removingGoals + id) }
        try { return call { it.removeObjective(id) } } finally { local.update { it.copy(removingGoals = it.removingGoals - id) } }
    }

    /** A goal's "Show as" (#690): pace, bar or status; the one it shows already sends nothing. */
    @Throws(Exception::class)
    suspend fun setGoalDisplay(id: String, display: String): Boolean {
        val o = company()?.objectives?.firstOrNull { it.id == id } ?: return false
        if (display !in CompanyFloor.DISPLAYS || display == CompanyFloor.displayOf(o)) return false
        return call { it.setObjective(id, display = display) }
    }

    /**
     * A tick of a goal's [index]th step, the steps sent whole ([CompanyFloor.ticked]); [index] null: the one tick, Done,
     * of a goal without steps. A goal or step not on the board sends nothing.
     */
    @Throws(Exception::class)
    suspend fun tickGoal(id: String, index: Int?, done: Boolean): Boolean {
        val o = company()?.objectives?.firstOrNull { it.id == id } ?: return false
        if (index == null) return if (o.steps.isEmpty()) call { it.setObjective(id, done = done) } else false
        if (index !in o.steps.indices) return false
        return call { it.setObjective(id, steps = CompanyFloor.ticked(o, index, done)) }
    }

    /** A goal's Change (#820): [text] sent to the Chief, and the id of the Chief chat it started ("" when refused, said, or nothing typed). */
    @Throws(Exception::class)
    suspend fun askGoalChange(id: String, text: String): String {
        val words = text.trim()
        if (words.isEmpty()) return ""
        return try {
            api.askObjectiveChange(id, words)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            say(e.message); ""
        }
    }

    /**
     * A card's Remove: it stands as "Removed · Undo" ([ProjectCards.Slot.Removed]) in its place for [UNDO_MS], then the DELETE is
     * sent (or when the page goes); [undoRemoveCard] sends nothing at all. A refusal puts the card back.
     */
    @Throws(Exception::class)
    suspend fun removeCard(card: String) {
        val project = company()?.id
        local.update { it.copy(removing = it.removing + card, removed = it.removed + card) }
        hold("card:$card") {
            local.update { it.copy(removed = it.removed - card) }
            try { call { it.removeCard(card, project) } } finally { local.update { it.copy(removing = it.removing - card, removed = it.removed - card) } }
        }
    }

    /** Undo of a Remove: the card is back and nothing was sent. False when its DELETE had gone. */
    fun undoRemoveCard(card: String): Boolean {
        if (!release("card:$card")) return false
        local.update { it.copy(removing = it.removing - card, removed = it.removed - card) }
        return true
    }

    // ---------- what waits for Undo (#1882) ----------

    private class Pending(val job: Job, val run: suspend () -> Unit)
    private val holds = MutableStateFlow<Map<String, Pending>>(emptyMap())

    private fun take(key: String): Pending? {
        var got: Pending? = null
        holds.update { got = it[key]; it - key }
        return got
    }

    /** Takes [key] out of the wait: true when it was still waiting (nothing was sent), false when its time was over. */
    private fun release(key: String): Boolean = take(key)?.also { it.job.cancel() } != null

    /** [run] after [UNDO_MS], unless [release]d: a key held again waits its time again. */
    private fun hold(key: String, run: suspend () -> Unit) {
        take(key)?.job?.cancel()
        val job = scope.launch(start = CoroutineStart.LAZY) {
            wait(UNDO_MS)
            if (take(key) != null) run()
        }
        holds.update { it + (key to Pending(job, run)) }
        job.start()
    }

    /** The page goes: everything waiting is sent now, on [outlive], which ends after the screen does (the DELETE is the owner's own act, only deferred). */
    private fun flushHolds() {
        for (key in holds.value.keys.toList()) {
            val held = take(key) ?: continue
            held.job.cancel()
            outlive.launch { held.run() }
        }
    }

    private suspend fun leave(card: String, closing: Boolean, block: suspend (Api) -> Company) {
        fun change(add: Boolean) = local.update {
            val set = { s: Set<String> -> if (add) s + card else s - card }
            if (closing) it.copy(closing = set(it.closing)) else it.copy(removing = set(it.removing))
        }
        change(true)
        try { call(block) } finally { change(false) }
    }

    /** A board piece picked under a new card's ask (#780): it is put on the board. */
    @Throws(Exception::class)
    suspend fun putPiece(piece: String) {
        val c = company() ?: return
        closeCard()
        call { it.patchCompany(buildJsonObject { put("board", JsonArray(ProjectBoard.toggled(c, piece).map { p -> JsonPrimitive(p) })) }) }
    }

    // ---------- the teams and the project's own bots ----------

    /**
     * The project's own bots become [ids] (ADR 233): Add bot adds to them, ✕ takes one out. One change at a time, as on
     * Android: each sends the whole list, so a tap while one is on its way does nothing. Whether it went.
     */
    @Throws(Exception::class)
    suspend fun setOwnBots(ids: List<String>): Boolean {
        if (!claim({ it.ownSaving }) { it.copy(ownSaving = true) }) return false
        return try { call { it.setProjectBots(ids) } } finally {
            local.update { it.copy(ownSaving = false) }
        }
    }

    /** Add bot's picks: added to the project's own bots. */
    @Throws(Exception::class)
    suspend fun addOwn(ids: List<String>): Boolean {
        val c = company() ?: return false
        return setOwnBots(c.bots + ids.filter { it !in c.bots })
    }

    /** ✕ on one of the project's own bots. */
    @Throws(Exception::class)
    suspend fun removeOwn(id: String): Boolean {
        val c = company() ?: return false
        return setOwnBots(c.bots - id)
    }

    /** The bots a team's "+" offers ([ProjectRules.offered]). */
    fun offered(team: String): List<Bot> {
        val c = company() ?: return emptyList()
        val t = c.teams.firstOrNull { it.id == team } ?: return emptyList()
        return ProjectRules.offered(c, t, store.bots.value.value.orEmpty())
    }

    /** A team's "+" picks, added to it. */
    @Throws(Exception::class)
    suspend fun addToTeam(team: String, ids: List<String>): Boolean {
        val t = company()?.teams?.firstOrNull { it.id == team } ?: return false
        return call { it.setTeamBots(t.id, t.bots + ids.filter { id -> id !in t.bots }) }
    }

    /** Make lead, in the team's panel. */
    @Throws(Exception::class)
    suspend fun makeLead(team: String, bot: String): Boolean = call { it.makeLead(team, bot) }

    /** What a Chief chat about a new bot starts with: the project's, or a team's. */
    fun newBotWords(team: String?): String {
        val c = company() ?: return ""
        val t = team?.let { id -> c.teams.firstOrNull { it.id == id } }
        return if (t != null) ProjectRules.newBotWords(c, t) else ProjectRules.newBotWords(c)
    }

    // ---------- the settings (#701) ----------

    /** A new name; an empty one is not sent. */
    @Throws(Exception::class)
    suspend fun rename(name: String): Boolean {
        val n = name.trim().take(80)
        if (n.isEmpty() || n == company()?.name) return false
        return call { it.patchCompany(CompanySetup.patchText("name", n)) }
    }

    /** One of [ManyProjects.COLORS]. */
    @Throws(Exception::class)
    suspend fun setColor(color: String): Boolean {
        if (color.equals(company()?.color, ignoreCase = true)) return false
        return call { it.patchCompany(buildJsonObject { put("color", color) }) }
    }

    /** The Project Manager (ADR 230): one of the project's bots, or the Chief ([bot] null). */
    @Throws(Exception::class)
    suspend fun setLead(bot: String?): Boolean {
        if (bot == company()?.lead) return false
        return call { it.patchCompany(if (bot == null) buildJsonObject { put("lead", JsonNull) } else buildJsonObject { put("lead", bot) }) }
    }

    /** Approves the displayed revision of a project’s ordered plan. */
    @Throws(Exception::class)
    suspend fun approveDispatch(review: String): Boolean = call { it.approveDispatch(review) }

    @Throws(Exception::class)
    suspend fun stopDispatch(review: String): Boolean = call { it.stopDispatch(review) }

    /** The plan card's Approve ([approve]) or Stop of plan [review], one at a time: false when one is on its way or botdot refused (said). */
    @Throws(Exception::class)
    suspend fun answerDispatch(review: String, approve: Boolean): Boolean {
        if (!claim({ it.dispatching }) { it.copy(dispatching = true) }) return false
        try { return if (approve) approveDispatch(review) else stopDispatch(review) } finally { local.update { it.copy(dispatching = false) } }
    }

    /** Archive, or Unarchive. */
    @Throws(Exception::class)
    suspend fun setArchived(on: Boolean): Boolean = call { it.patchCompany(buildJsonObject { put("archived", on) }) }

    /** Its site or idea; an empty one is not sent. */
    @Throws(Exception::class)
    suspend fun setStart(text: String): Boolean {
        val t = text.trim().take(500)
        if (t.isEmpty() || t == company()?.start) return false
        return call { it.patchCompany(CompanySetup.patchText("start", t)) }
    }

    /** A link added to its sources ([CompanySetup.linkSource]); false for an empty one. */
    @Throws(Exception::class)
    suspend fun addLink(typed: String): Boolean {
        val c = company() ?: return false
        val link = CompanySetup.linkSource(typed) ?: return false
        return call { ProjectSources.save(it, c.id) { list -> CompanySetup.patchSources(list, listOf(link)) } }
    }

    /** One of its sources taken off. */
    @Throws(Exception::class)
    suspend fun removeSource(id: String): Boolean {
        val c = company() ?: return false
        return call { ProjectSources.save(it, c.id) { list -> CompanySetup.patchSources(list.filter { s -> s.id != id }) } }
    }

    /** "Never without asking": one more, up to [ManyProjects.MAX_NEVER]; an empty one is not sent. */
    @Throws(Exception::class)
    suspend fun addNever(text: String): Boolean {
        val c = company() ?: return false
        val t = text.trim().take(80)
        if (t.isEmpty() || c.never.size >= ManyProjects.MAX_NEVER) return false
        return call { it.patchCompany(CompanySetup.patchLines("never", c.never + t)) }
    }

    /** One of "Never without asking" taken off, by its place. */
    @Throws(Exception::class)
    suspend fun removeNever(index: Int): Boolean {
        val c = company() ?: return false
        if (index !in c.never.indices) return false
        return call { it.patchCompany(CompanySetup.patchLines("never", c.never.filterIndexed { i, _ -> i != index })) }
    }

    /** The owner's time for it ("Time"). */
    @Throws(Exception::class)
    suspend fun setTime(text: String): Boolean {
        val t = text.trim().take(80)
        if (t == company()?.time) return false
        return call { it.patchCompany(CompanySetup.patchText("time", t)) }
    }

    /** Its project updates' rhythm (`project-updates`): one of [ProjectUpdates.choices]. */
    @Throws(Exception::class)
    suspend fun setUpdates(every: String): Boolean = call { it.setProjectUpdates(every) }

    /** A team lead's report rhythm (one of [ManyProjects.RHYTHMS]), from a botdot without project updates. */
    @Throws(Exception::class)
    suspend fun setReportRhythm(team: String, every: String): Boolean = call { it.setReportRhythm(team, every) }

    /** Delete project, with its folder when [dropFolder]: the next project shows, or the start screen. */
    @Throws(Exception::class)
    suspend fun delete(dropFolder: Boolean): Boolean {
        val c = company() ?: return false
        return try { ManyProjects.delete(api, store, c.id, dropFolder); true }
        catch (e: CancellationException) { throw e } catch (e: Exception) { say(e.message); false }
    }

    /** The morning standup on or off. */
    @Throws(Exception::class)
    suspend fun setStandupOn(on: Boolean): Boolean = call { it.setStandup(buildJsonObject { put("on", on) }) }

    /** The morning standup's time, "HH:MM" ([ProjectSettingWords.isTime]); any other is not sent. */
    @Throws(Exception::class)
    suspend fun setStandupTime(time: String): Boolean {
        if (!ProjectSettingWords.isTime(time)) return false
        return call { it.setStandup(buildJsonObject { put("time", time) }) }
    }

    /** A team saved from its editor: a new one when [team] is null. Without a name or a bot ([ManyProjects.teamBody]) nothing is sent. */
    @Throws(Exception::class)
    suspend fun saveTeam(team: String?, name: String, bots: List<String>, lead: String?): Boolean {
        val body = ManyProjects.teamBody(name, bots, lead) ?: return false
        return if (team == null) call { it.addTeam(body) } else call { it.editTeam(team, body) }
    }

    /** The Chief's suggested bot: Add makes it (into the team it would join), ✕ dismisses it. */
    @Throws(Exception::class)
    suspend fun answerSuggested(add: Boolean): Boolean = call { if (add) it.addSuggested() else it.dismissSuggested() }

    /** Delete team: its bots stay. */
    @Throws(Exception::class)
    suspend fun deleteTeam(team: String): Boolean = call { it.deleteTeam(team) }

    /** The Vault's logins not yet the project's, for Add; null (said) when the Vault can't be read. */
    @Throws(Exception::class)
    suspend fun addableLogins(): List<VaultItem>? {
        val c = company() ?: return null
        return try { ProjectLogins.addable(api.vault(), c) }
        catch (e: CancellationException) { throw e } catch (e: Exception) { say(e.message ?: tr("Can't reach botdot.")); null }
    }

    /** One of the Vault's logins added, up to [ProjectLogins.MAX]. */
    @Throws(Exception::class)
    suspend fun addLogin(id: String): Boolean {
        val c = company() ?: return false
        if (c.logins.size >= ProjectLogins.MAX || c.logins.any { it.id == id }) return false
        return call { it.patchCompany(ProjectLogins.added(c, id)) }
    }

    @Throws(Exception::class)
    suspend fun removeLogin(id: String): Boolean {
        val c = company() ?: return false
        return call { it.patchCompany(ProjectLogins.removed(c, id)) }
    }

    /**
     * Files added as sources of [project], the one they were picked for, whatever is shown by the time they are up
     * ([ProjectSources.add]); [unread]: the names of those the phone couldn't read, said with what went wrong, so none
     * is left out without a word. [tell] says it where the page may be gone by then. Whether they went.
     */
    @Throws(Exception::class)
    suspend fun addFiles(project: String, files: List<OutgoingFile>, unread: List<String>, tell: (String) -> Unit = ::say): Boolean {
        val said = unread.map { "$it: ${tr("Couldn't read that file.")}" }.toMutableList()
        val have = (company()?.takeIf { it.id == project } ?: store.projectList.value.firstOrNull { it.id == project })?.sources.orEmpty().size
        val now = try {
            ProjectSources.add(api, project, have, files) { said += it }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            said += e.message ?: tr("That didn't work")
            null
        }
        if (said.isNotEmpty()) tell(said.joinToString("\n"))
        if (now != null) store.tookProject(now, from = api)
        return now != null
    }

    // ---------- the Files tile ----------

    /**
     * The Files tile's newest files, asked when the page shows and each minute while it does ([ProjectFiles.AGAIN_MS]),
     * and on a botdot with overview-board the board's overview tiles ([ProjectState.recorded]); [on] false stops both.
     * Nothing is asked of a botdot or a project without them.
     */
    fun follow(on: Boolean) {
        filesJob?.cancel()
        filesJob = null
        overviewJob?.cancel()
        overviewJob = null
        if (!on) return
        // The board's overview tiles (overview-board): what botdot recorded, every [OverviewDesk.everyMs], no files.
        overviewJob = scope.launch {
            state.map { s -> s.project?.id?.takeIf { s.board } }.distinctUntilChanged().collectLatest { id ->
                local.update { it.copy(recorded = OverviewState()) }
                if (id == null) return@collectLatest
                val desk = OverviewDesk(api, id)
                while (true) {
                    desk.readRecorded()
                    if (company()?.id == id) local.update { it.copy(recorded = desk.state.value) }
                    delay(desk.everyMs)
                }
            }
        }
        filesJob = scope.launch {
            state.map { s -> s.project?.id?.takeIf { s.filesTile } }.distinctUntilChanged().collectLatest { id ->
                local.update { it.copy(files = ProjectFiles.Read()) }
                while (id != null) {
                    // A failed read keeps the files read before and says why ([ProjectState.filesProblem]).
                    val r = local.value.files.again { api.projectFiles(id) }
                    if (company()?.id == id) local.update { it.copy(files = r) }
                    delay(ProjectFiles.AGAIN_MS)
                }
            }
        }
    }

    /** The page went: nothing is followed, and what waited for Undo is sent. */
    fun close() { follow(false); flushHolds() }

    companion object {
        const val FRESH_MS = 4_000L
        /** How long "Done · Undo", "Deleted · Undo" and "Removed · Undo" stand (the web page's Undo.MS). */
        const val UNDO_MS = 5_000L
    }
}

/** How both phones word a project's settings (#701): the report rhythms, the update choices, the standup's time, Delete. */
object ProjectSettingWords {
    /** A report or update rhythm in words. */
    fun rhythm(k: String): String = when (k) { "daily" -> tr("Daily"); "twice-weekly" -> tr("Twice a week"); "weekly" -> tr("Weekly"); else -> tr("Off") }

    /** The project update choices ([ProjectUpdates.choices]), each with its words. */
    fun updateChoices(setting: ProjectUpdateSetting?): List<Option> =
        ProjectUpdates.choices(setting).map { Option(it, if (it == "existing") tr("Existing schedules") else rhythm(it)) }

    /** A lead's report rhythms ([ManyProjects.RHYTHMS]), each with its words. */
    val rhythms: List<Option> get() = ManyProjects.RHYTHMS.map { Option(it, rhythm(it)) }

    /** The standup's time as botdot takes it: 00:00 to 23:59. */
    fun isTime(t: String): Boolean = Regex("^([01]\\d|2[0-3]):[0-5]\\d$").matches(t)

    /** Delete's question. */
    fun deleteQuestion(c: Company): String = tr("Delete the project {name}? Its bots stay.", "name" to ManyProjects.nameOf(c))

    /** Delete team's question. */
    fun deleteTeamQuestion(t: CompanyTeam): String = tr("Delete the team {name}? Its bots stay.", "name" to t.name)
}

/** Files added to a project's sources in its settings (#701), as the start screen does: uploaded for the Chief. */
object ProjectSources {
    /** One change of sources at a time: each sends the whole list, so the next one starts from what the last one saved. */
    private val saving = Mutex()

    /** How far the files on their way to [project]'s sources are; null for none. */
    fun words(going: List<Underway.Going>, api: Api, project: String?): String? = project?.let { Underway.words(going, api, of(it)) }

    private fun of(project: String) = "sources:$project"

    /**
     * Uploads [files] ([upload]), then adds them to [project]'s sources as botdot has them by then (#2624): the project
     * after it, or null when none went up.
     */
    suspend fun add(api: Api, project: String, have: Int, files: List<OutgoingFile>, say: (String) -> Unit): Company? = Underway.run(api, of(project)) { progress ->
        val added = upload(api, have, files, progress, say)
        if (added.isEmpty()) return@run null
        save(api, project) { list ->
            val fit = added.take((CompanySetup.MAX_SOURCES - list.size).coerceAtLeast(0))
            if (fit.size < added.size) say(tr("Add at most 20 sources."))
            CompanySetup.patchSources(list, fit)
        }
    }

    /** Changes [project]'s sources, whichever is shown: [change] makes the PATCH from the list as botdot has it now. */
    suspend fun save(api: Api, project: String, change: (List<CompanySource>) -> JsonObject): Company = saving.withLock {
        val now = api.company(project).company ?: throw ApiException(tr("That didn't work"))
        api.patchCompany(change(now.sources), project)
    }

    /**
     * Uploads up to [CompanySetup.MAX_SOURCES] less the [have] ones, saying so when some are too many; one refused is
     * said and left out. The sources to add, `{ kind: file, name, upload }`.
     */
    private suspend fun upload(api: Api, have: Int, files: List<OutgoingFile>, progress: (String) -> Unit, say: (String) -> Unit): List<JsonObject> {
        val added = mutableListOf<JsonObject>()
        val some = files.take((CompanySetup.MAX_SOURCES - have).coerceAtLeast(0))
        if (some.size < files.size) say(tr("Add at most 20 sources."))
        for ((i, f) in some.withIndex()) {
            progress(tr("Uploading {i} of {n}", "i" to i + 1, "n" to some.size))
            try { added += CompanySetup.fileSource(f.name, api.upload(f, "chief")) }
            catch (e: CancellationException) { throw e } catch (e: Exception) { say("${f.name}: ${e.message}") }
        }
        return added
    }
}
