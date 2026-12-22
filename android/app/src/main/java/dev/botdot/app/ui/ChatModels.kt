package dev.botdot.app.ui

import android.net.Uri
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.TextFieldValue
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dev.botdot.app.BotDotApp
import dev.botdot.app.data.Api
import dev.botdot.app.data.Attachment
import dev.botdot.app.data.BotChat
import dev.botdot.app.data.CardEdit
import dev.botdot.app.data.ChiefChat
import dev.botdot.app.data.ChiefDesk
import dev.botdot.app.data.ChiefDrafts
import dev.botdot.app.data.ChiefPicked
import dev.botdot.app.data.InboxNote
import dev.botdot.app.data.JobChip
import dev.botdot.app.data.MailCard
import dev.botdot.app.data.PlanView
import dev.botdot.app.data.Queued
import dev.botdot.app.data.ReplyDraft
import dev.botdot.app.data.ReplyingTo
import dev.botdot.app.data.Run
import dev.botdot.app.data.SentMessage
import dev.botdot.app.data.Watch
import dev.botdot.app.data.voiceChat
import dev.botdot.app.data.withFailed
import dev.botdot.app.data.without
import dev.botdot.app.voice.VoiceCall
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.async
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.merge
import kotlinx.coroutines.launch

/**
 * A bot's chat on screen, kept while it's open (and while the phone turns): the shared [BotChat] has its runs, the
 * notes waiting for its next run, what it's doing now and every rule of sending, taking back and stopping (ADR 242),
 * and this reads its [state] for the screen. What is its own is the files attached in the message box, which are
 * Android's (a Uri, and a line for each while it uploads).
 */
class BotChatModel(private val app: BotDotApp, val botId: String) : ViewModel() {
    // The app's scope, not the screen's: a send, a Take back or a Stop goes on when the chat is left.
    private val chat = BotChat(app.scope, { app.api.value }, app.store, app.feed.events, botId, app.plans)
    private val own = MutableSharedFlow<String>(extraBufferCapacity = 8)
    /** Something to say at the bottom of the screen ("Couldn't send…"). */
    val notes: Flow<String> = merge(chat.notices, own)

    val files = PendingFiles(viewModelScope, app, { app.api.value }, { "bot:$botId" }) { own.tryEmit(it) }
    private var sharedTaken = false
    /** Files shared from another app: into the message box once (not again when the phone turns). */
    fun addShared(uris: List<Uri>) { if (!sharedTaken && uris.isNotEmpty()) { sharedTaken = true; files.add(uris) } }

    /** The chat as the shared [BotChat] says it. Each part below changes the screen only when it changes itself. */
    var state by mutableStateOf(chat.state.value)
        private set
    /** Its runs as the chat shows them (quiet ones are only in its run history, and one that waits is in [queued], not a run yet). */
    val runs: List<Run> by derivedStateOf { state.shown }
    /** The owner's messages that wait until the bot is free, oldest first: the server's list (`queued` on the bot). */
    val queued: List<Queued> by derivedStateOf { state.queued }
    /** The owner's messages whose turn came, until their runs are in the chat: drawn as they stood, without buttons. */
    val started: List<Queued> by derivedStateOf { state.started }
    /** Its runs in blocks as they are drawn, oldest at the top (#625, #627). */
    val blocks: List<List<Run>> by derivedStateOf { state.blocks }
    /** Notes for its next run. */
    val waiting: List<InboxNote> by derivedStateOf { state.waiting }
    /** What it watches (ADR 248). */
    val watches: List<Watch> by derivedStateOf { state.watches }
    val loaded: Boolean by derivedStateOf { state.loaded }
    /** Nothing in it yet (#727): the box in the middle, with its jobs under it. */
    val empty: Boolean by derivedStateOf { state.empty }
    /** The run the "New" line is drawn at: the server's first new reply when the chat came on screen. Kept until the chat is left. */
    val newFirst: String? by derivedStateOf { state.newFirst }
    /** The run the owner picked Reply on (#627), until the message goes or ✕. */
    val reply: ReplyingTo? by derivedStateOf { state.reply }
    /** The owner's message on its way, drawn until the server's version of it is in the chat ([SentMessage]). */
    val sent: SentMessage? by derivedStateOf { state.sent }
    /** Its plan above the message box (docs/api.md, "The plan"), and whether it is folded to its one line. */
    val plan: PlanView? by derivedStateOf { state.plan?.view }
    val planFolded: Boolean by derivedStateOf { state.plan?.folded ?: false }

