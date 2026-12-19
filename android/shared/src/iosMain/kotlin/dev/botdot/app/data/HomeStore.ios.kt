package dev.botdot.app.data

import kotlin.random.Random
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlin.time.Clock
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.async
import kotlinx.coroutines.cancel
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/** Home's words that depend on nothing it holds. */
object HomeWords {
    /** "New bot": a new chat with the Chief, who makes bots, its box started with these words (#853, Android's startBot). */
    val NEW_BOT: String get() = tr("A new bot that ")
}

/**
 * Everything Home draws, at one moment: the shared [Store]'s parts as they are now. null: not loaded yet. The rows
 * come from [ListLayout] and what each says from [botSub], as on Android.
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
     * none, the latest. Set by [HomeStore.watch], out of the constructor, which Swift calls with every argument.
     */
    var chiefFresh: String? = null
        internal set
    /** The language Home is drawn in ([I18n.language]): what Home draws again when the account's language changes. */
    var language: String = "en"
        internal set

    /** The tab of Home's Today on the iPad's Home page (Settings.homeTab, kept on this device): Needs you or Activity. */
    var homeTab: HomeTab = HomeTab.NEEDS
        internal set

    /** The cards that wait in Needs you, for a missing app's button on its row; set by [HomeStore.watch], as [chiefFresh]. */
    var asks: List<Ask>? = null
        internal set
    /** The Connects pressed, on Home's rows, Needs you or a chat, each where it stands ([Connects]); set by [HomeStore.watch]. */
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

    /** What Home's tiles say after a tap ([HomeTileTaps.words]); set by [HomeStore.watch], as [chiefFresh]. */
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
    private val lastRun: Map<String, Run> by lazy { recent.orEmpty().filterNot { it.quiet }.groupBy { it.botId }.mapValues { it.value.first() } }
    fun bot(id: String): Bot? = bots?.firstOrNull { it.id == id }
    fun group(key: String): Group? = if (ListLayout.isGroup(key)) groups?.firstOrNull { it.id == ListLayout.groupOf(key) } else null
    /** What a bot's row says under its name ([botSub]). */
    fun sub(b: Bot): String = botSub(b, lastRun[b.id], lines["bot:${b.id}"])
    /** Its row reads "Asks: …", with the mark. */
    fun asks(b: Bot): Boolean = botAsks(b, lastRun[b.id]) != null
    /** The bots whose screen opens from Home's ⋯ menu ([ComputerScreen.offers]). */
    val screens: List<Bot> get() = bots.orEmpty().filter { ComputerScreen.offers(it, version?.features) }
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
        is Keypad.Key.OfBot -> Keypad.botStatus(key.bot, lastRun[key.bot.id], key.bot.id in waitingBots)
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

    /** The pages Home's sections show: every key, or with "Waiting on me" only those that wait ([Keypad.only]; Pinned stays whole). */
    val sections: List<Keypad.Page> get() = keypad.let { pages -> if (waitingOnly) Keypad.only(pages) { waits(it) } else pages }

    /** "Waiting on me" with nothing that waits: it says so, with Show all ([Keypad.nothingWaits]). */
    val nothingWaits: Boolean get() = waitingOnly && keypad.isNotEmpty() && Keypad.nothingWaits(sections, waitingCount)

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

/**
 * What the iPhone app keeps for one signed-in botdot: the shared [Store] on its own coroutine scope, as the Android
 * app keeps it for the whole app. [watch] hands Home a new [HomeState] whenever a part changes, on the main thread;
 * looking loads each part, as on Android. [close] it when the phone leaves that botdot.
 */
class HomeStore(val api: Api) {
    private val scope = MainScope()
    val store = Store(scope, MutableStateFlow(api))
    private val folded = MutableStateFlow<Set<String>>(emptySet())
    private val kept = MutableStateFlow(CatchUp.Kept())
    private val waitingOnly = MutableStateFlow(false)
    private val homeTab = MutableStateFlow(HomeTab.NEEDS)
    private var settings: Settings? = null

    /** The phone's settings, where the folded categories, "Waiting on me" and the catch-up line's state are kept: Home follows them. */
    fun keep(settings: Settings) {
        if (this.settings != null) return
        this.settings = settings
        scope.launch { settings.foldedGroups.collect { folded.value = it } }
        scope.launch { settings.catchUp.collect { kept.value = it } }
        scope.launch { settings.listWaiting.collect { waitingOnly.value = it } }
        scope.launch { settings.homeTab.collect { homeTab.value = HomeTab.of(it) } }
    }

