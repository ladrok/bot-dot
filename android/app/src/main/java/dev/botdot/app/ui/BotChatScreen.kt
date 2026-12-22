package dev.botdot.app.ui

import dev.botdot.app.markdown.chatOnWeb
import dev.botdot.app.markdown.sitesShown
import dev.botdot.app.markdown.productCardsShown
import dev.botdot.app.answerview.ViewChats
import dev.botdot.app.data.sendStays
import dev.botdot.app.data.lineWith
import dev.botdot.app.data.boxStops
import dev.botdot.app.data.SentMessage
import android.net.Uri
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.ui.draw.clip
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.DesktopWindows
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Folder
import androidx.compose.material.icons.filled.Visibility
import androidx.compose.material.icons.filled.Schedule
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.snapshotFlow
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import dev.botdot.app.BotDotApp
import dev.botdot.app.data.InboxNote
import dev.botdot.app.data.MEMORY_CHIPS
import dev.botdot.app.data.announces
import dev.botdot.app.data.Run
import dev.botdot.app.data.RunSteps
import dev.botdot.app.data.ChatFold
import dev.botdot.app.data.ChatWho
import dev.botdot.app.data.NotesView
import dev.botdot.app.data.RunView
import dev.botdot.app.data.SteeredView
import dev.botdot.app.data.tr
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * A bot's chat: its runs as messages (your task, its reply), and one status line while it works. Right of its name
 * stands a very small plus, "Add a bot to this chat": it makes a group of this bot and those picked, and [onGroup]
 * opens it. Only against a botdot server that has groups, and with another bot to add.
 */