    /** What its message box is told about a send: under way, failed and why, the message to take back. */
    val outbox get() = chat.outbox

    init {
        viewModelScope.launch { chat.state.collect { state = it } }
        // Nothing is asked before the app is connected.
        viewModelScope.launch { app.api.filterNotNull().first(); chat.start() }
    }

    /** The voice conversation in this chat (ADR 328), kept here so that turning the phone does not end it. */
    val voice = VoiceCall(app, viewModelScope, chat.state.map { it.voiceChat() }, chat.drafted, chat.lined, { text, unsaid -> chat.sendSpoken(text, unsaid) }) { own.tryEmit(it) }

    override fun onCleared() { voice.hangUp(); chat.stop() }

    /**
     * The chat came on screen, with the app in front: the line goes where the server says the new replies begin now,
     * asked before the app reports the chat as read. True when the line was placed or moved.
     */
    suspend fun arrive(): Boolean = chat.arrive()

    /** The chat was left: its line goes. */
    fun leave() = chat.clearNew()

    /** Waits for the chat, and brings in the run the line is at: a reply from while the app was away, or an older page. */
    suspend fun reachNew(): Boolean = chat.reachNew()

    /** Older pages until this run is in the chat (a search match), a few at most. True when it is. */
    suspend fun reach(runId: String): Boolean = chat.reach(runId)

    /** Only its newest runs, put in place of what the chat had. */
    suspend fun refresh() = chat.refresh()

    /** The next page of older runs (the chat was scrolled up). */
    fun loadOlder() = chat.loadOlder()

    /** What it watches: Stop on one. */
    fun stopWatch(id: String) = chat.stopWatch(id)

    /**
     * Sends a message; true once it went. [box]: it came from the message box, and goes back there when it failed.
     * The request outlives this chat's screen: leaving the chat neither stops it nor loses a message it could not send.
     */
    fun send(text: String, attachments: List<Attachment>, box: Boolean = true, key: String? = null, replyTo: String? = null, answers: String? = null, card: CardEdit.Target? = null): Deferred<Boolean> =
        // Begun in the tap itself: the message is in the chat before anything else is drawn.
        app.scope.async(start = CoroutineStart.UNDISPATCHED) { chat.submit(text, attachments, box, key, replyTo, answers, card) }

    /** "Take back" on a message that waits: it leaves the server, and its text and files are in the message box again. */
    fun takeBack(q: Queued) = chat.takeBack(q)

    /** "Steer" on a message that waits (ADR 040). */
    fun steer(q: Queued) = chat.steer(q)

    /** "Run now" under the notes that wait (#225). */
    fun runNotes() = chat.runNotes()

    /** A job's chip in an empty chat: it runs now, and [notes] says what botdot did. */
    fun runJob(jobId: String) = chat.runJob(jobId)

    /** The small × under a run's quick answers, or Undo: kept on the server, or it goes back and the error is thrown. */
    suspend fun dismissChoices(runId: String, dismissed: Boolean) = chat.dismissChoices(runId, dismissed)

    /** Stop the run that is going: the message box's. */
    fun stop() = chat.stopRun()

    /** Stop one of its runs: Stop in its block (RunBlock). */
    fun stop(runId: String) = chat.stopRun(runId)

    /** Try again on a run that did not finish (`POST /runs/:id/retry`). */
    fun retryRun(runId: String) = chat.retryRun(runId)

    /** Whether [runId] takes a reply (`reply-to`, #627). */
    fun replies(runId: String): Boolean = chat.replies(runId)

    /** "Reply" on a block: the next message replies to its newest round. */
    fun replyTo(runId: String) = chat.replyTo(runId)

    /** ✕ on the reply above the box. */
    fun clearReply() = chat.clearReply()

    /** The plan's dock folded to its one line, or open. */
    fun foldPlan(folded: Boolean) = chat.foldPlan(folded)

