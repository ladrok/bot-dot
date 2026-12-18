package dev.botdot.app.ui

import dev.botdot.app.data.ListWidth
import dev.botdot.app.data.Keypad
import dev.botdot.app.data.without
import dev.botdot.app.data.CHIEF_COLOR
import dev.botdot.app.data.botAsks
import dev.botdot.app.data.botSub
import dev.botdot.app.data.ListLayout
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.background
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Feedback as FeedbackIcon
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material.icons.outlined.Business
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalFocusManager
import android.content.res.Configuration
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import dev.botdot.app.data.plainText
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.botdot.app.BotDotApp
import dev.botdot.app.data.Bot
import dev.botdot.app.data.BotRef
import dev.botdot.app.data.ApiException
import dev.botdot.app.data.ChatHit
import dev.botdot.app.data.Feedback
import dev.botdot.app.data.FigureDef
import dev.botdot.app.data.Group
import dev.botdot.app.data.GroupRef
import dev.botdot.app.data.Groups
import dev.botdot.app.data.OpeningLine
import dev.botdot.app.data.Run
import dev.botdot.app.data.WhatsNew
import dev.botdot.app.data.homeQuestion
import dev.botdot.app.data.questionChat
import dev.botdot.app.data.hasPinsShared
import dev.botdot.app.data.jobWaits
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import kotlinx.coroutines.delay
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import dev.botdot.app.data.tr
import dev.botdot.app.data.Feed
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonObject
import sh.calvin.reorderable.ReorderableCollectionItemScope
import sh.calvin.reorderable.ReorderableItem
import sh.calvin.reorderable.rememberReorderableLazyListState

private const val PINS = ListLayout.PINS // the big figures on top (the Chief, the bots and groups you pinned): drag a row above them to pin it
private const val CHIEF = CHIEF_ROW

/**
 * The contact list: the Chief and the bots and groups you pinned as big figures on top (in your order), then the
 * rest, by category: a category's bots, then its groups.
 * [active]: whose chat is open beside the list ("chief", a bot's id or a group's row, "group:<id>"), on a screen wide enough for both.
 * [panel]: from 840 dp (ADR 283) the list of a list and one main panel: the Board, the Chief and Needs you, then the pages of
 * [Keypad.pages] as rows with their status lines ([PanelList]); the search shows what it finds in their place. [keys]: the
 * hardware keyboard's presses for it (the digits, Esc, Ctrl+K). [onHome]: the Board row, which opens Home in the main panel.
 * [sections]: on a phone, the same pages one under the other as sections of keys ([KeypadSections]) under Needs you
 * and the Board, over the Chief's message box; the search shows what it finds in their place.
 * [spaces] (#840): the title switches spaces while there are projects; [railed]: the rail beside it holds the logo,
 * search and settings instead ([searchAsk] counts its search presses).
 */