@Composable
fun BotChatScreen(app: BotDotApp, botId: String, shared: List<Uri>, sharedText: String, onJobs: () -> Unit, onSettings: () -> Unit, onScreen: () -> Unit, onNeeds: () -> Unit, onLearned: (skill: String?) -> Unit = { onSettings() }, onSignIn: () -> Unit = {}, onChangeProvider: () -> Unit = {}, onGroup: (String) -> Unit = {}, onFiles: () -> Unit = {}, onChiefSay: (String) -> Unit = {}, onBack: () -> Unit) {
    val p = LocalPaper.current
    val scope = rememberCoroutineScope()
    val snack = remember { SnackbarHostState() }
    val vm: BotChatModel = viewModel(key = "bot:$botId") { BotChatModel(app, botId) }
    // The bot itself (its name, figure, jobs) as the app keeps it: kept up to date from the live feed.
    val bots by app.store.bots.value.collectAsState()
    val bot = remember(bots, botId) { bots?.firstOrNull { it.id == botId } }
    val others = remember(bots, botId) { bots.orEmpty().filter { it.id != botId } }
    var makingGroup by remember { mutableStateOf(false) }
    val runs = vm.runs
    // Its newest reply, for the button to it (ToLatestButton): the run, and how far it got.
    val namedHere = remember(runs) { newestNames(runs.sortedBy { it.startedAt }.map { it.id to it.cards.takeIf { _ -> it.status == "success" } }) }
    val needs = rememberNeeds(app, botId, namedHere)
    val newestRun = remember(vm.blocks) { vm.blocks.lastOrNull()?.lastOrNull()?.let { "${it.id}:${it.status}" } }
    val waiting = vm.waiting
    val loaded = vm.loaded
    val files = vm.files
    val listState = rememberLazyListState()
    var opened by remember { mutableStateOf(setOf<String>()) } // runs a search match opened (folded ones between bots)
    val stepsOpen = remember(botId) { androidx.compose.runtime.mutableStateMapOf<String, Boolean>() } // the runs whose steps are open, each with whether it was at work then (#636)

    LaunchedEffect(vm) { vm.notes.collect { scope.launch { snack.showSnackbar(it) } } }
    // From a search match: go to that run (older pages until it's there), and open it if it's folded.
    var marked by remember { mutableStateOf<String?>(null) } // the reply the owner's answer was tapped to: marked for a moment
    // Go to a reply of the chat, open what is folded of it and mark it: a search match, or the question an answer quotes.
    suspend fun showReply(runId: String): Boolean {
        val i = vm.blocks.asReversed().indexOfFirst { b -> b.any { it.id == runId } } // the chat's blocks, newest first
        if (i < 0) return false
        opened = opened + runId
        listState.scrollToItem(1 + (if (vm.waiting.isNotEmpty()) 1 else 0) + (if (vm.watches.isNotEmpty()) 1 else 0) + i) // below it: what waits for your OK, notes waiting, watches
        return true
    }
    LaunchedEffect(loaded) {
        val j = app.jump ?: return@LaunchedEffect
        if (!loaded || j.bot?.id != botId) return@LaunchedEffect
        app.jump = null
        val runId = j.runId ?: return@LaunchedEffect
        if (!vm.reach(runId)) return@LaunchedEffect
        if (showReply(runId)) { marked = runId; delay(1400); marked = null } // marked for a moment, as the group's chat marks it
    }
    // The runs its open questions are from (docs/api.md, "A bot that asks"), however far back: older pages until the
    // oldest is in the chat, so "Needs you" on its key points at something to answer. Two runs that went at once and
    // both asked keep both questions (#1380).
    val oldestAsked = bot?.asks?.reachBack
    LaunchedEffect(loaded, oldestAsked) { if (loaded && oldestAsked != null) vm.reach(oldestAsked) }
    LaunchedEffect(botId) { vm.addShared(shared) }
    // Near the top (the list is upside down: near its end): the page before.
    LaunchedEffect(listState) {
        snapshotFlow { listState.layoutInfo.let { (it.visibleItemsInfo.lastOrNull()?.index ?: 0) >= it.totalItemsCount - 4 } }
            .collect { near -> if (near) vm.loadOlder() }
    }
    val chatKey = "bot:$botId"
    DisposableEffect(botId) {
        app.notifier.visibleChat = chatKey
        onDispose { if (app.notifier.visibleChat == chatKey) app.notifier.visibleChat = null }
    }
    // New replies: the "New" line where they begin, and the report that reads the chat everywhere.
    NewReplies(app, chatKey, bot?.unread ?: 0, arrive = { vm.arrive() }, leave = { vm.leave() }) {
        if (app.jump != null || !vm.reachNew()) return@NewReplies // a search match is where the chat opens
        listState.showFromTop {
            val blocks = vm.blocks
            val i = blocks.asReversed().indexOfFirst { b -> b.any { it.id == vm.newFirst } }
            val below = 1 + (if (vm.waiting.isNotEmpty()) 1 else 0) + (if (vm.watches.isNotEmpty()) 1 else 0) // what waits for your OK, notes waiting, watches
            (below + i).takeIf { i >= 0 && listState.layoutInfo.totalItemsCount == below + blocks.size }
        }
    }

    // A reply arrives, visibly: which of them are new in this open chat, told on every draw. The owner's message
    // on its way is one too, on Send; the run that takes its place is not (Arrivals).
    val arrivals = remember { Arrivals() }
    val onItsWay = vm.sent
    arrivals.draw(chatKey, loaded, replyIds(runs), onItsWay?.key)
    val sentArrives = Modifier.arrives(arrivals, onItsWay?.let { Arrivals.sent(it.key) })

    val running = dev.botdot.app.data.OpeningLine.atWork(runs) // never a script job's: it has no run while its script runs
    val lines by app.store.lines.lines.collectAsState() // what its line reads while it works: the server's words
    val server by app.store.version.value.collectAsState() // its features: whether a message waits, and a run says who ended it
    val features = server?.features
    val stays = sendStays(features) // Send stays while it works, and Stop is the word on the working line
    val signedOut by app.store.claude.signedOut.collectAsState()
    val backAt by app.store.claude.backAt.collectAsState()
    val backAtName by app.store.claude.backAtName.collectAsState()
    val heldLines by app.store.claude.held.collectAsState()
    // Its plan above the message box (docs/api.md, "The plan"): the run at work's, or the newest run's that was stopped
    // before its plan was done, until dismissed. Folded to its one line unless the owner opened it in this chat.
    val planView = vm.plan

    // From the message box: a message that did not go comes back into it, with the line that says why.
    // The board tile the owner pointed at with its pencil (ADR 276) while this is the project's chat: the message carries it, and sending clears it.
    val work = app.workTargets[botId]
    val pointed = work ?: app.cardTarget?.takeIf { it.isIn(dev.botdot.app.data.ProjectChats.Open(dev.botdot.app.data.ProjectChats.BOT, botId)) }
    LaunchedEffect(work) { if (work != null) vm.clearReply() }
    fun clearPointed(reference: dev.botdot.app.data.CardEdit.Target) {
        if (reference.isWork) {
            if (app.workTargets[botId] === reference) app.workTargets.remove(botId)
        } else if (app.cardTarget === reference) app.cardTarget = null
    }
    fun sendText(text: String, attachments: List<dev.botdot.app.data.Attachment>) {
        val sent = vm.send(text, attachments, replyTo = vm.reply?.runId.takeIf { work == null }, card = pointed)
        if (pointed != null) app.scope.launch { if (sent.await()) clearPointed(pointed) }
    }
    fun replyTo(runId: String) {
        if (work != null) clearPointed(work)
        vm.replyTo(runId)
    }
    // An empty chat (#727): the box in the middle, under its head and name, and its jobs under it. Gone with the first message.
    val empty = vm.empty
    val voice = dev.botdot.app.voice.rememberVoiceControl(vm.voice, features, snack)
    @Composable fun box() {
        val reply = vm.reply.takeIf { work == null }?.preview(bot?.name)
        Composer(
            reference = if (pointed == null && reply == null) null else ({
                pointed?.let {
                    val label = if (it.isWork) tr("About {name}", "name" to it.label) else it.label
                    ReferenceRow(if (it.isWork) tr("Current work") else tr("Board"), label, removeLabel = tr("Remove {name} from this message", "name" to it.label)) { clearPointed(it) }
                }
                reply?.let { ReferenceRow(it.source, it.text, removeLabel = tr("Don't reply to it")) { vm.clearReply() } }
            }),
            placeholder = if (work != null) tr("Ask about this work…") else tr("Message"),
            files = files,
            busy = boxStops(running != null, features),
            outbox = vm.outbox,
            onSend = { text, attachments -> sendText(text, attachments) },
            focusOn = pointed.takeUnless { it?.isWork == true },
            onStop = { vm.stop() },
            onError = { scope.launch { snack.showError(it) } },
            initialText = sharedText,
            onSignIn = onSignIn.takeIf { signedOut },
            backAt = backAt,
            backAtName = backAtName,
            held = heldLines,
            onSignInHeld = onSignIn,
            onChangeProvider = onChangeProvider,
            voice = voice,
        )
    }
    // Reply on a block (#627), against a botdot that takes it: the chip above the box names the block's first request.
    val replies = "reply-to" in features.orEmpty()
    // From a quick answer or a question card: whether it went. What was tapped stays until it did.
    // answers: the reply whose question it answers, so that with two questions open it ends that one alone (#1380).
    suspend fun sendFrom(text: String, key: String, answers: String? = null): Boolean = vm.send(text, emptyList(), box = false, key = key, answers = answers).await()
    // The inputs and buttons of an answer view send through the same function, as the owner's own message (ADR 265): a busy bot shows it as waiting.
    val sendView by rememberUpdatedState<suspend (String, String) -> Boolean> { t, k -> sendFrom(t, k) }
    val viewLater = vm.started.map { it.text } + vm.queued.map { it.text } + listOfNotNull(vm.sent?.text)
    val viewChat = remember(runs, viewLater, botId) { ViewChat(ViewChats.bot(runs, viewLater), bot = botId) { t, k -> sendView(t, k) } }

    // What "@" mentions in this chat are matched against: the composer's suggestions, your bubbles. And where Quote
    // puts text selected in a message: this chat's message box (QuoteUi.kt).
    // Where this chat opens on the web page, for the link under a diagram (Markdown.kt).
    val api by app.api.collectAsState()
    // A path in its replies, and a file you sent it, open in the viewer (#251).
    val here = remember(botId) { ChatHere("bot/$botId") }
    LaunchedEffect(here.asked) { if (here.asked > 0) listState.scrollToItem(0) } // Reply on a row of this chat: the newest message
    CompositionLocalProvider(LocalChatHere provides here, LocalMentions provides rememberMentions(app, botId), LocalFileMentions provides rememberFileMentions(app, botId), LocalReplyRuns provides runs, LocalQuoteSource provides bot?.name, LocalQuote provides remember(botId) { QuoteBox() }, LocalChatOnWeb provides api?.let { chatOnWeb(it.baseUrl, "bot", botId) },
        LocalPathActions provides rememberPathActions(botId, bot?.name.orEmpty()), LocalSiteIcons provides sitesShown(features),
        LocalProductCards provides productCardsShown(features), LocalAnswerViews provides rememberAnswerViews(features), LocalViewChat provides viewChat, LocalProductSaver provides botId, LocalBotLinks provides rememberBotLinks(app, botId)) {
        Scaffold(
            containerColor = p.bg,
            snackbarHost = { BotSnackbarHost(snack) },
            topBar = {
                ChatBar(bot?.color, bot?.state ?: "idle", bot?.name ?: "", onName = onSettings, onBack = onBack, outfit = bot?.outfit,
                    // The owner at the test of Milestone 10: the plus stands right of the bot's name, with no words beside it.
                    beside = if (bot != null && canMakeGroup(features, others.size)) ({ SmallPlus(ADD_A_BOT) { makingGroup = true } }) else null,
                ) {
                    // Its files (#603), as a file manager shows them.
                    if (vm.state.showsFiles) RoundButton(Icons.Filled.Folder, tr("Files"), onClick = onFiles)
                    if (vm.state.showsScreen) RoundButton(Icons.Filled.DesktopWindows, tr("Its screen"), onClick = onScreen)
                    if (vm.state.hasJobs) RoundButton(Icons.Filled.Schedule, tr("Scheduled jobs"), dot = vm.state.jobsWait, onClick = onJobs)
                }
            },
            bottomBar = { if (!empty) Column {
                PlanDock(planView, bot?.color, bot?.name ?: tr("It"), vm.planFolded,
                    onFold = { vm.foldPlan(it) },
                    onDismiss = { vm.dismissPlan() })
                box()
            } },
        ) { pad ->
            if (empty) EmptyChat(pad, bot?.name.orEmpty(), vm.state.jobs.map { it.id to it.name }, onJob = { vm.runJob(it) },
                figure = { BotFigure(bot?.color, bot?.state ?: "idle", size = 56, outfit = bot?.outfit) },
                top = { ChatNeeds(needs) }) { box() }
            else Box(Modifier.fillMaxSize()) {
                LazyColumn(
                    Modifier.fillMaxSize(),
                    state = listState,
                    reverseLayout = true, // newest at the bottom, and the list starts there
                    // The top bar and the message box float over the messages, which scroll behind them.
                    contentPadding = PaddingValues(start = Space.s16, end = Space.s16, top = pad.calculateTopPadding() + Space.s4, bottom = pad.calculateBottomPadding() + Space.s4),
                    verticalArrangement = Arrangement.spacedBy(Space.s12, Alignment.Bottom), // few messages: at the bottom, by the message box
                ) {
                    // Last in the chat: the one line of a working bot (the server's words for what it is doing, "Working…", or "Waiting for your OK" while its
                    // run waits for it), then your messages that wait for it, then what it waits for your OK on (as on the web page).
                    // A run at work has its line and Stop in its own block (#625); this line is for a bot with none of yours.
                    // A script job has no run while its script runs, and no line.
                    item(key = "needs") {
                        Column {
                            // The owner's message on its way: above the line of a bot that was free, which reads "Working…"
                            // until the server answers; under what waits already for a bot at work.
                            val sent = vm.sent
                            if (sent != null && running == null) SentBubble(sent, above = true, sentArrives)
                            // A run at work says it in its block (#625): the line here is only for the owner's message on its
                            // way to a bot that was free ("Working…").
                            if (running == null) {
                                if (stays) StatusLine(lineWith(dev.botdot.app.data.OpeningLine.botLine(lines[chatKey], null), sent), bot?.color, room = true)
                                else StatusLine(lineWith(dev.botdot.app.data.OpeningLine.status(lines[chatKey], false), sent), bot?.color)
                            }
                            vm.started.forEach { q -> androidx.compose.runtime.key(q.id) { SentBubble(SentMessage(q.id, q.text, q.attachments, card = q.card, replyTo = q.replyTo), above = false) } } // its turn came: until its run is here
                            WaitingMessages(vm.queued, bot?.name ?: "it", onSteer = if (vm.state.steers) ({ vm.steer(it) }) else null) { vm.takeBack(it) }
                            if (sent != null && running != null) SentBubble(sent, above = false, sentArrives)
                            ChatNeeds(needs)
                        }
                    }
                    if (vm.watches.isNotEmpty()) item(key = "watches") { WatchChips(vm.watches) { vm.stopWatch(it) } }
                    if (waiting.isNotEmpty()) item(key = "waiting") { vm.state.notes?.let { NotesFold(it, waiting, foot = vm.state.notesFoot, onRunNow = if (vm.state.runsNotes) ({ vm.runNotes() }) else null) } }
                    // Each run is one block (#625), where its reply ended: below what came while its run worked (a "/btw",
                    // another run, #460), and a run at work at the bottom. A run that replies to another is a further round of
                    // its block (#627), which stands where its newest round's reply does.
                    val blocks = vm.blocks
                    val newestFirst = blocks.asReversed()
                    items(newestFirst, key = { b -> b.first().id }) { rounds ->
                        val last = rounds.last()
                        // Details on the long press opens the newest round's steps; Copy takes its reply.
                        val detailed = rounds.lastOrNull { RunSteps.shows(it) }
                        RunBlock(onReply = if (replies && vm.replies(last.id)) ({ replyTo(last.id) }) else null, onDetails = detailed?.let { d -> { stepsOpen[d.id] = d.isRunning } }, copy = rounds.lastOrNull { it.status == "success" }?.result,
                            marked = marked != null && rounds.any { it.id == marked }) {
                            rounds.forEach { r ->
                                // How this run is drawn is the shared layer's, for both phones (RunView, ADR 242).
                                val made by remember(vm, r.id) { derivedStateOf { vm.state.view(r.id) } }
                                val v = made ?: return@forEach
                                if (v.further) RoundRule()
                                val new = r.id == vm.newFirst
                                if (new && v.newAbove) NewLine(bot?.color)
                                YourSide(v, open = r.id in opened) {
                                    scope.launch { if (showReply(it)) { marked = it; delay(1400); marked = null } }
                                }
                                v.steered.forEach { s -> if (s.from != null) SteeredFromBot(s) else SteeredMessage(s.text, s.attachments, s.foot) }
                                if (new && !v.newAbove) NewLine(bot?.color)
                                v.steps?.let { x -> StepLine(r, x.now, x.count, x.held, bot?.color,
                                    open = RunSteps.open(stepsOpen, r), onOpen = { if (it) stepsOpen[r.id] = r.isRunning else stepsOpen.remove(r.id) }, onStop = { vm.stop(r.id) }) }
                                val theirs = @Composable { ViewReplyScope(r.id, linkFilePaths = r.linkFilePaths) {
                                    TheirSide(v, open = r.id in opened, whole = announces(features, MEMORY_CHIPS),
                                        onRetry = { vm.retryRun(r.id) }, onFix = onChiefSay,
                                        onSteps = if (v.steps != null) ({ stepsOpen[r.id] = r.isRunning }) else null,
                                        learned = v.learned.map { x -> x.text to when (val to = dev.botdot.app.data.LearnedChips.open(x)) { dev.botdot.app.data.LearnedChips.Open.Jobs -> onJobs; is dev.botdot.app.data.LearnedChips.Open.Settings -> ({ onLearned(to.skill) }); null -> null } })
                                    if (r.status == "success") NamedCards(needs, namedHere[r.id]) // the cards it names, to answer here (ADR 252)
                                    // What asks the owner is answered where it stands (RunView.answerable).
                                    Choices(v.choices, v.yes, bot?.color ?: r.botColor, putaway = if (v.canDismiss || v.dismissed) Putaway(r.id, v.dismissed) { vm.dismissChoices(r.id, it) } else null) { text, key -> sendFrom(text, key, r.id) }
                                    Questions(v.questions, v.questionChoices, of = r.id) { text, key -> sendFrom(text, key, r.id) }
                                } }
                                // Its reply, once the run ended: it arrives when it is new in this open chat, and what
                                // started the run stands still above it. A run at work has no reply to arrive.
                                if (r.isRunning) theirs() else Column(Modifier.arrives(arrivals, r.id), verticalArrangement = Arrangement.spacedBy(Space.s8)) { theirs() }
                                if (v.steps == null) BlockFoot(r) { vm.stop(r.id) }
                            }
                        }
                    }
                }
                ToLatestButton(listState, botId, newestRun, pad.calculateBottomPadding()) { BotFigure(bot?.color, "idle", 20, bot?.outfit) }
            }
        }
    }

    // A new group of this bot and those picked, one to five, with the name given. The bot's own chat stays as it
    // is. A refusal of the botdot server is shown in the picker, in its words, and nothing is made.
    if (makingGroup && bot != null) BotPicker(
        title = tr("New group"), name = "", action = tr("Create"), max = dev.botdot.app.data.GroupMaker.PICKS,
        bots = dev.botdot.app.data.GroupMaker.others(bots.orEmpty(), bot), // its category's bots first
        hint = { n -> makeHint(n, bot.name) }, onDismiss = { makingGroup = false },
    ) { picked, named ->
        // The shared making (GroupMaker): the groups read again, or botdot's words, which the picker shows.
        val made = dev.botdot.app.data.GroupMaker.make(app.api.value ?: error(tr("Not connected to botdot")), app.store, bot.id, picked, named)
        onGroup((made.group ?: error(made.failed ?: tr("Couldn't create the group"))).id)
    }
}