    /** "Waiting on me" (#2074) turned on or off, kept on this phone. */
    @Throws(Exception::class)
    suspend fun setWaiting(on: Boolean) { settings?.setListWaiting(on) }

    /** A tab of Home's Today picked on the iPad's Home page, kept on this device. */
    @Throws(Exception::class)
    suspend fun setHomeTab(tab: HomeTab) { homeTab.value = tab; settings?.setHomeTab(tab.id) }

    private var front: Job? = null
    private var settling: Job? = null
    private var settlePending = false

    /**
     * The catch-up line (CatchUp, ADR 299), as Android's app keeps it: when the app was last in front is kept as it comes to the front
     * ([on]) and every minute while it is, and as it leaves. Coming back that turns the line on has the Chief read at once, and a read
     * with no line turns it off for the visit. A read that fails settles nothing: it is tried again with the next minute's tick.
     */
    fun front(on: Boolean) {
        front?.cancel()
        front = scope.launch {
            came(on)
            while (on) {
                delay(CatchUp.TICK_MS)
                came(true) // a gap far longer than a minute is being away too
            }
        }
    }

    private suspend fun came(inFront: Boolean) {
        val settings = settings ?: return
        val was = try { settings.catchUp.first() } catch (e: CancellationException) { throw e } catch (e: Exception) { null }
        val at = Clock.System.now().toEpochMilliseconds()
        try { settings.changeCatchUp { if (inFront) CatchUp.came(it, at) else CatchUp.seen(it, at) } } catch (e: CancellationException) { throw e } catch (e: Exception) { /* not kept */ }
        val now = try { settings.catchUp.first() } catch (e: CancellationException) { throw e } catch (e: Exception) { null }
        if (!inFront) return
        if (was != null && now != null && CatchUp.turnedOn(was, now)) settlePending = true
        if (now?.on == false) settlePending = false // opened since: nothing is left to settle
        if (settlePending && settling?.isActive != true) settling = scope.launch {
            try { if (CatchUp.settleOnRead(store.chief, settings)) settlePending = false } catch (e: CancellationException) { throw e } catch (e: Exception) { /* asked again */ }
        }
    }

    /** The owner opened [what] (the Chief's chat, Needs you, a bot's chat), any way: the catch-up line that points to it ends ([CatchUp.opened]). */
    fun opened(what: CatchUp.Opened) {
        val settings = settings ?: return
        scope.launch {
            try { settings.changeCatchUp { CatchUp.opened(it, store.chief.value.value?.catchUp, what) } } catch (e: CancellationException) { throw e } catch (e: Exception) { /* not kept */ }
        }
    }

    /**
     * A key let go at [place] ([HomeState.drop]): saved as Android's Home saves it ([ListLayout.change]), then the list is read again.
     * Null once it went, else why not.
     */
    @Throws(Exception::class)
    suspend fun place(key: Keypad.Key, place: ListLayout.Place): String? = moveLock.withLock {
        val change = ListLayout.change(place, group = key is Keypad.Key.OfGroup, pinned = key.pinned)
        val failed = try {
            when (key) {
                is Keypad.Key.OfGroup -> api.updateGroup(key.group.id, change)
                is Keypad.Key.OfBot -> api.updateBot(key.bot.id, change)
            }
            null
        } catch (e: CancellationException) { throw e } catch (e: Exception) { e.message ?: tr("Couldn't save") }
        coroutineScope { listOf(store.bots, store.groups).forEach { launch { it.refresh() } } }
        failed
    }

    /** A category's heading tapped: folded, or open again (kept on the phone). */
    @Throws(Exception::class)
    suspend fun toggleFolded(category: String) { settings?.toggleFolded(category) }

    /** The live feed (docs/api.md): the Store and an open chat follow it while the app is in front. */
    val feed = Feed(scope, LastEvent())

    /** Where the feed was, while the app runs: it resumes after the last event it saw when the app comes to front. */
    private class LastEvent : Feed.Keep {
        private var server: String? = null
        private var id: String? = null
        override fun server() = server
        override fun lastId() = id
        override fun write(server: String, lastId: String?) { this.server = server; id = lastId }
    }

    /** The language the feed last brought ([AccountSync]): Home is drawn again in it. */
    private val languageNow = MutableStateFlow(I18n.language)

    init {
        scope.launch { feed.events.collect { store.handle(it) } }
        // The account's language and Advanced, read again each time the feed connects and when another app changes the language, as on Android.
        scope.launch { feed.events.collect { AccountSync.follow(api, it); languageNow.value = I18n.language } }
    }

