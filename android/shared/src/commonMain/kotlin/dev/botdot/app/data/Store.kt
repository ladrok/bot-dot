package dev.botdot.app.data

import kotlinx.atomicfu.locks.SynchronizedObject
import kotlinx.atomicfu.locks.synchronized
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.intOrNull

/**
 * What several screens show, kept once for the whole app: the bots, the groups, the Chief's chats, what waits for
 * you, the Board. A screen shows what's here at once, and it's brought up to date behind it.
 *
 * It follows the live feed: each event refreshes only the parts it changes, a burst of events refreshes once, and
 * only while something looks at that part (a screen, or the background connection's notification). A part nobody
 * looks at is refreshed when someone does again.
 */
class Store(
    private val scope: CoroutineScope,
    private val api: StateFlow<Api?>,
    // The app is in front (BotDotApp.resumed). Behind, only the background notification looks: a part that changed is
    // read again once in [quietMs], or at once when the app comes to front, not after every burst of events (#1115).
    private val front: StateFlow<Boolean> = MutableStateFlow(true),
    private val quietMs: Long = QUIET_MS,
    private val now: () -> Long = ::elapsedRealtimeMs,
) {

    /** One thing botdot has, as the app last heard it (null: not loaded yet). */
    inner class Part<T : Any>(
        /** What is kept of a read as it lands, once it is known to be kept. */
        private val land: (T) -> T = { it },
        private val fetch: suspend (Api) -> T,
    ) : SynchronizedObject() {
        private val _value = MutableStateFlow<T?>(null)
        val value: StateFlow<T?> = _value.asStateFlow()
        private val _error = MutableStateFlow<String?>(null)
        /** Why the last refresh failed (null once one works again). */
        val error: StateFlow<String?> = _error.asStateFlow()

        @kotlin.concurrent.Volatile private var stale = true
        // The botdot its value comes from, or its read started on: the botdot the app starts on does not clear it again.
        @kotlin.concurrent.Volatile private var from: String? = null
        private var loadedAt = 0L
        private var askedAt = 0L // when the newest read was sent
        private val lock = Mutex()
        private val kicks = Channel<Boolean>(Channel.CONFLATED) // true: soon (after a burst), false: now

        init {
            scope.launch {
                for (soon in kicks) {
                    if (soon) {
                        if (front.value) delay(BURST_MS)
                        else withTimeoutOrNull(quietMs) { front.first { it } }
                    }
                    kicks.tryReceive() // a change said while it waited: this read covers it
                    if (stale) refresh() // else a read started since the kick covers it (at start: the first look and the botdot both kick)
                }
            }
            // Someone started looking: bring it up to date if it's out of date.
            scope.launch {
                _value.subscriptionCount.map { it > 0 }.distinctUntilChanged().collect { if (it && stale) kicks.trySend(false) }
            }
        }

        private val watched get() = _value.subscriptionCount.value > 0

        // The read that has not started yet: whoever asks now shares it (#1112). Five answers in a row each ask for
        // the list again; they get one read that starts after all of them, not five one after another.
        private var queued: CompletableDeferred<Unit>? = null

        /** Get it again now, and wait for it (pull to refresh, after you changed something). The read starts after the call. */
        @Throws(Exception::class)
        suspend fun refresh() {
            val a = api.value ?: return
            val (mine, leads) = synchronized(this) {
                queued?.let { it to false } ?: CompletableDeferred<Unit>().also { queued = it }.let { it to true }
            }
            if (!leads) return mine.await()
            try {
                lock.withLock {
                    synchronized(this) { if (queued === mine) queued = null } // started: who asks from now on gets the next read
                    from = a.baseUrl // first: the botdot's clear from here on sees this read and leaves it
                    val at = synchronized(this) { stale = false; markAsked() }
                    runCatching { fetch(a) }
                        .onSuccess { if (api.value === a && !keepUnlessChanged(at, it)) changed() }
                        .onFailure {
                            stale = true
                            // Its screen closed: the kick loop may have left a change to this read, so it reads instead.
                            if (it is kotlinx.coroutines.CancellationException) { readSoon(); throw it }
                            _error.value = it.message
                        }
                }
            } finally {
                synchronized(this) { if (queued === mine) queued = null } // cancelled before it started: the next caller leads
                mine.complete(Unit)
            }
        }

        /** It changed on botdot: refresh soon if someone looks, otherwise when someone does. */
        fun changed() {
            synchronized(this) { said++; stale = true }
            readSoon()
        }

        private fun readSoon() { if (watched) kicks.trySend(true) }

        /**
         * Only if it wasn't just loaded (the feed's hello right after a screen's first load). A read sent just now that
         * has not landed yet is as good: it is read again only if that one fails.
         */
        fun changedIfOld() {
            synchronized(this) {
                val t = now()
                if (t - loadedAt <= FRESH_MS) return
                if (t - askedAt > FRESH_MS) said++ // else not said: the read on its way clears [stale] when it lands
                stale = true
            }
            readSoon()
        }

        /** What an event said, without asking botdot. */
        fun set(v: T) { _value.value = v; stale = false; loadedAt = now() }

        /** What botdot said (an event's tile, a bot's unread count): not a [change], so a read on its way still lands. */
        fun update(f: (T) -> T) { _value.value?.let { _value.value = f(it) } }

        // How many changes were drawn before botdot had them (#2504): a read sent before one, such as a tile switched or resized,
        // is answered with botdot as it was then, and would draw the change back until the next read.
        private var changes = 0

        // How many times botdot said it changed: a read sent before the last of them may be from before it (#2545).
        private var said = 0

        /** A read is sent now: what was changed and said before it, which its answer covers. */
        private fun markAsked(): Asked = synchronized(this) { askedAt = now(); Asked(changes, said) }

        /** A change the owner made, drawn at once before botdot has it (a switch, a size): a read already on its way is dropped when it lands. */
        fun change(f: (T) -> T) { synchronized(this) { _value.value?.let { _value.value = f(it); changes++ } } }

        /**
         * botdot answered a change with what this part holds now ([v], run as one step with it; null: it stays). A read
         * already on its way is dropped when it lands and read again: it may be from before that change, and would put it
         * back (a setup's project as it was before the Chief read it).
         */
        fun answered(v: () -> T?) { synchronized(this) { changes++; v()?.let { _value.value = it; _error.value = null; loadedAt = now() } } }

        /** What is shown is drawn again as [f] has it: nothing botdot said, so a read on its way still lands. */
        fun redraw(f: (T) -> T) { synchronized(this) { _value.value?.let { _value.value = f(it) } } }

        /**
         * A read of botdot's own ([get]: the Board's poll, its refresh button): kept unless a [change] was made
         * meanwhile; then it is dropped, and read again soon.
         */
        @Throws(Exception::class)
        suspend fun load(get: suspend () -> T) {
            val at = markAsked()
            if (!keepUnlessChanged(at, get())) changed()
        }

        /**
         * [v], from a read sent [at]: kept only if the owner made no [change] since. If botdot said since that it
         * [changed], [v] is shown but still out of date, and read again soon.
         */
        private fun keepUnlessChanged(at: Asked, v: T): Boolean {
            synchronized(this) {
                if (changes != at.changes) return false
                _value.value = land(v); _error.value = null; stale = said != at.said; loadedAt = now()
            }
            if (stale) readSoon()
            return true
        }

        /** Another botdot: forget what this one had. Not when what it has, or is reading, is from [baseUrl] already. */
        fun clear(baseUrl: String? = null) {
            if (baseUrl != null && from == baseUrl) return
            from = null; _value.value = null; _error.value = null; stale = true; if (watched) kicks.trySend(false)
        }
    }

    /** Where a [Part] stood when a read was sent: how many changes the owner had made, and botdot had said. */
    private class Asked(val changes: Int, val said: Int)

    val bots = Part { it.bots() }
    /** The newest page of the chats opened lately, for chats that open at once (#2067); gone with the account. */
    val chatPages = ChatPages()
    /** What each working bot's line reads, and what the Chief said it is about to do: the server's words, per chat (OpeningLine). */
    val lines = OpeningLines()
    /** Who carries on after the yes on a waiting job: the feed's words, per job (JobThens). */
    val jobThens = JobThens()
    /** Whether Claude is signed out, as the feed says: no bot can work until the owner signs in. */
    val claude = ClaudeState()

    private val _chiefName = MutableStateFlow(ChiefName.role)
    /** The Chief's name (ChiefName): from the Chief's list, and at once from the feed's `chief_name`. */
    val chiefName: StateFlow<String> = _chiefName.asStateFlow()

    // The lines are read from the lists of the botdot the app is on now: not from an answer of the one before.
    val chief = Part { a -> a.chief().also { c -> if (api.value === a) { lines.sync(OpeningLine.live(c)) { it.startsWith("chief:") }; _chiefName.value = ChiefName.of(c) } } }
    /** The latest runs of every bot, newest first: what the list shows under a bot's name. */
    val recent = Part { a -> a.recentRuns(100).also { runs -> if (api.value === a) lines.sync(OpeningLine.live(runs, lines.features)) { it.startsWith("bot:") } } }
    val dashboard = Part { it.dashboard(quiet = true) }
    // Its features say whether a bot's line is its working line: known here too, when the feed has not said hello yet.
    val version = Part { a -> a.version().also { v -> if (api.value === a) lines.serverHas(v.features) } }
    /**
     * The groups, each with what its chat holds now. None from a botdot server without groups, which is asked
     * nothing about them: its features are read first where they are not known yet.
     */
    val groups: Part<List<Group>> = Part { a ->
        // Features that cannot be read are a failed read, not a botdot server without groups: what is held stays.
        val features = (version.value.value ?: a.version().also { if (api.value === a) version.set(it) }).features
        a.groupsOf(features)
    }
    /** What each member at work in a group is doing, by its run (TurnLines): its working line from a server that has one. */
    val turnLines = TurnLines { lines.features }
    /** The groups that waiting jobs and tiles were asked in: the feed's words, per card (CardGroups). */
    val cardGroups = CardGroups()
    /** Pages bots saved (#346), from the feed's `page`: an open page and a bot's list of pages follow. */
    val pageSaves = PageSaves()
    /** What the apps on the Board and an app's page in full screen are handed and save (ADR 353): the feed's `page-data` tells it of another device's save. */
    val appData = AppData(scope, object : AppDataSource {
        override suspend fun read(botId: String, slug: String) = (api.value ?: throw IllegalStateException(tr("Not connected to botdot"))).appData(botId, slug)
        override suspend fun save(botId: String, slug: String, data: kotlinx.serialization.json.JsonElement, source: String, base: String?) =
            (api.value ?: throw IllegalStateException(tr("Not connected to botdot"))).saveAppData(botId, slug, data, source,
                base.takeIf { "app-data-version" in version.value.value?.features.orEmpty() })
    })
    val fileCommentSaves = FileCommentSaves() // a comment on a bot's file changed (ADR 329)
    val tileTicks = TileTicks() // a page's blocks read tiles (#395)
    /** The skill library and the Claude account's skills (for mentions and the skills "/" runs: see Mentions). */
    val skills = Part { a -> a.skills() }
    /** Every page of the account, for mentions of pages (#473): none from a botdot without `page-mentions`. */
    val pages = Part { a ->
        val features = (version.value.value ?: a.version().also { if (api.value === a) version.set(it) }).features
        if (Mentions.PAGE_MENTIONS in features) a.allPages() else emptyList()
    }
    /** Logins and payments, Bitwarden, memory changes, permissions, skills and tools asked for. (Jobs waiting for your OK
     *  come with [bots], plans for the Chief with [chief], the Board's tiles with [dashboard]: see [waiting].) */
    val needs = Part { a ->
        coroutineScope {
            val requests = async { runCatching { a.loginRequests() } }
            val bw = async { runCatching { a.bitwarden() } }
            val memory = async { runCatching { a.memoryChanges() } }
            val asks = async { runCatching { a.asks() } }
            val all = listOf(requests, bw, memory, asks).awaitAll()
            all.firstOrNull { it.isSuccess } ?: all.first().getOrThrow() // all failed: say why
            Needs(requests.await().getOrDefault(emptyList()), bw.await().getOrNull(), memory.await().getOrDefault(emptyList()), asks.await().getOrDefault(emptyList()),
                cardsRead = requests.await().isSuccess && asks.await().isSuccess)
        }
    }
    /** Where each missing app's Connect stands, for Home's rows, Needs you and a chat's cards alike (Connects). */
    val connects = Connects { needs.refresh() }

    /**
     * The account's company (#674): none from a botdot without `company`, which is asked nothing about it. From one with
     * `projects-many` (#689, #703) the project shown: every project is read into [projectList], and the one this device
     * chose ([showProject]) is shown, else the first; none while a new one is started ([newProject]). The Company's calls
     * then name it (Api.project).
     */
    val company: Part<CompanyHeld> = Part(land = { held ->
        // Not before: a read that is dropped must not leave its older list, nor its project as the one the calls name.
        listAsRead?.let { list -> _projectList.value = list.map(saves::over); api.value?.project = held.company?.id }
        CompanyHeld(held.company?.let(saves::over))
    }) { a ->
        val features = (version.value.value ?: a.version().also { if (api.value === a) version.set(it) }).features
        listAsRead = null
        when {
            !CompanySetup.shows(features) -> CompanyHeld(null)
            ManyProjects.many(features) -> {
                val list = a.companyList()
                listAsRead = list
                CompanyHeld(ManyProjects.shown(list, _shownProject.value, _addingProject.value))
            }
            else -> a.company()
        }
    }

    /** Every project as the read that lands next had them ([company]'s reads go one at a time). */
    @kotlin.concurrent.Volatile private var listAsRead: List<Company>? = null

    /** The changes of a project's setup on their way to botdot, in order; they outlive the screen they were made on. */
    internal val saves: ProjectSaves = ProjectSaves(scope, took = { tookProject(it) }, draw = { id, back ->
        company.redraw { held ->
            _projectList.value = _projectList.value.map { if (it.id == id) saves.over(back ?: it) else it }
            if (held.company?.id == id) CompanyHeld(saves.over(back ?: held.company)) else held
        }
        if (back != null) scope.launch { runCatching { company.refresh() } } // what botdot refused may be what it no longer has
    })

    /** The project a call names: [c], also once another one is shown; none on a botdot of one project. */
    internal fun named(c: Company): String? = c.id.takeIf { many }

    private val _projectList = MutableStateFlow<List<Company>>(emptyList())
    /** Every project (#689, #703), from a botdot with `projects-many`; empty from an older one. */
    val projectList: StateFlow<List<Company>> = _projectList.asStateFlow()
    private val _shownProject = MutableStateFlow<String?>(null)
    private val _addingProject = MutableStateFlow(false)
    /** "New project" is on screen: the start screen, for another project. */
    val addingProject: StateFlow<Boolean> = _addingProject.asStateFlow()
    private val many get() = ManyProjects.many(version.value.value?.features)

    /** Show project [id] (the device remembers it apart: Settings.project). */
    fun showProject(id: String?) {
        _shownProject.value = id
        _addingProject.value = false
        if (!many || _projectList.value.isEmpty()) return // not read yet: the read picks it
        val c = ManyProjects.shown(_projectList.value, id, false)
        api.value?.project = c?.id
        company.set(CompanyHeld(c))
    }

    /** "New project": the start screen; its Go makes one after the others. */
    fun newProject() {
        _addingProject.value = true
        api.value?.project = null
        company.set(CompanyHeld(null))
    }

    /**
     * The start screen closed with no project made (a phone's Back): the project shown before shows again, and the app
     * is no longer adding one. Android's start screen stays until another space is picked, so it has no such Back.
     */
    fun leaveNewProject() {
        if (!_addingProject.value) return
        _addingProject.value = false
        if (many && _projectList.value.isNotEmpty()) showProject(_shownProject.value)
        else scope.launch { runCatching { company.refresh() } } // one project: botdot's again
    }

    /**
     * A project as botdot answered a change of it: shown when it is the one shown, kept in the list either way. [made]:
     * the answer to Go on the start screen, shown while that screen is still on, even when the feed's `project` event
     * put it in the list first (it is sent before the answer, so the start screen stayed on). [from]: the botdot that
     * answered, for what may outlive a switch to another one, which has no such project.
     */
    fun tookProject(c: Company, made: Boolean = false, from: Api? = null) {
        if (from != null && api.value.let { it != null && it !== from }) return
        company.answered {
            saves.answered(c)
            val now = saves.over(c)
            if (!many) return@answered CompanyHeld(now)
            val made = made && _addingProject.value
            _projectList.value = ManyProjects.changed(_projectList.value, c.id, now)
            if (made) { _addingProject.value = false; _shownProject.value = c.id }
            if (made || company.value.value?.company?.id == c.id) { api.value?.project = c.id; CompanyHeld(now) } else null
        }
    }

    /** The project shown was deleted: the first of the others is shown. */
    fun projectGone(id: String) {
        saves.forget(id)
        _projectList.value = ManyProjects.changed(_projectList.value, id, null)
        if (company.value.value?.company?.id == id) showProject(null)
    }

    /** The account's projects, for mentions of projects (#700, #705): none from a botdot without `project-mentions`. */
    val projects = Part { a ->
        val features = (version.value.value ?: a.version().also { if (api.value === a) version.set(it) }).features
        if (Mentions.PROJECT_MENTIONS in features) a.projectRefs(features) else emptyList()
    }

    private val parts = listOf(bots, chief, recent, dashboard, version, needs, skills, groups, pages, company, projects)

    /** Everything that waits for you, from the parts above: one list, so every screen counts the same. */
    private val cardsWaiting: Flow<List<Waiting>> = combine(bots.value, chief.value, needs.value, dashboard.value, cardGroups.value) { b, c, n, d, g -> waitingOf(b.orEmpty(), c, n, d, g) }
    val waiting: Flow<List<Waiting>> = combine(cardsWaiting, groups.value, bots.value) { cards, chats, members ->
        cards + groupQuestions(chats.orEmpty(), cards, members.orEmpty()).map { q ->
            Waiting(q.who?.color ?: NO_COLOR, "${q.who?.name}: ${q.title}", q.who?.outfit, group = q.replyTo?.group?.id, question = q.replyTo)
        }
    }

    init {
        // The botdot is known (right after the app starts) or another one was chosen: what's looked at loads (again).
        scope.launch {
            var had: String? = null
            api.collect { a -> if (a?.baseUrl != had) { if (had != null) saves.forget(); lines.serverHas(null); lines.clear(); jobThens.clear(); claude.clear(); _chiefName.value = ChiefName.role; turnLines.clear(); cardGroups.clear(); pageSaves.clear(); appData.clear(); fileCommentSaves.clear(); chatPages.clear(); connects.clear(); parts.forEach { it.clear(a?.baseUrl) }; _projectList.value = emptyList(); _addingProject.value = false; had = a?.baseUrl }
                // A new Api for the same botdot (signed in again) acts on the project shown, as the one before it.
                else if (a != null && many) a.project = company.value.value?.company?.id
            }
        }
    }

    /** A feed event: refresh what it changed. */
    fun handle(ev: FeedEvent) {
        lines.handle(ev) // a working bot's line: said, changed, or gone with its run
        jobThens.handle(ev) // who carries on after the yes on a waiting job
        claude.handle(ev) // Claude signed out, or in again
        turnLines.handle(ev) // what a member at work in a group said it is doing
        cardGroups.handle(ev) // the group a waiting job or tile was asked in
        pageSaves.handle(ev) // a bot saved a page (#346)
        fileCommentSaves.handle(ev) // a comment on a bot's file changed (ADR 329)
        chatPages.handle(ev) // a chat that is not on screen has a kept page that is no longer the newest (#2067)
        if (ev.type == "page-data") appData.told(ev.data) // an app's data was saved or reset on another device (ADR 353)
        if (ev.type == "page") pages.changed() // its title can be mentioned (#473)
        if (ev.type == "company" || ev.type == "project") projects.changed() // its name can be mentioned (#700)
        // What happens in a group: who works in it, its newest reply, its question, its stopped line, its new replies.
        // At once, and again from botdot where a list fetched meanwhile may be from before the event.
        if (ev.type.startsWith("group_")) {
            groups.update { Groups.on(it, ev) }
            if (ev.type == "group_run_started" || ev.type == "group_run_finished" || ev.type == "group_unread") groups.changed()
        }
        // The company as it is now, from any app or the Chief's tools. With several projects `company` speaks only of
        // the first, for older apps: `project` says the same of each (#689, #703).
        if (many) ManyProjects.event(ev)?.let { (id, c) -> onProject(id, c) }
        else CompanySetup.event(ev)?.let { h -> company.set(CompanyHeld(h.company?.let(saves::over))) }
        bots.update { Asks.on(it, ev) } // a bot asks the owner something, or no longer does: its row says so at once
        when (ev.type) {
            "hello" -> {
                // It carries botdot's version: no need to ask.
                runCatching { Api.JSON.decodeFromJsonElement(VersionInfo.serializer(), ev.data) }.getOrNull()?.takeIf { it.version.isNotEmpty() }?.let { version.set(it) }
                ev.data.str("chiefName").ifEmpty { null }?.let { _chiefName.value = ChiefName.named(it) } // where it stands, also with no screen open
                listOf(bots, chief, recent, dashboard, needs, skills, groups, company).forEach { it.changedIfOld() } // what happened while the phone was away
            }
            "reset" -> parts.forEach { it.changed() }
            "run_started", "run_finished", "waiting", "bot_message" -> { bots.changed(); recent.changed() }
            "bots" -> { bots.changed(); skills.changed() } // a bot may have made or picked a skill
            "groups" -> groups.changed() // a group was made, changed or deleted, or a deleted bot left one
            "approvals" -> { bots.changed(); needs.changed(); dashboard.changed() }
            // Deleting even an already-read chat clears its notification on every device.
            "chat_seen" -> chief.value.value?.questionChat?.let { if (ev.data.str("chat") == "chief:${it.id}") chief.changed() }
            "chief_started", "chief_reply", "chief_edited", "chief_suggestion", "plan_closed" -> chief.changed()
            "chief_name" -> { _chiefName.value = ChiefName.named(ev.data.str("name")); chief.changed() } // the owner gave the Chief another name
            "login_request", "login_request_closed", "asks", "bitwarden" -> { needs.changed(); bots.changed() } // a bot's figure says it needs you
            "update_available" -> version.changed()
            // The owner's messages that wait for a bot changed: one was taken, started, or was taken back. The list
            // at once, and again from botdot, as with `unread` below. (A Chief chat's list is kept by its chat.)
            "queued" -> if (Queued.event(ev)?.first?.startsWith("bot:") == true) {
                bots.update { queuedOn(it, ev) }
                bots.changed()
            }
            // A chat's new replies changed: a new one came, or an app read the chat.
            "unread" -> {
                val chat = ev.data.str("chat")
                val n = (ev.data["unread"] as? JsonPrimitive)?.intOrNull ?: 0
                when {
                    chat.startsWith("bot:") -> {
                        // At once, and again from botdot: a list that was being fetched meanwhile may be from before this.
                        bots.update { Unread.set(it, chat.removePrefix("bot:"), n, ev.data.str("firstUnread").ifEmpty { null }, ev.data.str("readAt").ifEmpty { null }) }
                        bots.changed()
                    }
                    chat.startsWith("chief:") -> chief.changed() // the Chief's place in the list shows the server's sum
                }
            }
            // An app the Chief builds started, says what it does now, failed or is gone (ADR 354, ADR 360): the Board again.
            "app-build" -> dashboard.changed()
            "dashboard" -> {
                // One tile's new value: put it in place. Otherwise the Board itself changed.
                val tile = (ev.data["tile"] as? JsonObject)?.let { runCatching { Api.JSON.decodeFromJsonElement(Tile.serializer(), it) }.getOrNull() }
                if (tile != null) dashboard.update { d -> d.copy(tiles = d.tiles.map { if (it.id == tile.id) tile else it }) } else dashboard.changed()
                tileTicks.tick(tile?.id)
            }
        }
    }

    private fun onProject(id: String, said: Company?) {
        if (said == null) saves.forget(id)
        val c = said?.let(saves::over)
        _projectList.value = ManyProjects.changed(_projectList.value, id, c)
        val shown = company.value.value?.company?.id
        when {
            c == null -> if (shown == id) showProject(null)
            shown == id -> company.set(CompanyHeld(c))
            shown == null && !_addingProject.value && company.value.value != null -> showProject(_shownProject.value)
        }
    }

    /** The server took this app's report: that chat is read, so its dots go here too, also while the live feed is down. */
    fun read(chat: String) {
        when {
            chat.startsWith("bot:") -> bots.update { Unread.set(it, chat.removePrefix("bot:"), 0, null) }
            chat.startsWith("group:") -> groups.update { Groups.setUnread(it, chat.removePrefix("group:"), 0, null) }
            chat.startsWith("chief:") -> if (chief.value.value?.chats?.any { it.id == chat.removePrefix("chief:") && it.unread > 0 } == true) chief.changed()
        }
    }

    companion object {
        private const val BURST_MS = 250L
        private const val QUIET_MS = 30_000L
        private const val FRESH_MS = 1_500L
    }
}