/** What started a run ([RunView]): the notes it read, then a message from another bot or the Chief, a chip, or the owner's words. */
@Composable
private fun YourSide(v: RunView, open: Boolean = false, onQuote: (String) -> Unit = {}) {
    v.notes?.let { NotesFold(it, v.run.inbox.orEmpty()) }
    v.from?.let { FromBotBubble(v.run.id, it, open) }
    v.chip?.let { Chip(it) }
    v.asked?.let { text ->
        MyBubble(text, v.askedFiles, quote = v.quote?.text, onQuote = v.quote?.let { q -> { onQuote(q.runId) } }, about = v.run.card, reply = dev.botdot.app.data.Quote.explicit(v.run, v.quote))
    }
}

/** What came of a run ([RunView]). [whole]: what it [learned] is the server's line, printed whole (`memory-chips`); before, cut as it was. */
@Composable
private fun TheirSide(v: RunView, open: Boolean, whole: Boolean, learned: List<Pair<String, (() -> Unit)?>>, onRetry: () -> Unit, onFix: (String) -> Unit, onSteps: (() -> Unit)?) {
    val p = LocalPaper.current
    val r = v.run
    val paths = LocalPathActions.current.takeIf { r.linkFilePaths }
    var more by remember(r.id, open) { mutableStateOf(open) } // opened from a search match or from the question an answer quotes
    val reply: @Composable () -> Unit = {
        val text = v.reply.orEmpty()
        val folded = v.folded.takeIf { !more }
        TheirBubble(v.footer, copyText = text, chips = learned, wholeChips = whole, plain = true) {
            Column {
                MarkdownText(tables = true, text = folded ?: text, paths = paths)
                if (folded != null) Text(tr("More"), color = p.muted, fontSize = Type.s14, modifier = Modifier.clip(Radius.small).clickable { more = true }.padding(top = Space.s8, bottom = Space.s4))
                OpenAsDocument(text, r.botName); BotFilesRow(v.files); PageChips(r.botId, v.pages); ReconnectCards(v.reconnect, r.botId); PlanFold(v.plan)
            }
        }
    }
    // A project update with its data: one card of the block kit (#1755); a record from before it shows its text.
    r.updateCard?.let { card ->
        TheirBubble(v.footer, plain = true) { ProjectUpdateCardUi(card, r.updateKey) }
        return
    }
    val exchange = v.exchange
    when {
        // Between bots the reply folds as the message above it does (#413).
        exchange != null -> ExchangeFold(r.id, exchange, v.footer, open, reply)
        // No bubble while it works: its step line says it; only what it attached so far. From a server with drafts,
        // the reply as it is written so far stands in the reply's place and grows there (ReplyDraft).
        v.working -> v.draft.let { draft ->
            if (draft.isNullOrEmpty()) BotFilesRow(v.files) else TheirBubble(plain = true) { Column { MarkdownText(draft, paths = paths, copy = false, draft = true); BotFilesRow(v.files) } }
        }
        v.reply != null -> reply()
        // Plain words like any reply, no red box; what to do about it stands under it (FailActions).
        v.problem -> {
            TheirBubble(v.footer, plain = true, copyText = r.error?.ifBlank { null } ?: v.ended, chips = learned, wholeChips = whole) {
                Column { Text(v.ended.orEmpty(), color = p.text, style = MaterialTheme.typography.bodyLarge); ReconnectCards(v.reconnect, r.botId); PlanFold(v.plan) }
            }
            v.fail?.let { f -> FailActions(f.detail, onRetry.takeIf { f.retry }, { onFix(f.ask) }, onSteps) }
        }
        else -> TheirBubble(v.footer, chips = learned, wholeChips = whole, plain = true) { Column { Text(v.ended.orEmpty(), color = p.muted); PlanFold(v.plan) } } // "Stopped."
    }
    RunScreenshots(r)
}

