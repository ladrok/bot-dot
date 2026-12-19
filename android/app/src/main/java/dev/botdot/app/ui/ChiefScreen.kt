package dev.botdot.app.ui

import dev.botdot.app.markdown.chatOnWeb
import dev.botdot.app.markdown.sitesShown
import dev.botdot.app.markdown.productCardsShown
import dev.botdot.app.answerview.ViewChats
import dev.botdot.app.data.ApiException
import dev.botdot.app.data.NOT_CONNECTED
import dev.botdot.app.data.hasChoicesDismiss
import dev.botdot.app.data.QuickAnswers
import dev.botdot.app.data.chiefCardAt
import dev.botdot.app.data.withClosedCards
import dev.botdot.app.data.MailCard
import dev.botdot.app.data.FactsCard
import dev.botdot.app.data.PLAN_APPROVAL
import dev.botdot.app.data.without
import dev.botdot.app.data.steered
import dev.botdot.app.data.sendStays
import dev.botdot.app.data.messageKey
import dev.botdot.app.data.lineWith
import dev.botdot.app.data.canSteerChief
import dev.botdot.app.data.boxStops
import dev.botdot.app.markdown.draftSource
import dev.botdot.app.data.CHIEF_COLOR
import android.net.Uri
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.Role
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.ui.draw.clip
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Folder
import androidx.compose.material.icons.filled.ThumbDown
import androidx.compose.material.icons.filled.ThumbUp
import androidx.compose.material.icons.outlined.ThumbDown as ThumbDownOutline
import androidx.compose.material.icons.outlined.ThumbUp as ThumbUpOutline
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import dev.botdot.app.BotDotApp
import dev.botdot.app.data.Attachment
import dev.botdot.app.data.ChiefChat
import dev.botdot.app.data.ChiefChatSummary
import dev.botdot.app.data.ChiefMessage
import dev.botdot.app.data.ChiefJobs
import dev.botdot.app.data.DocumentView
import dev.botdot.app.data.EmptyChatJobs
import dev.botdot.app.data.FigureDef
import dev.botdot.app.data.Mentions
import dev.botdot.app.data.PlanView
import dev.botdot.app.data.RecentChats
import dev.botdot.app.data.Ratings
import dev.botdot.app.data.Unread
import dev.botdot.app.data.str
import dev.botdot.app.data.tr
import kotlinx.coroutines.launch