/**
 * Who carries on after the yes on a waiting job (`then`, docs/api.md "What follows a yes"). The feed says it, in the
 * `jobs` of its `approvals` ("hello", and the `approvals` event): a bot's own list of jobs, which the cards are drawn
 * from, does not carry it. Kept by "<botId>/<jobId>" as the feed last said where things stand: an event the feed
 * replays from before "hello" is older than what "hello" said.
 */
class JobThens {
    private val _value = MutableStateFlow<Map<String, Then>>(emptyMap())
    val value: StateFlow<Map<String, Then>> = _value.asStateFlow()
    private var helloAt: String? = null

    fun handle(ev: FeedEvent) {
        when (ev.type) {
            "hello" -> {
                helloAt = ev.data.str("lastEventId").ifBlank { null }
                _value.value = (ev.data["approvals"] as? JsonObject)?.let(Then::ofJobs).orEmpty()
            }
            "approvals" -> if (!isReplayOf(ev.id, helloAt)) Then.ofJobs(ev.data)?.let { _value.value = it }
        }
    }

    /** Another botdot: forget what this one said. */
    fun clear() { helloAt = null; _value.value = emptyMap() }
}

/**
 * Whether Claude is signed out, as the feed last said it: `claude` in "hello", then the `claude` event
 * (docs/api.md). A "hello" that does not say leaves what was known; an event the feed replays from before "hello" is
 * older than what "hello" said. Only for a botdot of Milestone 7 on ([saysSignedOut]): one from before sends the
 * same words, and its screens stay as they were.
 */
