package dev.botdot.app.data

import dev.botdot.app.answerview.ViewChatRead
import dev.botdot.app.answerview.ViewChats
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.FlowPreview
import kotlinx.coroutines.Job
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.debounce
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import dev.botdot.app.markdown.draftSource
import kotlinx.serialization.json.JsonNull

/**
 * What a message is about, the line above it, as Android's AboutLine (ADR 223, ADR 260): [name] in [color]. With a team,
 * its name, the project's name before it ([project]), and a tap opens the team's chat ([teamId],
 * [ChiefDesk.teamChat]); with a project and no team, the project's name, and a tap opens the project ([projectId]).
 */
data class ChiefTopic(val name: String, val color: String?, val project: String?, val teamId: String?, val projectId: String?) {
    companion object {
        fun of(about: MessageAbout?): ChiefTopic? {
            val team = about?.team?.takeIf { it.name.isNotBlank() }
            val project = about?.project?.takeIf { it.name.isNotBlank() }
            return when {
                team != null -> ChiefTopic(team.name, team.color, project?.name, team.id, null)
                project != null -> ChiefTopic(project.name, project.color, null, null, project.id)
                else -> null
            }
        }
    }
}

/** One message of the Chief's chat as a phone draws it. */
data class ChiefLine(
    /** Its place in the whole chat (what a rating names). */
    val index: Int,
    /** "user", "chief", "suggestion" (a bot's for the Chief) or "report" (a bot's answer to the Chief). */
    val role: String,
    /** Its words, Markdown; for a reply being written, its draft so far (ReplyDraft); "" for none. */
    val text: String,
    /** The problem of a reply that failed or was stopped, under its text; null for none. */
    val error: String?,
    val files: List<Attachment>,
    /** Above a bot's suggestion or report: "Suggestion from Fleet Doctor". */
    val from: String?,
    /** What it is about, the line above it (ADR 223, ADR 260); null for none. */
    val topic: ChiefTopic?,
    /** 👍 and 👎 under it (Ratings): an unasked message of the Chief's, on a botdot that takes them. */
    val rates: Boolean,
    /** Ratings.UP, Ratings.DOWN or null. */
    val rating: String?,
    /** A reply still being written. */
    val pending: Boolean,
    /** "13:52", or "5 Oct, 13:52" another day; "" for the owner's own and a reply still being written. */
    val time: String,
    /** A bot's suggestion that waits: Approve and Decline under it. */
    val suggests: Boolean = false,
    /** A bot's suggestion the owner declined: it says so in place of the buttons. */
    val declined: Boolean = false,
    /** Several questions at once, a box under each ([ChiefDesk.answer]); only under the newest finished reply. */
    val questions: List<String> = emptyList(),
    /** Each question's choices, drawn under its box (empty for one without). */
    val choices: List<List<String>> = emptyList(),
    /**
     * The name of its questions' card, under which the owner's unsent answers are kept (CardDrafts): its chat and when it
     * was written, as Android's Chief chat names it; null without a card.
     */
    val questionsOf: String? = null,
    /** What it did while replying, a chip each; the bot whose run wrote a mail draft is in the draft's card instead. */
    val chips: List<ChiefChip> = emptyList(),
    /** A mail draft under the Chief's reply, its card; null for none. */
    val mail: MailView? = null,
    /**
     * The pages under a finished reply, a chip each that opens it (#384, [Pages.chips]): the Chief's own (its
     * `botId` [Pages.CHIEF]), then those its bots saved for it, each with its bot's id and name.
     */
    val pages: List<PageRef> = emptyList(),
    /** The tile of the project's board an owner's message pointed at, named small above it ([CardEdit.about], ADR 276). */
    val about: String? = null,
    /** What the owner steered into this reply while the Chief worked (ADR 040), drawn before it in the order read. */
    val steered: List<ChiefSteered> = emptyList(),
    /** A prepared action's card the server hands out as data (ADR 308), with its own buttons ([ChiefDesk.tapPrepared]); null for none. */
    val prepared: ChiefPreparedCard? = null,
    /** The "Remember these" card (ADR 290), drawn by [FactsCard] and answered with [ChiefDesk.answerFacts]; null for none. */
    val facts: Facts? = null,
    /** Quick answers to its closing question ([ChiefDesk.choose]): only under the newest finished reply, until it is answered. */
    val quickAnswers: List<String> = emptyList(),
    /** The place of the choice that says yes, filled with the Chief's colour; -1 for none. */
    val yes: Int = -1,
    /** The small × after [quickAnswers] is offered ([QuickAnswers]), and the owner put them away ([ChiefDesk.dismissChoices]). */
    val canDismiss: Boolean = false,
    val dismissed: Boolean = false,
    /**
     * The cards of Needs you it names (ADR 252, [NamedCards]), drawn right under it while they wait: a card named again
     * by a later message stands under that one alone.
     */
    val cards: List<String> = emptyList(),
    /** A project update with its data, drawn as its card (#1755) in place of its text; null for any other message, and from an older server. */
    val update: ProjectUpdateCard? = null,
    /** The update's delivery key: it keeps its card unfolded while the owner scrolls. */
    val updateKey: String = "",
    /** The note of a new version with its data, drawn as its card (#1759) in place of its text; null for any other message, and from an older server. */
    val version: VersionUpdateCard? = null,
    /** Its card waits in Needs you: the note's "Open card" is drawn, opening Needs you. */
    val versionOpens: Boolean = false,
    /** The Chief's plan folded under its finished reply: "Plan · 5 of 5 done" ([Plan]); null while the dock shows it, or for none. */
    val plan: Plan? = null,
    /** "Open as document" can stand under it (#348), from botdot that exports documents: who wrote it, for the viewer; null where it can't. Whether it is long is [DocumentExport.isDocument]'s. */
    val document: String? = null,
)

/** A message the owner steered into a Chief reply (ADR 040): their words and files, and under them [foot] ("Steered · 13:52"). */
data class ChiefSteered(val text: String, val attachments: List<Attachment>, val foot: String)

/**
 * A prepared action's card as the server hands it out (ADR 308; Android's PreparedDataCard): every word is the server's.
 * [lines] (the first is its title line; a card put away keeps only that one), its [status] line, green once [done], why an
 * answer failed ([error]), and its [buttons], each tapping the card's route with its answer.
 */
data class ChiefPreparedCard(
    val title: String,
    val lines: List<String>,
    val status: String,
    val done: Boolean,
    val error: String?,
    val buttons: List<PreparedButton>,
)

/**
 * What the Chief did while replying, as its chip draws it: [text] ("→ Started Coder"), what still waits for the owner's
 * OK in the warning colour ([waits]), then [after] (" · View live screen" for a run on a Linux computer).
 */
data class ChiefChip(val text: String, val waits: String?, val after: String, val kind: String, val botId: String?, val runId: String?) {
    /** A tap opens the Skills: a chip of a skill the Chief changed (as Android's chip, before a bot it names). */
    val opensSkills: Boolean get() = kind == "skill"
    /** A tap opens something: the Skills ([opensSkills]), else its bot ([ChiefDesk.chipBot]), a chip that names a bot or one of its runs. */
    val opens: Boolean get() = opensSkills || botId != null || runId != null
}