/** The Chief of Staff: a chat that manages your bots. chatId "latest" opens the newest chat. */
@Composable
fun ChiefScreen(app: BotDotApp, startChatId: String, shared: List<Uri>, sharedText: String, onSettings: () -> Unit, onNeeds: () -> Unit, onBot: (String) -> Unit, onScreen: (String) -> Unit, onSkills: () -> Unit, onSignIn: () -> Unit = {}, onChangeProvider: () -> Unit = {}, onFiles: () -> Unit = {}, onGroup: (String) -> Unit = {}, onProject: (String) -> Unit = {}, onBack: () -> Unit) {
    val p = LocalPaper.current
    val scope = rememberCoroutineScope()
    val snack = remember { SnackbarHostState() }
    val api by app.api.collectAsState()
    var tookShared by rememberSaveable(startChatId) { mutableStateOf(false) }
    if (api == null) {
        ChatBar(CHIEF_COLOR, "idle", LocalChiefName.current, onSettings, onBack, outfit = FigureDef.CHIEF)
        return
    }
    val drafts = app.currentChiefDrafts()
    val vm: ChiefChatModel = viewModel(key = "chief:${drafts.key}:$startChatId") { ChiefChatModel(app, startChatId) }
    val chatId = vm.chatId
    val chat = vm.chat
    // The chat list (for its new replies) and the bots (for the chips), as the app keeps them.
    val overview by app.store.chief.value.collectAsState()
    val chats = overview?.chats.orEmpty()
    val botsNow by app.store.bots.value.collectAsState()
    val needsNow by app.store.needs.value.collectAsState()
    val bots = botsNow.orEmpty()
    val groupsNow by app.store.groups.value.collectAsState()
    // A message's team (ADR 223): its name opens the team's chat.
    val openTeam = { teamId: String -> groupsNow.orEmpty().firstOrNull { it.team == teamId }?.let { onGroup(it.id) }; Unit }
    val server by app.store.version.value.collectAsState() // its features: whether it rates unasked messages
    val features = server?.features
    val chiefName = LocalChiefName.current // every Chief chat is the Chief's, a project's own too (ADR 230)
    val stays = sendStays(features) // Send stays while it replies, and Stop is the word on the working line
    val signedOut by app.store.claude.signedOut.collectAsState()
    val backAt by app.store.claude.backAt.collectAsState()
    val backAtName by app.store.claude.backAtName.collectAsState()
    val heldLines by app.store.claude.held.collectAsState()
    val activity = vm.activity
    val messageDraft = vm.messageDraft
    // Its plan above the message box (docs/api.md, "The plan"): the pending reply's, or the last reply's that was
    // stopped or failed before its plan was done, until dismissed. Folded to its one line unless opened in this chat.
    val planChat = "chief:${chatId.orEmpty()}"
    var planFolded by remember(chatId) { mutableStateOf(app.plans.folded(planChat)) }
    var planDismissed by remember(chatId) { mutableStateOf(0) } // a dismissal draws the chat again
    val planView = remember(chat, planDismissed) { chat?.let { c -> PlanView.ofChief(c.id, c.messages, app.plans::dismissed) } }

    LaunchedEffect(vm) { vm.notes.collect { scope.launch { snack.showSnackbar(it) } } }
    // From a search match: go to that message (older ones first, if it's not loaded yet).
    val listState = androidx.compose.foundation.lazy.rememberLazyListState()
    LaunchedEffect(chat?.id) {
        val j = app.jump ?: return@LaunchedEffect
        val c = chat ?: return@LaunchedEffect
        if (j.chatId != c.id) return@LaunchedEffect
        app.jump = null
        val k = j.index ?: return@LaunchedEffect
        vm.reachIndex(k)
        val now = vm.chat ?: return@LaunchedEffect
        val last = now.offset + now.messages.size - 1
        if (k in now.offset..last) listState.scrollToItem(1 + (last - k)) // newest first, below what waits for your OK
    }
    LaunchedEffect(messageDraft) { messageDraft.input.notes.collect { snack.showError(it) } }
    LaunchedEffect(vm) {
        // The share belongs to the account that opened this screen, even across a sign-in or rotation.
        if (!tookShared && (shared.isNotEmpty() || sharedText.isNotEmpty())) {
            tookShared = true
            vm.addShared(shared, sharedText)
        }
    }
    // Near the top (the list is upside down: near its end): the messages before.
    LaunchedEffect(listState) {
        snapshotFlow { listState.layoutInfo.let { (it.visibleItemsInfo.lastOrNull()?.index ?: 0) >= it.totalItemsCount - 4 } }
            .collect { near -> if (near) vm.loadOlder() }
    }
    // The one-message unread lookup can succeed even when the page itself failed.
    // Leave notifications and the read position alone until this chat is visible.
    val covered = LocalChatCovered.current
    val visibleChat = chat?.takeIf { it.id == chatId && !covered }?.let { "chief:${it.id}" }
    DisposableEffect(visibleChat) {
        if (visibleChat != null) app.notifier.visibleChat = visibleChat
        onDispose { if (app.notifier.visibleChat == visibleChat) app.notifier.visibleChat = null }
    }
    NewReplies(app, visibleChat, chats.firstOrNull { it.id == chatId }?.unread ?: 0, arrive = { vm.arrive() }, leave = { vm.leave() }) {
        if (app.jump != null || !vm.reachNew()) return@NewReplies // a search match is where the chat opens
        listState.showFromTop {
            val now = vm.chat ?: return@showFromTop null
            val row = Unread.rowFrom(List(now.messages.size) { now.offset + it }, vm.newFirst)
            // Newest first, below what waits for your OK.
            (now.messages.size - row).takeIf { row >= 0 && listState.layoutInfo.totalItemsCount == 1 + now.messages.size }
        }
    }

    // A reply arrives, visibly: which of them are new in this open chat, told on every draw (Arrivals). A message
    // is told by its place in the whole chat; the owner's own arrives on Send, and not again as the server's.
    val arrivals = remember { Arrivals() }
    val onItsWay = vm.sent
    arrivals.draw(chatId, chat?.id == chatId, replyIds(chat), onItsWay?.key)
    val sentArrives = Modifier.arrives(arrivals, onItsWay?.let { Arrivals.sent(it.key) })

    // While the Chief replies: what it's doing, in the server's words ("Reading nytimes.com…").
    val busy = vm.busy
    val watches by vm.watches.collectAsState() // what the Chief watches: chips at the end of the chat
    val lines by app.store.lines.lines.collectAsState() // what it said it is about to do

    // From the message box: a message that did not go comes back into it, with the line that says why.
    // The board tile the owner pointed at with its pencil (ADR 276) while this is the project's own chat: the message carries it, and sending clears it.
    val pointed = chatId?.let { id -> app.cardTarget?.takeIf { it.isIn(dev.botdot.app.data.ProjectChats.Open(dev.botdot.app.data.ProjectChats.CHIEF, id)) } }
    fun send(text: String, attachments: List<dev.botdot.app.data.Attachment>) {
        val sent = vm.send(messageDraft, text, attachments, card = pointed)
        if (pointed != null) scope.launch { if (sent.await() && app.cardTarget == pointed) app.cardTarget = null }
    }
    // From a quick answer, a question card, a plan's Approve: whether it went. What was tapped stays until it did.
    suspend fun sendFrom(text: String, key: String): Boolean = vm.send(messageDraft, text, emptyList(), box = false, key = key).await()
    // The inputs and buttons of an answer view send through the same function, as the owner's own message (ADR 265): a busy Chief shows it as waiting.
    val viewLater = vm.queued.map { it.text } + listOfNotNull(vm.sent?.text)
    val viewChat = remember(messageDraft, chatId, chat?.messages, chat?.offset, viewLater) { ViewChat(ViewChats.chief(chatId, chat?.messages.orEmpty(), chat?.offset ?: 0, viewLater)) { t, k -> sendFrom(t, k) } }
    // A new chat (#727): the box in the middle, under its head and name, and its own jobs (#408) under it. Gone with the first message.
    val empty = vm.ready && chat?.messages.isNullOrEmpty() && vm.sent == null && vm.queued.isEmpty()
    val voice = dev.botdot.app.voice.rememberVoiceControl(vm.voice, features, snack)
    @Composable fun box() = androidx.compose.runtime.key(messageDraft) {
        Composer(
            reference = if (pointed == null) null else ({ ReferenceRow(tr("Board"), pointed.label, removeLabel = tr("Remove {name} from this message", "name" to pointed.label)) { app.cardTarget = null } }),
            placeholder = tr("Message the Chief…"),
            files = messageDraft.input.files,
            busy = boxStops(busy, features),
            outbox = messageDraft.outbox,
            onSend = { t, a -> send(t, a) },
            focusOn = pointed,
            onStop = { vm.stop() },
            onError = { scope.launch { snack.showError(it) } },
            draft = messageDraft.input.text,
            onSignIn = onSignIn.takeIf { signedOut },
            backAt = backAt,
            backAtName = backAtName,
            held = heldLines,
            onSignInHeld = onSignIn,
            onChangeProvider = onChangeProvider,
            voice = voice,
        )
    }
    var ownJobs by remember { mutableStateOf(emptyList<Pair<String, String>>()) }
    LaunchedEffect(empty, features) {
        if (empty && ChiefJobs.shows(features)) ownJobs = runCatching { app.api.value?.chiefJobs() }.getOrNull()?.let { EmptyChatJobs.chiefJobs(it) } ?: emptyList()
    }
    fun runOwnJob(id: String) = scope.launch {
        val r = runCatching { app.api.value!!.runChiefJob(id) }
        snack.showSnackbar(r.fold({ tr("Started") }, { it.message ?: tr("Couldn't start it") }))
    }

    // What "@" mentions in this chat are matched against: the composer's suggestions, your bubbles. And where Quote
    // puts text selected in a message: this chat's message box (QuoteUi.kt).
    // Where this chat opens on the web page, for the link under a diagram (Markdown.kt).
    val onWeb = api?.let { a -> chatId?.let { chatOnWeb(a.baseUrl, "chief", it) } }
    // A file you sent in this chat opens in the viewer (#268).
    val ownFiles = remember(chatId, server?.features) { { f: Attachment -> DocumentView.ownChiefFile(f, chatId, server?.features)?.src } }
    val here = remember(chatId) { ChatHere("chief/${chatId.orEmpty()}") }
    LaunchedEffect(here.asked) { if (here.asked > 0) listState.scrollToItem(0) } // Reply on a row of this chat: the newest message
    CompositionLocalProvider(LocalChatHere provides here, LocalMentions provides rememberMentions(app, Mentions.CHIEF), LocalQuoteSource provides chiefName, LocalQuote provides remember(messageDraft) { QuoteBox() }, LocalChatOnWeb provides onWeb, LocalOwnFiles provides ownFiles, LocalSiteIcons provides sitesShown(features), LocalProductCards provides productCardsShown(features), LocalAnswerViews provides rememberAnswerViews(features), LocalViewChat provides viewChat, LocalBotLinks provides rememberBotLinks(app, Mentions.CHIEF)) {
        Scaffold(
            containerColor = p.bg,
            snackbarHost = { BotSnackbarHost(snack) },
            topBar = { Column {
                ChatBar(CHIEF_COLOR, if (busy) "working" else "idle", chiefName, onName = onSettings, onBack = onBack, outfit = FigureDef.CHIEF) {
                    // Its files (#603), as a bot's.
                    if (dev.botdot.app.data.FilesExplorer.shows(features) && dev.botdot.app.data.UploadedFiles.chiefShows(features)) RoundButton(Icons.Filled.Folder, tr("Files"), onClick = onFiles)
                    RoundButton(Icons.Filled.Add, tr("New chat")) { vm.open(null) }
                }
                // The three latest earlier chats, one line under the header; a tap opens one and the row follows.
                RecentChatsRow(RecentChats.of(chats, chatId)) { vm.open(it) }
            } },
            bottomBar = { if (vm.ready && !empty) Column {
                PlanDock(planView, CHIEF_COLOR, LocalChiefName.current, planFolded,
                    onFold = { planFolded = it; app.plans.setFolded(planChat, it) },
                    onDismiss = { planView?.let { app.plans.dismiss(it.id) }; planDismissed++ })
                box()
            } },
        ) { pad ->
            if (vm.loadFailed && !vm.ready) {
                Box(Modifier.fillMaxSize().padding(pad), contentAlignment = Alignment.Center) {
                    SecondaryButton(onClick = { scope.launch { vm.load() } }) { Text(tr("Try again"), color = p.text) }
                }
                return@Scaffold
            }
            if (empty) {
                EmptyChat(pad, chiefName, ownJobs, onJob = { runOwnJob(it) },
                    figure = { BotFigure(CHIEF_COLOR, if (busy) "working" else "idle", 56, FigureDef.CHIEF) }) { box() }
                return@Scaffold
            }
            val messages = chat?.messages.orEmpty()
            val waitingCards = remember(needsNow) { needsNow?.asks.orEmpty().map { it.id }.toSet() } // the cards that wait in Needs you: a new-version note's button shows only while its card does
            val first = chat?.offset ?: 0 // where the loaded messages start in the whole chat
            val newestFirst = remember(messages) { messages.asReversed() }
            val namedHere = remember(messages) { newestNames(messages.mapIndexed { n, x -> "$n" to x.cards.takeIf { !x.pending && !x.failed && x.role in setOf("chief", "report") } }) }
            // As the chat draws them (withClosedCards), and where the card of questions stands, newest first.
            val shownNewestFirst = remember(messages) { withClosedCards(messages).asReversed() }
            val cardAt = remember(messages) { chiefCardAt(messages)?.let { messages.lastIndex - it } }
            val botById = remember(bots) { bots.associateBy { it.id } }
            // The "New" line: above the message the server named, or the next one that is loaded.
            val newFirst = vm.newFirst
            val newAt = remember(messages, first, newFirst) { Unread.rowFrom(List(messages.size) { first + it }, newFirst) }
            Box(Modifier.fillMaxSize()) {
                LazyColumn(
                    Modifier.fillMaxSize(),
                    state = listState,
                    reverseLayout = true,
                    // The top bar and the message box float over the messages, which scroll behind them.
                    contentPadding = PaddingValues(start = Space.s16, end = Space.s16, top = pad.calculateTopPadding() + Space.s4, bottom = pad.calculateBottomPadding() + Space.s4),
                    verticalArrangement = Arrangement.spacedBy(Space.s12, Alignment.Bottom), // few messages: at the bottom, by the message box
                ) {
                    // Last in the chat: the Chief's working line while it replies, then your messages that wait for the
                    // reply to end, then what it set up or asked for. Where Send stays, the line is all there is of its
                    // working state (what it is doing in the server's words, its opening line first, else "Thinking…"), with Stop at its end;
                    // against a botdot from before, the line is its opening line and the reply's bubble says the rest.
                    val sent = vm.sent // the owner's message on its way, as in a bot's chat: also the first of a new chat
                    if (messages.isNotEmpty() || sent != null || watches.isNotEmpty()) item(key = "needs") {
                        Column {
                            if (sent != null && !busy) SentBubble(sent, above = true, sentArrives)
                            if (stays) StatusLine(lineWith(dev.botdot.app.data.OpeningLine.chiefLine(lines["chief:$chatId"], activity.lastOrNull(), busy), sent), CHIEF_COLOR, onStop = if (busy) ({ vm.stop() }) else null, room = true)
                            else StatusLine(lineWith(dev.botdot.app.data.OpeningLine.status(lines["chief:$chatId"].takeIf { busy }, working = false), sent), CHIEF_COLOR)
                            WaitingMessages(vm.queued, tr("the Chief"), onSteer = if (canSteerChief(features)) ({ vm.steer(it) }) else null) { vm.takeBack(it) }
                            if (sent != null && busy) SentBubble(sent, above = false, sentArrives)
                            ChatNeeds(app, "chief", except = namedHere.values.flatten().toSet()) // what stands under a message, not again here
                            // What the Chief watches, the answer to a mail the owner sent among them: under its chat, each with Stop.
                            if (watches.isNotEmpty()) Box(Modifier.padding(top = Space.s8)) { WatchChips(watches) { vm.stopWatch(it) } }
                        }
                    }
                    itemsIndexed(newestFirst, key = { i, m -> "${first + messages.size - 1 - i}:${m.at}" }) { i, m ->
                        // A reply that is new in this open chat arrives; the owner's own message and a reply still
                        // being written are no replies, and stand still.
                        Column(Modifier.arrives(arrivals, "${first + messages.size - 1 - i}".takeUnless { m.role == "user" || m.pending }), verticalArrangement = Arrangement.spacedBy(Space.s8)) {
                            if (newAt >= 0 && messages.size - 1 - i == newAt) NewLine(CHIEF_COLOR)
                            // A mail draft's card names its bot in its footer, while the card shows (not while the reply is written).
                            val chips = m.actions.orEmpty().filterNot { MailCard.takesChip(MailCard.card(m), it) }.map { a ->
                                val bot = botById[a.botId]
                                val screen = a.kind == "run" && bot?.computer == "linux"
                                chipText(chipWords(a, screen), p.warnText) to when {
                                    a.kind == "skill" -> onSkills
                                    a.botId != null || a.runId != null -> ({
                                        scope.launch {
                                            runCatching {
                                                val id = a.botId ?: app.api.value?.run(a.runId!!)?.botId
                                                val target = botById[id]
                                                if (target == null) snack.showSnackbar(tr("This bot is no longer available"))
                                                else if (a.kind == "run" && target.computer == "linux") onScreen(target.id)
                                                else onBot(target.id)
                                            }.onError { snack.showError(it.message ?: tr("Couldn't open bot")) }
                                        }
                                        Unit
                                    })
                                    else -> null
                                }
                            }
                            val index = first + messages.size - 1 - i // its place in the whole chat
                            val approval = remember { messageKey() } // one key for the plan's Approve while it is shown
                            // What the owner steered into this reply while the Chief worked (ADR 040), before it, in the order read.
                            if (m.role == "chief") m.steered.forEach { SteeredMessage(it) }
                            if (!m.pending) m.about?.let { AboutLine(it, mine = m.role != "chief", onTeam = openTeam, onProject = onProject) }
                            val cardOpen = i == cardAt && m.answered == null // an answered message's buttons are gone (ADR 300)
                            ViewReplyScope(ViewChats.chiefId(chatId, index)) {
                                Message(shownNewestFirst[i], if (i == 0 && busy) activity else emptyList(), chips, waitingCards, lineSaysIt = stays, draft = if (i == 0) vm.draft else "",
                                    plan = m.plan?.takeIf { chat?.let { c -> PlanView.chiefId(c.id, m) } != planView?.id },
                                    onBuild = { scope.launch { sendFrom(PLAN_APPROVAL, approval) } },
                                    onDismiss = { vm.dismiss() },
                                    thumbs = if (Ratings.shows(m, features, index)) ({ Thumbs(Ratings.value(m.rating)) { vm.rate(index, it) } }) else null)
                            }
                            // The cards it names, under it, to answer here (ADR 252).
                            if (!m.pending && !m.failed && m.role in setOf("chief", "report")) NamedCards(app, "chief", namedHere["${messages.size - 1 - i}"])
                            // A mail draft (#415): its card under the reply, with its own buttons in place of the answer buttons.
                            val mail = MailCard.card(m)
                            if (mail != null) {
                                val bot = mail.botId?.let { botById[it] }
                                // A card whose action the server keeps taps its own route, never a message to the Chief (ADR 291).
                                val kept = MailCard.prepared(m, features)
                                MailDraftCard(mail, mail.bot ?: bot?.name, screen = bot?.computer == "linux",
                                    onBot = { bot?.let { onBot(it.id) } }, onScreen = { bot?.let { onScreen(it.id) } },
                                    prepared = kept, onTap = { yes -> vm.tapPrepared(index, yes) }) { text, key -> sendFrom(text, key) }
                            }
                            // A prepared action's card the server hands out as data (ADR 308): the answer to an invitation, with its own buttons.
                            val dataCard = MailCard.dataCard(m, features)
                            if (dataCard != null) PreparedDataCard(dataCard, onTap = { answer -> vm.tapPrepared(index, answer) })
                            // The "Remember these" card of a get-to-know-me look (ADR 290): under the message, above its answer buttons, which stay.
                            val facts = FactsCard.card(m, features)
                            if (facts != null) FactsCardView(facts, onAnswer = { keep -> vm.answerFacts(index, keep) }, onError = { e -> scope.launch { snack.showError(e.message ?: tr("Couldn't save")) } })
                            if (cardOpen && !busy && mail == null) {
                                Choices(m.choices, m.yes, CHIEF_COLOR, putaway = if (hasChoicesDismiss(features) && chatId != null) Putaway(QuickAnswers.chiefKey(chatId.orEmpty(), index), m.choicesDismissed) { app.api.value?.dismissChiefChoices(chatId.orEmpty(), index, it) ?: throw ApiException(NOT_CONNECTED) } else null, sendKey = m.answerKey) { text, key -> sendFrom(text, key) }
                                Questions(m.questions, m.questionChoices, of = dev.botdot.app.data.chiefQuestionsOf(chatId.orEmpty(), m.at)) { text, key -> sendFrom(text, key) }
                            }
                        }
                    }
                }
                ToLatestButton(listState, chatId, messages.lastOrNull()?.let { "${first + messages.size}:${it.text.length}" }, pad.calculateBottomPadding()) { BotFigure(CHIEF_COLOR, "idle", 20, FigureDef.CHIEF) }
            }
        }
    }
}

