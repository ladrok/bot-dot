package dev.botdot.app.data

import kotlin.random.Random
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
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

    private val visit = CatchUpVisit(scope, store.chief) { settings }

    /** The app came to the front ([on]) or left it: the catch-up line's state follows ([CatchUpVisit.front]). */
    fun front(on: Boolean) = visit.front(on)

    /** The owner opened [what] (the Chief's chat, Needs you, a bot's chat), any way: the catch-up line that points to it ends ([CatchUp.opened]). */
    fun opened(what: CatchUp.Opened) = visit.opened(what)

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

    /** Calls [onChange] with Home's state now and after every change ([homeStates]), until the returned job is cancelled or [close]. */
    fun watch(onChange: (HomeState) -> Unit): Job = scope.launch {
        val signIn = api.session?.signInNeeded ?: MutableStateFlow(null)
        val around = combine(signIn, feed.state, languageNow, tileTaps.words) { s, f, l, words ->
            HomeAround(signInNeeded = s != null && s == api.baseUrl.trimEnd('/'), unreachable = f == Feed.State.Retrying, language = l, words = words)
        }
        val kept = combine(folded, waitingOnly, kept, homeTab) { f, w, k, t -> HomeKept(f, w, k, t) }
        homeStates(store, kept, around).collect { onChange(it) }
    }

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
