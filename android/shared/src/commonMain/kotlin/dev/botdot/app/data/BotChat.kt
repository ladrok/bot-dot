package dev.botdot.app.data

import dev.botdot.app.answerview.ViewChatRead
import dev.botdot.app.answerview.ViewChats
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.FlowPreview
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.debounce
import kotlinx.coroutines.flow.emptyFlow
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.datetime.LocalDate
import kotlinx.datetime.TimeZone
import kotlinx.datetime.toLocalDateTime

/**
 * One run as a chat draws it: what started it ([asked] the owner's words, or a [chip]: a job, a schedule, the main
 * assignment) and what came of it ([reply] Markdown, the [draft] while it works, [ended] when it did not finish).
 * The rules are decided here, once for both phones (ADR 242).
 */
data class RunView(
    val run: Run,
    /** The owner's own message, with its files; null when they asked nothing in words. */
    val asked: String?,
    val askedFiles: List<Attachment>,
    /** What started it when it was not the owner's words: "Morning mail · 07:00", "⏰ Scheduled run · 07:00", … */
    val chip: String?,
    /** It is working: its line says what it does ([line]); its reply as written so far stands in [draft]. */
    val working: Boolean,
    val line: String,
    val draft: String?,
    /** The reply, Markdown ("Done." for an empty one with nothing else to show). */
    val reply: String?,
    /** What a run that did not finish says, and whether it is a problem (drawn as one) or only "Stopped.". */
    val ended: String?,
    val problem: Boolean,
    /** The files it attached to its reply. */
    val files: List<Attachment>,
    /**
     * Its quick answers, while they can be answered ([BotChat.answer]): under the bot's open question, or the newest
     * reply when it asks none; [yes] is the one that says yes, filled with the bot's colour (-1 for none).
     */
    val choices: List<String> = emptyList(),
    val yes: Int = -1,
    /** The small × after [choices] is offered ([QuickAnswers]), and the owner put them away: drawn without them, with Undo for [QuickAnswers.UNDO_MS]. */
    val canDismiss: Boolean = false,
    val dismissed: Boolean = false,
    /** Several questions at once there: a box and its choices under each ([BotChat.answerQuestions]). */
    val questions: List<String> = emptyList(),
    val questionChoices: List<List<String>> = emptyList(),
    /** Its step line ([RunSteps.shows]; Android's StepLine), with its steps to unfold; null where it has none. */
    val steps: StepLine? = null,
    /** The pages it made or changed, a chip each under its reply that opens it ([Pages.chips]). */
    val pages: List<PageRef> = emptyList(),
    /** What it learned, a chip each under its reply ([LearnedChips]). */
    val learned: List<LearnedChip> = emptyList(),
    /** The tile of the project's board the owner's message pointed at, named small above it ([CardEdit.about], ADR 276). */
    val about: String? = null,
    /** Another bot's message or a Chief task that started it, folded ([ChatParts.from]); null for any other start. */
    val from: ChatFold? = null,
    /** Its reply folded as one between bots ([ChatParts.exchange]); null when it is drawn as itself. */
    val exchange: ChatFold? = null,
    /** The notes other bots left that it read at its start, folded; null for none. */
    val notes: NotesView? = null,
    /** The messages that steered it while it worked, after what started it. */
    val steered: List<SteeredView> = emptyList(),
    /** Under its reply: when and how long it took; "" when its step line says it. */
    val footer: String = "",
    /** A long reply folded to its first paragraph, with "More" ([ChatParts.folded]); null when it is shown whole. */
    val folded: String? = null,
    /** The apps it found signed out, a Reconnect card each under its reply or its problem (#431), but one a missing app's card in Needs you connects ([Reconnects.shown]). */
    val reconnect: List<ReconnectCard> = emptyList(),
    /** Its plan folded under its reply, or under why it ended: "Plan · 5 of 5 done" ([Plan]); null while the dock shows it, or for none. */
    val plan: Plan? = null,
    /** Its tools took screenshots: "Screenshots ›" under it, which reads them ([ReplyPictures.screenshots]). */
    val screenshots: Boolean = false,
    /** "Open as document" can stand under its reply (#348): botdot exports documents; whether the reply is long is [DocumentExport.isDocument]'s. */
    val document: Boolean = false,
    /** What it offers under [ended], when it failed and is the last of the chat; null for any other. */
    val fail: FailOffer? = null,
    /** It replies to the run above it (#627): a further round of that block, under a thin line. */
    val further: Boolean = false,
    /** The question the owner's message answers, one line over it, a tap going to the reply that asked ([AnswerQuote]); null for none. */
    val quote: AnswerQuote.Quote? = null,
) {
    /** Where the "New" line of this run goes: above what started it, or, false, above the rest: under the owner's own message, or when nothing is drawn for what started it. */
    val newAbove: Boolean get() = asked == null && (notes != null || from != null || chip != null)
}

/** A run's step line (#625, #636): [label] in words, [count] steps so far, [held] while it waits for an OK, its [timeline]. */
data class StepLine(val label: String, val now: String, val count: Int, val held: Boolean, val timeline: List<RunSteps.Row>)

