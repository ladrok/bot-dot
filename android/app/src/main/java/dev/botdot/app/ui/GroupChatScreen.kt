package dev.botdot.app.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.viewmodel.compose.viewModel
import dev.botdot.app.BotDotApp
import dev.botdot.app.answerview.ViewChats
import dev.botdot.app.data.ApiException
import dev.botdot.app.data.AskedBot
import dev.botdot.app.data.Attachment
import dev.botdot.app.data.Bot
import dev.botdot.app.data.CHIEF_COLOR
import dev.botdot.app.data.DocumentView
import dev.botdot.app.data.Ended
import dev.botdot.app.data.FigureDef
import dev.botdot.app.data.GroupChat
import dev.botdot.app.data.GroupDraftView
import dev.botdot.app.data.GroupItem
import dev.botdot.app.data.GroupMessage
import dev.botdot.app.data.GroupQuestion
import dev.botdot.app.data.GroupTurnView
import dev.botdot.app.data.GroupWaitingView
import dev.botdot.app.data.GroupWorking
import dev.botdot.app.data.Groups
import dev.botdot.app.data.LearnedChips
import dev.botdot.app.data.MEMORY_CHIPS
import dev.botdot.app.data.Mentions
import dev.botdot.app.data.NOT_CONNECTED
import dev.botdot.app.data.PlanView
import dev.botdot.app.data.ReplyDraft
import dev.botdot.app.data.Run
import dev.botdot.app.data.RunSteps
import dev.botdot.app.data.SentMessage
import dev.botdot.app.data.announces
import dev.botdot.app.data.canStopHere
import dev.botdot.app.data.endedWords
import dev.botdot.app.data.groupKey
import dev.botdot.app.data.hasChoicesDismiss
import dev.botdot.app.data.hasGroupAll
import dev.botdot.app.data.hasGroupAllAnywhere
import dev.botdot.app.data.lineWith
import dev.botdot.app.data.replyText
import dev.botdot.app.data.tr
import dev.botdot.app.data.trn
import dev.botdot.app.markdown.chatOnWeb
import dev.botdot.app.markdown.productCardsShown
import dev.botdot.app.markdown.sitesShown
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.async
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.merge
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull

/**
 * A group's chat on screen, kept while it is open (and while the phone turns): the shared [GroupChat] has the owner's
 * messages and the members' replies, who works and what they write, the open question, the stopped line and every rule of
 * sending, steering, taking back and stopping (ADR 375), and this reads its [state] for the screen. What is its own is
 * the files attached in the message box, which are Android's.
 */
class GroupChatModel(private val app: BotDotApp, val groupId: String) : ViewModel() {
    // The app's scope, not the screen's: a send, a Take back or a Stop goes on when the chat is left.
    private val chat = GroupChat(app.scope, { app.api.value }, app.store, app.feed.events, groupId)
    private val own = MutableSharedFlow<String>(extraBufferCapacity = 8)
    /** Something to say at the bottom of the screen ("Couldn't load"). */
    val notes: Flow<String> = merge(chat.notices, own)

    /** A file is uploaded to the group, where no bot reads it: each member with a turn on the message is handed a copy. */
    val files = PendingFiles(viewModelScope, app, { app.api.value }, { groupKey(groupId) }) { own.tryEmit(it) }

    /** The chat as the shared [GroupChat] says it. Each part below changes the screen only when it changes itself. */
    var state by mutableStateOf(chat.state.value)
        private set
    /** Everything the chat holds, oldest first; those of [waiting] too. */
    val rows: List<GroupItem> by derivedStateOf { state.items }
    /** The messages that wait whole, at the end of the chat: with "Take back", and "Steer" while a busy member can be steered to. */
    val waiting: List<GroupWaitingView> by derivedStateOf { state.waiting }
    /** The members at work, one line each in the order they started. */
    val turns: List<GroupTurnView> by derivedStateOf { state.turns }
    /** The replies of the turns at work as they are written (ReplyDraft): under the replies. */
    val drafts: List<GroupDraftView> by derivedStateOf { state.drafts }
    /** The plan of a member at work, above the message box (docs/api.md, "The plan"). */
    val plan: Pair<GroupWorking, PlanView>? by derivedStateOf { state.planOf }
    /** Who is next: the members whose turn has not come. */
    val next: List<Bot> by derivedStateOf { state.next }
    /** The run whose reply asks the group's open question: the answer buttons stand under it. */
    val asking: String? by derivedStateOf { state.asking }
    /** The line that the group stopped at the limit of replies, or null. */
    val limit: String? by derivedStateOf { state.limit }
    val loaded: Boolean by derivedStateOf { state.loaded }
    /** The reply the "New" line is drawn above: the server's first new reply when the chat came on screen. Kept until the chat is left. */
    val newFirst: String? by derivedStateOf { state.newFirst }
    /** The owner's message on its way, until the answer or the feed has put the server's in the chat. */
    val sent: SentMessage? by derivedStateOf { state.sent }