class ClaudeState {
    private val _signedOut = MutableStateFlow(false)
    val signedOut: StateFlow<Boolean> = _signedOut.asStateFlow()
    // When the bots carry on after Claude's usage limit (#1090), or null: one line says it, as for a sign-out.
    private val _backAt = MutableStateFlow<String?>(null)
    val backAt: StateFlow<String?> = _backAt.asStateFlow()
    // Whose limit `backAt` is, when it is not Claude's (the account default is a provider): null says Claude's.
    private val _backAtName = MutableStateFlow<String?>(null)
    val backAtName: StateFlow<String?> = _backAtName.asStateFlow()
    // The other connections botdot holds (#1668): a line each, beside the account default's.
    private val _held = MutableStateFlow<List<ClaudeHeld>>(emptyList())
    val held: StateFlow<List<ClaudeHeld>> = _held.asStateFlow()
    private var helloAt: String? = null

    private var says = false // this botdot's apps say it ([saysSignedOut]), as its "hello" named its features

    fun handle(ev: FeedEvent) {
        when (ev.type) {
            "hello" -> {
                helloAt = ev.data.str("lastEventId").ifBlank { null }
                says = saysSignedOut(ev.data.arr("features")?.mapNotNull { (it as? JsonPrimitive)?.content })
                if (!says) _signedOut.value = false else claudeSignedOut(ev.data["claude"])?.let { _signedOut.value = it }
                _backAt.value = if (says) claudeBackAt(ev.data["claude"]) else null
                _backAtName.value = if (_backAt.value != null) claudeBackAtName(ev.data["claude"]) else null
                _held.value = if (says) claudeHeld(ev.data["claude"]) else emptyList()
            }
            "claude" -> if (says && !isReplayOf(ev.id, helloAt)) claudeSignedOut(ev.data)?.let { _signedOut.value = it; _backAt.value = claudeBackAt(ev.data); _backAtName.value = if (_backAt.value != null) claudeBackAtName(ev.data) else null; _held.value = claudeHeld(ev.data) }
        }
    }

