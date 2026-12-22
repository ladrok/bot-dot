package dev.botdot.app.data

import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.onStart

/** Home's words that depend on nothing it holds. */
object HomeWords {
    /** "New bot": a new chat with the Chief, who makes bots, its box started with these words (#853, Android's startBot). */
    val NEW_BOT: String get() = tr("A new bot that ")
}

/**
 * Everything Home draws, at one moment, on both phones (ADR 376): the shared [Store]'s parts as they are now, and what
 * follows from them: the rows and keys and what each says, what waits and how many, where a tap leads, "Waiting on me"
 * and the catch-up line. null: not loaded yet. [homeStates] makes one after every change.
 */
class HomeState(
    val bots: List<Bot>?,
    val groups: List<Group>?,
    val recent: List<Run>?,
    val dashboard: Dashboard?,
    val version: VersionInfo?,
    val waiting: List<Waiting>,
    val lines: Map<String, String>,
    val error: String?,
    /** The front door asks this phone to sign in to this botdot (ADR 028): Home gives way to the sign-in. */
    val signInNeeded: Boolean = false,
    /** The Chief's row, first on Home as on Android: its name (ChiefName), its new replies, whether it works. */
    val chiefName: String = "",
    val chiefUnread: Int = 0,
    val chiefBusy: Boolean = false,
    /** The categories folded to their heading (Settings.foldedGroups, "" for Other). */
    val folded: Set<String> = emptySet(),
    /** The account's open projects ([Spaces.projects]): a team chat's key waits on what its team waits on. */
    val projects: List<Company> = emptyList(),
    /** What the turns at work in the groups said ([TurnLines]): a group's key says it while a member works. */
    val turnLines: Map<String, TurnLine> = emptyMap(),
    /** The server's catch-up line (`catchUp` of the Chief, ADR 299), and what this phone keeps of it ([CatchUp.Kept]). */
    val catchUpLine: CatchUpLine? = null,
    val kept: CatchUp.Kept = CatchUp.Kept(),
    /** "Waiting on me" (#2074): only the keys that wait on the owner, kept on this phone (Settings.listWaiting). */
    val waitingOnly: Boolean = false,
    /** The cards that wait in Needs you now, each with where it opens ([ProjectUpdateCard.waiting]): a project update's Needs you rows follow them; null until read. */
    val cards: Map<String, String>? = null,
) {
    /** The live feed is trying again: botdot can't be reached ([Feed.State.Retrying]). Set after it is made, so the constructor Swift calls stays as it was. */
    var unreachable: Boolean = false
    /** The Chief's overview (`GET /api/chief`), for its first question on an empty Home. Set after it is made, as [unreachable]. */
    var chief: ChiefOverview? = null
    /**
     * The Chief's first unanswered question, in the place of an empty Home (no bots, groups or tiles, nothing waits): the
     * shared [homeQuestion], as Android's HomeScreen and HomeMain; null: Home is not empty, or there is no such question.
     */
    val homeQuestion: ChiefChatSummary? get() = chief?.homeQuestion(dashboard, bots, groups.orEmpty(), waiting.size)
    /** What Home says while botdot can't be reached, as Android's ConnectionDot; null while all is well. */
    val unreachableLine: String? get() = if (unreachable) tr("Can't reach botdot") else null
    /**
     * The Chief's conversation with new replies, which its row in the iPad's list opens (Android's MainActivity); null:
     * none, the latest. Set by [homeStates], out of the constructor, which Swift calls with every argument.
     */
    var chiefFresh: String? = null
        internal set
    /** The language Home is drawn in ([I18n.language]): what Home draws again when the account's language changes. */
    var language: String = "en"
        internal set

    /** The tab of Home's Today on the iPad's Home page (Settings.homeTab, kept on this device): Needs you or Activity. */
    var homeTab: HomeTab = HomeTab.NEEDS
        internal set

    /** The cards that wait in Needs you, for a missing app's button on its row; set by [homeStates], as [chiefFresh]. */
    var asks: List<Ask>? = null
        internal set
    /** The Connects pressed, on Home's rows, Needs you or a chat, each where it stands ([Connects]); set by [homeStates]. */
    var connects: Map<String, Connects.At> = emptyMap()
        internal set

    /** Needs you's rows: the first [NeedsRows.ROWS] of what waits. */
    val needsRows: List<Waiting> get() = NeedsRows.shown(waiting)
    /** "{n} more" under them, or null. */
    val needsMore: String? get() = NeedsRows.more(waiting)
    /** A missing app's button on its row ([NeedsRows.act]); null for any other row. */
    fun act(w: Waiting): NeedsRows.Act? = NeedsRows.act(w, asks, connects)
    private val spaceOfBot: Map<String, Spaces.Space> by lazy { Spaces.spaceOfBot(projects) }
    /** The project of the bot a row is about, whose small square stands at its end (#841); null for none. */
    fun projectOf(w: Waiting): Spaces.Space? = w.bot?.let { spaceOfBot[it] }

    /** What Home's tiles say after a tap ([HomeTileTaps.words]); set by [homeStates], as [chiefFresh]. */
    var tileWords: TileWords = TileWords()
        internal set
    private val pendingTiles: Set<String> by lazy { dashboard?.pending.orEmpty().map { it.id }.toSet() }
    /** A tile on Home's page waits for the owner's OK: it is drawn faded, and a tap is for Needs you. */
    fun tileWaits(t: Tile): Boolean = t.id in pendingTiles
    /** The line under a tile on Home's page ([BoardKit.note]): that it waits, what a tap just said, or that it couldn't update. */
    fun tileNote(t: Tile): String? = BoardKit.note(t, tileWaits(t), tileWords.said[t.id])
    /** A button tile that just worked: it pops once. */
    fun tilePopped(t: Tile): Boolean = t.id in tileWords.popped
    /** A switch tile, toggled by a tap: it is a switch to VoiceOver, on or off. */
    fun tileToggles(t: Tile): Boolean = BoardTap.actsInPlace(t) && t.look?.tap == "toggle"

    /** The pinned bots and groups in one order (`pins-shared`). */
    val shared: Boolean get() = hasPinsShared(version?.features)
    /** The rows, in the owner's order: [ListLayout.Rows]; a folded category shows its heading alone. */
    val rows: ListLayout.Rows get() = ListLayout.rows(bots.orEmpty(), groups.orEmpty(), folded, shared)
    /** The category [category] is folded. */
    fun isFolded(category: String): Boolean = category in folded
    /** Folded, one of its bots works: a green dot on its heading, as on Android. */
    fun foldedWorks(category: String): Boolean = category in folded && bots.orEmpty().any { it.pinned == 0 && it.group == category && it.running }
    /** Each bot's last run that said something: its row shows that. */
    private val lastRuns: Map<String, Run> by lazy { recent.orEmpty().filterNot { it.quiet }.groupBy { it.botId }.mapValues { it.value.first() } }
    /** The run a bot's row speaks of: its last one that said something. */
    fun lastRun(bot: String): Run? = lastRuns[bot]
    fun bot(id: String): Bot? = bots?.firstOrNull { it.id == id }
    fun group(key: String): Group? = if (ListLayout.isGroup(key)) groups?.firstOrNull { it.id == ListLayout.groupOf(key) } else null
    /** What a bot's row says under its name ([botSub]). */
    fun sub(b: Bot): String = botSub(b, lastRuns[b.id], lines["bot:${b.id}"])
    /** Its row reads "Asks: …", with the mark. */
    fun asks(b: Bot): Boolean = botAsks(b, lastRuns[b.id]) != null
    /** The bots whose screen opens from Home's ⋯ menu ([ComputerScreen.offers]). */
    val screens: List<Bot> get() = bots.orEmpty().filter { ComputerScreen.offers(it, version?.features) }
    /** The bots whose last run could not finish, each with that run ([FailedRows]): a row of Home's Needs you with Details and Try again. No wait: they are not in [waiting]. */
    val failed: List<FailedRows.Row> by lazy { FailedRows.of(bots.orEmpty(), recent.orEmpty(), version?.features) }
    /** Today's runs, newest first ([TodayRuns.of]): the Activity tab of the iPad's Home page. */
    val today: List<Run> get() = TodayRuns.of(recent.orEmpty())
    /** The Board's cards under Needs you: null before the Board has loaded ([stripTiles]). */
    val board: List<Tile>? get() = stripTiles(dashboard)
    /** Home's keys (#1370, #636): the list's own order cut into pages ([Keypad.pages]), the pinned first. */
    val keypad: List<Keypad.Page> get() = Keypad.pages(bots.orEmpty(), groups.orEmpty(), shared)
    /** The bots a card in Needs you waits for: their keys say Needs you (#397). */
    private val waitingBots: Set<String> by lazy { waiting.mapNotNull { it.bot?.takeIf(String::isNotEmpty) }.toSet() }
    /** The bots that ask in their own chat, and the run whose reply asks (docs/api.md, "A bot that asks"). */
    private val askingRuns: Map<String, String?> by lazy { bots.orEmpty().filter { ProjectRules.question(it) != null }.associate { it.id to it.asks?.runId } }
    /** The team chats whose team waits on its project's page (a member's own ask too): their keys say Needs you as the chip does. */
    private val teamKeysWaiting: Set<String> by lazy { Spaces.teamKeysWaiting(projects, waiting, groups.orEmpty(), askingRuns.keys.toList()) }

    /** What a group's row and key say ([GroupLines.of]): who works and what, who asks, or its newest reply. */
    fun groupLine(g: Group): GroupLine = GroupLines.of(g, bots.orEmpty(), turnLines)

    /** A key's status ([Keypad.status], #397), as Android's Home says it: a group's with its members' turns and its team's asks. */
    fun status(key: Keypad.Key): Keypad.Status = when (key) {
        is Keypad.Key.OfBot -> Keypad.botStatus(key.bot, lastRuns[key.bot.id], key.bot.id in waitingBots)
        is Keypad.Key.OfGroup -> groupLine(key.group).let { Keypad.groupStatus(key.group, working = it.working, asks = it.asks || key.group.id in teamKeysWaiting) }
    }

    /** What a key's status line says while it works ([status] Working): a bot's line (its question alone, as its pill says Needs you), a group's. */
    fun keyLine(key: Keypad.Key): String = when (key) {
        is Keypad.Key.OfBot -> sub(key.bot).removePrefix(tr("Asks:") + " ")
        is Keypad.Key.OfGroup -> groupLine(key.group).text
    }

    /** The member named before a group's line while it works ("Coder: …"); "" for a bot. */
    fun keyWho(key: Keypad.Key): String = when (key) {
        is Keypad.Key.OfBot -> ""
        is Keypad.Key.OfGroup -> groupLine(key.group).who
    }

    /** The line under a key's name, as Android's KeyState: what it does while it works and has a line, else its status's words. */
    fun keyState(key: Keypad.Key): String {
        val s = status(key)
        val line = keyLine(key)
        if (s.kind != Keypad.StatusKind.WORKING || line.isBlank()) return s.text
        val who = keyWho(key)
        return if (who.isNotEmpty()) "$who: $line" else line
    }

    /** The key waits on the owner ([Keypad.waits]): it asks, a card in Needs you waits for it, or it has unread replies. "Waiting on me" shows it. */
    fun waits(key: Keypad.Key): Boolean = when (key) {
        is Keypad.Key.OfBot -> Keypad.waits(needs = asks(key.bot) || key.bot.id in waitingBots, unread = key.bot.unread)
        is Keypad.Key.OfGroup -> Keypad.waits(needs = groupLine(key.group).asks || key.group.id in teamKeysWaiting, unread = key.group.unread)
    }

    /** How many keys wait on the owner: the number beside "Waiting on me". */
    val waitingCount: Int get() = keypad.sumOf { page -> page.keys.count { waits(it) } }

    /**
     * The pages Home's sections show: every key, or with "Waiting on me" only those that wait ([Keypad.only]; Pinned stays
     * whole), and beside them the key of the chat that is [open] ([Keypad.Key.id]; null: none, a phone's Home). Opening a
     * chat reads its replies: without this its row would go from under the owner's finger.
     */
    fun sections(open: String?): List<Keypad.Page> = keypad.let { pages -> if (waitingOnly) Keypad.only(pages) { waits(it) || it.id == open } else pages }
    val sections: List<Keypad.Page> get() = sections(null)

    /** "Waiting on me" with nothing that waits, and no chat [open] that it still shows: it says so, with Show all ([Keypad.nothingWaits]). */
    fun nothingWaits(open: String?): Boolean = waitingOnly && keypad.isNotEmpty() && Keypad.nothingWaits(sections(open), waitingCount)
    val nothingWaits: Boolean get() = nothingWaits(null)

    /** A category's page is folded to its heading (#171); Pinned's never. */
    fun isFolded(page: Keypad.Page): Boolean = Keypad.isFolded(page, folded)

    /** Folded, one of its bots works: a green dot on its heading. */
    fun foldedWorks(page: Keypad.Page): Boolean = isFolded(page) && page.keys.any { it is Keypad.Key.OfBot && it.bot.running }

    /**
     * Where a tap on [key] leads (Keypad.waitTarget): a key that says Needs you opens what waits, the question a bot asks or
     * a member put in a group at its reply, or the chat a card stands in, or Needs you. null: its own chat.
     */
    fun opens(key: Keypad.Key): Keypad.Wait? =
        if (status(key).kind == Keypad.StatusKind.NEEDS) Keypad.waitTarget(key, waiting, askingRuns, groups.orEmpty(), projects) else null

    /** The catch-up line under the sections, over the Chief's field (CatchUp, ADR 299): the server's, while this phone shows it. */
    val catchUp: CatchUpLine? get() = CatchUp.shown(kept, catchUpLine)

    /** Where a tap on the catch-up line leads: a bot's chat while the bot is there, Needs you, else the Chief's chat (what it pointed to is gone). */
    fun catchUpOpens(line: CatchUpLine): CatchUp.Opened = when {
        line.target.kind == "bot" && bots.orEmpty().any { it.id == line.target.id } -> CatchUp.Opened.Bot(line.target.id)
        line.target.kind == "needs" -> CatchUp.Opened.Needs
        else -> CatchUp.Opened.Chief
    }

    /** Where the key [key] lands when dropped on the page [to], before the key at [at] (null: last, on its heading) ([Keypad.move]); null: it stays. */
    fun drop(key: Keypad.Key, to: Int, at: Int?): ListLayout.Place? = Keypad.move(sections, key, to, at)

    /**
     * Which key each digit of a hardware keyboard opens on the iPad's list (#2437, [Keypad.digits]), as Android's
     * ListPanel: counted on every page, with "Waiting on me" or not; a folded page's keys get no free digit.
     */
    val digits: Map<Int, Keypad.Key> by lazy { Keypad.digits(keypad, Keypad.shownKeys(keypad, folded)) }

    /** The digit on [key]'s row while a hardware keyboard is attached; 0: none. */
    fun digitOf(key: Keypad.Key): Int = Keypad.digitOf(digits, key)

    /**
     * What a press of [key] ("1" to "9", "Escape", "K") does on the iPad's list ([Keypad.action]), with Ctrl held when
     * [ctrl]. [typing]: a text field has focus, and keeps every press but Esc and Ctrl+K. [searching]: what the search
     * found stands in the keys' place, so no digit opens one (Android's KeypadKeys, keysShown).
     */
    fun press(key: String, ctrl: Boolean, typing: Boolean, searching: Boolean): Keypad.Action =
        Keypad.action(Keypad.Press(key, ctrl = ctrl), typing, if (searching) emptySet() else digits.keys)
}