    /** The owner's voice setup (ADR 328): whether the voice button is drawn, and Settings → Voice conversation. */
    val voice: VoiceSetup by lazy { VoiceSetup(scope, api, store) }

    /** The voice conversation of the bot's chat [chat] (ADR 328). */
    fun voiceCall(chat: BotChat): VoiceCallDesk =
        VoiceCallDesk(scope, voice, chat.state.map { it.voiceChat() }, chat.drafted, chat.lined) { text, unsaid -> chat.sendSpoken(text, unsaid) }

    /** The voice conversation of the Chief's chat [desk]. */
    fun voiceCall(desk: ChiefDesk): VoiceCallDesk =
        VoiceCallDesk(scope, voice, desk.state.map { it.voice }, desk.drafted, desk.lined) { text, unsaid -> desk.sendSpoken(text, unsaid) }

    /**
     * The app came to front ([on]) or went behind: the feed connects, resuming after the last event it saw, or drops
     * its connection. A connection that may be half-open after the phone slept is opened anew.
     */
    fun live(on: Boolean) {
        inFront.value = on
        if (on) { feed.connect(api); feed.reconnect() } else feed.connect(null)
    }

    /** The app is in front ([live]): only then does a chat on screen count as read. */
    private val inFront = MutableStateFlow(false)

    init {
        // The voice setup is read as the app comes to front and when botdot's features are known (Android's BotDotApp).
        scope.launch { combine(store.version.value, inFront) { _, front -> front }.collectLatest { front -> if (front) voice.refresh() } }
    }

    /** How botdot tells this app's report from another's on the same chat: made up at each start. */
    private val appId = Unread.appId(Random, "ios")

    /**
     * Tells botdot which chat is on screen while the app is in front, so it counts as read everywhere and rings
     * nothing for it (ADR 005), as Android's BotDotApp.reading: only to a botdot that keeps read positions (`unread`).
     * A chat's desk shows and hides its chat here.
     */
    val reading: ReadReport = ReadReport(
        scope,
        on = store.version.value.map { it != null && "unread" in it.features }.stateIn(scope, SharingStarted.Eagerly, false),
        front = inFront,
        post = { chat -> api.read(appId, chat) },
        onRead = { store.read(it) },
    )

    /** The message the next chat to open goes to (Android's `app.jump`): a search match, a question, a group's notification. */
    val jump: ChatJump = ChatJump()

    /** Each chat's plan fold and the stopped plans dismissed (PlanMemory): the app gives one kept on the phone. */
    var plans: PlanMemory = PlanMemory()
    /**
     * Allow or No on a Needs you row that asks for a permission ([Waiting.permission]), as Android's Home: answered on
     * botdot, then what waits read again. Null once it went, else why not.
     */
    @Throws(Exception::class)
    suspend fun answer(permission: String, yes: Boolean): String? {
        val failed = try { api.answerAsk(permission, yes); null } catch (e: kotlinx.coroutines.CancellationException) { throw e } catch (e: Exception) { e.message ?: tr("Couldn't answer") }
        refreshNeeds()
        return failed
    }
    /**
     * The taps on the tiles of the iPad's Home page (ADR 283, Android's homeTap), and the tile the Board is to show when
     * it opens (HomeTileTaps).
     */
    val tileTaps = HomeTileTaps(scope, api, store)

    /**
     * A missing app's button on a Needs you row ([Waiting.act]), as Android's ConnectAsks, in the one state Needs you
     * reads too ([Connects.press]): Open Apps, or Connect on a botdot without connect cards, leaves the Apps screen to the
     * app ([NeedsRows.Press.Apps]); Connect hands back the app's sign-in page ([NeedsRows.Press.Page], for the browser).
     */
    @Throws(Exception::class)
    suspend fun connect(id: String): NeedsRows.Press {
        val a = store.needs.value.value?.asks?.firstOrNull { it.id == id } ?: return NeedsRows.Press.Done
        return store.connects.press(api, a, store.version.value.value?.features)
    }

    /** Back to the front, after a sign-in page in the browser: how each Connect that waits stands ([Connects.check]), as Android's. */
    @Throws(Exception::class)
    suspend fun checkConnects() = store.connects.check(api)

    private suspend fun refreshNeeds() {
        try { store.needs.refresh() } catch (e: CancellationException) { throw e } catch (_: Exception) {}
    }