    /** What its message box is told about a send: under way, failed and why, the message to take back. */
    val outbox get() = chat.outbox

    init {
        chat.drawn(false) // until the screen draws it
        viewModelScope.launch { chat.state.collect { state = it } }
        // Nothing is asked before the app is connected.
        viewModelScope.launch { app.api.filterNotNull().first(); chat.start() }
    }

    override fun onCleared() = chat.stop()

    /** The chat is on screen, or stands under another one: only then are its replies followed as they are written. */
    fun drawn(on: Boolean) = chat.drawn(on)

    /** As [BotChatModel.arrive]: where the server says the group's new replies begin now, asked before the chat is reported as read. */
    suspend fun arrive(): Boolean = chat.arrive()

    /** The chat was left: its line goes. */
    fun leave() = chat.clearNew()

    /** Waits for the chat, and brings in the reply the line is at: one from while the app was away, or one further back. */
    suspend fun reachNew(): Boolean = chat.reachNew()

    /** Waits for the chat, and brings in the reply of run [id] (a search match, a question in Needs you). True when it is there. */
    suspend fun reach(id: String): Boolean = chat.goTo(id)

    /** The page before the oldest item held (the chat was scrolled up). */
    fun loadOlder() = chat.loadOlder()

    /**
     * The owner writes in the group: one message, and the server gives the turns. True once it went. [box]: it came
     * from the message box, and goes back there when it failed. As [BotChatModel.send], the request outlives the screen.
     */
    fun send(text: String, attachments: List<Attachment>, box: Boolean = true, key: String? = null): Deferred<Boolean> =
        // Begun in the tap itself: the message is in the chat before anything else is drawn.
        app.scope.async(start = CoroutineStart.UNDISPATCHED) { chat.submit(text, attachments, box, key) }

    /** "Take back" on a message none of whose turns has started, and "Steer" on one that waits (ADR 253). */
    fun takeBack(m: GroupMessage) = chat.takeBack(m)
    fun steer(m: GroupMessage) = chat.steer(m)

    /** "Stop all", and Stop on one member's working line. */
    fun stopAll() = chat.stopAll()
    fun stopMember(runId: String) = chat.stopMember(runId)

    /** "Go on" and "Stop here" on the stopped line. */
    fun goOn() = chat.goOn()
    fun stopHere() = chat.stopHere()
}

/**
 * A group's chat: the owner's messages and every reply under its bot's name, in the bot's colour, with its head
 * beside it. Under the chat stands one line per working member and one "Stop all", under them the small heads of
 * the members whose turn has not come, the line that the group stopped at the limit with "Go on", the messages that
 * wait for a busy member with "Take back", and the cards asked in the group. The title opens the group's settings.
 */