/** "Message from Fleet Doctor, Coder ›" and the first words ([peek]), which the line's end may cut; no peek once it is [open]. */
private fun foldLine(lead: String, who: List<ChatWho>, open: Boolean, faint: Color, peek: String = "") = buildAnnotatedString {
    append(lead)
    who.forEachIndexed { i, w -> append(if (i == 0) " " else ", "); who(w) }
    append(if (open) " ⌄" else " ›")
    if (!open && peek.isNotEmpty()) withStyle(SpanStyle(color = faint)) { append("  $peek") }
}

/**
 * The reply of a run another bot or the Chief started: one folded line, "Replied to Fleet Doctor" (with its small
 * head) and the first words of the reply, that opens to what it sent its teammates and the [reply]. Folded, the
 * time stays under it.
 */
@Composable
private fun ExchangeFold(runId: String, fold: ChatFold, footer: String, startOpen: Boolean = false, reply: @Composable () -> Unit) {
    val p = LocalPaper.current
    var open by remember(runId, startOpen) { mutableStateOf(startOpen) }
    Column(verticalArrangement = Arrangement.spacedBy(Space.s8)) {
        FigureText(foldLine(fold.lead, fold.who, open, p.faint, fold.peek), color = p.muted, fontSize = Type.s14, maxLines = 1,
            modifier = Modifier.padding(end = Space.s32).clip(Radius.small).clickable { open = !open }.padding(horizontal = Space.s8, vertical = Space.s4))
        Unfold(open) {
            Column(verticalArrangement = Arrangement.spacedBy(Space.s8)) {
                fold.messages.forEach { m ->
                    FigureText(buildAnnotatedString { append(tr("To") + " "); who(m.to) }, color = p.muted, fontSize = Type.s14, modifier = Modifier.padding(horizontal = Space.s8))
                    TheirBubble(null, copyText = m.text) { MarkdownText(m.text) }
                }
                reply()
            }
        }
        if (!open && footer.isNotBlank()) Text(footer, color = p.faint, fontSize = Type.s12, modifier = Modifier.padding(start = Space.s8))
    }
}