@Composable
private fun Message(m: ChiefMessage, activity: List<String>, chips: List<Pair<CharSequence, (() -> Unit)?>>, waitingCards: Set<String>, lineSaysIt: Boolean, draft: String = "", plan: dev.botdot.app.data.Plan? = null, onBuild: () -> Unit, onDismiss: () -> Unit, thumbs: (@Composable () -> Unit)? = null) {
    val p = LocalPaper.current
    val update = if (m.pending) null else m.update // a project update with its data: one card of the block kit (#1755); an older server's has only its text
    val version = if (m.pending || update != null) null else m.versionUpdate // the note of a new version with its data: one card (#1759); an older server's has only its text
    when {
        update != null -> TheirBubble(shortTime(m.endedAt ?: m.at), copyText = m.text, plain = true) { ProjectUpdateCardUi(update, m.projectUpdate.orEmpty()) }
        version != null -> TheirBubble(shortTime(m.endedAt ?: m.at), copyText = m.text, plain = true) { VersionUpdateCardUi(version, waitingCards) }
        m.role == "user" -> MyBubble(m.text, m.attachments, about = m.card)
        m.role == "suggestion" -> Suggestion(m, onBuild, onDismiss)
        m.role == "report" -> Report(m)
        // A reply still being written: the working line under the chat says it ([lineSaysIt]), and only what it
        // did so far stands here, with its draft from a server that sends one (ReplyDraft), growing in the reply's
        // place. Against a botdot from before `message-waits`, its bubble as it was.
        m.pending && draft.isNotEmpty() -> TheirBubble(chips = chips) { MarkdownText(draftSource(draft), copy = false, draft = true) }
        m.pending -> if (lineSaysIt) { if (chips.isNotEmpty()) ActionChips(chips) } else Column(verticalArrangement = Arrangement.spacedBy(Space.s8)) {
            Working(activity.lastOrNull()?.let { "$it…" } ?: tr("Thinking…"), activity)
            if (chips.isNotEmpty()) ActionChips(chips)
        }
        else -> {
            val drawn = chiefReply(m)
            val error = drawn.error
            val files = drawn.files
            when {
                // Nothing to show: no bubble, and no words of the app's own. What it did still shows.
                drawn.text == null && error == null && files.isEmpty() -> if (chips.isNotEmpty()) ActionChips(chips)
                // Files alone: a bubble that holds them, as a bot's message without text. No time under it, as on the web page.
                drawn.text == null && error == null -> TheirBubble(chips = chips) { BotFilesRow(files, top = 0.dp) }
                drawn.text == null -> TheirBubble(shortTime(m.endedAt ?: m.at), error = true, copyText = error, chips = chips) {
                    Column {
                        Text(error.orEmpty(), color = p.text)
                        BotFilesRow(files)
                        PlanFold(plan)
                    }
                }
                else -> TheirBubble(shortTime(m.endedAt ?: m.at), copyText = drawn.text, chips = chips, footerEnd = thumbs) {
                    Column {
                        MarkdownText(drawn.text, tables = error == null) // a reply that failed keeps its table, as on the web page
                        if (error == null) OpenAsDocument(drawn.text, LocalChiefName.current)
                        BotFilesRow(files)
                        PageChips(dev.botdot.app.data.Pages.CHIEF, m.pages, LocalChiefName.current) // the pages it saved (#384)
                        m.botPages.forEach { (botId, pages) -> PageChips(botId, pages, pages.first().bot) } // the pages its bots saved for it
                        // A reply that failed after writing: its problem, in a block of its own under the text.
                        if (error != null) MarkdownText(error, color = p.warnText,
                            modifier = Modifier.padding(top = Space.s8).fillMaxWidth().clip(Radius.card).background(p.warnSoft).padding(horizontal = Space.s12, vertical = Space.s8))
                        PlanFold(plan) // the steps of its work, folded under it
                    }
                }
            }
        }
    }
}