/** What a phone keeps for Home beside the [Store]: the folded categories, "Waiting on me", the catch-up line's state and Today's tab. */
data class HomeKept(val folded: Set<String> = emptySet(), val waitingOnly: Boolean = false, val catchUp: CatchUp.Kept = CatchUp.Kept(), val tab: HomeTab = HomeTab.NEEDS) {
    companion object {
        /** As [settings] keep them, now and after every change; the defaults until they are read. */
        fun of(settings: Settings): Flow<HomeKept> =
            combine(settings.foldedGroups, settings.listWaiting, settings.catchUp, settings.homeTab) { f, w, c, t -> HomeKept(f, w, c, HomeTab.of(t)) }.onStart { emit(HomeKept()) }
    }
}

/** What Home draws beside the [Store] and what the phone keeps, none of it needed for its rules: a phone that draws it elsewhere leaves it out. */
class HomeAround(
    /** The front door asks this phone to sign in to this botdot (ADR 028). */
    val signInNeeded: Boolean = false,
    /** The live feed is trying again. */
    val unreachable: Boolean = false,
    val language: String = I18n.language,
    val words: TileWords = TileWords(),
)

/** Home as [store] has it at this moment, for the first frame: what waits comes with the first of [homeStates]. */
fun homeNow(store: Store, kept: HomeKept = HomeKept(), around: HomeAround = HomeAround()): HomeState = homeState(
    HomeParts(store.bots.value.value, store.groups.value.value, store.recent.value.value, store.dashboard.value.value, store.version.value.value),
    store.bots.error.value, HomeChief(store.chief.value.value, store.chiefName.value),
    HomeWaits(emptyList(), store.needs.value.value, store.connects.at.value),
    HomeLines(store.lines.lines.value, store.turnLines.value.value, Spaces.projects(store.version.value.value?.features, store.projectList.value, store.company.value.value?.company)),
    kept, around,
)