/**
 * A mail draft's card (docs/api.md, "A mail draft", #415; Android's MailDraftCard): To and Subject, [state] ("Sent
 * 13:52", "In Drafts · not sent"), the text, its files, its buttons ([actions], each sent as the owner's words with
 * [ChiefDesk.mail]) and in its footer the bot whose run wrote it, with its screen for one on a Linux computer. An
 * [earlier] version folds to one line; a sent mail's text, or one put away, folds under "Show the text". A card the
 * server keeps ([prepared], ADR 291) says how its send ended ([state], [error]).
 */
data class MailView(
    val to: String,
    val subject: String,
    val text: String,
    val sent: Boolean,
    val state: String,
    val earlier: Boolean,
    val actions: List<String>,
    val files: List<Attachment>,
    val bot: String?,
    /** The bot whose run wrote it, as the draft names it: [ChiefDesk.mailBot] finds it, also once it is gone. */
    val botId: String?,
    val runId: String?,
    val screen: Boolean,
    /** The Gmail account that sends it, said while the owner has two or more ([MailCard.from]); null otherwise. */
    val from: String? = null,
    /** Why the server's send failed, or that it may have gone ([MailCard.error]); null otherwise. */
    val error: String? = null,
    /** Its text folds under "Show the text": sent, or put away ([MailCard.folded]). */
    val folded: Boolean = false,
    /** The server keeps its action (ADR 291): its buttons tap the card's route, not a message to the Chief ([ChiefDesk.mail]). */
    val prepared: Boolean = false,
)

/** The Chief's chat as the phone shows it, for one draw ([ChiefDesk.state]). */
data class ChiefState(
    val chatId: String?,
    /** Oldest first. */
    val messages: List<ChiefLine>,
    val loaded: Boolean,
    /** Why the chat couldn't be read when it opened: drawn in its place, with Try again; null for none. */
    val failed: String?,
    /** The Chief replies: its working line is drawn, with Stop. */
    val busy: Boolean,
    /** What it is doing, in the server's words or its opening line ("Reading nytimes.com…"); "" when it rests. */
    val line: String,
    /** As [BotChatState.boxStops]. */
    val boxStops: Boolean,
    /** The owner's messages that wait until the Chief's reply ends, oldest first. */
    val queued: List<Queued>,
    val steers: Boolean,
    val sent: SentMessage?,
    val note: String?,
    val back: FailedSend?,
    val files: List<Attachment>,
    val uploading: Boolean,
    /**
     * Names the draft the message box shows ([ChiefPicked.key]): another when another conversation opens, the same when
     * the first message gives a new one its id. The box leaves what was typed with the draft it was typed in ([ChiefDesk.leave]).
     */
    val draftKey: String,
    val notice: String?,
    val noticeCount: Int,
    /** The Chief's name (ChiefName): the chat's title. */
    val name: String,
    /** Its conversations, newest first ([ChiefDesk.open] one; null: a new one). */
    val chats: List<ChiefChatSummary> = emptyList(),
    /** The dock above the message box: the reply being written's plan, or the last reply's that failed before its plan was done. */
    val plan: DockPlan? = null,
    /** Its replies as a voice conversation sees them (ADR 328). */
    val voice: VoiceChat = VoiceChat.EMPTY,
    /** The chat as its answer views read them (ADR 265): a reply's id is [ViewChats.chiefId] of [chatId] and its [ChiefLine.index]. */
    val viewChat: ViewChatRead = ViewChatRead(emptyList()),
    /**
     * The "New" line ([ChiefDesk.arrive]): drawn above the message at this place in the whole chat ([ChiefLine.index]),
     * the one botdot named or the next one loaded; null for none.
     */
    val newAt: Int? = null,
    /**
     * Nothing in it yet (as Android's ChiefScreen): its head and name in the middle, the message box right under them
     * and the Chief's own jobs under that ([jobs]), a tap runs one now ([ChiefDesk.runJob]).
     */
    val empty: Boolean = false,
    /** The Chief's own jobs that are on, for an empty chat (`chief-jobs`, [EmptyChatJobs.chiefJobs]); empty from an older server. */
    val jobs: List<JobChip> = emptyList(),
    /** What the Chief watches (ChiefWatches): a chip each at the end of the chat, with ✕ ([ChiefDesk.stopWatch]); none from an older botdot. */
    val watches: List<Watch> = emptyList(),
    /** The part of the chat that is loaded, as botdot has it: Android draws its messages from it. Null: none yet, or a new chat. */
    val chat: ChiefChat? = null,
    /** The place in the whole chat of the message the "New" line is at, loaded or not ([newAt] is the row it is drawn above). */
    val newFirst: Int? = null,
    /** What the Chief did so far while it replies, oldest first, and the reply as it is written; none when it rests. */
    val activity: List<String> = emptyList(),
    val draft: String = "",
)

/**
 * What the Chief's message box keeps for one conversation beside its words and its outbox ([ChiefDrafts]): the files
 * picked for its next message. [key] names it for the box ([ChiefState.draftKey]). Android's adds the cursor and the files
 * it uploads itself.
 */
open class ChiefPicked {
    val key = messageKey()
    internal var files: List<Attachment> = emptyList()
    // Files on their way up for this conversation's next message.
    internal var uploads = 0
}

/**
 * The Chief of Staff's chat, kept while it is on screen, for both phones (ADR 242): its latest conversation (or a new
 * one, made by the first message), older messages as it is scrolled up, what the Chief is doing while it replies and
 * the reply as it is written, what waits, 👍 and 👎 under its unasked messages. It follows the live feed's [events]
 * for this chat. Android's ChiefChatModel (ui/ChatModels.kt) and the iPhone's draw it (ADR 375). [apiOf] is the botdot of
 * the account that opened the chat (null once it is signed out); a [scope] that outlives the screen lets a send, a Take
 * back or a Stop go on when the chat is left.
 */