/**
 * What a Chief reply's bubble shows: its text, the problem of a reply that failed or was stopped (each null when
 * there is none), and the files of the bot's result it is about (none for any other reply).
 */
internal class ChiefReply(val text: String?, val error: String?, val files: List<Attachment> = emptyList())

/**
 * How a Chief reply is drawn (docs/api.md: `error` also comes beside `text`). Both: the text, and the problem in its
 * own block under it. The problem alone: the problem bubble. Neither: nothing, and the app writes no "Done.".
 * Its `files` (docs/api.md, A late result) are drawn in the bubble as under a bot's own message: under the text and
 * above the problem, and alone in a bubble when the reply has no words. A reply still being written shows none.
 */
internal fun chiefReply(m: ChiefMessage) = ChiefReply(m.text.takeIf { it.isNotBlank() }, m.error?.takeIf { it.isNotBlank() }, if (m.pending) emptyList() else m.files.orEmpty())

/** 👍 and 👎 after the time of an unasked message: outlines, the one the owner tapped filled in the Chief's colour. */
@Composable
private fun Thumbs(rating: String?, onTap: (String) -> Unit) {
    val p = LocalPaper.current
    val chief = parseColor(CHIEF_COLOR, p.muted)
    Row {
        for ((value, label) in listOf(Ratings.UP to tr("More like this"), Ratings.DOWN to tr("Less like this"))) {
            val on = rating == value
            val icon = when (value) {
                Ratings.UP -> if (on) Icons.Filled.ThumbUp else Icons.Outlined.ThumbUpOutline
                else -> if (on) Icons.Filled.ThumbDown else Icons.Outlined.ThumbDownOutline
            }
            // An icon button: a touch target of 48 dp around a small icon, read out with its label and whether it is on.
            IconButton(onClick = { onTap(value) }, modifier = Modifier.semantics { selected = on }) {
                Icon(icon, contentDescription = label, tint = if (on) chief else p.faint, modifier = Modifier.size(16.dp))
            }
        }
    }
}