    /** Another botdot: forget what this one said. */
    fun clear() { helloAt = null; says = false; _signedOut.value = false; _backAt.value = null; _backAtName.value = null; _held.value = emptyList() }
}

/**
 * The bots after the feed's `queued` event about a bot's chat: that bot with the event's list of what waits for it,
 * the others as they were. Any other event, and one about a Chief chat, changes nothing.
 */
fun queuedOn(bots: List<Bot>, ev: FeedEvent): List<Bot> {
    val (chat, list) = Queued.event(ev) ?: return bots
    if (!chat.startsWith("bot:")) return bots
    val id = chat.removePrefix("bot:")
    return bots.map { if (it.id == id) it.copy(queuedValue = list) else it }
}

data class Needs(
    val requests: List<LoginRequest> = emptyList(),
    val bitwarden: BitwardenStatus? = null,
    val memory: List<MemoryChange> = emptyList(),
    val asks: List<Ask> = emptyList(),
    /** Whether both lists of cards, [requests] and [asks], were read: a list that failed to load is empty, not a list of nothing waiting. */
    val cardsRead: Boolean = true,
) {
    val bitwardenLocked get() = bitwarden?.let { it.configured && !it.unlocked } == true
}

/**
 * One thing that waits for you: the colour and outfit of the bot it's about (no colour: it is about no bot, and its
 * mark is the Chief's), what it is in words, and that [bot]'s id (null: the Chief's), whose key says Needs you (#397).
 */
