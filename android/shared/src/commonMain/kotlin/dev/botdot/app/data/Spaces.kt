package dev.botdot.app.data

/**
 * Spaces (#836, #840): Home and every open project are spaces of one view, in place of the "Bots | Projects" switch.
 * From 840 dp a rail on the left picks one; on a phone the title does, with a sheet. With no project yet both are
 * there with Home and New project (#853); on a botdot without projects neither is, and Home is the bots' home. The space on screen is remembered on the device (the old
 * place's key, Settings.space): `home` or a project's id; a project that is gone falls back to Home.
 */
object Spaces {
    const val HOME = "home"
    /** What the place's key held before spaces: the projects were open. */
    const val LEGACY_PROJECTS = "company"

    /** One project as the rail and the sheet show it: its name, its colour and what waits for the owner in it. */
    data class Space(val id: String, val name: String, val color: String, val asks: Int)

    /**
     * The projects a space is drawn for, in the order they were made: every open project from a botdot with
     * `projects-many` ([list]), else the one company of an older botdot ([single]), else none.
     */
    fun projects(features: Collection<String>?, list: List<Company>, single: Company?): List<Company> = when {
        !CompanySetup.shows(features) -> emptyList()
        ManyProjects.many(features) -> ManyProjects.open(list)
        else -> listOfNotNull(single)
    }

    /** What waits for the owner from each bot: the cards in Needs you about it, and its open question. */
    fun asksOf(bots: List<Bot>, waiting: List<Waiting>): (String) -> Int {
        val waits = waiting.mapNotNull { it.bot?.takeIf(String::isNotEmpty) }.groupingBy { it }.eachCount()
        val asking = bots.filter { it.asks != null && !it.running }.map { it.id }.toSet()
        return { id -> (waits[id] ?: 0) + if (id in asking) 1 else 0 }
    }

    /**
     * What waits for the owner in [c] (ADR 132): what its page lists under Needs you, as the one number of its rail
     * square and sheet row. The asks of its team bots and its own bots ([ManyProjects.waits]); the cards of [needs]
     * asked in one of its teams' chats or in its own Chief chat ([Company.chiefChat]) by a bot that is none of its own
     * (an own bot's card is counted above); and a question a member put in a team chat ([Group.asks]), unless a card
     * already waits there. No server change: the web page's Keypad.projectWaits is the same rule.
     */
    fun projectWaits(c: Company, bots: List<Bot>, waiting: List<Waiting>, groups: List<Group> = emptyList(), needs: Needs? = null): Int {
        val bot = ManyProjects.waits(c, bots, asksOf(bots, waiting))
        val own = teamBots(listOf(c))
        val teams = c.teams.map { it.id }.toSet()
        val chats = groups.filter { it.team != null && it.team in teams }.map { it.id }.toSet()
        val chief = c.chiefChat?.takeIf { it.isNotEmpty() }
        val cards = needs?.asks.orEmpty()
        val others = cards.count { a -> a.bot?.id !in own && ((a.group?.id?.let { it in chats } == true) || (chief != null && a.chatId == chief)) }
        val carded = cards.mapNotNull { it.group?.id } + waiting.mapNotNull { it.group }
        val questions = groups.count { it.id in chats && it.asks != null && it.id !in carded }
        // A board card whose next question waits for the owner is one wait too, as its row in the project's Needs you (#1885).
        val boardCards = c.cards.count { it.asking && it.next != null }
        return bot + others + questions + boardCards
    }

    /** The rail's and the sheet's projects, each with its count ([projectWaits]). */
    fun list(projects: List<Company>, bots: List<Bot>, waiting: List<Waiting>, groups: List<Group> = emptyList(), needs: Needs? = null): List<Space> =
        projects.map { c -> Space(c.id, ManyProjects.nameOf(c), c.color ?: ManyProjects.DEFAULT_COLOR, projectWaits(c, bots, waiting, groups, needs)) }

    /**
     * The space to open: the one [saved] when it is still there; [LEGACY_PROJECTS] (the switch was on Projects) is the
     * project shown then ([project]), else the first; anything else, or a project that is gone, is Home.
     */
    fun remembered(saved: String?, ids: List<String>, project: String?): String = when {
        saved == LEGACY_PROJECTS -> project?.takeIf { it in ids } ?: ids.firstOrNull() ?: HOME
        saved != null && saved in ids -> saved
        else -> HOME
    }

    /** [space] while it is still there; Home once its project is gone. */
    fun still(space: String, ids: List<String>): String = if (space == HOME || space in ids) space else HOME

    /** The primary contact (ADR 235). Null while setup or the selected bot's list is still loading.
     * PROJECT_CHIEF names a project whose Chief chat must be made before opening it.
     */
    fun defaultChat(project: Company?, bots: List<Bot>?, features: Collection<String>?): String? {
        if (project == null) return CHIEF
        if (!project.running && !(project.conversation && "project-conversation" in features.orEmpty())) return null
        if (project.running && ManyProjects.MANAGER_BOT in features.orEmpty() && project.lead != null) {
            if (bots == null) return null
            if (bots.any { it.id == project.lead }) return "bot/${project.lead}"
        }
        if (ManyProjects.CHIEF !in features.orEmpty()) return CHIEF
        return project.chiefChat?.takeIf { it.isNotEmpty() && (!project.conversation || project.creationSent) }?.let { "chief/$it" } ?: "$PROJECT_CHIEF${project.id}"
    }

    const val PROJECT_CHIEF = "project-chief/"