/** The first words of a folded message between bots: its text as one plain line. */
internal fun foldPeek(text: String?): String = dev.botdot.app.data.ChatParts.peek(text)

/**
 * Notes other bots left: one folded line, "Read notes from Web Surfer, Coder" (each with its small head), that opens to
 * what each said. [key]: the notes as botdot sent them; other ones start folded.
 */
@Composable
private fun NotesFold(notes: NotesView, key: List<InboxNote>, foot: String = "", onRunNow: (() -> Unit)? = null) {
    val p = LocalPaper.current
    var open by remember(key) { mutableStateOf(false) }
    Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(Space.s8)) {
        FigureText(foldLine(notes.heading, notes.who, open, p.faint), color = p.muted, fontSize = Type.s14,
            modifier = Modifier.clip(Radius.small).clickable { open = !open }.padding(horizontal = Space.s8, vertical = Space.s4))
        Unfold(open) { Column(horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(Space.s8)) { notes.notes.forEach { n ->
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Space.s8)) {
                FigureText(buildAnnotatedString { who(n.who); if (n.time.isNotEmpty()) append(" · ${n.time}") }, color = p.muted, fontSize = Type.s14, modifier = Modifier.padding(horizontal = Space.s8))
                if (n.later) LaterPill()
            }
            Text(SearchMarks.mark(linkedChatText(androidx.compose.ui.text.AnnotatedString(n.text), p.text)), color = p.text, style = MaterialTheme.typography.bodyLarge,
                modifier = Modifier.padding(start = Space.s48).raised(Radius.mine).holdToCopy(n.text).padding(horizontal = Space.s16, vertical = Space.s12))
        } } }
        // Under the notes that wait (#225): how long the oldest has waited, and "Run now", which starts the bot with them.
        if (foot.isNotEmpty() || onRunNow != null) Row(Modifier.padding(horizontal = Space.s8), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Space.s8)) {
            if (foot.isNotEmpty()) Text(foot, color = p.faint, fontSize = Type.s12)
            if (notes.later) LaterPill()
            if (onRunNow != null) Text(tr("Run now"), color = p.muted, fontSize = Type.s12, fontWeight = FontWeight.Normal,
                modifier = Modifier.clip(Radius.small).clickable(onClick = onRunNow).padding(horizontal = Space.s4, vertical = Space.s4))
        }
    }
}