@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
internal fun HomeScreen(app: BotDotApp, modifier: Modifier = Modifier, active: String? = null, onBot: (String) -> Unit, onGroup: (String) -> Unit, onChief: () -> Unit, onNew: () -> Unit, onDashboard: () -> Unit, onHit: (ChatHit) -> Unit, onNeedsYou: () -> Unit, onOpen: (String) -> Unit, shows: ListWidth.Shows = ListWidth.Shows.ALL, panel: Boolean = false, onHome: () -> Unit = {}, keys: KeyRelay? = null, sections: Boolean = false, spaces: SpaceWays? = null, railed: Boolean = false, searchAsk: Int = 0) {
    val p = LocalPaper.current
    // A list too narrow for names (beside the chat, dragged there): figures only, a mark for the Board, and no search.
    val figures = shows == ListWidth.Shows.FIGURES
    val api by app.api.collectAsState()
    val feedState by app.feed.state.collectAsState()
    val scope = rememberCoroutineScope()
    // What the app keeps (Store): shown at once, and kept up to date from the live feed.
    val store = app.store
    val bots by store.bots.value.collectAsState()
    val error by store.bots.error.collectAsState()
    // The groups: none from a botdot server without them, and then nothing below draws or offers one.
    val groupsNow by store.groups.value.collectAsState()
    val groups = groupsNow.orEmpty()
    // Each bot in one space (#841): a project's team bots and team chats are drawn in that project, not here; the
    // search still finds them.
    val projectList by store.projectList.collectAsState()
    val companyNow by store.company.value.collectAsState()
    val featuresNow = store.version.value.collectAsState().value?.features
    val projects = remember(featuresNow, projectList, companyNow) { dev.botdot.app.data.Spaces.projects(featuresNow, projectList, companyNow?.company) }
    val spaceOfBot = remember(projects) { dev.botdot.app.data.Spaces.spaceOfBot(projects) }
    val turnLines by store.turnLines.value.collectAsState() // what each member at work in a group said it is doing
    var refreshing by remember { mutableStateOf(false) }

    val server by store.version.value.collectAsState() // for the app update banner
    // The pinned bots and groups in one order (#276): a server from before it keeps the pinned groups after the bots.
    val shared = hasPinsShared(server?.features)
    // Feedback beside Settings (#216): shown when the front door says it goes to an admin page, asked once per server.
    var feedbackOn by remember(api) { mutableStateOf(false) }
    var feedbackShots by remember(api) { mutableStateOf(false) } // and takes screenshots (#223)
    var feedbackDevelopers by remember(api) { mutableStateOf(false) } // and goes to botdot's developers (#1566)
    var feedbackReports by remember(api) { mutableStateOf(false) } // and lists the owner's reports, My reports (#1568)
    var feedbackOpen by rememberSaveable { mutableStateOf(false) }
    LaunchedEffect(api, server?.features) {
        feedbackOn = false
        feedbackShots = false
        feedbackDevelopers = false
        feedbackReports = false
        val a = api ?: return@LaunchedEffect
        if (server?.features?.contains("accounts") != true) return@LaunchedEffect
        val session = runCatching { a.frontDoorSession() }.getOrNull()
        feedbackOn = Feedback.on(server?.features, session)
        feedbackShots = Feedback.shotsOn(session)
        feedbackDevelopers = Feedback.toDevelopers(session)
        feedbackReports = Feedback.reportsOn(session)
    }
    // What's new after an update (#219): the notes this person has not seen, asked when the server announces it.
    // Not saved: after a rotation it is asked again, and what was not closed yet shows again.
    var whatsNew by remember(api) { mutableStateOf<List<WhatsNew.Entry>>(emptyList()) }
    val asksWhatsNew = WhatsNew.asks(server?.features)
    LaunchedEffect(api, asksWhatsNew) {
        whatsNew = emptyList()
        val a = api ?: return@LaunchedEffect
        whatsNew = WhatsNew.unseen(a, server?.features)
    }
    if (whatsNew.isNotEmpty() && !feedbackOpen) WhatsNewDialog(whatsNew, onClose = {
        val shown = whatsNew
        whatsNew = emptyList()
        scope.launch { api?.let { WhatsNew.seen(it, shown) } }
    })
    // The Fixed notice (#1569): a report fixed in the version this account runs, said once, in every app. Waits for What's new
    // and the form to close; not saved, so what was not closed shows again after a rotation.
    var fixedNotices by remember(api) { mutableStateOf<List<Feedback.Report>>(emptyList()) }
    LaunchedEffect(api, feedbackReports) {
        fixedNotices = emptyList()
        val a = api ?: return@LaunchedEffect
        if (feedbackReports) fixedNotices = dev.botdot.app.data.FrontDoorDesk(a).fixedNotices()
    }
    if (fixedNotices.isNotEmpty() && whatsNew.isEmpty() && !feedbackOpen) FixedNoticeDialog(fixedNotices, onClose = {
        val shown = fixedNotices
        fixedNotices = emptyList()
        scope.launch { api?.let { dev.botdot.app.data.FrontDoorDesk(it).fixedSeen(shown) } }
    })
    if (feedbackOpen) FeedbackDialog(shotsOn = feedbackShots, developers = feedbackDevelopers, reports = if (feedbackReports) ({ api?.let { dev.botdot.app.data.FrontDoorDesk(it).myReports() } ?: Feedback.MyReports(emptyList(), tr("Can't reach botdot.")) }) else null, send = { kind, text, shots -> (api ?: throw ApiException(tr("Can't reach botdot."))).sendFeedback(kind, text, shots) }, onClose = { feedbackOpen = false })
    val context = androidx.compose.ui.platform.LocalContext.current
    // One small head per thing that waits, in the colour of the bot it's about (the Chief's for the rest).
    val waiting by store.waiting.collectAsState(initial = emptyList())
    val chiefWho = chiefNamed()
    val chiefName = chiefWho.name
    val needsWho = remember(waiting, chiefWho) { waiting.map { if (it.color == null) chiefWho else Named("", it.color, it.outfit) } }
    val needs = waitingCount(waiting) // the one count, for the list's row and for Home's tab
    val chief by store.chief.value.collectAsState()
    val chiefBusy = chief?.busy == true // the logo's dot pulses while it works
    // The catch-up line under the Chief's row (CatchUp, ADR 299): the server's, while this app shows it. A tap opens what it points to, which ends it (MainActivity).
    val kept by app.settings.catchUp.collectAsState(initial = dev.botdot.app.data.CatchUp.Kept())
    val catchLine = dev.botdot.app.data.CatchUp.shown(kept, chief?.catchUp)
    val catchUpRow: (@Composable () -> Unit)? = catchLine?.let { line ->
        {
            CatchUpRow(line) {
                val t = line.target
                when {
                    t.kind == "bot" && bots.orEmpty().any { it.id == t.id } -> onBot(t.id)
                    t.kind == "needs" -> onNeedsYou()
                    else -> onChief() // what it pointed to is gone
                }
            }
        }
    }
    val dash by store.dashboard.value.collectAsState()
    val first = chief?.homeQuestion(dash, bots, groups, needs)
    @Composable fun EmptyTeam() {
        if (first != null) HomeQuestion(first, Modifier.padding(Space.s16)) { onOpen("chief/$it") }
        else Text(tr("No bots yet. Ask the Chief of Staff to make one."), color = p.muted, modifier = Modifier.padding(Space.s16))
    }
    // The tiles on home, chosen in a sheet (#447): a long press on the Board's strip.
    var choosingHome by remember { mutableStateOf(false) }
    // A desk for each time the sheet opens, gone with it: what one session said is not said again in the next.
    val tilesApi = api
    if (choosingHome && dash != null && tilesApi != null) {
        val tilesScope = rememberCoroutineScope()
        val tilesDesk = remember(tilesApi) { dev.botdot.app.data.HomeTilesDesk(tilesScope, tilesApi, store) }
        HomeTilesSheet(tilesDesk, onDismiss = { choosingHome = false })
    }
    // The Board's line is looked at again while the list is in front, at once and then once a minute, so a tile's
    // "5 minutes ago" moves on (botdot works out those words when it is asked).
    val life = LocalLifecycleOwner.current
    LaunchedEffect(api) {
        life.lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) {
            while (true) {
                store.dashboard.refresh()
                // Even with no new messages the unanswered question can expire (ADR 304).
                if (store.chief.value.value?.questionChat != null) store.chief.changed()
                delay(60_000)
            }
        }
    }
    // The search box: bots by name, and messages in every chat (fetched a moment after you stop typing).
    var query by rememberSaveable { mutableStateOf("") }
    var searching by rememberSaveable { mutableStateOf(false) } // the search box shows only once you ask for it
    val q = if (figures) "" else dev.botdot.app.data.HomeSearch.query(query) // a list of figures has no search box
    var hits by remember { mutableStateOf<List<ChatHit>>(emptyList()) }
    val searchesGroups = dev.botdot.app.data.hasGroups(featuresNow) // with the members' turns in the groups
    LaunchedEffect(q, api, searchesGroups) {
        SearchMarks.terms = SearchMarks.of(q) // marked in the chats you open from here
        hits = emptyList()
        if (q.length < dev.botdot.app.data.HomeSearch.MIN) return@LaunchedEffect
        delay(250)
        hits = api?.let { dev.botdot.app.data.HomeSearch.hits(it, q, searchesGroups) }.orEmpty()
    }
    // The list, as keys: the big figures (PINS), then each category's heading ("g:<name>"), its bots' ids and its
    // groups' rows ("group:<id>"), in your order. While you drag, this is the order you see; letting go saves where
    // the row ended up.
    val layout = remember { mutableStateListOf<String>() }
    val pins = remember { mutableStateListOf<String>() } // the pinned bots' ids and the pinned groups' rows, in your order
    var dragging by remember { mutableStateOf<String?>(null) }
    val haptic = LocalHapticFeedback.current
    // Categories you folded: only their heading shows (remembered on this phone).
    val folded by app.settings.foldedGroups.collectAsState(initial = emptySet())
    fun syncLayout() {
        if (dragging != null) return
        val rows = ListLayout.rows(bots.orEmpty(), groups, folded, shared)
        pins.clear()
        pins.addAll(rows.pins)
        layout.clear()
        layout.addAll(rows.layout)
    }

    // Pull to refresh, or after a change here: everything the list shows, at once.
    suspend fun load() = coroutineScope {
        listOf(store.bots, store.groups, store.chief, store.recent, store.needs, store.dashboard).forEach { launch { it.refresh() } }
    }
    LaunchedEffect(bots, groupsNow, folded, shared) { syncLayout() }
    // Worked out once per list of bots, not again for every row that's drawn.
    val byId = remember(bots) { bots.orEmpty().associateBy { it.id } }
    val groupById = remember(groupsNow) { groups.associateBy { ListLayout.groupRow(it.id) } }
    val categoryBots = remember(bots) { bots.orEmpty().filter { it.pinned == 0 }.groupBy { it.group } }
    // Each bot's last run that said something: its row shows that, and when.
    val recent by store.recent.value.collectAsState()
    val lastRun = remember(recent) { recent.orEmpty().filterNot { it.quiet }.groupBy { it.botId }.mapValues { it.value.first() } }

    val listState = rememberLazyListState()
    // The dragged row passes a row: they swap. Above the big figures it's pinned; past a heading it's in that category.
    val reorder = rememberReorderableLazyListState(listState) { from, to ->
        val a = layout.indexOf(from.key as? String ?: return@rememberReorderableLazyListState)
        val b = layout.indexOf(to.key as? String ?: return@rememberReorderableLazyListState)
        if (a < 0 || b < 0) return@rememberReorderableLazyListState
        layout.add(b, layout.removeAt(a))
        haptic.performHapticFeedback(HapticFeedbackType.SegmentFrequentTick)
    }
    // Saves the row [id]'s new place ([ListLayout.change]): where the list's drag let it go, or the list's pages' (#499).
    // The list is read again after it, saved or not.
    suspend fun saved(id: String, change: JsonObject) {
        val group = groupById[id]
        runCatching { if (group != null) api?.updateGroup(group.id, change) else api?.updateBot(id, change) }
            .onFailure { android.widget.Toast.makeText(context, it.message ?: tr("Couldn't save"), android.widget.Toast.LENGTH_LONG).show() }
        load()
        syncLayout() // didn't save: back where it was (the same list again changes nothing by itself)
    }
    fun save(id: String, change: JsonObject) { scope.launch { saved(id, change) } }
    // Let go: save where the row ended up: its place among the pinned ones, or its category and place there. A bot's
    // place is counted among the bots and a group's among the groups (ListLayout.dropped).
    fun dropped() {
        val id = dragging ?: return
        dragging = null
        haptic.performHapticFeedback(HapticFeedbackType.GestureEnd)
        val place = ListLayout.dropped(layout, pins, id, shared) ?: return
        val group = groupById[id]
        val bot = bots.orEmpty().firstOrNull { it.id == id }
        if (group == null && bot == null) return
        val pinned = group?.pinned ?: bot?.pinned ?: 0
        val category = group?.category ?: bot?.group.orEmpty()
        val order = group?.order ?: bot?.order ?: 0
        val stays = when (place) {
            is ListLayout.Place.Pinned -> place.at == pinned
            is ListLayout.Place.In -> pinned == 0 && place.category == category && place.at == order
        }
        if (stays) return syncLayout()
        save(id, ListLayout.change(place, group = group != null, pinned = pinned > 0))
    }
    // The big figures: press and hold one, then drag it to its place among them.
    val pinState = rememberLazyListState()
    val pinReorder = rememberReorderableLazyListState(pinState) { from, to ->
        val a = pins.indexOf(from.key as? String ?: return@rememberReorderableLazyListState)
        val b = pins.indexOf(to.key as? String ?: return@rememberReorderableLazyListState)
        if (a < 0 || b < 0) return@rememberReorderableLazyListState // the Chief stays first
        pins.add(b, pins.removeAt(a))
        haptic.performHapticFeedback(HapticFeedbackType.SegmentFrequentTick)
    }
    // What a bot's row says under its name: what it's doing, or the last thing it said.
    val lines by store.lines.lines.collectAsState() // what each working bot's line reads
    fun sub(b: Bot): String = botSub(b, lastRun[b.id], lines["bot:${b.id}"])
    fun asks(b: Bot): Boolean = botAsks(b, lastRun[b.id]) != null // its row reads "Asks: …", with the mark
    // The bots a card in Needs you waits for: their keys say Needs you (#397).
    val waitingBots = remember(waiting) { waiting.mapNotNull { it.bot?.takeIf(String::isNotEmpty) }.toSet() }
    // The bots that ask in their own chat, and the run whose reply asks (docs/api.md, "A bot that asks").
    val askingRuns = remember(bots) { bots.orEmpty().filter { dev.botdot.app.data.ProjectRules.question(it) != null }.associate { it.id to it.asks?.runId } }
    // The team chats whose team waits on its project's page (a member's own ask too): their keys say Needs you as the chip does.
    val teamKeysWaiting = remember(projects, waiting, groupsNow, bots) {
        dev.botdot.app.data.Spaces.teamKeysWaiting(projects, waiting, groups, askingRuns.keys.toList())
    }
    // A key that says Needs you opens what waits (Keypad.waitTarget), not only the chat the key stands for: the question
    // a bot asks, or a member put in a group, at its reply, marked for a moment; a card at the end of the chat it stands in. A
    // key that waits for nothing found, or says anything else, opens its own chat.
    val openKey = { k: Keypad.Key ->
        val needs = when (k) {
            is Keypad.Key.OfBot -> Keypad.botStatus(k.bot, lastRun[k.bot.id], waiting = k.bot.id in waitingBots).kind == Keypad.StatusKind.NEEDS
            is Keypad.Key.OfGroup -> groupLine(k.group, bots.orEmpty(), turnLines).let { !it.working && (it.asks || k.group.id in teamKeysWaiting) }
        }
        val to = if (needs) Keypad.waitTarget(k, waiting, askingRuns, groups, projects) else null
        app.jump = null
        when (to) {
            is Keypad.Wait.Question -> {
                if (to.runId != null) app.jump = if (to.group) ChatHit(runId = to.runId, group = GroupRef(to.id, "")) else ChatHit(runId = to.runId, bot = BotRef(id = to.id))
                if (to.group) onGroup(to.id) else onBot(to.id)
            }
            is Keypad.Wait.Card -> when (to.at) {
                Keypad.Place.BOT -> onBot(to.id)
                Keypad.Place.GROUP -> onGroup(to.id)
                Keypad.Place.CHIEF -> onChief()
                Keypad.Place.NEEDS -> onNeedsYou()
            }
            null -> when (k) { is Keypad.Key.OfBot -> onBot(k.bot.id); is Keypad.Key.OfGroup -> onGroup(k.group.id) }
        }
    }
    // A bot row you can press and hold, then drag.
    @Composable
    fun ReorderableCollectionItemScope.BotRow(b: Bot, lifted: Boolean) {
        Contact(b.color, b.state, b.name, sub(b), listTime(lastRun[b.id]?.startedAt), active = b.id == active, lifted = lifted, outfit = b.outfit, unread = b.unread, asks = asks(b), modifier = Modifier.longPressDraggableHandle(
            onDragStarted = { dragging = b.id; haptic.performHapticFeedback(HapticFeedbackType.GestureThresholdActivate) },
            onDragStopped = { dropped() },
        )) { openKey(Keypad.Key.OfBot(b)) }
    }
    // A group's row: its members' heads with the faces of their states, its name, and its newest reply with the
    // bot's name before it; while a member works, who it is and its opening line; "… asks" with the mark when one asks.
    @Composable
    fun GroupContact(g: Group, modifier: Modifier = Modifier, lifted: Boolean = false) {
        val line = groupLine(g, bots.orEmpty(), turnLines)
        val members = Groups.members(g, bots.orEmpty())
        Contact(line.color, if (line.working) "working" else "idle", g.name, line.text, listTime(g.last?.at), active = ListLayout.groupRow(g.id) == active, lifted = lifted,
            unread = g.unread, asks = line.asks, who = line.who, picture = { GroupPicture(members, 40) }, modifier = modifier) { openKey(Keypad.Key.OfGroup(g)) }
    }
    // Press and hold a group's row or its big figure, then drag it, as a bot's.
    fun ReorderableCollectionItemScope.dragHandle(key: String): Modifier = Modifier.longPressDraggableHandle(
        onDragStarted = { dragging = key; haptic.performHapticFeedback(HapticFeedbackType.GestureThresholdActivate) },
        onDragStopped = { dropped() },
    )
    // "Needs you" above the rows: what waits, with one small head per thing.
    @Composable
    fun NeedsRow() {
        Row(
            Modifier.fillMaxWidth().padding(horizontal = Space.s12, vertical = Space.s4).clip(Radius.card).background(p.warnSoft)
                .clickable(onClick = onNeedsYou).padding(horizontal = Space.s16, vertical = Space.s8),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(tr("Needs you"), color = p.text, fontSize = Type.s16, fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f)) // the figures say how many
            Spacer(Modifier.size(10.dp))
            NeedsFigures(needsWho)
        }
    }
    // Above the keys, on a phone: what went wrong, a newer app, Needs you as one card (#397), the
    // Board's numbers and Rooms.
    @Composable
    fun AboveKeys() {
        error?.let { Text(it, color = p.err, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(Space.s16)) }
        if (dev.botdot.app.data.AppUpdate.newer(server) != null) Column(Modifier.padding(horizontal = Space.s12, vertical = Space.s8)) {
            AppUpdateBanner(api, server) { android.widget.Toast.makeText(context, it, android.widget.Toast.LENGTH_LONG).show() }
        }
        // Needs you first: it is the one thing that waits for the owner (#1187); the Board's numbers under it.
        if (needs > 0) NeedsRows(waiting, projectOf = { spaceOfBot[it] }, onReview = onNeedsYou, onChat = { w -> app.jump = w.question; w.group?.let(onGroup) ?: w.bot?.let(onBot) ?: onNeedsYou() }, onAnswer = { id, yes ->
            scope.launch {
                runCatching { (api ?: throw ApiException(tr("Can't reach botdot."))).answerAsk(id, yes) }
                    .onFailure { android.widget.Toast.makeText(context, it.message ?: tr("Couldn't answer"), android.widget.Toast.LENGTH_LONG).show() }
                store.needs.refresh()
            }
        })
        BoardCards(dash, bots.orEmpty(), onClick = onDashboard, onEdit = if (dev.botdot.app.data.HomeTiles.shows(server?.features)) ({ choosingHome = true }) else null)
        RoomsRow(app) { onOpen("rooms") }
    }
    // The wide list's rows and a phone's sections: the list's own order cut into pages, each bot and group a row or a key that says what its row says.
    val pages = remember(bots, groupsNow, panel, sections, shared) { if (panel || sections) Keypad.pages(bots.orEmpty(), groups, shared) else emptyList() }
    // A working key's time moves on once a minute.
    val now by produceState(System.currentTimeMillis()) { while (true) { delay(60_000); value = System.currentTimeMillis() } }
    fun look(k: Keypad.Key): KeyLook = when (k) {
        is Keypad.Key.OfBot -> k.bot.let { b ->
            val r = lastRun[b.id]
            val running = b.running || r?.isRunning == true
            val status = Keypad.botStatus(b, r, waiting = b.id in waitingBots)
            // How long it has worked, from the run that is going; a run not in the list yet: no time. Else when its last run
            // started, which stands beside "Watching" as its "last" (ADR 187).
            val time = when {
                !running -> listTime(r?.startedAt)
                r?.isRunning == true -> runCatching { Keypad.since(now - java.time.Instant.parse(r.startedAt).toEpochMilli()) }.getOrDefault("")
                else -> ""
            }
            // A bot that asks shows its question alone: its pill says Needs you.
            KeyLook(b.name, sub(b).removePrefix(tr("Asks:") + " "), b.color, b.state, outfit = b.outfit, unread = b.unread, asks = asks(b), status = status, time = time,
                waits = Keypad.waits(needs = asks(b) || b.id in waitingBots, unread = b.unread))
        }
        is Keypad.Key.OfGroup -> {
            val line = groupLine(k.group, bots.orEmpty(), turnLines)
            KeyLook(k.group.name, line.text, line.color, if (line.working) "working" else "idle", who = line.who, unread = k.group.unread, asks = line.asks, members = Groups.members(k.group, bots.orEmpty()),
                status = Keypad.groupStatus(k.group, working = line.working, asks = line.asks || k.group.id in teamKeysWaiting), time = listTime(k.group.last?.at),
                waits = Keypad.waits(needs = line.asks || k.group.id in teamKeysWaiting, unread = k.group.unread))
        }
    }
    // "Waiting on me" (#2074): the rows and keys of what waits on the owner, and the open chat, so opening one (which
    // reads its replies) does not take it away. A search looks through every bot. Kept on this phone.
    val waitingOnly by app.settings.listWaiting.collectAsState(initial = false)
    val waitingCount = pages.sumOf { page -> page.keys.count { look(it).waits } }
    val shownPages = if (waitingOnly) Keypad.only(pages) { look(it).waits || it.id == active } else pages
    val setWaiting = { on: Boolean -> scope.launch { app.settings.setListWaiting(on) }; Unit }
    var askSearch by remember { mutableIntStateOf(0) } // Ctrl+K: into the search box, shown or not
    // The rail's search (#840): into the search box, as Ctrl+K.
    LaunchedEffect(searchAsk) { if (searchAsk > 0) { searching = true; askSearch++ } }
    var spaceSheet by remember { mutableStateOf(false) }
    if (spaceSheet && spaces?.shown == true) SpaceSheet(spaces) { spaceSheet = false }
    val focusManager = LocalFocusManager.current
    if (panel) KeypadKeys(keys, pages, keysShown = q.isEmpty(), onKey = openKey,
        // Esc: the Chief's chat again, and out of the message box it was typed in.
        onChief = { focusManager.clearFocus(); onChief() },
        onSearch = { searching = true; askSearch++ }, folded = folded)
    // A category's page folds with the list's category of the same name (#171): one setting, on this phone.
    val foldPage = { page: Keypad.Page -> Keypad.foldName(page)?.let { name -> scope.launch { app.settings.toggleFolded(name) } }; Unit }
    val config = LocalConfiguration.current
    val keyboard = config.keyboard == Configuration.KEYBOARD_QWERTY && config.hardKeyboardHidden == Configuration.HARDKEYBOARDHIDDEN_NO

    CompositionLocalProvider(LocalListShows provides shows) {
    Column(modifier.background(paneGround(p))) {
        // The logo and the list's buttons: in a row, or one under the other in a list of figures, which has no search.
        if (figures) Column(Modifier.fillMaxWidth().statusBarsPadding().padding(vertical = Space.s8), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(Space.s8)) {
            Logo(busy = chiefBusy || bots.orEmpty().any { it.running })
            if (feedState == Feed.State.Retrying) Box(Modifier.size(8.dp).clip(CircleShape).background(p.warn).semantics { contentDescription = tr("Can't reach botdot") })
            RoundButton(Icons.Filled.Add, tr("New chat"), onClick = onNew)
            if (spaces?.shown == true) RoundButton(Icons.Outlined.Business, tr("Projects")) { spaceSheet = true }
            RoundButton(Icons.Filled.Settings, tr("Settings")) { onOpen("settings") }
            if (feedbackOn) RoundButton(Icons.Filled.FeedbackIcon, tr("Feedback")) { feedbackOpen = true }
        }
        // A list of names: the logo, and the buttons under it, a little smaller, so that all three fit in 140.
        else if (shows == ListWidth.Shows.NAMES) Column(Modifier.fillMaxWidth().statusBarsPadding().padding(start = Space.s12, end = Space.s8, top = Space.s8, bottom = Space.s8), verticalArrangement = Arrangement.spacedBy(Space.s8)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Space.s8)) {
                SpaceTitle(spaces, busy = chiefBusy || bots.orEmpty().any { it.running }, onOpen = { spaceSheet = true }, modifier = Modifier.weight(1f, fill = false))
                if (feedState == Feed.State.Retrying) Box(Modifier.size(8.dp).clip(CircleShape).background(p.warn).semantics { contentDescription = tr("Can't reach botdot") })
            }
            // Four buttons don't fit in one row of 140: Feedback wraps under them there.
            FlowRow(horizontalArrangement = Arrangement.spacedBy(Space.s8), verticalArrangement = Arrangement.spacedBy(Space.s8)) {
                RoundButton(Icons.Filled.Search, tr("Search"), size = 34.dp) { searching = !searching; if (!searching) query = "" }
                RoundButton(Icons.Filled.Add, tr("New chat"), size = 34.dp, onClick = onNew)
                RoundButton(Icons.Filled.Settings, tr("Settings"), size = 34.dp) { onOpen("settings") }
                if (feedbackOn) RoundButton(Icons.Filled.FeedbackIcon, tr("Feedback"), size = 34.dp) { feedbackOpen = true }
            }
        }
        // Beside the rail (#840) the logo, search and settings are the rail's: only what is unusual stays on top.
        else if (railed) {
            if (feedState == Feed.State.Retrying || feedbackOn) Row(Modifier.fillMaxWidth().statusBarsPadding().padding(start = Space.s16, end = Space.s12, top = Space.s8),
                verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Space.s8)) {
                Spacer(Modifier.weight(1f))
                ConnectionDot(feedState)
                if (feedbackOn) RoundButton(Icons.Filled.FeedbackIcon, tr("Feedback")) { feedbackOpen = true }
            } else Spacer(Modifier.statusBarsPadding().padding(top = Space.s8))
        }
        else Row(Modifier.fillMaxWidth().statusBarsPadding().padding(start = Space.s16, end = Space.s12, top = Space.s8, bottom = Space.s8),
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Space.s8)) {
            // The logo, or the space's name that switches spaces (#840).
            SpaceTitle(spaces, busy = chiefBusy || bots.orEmpty().any { it.running }, onOpen = { spaceSheet = true }, modifier = Modifier.weight(1f, fill = false))
            Spacer(Modifier.weight(1f))
            ConnectionDot(feedState)
            RoundButton(Icons.Filled.Search, tr("Search")) { searching = !searching; if (!searching) query = "" }
            // Settings; Memory, Skills, Connectors and the rest open from there. A new chat with the Chief starts in its
            // chat (#636): the top has search and settings only.
            RoundButton(Icons.Filled.Settings, tr("Settings")) { onOpen("settings") }
            if (feedbackOn) RoundButton(Icons.Filled.FeedbackIcon, tr("Feedback")) { feedbackOpen = true }
        }
        if ((searching || query.isNotEmpty()) && !figures) SearchField(query, askSearch) { query = it }
        // The wide list, while the search finds nothing to show in its place; pulled down, everything again.
        if (panel && q.isEmpty()) PullToRefreshBox(
            isRefreshing = refreshing,
            onRefresh = { scope.launch { refreshing = true; load(); refreshing = false } },
            modifier = Modifier.fillMaxSize(),
        ) {
            PanelList(shownPages, active, ::look, folded, onFold = foldPage, onKey = openKey, digitsShown = keyboard, all = pages, movable = !waitingOnly,
                // A row dragged to another place or page: saved as the list's drag saves a row.
                onMove = { k, place -> saved(k.id, ListLayout.change(place, group = k is Keypad.Key.OfGroup, pinned = k.pinned)) },
            ) {
                if (error != null) item(key = "error") { Text(error!!, color = p.err, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(Space.s16)) }
                if (dev.botdot.app.data.AppUpdate.newer(server) != null) item(key = "update") {
                    Column(Modifier.padding(horizontal = Space.s12, vertical = Space.s8)) {
                        AppUpdateBanner(api, server) { android.widget.Toast.makeText(context, it, android.widget.Toast.LENGTH_LONG).show() }
                    }
                }
                // The top group, as the web page's: Home (the Board), the Chief and Needs you, the one thing that waits for the owner.
                topGroup(active, chiefName, chiefBusy, chief?.unread ?: 0, needs, onBoard = onHome, onChief = onChief, onNeeds = onNeedsYou, catchUp = catchUpRow)
                item(key = "rooms") { RoomsRow(app) { onOpen("rooms") } }
                if (pages.isNotEmpty()) item(key = "waiting") { WaitingSwitch(waitingOnly, waitingCount, Modifier.padding(horizontal = Space.s8, vertical = Space.s4), onChange = setWaiting) }
                if (waitingOnly && pages.isNotEmpty() && Keypad.nothingWaits(shownPages, waitingCount)) item(key = "nothing-waits") { NothingWaits { setWaiting(false) } }
                if (first == null && bots?.isEmpty() == true && groups.isEmpty()) item(key = "empty") {
                    Text(tr("No bots yet. Ask the Chief of Staff to make one."), color = p.muted, modifier = Modifier.padding(Space.s16))
                }
            }
        }
        // A phone's sections, while the search finds nothing to show in their place; pulled down, everything again.
        else if (sections && q.isEmpty()) PullToRefreshBox(
            isRefreshing = refreshing,
            onRefresh = { scope.launch { refreshing = true; load(); refreshing = false } },
            modifier = Modifier.fillMaxSize(),
        ) {
            KeypadSections(shownPages, ::look, onKey = openKey, onChief = onChief, aboveChief = { catchUpRow?.invoke() }, modifier = Modifier.fillMaxSize().navigationBarsPadding(), chiefUnread = chief?.unread ?: 0, chiefBusy = chiefBusy, folded = folded, onFold = foldPage,
                onMove = if (waitingOnly) null else ({ k, place -> save(k.id, ListLayout.change(place, group = k is Keypad.Key.OfGroup, pinned = k.pinned)) })) {
                AboveKeys()
                if (pages.isNotEmpty()) WaitingSwitch(waitingOnly, waitingCount, Modifier.padding(horizontal = Space.s12).padding(top = Space.s8), onChange = setWaiting)
                if (waitingOnly && pages.isNotEmpty() && Keypad.nothingWaits(shownPages, waitingCount)) NothingWaits { setWaiting(false) }
                if (bots != null && pages.isEmpty()) EmptyTeam()
            }
        }
        else PullToRefreshBox(
            isRefreshing = refreshing,
            onRefresh = { scope.launch { refreshing = true; load(); refreshing = false } },
            modifier = Modifier.fillMaxSize().imePadding(), // what the search found stays above the keyboard
        ) {
            LazyColumn(Modifier.fillMaxSize(), state = listState, contentPadding = WindowInsets.navigationBars.asPaddingValues()) {
                if (error != null) item {
                    Text(error!!, color = p.err, style = if (figures) MaterialTheme.typography.labelSmall else MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(if (figures) Space.s8 else Space.s16))
                }
                if (dev.botdot.app.data.AppUpdate.newer(server) != null && !figures) item {
                    Column(Modifier.padding(horizontal = Space.s12, vertical = Space.s8)) {
                        AppUpdateBanner(api, server) { android.widget.Toast.makeText(context, it, android.widget.Toast.LENGTH_LONG).show() }
                    }
                }
                // "Needs you" in a list of figures: the first of the figures that wait, on the same ground.
                if (needs > 0 && figures) item {
                    Box(Modifier.fillMaxWidth().padding(horizontal = Space.s8, vertical = Space.s4).clip(Radius.card).background(p.warnSoft)
                        .clickable(onClickLabel = tr("Needs you"), onClick = onNeedsYou).padding(vertical = Space.s8), contentAlignment = Alignment.Center) {
                        NeedsFigures(needsWho, max = 1)
                    }
                }
                else if (needs > 0) item { NeedsRow() }
                val list = bots.orEmpty()
                if (q.isNotEmpty()) {
                    // Searching: the bots that match, then the messages, instead of the usual list.
                    if (dev.botdot.app.data.HomeSearch.chief(q, chiefName)) item(key = "chief") { Contact(CHIEF_COLOR, if (chiefBusy) "working" else "idle", chiefName, "", outfit = FigureDef.CHIEF, unread = chief?.unread ?: 0, onClick = onChief) }
                    items(dev.botdot.app.data.HomeSearch.bots(q, list), key = { it.id }) { b ->
                        Contact(b.color, b.state, b.name, sub(b), listTime(lastRun[b.id]?.startedAt), outfit = b.outfit, unread = b.unread, asks = asks(b)) { openKey(Keypad.Key.OfBot(b)) }
                    }
                    items(dev.botdot.app.data.HomeSearch.groups(q, groups, list), key = { ListLayout.groupRow(it.id) }) { g -> GroupContact(g) }
                    if (hits.isNotEmpty()) item(key = "hits") {
                        Text(tr("Messages"), color = p.muted, fontSize = Type.s14, fontWeight = FontWeight.Normal, modifier = Modifier.padding(start = Space.s16, top = Space.s12, bottom = Space.s4))
                    }
                    items(hits.withIndex().toList(), key = { "hit:${it.index}" }) { (_, h) -> Hit(h, list) { onHit(h) } }
                    return@LazyColumn
                }
                item(key = "dashboard") { DashboardStrip(dash, list, onClick = onDashboard) }
                if (!figures) item(key = "rooms") { RoomsRow(app) { onOpen("rooms") } }
                catchUpRow?.let { row -> item(key = "catch-up") { row() } }
                // One block for all of them, so a row you drag above the big figures or across a heading keeps being dragged.
                items(layout, key = { it }) { row ->
                    val bot = byId[row]
                    val group = groupById[row]
                    when {
                        row == PINS -> ReorderableItem(reorder, key = PINS) {
                            // While you drag a row, the big figures stand out: above them is where bots get pinned.
                            val dragRow = dragging.let { it != null && it !in pins }
                            val ground by animateColorAsState(pinsGround(p, dragRow, LocalGround.current), tween(200), label = "pins")
                            // A list of figures has no room for a row of them: one under the other, in the order they have.
                            if (figures) Column(Modifier.fillMaxWidth().padding(vertical = Space.s4).background(ground), horizontalAlignment = Alignment.CenterHorizontally) {
                                Pin(CHIEF_COLOR, if (chiefBusy) "working" else "idle", chiefName, active = active == CHIEF, outfit = FigureDef.CHIEF, unread = chief?.unread ?: 0, onClick = onChief)
                                for (id in pins) {
                                    val g = groupById[id]
                                    val b = byId[id]
                                    if (g != null) {
                                        val line = groupLine(g, list, turnLines)
                                        Pin(line.color, "idle", g.name, active = id == active, unread = g.unread, asks = line.asks, picture = { GroupPicture(Groups.members(g, list), 52) }) { openKey(Keypad.Key.OfGroup(g)) }
                                    } else if (b != null) Pin(b.color, b.state, b.name, active = id == active, outfit = b.outfit, unread = b.unread, asks = asks(b)) { openKey(Keypad.Key.OfBot(b)) }
                                }
                            }
                            else LazyRow(Modifier.fillMaxWidth().padding(horizontal = Space.s8, vertical = Space.s4).clip(Radius.card).background(ground), state = pinState) {
                                item(key = CHIEF) { Pin(CHIEF_COLOR, if (chiefBusy) "working" else "idle", chiefName, active = active == CHIEF, outfit = FigureDef.CHIEF, unread = chief?.unread ?: 0, onClick = onChief) }
                                items(pins, key = { it }) { id ->
                                    // A pinned group: its picture as a big figure, in its place among the pinned ones.
                                    groupById[id]?.let { g ->
                                        ReorderableItem(pinReorder, key = id) { lifted ->
                                            val line = groupLine(g, list, turnLines)
                                            val members = Groups.members(g, list)
                                            Pin(line.color, "idle", g.name, active = id == active, lifted = lifted, unread = g.unread, asks = line.asks, picture = { GroupPicture(members, 52) }, modifier = dragHandle(id)) { openKey(Keypad.Key.OfGroup(g)) }
                                        }
                                        return@items
                                    }
                                    val b = byId[id] ?: return@items
                                    ReorderableItem(pinReorder, key = id) { lifted ->
                                        Pin(b.color, b.state, b.name, active = id == active, lifted = lifted, outfit = b.outfit, unread = b.unread, asks = asks(b), modifier = Modifier.longPressDraggableHandle(
                                            onDragStarted = { dragging = id; haptic.performHapticFeedback(HapticFeedbackType.GestureThresholdActivate) },
                                            onDragStopped = { dropped() },
                                        )) { openKey(Keypad.Key.OfBot(b)) }
                                    }
                                }
                            }
                        }
                        bot != null -> ReorderableItem(reorder, key = row) { lifted -> BotRow(bot, lifted) }
                        group != null -> ReorderableItem(reorder, key = row) { lifted -> GroupContact(group, dragHandle(row), lifted) }
                        ListLayout.isHeading(row) -> ReorderableItem(reorder, key = row) {
                            // Tap to fold or open the category; folded, a green dot says one of its bots is working.
                            val category = ListLayout.categoryOf(row)
                            val members = categoryBots[category].orEmpty()
                            val isFolded = category in folded
                            val turn by animateFloatAsState(if (isFolded) -90f else 0f, tween(200), label = "fold")
                            // A list of figures has no room for a category's name: a line stands where it begins.
                            if (figures) Box(Modifier.fillMaxWidth().padding(horizontal = Space.s16, vertical = Space.s8).height(1.dp).background(p.line))
                            else Row(Modifier.fillMaxWidth().clickable(onClickLabel = if (isFolded) tr("Show this category") else tr("Hide this category")) { scope.launch { app.settings.toggleFolded(category) } }
                                .padding(start = Space.s16, end = Space.s16, top = Space.s12, bottom = Space.s4), verticalAlignment = Alignment.CenterVertically) {
                                Text(category.ifEmpty { tr("Other") }, color = p.muted, fontSize = Type.s14, fontWeight = FontWeight.Normal)
                                Spacer(Modifier.size(6.dp))
                                Text("▾", color = p.faint, fontSize = Type.s12, modifier = Modifier.graphicsLayer { rotationZ = turn })
                                if (isFolded && members.any { it.running }) {
                                    Spacer(Modifier.size(8.dp))
                                    Box(Modifier.size(7.dp).clip(Radius.pill).background(p.ok))
                                }
                            }
                        }
                    }
                }
                if (bots?.isEmpty() == true && groups.isEmpty() && !figures) item { EmptyTeam() }
            }
        }
    }
    }
}