@Composable
fun GroupChatScreen(app: BotDotApp, groupId: String, onSettings: () -> Unit, onNeeds: () -> Unit, onSignIn: () -> Unit = {}, onChangeProvider: () -> Unit = {}, onBack: () -> Unit) {
    val p = LocalPaper.current
    val scope = rememberCoroutineScope()
    val snack = remember { SnackbarHostState() }
    val vm: GroupChatModel = viewModel(key = groupKey(groupId)) { GroupChatModel(app, groupId) }
    val botsNow by app.store.bots.value.collectAsState()
    val bots = botsNow.orEmpty()
    val groupsNow by app.store.groups.value.collectAsState()
    val group = remember(groupsNow, groupId) { groupsNow?.firstOrNull { it.id == groupId } }
    val members = remember(group, botsNow) { group?.let { Groups.members(it, bots) }.orEmpty() }
    val server by app.store.version.value.collectAsState()
    val features = server?.features
    val signedOut by app.store.claude.signedOut.collectAsState()
    val backAt by app.store.claude.backAt.collectAsState()
    val backAtName by app.store.claude.backAtName.collectAsState()
    val heldLines by app.store.claude.held.collectAsState()
    val listState = rememberLazyListState()
    val chatKey = groupKey(groupId)
    // The plan of a member at work, above the message box (docs/api.md, "The plan"), folded as the owner left it here.
    var planFolded by remember(groupId) { mutableStateOf(app.plans.folded(chatKey)) }
    val groupPlan = vm.plan

    LaunchedEffect(vm) { vm.notes.collect { scope.launch { snack.showSnackbar(it) } } }
    // Deleted, here or in another app: there is no chat to show. The list is read once more first: a group made a
    // moment ago, opened from its notification, may not be in the list the app holds.
    LaunchedEffect(groupsNow != null, group == null) {
        if (groupsNow == null || group != null) return@LaunchedEffect
        app.store.groups.refresh()
        // A read that failed says nothing of the group: the chat stays.
        if (app.store.groups.error.value == null && app.store.groups.value.value?.none { it.id == groupId } == true) onBack()
    }
    // Near the top (the list is upside down: near its end): the page before.
    LaunchedEffect(listState) {
        snapshotFlow { listState.layoutInfo.let { (it.visibleItemsInfo.lastOrNull()?.index ?: 0) >= it.totalItemsCount - 4 } }
            .collect { near -> if (near) vm.loadOlder() }
    }
    DisposableEffect(vm) { vm.drawn(true); onDispose { vm.drawn(false) } } // its turns' drafts, while the chat is on screen
    DisposableEffect(groupId) {
        app.notifier.visibleChat = chatKey
        onDispose { if (app.notifier.visibleChat == chatKey) app.notifier.visibleChat = null }
    }
    // The messages that wait whole stand at the end of the chat; the rest in their place, newest first for the list.
    val waiting = vm.waiting
    // The members' replies a team's answer folds (ADR 201) stand under one row, open while the owner keeps it open.
    val openFolds = remember(groupId) { mutableStateMapOf<String, Boolean>() }
    val shown by remember(vm) { derivedStateOf {
        val apart = vm.waiting.mapTo(HashSet()) { it.message.id }
        Groups.shown(vm.rows.filterNot { it is GroupItem.Message && it.id in apart }, openFolds.keys.toSet()).asReversed()
    } }
    // The head on the button to the newest message (ToLatestButton): the member whose reply is newest.
    @Composable fun newestHead() {
        val r = shown.firstNotNullOfOrNull { (it as? GroupItem.Reply)?.run } ?: return
        BotFigure(memberColor(bots, r.botId, r.botColor), "idle", 20, bots.firstOrNull { it.id == r.botId }?.outfit)
    }
    val namedHere by remember { derivedStateOf { newestNames(vm.rows.filterIsInstance<GroupItem.Reply>().map { it.run.id to it.run.cards.takeIf { _ -> it.run.status == "success" } }) } }
    // From a search match, a question in Needs you or a tapped notification: go to that reply (older pages until it is
    // there), open the fold it is in and mark it for a moment, as a tap on the question an answer quotes does.
    var marked by remember { mutableStateOf<String?>(null) }
    val jump = app.jump
    LaunchedEffect(vm.loaded, jump) {
        val j = jump?.takeIf { vm.loaded && it.group?.id == groupId } ?: return@LaunchedEffect
        try {
            val runId = j.runId ?: return@LaunchedEffect
            if (!vm.reach(runId)) return@LaunchedEffect
            Groups.folded(vm.rows)[runId]?.let { openFolds[it] = true }
            val at = withTimeoutOrNull(1_000) { snapshotFlow { shown.indexOfFirst { (it as? GroupItem)?.id == runId } }.first { it >= 0 } } ?: return@LaunchedEffect
            listState.scrollToItem(1 + at) // below it: what the chat ends with
            marked = runId
            delay(1400)
            marked = null
        } finally {
            if (app.jump === j) app.jump = null
        }
    }
    // New replies: the "New" line above the first of them, and the report that reads the group in every app.
    NewReplies(app, chatKey, group?.unread ?: 0, arrive = { vm.arrive() }, leave = { vm.leave() }) {
        if (app.jump != null || !vm.reachNew()) return@NewReplies // a message the chat goes to is where it opens
        listState.showFromTop {
            val i = shown.indexOfFirst { (it as? GroupItem)?.id == vm.newFirst }
            (1 + i).takeIf { i >= 0 && listState.layoutInfo.totalItemsCount == 1 + shown.size }
        }
    }

    // A reply arrives, visibly: which of them are new in this open chat, told on every draw (Arrivals). A reply is
    // told by its turn's id; the owner's message arrives on Send, and not again as the server's.
    val arrivals = remember { Arrivals() }
    val onItsWay = vm.sent
    arrivals.draw(chatKey, vm.loaded, groupReplyIds(vm.rows), onItsWay?.key)
    val sentArrives = Modifier.arrives(arrivals, onItsWay?.let { Arrivals.sent(it.key) })

    suspend fun sendFrom(text: String, key: String): Boolean = vm.send(text, emptyList(), box = false, key = key).await()
    // The inputs and buttons of an answer view send through the same function, as the owner's own message (ADR 265): a busy member shows it as waiting.
    val sendView by rememberUpdatedState<suspend (String, String) -> Boolean> { t, k -> sendFrom(t, k) }
    val viewLater = listOfNotNull(vm.sent?.text)
    val viewChat = remember(vm.rows, viewLater) { ViewChat(ViewChats.group(vm.rows, viewLater)) { t, k -> sendView(t, k) } }

    // Typing "@" in a group suggests its members, and "@all" first at the start of a message (#124); a member named in
    // the owner's message is drawn as a mention.
    val all = hasGroupAll(features)
    val allAnywhere = hasGroupAllAnywhere(features)
    val (mentionPages, mentionTiles) = rememberMentionables(app) // a page or a tile, named for every turn (#473)
    val mentionProjects = rememberProjectMentions(app) // a project, named for every turn (#700)
    val mentions = remember(members, chatKey, all, allAnywhere, mentionPages, mentionTiles, mentionProjects) { Mentions.World(chatKey, members, emptyList(), all, pages = mentionPages, tiles = mentionTiles, projects = mentionProjects, allAnywhere = allAnywhere) }
    // Text selected in a message is quoted into this chat's message box (QuoteUi.kt).
    // Where this chat opens on the web page, for the link under a diagram (Markdown.kt).
    val api by app.api.collectAsState()
    // A file you sent in this group opens in the viewer (#268).
    val ownFiles = remember(groupId, server?.features) { { f: Attachment -> DocumentView.ownGroupFile(f, groupId, server?.features)?.src } }
    val here = remember(groupId) { ChatHere("group/$groupId") }
    LaunchedEffect(here.asked) { if (here.asked > 0) listState.scrollToItem(0) } // Reply on a row of this chat: the newest message
    CompositionLocalProvider(LocalChatHere provides here, LocalMentions provides mentions, LocalQuoteSource provides group?.name, LocalQuote provides remember(chatKey) { QuoteBox() }, LocalChatOnWeb provides api?.let { chatOnWeb(it.baseUrl, "group", groupId) }, LocalOwnFiles provides ownFiles, LocalSiteIcons provides sitesShown(features), LocalProductCards provides productCardsShown(features), LocalAnswerViews provides rememberAnswerViews(features), LocalViewChat provides viewChat, LocalBotLinks provides rememberBotLinks(app)) {
        Scaffold(
            containerColor = p.bg,
            snackbarHost = { BotSnackbarHost(snack) },
            topBar = {
                // A team's chat (#697, #705) follows its team in Projects: its faces in a row, the lead first, how many
                // work, its colour on top. Its name opens its panel, as a group's does: its members and its notes.
                if (group?.team != null) Column {
                    Box(Modifier.fillMaxWidth().height(3.dp).background(parseColor(group.color, p.muted)))
                    val (n, at) = Groups.teamCount(group, bots)
                    ChatBar(null, "idle", group.name, onName = onSettings, onBack = onBack, nameLabel = group.name, picture = { TeamPicture(Groups.teamFaces(group, bots), group.lead, 26) })
                    // Under its name: how many bots, and how many work now.
                    Text(teamLine(n, at), color = p.muted, fontSize = Type.s12, maxLines = 1, modifier = Modifier.padding(start = 72.dp).offset(y = (-Space.s8)))
                }
                else ChatBar(null, "idle", group?.name.orEmpty(), onName = onSettings, onBack = onBack, nameLabel = tr("Its name and its members"), picture = { GroupPicture(members, 32) })
            },
            bottomBar = { Column {
                groupPlan?.let { (w, view) ->
                    val bot = bots.firstOrNull { it.id == w.botId }
                    PlanDock(view, bot?.color, bot?.name ?: tr("It"), planFolded, onFold = { planFolded = it; app.plans.setFolded(chatKey, it) }, onDismiss = {})
                }
                Composer(
                    placeholder = group?.name?.let { tr("Message {name}…", "name" to it) } ?: tr("Message the group…"),
                    files = vm.files,
                    busy = false, // a message to a group whose members work waits its turn: Send stays
                    outbox = vm.outbox,
                    onSend = { text, attachments -> vm.send(text, attachments) },
                    onStop = {},
                    onError = { scope.launch { snack.showError(it) } },
                    onSignIn = onSignIn.takeIf { signedOut },
                    backAt = backAt,
                    backAtName = backAtName,
                    held = heldLines,
                    onSignInHeld = onSignIn,
                    onChangeProvider = onChangeProvider,
                )
            } },
        ) { pad ->
            Box(Modifier.fillMaxSize()) {
                LazyColumn(
                    Modifier.fillMaxSize(),
                    state = listState,
                    reverseLayout = true, // newest at the bottom, and the list starts there
                    contentPadding = PaddingValues(start = Space.s16, end = Space.s16, top = pad.calculateTopPadding() + Space.s4, bottom = pad.calculateBottomPadding() + Space.s4),
                    verticalArrangement = Arrangement.spacedBy(Space.s12, Alignment.Bottom),
                ) {
                    // Last in the chat: the stopped line with "Go on", one line per member at work with one "Stop all", the
                    // messages that wait, and what the group waits for the owner's OK on.
                    item(key = "tail") {
                        Column {
                            // The replies being written, under the member's name, each in the bubble its reply will have.
                            vm.drafts.forEach { d -> androidx.compose.runtime.key(d.runId) { GroupDraft(d.text, d.bot, d.name, d.color) } }
                            vm.limit?.let { StoppedLine(it, onGoOn = { vm.goOn() }, onStopHere = if (canStopHere(features)) ({ vm.stopHere() }) else null) }
                            // The owner's message on its way: above one line "Working…" while no member works, which the
                            // members' own lines replace; under what waits already while some do.
                            val sent = vm.sent
                            if (sent != null && vm.turns.isEmpty()) { SentBubble(sent, above = true, sentArrives); StatusLine(lineWith("", sent), null, room = true) }
                            vm.turns.forEachIndexed { i, w ->
                                StatusLine(w.line, w.color, still = w.held,
                                    onStop = if (i == vm.turns.lastIndex) ({ vm.stopAll() }) else null, stopWord = tr("Stop all"),
                                    onStopOne = if (w.stops) ({ vm.stopMember(w.runId) }) else null, stopOneLabel = w.stopLabel)
                            }
                            // Who is next: the members whose turn has not come, also between two turns, when no line stands.
                            NextHeads(vm.next)
                            if (waiting.isNotEmpty()) Column(Modifier.fillMaxWidth().padding(top = Space.s8), verticalArrangement = Arrangement.spacedBy(Space.s4)) {
                                waiting.forEach { w ->
                                    val m = w.message
                                    androidx.compose.runtime.key(m.id) { WaitingMessage(m.text, m.attachments, w.words, onSteer = if (w.steerable) ({ vm.steer(m) }) else null) { vm.takeBack(m) } }
                                    w.noTurn.forEach { Text(it, color = p.faint, fontSize = Type.s12, modifier = Modifier.align(Alignment.End).padding(end = Space.s8)) }
                                }
                            }
                            if (sent != null && vm.turns.isNotEmpty()) SentBubble(sent, above = false, sentArrives)
                            ChatNeeds(app, chatKey, except = namedHere.values.flatten().toSet()) // what stands under a reply, not again here
                        }
                    }
                    if (vm.loaded && vm.rows.isEmpty() && vm.sent == null) item {
                        Column(Modifier.fillMaxWidth().padding(Space.s24), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(Space.s12)) {
                            GroupPicture(members, 72)
                            Text(group?.name.orEmpty(), color = p.text, style = MaterialTheme.typography.titleMedium)
                            Text(emptyGroupWords(members.map { it.name }), color = p.muted, textAlign = TextAlign.Center)
                        }
                    }
                    itemsIndexed(shown, key = { _, it -> (it as? GroupItem)?.id ?: (it as Groups.Fold).id }) { i, x ->
                        when (x) {
                            is Groups.Fold -> FoldRow(x, bots) { if (x.open) openFolds.remove(x.messageId) else openFolds[x.messageId] = true }
                            is GroupItem.Message -> Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.End) {
                                // The question it answers, unless right under it (shown is newest first): a tap goes to it.
                                Groups.questionAbove(x.message, shown.getOrNull(i + 1))?.let { q ->
                                    QuestionRow(q, bots) {
                                        Groups.folded(vm.rows)[q.runId]?.let { openFolds[it] = true }
                                        scope.launch {
                                            val at = withTimeoutOrNull(1_000) { snapshotFlow { shown.indexOfFirst { (it as? GroupItem)?.id == q.runId } }.first { it >= 0 } }
                                            if (at != null) listState.animateScrollToItem(1 + at)
                                        }
                                    }
                                }
                                if (x.message.byChief) ManagerMessage(x.message, bots.firstOrNull { it.id == x.message.asBot }) else MyBubble(x.message.text, x.message.attachments)
                                // Its first turns went, and it still waits for a busy member: for whom.
                                // Or it ended with no reply at all: who had nothing to add. It notifies nobody and is no reply.
                                waitsLine(x.message, bots).ifEmpty { silentLine(x.message, bots) }.let { if (it.isNotEmpty()) Text(it, color = p.faint, fontSize = Type.s12, modifier = Modifier.padding(top = Space.s4, end = Space.s8)) }
                                // And what it named that got no turn (a paused member, a bot outside the group): one faint line each, also when others replied (#2018).
                                x.message.noTurn?.lines().orEmpty().forEach { Text(it, color = p.faint, fontSize = Type.s12, modifier = Modifier.padding(top = Space.s4, end = Space.s8)) }
                            }
                            is GroupItem.Reply -> Column(Modifier.arrives(arrivals, x.id).background(markedFill(marked == x.id), Radius.small), verticalArrangement = Arrangement.spacedBy(Space.s8)) {
                                val bot = bots.firstOrNull { it.id == x.run.botId }
                                if (x.id == vm.newFirst) NewLine(memberColor(bots, x.run.botId, x.run.botColor))
                                // The answer buttons of the group's open question stand under the reply that asked: an
                                // answer is a message to the group, and the member that asked has the first turn.
                                ViewReplyScope(x.id) {
                                    // Its name opens its bot's chat while the bot is there (#2024), where the app can open one.
                                    val openChat = LocalOpenChat.current
                                    val onBot = replyNameOpens(bots, x.run.botId)?.let { id -> openChat?.let { open -> { open(id) } } }
                                    CompositionLocalProvider(LocalQuoteSource provides (bot?.name ?: x.run.botName)) {
                                        GroupReply(x.run, bot, features, onBot, asks = vm.asking == x.run.id, putaway = if (hasChoicesDismiss(features)) Putaway(x.run.id, x.run.choicesDismissed) { app.api.value?.dismissChoices(x.run.id, it) ?: throw ApiException(NOT_CONNECTED) } else null) { text, key -> sendFrom(text, key) }
                                    }
                                }
                                if (x.run.status == "success") NamedCards(app, chatKey, namedHere[x.run.id])
                                // Its hand-on gave no turn (a paused member, a bot outside the group, a writer that left): one faint line each.
                                x.noTurn?.lines().orEmpty().forEach { Text(it, color = p.faint, fontSize = Type.s12, modifier = Modifier.padding(start = Space.s8)) }
                            }
                        }
                    }
                }
                ToLatestButton(listState, groupId, shown.firstOrNull()?.let { (it as? GroupItem)?.id ?: (it as Groups.Fold).id }, pad.calculateBottomPadding()) { newestHead() }
            }
        }
    }
}