/** Everything a bot's chat draws, at one moment. */
class BotChatState(
    val bot: Bot?,
    /** A file path in its replies opens in the viewer (`document-viewer` and chat files, [DocumentView.opensChatFiles]). */
    val opensFiles: Boolean = false,
    /** The runs as botdot sent them, newest first, quiet ones and those that wait left out: what a screen that draws a run itself reads. */
    val shown: List<Run> = emptyList(),
    /** [shown] as the chat draws them, oldest at the top (#625, #627, [ChatOrder.rounds]): each block a run and those that reply to it. */
    val blocks: List<List<Run>> = emptyList(),
    /** How a run is drawn, by its id: each made only when read, so a chat pays for those on screen. */
    private val views: Map<String, Lazy<RunView>>,
    /** The owner's messages that wait until the bot is free, oldest first (with the "Take back" and "Steer" buttons). */
    val queued: List<Queued>,
    /** Messages whose turn came, until their runs are in the chat: drawn as they stood, without buttons. */
    val started: List<Queued>,
    val loaded: Boolean,
    /** A run is going: Stop is offered. */
    val running: Boolean,
    /**
     * Stop takes Send's place in the message box ([boxStops]): this botdot takes no message while one works. Else
     * Send stays and each working line has its own Stop, as on Android.
     */
    val boxStops: Boolean,
    /** The owner's message on its way, drawn until the server's version of it is in the chat. */
    val sent: SentMessage?,
    val sending: Boolean,
    /** The line above the message box: why the last send failed, until the owner sends or edits. */
    val note: String?,
    /** A message that failed and waits for the box to take it back (the box puts it back). */
    val back: FailedSend?,
    /** Files picked for the next message, uploaded. */
    val files: List<Attachment>,
    val uploading: Boolean,
    /** Something to say once at the bottom of the screen ("Couldn't load", "Stopping…"), with a count that tells a new one. */
    val notice: String?,
    val noticeCount: Int,
    /** Above the message box while a reply is picked ([BotChat.replyTo]): "Reply to: Plan my week"; null for none. */
    val replying: String? = null,
    /** The dock above the message box: its run at work's plan, or its newest run's that stopped before its plan was done. */
    val plan: DockPlan? = null,
    /** The run the next message replies to and the first line of its block's request, as [replying] says it unformatted. */
    val reply: ReplyingTo? = null,
    /** The notes waiting for its next run (the bot's inbox); an older botdot has none. */
    val waiting: List<InboxNote> = emptyList(),
    /** What it watches (ADR 248); an older botdot has none. */
    val watches: List<Watch> = emptyList(),
    /** The run the "New" line is drawn at: the server's first new reply when the chat came on screen ([BotChat.arrive]). */
    val newFirst: String? = null,
    /** Nothing in it yet (#727): the box in the middle under its head and name, with [jobs] under it. */
    val empty: Boolean = false,
    /** The jobs an empty chat offers to run now: those on and approved ([EmptyChatJobs]). */
    val jobs: List<JobChip> = emptyList(),
    /** [waiting] folded as "Notes waiting:" and who left them; null for none. */
    val notes: NotesView? = null,
    /** Under the notes that wait: how long the oldest has waited ([NotesWake.line]), and whether "Run now" is offered. */
    val notesFoot: String = "",
    val runsNotes: Boolean = false,
    /** "Steer" under a message that waits (ADR 040). */
    val steers: Boolean = false,
    /** Its top bar's buttons: its Files (#603), its computer's screen, its scheduled jobs, with a dot when one waits for the OK. */
    val showsFiles: Boolean = false,
    val showsScreen: Boolean = false,
    val hasJobs: Boolean = false,
    val jobsWait: Boolean = false,
) {
    /** Each run of [shown] as a chat draws it, newest first. */
    val runs: List<RunView> by lazy { shown.mapNotNull { view(it.id) } }

    /** The runs in the order they are drawn, oldest at the top: [blocks], one round after another. */
    val rows: List<RunView> by lazy { blocks.flatten().mapNotNull { view(it.id) } }

    /** The run [id] as a chat draws it; null when it is not in the chat. */
    fun view(id: String): RunView? = views[id]?.value

    /** The chat as its answer views read it (ADR 265): the newest reply they answer, and what the owner said after each, with what is still on its way. */
    val viewChat: ViewChatRead by lazy { ViewChatRead(ViewChats.bot(shown, started.map { it.text } + queued.map { it.text } + listOfNotNull(sent?.text))) }
}

/** The run the next message replies to (#627), until the message goes or ✕: [text] names its block's request. */
data class ReplyingTo(val runId: String, val text: String, val passage: String = "") {
    fun preview(name: String?): Quote.Ref? = Quote.passage(name.orEmpty().ifBlank { tr("Reply") }, passage.ifBlank { text })
}

/**
 * A bot's chat, kept while it is on screen, for both phones (ADR 242): its newest runs first, older ones as it is
 * scrolled up, what waits, the message on its way and what a failed send keeps, the drafts of its runs at work, and
 * Stop. It follows the live feed's [events] for this bot. Android's BotChatModel (ui/ChatModels.kt) is a thin adapter
 * of this: it reads [state] and calls what the owner does, and the files picked in its message box are its own.
 * [apiOf] is botdot as the app has it now (null while it is not connected); a [scope] that outlives the screen lets a
 * send, a Take back or a Stop go on when the chat is left.
 */