/** The search box above the list (the Search button shows it): bots by name, and messages in every chat. */
@Composable
private fun SearchField(value: String, ask: Int, onChange: (String) -> Unit) {
    val p = LocalPaper.current
    val focus = remember { FocusRequester() }
    // Just asked for: ready to type. Asked for again from the keyboard (Ctrl+K, [ask]): ready again, with what it holds.
    LaunchedEffect(ask) { if (value.isEmpty() || ask > 0) focus.requestFocus() }
    androidx.compose.foundation.text.BasicTextField(
        value, onChange, singleLine = true,
        textStyle = MaterialTheme.typography.bodyLarge.copy(color = p.text),
        cursorBrush = androidx.compose.ui.graphics.SolidColor(p.text),
        modifier = Modifier.fillMaxWidth().padding(horizontal = Space.s12, vertical = Space.s4).focusRequester(focus),
        decorationBox = { field ->
            Row(Modifier.sunken(CircleShape).padding(horizontal = Space.s16, vertical = Space.s8), verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.weight(1f)) { if (value.isEmpty()) Text(tr("Search"), color = p.faint, style = MaterialTheme.typography.bodyLarge); field() }
                if (value.isNotEmpty()) Text("✕", color = p.muted, modifier = Modifier.clickable { onChange("") }.padding(start = Space.s8))
            }
        },
    )
}