    /** A stopped plan's Dismiss. */
    fun dismissPlan() = chat.dismissPlan()
}

/** What the Chief's message box keeps for one conversation on Android, beside the shared [ChiefPicked]: the cursor with the words, and a line for each Uri while it uploads. */
class ChiefInput(app: BotDotApp, api: () -> Api?) : ChiefPicked() {
    val notes = MutableSharedFlow<String>(extraBufferCapacity = 8)
    val attached = PendingFiles(app.scope, app, api, { "chief" }) { notes.tryEmit(it) }
    val text = mutableStateOf(TextFieldValue())
}

/** A Chief conversation's draft, with what Android's message box keeps in it: the app makes each with a [ChiefInput] ([BotDotApp.currentChiefDrafts]). */
typealias ChiefDraft = ChiefDrafts<ChiefPicked>.Draft
val ChiefDraft.typed: ChiefInput get() = input as ChiefInput

/**
 * A chat with the Chief on screen, kept while it's open (and while the phone turns): the shared [ChiefDesk] has its
 * messages, what the Chief is doing now and every rule of loading, sending, steering, taking back and answering a card
 * (ADR 375), and this reads its [state] for the screen. What is its own is the message box's cursor and files, which are
 * Android's ([ChiefInput]). [start]: "latest", "new" or a conversation's id.
 */
class ChiefChatModel(private val app: BotDotApp, start: String) : ViewModel() {
    // The account that opened this chat: signed in again as somebody else, it asks and sends nothing any more.
    private val drafts = app.currentChiefDrafts()
    // The app's scope, not the screen's: a send, a Take back or a Stop goes on when the chat is left.
    private val desk = ChiefDesk(app.scope, { drafts.connected() }, app.store, app.feed.events, start.takeUnless { it == "latest" || it == "new" }, app.plans, drafts = drafts, startNew = start == "new")
    private val own = MutableSharedFlow<String>(extraBufferCapacity = 8)
    /** Something to say at the bottom of the screen. */
    val notes: Flow<String> = merge(desk.notices, own)

    /** The chat as the shared [ChiefDesk] says it. Each part below changes the screen only when it changes itself. */
    var state by mutableStateOf(desk.state.value)
        private set
    /** The draft the message box shows: its own for each conversation, and the same when a new one gets its id. */
    val messageDraft: ChiefDraft by derivedStateOf { state.draftKey; desk.box }
    val chatId: String? by derivedStateOf { state.chatId }
    /** The part of the chat that's loaded: its messages from [ChiefChat.offset] to the end. */
    val chat: ChiefChat? by derivedStateOf { state.chat }
    val ready: Boolean by derivedStateOf { state.loaded }
    private var trying by mutableStateOf(false)
    val loadFailed: Boolean by derivedStateOf { state.failed != null && !trying }
    /** Nothing in it yet, and the Chief's own jobs that are on, offered there. */
    val empty: Boolean by derivedStateOf { state.empty }
    val jobs: List<JobChip> by derivedStateOf { state.jobs }
    val busy: Boolean by derivedStateOf { state.busy }
    /** What the Chief is doing while it replies, in the server's words, oldest first, and its reply as it is written so far. */
    val activity: List<String> by derivedStateOf { state.activity }
    val draft: String by derivedStateOf { state.draft }
    /** The place (in the whole chat) of the message the "New" line is drawn at: the server's first new reply when the chat came on screen. */
    val newFirst: Int? by derivedStateOf { state.newFirst }
    /** The owner's message on its way, drawn until the server's version of it is in the chat ([SentMessage]). */
    val sent: SentMessage? by derivedStateOf { state.sent }
    /** The owner's messages that wait until the Chief's reply ends, oldest first: the server's list (`queued` on the chat). */
    val queued: List<Queued> by derivedStateOf { state.queued }
    /** What the Chief watches (ADR 248, ADR 311). */
    val watches: List<Watch> by derivedStateOf { state.watches }
    /** Its plan above the message box (docs/api.md, "The plan"), and whether it is folded to its one line. */
    val plan: PlanView? by derivedStateOf { state.plan?.view }
    val planFolded: Boolean by derivedStateOf { state.plan?.folded ?: false }

    init {
        viewModelScope.launch { desk.state.collect { state = it } }
        desk.start()
    }