/** The fill of a reply the chat went to: it shows for a moment, then fades ([RunBlock] has the same for a bot's). */
@Composable
private fun markedFill(on: Boolean): androidx.compose.ui.graphics.Color =
    androidx.compose.animation.animateColorAsState(if (on) LocalPaper.current.sunk else androidx.compose.ui.graphics.Color.Transparent, label = "marked").value

/**
 * The row a team's answer folds its members' replies under (ADR 201): their small heads and names, and how many; a
 * tap opens or closes them.
 */
/** The question an owner's message answers ([Groups.questionAbove]), above it: the asker's head and the question. */
@Composable
private fun QuestionRow(q: GroupQuestion, bots: List<Bot>, onClick: () -> Unit) {
    val p = LocalPaper.current
    val b = bots.firstOrNull { it.id == q.botId }
    Row(Modifier.padding(bottom = Space.s4).clip(RoundedCornerShape(14.dp)).background(p.raise2).clickable(onClick = onClick)
        .padding(start = Space.s4, end = Space.s12, top = Space.s4, bottom = Space.s4),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Space.s8)) {
        SmallFigure(b?.color ?: memberColor(bots, q.botId), b?.outfit, 20.dp)
        Text(q.text, color = p.muted, fontSize = Type.s12, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

@Composable
private fun FoldRow(f: Groups.Fold, bots: List<Bot>, onToggle: () -> Unit) {
    val p = LocalPaper.current
    val who = f.runs.distinctBy { it.botId }
    Row(Modifier.padding(start = 34.dp).clip(RoundedCornerShape(8.dp)).clickable(onClick = onToggle).padding(horizontal = Space.s8, vertical = Space.s4),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Space.s4)) {
        Text(if (f.open) "\u25BE" else "\u25B8", color = p.muted, fontSize = Type.s12)
        who.forEach { r -> val b = bots.firstOrNull { it.id == r.botId }; SmallFigure(b?.color ?: r.botColor, b?.outfit, 14.dp) }
        Text("${namesList(who.map { r -> memberName(bots, r.botId).ifBlank { r.botName } })} · ${f.runs.size}", color = p.muted, fontSize = Type.s12)
    }
}

/**
 * The Project Manager's message in a team's chat (ADR 217): the Chief's head and name, on the bots' side, or the
 * project's lead's ([lead], ADR 227) when it wrote as that bot (web: groupMessageHTML).
 */
@Composable
private fun ManagerMessage(m: GroupMessage, lead: Bot?) {
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.Top) {
        Box(Modifier.padding(top = Space.s16)) { if (lead != null) BotFigure(lead.color, "idle", 28, lead.outfit) else BotFigure(CHIEF_COLOR, "idle", 28, FigureDef.CHIEF) }
        Spacer(Modifier.size(6.dp))
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(Space.s4)) {
            Text(lead?.name ?: LocalChiefName.current, color = parseColor(lead?.color ?: CHIEF_COLOR, LocalPaper.current.muted), fontSize = Type.s12, fontWeight = FontWeight.SemiBold, modifier = Modifier.padding(start = Space.s8))
            TheirBubble(shortTime(m.at), copyText = m.text) { MarkdownText(m.text, tables = true) }
        }
    }
}