    /** The "@" of a chat's message box: [chat] a bot's id, or Mentions.CHIEF for the Chief's (MentionBox). */
    fun mentions(chat: String): MentionBox = MentionBox(store, chat, null, api)
    /** The "@" of a group's chat: its members, and "@all" (Android's GroupChatScreen). */
    fun groupMentions(groupId: String): MentionBox = MentionBox(store, groupKey(groupId), groupId)
    /** The scheduled jobs of the bot [botId] (JobsDesk), from the bots as the feed keeps them. */
    fun jobs(botId: String): JobsDesk = JobsDesk(scope, api, store, botId)

    /** Every bot's pages, the Pages list (PagesDesk). */
    fun pages(): PagesDesk = PagesDesk(scope, api, store)
    /** Settings → Skills: your library and the ones built into Claude Code. */
    fun skills(): SkillsDesk = SkillsDesk(scope, api, store)
    /** The tiles-on-home sheet (#447): a long press on Home's Board cards. */
    fun homeTiles(): HomeTilesDesk = HomeTilesDesk(scope, api, store)
    /** Settings → Storage. */
    fun storage(): StorageDesk = StorageDesk(scope, api, emptyList())
    /** Storage's Ask the Chief on [r]: the words a new Chief chat starts with, whose files they are named by the bots now. */
    fun askChief(desk: StorageDesk, r: StorageRow): String = desk.askWords(r, desk.whose(r) { id -> store.bots.value.value?.firstOrNull { it.id == id }?.name })
    /** The Chief's settings, following the feed while they are open. */
    fun chiefSettings(): ChiefSettingsDesk = ChiefSettingsDesk(scope, api, store, feed.events)

    /**
     * What keeps the home-screen widget (ADR 301) while the app runs: what waits, from this Store, and the Chief's line,
     * from this botdot's feed. [placed]: a widget is on a home screen; [drawn]: what it shows changed.
     */
    fun widget(keep: dev.botdot.app.widget.WidgetKeep, placed: () -> Boolean, drawn: () -> Unit): dev.botdot.app.widget.WidgetFollow =
        dev.botdot.app.widget.WidgetFollow(keep, store, feed.events, { api }, placed, drawn)

    /** The chat of the bot [botId], following this botdot's feed. [BotChat.stop] it when it is left. */
    fun chat(botId: String): BotChat = BotChat(scope, api, store, feed.events, botId, plans, reading)

    // The Chief's drafts of this account, one per conversation, as Android's BotDotApp keeps them (#2449): a sign-in
    // again, maybe another person's, starts with none (ADR 028).
    private var chiefDrafts: ChiefDrafts<ChiefPicked>? = null

    /** The Chief's chat, following this botdot's feed. [ChiefDesk.stop] it when it is left. */
    fun chief(chatId: String? = null): ChiefDesk {
        val drafts = chiefDrafts?.takeIf { it.isCurrent } ?: ChiefDrafts({ api }) { ChiefPicked() }.also { chiefDrafts = it }
        return ChiefDesk(scope, api, store, feed.events, chatId, plans, reading, drafts)
    }

    /** Home's first reads (FirstRunDesk): the front door's offers, What's new and the Chief's name, in this phone's [zone]. */
    fun firstRun(zone: String): FirstRunDesk = FirstRunDesk(api, scope, zone)

    /** The chat of the group [groupId], following this botdot's feed. [GroupChat.stop] it when it is left. */
    fun groupChat(groupId: String): GroupChat = GroupChat(scope, api, store, feed.events, groupId, reading)

    /**
     * Calls [onChange] with the lines above a chat's message box ([HeldLines]: Claude signed out, a usage limit, the other
     * connections held) now and after every change of this botdot's `claude`, until the returned job is cancelled.
     */
    fun watchHeld(onChange: (HeldLines) -> Unit): Job = scope.launch {
        val c = store.claude
        combine(c.signedOut, c.backAt, c.backAtName, c.held) { out, at, name, held -> HeldLines.of(out, at, name, held) }.collect { onChange(it) }
    }