@OptIn(FlowPreview::class)
class ChiefDesk(
    private val scope: CoroutineScope,
    private val apiOf: () -> Api?,
    private val store: Store,
    private val events: Flow<FeedEvent>,
    /** The conversation to open (a notification's `"chief:<chatId>"`); null: the latest. */
    startChat: String? = null,
    /** Each chat's plan fold and the stopped plans dismissed, on this phone. */
    private val plans: PlanMemory = PlanMemory(),
    /**
     * Where the chat on screen is told to botdot, which reads it everywhere (ADR 005); null: nowhere. Only the
     * conversation picked, once its "New" line is placed ([arrive]) and its messages are drawn, while it is on screen
     * ([start] to [stop]): one that failed to load and shows Try again keeps its new replies, as on Android (#2296).
     */
    private val reading: ReadReport? = null,
    /**
     * This account's drafts, one per conversation (#2449), as Android keeps them (ChiefDrafts, its BotDotApp): the words
     * left unsent, the files picked, a failed message and its key stay with the conversation they were for.
     */
    private val drafts: ChiefDrafts<ChiefPicked>,
    /** Opens on a new conversation, made by its first message, whatever the latest is. */
    startNew: Boolean = false,
) {
    constructor(
        scope: CoroutineScope, api: Api, store: Store, events: Flow<FeedEvent>, startChat: String? = null, plans: PlanMemory = PlanMemory(),
        reading: ReadReport? = null, drafts: ChiefDrafts<ChiefPicked> = ChiefDrafts({ api }) { ChiefPicked() },
    ) : this(scope, { api }, store, events, startChat, plans, reading, drafts)

    private val api: Api get() = apiOf() ?: throw ApiException(NOT_CONNECTED)
    // The messages it last had of this conversation, if this botdot has them (#2067): drawn at once, until botdot's own
    // page comes. For the latest conversation, the one the list of conversations names first, when that is held.
    // The generation of the pages it keeps its own with: a sign-out in between drops them (ADR 028).
    private val pagesGeneration = store.chatPages.generation
    private val kept = (startChat ?: store.chief.value.value?.chats?.firstOrNull()?.id)?.takeUnless { startNew }?.let { id -> apiOf()?.let { store.chatPages.chief(it.baseUrl, id) } }
    // The conversation's draft: its id, its outbox, its files. A new chat's has no id until its first message made it.
    private var chatDraft = drafts.forChat(kept?.id ?: startChat.takeUnless { startNew })
        set(v) { field = v; shown[v.input.key] = v }
    private val chatId: String? get() = chatDraft.chatId
    // The drafts this chat has shown, by [ChiefState.draftKey]: the box leaves its words with the one they were typed in.
    private val shown = hashMapOf(chatDraft.input.key to chatDraft)
    // Opening on the latest conversation, until one is picked or a new one asked for ([open]).
    private var pickLatest = startChat == null && kept == null && !startNew
    // The draft of the conversation this chat opened on, once it is known.
    private val opened = CompletableDeferred<ChiefDrafts<ChiefPicked>.Draft>().also { if (!pickLatest) it.complete(chatDraft) }
    /** The draft the message box shows: its words, its files and its outbox. Another once [ChiefState.draftKey] is another. */
    val box: ChiefDrafts<ChiefPicked>.Draft get() = chatDraft
    /**
     * The draft of the conversation this chat opened on, waited for while the latest is not known yet: what another app
     * shared belongs to it, also when the owner goes to another conversation meanwhile.
     */
    suspend fun openedOn(): ChiefDrafts<ChiefPicked>.Draft = opened.await()
    // One key per card while it is shown: a second tap on the same answer is taken once.
    private val cardKeys = HashMap<String, Pair<String, String>>()
    // Quick answers the owner put away or brought back here, by QuickAnswers.chiefKey: ahead of the server's list.
    private val choicesPut = HashMap<String, Boolean>()
    private var chat: ChiefChat? = kept
    private var loaded = kept != null || startNew
    // Botdot's last page of it is in: what the chat holds is no longer the kept page.
    private var confirmed = false
    private var failed: String? = null
    private var loadingOlder = false
    private var did: List<String> = emptyList() // what the Chief did so far while it replies
    private val activity: String? get() = did.lastOrNull()
    private var draft = ""
    private var files: List<Attachment>
        get() = chatDraft.input.files
        set(v) { chatDraft.input.files = v }
    private var notice: String? = null
    private var noticeCount = 0
    private val _notices = MutableSharedFlow<String>(extraBufferCapacity = 8)
    /** Every [ChiefState.notice] as it is said, none missed when two come at once. */
    val notices: SharedFlow<String> = _notices
    private val taking = HashSet<String>()
    private val outbox get() = chatDraft.outbox
    private val kicks = MutableSharedFlow<Unit>(extraBufferCapacity = 1)
    private var wholeDue = false
    private val jobs = mutableListOf<Job>()
    // The Chief's own jobs an empty chat offers, read each time the chat on screen is empty.
    private var ownJobs: List<JobChip> = emptyList()
    // What the Chief watches, read and followed while the chat is on screen.
    private val watches = ChiefWatches(scope, apiOf, store) { say(it) }
    private var jobsRead = false
    private var stopped = false
    private var following: String? = null
    private var stream: Job? = null
    // The chat told to [reading] as on screen, and its new replies as the list last had them.
    private var reported: String? = null
    private var reportedUnread = 0
    // The conversation whose "New" line is placed ([arrive]): only then is it reported. And the place the line is at.
    private var arrived: String? = null
    private var newFirst: Int? = null
    private val _drafted = MutableSharedFlow<VoiceDraft>(extraBufferCapacity = 64)
    /** Every draft of the reply being written as its stream sends it, none missed or merged (a voice conversation speaks them, ADR 328). */
    val drafted: SharedFlow<VoiceDraft> = _drafted
    private val _lined = MutableSharedFlow<VoiceLine>(extraBufferCapacity = 64)
    /** Every step the Chief says it is at, with its spoken form (a voice conversation says what it is doing, ADR 328). */
    val lined: SharedFlow<VoiceLine> = _lined

    // After every field it reads: Kotlin sets a class's properties in order.
    private val _state = MutableStateFlow(snapshot())
    val state: StateFlow<ChiefState> = _state

    /** Calls [onChange] with the chat now and after every change, on the scope's thread. */
    fun watch(onChange: (ChiefState) -> Unit): Job = scope.launch { state.collect { onChange(it) } }

    /** The chat came on screen: the latest conversation, and the feed's events for it. */
    fun start() {
        if (jobs.isNotEmpty()) return
        stopped = false
        jobs += scope.launch { load() }
        jobs += scope.launch {
            events.collect { ev ->
                when {
                    ev.type == "reset" -> load()
                    // A rating made here or in another app: its thumbs, if that message is loaded.
                    ev.type == "rating" -> Ratings.event(ev.data)?.let { r -> chat?.takeIf { it.id == r.chatId }?.let { chat = Ratings.set(it, r.index, r.rating); publish() } }
                    // What waits in this chat changed: the event carries the list as it stands now.
                    ev.type == "queued" -> Queued.event(ev)?.let { (c, list) -> chat?.takeIf { c == "chief:${it.id}" }?.let { chat = it.copy(queuedValue = list); publish(); kick(false) } }
                    ev.type.startsWith("chief_") || ev.type == "plan_closed" ->
                        if (chatId != null && ev.data.str("chatId") == chatId) kick(ev.type == "chief_suggestion" || ev.type == "plan_closed" || ev.type == "chief_edited")
                }
            }
        }
        jobs += scope.launch { kicks.debounce(250).collect { val whole = wholeDue; wholeDue = false; refresh(whole) } }
        jobs += watches.follow(events)
        jobs += scope.launch { watches.list.collect { publish() } }
        jobs += scope.launch { store.lines.lines.map { it["chief:${chatId.orEmpty()}"] }.distinctUntilChanged().collect { publish() } }
        jobs += scope.launch { store.chiefName.collect { publish() } }
        jobs += scope.launch { store.chief.value.collect { publish() } } // its conversations, as the list draws them
        jobs += scope.launch { store.version.value.collect { publish() } } // its features: which cards it draws, read after the chat
        // A send that outlived the chat it began in ends here too: its bubble goes, and what failed is back in the box.
        jobs += scope.launch { state.map { it.draftKey }.distinctUntilChanged().collectLatest { outbox.ended.collect { publish() } } }
        jobs += scope.launch { store.needs.value.collect { publish() } } // the cards that wait: a new version's note opens its card while it does
        // The bots, for the chips' live screen and a mail card's bot: drawn again when the list comes or changes, and
        // read once when nothing has read it yet.
        jobs += scope.launch { store.bots.value.collect { publish() } } // a StateFlow: only changes come
        if (store.bots.value.value == null) jobs += scope.launch {
            try { store.bots.refresh() } catch (e: CancellationException) { throw e } catch (_: Exception) {}
        }
    }

    /** The chat was left: what it follows stops (a send under way goes on). */
    fun stop() {
        stopped = true
        jobs.forEach { it.cancel() }
        jobs.clear()
        stream?.cancel()
        stream = null
        following = null
        arrived = null // left: no longer on screen, and its line goes (placed again when it arrives)
        jobsRead = false // its own jobs are read again when it comes back empty
        newFirst = null
        report()
        keep()
    }

    /** What the chat holds of its last messages, for the next time it opens (#2067): only what botdot has said. */
    private fun keep() {
        val a = apiOf() ?: return
        if (confirmed) chat?.let { store.chatPages.keepChief(a.baseUrl, it, pagesGeneration) }
    }

    private fun kick(whole: Boolean) { if (whole) wholeDue = true; kicks.tryEmit(Unit) }

    /** Its last page, from scratch: the latest conversation's when none is open yet. */
    @Throws(Exception::class)
    suspend fun load() {
        val a = apiOf() ?: return
        if (chatId == null && pickLatest) {
            val chats = store.chief.value.value ?: run { store.chief.refresh(); store.chief.value.value }
            // Its list unread: not a botdot without conversations. Nothing is drawn as new, so a message can't start one.
            if (chats == null) { failed = store.chief.error.value ?: tr("Couldn't load"); publish(); return }
            // A first message may have made a conversation meanwhile: that one stays.
            if (!pickLatest) return // another conversation or a new one was picked while the list was read
            if (chatId == null) chatDraft = drafts.forChat(chats.chats.firstOrNull()?.id)
            pickLatest = false
            opened.complete(chatDraft)
        }
        val id = chatId ?: run { loaded = true; failed = null; publish(); return }
        val r = runCatching { a.chiefChat(id, limit = PAGE) }
        r.exceptionOrNull()?.let { if (it is CancellationException) throw it }
        if (id != chatId) return // another conversation was opened meanwhile
        val read = r.getOrNull()?.takeIf { it.id == id }
        if (read != null) { chat = read; loaded = true; confirmed = true; failed = null; keep(); follow() }
        else (r.exceptionOrNull()?.message ?: tr("Couldn't load")).let { if (loaded) say(it) else failed = it }
        publish()
    }

    /**
     * Another of the Chief's conversations ([id]), or a new one (null), made when the first message goes, as Android's
     * list and New chat open them. What the last one followed stops; the new one is read from its end.
     */
    fun open(id: String?) {
        pickLatest = false
        if (id == chatId && chat != null) return
        chatDraft = drafts.forChat(id)
        opened.complete(chatDraft)
        chat = id?.let { apiOf()?.let { a -> store.chatPages.chief(a.baseUrl, id) } } // what it last had, until botdot's page comes (#2067)
        confirmed = false
        loaded = id == null || chat != null
        failed = null
        newFirst = null // another chat: the line was the one before's, and this one is placed when it arrives
        arrived = null
        cardKeys.clear()
        follow()
        publish()
        if (id != null) scope.launch { load() }
    }

    /**
     * A bot's suggestion approved: the Chief is told to go ahead ([PLAN_APPROVAL]), once for each tap on the same card.
     * Whether it went.
     */
    @Throws(Exception::class)
    suspend fun approve(index: Int): Boolean = sendFrom("approve:$index", PLAN_APPROVAL)

    // The chat drawn: the latest one has no id picked (chatId) until it is read, and its fold is kept under its own.
    private val planChat get() = "chief:${chat?.id ?: chatId.orEmpty()}"

    /** The dock folded to its one line, or open: kept for this chat. */
    fun foldPlan(folded: Boolean) { plans.setFolded(planChat, folded); publish() }

    /** A stopped plan's Dismiss: it shows no more. */
    fun dismissPlan() { state.value.plan?.let { plans.dismiss(it.view.id) }; publish() }

    /** A bot's suggestion declined: botdot is told, and the chat is read again with it so. */
    @Throws(Exception::class)
    suspend fun decline() {
        val id = chatId ?: return
        try { api.dismissSuggestion(id) } catch (e: CancellationException) { throw e } catch (e: Exception) { say(e.message ?: tr("That didn't work")) }
        refresh(whole = true)
    }

    /**
     * Several questions answered at once, in one message ([questionsAnswer]): each box's words, "–" for one left empty.
     * Nothing is sent with every box empty. The same answers tapped again keep their key. Whether it went.
     */
    @Throws(Exception::class)
    suspend fun answer(index: Int, answers: List<String>): Boolean {
        val line = state.value.messages.firstOrNull { it.index == index } ?: return false
        if (line.questions.isEmpty() || answers.none { it.isNotBlank() }) return false
        return sendFrom("questions:$index", questionsAnswer(line.questions, answers))
    }

    /**
     * A mail card's button ([MailView.actions]: Send now, Not now) sent as the owner's words, with the card's key while
     * it is shown: a second tap is taken once. A card the server keeps ([MailView.prepared], ADR 291) taps its own route
     * instead: Send now sends that mail and nothing else, Not now puts it away. Whether it went.
     */
    @Throws(Exception::class)
    suspend fun mail(index: Int, words: String): Boolean {
        val mail = state.value.messages.firstOrNull { it.index == index }?.mail ?: return false
        if (words !in mail.actions) return false
        if (mail.prepared) return tap(index, if (words == MailCard.SEND) "yes" else "no")
        return sendFrom("mail:$index:$words", words)
    }

    /**
     * A button of the prepared card under the message at [index] ([ChiefPreparedCard], ADR 308): its [answer] ("accept",
     * "decline", "no") taps the card's route. Whether botdot took it; the chat is read again for how it ended, also
     * when it was refused (a second tap in another app found it done), and a refusal is said.
     */
    @Throws(Exception::class)
    suspend fun tapPrepared(index: Int, answer: String): Boolean {
        val card = state.value.messages.firstOrNull { it.index == index }?.prepared ?: return false
        if (card.buttons.none { it.answer == answer }) return false
        return tap(index, answer)
    }

    private suspend fun tap(index: Int, answer: String): Boolean =
        answerCard(tr("Not sent: can't reach botdot."), whole = false) { id -> api.tapPrepared(id, index, answer) }

    /**
     * A card's answer sent to botdot with [send] (the open chat's id): whether it took it. A refusal is said ([failed]
     * when it has no words), and the chat is read again either way ([whole]: all of it) for how the card now stands.
     */
    private suspend fun answerCard(failed: String, whole: Boolean, send: suspend (String) -> Unit): Boolean {
        val id = chat?.id ?: return false
        val taken = try {
            send(id); true
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            say(e.message ?: failed); false
        }
        refresh(whole)
        return taken
    }

    /**
     * The owner's answer on the "Remember these" card of the message at [index] (ADR 290): [keep], the places of the lines
     * they kept ([FactsCard.keep]), or null for Not now. The chat is read again, whole, so that the card is as botdot has
     * it: saved, or gone. Whether botdot took it; a refusal is said.
     */
    @Throws(Exception::class)
    suspend fun answerFacts(index: Int, keep: List<Int>?): Boolean =
        answerCard(tr("Couldn't save"), whole = true) { id -> api.answerFacts(id, index, keep) }

    /**
     * A quick answer tapped under the message at [index] ([ChiefLine.quickAnswers]): its words go to the Chief, with the
     * message's own key when it has one (`answerKey`, ADR 300), the one its notification's buttons send with, so a tap
     * here and one there are sent once. Whether it went.
     */
    @Throws(Exception::class)
    suspend fun choose(index: Int, words: String): Boolean {
        val line = state.value.messages.firstOrNull { it.index == index } ?: return false
        if (words !in line.quickAnswers) return false
        val key = chat?.let { c -> c.messages.getOrNull(index - c.offset)?.answerKey }
        return sendFrom("choice:$index", words, key)
    }

    /**
     * The small × under the quick answers of the message at [index] ([dismissed] true), or Undo (false): the row goes or
     * comes back at once, then it is kept on the server with the message; when that fails it goes back and the error is thrown.
     */
    @Throws(Exception::class)
    suspend fun dismissChoices(index: Int, dismissed: Boolean) {
        val id = chat?.id ?: return // the chat drawn, whose id the answers' key has
        val key = QuickAnswers.chiefKey(id, index)
        val before = choicesPut[key]
        choicesPut[key] = dismissed
        publish()
        try { api.dismissChiefChoices(id, index, dismissed) } catch (e: Exception) {
            if (before == null) choicesPut.remove(key) else choicesPut[key] = before
            publish()
            throw e
        }
    }

    /** Where a chip's tap goes: the bot, and whether to its screen (a run on a Linux computer). */
    data class ChipBot(val id: String, val name: String, val screen: Boolean)

    /**
     * The bot a chip opens: the one it names, or the one whose run it names. Null when it is gone or couldn't be read:
     * the chat says so.
     */
    @Throws(Exception::class)
    suspend fun chipBot(chip: ChiefChip): ChipBot? = openBot(chip.botId, chip.runId) { it.computer == "linux" && chip.kind == "run" }

    /**
     * The bot a mail card's footer opens: the one whose run wrote the draft, its screen when it has a Linux computer.
     * Null when it is gone or couldn't be read: the chat says so.
     */
    @Throws(Exception::class)
    suspend fun mailBot(index: Int): ChipBot? {
        val mail = state.value.messages.firstOrNull { it.index == index }?.mail ?: return null
        return openBot(mail.botId, mail.runId) { it.computer == "linux" }
    }

    /**
     * The chat of the team [teamId] an about line opens (Android's ChiefScreen openTeam, which looks only in the groups
     * it has): here the groups are read again when it isn't among them, a team chat made since included. Null when the team has no chat: the tap does nothing, as on Android.
     */
    @Throws(Exception::class)
    suspend fun teamChat(teamId: String): Group? {
        Groups.teamChat(store.groups.value.value.orEmpty(), teamId)?.let { return it }
        store.groups.refresh()
        return Groups.teamChat(store.groups.value.value.orEmpty(), teamId)
    }

    /** The bot [botId], or the one whose run is [runId]: the list read again when it isn't in it (made just now). */
    private suspend fun openBot(botId: String?, runId: String?, screen: (Bot) -> Boolean): ChipBot? = try {
        val id = botId ?: runId?.let { api.run(it).botId }
        fun known() = store.bots.value.value?.firstOrNull { it.id == id }
        // Not in the list read so far (a bot made in this reply): read once more before it is said to be gone.
        val bot = known() ?: id?.let { store.bots.refresh(); known() }
        if (bot == null) { say(tr("This bot is no longer available")); null }
        else ChipBot(bot.id, bot.name, screen(bot))
    } catch (e: CancellationException) {
        throw e
    } catch (e: Exception) {
        say(e.message ?: tr("Couldn't open bot")); null
    }

    /**
     * Where a file the mail carries opens ([MailCard.opens]): the owner's upload in this chat, from a botdot that opens a
     * chat's files; a bot's file as under its reply. Null for a file named only.
     */
    fun mailFile(f: Attachment): DocumentView.Opening? = when (MailCard.opens(f)) {
        MailCard.Opens.OWN -> chatId?.takeIf { DocumentView.opensChatFiles(store.version.value.value?.features) }
            ?.let { DocumentView.chiefUpload(it, f.file) }?.let { DocumentView.Opening(it, f.name) }
        MailCard.Opens.RUN -> DocumentView.Opening(DocumentView.runFile(f.file), f.name)
        MailCard.Opens.NONE -> null
    }

    /**
     * A card's words sent as a message of their own (not the box's), with its card's key while the words stay the same,
     * or with [own], the message's own key, when it has one.
     */
    private suspend fun sendFrom(card: String, text: String, own: String? = null): Boolean =
        sendKeyed(
            text,
            own?.takeIf { it.isNotBlank() }
                ?: (cardKeys[card]?.takeIf { it.first == text } ?: (text to newMessageKey()).also { cardKeys[card] = it }).second,
        )

    /**
     * What an answer view's Send or button posts (ADR 265): [text] as the owner's own message, not the box's, taken once by
     * [key] (ViewDrafts.keyFor), so a busy Chief shows it as waiting. Whether it went.
     */
    @Throws(Exception::class)
    suspend fun sendView(text: String, key: String): Boolean = sendKeyed(text, key)

    private suspend fun sendKeyed(text: String, key: String): Boolean = post(chatDraft, text, emptyList(), box = false, key = key)

    /**
     * [text] and [attachments] sent from the draft [from] ([ChiefDesk.box] as the owner saw it on Send): it goes on to that
     * conversation (a new one made first) even when another opens meanwhile, and what fails comes back in that draft.
     * [box]: it came from the message box; [key] is the one it is taken once by; [card]: the tile it is about; [unsaid]:
     * it was spoken, and what the voice had not said ([sendSpoken]). Whether it went.
     */
    @Throws(Exception::class)
    suspend fun post(
        from: ChiefDrafts<ChiefPicked>.Draft, text: String, attachments: List<Attachment>, box: Boolean, key: String?,
        card: CardEdit.Target? = null, unsaid: String? = null,
    ): Boolean {
        val known = ownWords(chat?.takeIf { it.id == from.chatId }).mapTo(HashSet()) { it.id }
        val went = from.outbox.send(text, attachments, box = box, key = key, once = takesOnce(store.version.value.value?.features), chat = from.chatId, known = known, context = card) { k ->
            publish() // the message on its way is drawn at once
            // The answer is the chat: the message is in it at once, or in its list while it waits for the reply to end.
            val now = from.deliver(text, attachments, k, card, unsaid) { created -> if (chatDraft === from) chat = created; publish() }
            if (now != null && chatDraft === from) withAnswer(chat?.takeIf { it.id == now.id }, now)?.let { chat = it; follow() }
        }
        publish()
        if (chatDraft === from) { if (chat == null) load() else refresh() }
        return went
    }

    /** Its end again (or all of the loaded part: [whole]), put in place. */
    @Throws(Exception::class)
    suspend fun refresh(whole: Boolean = false) {
        val a = apiOf() ?: return
        val had = chat ?: return load()
        if (!confirmed || had.total < 0) return load() // the kept page, or an older botdot: it sends all of it anyway
        val id = had.id
        val from = if (whole) had.offset else maxOf(had.offset, had.offset + had.messages.size - TAIL)
        val r = runCatching { a.chiefChat(id, offset = from) }
        r.exceptionOrNull()?.let { if (it is CancellationException) throw it }
        r.onSuccess { part ->
            val now = chat ?: return@onSuccess
            if (id != chatId || now.id != id || part.id != id) return@onSuccess
            chat = part.copy(offset = now.offset, messages = now.messages.take(from - now.offset) + part.messages)
            follow()
        }.onFailure { say(it.message ?: tr("Couldn't load")) }
        publish()
    }

    /**
     * The conversation came on screen, with the app in front: the "New" line goes where botdot says its new replies
     * begin now, asked before the conversation is reported as read (Android's ChiefChatModel.arrive). Waits for the
     * latest conversation to be known. True when the line was placed or moved.
     */
    @Throws(Exception::class)
    suspend fun arrive(): Boolean {
        state.first { it.chatId != null || it.loaded || it.failed != null }
        val id = chatId ?: return false
        // Not answered in a moment (a poor connection): what the list knows, so the report isn't kept waiting.
        val now = runCatching { withTimeoutOrNull(ASK_MS) { api.chiefChat(id, limit = 1) } }.getOrNull()
        currentCoroutineContext().ensureActive() // the chat was left meanwhile: nothing is placed, nothing reported
        if (id != chatId) return false
        val known = store.chief.value.value?.chats?.firstOrNull { it.id == id }
        val first = if (now != null) Unread.line(newFirst, now.unread, now.firstUnread) else Unread.line(newFirst, known?.unread ?: 0, known?.firstUnread)
        val moved = first != newFirst
        newFirst = first
        arrived = id
        publish()
        return moved
    }

    /** The conversation was left: its "New" line goes, and it is no longer reported as on screen. */
    fun clearNew() {
        newFirst = null
        arrived = null
        publish()
    }

    /** Waits for the chat, and brings in the message the line is at: a reply from while the app was away, or an older part. */
    @Throws(Exception::class)
    suspend fun reachNew(): Boolean {
        val id = chatId ?: return false
        val at = newFirst ?: return false
        return reachIndex(at) && chatId == id && newFirst == at
    }

    /**
     * Waits for the conversation, and brings in its message at [index] of the whole chat (a search match, the line):
     * what came while the app was away, then the older part down to it. True when it is loaded.
     */
    @Throws(Exception::class)
    suspend fun reachIndex(index: Int): Boolean {
        val id = chatId ?: return false
        state.first { it.loaded || it.failed != null }
        refresh() // what came while the app was away, all of it, before the chat is scrolled
        val c = chat?.takeIf { it.id == id && id == chatId } ?: return false
        if (index < c.offset) {
            val r = runCatching { api.chiefChat(id, offset = index, limit = c.offset - index) }
            r.exceptionOrNull()?.let { if (it is CancellationException) throw it }
            r.getOrNull()?.let { older ->
                val now = chat
                if (now != null && now.id == c.id && now.offset == c.offset) chat = now.copy(offset = older.offset, messages = older.messages + now.messages)
            }
            publish()
        }
        val now = chat?.takeIf { it.id == id } ?: return false
        return index in now.offset until now.offset + now.messages.size
    }

    /** The page before what's loaded: the chat was scrolled to its top. */
    fun loadOlder() {
        val c = chat ?: return
        if (c.offset <= 0 || loadingOlder) return
        loadingOlder = true
        scope.launch {
            val from = maxOf(0, c.offset - PAGE)
            runCatching { api.chiefChat(c.id, offset = from, limit = c.offset - from) }.onSuccess { older ->
                val now = chat
                if (now != null && now.id == c.id && now.offset == c.offset) chat = now.copy(offset = older.offset, messages = older.messages + now.messages)
            }.onFailure { if (it !is CancellationException) say(it.message ?: tr("The connection dropped")) }
            loadingOlder = false
            publish()
        }
    }

    /**
     * Sends [text] with the picked files; true once it went. A first message makes the chat; when it then fails, the
     * chat stays for the next try, and the message waits in [ChiefState.back] for the box.
     */
    @Throws(Exception::class)
    suspend fun send(text: String, card: CardEdit.Target? = null): Boolean {
        // Out of the box with the message, as Android's box takes them (BotChat.send).
        val attachments = files
        files = emptyList()
        return post(chatDraft, text, attachments, box = true, key = null, card = card)
    }

    /**
     * What the owner said in a voice conversation (ADR 328), sent as their message and marked as spoken (`voice: true`) to
     * the chat that is open, a new one when none is: null once it went, else the line that says why it did not. [unsaid]: what the
     * voice had not said when the owner's words cut it off, which botdot tells the Chief (docs/api.md, `unsaid`).
     */
    suspend fun sendSpoken(text: String, unsaid: String = ""): String? {
        val from = chatDraft
        from.outbox.untilFree() // a message still on its way (typed or spoken) is not refused for this one
        val went = post(from, text, emptyList(), box = false, key = newMessageKey(), unsaid = unsaid)
        return if (went) null else from.outbox.note ?: tr("Not sent.")
    }

    /** The box took the failed message back: its text is returned, its files are picked again. */
    fun takeFailed(): String? {
        val back = outbox.take() ?: return null
        files = back.attachments + files.filterNot { it in back.attachments }
        publish()
        return back.text
    }

    /** The chat was left with [typed] in the box, not sent (#1068): it is kept for when the conversation opens again. */
    fun leave(typed: String) = chatDraft.outbox.leave(typed)

    /**
     * As [leave], for the draft the box showed ([ChiefState.draftKey] when it took its words): another conversation may
     * be open by the time the box is left or takes the next one's draft.
     */
    fun leave(typed: String, draftKey: String) { shown[draftKey]?.outbox?.leave(typed) }

    /** What was typed and not sent when the conversation open now was last left, once; "" for none. */
    fun takeUnsent(): String = chatDraft.outbox.takeUnsent()

    /** The owner edited the message: the line goes. */
    fun edited() { outbox.edited(); publish() }

    /** A picked file (Photos, Files): uploaded for the next message; what failed says so. */
    @Throws(Exception::class)
    suspend fun attach(file: OutgoingFile) {
        val into = chatDraft // the conversation it was picked in, also when another opens while it uploads
        into.input.uploads++
        publish()
        try {
            // To the account it was picked in: a sign-in again meanwhile never uploads it to the next one.
            into.input.files += (drafts.connected() ?: throw ApiException(NOT_CONNECTED)).upload(file, "chief")
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            say("${file.name}: ${e.message ?: tr("Couldn't upload")}")
        } finally {
            into.input.uploads--
            publish()
        }
    }

    /** A file uploaded for the next message. */
    internal fun pick(file: Attachment) { files = files + file; publish() }

    /** A picked file the phone couldn't read or copy ([name]): said as an upload that failed is ([BotChat.attachFailed]). */
    fun attachFailed(name: String) = say("$name: ${tr("Couldn't read that file.")}")

    /** A picked file the owner took off the message before sending. */
    fun drop(file: Attachment) { files = files - file; publish() }

    /** "Take back" on a message that waits: it leaves the server and its words come back in the box. */
    fun takeBack(q: Queued) {
        val id = chatId ?: return
        if (!taking.add(q.id)) return
        val outbox = outbox // its words come back in this conversation's box
        scope.launch {
            if (outbox.takeBack { api.takeBackFromChief(id, q.id) }) chat?.takeIf { it.id == id }?.let { c -> chat = c.copy(queuedValue = without(c.queuedValue, q.id)) }
            taking.remove(q.id)
            publish()
            refresh()
        }
    }

    /** "Steer" on a message that waits: the Chief's reply that is going reads it. */
    fun steer(q: Queued) {
        val id = chatId ?: return
        if (!taking.add(q.id)) return
        val outbox = outbox
        scope.launch {
            try {
                api.steerChief(id, q.id)
                chat?.takeIf { it.id == id }?.let { c -> chat = c.copy(queuedValue = steered(c.queuedValue, q.id)) }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                outbox.steerFailed(e)
            } finally {
                taking.remove(q.id)
            }
            publish()
            refresh()
        }
    }

    /**
     * A tap on 👍 or 👎 under the unasked message at [index] of the whole chat: filled at once, then sent. When botdot
     * refuses it or can't be reached, the thumbs go back to what they were (unless a later tap or the feed has changed
     * them since) and the app says so.
     */
    fun rate(index: Int, tapped: String) {
        val c = chat ?: return
        val before = Ratings.of(c, index)
        val rating = Ratings.next(before, tapped)
        chat = Ratings.set(c, index, rating)
        publish()
        scope.launch {
            runCatching { api.rate(c.id, index, rating) }.onFailure {
                if (it is CancellationException) return@onFailure
                chat?.takeIf { now -> now.id == c.id }?.let { now -> chat = Ratings.undo(now, index, rating, before) }
                say(tr("Couldn't save your rating"))
            }
        }
    }

    /** Stop the Chief's reply. */
    fun stopReply() {
        val id = chatId ?: return
        scope.launch {
            say(stopNote(runCatching { api.stopChief(id) }))
            refresh()
        }
    }

    private val busy: Boolean get() = chat?.busy == true || chat?.messages?.lastOrNull()?.pending == true

    // While the Chief replies: what it's doing, from its stream.
    private fun follow() {
        // Left: a send or a take back that ends after it follows no reply, so no stream outlives the screen (BotChat).
        if (stopped) return
        // Its opening line while the Chief replies, as the chat just read has it; none once the reply is there.
        chat?.let { c -> if (c.busy) store.lines.say("chief:${c.id}", c.openingLine) else store.lines.end("chief:${c.id}") }
        val id = chatId?.takeIf { busy }
        if (id == following) {
            if (id == null) { did = emptyList(); draft = "" }
            return
        }
        following = id
        stream?.cancel()
        did = emptyList()
        draft = ""
        if (id == null) return
        did = listOf(OpeningLine.chiefActivity(chat?.messages?.lastOrNull { it.pending }?.activity)).filter { it.isNotEmpty() }
        stream = scope.launch {
            runCatching {
                api.chiefStream(id).collect { (type, o) ->
                    when (type) {
                        "activity" -> {
                            did = did + OpeningLine.chiefActivity(o)
                            chat?.messages?.lastOrNull { it.pending && it.role == "chief" }?.at?.let { _lined.tryEmit(VoiceLine(chiefReplyId(it), o.str("text"), o.str("spoken").trim().ifEmpty { null })) }
                            publish()
                        }
                        "opening_line" -> store.lines.say("chief:$id", o.str("text"))
                        "reply_draft" -> if (ReplyDraft.shows(store.version.value.value?.features)) {
                            draft = o.str("text")
                            chat?.messages?.lastOrNull { it.pending && it.role == "chief" }?.at?.let { _drafted.tryEmit(VoiceDraft(chiefReplyId(it), draft)) }
                            publish()
                        }
                        "plan" -> { chat = chat?.let { c -> c.copy(messages = c.messages.map { m -> if (m.pending && m.role == "chief") m.copy(planValue = o["plan"]?.takeIf { it !is JsonNull }) else m }) }; publish() }
                        "done" -> { did = emptyList(); store.lines.end("chief:$id"); publish() } // its draft stands until the reply is read
                        "action", "steered", "btw" -> kick(false)
                    }
                }
            }
            // A stream replaced by another (follow() cancelled it) leaves that one be.
            if (!isActive || following != id) return@launch
            following = null
            refresh(whole = chat?.messages?.any { it.draft != null } == true)
        }
    }

    /** ✕ on one of the Chief's watches: gone at once, and stopped on botdot. */
    fun stopWatch(id: String) = watches.stop(id)

    /** A job's chip in an empty chat: the Chief's own job runs now, and the chat says it started or why not (Android's runOwnJob). */
    fun runJob(id: String) {
        scope.launch {
            val r = runCatching { api.runChiefJob(id) }
            r.exceptionOrNull()?.let { if (it is CancellationException) throw it }
            say(r.fold({ tr("Started") }, { it.message ?: tr("Couldn't start it") }))
        }
    }

    private fun say(words: String) { notice = words; noticeCount++; _notices.tryEmit(words); publish() }

    private fun publish() {
        report()
        val now = snapshot()
        _state.value = now
        readJobs(now.empty)
    }

    /** The Chief's own jobs, read once each time the chat turns empty on a botdot that has them; none when it is not empty. */
    private fun readJobs(empty: Boolean) {
        if (!empty) { jobsRead = false; return }
        // `jobs` here are the desk's own coroutines: none, it is not started.
        if (jobsRead || stopped || jobs.isEmpty() || !ChiefJobs.shows(store.version.value.value?.features)) return
        jobsRead = true
        jobs += scope.launch { // with the desk's coroutines: leaving the chat ends the read
            val read = runCatching { api.chiefJobs() }
            read.exceptionOrNull()?.let { if (it is CancellationException) throw it }
            ownJobs = read.getOrNull()?.let { EmptyChatJobs.chiefJobs(it) }?.map { (id, name) -> JobChip(id, name) } ?: emptyList()
            if (!stopped) publish()
        }
    }

    /**
     * Tells [reading] which conversation is on screen: the one picked, once what is drawn is its own (botdot's page or
     * the one kept, #2067), while the chat is started. A list that still counts new replies in it says so again.
     */
    private fun report() {
        val reading = reading ?: return
        val shown = chat?.id?.takeIf { !stopped && jobs.isNotEmpty() && it == chatId && it == arrived }
        val now = shown?.let { "chief:$it" }
        val unread = shown?.let { id -> store.chief.value.value?.chats?.firstOrNull { it.id == id }?.unread } ?: 0
        if (now != reported) {
            reported?.let { reading.hide(it) }
            reported = now
            now?.let { reading.show(it) }
        } else if (now != null && unread > 0 && unread != reportedUnread) reading.again(now)
        reportedUnread = unread
    }

    private fun snapshot(): ChiefState {
        val c = chat
        val features = store.version.value.value?.features
        val messages = c?.messages.orEmpty()
        val last = messages.lastIndex
        // While the latest conversation is not picked yet, the new chat's message on its way is not this one's (Android's `sent`).
        val sent = outbox.sent?.takeIf { !pickLatest && it.chat == chatId }?.unlessIn(ownWords(c))
        val line = OpeningLine.chiefLine(store.lines.lines.value["chief:${chatId.orEmpty()}"], activity, busy)
        // The questions' card and the quick answers: under the newest message, past the project updates after it, a
        // finished reply of the Chief's, until it is answered (ADR 300). A mail draft's card has its own buttons in their place.
        val asking = chiefCardAt(messages)?.takeIf { i -> !busy && messages[i].draft == null && messages[i].answered == null }
        val shown = withClosedCards(messages) // an older reply's card is closed: its questions are part of its text
        val bots = store.bots.value.value.orEmpty()
        // The cards each message names (ADR 252): under the newest that names a card, a finished one of the Chief or a bot's report.
        val named = NamedCards.newest(messages.mapIndexed { i, m -> "$i" to m.cards.takeIf { !m.pending && !m.failed && m.role in setOf("chief", "report") } })
        val dock = c?.let { PlanView.ofChief(it.id, messages, plans::dismissed) }
        val waitingCards = store.needs.value.value?.asks.orEmpty().mapTo(HashSet()) { it.id }
        val empty = loaded && failed == null && messages.isEmpty() && sent == null && c?.queued.isNullOrEmpty()
        return ChiefState(
            chatId = chatId,
            messages = messages.mapIndexed { i, m ->
                val index = c!!.offset + i
                val l = chiefLine(shown[i], index, if (i == last) draft else "", features, bots, waitingCards, store.chiefName.value).copy(cards = named["$i"].orEmpty(),
                    plan = m.plan?.takeIf { chiefPlanFolds(m) && PlanView.chiefId(c.id, m) != dock?.id })
                if (i != asking) l
                else {
                    val away = QuickAnswers.away(choicesPut, QuickAnswers.chiefKey(c.id, index), m.choicesDismissed)
                    l.copy(
                        questions = m.questions.orEmpty(),
                        choices = m.questions.orEmpty().indices.map { q -> m.questionChoices?.getOrNull(q).orEmpty() },
                        questionsOf = if (m.questions.isNullOrEmpty()) null else chiefQuestionsOf(c.id, m.at),
                        quickAnswers = m.choices.orEmpty(),
                        yes = m.yes ?: -1,
                        canDismiss = !m.choices.isNullOrEmpty() && hasChoicesDismiss(features),
                        dismissed = away,
                    )
                }
            },
            loaded = loaded,
            failed = failed,
            busy = busy,
            line = lineWith(line, sent.takeIf { busy }),
            boxStops = boxStops(busy, features),
            queued = c?.queued.orEmpty(),
            steers = canSteerChief(features),
            sent = sent,
            note = outbox.note,
            back = outbox.back,
            files = files,
            uploading = chatDraft.input.uploads > 0,
            draftKey = chatDraft.input.key,
            notice = notice,
            noticeCount = noticeCount,
            name = store.chiefName.value,
            chats = store.chief.value.value?.chats.orEmpty(),
            plan = dock?.let { DockPlan(it, plans.folded(planChat)) },
            voice = c.voiceChat(isNew = chatId == null && !pickLatest),
            viewChat = ViewChatRead(ViewChats.chief(chatId, c?.messages.orEmpty(), c?.offset ?: 0, c?.queued.orEmpty().map { it.text } + listOfNotNull(sent?.text))),
            newAt = c?.let { ch -> Unread.rowFrom(List(messages.size) { ch.offset + it }, newFirst).takeIf { it >= 0 }?.let { ch.offset + it } },
            empty = empty,
            jobs = if (empty) ownJobs else emptyList(),
            watches = watches.list.value,
            chat = c,
            newFirst = newFirst,
            activity = did,
            draft = draft,
        )
    }

    companion object {
        const val PAGE = 40
        const val TAIL = 6 // the last few can still change (a reply finishing, its actions)
    }
}

/**
 * The name of the questions' card under the Chief's message written [at] in chat [chatId], under which the owner's
 * unsent answers are kept (CardDrafts): one for both phones.
 */
fun chiefQuestionsOf(chatId: String, at: String?): String = "chief:$chatId:${at.orEmpty()}"

/** How the Chief's chat draws [m], the message at [index] of the whole chat ([draft]: a pending reply's so far). */
internal fun chiefLine(
    m: ChiefMessage, index: Int, draft: String, features: Collection<String>?, bots: List<Bot> = emptyList(),
    waitingCards: Set<String> = emptySet(), chiefName: String = "",
): ChiefLine {
    fun bot(id: String?) = id?.let { bots.firstOrNull { b -> b.id == it } }
    // The mail draft's card: under the Chief's finished reply; its action kept by the server on a botdot that keeps them (ADR 291).
    val card = MailCard.card(m)
    val kept = MailCard.prepared(m, features)
    val version = if (m.pending || m.update != null) null else m.versionUpdate
    return ChiefLine(
        index = index,
        role = m.role,
        text = if (m.pending) draftSource(draft) else m.text,
        error = m.error?.takeIf { it.isNotBlank() },
        files = if (m.pending) emptyList() else if (m.role == "user") m.attachments.orEmpty() else m.files.orEmpty(),
        from = when (m.role) {
            "suggestion" -> "${tr("Suggestion from")} ${m.from?.name ?: tr("a bot")}"
            "report" -> "${tr("Message from")} ${m.from?.name ?: tr("a bot")}"
            else -> null
        },
        topic = ChiefTopic.of(m.about),
        rates = Ratings.shows(m, features, index),
        rating = Ratings.value(m.rating),
        pending = m.pending,
        time = if (m.role == "user" || m.pending) "" else chatClock(m.endedAt ?: m.at),
        suggests = m.role == "suggestion" && m.status == "pending",
        declined = m.role == "suggestion" && m.status == "dismissed",
        // The draft's bot is in its card's footer only while the card shows: a reply still being written keeps its chip.
        chips = m.actions.orEmpty().filterNot { MailCard.takesChip(card, it) }.map { a ->
            val screen = a.kind == "run" && bot(a.botId)?.computer == "linux"
            ChiefChip(a.label, a.waits, if (screen) " · " + tr("View live screen") else "", a.kind, a.botId, a.runId)
        },
        mail = card?.let { d ->
            val by = bot(d.botId)
            MailView(
                to = d.to, subject = d.subject, text = d.text, sent = d.state == "sent",
                state = if (d.state == "sent") tr("Sent {time}", "time" to chatClock(d.sentAt)).trimEnd() else MailCard.state(d, kept),
                earlier = d.earlier, actions = MailCard.actions(d, kept), files = d.attachments,
                bot = d.bot ?: by?.name, botId = d.botId, runId = d.runId, screen = by?.computer == "linux",
                from = MailCard.from(kept), error = MailCard.error(kept), folded = MailCard.folded(d, kept), prepared = kept != null,
            )
        },
        pages = if (m.pending) emptyList() else
            Pages.chips(Pages.CHIEF, m.pages, features).map { it.copy(botId = Pages.CHIEF) } +
                m.botPages.flatMap { (botId, pages) -> Pages.chips(botId, pages, features) },
        about = if (m.role == "user") CardEdit.about(m.card) else null,
        steered = if (m.role != "chief") emptyList() else m.steered.map { st ->
            val at = st.at?.let { chatClock(it) }.orEmpty()
            ChiefSteered(st.text, st.attachments, if (at.isEmpty()) tr("Steered") else "${tr("Steered")} · $at")
        },
        prepared = MailCard.dataCard(m, features)?.let { p ->
            val data = p.card!!
            ChiefPreparedCard(
                title = data.title, lines = if (data.folded) p.lines.take(1) else p.lines, status = data.status,
                done = p.state == "sent", error = PreparedCards.error(p), buttons = data.buttons,
            )
        },
        facts = FactsCard.card(m, features),
        update = if (m.pending) null else m.update,
        updateKey = m.projectUpdate.orEmpty(),
        document = chiefDocumentFrom(m, chiefName).takeIf { DocumentExport.shows(features) },
        // The note of a new version with its data: one card (#1759), unless it is a project update; its button while its card waits.
        version = version,
        versionOpens = version?.cardId?.let { it in waitingCards } == true,
    )
}

/** A Chief reply's plan folds under it once written, with words or a problem to stand under (Android's Chief chat). */
private fun chiefPlanFolds(m: ChiefMessage): Boolean =
    m.role == "chief" && !m.pending && m.update == null && m.versionUpdate == null && (m.text.isNotBlank() || !m.error.isNullOrBlank())

/** Who wrote a message that can open as a document (#348): the Chief's finished reply that did not fail, or a bot's report that did not; null for any other. */
private fun chiefDocumentFrom(m: ChiefMessage, chiefName: String): String? = when {
    m.pending || m.update != null || m.versionUpdate != null || m.text.isBlank() -> null
    m.role == "chief" && m.error.isNullOrBlank() -> chiefName
    m.role == "report" && !m.failed -> m.from?.name.orEmpty()
    else -> null
}