    const val CHIEF = "chief/latest"

    // ---------- each bot in one space (#841) ----------

    /** The bots in a team of one of [projects]. */
    fun teamBots(projects: List<Company>): Set<String> = projects.flatMap { c -> c.teams.flatMap { it.bots } + c.bots }.toSet()

    /** The project each team bot is in, as the rail draws it: Home's Needs you marks a project's ask with its square. */
    fun spaceOfBot(projects: List<Company>): Map<String, Space> = buildMap {
        for (c in projects) { val s = Space(c.id, ManyProjects.nameOf(c), c.color ?: ManyProjects.DEFAULT_COLOR, 0); for (b in c.teams.flatMap { it.bots } + c.bots) if (b !in this) put(b, s) }
    }

    /**
     * A project's Needs you: what waits about one of its team bots, and what was asked in one of its teams' group chats
     * (the Chief's there too). Home lists all of it; a bot of no team, or the Chief's own chat, waits on Home only.
     */
    fun needsIn(project: Company, waiting: List<Waiting>, groups: List<Group> = emptyList()): List<Waiting> {
        val bots = teamBots(listOf(project))
        val teams = project.teams.map { it.id }.toSet()
        val chats = groups.filter { it.team != null && it.team in teams }.map { it.id }.toSet()
        return waiting.filter { (it.bot != null && it.bot in bots) || (it.group != null && it.group in chats) }
    }

    /** The lead a member's ask is drawn under in [project] (ADR 148); null for a lead of any of its teams (ADR 199), a bot of none of them, or a team without another lead. */
    fun leadOf(project: Company, bot: String?): String? {
        if (bot == null) return null
        val ts = project.teams.filter { bot in it.bots }
        if (ts.isEmpty() || ts.any { it.lead == bot }) return null
        return ts.first().lead?.takeIf { it.isNotEmpty() }
    }

    /** [waiting] as a project draws it: a member's ask under its lead, with the lead's face and the member's words and chat (ADR 148). */
    fun underLeads(project: Company, waiting: List<Waiting>, bots: List<Bot>): List<Waiting> = waiting.map { w ->
        val lead = leadOf(project, w.bot)?.let { id -> bots.firstOrNull { it.id == id } }
        if (lead == null) w else w.copy(color = lead.color ?: w.color, outfit = lead.outfit ?: w.outfit)
    }

    /** The bots of a project that ask the owner a question: its teams' only. */
    /** The team of [project] a bot's own ask is shown on (ADR 205): the team it leads, else its first team; null in none. */
    fun homeTeam(project: Company, bot: String?): String? {
        if (bot == null) return null
        val ts = project.teams.filter { bot in it.bots }
        return (ts.firstOrNull { it.lead == bot } ?: ts.firstOrNull())?.id
    }

    /** What waits for the owner on one team (ADR 205): the bots whose own asks wait, in the order they asked, and how many asks wait in its chat. */
    data class TeamWait(val bots: List<String> = emptyList(), val chat: Int = 0)

    /**
     * What waits on each team of [project] (ADR 205), by team id: an ask in a team's chat on that team, a bot's own ask
     * ([waiting] with its bot, or a bot in [asking] with a question in its chat) on its [homeTeam] only.
     */
    fun teamWaits(project: Company, waiting: List<Waiting>, groups: List<Group>, asking: List<String> = emptyList()): Map<String, TeamWait> {
        val teams = project.teams.map { it.id }.toSet()
        val chats = groups.mapNotNull { g -> g.team?.takeIf { it in teams }?.let { g.id to it } }.toMap()
        val bots = linkedMapOf<String, MutableList<String>>()
        val chat = mutableMapOf<String, Int>()
        fun bot(id: String) { val t = homeTeam(project, id) ?: return; val l = bots.getOrPut(t) { mutableListOf() }; if (id !in l) l += id }
        for (w in waiting) {
            val t = w.group?.let { chats[it] }
            if (t != null) chat[t] = (chat[t] ?: 0) + 1 else w.bot?.takeIf { it.isNotEmpty() }?.let(::bot)
        }
        asking.forEach(::bot)
        // A question a member put in the team's chat, which is its chat's own.
        for (g in groups) { val t = chats[g.id] ?: continue; if (g.asksValue is kotlinx.serialization.json.JsonObject && (chat[t] ?: 0) == 0) chat[t] = 1 }
        return (bots.keys + chat.keys).associateWith { TeamWait(bots[it].orEmpty(), chat[it] ?: 0) }
    }

    /**
     * The team chats whose key on Home says "Needs you": the ids of the [groups] of a team that waits on its project's page
     * by the same rule, [teamWaits] (ADR 205), so Home and the project's chip never differ. A group that is no team's chat,
     * or a team in no project, is not in it. The web page's keypad.js, teamKeysWaiting.
     */
    fun teamKeysWaiting(projects: List<Company>, waiting: List<Waiting>, groups: List<Group>, asking: List<String> = emptyList()): Set<String> {
        val out = mutableSetOf<String>()
        for (p in projects) {
            val waits = teamWaits(p, waiting, groups, asking)
            for (g in groups) { val w = g.team?.let { waits[it] } ?: continue; if (w.bots.isNotEmpty() || w.chat > 0) out += g.id }
        }
        return out
    }

    fun askingIn(project: Company, bots: List<Bot>, asks: (Bot) -> Boolean): List<Bot> = teamBots(listOf(project)).let { t -> bots.filter { it.id in t && asks(it) } }
}