@OptIn(FlowPreview::class, ExperimentalCoroutinesApi::class)
class BotChat(
    private val scope: CoroutineScope,
    private val apiOf: () -> Api?,
    private val store: Store,
    private val events: Flow<FeedEvent>,
    val botId: String,
    /** Each chat's plan fold and the stopped plans dismissed, on this phone. */
    private val plans: PlanMemory = PlanMemory(),
    /**
     * Where the chat on screen is told to botdot, which reads it everywhere (ADR 005): from [arrive], once its "New"
     * line is placed, to [clearNew] or [stop]. Null: nowhere (Android's screen reports it itself, NewReplies).
     */
    private val reading: ReadReport? = null,
) {
    constructor(scope: CoroutineScope, api: Api, store: Store, events: Flow<FeedEvent>, botId: String, plans: PlanMemory = PlanMemory(), reading: ReadReport? = null) :
        this(scope, { api }, store, events, botId, plans, reading)

    private val api: Api get() = apiOf() ?: throw ApiException(NOT_CONNECTED)
    private val planChat = "bot:$botId"
    // Told to [reading] as on screen ([arrive]), and its new replies as the list last had them.
    private var reported = false
    private var reportedUnread = 0
    // The newest page it had when it was left, if this botdot has it (#2067): drawn at once, until botdot's own page comes.
    // And the generation of the pages it keeps its own with: a sign-out in between drops them (ADR 028).
    private val pagesGeneration = store.chatPages.generation
    private val kept = apiOf()?.let { store.chatPages.bot(it.baseUrl, botId) }
    private var all: List<Run> = kept?.runs.orEmpty() // newest first, quiet ones too (they anchor the pages)
    private var queued: List<Queued> = emptyList()
    private var waiting: List<InboxNote> = emptyList()
    private var watches: List<Watch> = emptyList()
    private var newFirst: String? = null
    // A run of the chat has Reconnect cards: only then is Needs you followed, as Android's cards follow it while drawn.
    private val drawsCards = MutableStateFlow(false)
    private var starting: List<Queued> = emptyList()
    private val takenBack = HashSet<String>()
    private val taking = HashSet<String>()
    private var loaded = kept != null
    // Botdot's newest page is in: what the chat holds is no longer the kept page.
    private var confirmed = false
    private var noOlder = kept?.noOlder ?: false
    private var loadingOlder = false
    private var drafts: Map<String, String> = emptyMap()
    /** The run the next message replies to (#627), and its first line. */
    private var replying: ReplyingTo? = null
    private var notice: String? = null
    private var noticeCount = 0
    // What the owner chose with the small × here, by run: it wins over a list the server has not changed yet.
    private val choicesPut = HashMap<String, Boolean>()
    private val _notices = MutableSharedFlow<String>(extraBufferCapacity = 8)
    /** Every [BotChatState.notice] as it is said, none missed when two come at once. */
    val notices: SharedFlow<String> = _notices
    private val _drafted = MutableSharedFlow<VoiceDraft>(extraBufferCapacity = 64)
    /** Every draft of a run's reply as its stream sends it, none missed or merged (a voice conversation speaks them, ADR 328). */
    val drafted: SharedFlow<VoiceDraft> = _drafted
    private val _lined = MutableSharedFlow<VoiceLine>(extraBufferCapacity = 64)
    /** Every working line of a run as its stream sends it, with its spoken form (a voice conversation says what the bot is doing, ADR 328). */
    val lined: SharedFlow<VoiceLine> = _lined
    /** What its message box is told about a send: under way, failed and why, the message to take back. */
    val outbox = Outbox.of("bot:$botId")
    private var files: List<Attachment>
        get() = outbox.picked.files
        set(v) { outbox.picked.files = v }
    private val kicks = MutableSharedFlow<Unit>(extraBufferCapacity = 1)
    private val jobs = mutableListOf<Job>()
    private var stopped = false

    // The runs the chat shows and their blocks, kept while [all] is the same list: a draft that grows orders nothing again.
    private class Drawn(val of: List<Run>, val shown: List<Run>, val blocks: List<List<Run>>)
    private var ordered: Drawn? = null
    private fun drawn(): Drawn = ordered?.takeIf { it.of === all }
        ?: all.filterNot { it.quiet || it.isQueued }.let { Drawn(all, it, ChatOrder.rounds(it)) }.also { ordered = it }

    // The views as last made, and what from: a draft that grows makes its own run's again and no other's.
    private class Made(val of: Drawn, val inputs: ViewInputs, val views: Map<String, Lazy<RunView>>)
    private var made: Made? = null

    // After every field it reads: Kotlin sets a class's properties in order.
    private val _state = MutableStateFlow(snapshot())
    val state: StateFlow<BotChatState> = _state

    /** Calls [onChange] with the chat now and after every change, on the scope's thread. */
    fun watch(onChange: (BotChatState) -> Unit): Job = scope.launch { state.collect { onChange(it) } }

    /** The chat came on screen: its newest page, what waits for it, and the feed's events for it. */
    fun start() {
        if (jobs.isNotEmpty()) return
        stopped = false
        jobs += scope.launch { load() }
        // A missing app's card in Needs you connects an app a run found signed out: its Reconnect card goes, and comes
        // back after. Followed only while there is such a card: following Needs you makes the Store read it.
        jobs += scope.launch { drawsCards.flatMapLatest { if (it) store.needs.value else emptyFlow() }.collect { publish() } }
        jobs += scope.launch {
            store.bots.value.collect { bots ->
                bots?.firstOrNull { it.id == botId }?.let { b ->
                    // New replies while it is on screen: read too, said again (Android's NewReplies).
                    if (reported && b.unread > 0 && b.unread != reportedUnread) reading?.again(planChat)
                    reportedUnread = b.unread
                    val left = leftQueue(starting, queued, b.queued, taking + takenBack)
                    queued = b.queued
                    if (left.size > starting.size) { starting = left; scope.launch { findStarted() } }
                    publish()
                }
            }
        }
        jobs += scope.launch {
            events.collect { ev ->
                when {
                    ev.type == "reset" -> load()
                    // Its plan as it changes (#629): from the feed too, which reconnects, so a run's stream that
                    // dropped leaves no plan behind. On the running run as this chat holds it; nothing is read again.
                    ev.type == "run_plan" && ev.data.str("botId") == botId -> ev.data.str("runId").let { id ->
                        val plan = ev.data["plan"]?.takeIf { it !is JsonNull }
                        all = all.map { if (it.id == id && it.isRunning) it.copy(planValue = plan) else it }
                        publish()
                    }
                    // Its steps so far, rows and all (#633), each time it takes one: an open step line grows as it goes.
                    ev.type == "run_steps" && ev.data.str("botId") == botId -> ev.data.str("runId").let { id ->
                        val steps = (ev.data["steps"] as? JsonObject) ?: return@let
                        if (all.any { it.id == id && it.isRunning && it.stepsValue != steps }) { all = all.map { if (it.id == id && it.isRunning) it.copy(stepsValue = steps) else it }; publish() }
                    }
                    ev.type.startsWith("run_") && ev.data.str("botId") == botId -> kicks.tryEmit(Unit)
                    ev.type == "bot_message" && (ev.data["to"] as? JsonObject)?.str("id") == botId -> kicks.tryEmit(Unit)
                    ev.type == "notes_held" && ev.data.str("botId") == botId -> kicks.tryEmit(Unit) // the wake gate held a note (ADR 083)
                    ev.type == "watches" && ev.data.str("botId") == botId -> scope.launch { readWatches() } // set, read, ended or stopped (ADR 248)
                    // While it works, a card came, went or changed: an action in a connected app may have begun or
                    // ended its wait for the owner's OK, which the run says in this list (`waitingFor`).
                    ev.type == "asks" && all.any { it.isRunning } -> kicks.tryEmit(Unit)
                }
            }
        }
        jobs += scope.launch { kicks.debounce(250).collect { refresh() } }
        jobs += scope.launch { outbox.picked.changes.collect { publish() } } // a file picked before the chat was left is up
        // What each run draws depends on what botdot can do, what the Chief is called and the app's language: each may come after the chat.
        jobs += scope.launch { kotlinx.coroutines.flow.combine(store.version.value, store.chiefName, I18n.changes) { _, _, _ -> }.collect { publish() } }
        // A run's step line follows its line, its count of steps and whether it waits for an OK.
        jobs += scope.launch {
            kotlinx.coroutines.flow.combine(store.lines.runLines, store.lines.runSteps, store.lines.heldRuns) { _, _, _ -> }.collect { if (all.any { it.isRunning }) publish() }
        }
    }

    /** The chat was left: what it follows stops (a send under way goes on). */
    fun stop() {
        stopped = true
        jobs.forEach { it.cancel() }
        jobs.clear()
        streams.values.forEach { it.cancel() }
        streams.clear()
        unreport()
        keep()
    }

    private fun unreport() {
        if (reported) reading?.hide(planChat)
        reported = false
    }

    /** What the chat holds of its newest runs, for the next time it opens (#2067): only what botdot has said. */
    private fun keep() {
        if (confirmed) apiOf()?.let { store.chatPages.keepBot(it.baseUrl, botId, all, pagesGeneration) }
    }

    /** The runs it holds as it asks botdot for the newest: one that comes before the answer does stays ([arrivedSince]). */
    private fun heldIds(): Set<String> = all.mapTo(HashSet()) { it.id }

    /** The newest page, from scratch, and the notes and watches beside it. */
    @Throws(Exception::class)
    suspend fun load() {
        val a = apiOf() ?: return
        val before = heldIds()
        val (r, w) = coroutineScope { async { runCatching { a.runs(botId, PAGE) } } to async { runCatching { a.inbox(botId) } } }
        val runs = r.await()
        runs.exceptionOrNull()?.let { if (it is CancellationException) throw it }
        runs.onSuccess { all = arrivedSince(before, all, it, PAGE) + it; noOlder = it.size < PAGE; loaded = true; confirmed = true; keep(); follow() }.onFailure { say(it.message ?: tr("Couldn't load")) }
        w.await().onSuccess { waiting = it } // an older botdot has no inbox to show
        readWatches()
        publish()
    }

    /** What it watches (ADR 248); an older botdot has none to show. */
    private suspend fun readWatches() {
        val a = apiOf() ?: return
        if ("watches" !in store.version.value.value?.features.orEmpty()) return
        runCatching { a.watches(botId) }.onSuccess { watches = it; publish() }
    }

    /** Stop on a watch: gone at once here, and on the server. */
    fun stopWatch(id: String) {
        watches = watches.filterNot { it.id == id }
        publish()
        scope.launch {
            try { api.stopWatch(botId, id) } catch (e: CancellationException) { throw e } catch (e: Exception) { say(e.message ?: tr("Couldn't stop it")); readWatches() } // as the server has them
        }
    }

    /** Only its newest runs, put in place of what the chat had (pull to refresh, the feed). */
    @Throws(Exception::class)
    suspend fun refresh() {
        val a = apiOf() ?: return
        if (!confirmed) return load()
        val before = heldIds()
        val (r, w) = coroutineScope { async { runCatching { a.runs(botId, NEWEST) } } to async { runCatching { a.inbox(botId) } } }
        w.await().onSuccess { waiting = it }
        readWatches()
        val fresh = r.await().getOrNull() ?: return publish()
        val since = arrivedSince(before, all, fresh, NEWEST)
        val merged = mergeNewest(all - since.toSet(), fresh, NEWEST) ?: return load() // more new runs than one look brings: start over
        all = since + merged
        follow()
        publish()
    }

    /** The next page of older runs: the chat was scrolled to its top. */
    fun loadOlder() {
        if (noOlder || loadingOlder || !loaded) return
        val oldest = all.lastOrNull()?.id ?: return
        loadingOlder = true
        scope.launch {
            runCatching { apiOf()?.runs(botId, PAGE, before = oldest) }.onSuccess { page ->
                val known = all.mapTo(HashSet()) { it.id }
                // An older botdot sends the newest again: nothing older to show then.
                if (page == null || page.isEmpty() || page.first().id in known) noOlder = true
                else { all = all + page.filter { it.id !in known }; noOlder = page.size < PAGE }
            } // a page that failed says nothing: scrolling back up asks again
            loadingOlder = false
            publish()
        }
    }

    /** Older pages until this run is in the chat (a search match), a few at most. True when it is. */
    @Throws(Exception::class)
    suspend fun reach(runId: String): Boolean {
        repeat(10) {
            if (all.any { it.id == runId }) return true
            if (noOlder) return false
            val oldest = all.lastOrNull()?.id ?: return false
            val page = runCatching { apiOf()?.runs(botId, PAGE, before = oldest) }.getOrNull().orEmpty()
            val known = all.mapTo(HashSet()) { it.id }
            if (page.isEmpty() || page.first().id in known) { noOlder = true; return false }
            all = all + page.filter { it.id !in known }
            publish()
        }
        return all.any { it.id == runId }
    }

    /**
     * The chat came on screen, with the app in front: the "New" line goes where the server says the new replies begin
     * now, asked before the app reports the chat as read ([reading], when it has one). True when the line was
     * placed or moved.
     */
    @Throws(Exception::class)
    suspend fun arrive(): Boolean {
        // Not answered in a moment (a poor connection): what the app knows, so the report isn't kept waiting.
        val asked = runCatching { withTimeoutOrNull(ASK_MS) { apiOf()?.bot(botId) } }.getOrNull()
        currentCoroutineContext().ensureActive() // the chat was left meanwhile: nothing is placed, nothing reported
        val now = asked ?: store.bots.value.value?.firstOrNull { it.id == botId }
        val first = now?.let { Unread.line(newFirst, it.unread, it.firstUnread) } ?: newFirst
        val moved = first != newFirst
        newFirst = first
        if (moved) publish()
        reading?.show(planChat)
        reported = true
        reportedUnread = now?.unread ?: 0
        return moved
    }

    /** The chat was left: its "New" line goes, and it is no longer reported as on screen. */
    fun clearNew() { newFirst = null; unreport(); publish() }

    /** Waits for the chat, and brings in the run the "New" line is at: a reply from while the app was away, or an older page. */
    @Throws(Exception::class)
    suspend fun reachNew(): Boolean = goTo(newFirst ?: return false)

    /**
     * Waits for the chat, and brings in the run [runId] (a search match, a question the owner was taken to): what came
     * while the app was away, then older pages until it is there. True when it is in the chat.
     */
    @Throws(Exception::class)
    suspend fun goTo(runId: String): Boolean {
        state.first { it.loaded }
        refresh() // what came while the app was away, all of it, before the chat is scrolled
        return reach(runId)
    }

    /**
     * Sends [text] with the picked files; true once it went. When it failed the message waits in [BotChatState.back]
     * for the box, and the line says why. The request outlives the chat's screen.
     */
    @Throws(Exception::class)
    suspend fun send(text: String, card: CardEdit.Target? = null): Boolean {
        // Out of the box with the message, as Android's box takes them: a failed send gives them back (takeFailed),
        // and a file picked meanwhile stays for the next message.
        val attachments = files
        files = emptyList()
        return submit(text, attachments, replyTo = replying?.runId, card = card)
    }

    /**
     * Sends [text] with [attachments] that are the caller's own (Android's message box keeps its files itself); true
     * once it went. [box]: it came from the message box, and goes back there when it failed ([Outbox.send]); [key]
     * is the one it is taken once by, [replyTo] the run it replies to (#627) and [answers] the reply whose question it
     * answers, so that with two questions open it ends that one alone (#1380).
     */
    @Throws(Exception::class)
    suspend fun submit(text: String, attachments: List<Attachment>, box: Boolean = true, key: String? = null, replyTo: String? = null, answers: String? = null, card: CardEdit.Target? = null, voice: Boolean = false, unsaid: String = ""): Boolean {
        var waits = false // the answer was a message that waits its turn: it is in the bot's list, not among its runs
        val known = ownWords(all, queued).mapTo(HashSet()) { it.id }
        val went = outbox.send(text, attachments, box, key, once = takesOnce(store.version.value.value?.features), known = known, context = card, replyTo = replyTo) { k ->
            publish() // the message on its way is drawn at once
            val run = api.runBot(botId, text, attachments, k, replyTo, answers, card, voice, unsaid)
            if (replyTo != null && replying?.runId == replyTo) replying = null
            waits = run.isQueued
            took(run, text, attachments)
        }
        publish()
        refresh()
        if (waits) store.bots.refresh()
        return went
    }

    /**
     * What the owner said in a voice conversation (ADR 328), sent as their message and marked as spoken (`voice: true`):
     * null once it went, else the line that says why it did not. It has no message box to go back to. [unsaid]: what the voice
     * had not said when the owner's words cut it off, which botdot tells the bot (docs/api.md, `unsaid`).
     */
    suspend fun sendSpoken(text: String, unsaid: String = ""): String? {
        outbox.untilFree() // a message still on its way (typed or spoken) is not refused for this one
        return if (submit(text, emptyList(), box = false, key = messageKey(), voice = true, unsaid = unsaid)) null else outbox.note ?: tr("Not sent.")
    }

    /**
     * The small × under [runId]'s quick answers ([dismissed] true), or Undo (false): the row goes or comes back at once,
     * then it is kept on the server with the reply; when that fails it goes back and the error is thrown. The bot is told nothing.
     */
    @Throws(Exception::class)
    suspend fun dismissChoices(runId: String, dismissed: Boolean) {
        val before = choicesPut[runId]
        choicesPut[runId] = dismissed
        publish()
        try { api.dismissChoices(runId, dismissed) } catch (e: Exception) {
            if (before == null) choicesPut.remove(runId) else choicesPut[runId] = before
            publish()
            throw e
        }
    }

    /**
     * What an answer view's Send or button posts (ADR 265): [text] as the owner's own message, not the box's, taken once by
     * [key] (ViewDrafts.keyFor), so a busy bot shows it as waiting. Whether it went.
     */
    @Throws(Exception::class)
    suspend fun sendView(text: String, key: String): Boolean = submit(text, emptyList(), box = false, key = key)

    /** A quick answer tapped under [runId]: its words go to the bot as the answer to that run. Whether it went. */
    @Throws(Exception::class)
    suspend fun answer(runId: String, choice: String): Boolean = sendFrom(runId, choice)

    /**
     * Several questions under [runId] answered at once, in one message ([questionsAnswer]): nothing with every box
     * empty. Whether it went.
     */
    @Throws(Exception::class)
    suspend fun answerQuestions(runId: String, answers: List<String>): Boolean {
        val r = all.firstOrNull { it.id == runId } ?: return false
        val questions = r.questions.orEmpty()
        if (questions.isEmpty() || answers.none { it.isNotBlank() }) return false
        return sendFrom(runId, questionsAnswer(questions, answers))
    }

    // One key per card while its words stay the same: a second tap is taken once.
    private val cardKeys = HashMap<String, Pair<String, String>>()

    /** A card's words sent as their own message (not the box's), answering [runId], with the card's key. */
    private suspend fun sendFrom(runId: String, text: String): Boolean {
        val key = (cardKeys[runId]?.takeIf { it.first == text } ?: (text to newMessageKey()).also { cardKeys[runId] = it }).second
        return submit(text, emptyList(), box = false, key = key, answers = runId)
    }

    /**
     * Whether [runId] takes a reply (#627, `reply-to`): a run of the bot's own work, not a script's, a side question or
     * one still waiting.
     */
    fun replies(runId: String): Boolean = replyTarget(runId) != null

    /**
     * "Reply to this task" on [runId] or any round of its block (ChatOrder.rounds, #627): the next message replies to
     * the block's newest round, and above the box until it is sent stands the first line of the block's first request,
     * as on Android.
     */
    fun replyTo(runId: String) {
        replying = replyTarget(runId) ?: return
        publish()
    }

    /** The newest round of [runId]'s block and the first request's line, when it takes a reply; else null. */
    private fun replyTarget(runId: String): ReplyingTo? {
        if ("reply-to" !in store.version.value.value?.features.orEmpty()) return null
        val rounds = drawn().blocks.firstOrNull { b -> b.any { it.id == runId } } ?: return null
        val last = rounds.last()
        if (last.kind == "script" || last.btw || last.isQueued) return null
        return ReplyingTo(last.id, RunSteps.firstLine(rounds.first().prompt).ifEmpty { tr("this task") }, last.result.orEmpty())
    }

    /** ✕ on the reply above the box: the next message is a new one. */
    fun clearReply() { replying = null; publish() }

    /** The box took the failed message back: its text is returned, its files are picked again. */
    fun takeFailed(): String? {
        val back = outbox.take() ?: return null
        files = back.attachments + files.filterNot { it in back.attachments }
        publish()
        return back.text
    }

    /** The chat was left with [typed] in the box, not sent (#1068): it is kept for when the chat opens again. */
    fun leave(typed: String) = outbox.leave(typed)

    /** What was typed and not sent when the chat was last left, once; "" for none. */
    fun takeUnsent(): String = outbox.takeUnsent()

    /** The owner edited the message: the line goes. */
    fun edited() { outbox.edited(); publish() }

    /** A file picked in Photos or Files, from now on: for the next message of this chat ([FilePick]). */
    fun picking(): FilePick = FilePick(scope, outbox.picked, ::say, ::publish) { api.upload(it, "bot:$botId") }

    /** As [ChiefDesk.waitsForFiles]. */
    fun waitsForFiles(): Boolean = outbox.picked.uploading.also { if (it) say(STILL_UPLOADING) }

    /** A file uploaded for the next message. */
    internal fun pick(file: Attachment) { files = files + file; publish() }

    /** A picked file the owner took off the message before sending. */
    fun drop(file: Attachment) { files = files - file; publish() }

    /** "Take back" on a message that waits: it leaves the server and its words come back in the box. */
    fun takeBack(q: Queued) {
        if (!taking.add(q.id)) return
        scope.launch {
            if (outbox.takeBack { api.takeBack(botId, q.id) }) {
                takenBack.add(q.id)
                store.bots.update { bots -> bots.map { if (it.id == botId) it.copy(queuedValue = without(it.queuedValue, q.id)) else it } }
            }
            taking.remove(q.id)
            publish()
            refresh(); store.bots.refresh()
        }
    }

    /**
     * "Steer" on a message that waits (ADR 040): the run that is going reads it at its next tool call, and until then
     * it shows "Steering…". When botdot refused (the run can't take it, or it has started), the box's line says why.
     */
    fun steer(q: Queued) {
        if (!taking.add(q.id)) return
        scope.launch {
            try {
                api.steer(botId, q.id)
                store.bots.update { bots -> bots.map { if (it.id == botId) it.copy(queuedValue = steered(it.queuedValue, q.id)) else it } }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                outbox.steerFailed(e)
                publish()
                refresh()
            } finally {
                taking.remove(q.id)
            }
            store.bots.refresh()
        }
    }

    /** "Run now" under the notes that wait (#225): the bot starts with them, or once it is free; the chat says which. */
    fun runNotes() {
        scope.launch {
            try {
                val r = api.runNotes(botId)
                if (r.status == "queued") say(tr("It's busy: it reads them once it's free."))
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                say(e.message ?: tr("Couldn't start it"))
            }
            refresh(); store.bots.refresh()
        }
    }

    /** A job's chip in an empty chat: it runs now, and the chat says what botdot did (the jobs screen's Run now). */
    fun runJob(jobId: String) {
        scope.launch {
            try {
                say(Jobs.runNowSays(api.runJob(botId, jobId)))
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                say(e.message ?: tr("Couldn't start it"))
            }
        }
    }

    /** Stop the run [runId] (its working line's Stop), or the one that is going (the message box's). */
    fun stopRun(runId: String? = null) {
        val id = runId ?: all.firstOrNull { it.isRunning }?.id ?: return
        scope.launch {
            say(stopNote(runCatching { api.stopRun(id) }))
            refresh()
        }
    }

    /** Try again on the run [runId] that did not finish: its bot starts the same request again, and the chat reads what came. */
    fun retryRun(runId: String) {
        scope.launch {
            try {
                api.retryRun(runId)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                say(e.message ?: tr("Couldn't start it"))
            }
            refresh()
        }
    }

    private suspend fun findStarted() {
        refresh()
        val a = apiOf()
        for (q in stillStarting(starting, all)) {
            val run = runCatching { a?.run(q.id) }.getOrNull()
            if (run != null && run.id == q.id && !run.isQueued) all = withAnswer(all, run)
            else starting = starting.filterNot { it.id == q.id }
        }
        starting = stillStarting(starting, all)
        publish()
    }

    private fun took(run: Run, text: String, attachments: List<Attachment>) {
        if (!run.isQueued) { all = withAnswer(all, run); follow(); publish(); return }
        val q = Queued(run.id, text, attachments, card = run.card, replyTo = run.replyTo)
        queued = withWaiting(queued, q)
        store.bots.update { bots -> bots.map { if (it.id == botId) it.copy(queuedValue = withWaiting(it.queuedValue, q)) else it } }
        publish()
    }

    // A voice conversation hears only the owner's runs (as [voiceChat] shows them, and as the web's eligible()): a job's or a
    // watch's report that starts meanwhile is not said, and is not taken for the turn's reply.
    private fun isManual(id: String): Boolean = all.firstOrNull { it.id == id }?.let { it.jobName == null && (it.trigger ?: "manual") == "manual" } == true

    // Each run that goes on now is followed: its line, its draft, its end.
    private val streams = mutableMapOf<String, Job>()
    private fun follow() {
        // Left: a send, a take back or a turn that ends after it follows no run, so no stream outlives the screen.
        if (stopped) return
        store.lines.sync(OpeningLine.live(all, store.lines.features)) { it == "bot:$botId" }
        val ids = all.filter { it.isRunning }.map { it.id }.toSet()
        streams.keys.filter { it !in ids }.forEach { streams.remove(it)?.cancel() }
        if (drafts.keys.any { it !in ids }) drafts = drafts.filterKeys { it in ids }
        for (id in ids) {
            if (streams[id]?.isActive == true) continue
            streams[id] = scope.launch {
                runCatching {
                    apiOf()?.runStream(id)?.collect { ev ->
                        when (ev) {
                            is RunEvent.Draft -> if (ReplyDraft.shows(store.version.value.value?.features)) { drafts = if (ev.text.isEmpty()) drafts - id else drafts + (id to ev.text); if (isManual(id)) _drafted.tryEmit(VoiceDraft(id, ev.text)); publish() }
                            is RunEvent.End, is RunEvent.File -> kicks.tryEmit(Unit)
                            is RunEvent.Line -> { store.lines.streamed("bot:$botId", ev, id); if (ev.working == OpeningLine.follows(store.version.value.value?.features) && isManual(id)) _lined.tryEmit(VoiceLine(id, ev.text, ev.spoken)); publish() }
                            // Its plan as it changes: on the run as this chat holds it, until the run is read again.
                            is RunEvent.Planned -> { all = all.map { if (it.id == id) it.copy(planValue = ev.value?.takeIf { v -> v !is JsonNull }) else it }; publish() }
                            else -> Unit
                        }
                    }
                }
            }
        }
    }

    private fun say(words: String) { notice = words; noticeCount++; _notices.tryEmit(words); publish() }

    private fun publish() {
        val features = store.version.value.value?.features
        drawsCards.value = all.any { !it.quiet && !it.isQueued && it.reconnect.isNotEmpty() && drawsReconnect(it, features) }
        _state.value = snapshot()
    }

    private fun snapshot(): BotChatState {
        val order = drawn()
        val runs = order.shown
        val blocks = order.blocks
        // What asks can be answered where it stands: the bot's open questions, and the reply that is last in the
        // chat, as it is drawn (a run that ended after a newer one stands under it, #460), when it asks none (ADR 211).
        val askedIn = store.bots.value.value?.firstOrNull { it.id == botId }?.asks?.runs.orEmpty()
        val last = blocks.lastOrNull()?.lastOrNull()?.id
        val features = store.version.value.value?.features
        val bots = store.bots.value.value.orEmpty()
        val bot = bots.firstOrNull { it.id == botId }
        // What a run is drawn from, as it stands now: the views are made when read, and read what was true here.
        val dock = PlanView.ofBot(runs, plans::dismissed)
        val inputs = ViewInputs(features, store.lines.lines.value["bot:$botId"], store.lines.runSteps.value, store.lines.runLines.value, store.lines.heldRuns.value, drafts, HashMap(choicesPut), bots, store.chiefName.value, dock?.id, store.needs.value.value?.asks.orEmpty())
        val sent = outbox.sent?.unlessIn(ownWords(all, queued))
        val started = stillStarting(starting, all)
        val had = made?.takeIf { it.of === order && it.inputs.copy(drafts = drafts) == inputs }
        val views = buildMap {
            // The question an answer quotes is its reply's (AnswerQuote), unless that reply is drawn right above it:
            // in the block above, or an earlier round of its own.
            val held by lazy { runs.associateBy { it.id } }
            blocks.forEachIndexed { b, rounds ->
                rounds.forEachIndexed { n, r ->
                    put(r.id, had?.takeIf { it.inputs.drafts[r.id] == drafts[r.id] }?.views?.get(r.id) ?: lazy {
                        view(r, inputs, answerable = (r.id in askedIn || (r.id == last && !r.asks)) && r.status == "success", further = n > 0,
                            fail = if (r.id == last) ChatParts.failOffer(r, bot?.name.orEmpty(), features) else null,
                            quote = AnswerQuote.of(r, held, (blocks.getOrNull(b - 1).orEmpty() + rounds.take(n)).map { it.id }.toSet()))
                    })
                }
            }
        }
        made = Made(order, inputs, views)
        return BotChatState(
            bot = bot,
            opensFiles = DocumentView.opensChatFiles(features),
            shown = runs,
            blocks = blocks,
            views = views,
            queued = queued,
            started = started,
            loaded = loaded,
            running = runs.any { it.isRunning },
            boxStops = boxStops(runs.any { it.isRunning }, features),
            sent = sent,
            sending = outbox.sending,
            note = outbox.note,
            back = outbox.back,
            files = files,
            uploading = outbox.picked.uploading,
            notice = notice,
            noticeCount = noticeCount,
            replying = replying?.let { tr("Reply to: {text}", "text" to it.text) },
            plan = dock?.let { DockPlan(it, plans.folded(planChat)) },
            reply = replying,
            waiting = waiting,
            watches = watches,
            newFirst = newFirst,
            empty = loaded && runs.isEmpty() && waiting.isEmpty() && sent == null && queued.isEmpty() && started.isEmpty(),
            jobs = EmptyChatJobs.botJobs(bot?.jobs.orEmpty()).map { (id, name) -> JobChip(id, name) },
            notes = waiting.takeIf { it.isNotEmpty() }?.let { ChatParts.notes(it, tr("Notes waiting:"), bots) },
            notesFoot = NotesWake.line(waiting),
            runsNotes = waiting.isNotEmpty() && announces(features, NotesWake.FEATURE),
            steers = canSteer(features),
            showsFiles = bot != null && FilesExplorer.shows(features),
            showsScreen = ComputerScreen.offers(bot, features),
            hasJobs = !bot?.jobs.isNullOrEmpty(),
            jobsWait = bot?.jobs.orEmpty().any { it.waits },
        )
    }

    /** The dock folded to its one line, or open: kept for this chat. */
    fun foldPlan(folded: Boolean) { plans.setFolded(planChat, folded); publish() }

    /** A stopped plan's Dismiss: it shows no more. */
    fun dismissPlan() { state.value.plan?.let { plans.dismiss(it.view.id) }; publish() }

    private data class ViewInputs(
        val features: Collection<String>?,
        val line: String?,
        val runSteps: Map<String, Int>,
        val runLines: Map<String, String>,
        val heldRuns: Set<String>,
        val drafts: Map<String, String>,
        val choicesPut: Map<String, Boolean>,
        val bots: List<Bot>,
        val chiefName: String,
        /** The run whose plan the dock above the box shows: not folded under its reply as well. */
        val docked: String?,
        /** What waits in Needs you as last read: a missing app's card there connects the app, and its Reconnect card goes. */
        val asks: List<Ask>,
        /** The words as [I18n] has them: another language, or a newer dictionary. */
        val words: Int = I18n.changes.value,
        /** The zone and day the times are written for: a time of today has no date ([chatClock]). */
        val zone: TimeZone = TimeZone.currentSystemDefault(),
        val today: LocalDate = kotlin.time.Clock.System.now().toLocalDateTime(zone).date,
    )

    private fun view(r: Run, x: ViewInputs, answerable: Boolean, further: Boolean, fail: FailOffer?, quote: AnswerQuote.Quote?): RunView {
        val features = x.features
        val asked = Unread.asked(r)
        val chip = ChatParts.chip(r)
        val ended = if (r.status == "running" || r.status == "success" || r.isRunning) null else endedWords(r, features, plain = fail != null)
        val nothingElse = r.files.isNullOrEmpty() && r.pages.isEmpty() && r.reconnect.isEmpty()
        // Answers put away end the reply's question (the server's `asks`), yet the row stays drawn so that "Answers
        // hidden · Undo" has something to stand in for: [QuickAnswers.away] hides it once that line is over.
        val away = QuickAnswers.away(x.choicesPut, r.id, r.choicesDismissed)
        return RunView(
            run = r,
            asked = if (asked == Unread.Asked.MINE) r.prompt else null,
            askedFiles = if (asked == Unread.Asked.MINE) r.attachments.orEmpty() else emptyList(),
            chip = chip,
            working = r.isRunning,
            line = if (r.isRunning) OpeningLine.status(x.line, working = true) else "",
            draft = x.drafts[r.id]?.let { markdownDraft(it) },
            reply = if (r.status == "success") replyText(r, answerable).ifBlank { if (nothingElse) tr("Done.") else "" } else null, // a closed card's questions at its end
            ended = ended?.text,
            problem = ended is Ended.Problem,
            files = r.files.orEmpty(),
            choices = if (answerable || away) r.choices.orEmpty() else emptyList(),
            yes = if (answerable || away) r.yes ?: -1 else -1,
            canDismiss = (answerable || away) && !r.choices.isNullOrEmpty() && hasChoicesDismiss(features),
            dismissed = away,
            questions = if (answerable) r.questions.orEmpty() else emptyList(),
            questionChoices = if (answerable) r.questions.orEmpty().indices.map { r.questionChoices?.getOrNull(it).orEmpty() } else emptyList(),
            steps = if (!RunSteps.shows(r)) null else {
                val count = maxOf(x.runSteps[r.id] ?: 0, r.steps?.count ?: 0)
                val held = r.waitsForOk || r.id in x.heldRuns
                val at = x.runLines[r.id]
                StepLine(RunSteps.label(r, at, count, held), RunSteps.now(at, held), count, held, RunSteps.timeline(r))
            },
            pages = if (r.status == "success") Pages.chips(r.botId, r.pages, features) else emptyList(),
            learned = if (r.isRunning) emptyList() else LearnedChips.of(r, features),
            about = if (asked == Unread.Asked.MINE) CardEdit.about(r.card) else null,
            from = ChatParts.from(r, x.bots, x.chiefName),
            exchange = ChatParts.exchange(r, x.bots, x.chiefName),
            notes = r.inbox?.takeIf { it.isNotEmpty() }?.let { ChatParts.notes(it, ChatParts.readHeading(it.size), x.bots) },
            steered = ChatParts.steered(r, x.bots),
            footer = ChatParts.footer(r, timed = RunSteps.shows(r)),
            folded = ChatParts.folded(r, answerable),
            reconnect = if (drawsReconnect(r, features)) Reconnects.shown(r.reconnect, x.asks, r.botId) else emptyList(),
            plan = r.plan?.takeIf { !r.isRunning && r.id != x.docked && (r.status == "success" || ended != null) },
            screenshots = r.screenshots > 0 && !r.isRunning,
            document = r.status == "success" && DocumentExport.shows(features),
            fail = fail,
            further = further,
            quote = quote.takeIf { asked == Unread.Asked.MINE },
        )
    }

    companion object {
        const val PAGE = 40
        const val NEWEST = 8
    }
}