/**
 * One thing that waits for the owner, as home's Needs you rows show it. [permission]: the id of a permission a bot asks
 * for, whose row says all there is to it, so the row itself answers it with No and Allow; anything else opens Needs you.
 */
/**
 * [act]: the ask whose row has its card's main button ([actLabel]: Connect, Reconnect, Open Connectors), as a permission's has No and Allow.
 * [group]: the group the card was asked in, where it stands at the end of that chat alone. [chief]: it stands in the Chief's chat
 * and in no bot's own (a job, a tile, a login or an action the Chief asked for): where a key that says Needs you leads
 * ([Keypad.waitTarget]).
 */
data class Waiting(val color: String?, val text: String, val outfit: JsonElement? = null, val bot: String? = null, val permission: String? = null, val group: String? = null, val act: String? = null, val actLabel: String? = null, val chief: Boolean = false, val question: ChatHit? = null)

private const val NO_COLOR = "#888780" // the grey of a bot without a colour (FigureDef.GREY)

fun waitingOf(bots: List<Bot>, chief: ChiefOverview?, needs: Needs?, dash: Dashboard?, cardGroups: Map<String, GroupRef> = emptyMap()): List<Waiting> {
    val byId = bots.associateBy { it.id }
    // As the web page marks it: a bot as it looks now, in the colour the server sent for one that is gone, else grey.
    val about = { ref: BotRef?, text: String ->
        if (ref == null) Waiting(null, text) else byId[ref.id].let { b -> Waiting(b?.color ?: ref.color ?: NO_COLOR, text, b?.outfit, ref.id) }
    }
    val nameOf = { id: String?, fallback: String -> byId[id]?.name ?: fallback }
    return buildList {
        needs?.requests?.forEach { r ->
            val who = r.bot?.name ?: if (r.from == "chief") tr("The Chief") else tr("A bot")
            add(about(r.bot, if (r.kind == "card") tr("{who} wants to pay on {site}", "who" to who, "site" to r.site) else tr("{who} needs a login for {site}", "who" to who, "site" to r.site)).copy(group = r.group?.id, chief = r.from == "chief"))
        }
        if (needs?.bitwardenLocked == true) add(about(needs.bitwarden?.wantedBy, tr("Bitwarden is locked")))
        bots.forEach { b -> b.jobs.filter { it.waits }.forEach { j -> add(Waiting(b.color ?: NO_COLOR, "${b.name}: ${jobWaits(j)}", b.outfit, b.id, group = cardGroups[CardGroups.jobKey(b.id, j.id)]?.id, chief = j.askedBy == "chief")) } }
        // A guarded change is not one to the shared memory: its line is the server's title ("Forget for good").
        needs?.memory?.forEach { m ->
            val who = nameOf(m.botId, m.bot?.name ?: tr("A bot"))
            val title = m.titleValue.textOrNull().takeIf { m.guarded }
            add(about(m.bot ?: byId[m.botId]?.let { BotRef(it.id) }, if (title != null) "$who: $title" else tr("{who} wants to change the shared memory", "who" to who)).copy(group = m.group?.id))
        }
        chief?.chats?.forEach { c -> c.waiting?.let { w -> add(about(w.from, tr("{name} sent the Chief a plan: {title}", "name" to w.from.name, "title" to c.title)).copy(chief = true)) } }
        needs?.asks?.forEach { a ->
            val who = a.bot?.name ?: tr("The Chief")
            // What stands in the Chief's chat and not in its bot's own (standsInChat): the Chief's own action on a bot's behalf.
            val inChief = a.group == null && a.bot?.id?.let { !a.standsInChat(it) } == true
            if (a.kind == "permission") {
                add(about(a.bot, tr("{who} asks to {what}", "who" to who, "what" to (a.what?.label ?: a.permission))).copy(permission = a.id, group = a.group?.id, chief = inChief))
                return@forEach
            }
            a.actLabel?.let { label ->
                add(about(a.bot, "$who: ${a.title.ifBlank { a.line }}").copy(act = a.id, actLabel = label, group = a.group?.id, chief = inChief))
                return@forEach
            }
            add(about(a.bot, when {
                // What the card says first: the action itself (`headline`), as the web page's rows say it.
                !a.headline.isNullOrBlank() -> a.headline.orEmpty()
                // A tool: what its notification says under the bot's name ("Asks to install gh"), as one line. The
                // words are made here, because `GET /api/asks` has no such line; without the tool's name, the title.
                ToolCard.isTool(a) -> ToolCard.name(a).let { tool -> if (tool.isNotEmpty()) tr("{who} asks to install {tool}", "who" to who, "tool" to tool) else if (a.title.isNotBlank()) "$who: ${a.title}" else tr("{who} asks to install a tool", "who" to who) }
                a.title.isNotBlank() -> "$who: ${a.title}"
                a.written && a.line.isNotBlank() -> "$who: ${a.line}" // a skill it wrote: the server's line, nothing is installed
                else -> tr("{who} asks to install the skill {name}", "who" to who, "name" to (a.skill?.name ?: "")).trim()
            }).copy(group = a.group?.id, chief = inChief))
        }
        dash?.waiting?.forEach { t ->
            add(about(byId[t.bot]?.let { BotRef(it.id) }, nameOf(t.bot, tr("The Chief")) + ": " + if (t.approved && t.change != null) tr("a change to “{title}” on the Board waits for your OK", "title" to t.title) else tr("“{title}” on the Board waits for your OK", "title" to t.title)).copy(group = cardGroups[CardGroups.tileKey(t.id)]?.id, chief = t.askedBy != "bot"))
        }
    }
}

/** What waits on a job, in a few words: the job itself, before its first OK, or a change beside the approved one. */
fun jobWaits(j: Job): String = if (j.approved && j.change != null) tr("a change to a job waits for your OK") else tr("a job waits for your OK")