/** A member's reply as it is written ([GroupDraftView]): its head and name, as [GroupReply] has them, and its draft in a bubble. */
@Composable
private fun GroupDraft(text: String, bot: Bot?, name: String, color: String?) {
    val p = LocalPaper.current
    Row(Modifier.fillMaxWidth().padding(bottom = Space.s12), verticalAlignment = Alignment.Top) {
        Box(Modifier.padding(top = Space.s16)) { BotFigure(color, "working", 28, bot?.outfit) }
        Spacer(Modifier.size(6.dp))
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(Space.s4)) {
            Text(name, color = parseColor(color, p.muted), fontSize = Type.s12, fontWeight = FontWeight.SemiBold, modifier = Modifier.padding(start = Space.s8))
            TheirBubble { MarkdownText(text, copy = false, draft = true) }
        }
    }
}

/**
 * The line that the group stopped at the limit of replies, in the owner's language and saying who is next, with "Go on"
 * and, quieter beside it, "Stop here", which ends the stopped line instead (#2022).
 */
@Composable
private fun StoppedLine(text: String, onGoOn: () -> Unit, onStopHere: (() -> Unit)?) {
    val p = LocalPaper.current
    Row(Modifier.fillMaxWidth().padding(vertical = Space.s8), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Space.s12)) {
        Text(text, color = p.muted, fontSize = Type.s14, lineHeight = Type.line20, modifier = Modifier.weight(1f).semantics { liveRegion = LiveRegionMode.Polite })
        SecondaryButton(onClick = onGoOn) { Text(tr("Go on"), color = p.text) }
        if (onStopHere != null) androidx.compose.material3.TextButton(onClick = onStopHere) { Text(tr("Stop here"), color = p.muted) }
    }
}