/** What the bot watches (ADR 248), at the end of its chat on its side: what, until when, and Stop. The Chief's too (ChiefScreen). */
@Composable
internal fun WatchChips(list: List<dev.botdot.app.data.Watch>, onStop: (String) -> Unit) {
    val p = LocalPaper.current
    Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.Start, verticalArrangement = Arrangement.spacedBy(Space.s8)) {
        list.forEach { w ->
            Row(Modifier.clip(Radius.pill).background(p.sunk).padding(start = Space.s12, end = Space.s4), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Space.s8)) {
                androidx.compose.material3.Icon(Icons.Default.Visibility, contentDescription = null, tint = p.muted, modifier = Modifier.size(14.dp))
                Text(w.name, color = p.text, fontSize = Type.s12, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false))
                Text(tr("until {time}", "time" to shortTime(w.until)), color = p.muted, fontSize = Type.s12, maxLines = 1)
                androidx.compose.material3.IconButton(onClick = { onStop(w.id) }, modifier = Modifier.size(32.dp)) {
                    androidx.compose.material3.Icon(Icons.Default.Close, contentDescription = tr("Stop watching {name}", "name" to w.name), tint = p.muted, modifier = Modifier.size(16.dp))
                }
            }
        }
    }
}

/** A note the wake gate held for the bot's next run (ADR 083): it woke nothing. */
@Composable
private fun LaterPill() {
    val p = LocalPaper.current
    Text(tr("Later"), color = p.muted, fontSize = Type.s12, modifier = Modifier.clip(Radius.pill).background(p.sunk).padding(horizontal = Space.s8, vertical = 1.dp))
}