/** "Message from Fleet Doctor": the words, then the bot with its small mark. */
/**
 * What a message is about (ADR 223): the team in its colour, the project before it where the server names one. With a
 * project and no team (ADR 260) its name in its colour: a tap opens the project.
 */
@Composable
internal fun AboutLine(about: dev.botdot.app.data.MessageAbout, mine: Boolean, onTeam: (String) -> Unit, onProject: (String) -> Unit = {}) {
    val p = LocalPaper.current
    val team = about.team?.takeIf { it.name.isNotBlank() }
    val only = if (team == null) about.project?.takeIf { it.name.isNotBlank() } else null
    if (team == null && only == null) return
    val c = parseColor(team?.color ?: only?.color, p.muted)
    Row(Modifier.fillMaxWidth(), horizontalArrangement = if (mine) Arrangement.End else Arrangement.Start) {
        Row(Modifier.clip(Radius.card).clickable { if (team != null) onTeam(team.id) else if (only != null) onProject(only.id) }.padding(horizontal = Space.s4, vertical = 2.dp),
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            androidx.compose.foundation.layout.Box(Modifier.size(14.dp).clip(androidx.compose.foundation.shape.RoundedCornerShape(4.dp)).background(c))
            about.project?.takeIf { team != null }?.name?.takeIf { it.isNotBlank() }?.let {
                Text(it, color = p.muted, fontSize = Type.s12, maxLines = 1, overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false))
                Text("›", color = p.faint, fontSize = Type.s12)
            }
            Text(team?.name ?: only?.name.orEmpty(), color = c, fontSize = Type.s12, fontWeight = androidx.compose.ui.text.font.FontWeight.SemiBold, maxLines = 1, overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis)
        }
    }
}