    /** The voice conversation in this chat (ADR 328), kept here so that turning the phone does not end it. */
    val voice = VoiceCall(app, viewModelScope, desk.state.map { it.voice }, desk.drafted, desk.lined, { text, unsaid -> app.scope.async { desk.sendSpoken(text, unsaid) }.await() }) { own.tryEmit(it) }

    override fun onCleared() { voice.hangUp(); desk.stop() }

    /** Shared words and files belong to the initial chat, even if the owner switches in the meantime. */
    fun addShared(uris: List<Uri>, words: String) {
        viewModelScope.launch {
            val input = desk.openedOn().typed
            if (!drafts.isCurrent) return@launch
            if (words.isNotEmpty()) {
                val text = withFailed(input.text.value.text, words)
                input.text.value = TextFieldValue(text, TextRange(text.length))
            }
            if (uris.isNotEmpty()) input.attached.add(uris)
        }
    }

    /** Open another chat (null: a new one, made when you send). */
    fun open(id: String?) {
        if (drafts.connected() == null || (id == chatId && chat != null)) return
        voice.hangUp() // a conversation is with one chat
        desk.open(id)
    }

    /** "Try again" on a chat that couldn't be read: its last page, from scratch. */
    fun tryAgain() { viewModelScope.launch { trying = true; try { desk.load() } finally { trying = false } } }

    /** As [BotChatModel.arrive], for the chat that is open. */
    suspend fun arrive(): Boolean = desk.arrive()

    /** The chat was left: its line goes. */
    fun leave() = desk.clearNew()

    /** Waits for the chat, and brings in the message the line is at: a reply from while the app was away, or an older part. */
    suspend fun reachNew(): Boolean = desk.reachNew()

    /** Loads older messages until message [index] is in (a search match). */
    suspend fun reachIndex(index: Int): Boolean = desk.reachIndex(index)

    /** The page before what's loaded (the chat was scrolled up). */
    fun loadOlder() = desk.loadOlder()

    /** Captures the displayed draft [from] in the tap. Its request goes on even if a different chat opens. True once it went. */
    fun send(from: ChiefDraft, text: String, attachments: List<Attachment>, box: Boolean = true, key: String? = null, card: CardEdit.Target? = null): Deferred<Boolean> =
        // Begun in the tap itself: the message is in the chat before anything else is drawn.
        app.scope.async(start = CoroutineStart.UNDISPATCHED) { desk.post(from, text, attachments, box, key, card) }

    /** As [BotChatModel.takeBack] and [BotChatModel.steer], for a message that waits in this chat. */
    fun takeBack(q: Queued) = desk.takeBack(q)
    fun steer(q: Queued) = desk.steer(q)

    /** A tap on a mail card whose action the server keeps (ADR 291): [yes] sends that mail and nothing else, no puts the card away. Whether botdot took it. */
    suspend fun tapPrepared(index: Int, yes: Boolean): Boolean = desk.mail(index, if (yes) MailCard.SEND else MailCard.KEEP)
    /** The same with the answer a card's button names (an invitation's "accept", "decline" or "no", ADR 308). */
    suspend fun tapPrepared(index: Int, answer: String): Boolean = desk.tapPrepared(index, answer)

    /** The owner's tap on the "Remember these" card (ADR 290): [keep], the lines they kept, or null for Not now. */
    suspend fun answerFacts(index: Int, keep: List<Int>?): Boolean = desk.answerFacts(index, keep)

    /** 👍 or 👎 under the unasked message at [index] of the whole chat. */
    fun rate(index: Int, tapped: String) = desk.rate(index, tapped)

    fun stop() = desk.stopReply()
    fun stopWatch(id: String) = desk.stopWatch(id)

    /** Decline on a bot's suggestion. */
    fun dismiss() { app.scope.launch { desk.decline() } }

    /** A job's chip in an empty chat: it runs now, and the chat says it started or why not. */
    fun runJob(id: String) = desk.runJob(id)

    /** The plan's dock folded to its one line, or open; and a stopped plan's Dismiss. */
    fun foldPlan(folded: Boolean) = desk.foldPlan(folded)
    fun dismissPlan() = desk.dismissPlan()
}