    /** Calls [onChange] with Home's state now and after every change, until the returned job is cancelled or [close]. */
    fun watch(onChange: (HomeState) -> Unit): Job = scope.launch {
        val parts = combine(store.bots.value, store.groups.value, store.recent.value, store.dashboard.value, store.version.value) { b, g, r, d, v -> listOf(b, g, r, d, v) }
        val signIn = api.session?.signInNeeded ?: MutableStateFlow(null)
        val chief = combine(store.chief.value, store.chiefName, combine(folded, languageNow) { f, _ -> f }, homeTab, feed.state) { c, n, f, t, fs -> ChiefPart(c, n, f, t, fs == Feed.State.Retrying) }
        // The projects (a team chat's key waits on its team), the turns at work, the catch-up line's state and "Waiting on me".
        val projects = combine(store.version.value, store.projectList, store.company.value) { v, list, c -> Spaces.projects(v?.features, list, c?.company) }
        val needs = combine(store.needs.value, store.connects.at, tileTaps.words) { n, c, words -> Triple(n, c, words) }
        val more = combine(projects, store.turnLines.value, kept, waitingOnly, needs) { p, t, k, w, (n, c, words) -> More(p, t, k, w, ProjectUpdateCard.waiting(n), n?.asks, c, words) }
        // What Android's Home says went wrong: reading the bots.
        combine(parts, store.waiting, store.lines.lines, combine(store.bots.error, signIn) { e, s -> e to s }, combine(chief, more) { c, m -> c to m }) { p, w, l, (e, s), (ch, m) ->
            val (c, n, f, tab, off) = ch
            @Suppress("UNCHECKED_CAST")
            HomeState(p[0] as List<Bot>?, p[1] as List<Group>?, p[2] as List<Run>?, p[3] as Dashboard?, p[4] as VersionInfo?, w, l, e,
                signInNeeded = s != null && s == api.baseUrl.trimEnd('/'), chiefName = n, chiefUnread = c?.unread ?: 0, chiefBusy = c?.busy == true, folded = f,
                projects = m.projects, turnLines = m.turns, catchUpLine = c?.catchUp, kept = m.kept, waitingOnly = m.waitingOnly, cards = m.cards)
                .also { it.unreachable = off; it.chief = c }
                .also { it.chiefFresh = c?.chats?.firstOrNull { chat -> chat.unread > 0 }?.id; it.homeTab = tab; it.language = languageNow.value; it.asks = m.asks; it.connects = m.connects; it.tileWords = m.words }
        }.collect { onChange(it) }
    }

    /** The Chief's overview and name, what this device keeps for Home (the folded categories and Today's tab), and whether botdot can't be reached. */
    private data class ChiefPart(val chat: ChiefOverview?, val name: String, val folded: Set<String>, val tab: HomeTab, val unreachable: Boolean)

    private class More(val projects: List<Company>, val turns: Map<String, TurnLine>, val kept: CatchUp.Kept, val waitingOnly: Boolean, val cards: Map<String, String>?,
                       val asks: List<Ask>?, val connects: Map<String, Connects.At>, val words: TileWords)

    private val moveLock = Mutex()

    /** Pull to refresh, or after a change here: everything Home shows, at once (as Android's Home loads it). */
    @Throws(Exception::class)
    suspend fun refresh() = coroutineScope {
        listOf(store.bots, store.groups, store.chief, store.recent, store.needs, store.dashboard, store.version).forEach { launch { it.refresh() } }
    }

    /**
     * Saves where the row [key] was let go in [order] ([ListLayout.moved]), then reads the list again. Nothing is
     * sent when it stays where it was. A refusal throws its sentence.
     */
    @Throws(Exception::class)
    suspend fun move(order: List<String>, key: String) = moveLock.withLock {
        // One drag's save and the read after it before the next: two quick drags land in the order they were made, and
        // each is read against the list as the server holds it now. Asked here, not through the Store, whose parts
        // keep what they held when a read fails: a failed read throws its sentence instead of "nothing changed".
        val (bots, groups, features) = coroutineScope {
            val version = async { api.version() }
            val bots = async { api.bots() }
            val features = version.await().features
            Triple(bots.await(), api.groupsOf(features), features)
        }
        val m = ListLayout.moved(order, key, bots, groups, hasPinsShared(features))
        try {
            if (m?.group != null) api.updateGroup(m.group, m.change) else if (m?.bot != null) api.updateBot(m.bot, m.change)
        } finally {
            // What the next drag is read against, before it is let in; the rest of Home after.
            coroutineScope { listOf(store.bots, store.groups, store.version).forEach { launch { it.refresh() } } }
            scope.launch { listOf(store.chief, store.recent, store.needs, store.dashboard).forEach { launch { it.refresh() } } }
        }
    }

    fun close() {
        store.chatPages.clear() // signed out or another botdot: no chat's page stays in memory (#2067, #1375 C50)
        feed.connect(null)
        scope.cancel()
    }
}