/**
 * Who is next in a group: the small heads of the members whose turn has not come, in their colours and hats, in the
 * order they will answer. They never move, and carry no words and no count: a screen reader is told their names.
 * Nothing when nobody is to come.
 */
@Composable
private fun NextHeads(heads: List<Bot>) {
    if (heads.isEmpty()) return
    val words = nextWords(heads.map { it.name })
    Row(Modifier.padding(start = Space.s4, top = Space.s8, bottom = Space.s8).semantics(mergeDescendants = true) { contentDescription = words },
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Space.s8)) {
        heads.forEach { SmallFigure(it.color, it.outfit, 16.dp) }
    }
}

/**
 * One reply in a group: its bot's head beside it and its bot's name above it, in the bot's colour. A reply that
 * failed, was stopped or was cut says so under the same name. [bot]: its member as it is now, null when it is gone:
 * the name and the colour are then the run's. [asks]: it is the group's open question, and has its answer buttons.
 */
@Composable
private fun GroupReply(r: Run, bot: Bot?, features: Collection<String>?, onBot: (() -> Unit)?, asks: Boolean, putaway: Putaway?, onAnswer: suspend (String, String) -> Boolean) {
    val p = LocalPaper.current
    val color = bot?.color ?: r.botColor ?: GONE_COLOR
    // Its turn's steps, as a run in a bot's own chat has them (StepLine): a failed and a stopped turn too. Folded, it says how long the turn took.
    val steps = RunSteps.shows(r)
    var stepsOpen by remember(r.id) { mutableStateOf(false) }
    val footer = groupReplyFooter(r, steps)
    val whole = announces(features, MEMORY_CHIPS)
    val text = replyText(r, asks) // a closed card's questions stand at the end of the reply
    val learned: List<Pair<CharSequence, (() -> Unit)?>> = LearnedChips.inGroup(r, features).map { it to null }
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.Top) {
        Box(Modifier.padding(top = Space.s16)) { BotFigure(color, if (r.status == "error") "failed" else "idle", 28, bot?.outfit) }
        Spacer(Modifier.size(6.dp))
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(Space.s4)) {
            val nameAt = if (onBot == null) Modifier else Modifier.clip(Radius.small).clickable(role = Role.Button, onClick = onBot)
            Text(bot?.name ?: r.botName.ifBlank { tr("A bot") }, color = parseColor(color, p.muted), fontSize = Type.s12, fontWeight = FontWeight.SemiBold, modifier = nameAt.padding(horizontal = Space.s8, vertical = Space.s4))
            if (steps) StepLine(r, null, r.steps?.count ?: 0, held = false, color = color, open = stepsOpen, onOpen = { stepsOpen = it })
            r.asked.orEmpty().filter { it.text.isNotBlank() }.forEach { AskedFold(it) }
            when (r.status) {
                "success" -> TheirBubble(footer, copyText = text, chips = learned, wholeChips = whole) {
                    // A path in its reply opens in the viewer (#251), from its own folder or the computer.
                    CompositionLocalProvider(LocalPathActions provides rememberPathActions(r.botId, bot?.name ?: r.botName), LocalProductSaver provides r.botId) {
                        Column { MarkdownText(text.ifBlank { if (r.files.isNullOrEmpty()) tr("Done.") else "" }, tables = true); OpenAsDocument(text, bot?.name ?: r.botName); BotFilesRow(r.files); PlanFold(r.plan) }
                    }
                }
                else -> when (val ended = endedWords(r, features)) {
                    is Ended.Stopped -> TheirBubble(footer, chips = learned, wholeChips = whole) { Text(ended.text, color = p.muted) }
                    is Ended.Problem -> TheirBubble(footer, error = true, copyText = r.error?.ifBlank { null } ?: ended.text, chips = learned, wholeChips = whole) {
                        Text(ended.text, color = p.text, style = MaterialTheme.typography.bodyLarge)
                    }
                }
            }
            RunScreenshots(r)
            if (asks && r.status == "success") {
                Choices(r.choices, r.yes, color, putaway, onPick = onAnswer)
                Questions(r.questions, r.questionChoices, of = r.id, onSend = onAnswer)
            }
        }
    }
}