@Composable
private fun FromLine(words: String, from: dev.botdot.app.data.BotRef?) {
    val w = LocalMentions.current
    val line = androidx.compose.ui.text.buildAnnotatedString {
        append("$words ")
        if (from != null) bot(named(w?.bot(from.id), from.name, from.color)) else append(tr("a bot"))
    }
    FigureText(line, color = LocalPaper.current.muted, fontSize = Type.s14, modifier = Modifier.padding(horizontal = Space.s8))
}

/** A bot's suggestion for the Chief: nothing happens until you tap Approve (or answer in your own words). */
@Composable
private fun Suggestion(m: ChiefMessage, onBuild: () -> Unit, onDismiss: () -> Unit) {
    val p = LocalPaper.current
    val shape = Radius.mine
    Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(Space.s8)) {
        FromLine(tr("Suggestion from"), m.from)
        Column(Modifier.padding(start = Space.s32).raised(shape).holdToCopy(m.text).padding(horizontal = Space.s16, vertical = Space.s12)) {
            MarkdownText(m.text, tables = true)
        }
        when (m.status) {
            "pending" -> Row(horizontalArrangement = Arrangement.spacedBy(Space.s8)) {
                SecondaryButton(onClick = onDismiss) { Text(tr("Decline"), color = p.text) }
                Button(onClick = onBuild, colors = ButtonDefaults.buttonColors(containerColor = p.ink, contentColor = p.inkText)) { Text(tr("Approve")) }
            }
            "dismissed" -> Text(tr("You declined it"), color = p.muted, fontSize = Type.s14, modifier = Modifier.padding(horizontal = Space.s8))
        }
    }
}