/** A teammate's message a run read while it worked (#1278): folded as a message from that bot, with "Steered" and its time. */
@Composable
private fun SteeredFromBot(m: SteeredView) =
    MessageFold(m.id, ChatFold(tr("Message from"), listOfNotNull(m.from), m.peek, m.text, m.attachments), foot = m.foot)

/** A run started by another bot's message or a Chief task: one folded line, "Message from Fleet Doctor" (with its small head), that opens to what it said. */
@Composable
private fun FromBotBubble(runId: String, fold: ChatFold, startOpen: Boolean = false) = MessageFold(runId, fold, startOpen)

/** A message that is not the owner's, on their side: its folded line opens to its text, its files and [foot]. */
@Composable
private fun MessageFold(key: String, fold: ChatFold, startOpen: Boolean = false, foot: String = "") {
    val p = LocalPaper.current
    var open by remember(key, startOpen) { mutableStateOf(startOpen) }
    Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(Space.s8)) {
        FigureText(foldLine(fold.lead, fold.who, open, p.faint, fold.peek), color = p.muted, fontSize = Type.s14, maxLines = 1,
            modifier = Modifier.padding(start = Space.s48).clip(Radius.small).clickable { open = !open }.padding(horizontal = Space.s8, vertical = Space.s4))
        Unfold(open) { Column(Modifier.padding(start = Space.s48).raised(Radius.mine).holdToCopy(fold.text).padding(horizontal = Space.s16, vertical = Space.s12)) {
            Text(SearchMarks.mark(linkedChatText(androidx.compose.ui.text.AnnotatedString(fold.text), p.text)), color = p.text, style = MaterialTheme.typography.bodyLarge)
            if (fold.attachments.isNotEmpty()) FilesRow(fold.attachments, onDark = false)
            if (foot.isNotEmpty()) Text(foot, color = p.faint, fontSize = Type.s12, modifier = Modifier.padding(top = Space.s4))
        } }
    }
}