/** Whether a run draws its Reconnect cards: under its reply, or its problem; a stopped run says only that ([RunView.reconnect]). */
private fun drawsReconnect(r: Run, features: Collection<String>?): Boolean =
    r.status == "success" || (!r.isRunning && r.status != "running" && endedWords(r, features) is Ended.Problem)

/** How long a chat that came on screen waits for botdot to say what is new in it, before it goes by what the app knows. */
internal const val ASK_MS = 3_000L

/** A draft as it can be drawn while it grows (the Markdown package's draftSource). */
private fun markdownDraft(text: String): String = dev.botdot.app.markdown.draftSource(text)

/** A message's time in a chat: "13:52" today, "5 Oct, 13:52" another day; "" for none. Android's shortTime and iOS's clock. */
fun chatClock(iso: String?): String = runCatching {
    val at = kotlin.time.Instant.parse(iso ?: return "")
    val zone = kotlinx.datetime.TimeZone.currentSystemDefault()
    val today = kotlin.time.Clock.System.now().toLocalDateTime(zone).date
    if (at.toLocalDateTime(zone).date == today) formatDate(at, "HH:mm", null, zone) else formatDate(at, "${I18n.shortDay}, HH:mm", I18n.language, zone)
}.getOrDefault("")

/** The time of day of a step in a run's details: "13:52", the day dropped from [chatClock]'s "5 Oct, 13:52". */
fun stepClock(iso: String?): String = chatClock(iso).substringAfterLast(", ")