/** A bot the Chief handed a task, with its final reply once the teammates it asked had answered. */
@Composable
private fun Report(m: ChiefMessage) {
    val p = LocalPaper.current
    val shape = Radius.mine
    Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(Space.s8)) {
        FromLine(tr("Message from"), m.from)
        // A task it didn't finish (`error: true`) is drawn like a failed reply; its text says why.
        Column(Modifier.padding(start = Space.s32).then(if (m.failed) Modifier.clip(shape).background(p.errSoft) else Modifier.raised(shape)).holdToCopy(m.text).padding(horizontal = Space.s16, vertical = Space.s12)) {
            if (m.text.isNotBlank()) MarkdownText(m.text, tables = !m.failed) // a file it sent while working has no text
            if (!m.failed) OpenAsDocument(m.text, m.from?.name.orEmpty())
            BotFilesRow(m.files, top = if (m.text.isNotBlank()) 8.dp else 0.dp)
        }
    }
}

/**
 * The Chief's earlier chats as chips under its header (`public/chief.js`, `renderRecentChats`): the title, ellipsized,
 * and its short time, a round mark before the title while the chat has new replies. On a phone's width the row scrolls
 * sideways and drops the times. No chat to show, no row.
 */
@Composable
private fun RecentChatsRow(chats: List<ChiefChatSummary>, onOpen: (String) -> Unit) {
    if (chats.isEmpty()) return
    val p = LocalPaper.current
    androidx.compose.foundation.layout.BoxWithConstraints(Modifier.fillMaxWidth()) {
        val phone = maxWidth < 640.dp
        Row(
            Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(start = Space.s16, end = Space.s16, bottom = Space.s12),
            horizontalArrangement = Arrangement.spacedBy(Space.s8),
        ) {
            for (c in chats) {
                val marked = RecentChats.marked(c)
                val said = if (marked) tr("New reply") + ", " + c.title else c.title
                Row(
                    Modifier.widthIn(max = if (phone) 160.dp else 220.dp).raised(Radius.pill, p.raise2)
                        .clickable(onClickLabel = c.title, role = Role.Button) { onOpen(c.id) }
                        .semantics(mergeDescendants = true) { contentDescription = said }
                        .padding(horizontal = Space.s12, vertical = Space.s4),
                    horizontalArrangement = Arrangement.spacedBy(Space.s8),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    if (marked) Box(Modifier.size(7.dp).clip(CircleShape).background(p.text))
                    Text(c.title, color = p.muted, fontSize = Type.s12, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false))
                    if (!phone) Text(shortTime(c.updatedAt), color = p.faint, fontSize = Type.s12, maxLines = 1)
                }
            }
        }
    }
}