/**
 * Home now and after every change, for both phones: each part of [store] it looks at is read while somebody follows this,
 * as on any screen. [kept]: what this phone keeps ([HomeKept.of]).
 */
fun homeStates(store: Store, kept: Flow<HomeKept>, around: Flow<HomeAround> = flowOf(HomeAround())): Flow<HomeState> {
    val parts = combine(store.bots.value, store.groups.value, store.recent.value, store.dashboard.value, store.version.value) { b, g, r, d, v -> HomeParts(b, g, r, d, v) }
    val waits = combine(store.waiting, store.needs.value, store.connects.at) { w, n, c -> HomeWaits(w, n, c) }
    // The projects (a team chat's key waits on its team) and what the turns at work say.
    val projects = combine(store.version.value, store.projectList, store.company.value) { v, list, c -> Spaces.projects(v?.features, list, c?.company) }
    val lines = combine(store.lines.lines, store.turnLines.value, projects) { l, t, p -> HomeLines(l, t, p) }
    // What Home says went wrong: reading the bots.
    val chief = combine(store.chief.value, store.chiefName, store.bots.error) { c, n, e -> HomeChief(c, n) to e }
    return combine(parts, chief, waits, lines, combine(kept, around) { k, a -> k to a }) { p, (c, e), w, l, (k, a) -> homeState(p, e, c, w, l, k, a) }
}