/**
 * A bot outside the group this turn asked (ADR 219): one folded line, "Asked Mail Steward" with its small head and the
 * first words of its answer, that opens to the question and the answer. An ask with no answer yet opens to its question.
 */
@Composable
private fun AskedFold(a: AskedBot) {
    val p = LocalPaper.current
    var open by remember(a.id, a.at) { mutableStateOf(false) }
    val who = named(LocalMentions.current?.bot(a.id), a.name, a.color)
    val line = androidx.compose.ui.text.buildAnnotatedString {
        append(tr("Asked") + " ")
        bot(who)
        append(if (open) " ⌄" else " ›")
        val peek = foldPeek(a.reply ?: a.text)
        if (!open && peek.isNotEmpty()) pushStyle(androidx.compose.ui.text.SpanStyle(color = p.faint)).also { append("  $peek"); pop() }
    }
    Column(verticalArrangement = Arrangement.spacedBy(Space.s8)) {
        FigureText(line, color = p.muted, fontSize = Type.s14, maxLines = 1,
            modifier = Modifier.clip(Radius.small).clickable { open = !open }.padding(horizontal = Space.s8, vertical = Space.s4))
        Unfold(open) { Column(verticalArrangement = Arrangement.spacedBy(Space.s8)) {
            Column(Modifier.raised(Radius.mine).padding(horizontal = Space.s16, vertical = Space.s12)) { MarkdownText(a.text) }
            a.reply?.takeIf { it.isNotBlank() }?.let { reply ->
                Column(Modifier.raised(Radius.mine).padding(horizontal = Space.s16, vertical = Space.s12), verticalArrangement = Arrangement.spacedBy(Space.s4)) {
                    FigureText(androidx.compose.ui.text.buildAnnotatedString { bot(who) }, color = p.muted, fontSize = Type.s12, maxLines = 1)
                    MarkdownText(reply, tables = true)
                }
            }
        } }
    }
}

/** Under a team chat's name (#697): how many bots, and how many of them work now. */
internal fun teamLine(n: Int, working: Int): String {
    val bots = trn(n, "{n} bot", "{n} bots")
    return if (working > 0) bots + " · " + trn(working, "{n} working", "{n} working") else bots
}