/** A message the search found: whose chat, when, and the words around it (the matched ones bold). */
@Composable
private fun Hit(h: ChatHit, bots: List<Bot>, onClick: () -> Unit) {
    val p = LocalPaper.current
    // Whose chat: each bot named has its small mark before its name.
    val mark = { b: dev.botdot.app.data.BotRef? -> named(bots.firstOrNull { it.id == b?.id }, b?.name.orEmpty(), b?.color) }
    val chief = chiefNamed()
    val who = androidx.compose.ui.text.buildAnnotatedString {
        when {
            h.chatId != null -> { bot(chief); append(" · ${h.title.orEmpty()}") }
            h.group != null -> { bot(mark(h.bot)); append(" · ${h.group?.name}") } // a member's turn in a group: whose, and in which group
            h.fromBot != null -> { bot(mark(h.fromBot)); append(" → "); bot(mark(h.bot)) }
            else -> bot(mark(h.bot))
        }
    }
    val text = androidx.compose.ui.text.buildAnnotatedString {
        dev.botdot.app.data.HomeSearch.snippet(h).forEach { piece ->
            if (piece.hit) withStyle(androidx.compose.ui.text.SpanStyle(color = p.text, fontWeight = FontWeight.SemiBold)) { append(piece.text) } else append(piece.text)
        }
    }
    Column(Modifier.fillMaxWidth().clickable(onClick = onClick).padding(horizontal = Space.s16, vertical = Space.s8), verticalArrangement = Arrangement.spacedBy(Space.s4)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            FigureText(who, color = p.text, style = MaterialTheme.typography.titleSmall, maxLines = 1, modifier = Modifier.weight(1f))
            Text(shortTime(h.at), color = p.faint, fontSize = Type.s12)
        }
        Text(text, color = p.muted, style = MaterialTheme.typography.bodyMedium, maxLines = 2, overflow = TextOverflow.Ellipsis)
    }
}

@Composable
private fun ConnectionDot(state: Feed.State) {
    // Nothing while all is well; only a word when botdot can't be reached.
    if (state != Feed.State.Retrying) return
    Text(tr("Can't reach botdot"), color = LocalPaper.current.warnText, fontSize = Type.s12, modifier = Modifier.padding(end = Space.s4))
}

/** The pinned figures' ground: sunk while a row is dragged above them, else the list's own ground (the window's [LocalGround] on a wide screen, the page's [Paper.bg] on a phone), so they are no patch of another colour. */
internal fun pinsGround(p: Paper, dragRow: Boolean, ground: Color?): Color = if (dragRow) p.sunk else ground ?: p.bg