private class HomeParts(val bots: List<Bot>?, val groups: List<Group>?, val recent: List<Run>?, val dashboard: Dashboard?, val version: VersionInfo?)
private class HomeChief(val chat: ChiefOverview?, val name: String)
private class HomeWaits(val waiting: List<Waiting>, val needs: Needs?, val connects: Map<String, Connects.At>)
private class HomeLines(val bots: Map<String, String>, val turns: Map<String, TurnLine>, val projects: List<Company>)

private fun homeState(p: HomeParts, error: String?, c: HomeChief, w: HomeWaits, l: HomeLines, kept: HomeKept, around: HomeAround): HomeState =
    HomeState(p.bots, p.groups, p.recent, p.dashboard, p.version, w.waiting, l.bots, error,
        signInNeeded = around.signInNeeded, chiefName = c.name, chiefUnread = c.chat?.unread ?: 0, chiefBusy = c.chat?.busy == true, folded = kept.folded,
        projects = l.projects, turnLines = l.turns, catchUpLine = c.chat?.catchUp, kept = kept.catchUp, waitingOnly = kept.waitingOnly, cards = ProjectUpdateCard.waiting(w.needs)).also {
        it.unreachable = around.unreachable
        it.chief = c.chat
        it.chiefFresh = c.chat?.chats?.firstOrNull { chat -> chat.unread > 0 }?.id
        it.homeTab = kept.tab
        it.language = around.language
        it.asks = w.needs?.asks
        it.connects = w.connects
        it.tileWords = around.words
    }
