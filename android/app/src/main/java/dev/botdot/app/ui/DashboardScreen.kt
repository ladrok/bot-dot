package dev.botdot.app.ui

import dev.botdot.app.data.AppBuild
import dev.botdot.app.data.AppBuilds
import dev.botdot.app.data.AppCards
import dev.botdot.app.data.BoardKit
import dev.botdot.app.data.BoardTap
import dev.botdot.app.data.BoardWords
import dev.botdot.app.data.refreshLine
import dev.botdot.app.data.tileAsked
import dev.botdot.app.data.tileAsksFirst
import dev.botdot.app.data.tileColor
import dev.botdot.app.data.without
import dev.botdot.app.markdown.Block
import dev.botdot.app.data.CHIEF_COLOR
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.verticalScroll
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.ArrowUpward
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.Description
import androidx.compose.material.icons.outlined.Notifications
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.layout.imePadding
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.text.TextStyle
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import dev.botdot.app.BotDotApp
import sh.calvin.reorderable.ReorderableItem
import dev.botdot.app.data.Bot
import dev.botdot.app.data.Dashboard
import dev.botdot.app.data.Tile
import dev.botdot.app.data.TileAsk
import dev.botdot.app.data.TileSize
import dev.botdot.app.data.tr
import dev.botdot.app.data.trn
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonPrimitive

/**
 * The Board (like the web page's): tiles the Chief put together, under their headings. A tap does the
 * tile's thing (switch, button, refresh), a list or note opens its bot's chat. Press, hold and drag to move a
 * tile (among others, under another heading, into or out of an open group); hold and let go to ask the Chief for a change or remove it (#430; remove only, from a botdot before it). While it's on screen, the stale tiles are read again every little while.
 * [onChangeApp]: "Change it…" in the menu of an app's card (ADR 353): a new chat with the Chief, its box started with the words it is given.
 * [onAdd]: "+" in the head, or Add a tile on the empty page: a new chat with the Chief, its box started ([BoardWords.START]).
 */
@OptIn(ExperimentalMaterial3Api::class, ExperimentalFoundationApi::class)
@Composable
fun DashboardScreen(app: BotDotApp, onBot: (String) -> Unit, onNeeds: () -> Unit, onAdd: () -> Unit, onChangeApp: (String) -> Unit, onBack: () -> Unit) {
    val p = LocalPaper.current
    val api by app.api.collectAsState()
    val scope = rememberCoroutineScope()
    val snack = remember { SnackbarHostState() }
    fun tell(msg: String) { scope.launch { snack.showSnackbar(msg) } }
    // As the app keeps them (Store): shown at once; a tile's new value comes in by itself from the live feed.
    val store = app.store
    val dash by store.dashboard.value.collectAsState()
    val botsNow by store.bots.value.collectAsState()
    val bots = botsNow.orEmpty()
    var refreshing by remember { mutableStateOf(false) }
    var removing by remember { mutableStateOf<Tile?>(null) }
    var asking by remember { mutableStateOf<Tile?>(null) } // the tile whose change is being asked for (#430)
    val server by store.version.value.collectAsState()
    val chiefName by store.chiefName.collectAsState()
    val open = remember { mutableStateMapOf<String, Boolean>() } // the groups you opened
    var panel by remember { mutableStateOf<Pair<String, String?>?>(null) } // a tile's pop-up: its id, and the one block it shows (a colour swatch's wheel) or null for its whole panel
    // What an app's card could not save (ADR 353): said once, whichever card it was.
    LaunchedEffect(store) { store.appData.errors.collect { tell(it) } }
    val taps = rememberTileTaps(app, ::tell) // what a tap on a switch or a button does, as on Home
    val haptic = LocalHapticFeedback.current
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(Unit) { while (true) { delay(1000); now = System.currentTimeMillis() } }
    var filter by rememberSaveable { mutableStateOf("") } // the heading shown, or "" for all of them

    // quiet: just look. Otherwise (while it's on screen, every 15 s) botdot also reads its out-of-date tiles again;
    // all (the refresh button and pulling down, #452): every tile, but one read seconds ago.
    suspend fun load(quiet: Boolean = false, all: Boolean = false) {
        if (quiet) return store.dashboard.refresh()
        val a = api ?: return
        runCatching { a.dashboard(quiet = false, all = all) }.onSuccess { store.dashboard.set(it) }.onError { tell(it.message ?: tr("Couldn't load")) }
    }
    fun refreshAll() { if (!refreshing) scope.launch { refreshing = true; load(all = true); delay(300); refreshing = false } }
    val owner = LocalLifecycleOwner.current
    LaunchedEffect(api) { owner.lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) { while (true) { load(); delay(15_000) } } }
    // What a tap does comes with the tile (look.tap): its pop-up, switch it, run it, read it again, or its bot's chat.
    fun tap(t: Tile, waiting: Boolean, asked: Boolean = false) {
        when (val a = BoardTap.of(t, waiting, bots.map { it.id }, asked)) {
            // A page on the Board (#451) opens in the viewer.
            is BoardTap.Page -> { t.page?.let { pg -> DocViewer.open = DocViewer.page(pg.bot, dev.botdot.app.data.PageRef(pg.slug, t.title), if (pg.bot == dev.botdot.app.data.Pages.CHIEF) chiefName else bots.firstOrNull { it.id == pg.bot }?.name.orEmpty()) }; return }
            BoardTap.Group -> { if (open[t.id] == true) open.remove(t.id) else open[t.id] = true; return }
            BoardTap.Needs -> return onNeeds()
            BoardTap.Panel -> { panel = t.id to null; return }
            is BoardTap.Chat -> { onBot(a.bot); return }
            BoardTap.Quiet -> return
            is BoardTap.Ask -> taps.sure = t to a.on
            is BoardTap.Send -> taps.send(t, a.on, bots)
        }
    }
    taps.Question { t -> tap(t, waiting = false, asked = true) }
    // One of a tile's controls: a switch, button, slider, the colour wheel or a choice. While the wheel is still
    // being dragged (done: false) the page isn't updated, so the mark stays under your finger.
    fun controlsFor(t: Tile): TileControls {
        val b = bots.firstOrNull { it.id == t.bot }
        return TileControls(
            act = { key, value, done ->
                scope.launch {
                    runCatching { api!!.actTile(t.id, key, value) }
                        .onSuccess { a -> if (done) a.tile?.let { taps.replace(it) }; if (a.queued) taps.blink(t, tileAsked(b?.name, queued = true)) }
                        .onError { tell(it.message ?: tr("That didn't work")); load(quiet = true) }
                }
            },
            openColor = { key -> panel = t.id to key },
            openChat = b?.let { { panel = null; onBot(it.id) } },
            chatName = b?.name, chatColor = b?.color, chatOutfit = b?.outfit,
            imageUrl = { src -> api?.url(src) },
        )
    }

    // A tile's pop-up in the middle of the screen (the Board stays as it is): a note or list in full with a way
    // into its bot's chat, a light's on/off, brightness and colour wheel… It follows the tile's new values.
    panel?.let { (id, only) ->
        val t = dash?.tiles.orEmpty().firstOrNull { it.id == id } ?: return@let
        fun find(list: List<dev.botdot.app.data.Block>): dev.botdot.app.data.Block? { for (b in list) { if (b.key == only) return b; find(b.blocks)?.let { return it } }; return null }
        val list = if (only != null) listOfNotNull(find(t.look?.face.orEmpty())) else t.look?.panel.orEmpty()
        AlertDialog(
            onDismissRequest = { panel = null },
            title = { Text(t.title) },
            text = {
                Column {
                    Blocks(list, parseColor(tileColor(t, dash?.tiles.orEmpty(), bots), p.faint), "panel", controlsFor(t),
                        Modifier.heightIn(max = 520.dp).verticalScroll(androidx.compose.foundation.rememberScrollState()))
                    // How often it refreshes, and who changes it (#42); not under one block's own pop-up.
                    t.alert?.takeIf { only == null && it.text.isNotEmpty() }?.let { Text(it.text, color = p.faint, fontSize = Type.s12, modifier = Modifier.padding(top = Space.s16)) }
                    refreshLine(t)?.takeIf { only == null }?.let { Text(it, color = p.faint, fontSize = Type.s12, modifier = Modifier.padding(top = Space.s8)) }
                }
            },
            confirmButton = {},
        )
    }
    fun remove(t: Tile, withTiles: Boolean) = scope.launch { runCatching { api!!.removeTile(t.id, withTiles) }.onError { tell(it.message ?: tr("Couldn't remove")) }; load(quiet = true) }
    // A group with tiles in it: only the group (its tiles stay, loose), or everything.
    val removingInside = removing?.let { t -> dash?.tiles.orEmpty().count { it.parent == t.id } } ?: 0
    if (removing != null && removingInside > 0) removing?.let { t ->
        AlertDialog(
            onDismissRequest = { removing = null },
            title = { Text(tr("Remove “{title}”?", "title" to t.title)) },
            text = {
                Column {
                    Text(trn(removingInside, "It holds one tile.", "It holds {n} tiles."))
                    TextButton(onClick = { removing = null; remove(t, false) }) { Text(tr("Only the group"), color = p.text) }
                    TextButton(onClick = { removing = null; remove(t, true) }) { Text(tr("The group and its tiles"), color = p.err) }
                }
            },
            confirmButton = {},
            dismissButton = { TextButton(onClick = { removing = null }) { Text(tr("Cancel"), color = p.text) } },
        )
    } else removing?.let { t ->
        AlertDialog(
            onDismissRequest = { removing = null },
            title = { Text(tr("Remove “{title}”?", "title" to t.title)) },
            text = { Text(tr("It goes off your Board.")) },
            confirmButton = { TextButton(onClick = { removing = null; remove(t, false) }) { Text(tr("Remove"), color = p.err) } },
            dismissButton = { TextButton(onClick = { removing = null }) { Text(tr("Cancel"), color = p.text) } },
        )
    }

    // Held without moving (#430): what should change, sent to the Chief, or the trash. Removing still asks first.
    asking?.let { t ->
        var text by remember(t.id) { mutableStateOf("") }
        var sending by remember(t.id) { mutableStateOf(false) }
        var sizeRefused by remember(t.id) { mutableStateOf<String?>(null) } // said here: the sheet covers the snackbar
        ModalBottomSheet(onDismissRequest = { asking = null }) {
            Column(Modifier.fillMaxWidth().padding(start = Space.s16, end = Space.s16, bottom = Space.s24).imePadding()) {
                Text(t.title, color = p.text, fontSize = Type.s16, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                t.alert?.takeIf { it.text.isNotEmpty() }?.let { Text(it.text, color = p.faint, fontSize = Type.s12, modifier = Modifier.padding(top = Space.s4)) }
                BasicTextField(
                    text, { text = it },
                    textStyle = TextStyle(color = p.text, fontSize = Type.s16, lineHeight = Type.line24),
                    cursorBrush = SolidColor(p.text),
                    modifier = Modifier.fillMaxWidth().padding(top = Space.s12).heightIn(min = 88.dp),
                    decorationBox = { inner -> Box { if (text.isEmpty()) Text(TileAsk.PLACEHOLDER, color = p.faint, fontSize = Type.s16); inner() } },
                )
                // Its size (ADR 323, #2053), as the web page's change pop: drawn at once, and back as it was when refused.
                if (TileSize.shows(server?.features)) {
                    val live = dash?.tiles.orEmpty().firstOrNull { it.id == t.id } ?: t
                    TileSizeChoice(TileSize.of(live), Modifier.padding(top = Space.s12)) { size ->
                        val a = api ?: return@TileSizeChoice
                        sizeRefused = null
                        scope.launch { sizeRefused = TileSize.set(a, store, t.id, size) }
                    }
                    sizeRefused?.let { Text(it, color = p.err, fontSize = Type.s12, modifier = Modifier.padding(top = Space.s4)) }
                }
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    IconButton(onClick = { asking = null; removing = t }) { Icon(Icons.Outlined.Delete, contentDescription = tr("Remove from Board"), tint = p.faint) }
                    Spacer(Modifier.weight(1f))
                    val can = text.isNotBlank() && !sending
                    Box(
                        Modifier.size(36.dp).clip(CircleShape).background(if (can) p.ink else p.line).clickable(enabled = can) {
                            sending = true
                            scope.launch {
                                runCatching { api!!.askTileChange(t.id, text.trim()) }
                                    .onSuccess { asking = null; taps.blink(t, TileAsk.sent(chiefName)) }
                                    .onError { sending = false; tell(it.message ?: tr("Couldn't send")) }
                            }
                        },
                        contentAlignment = Alignment.Center,
                    ) { Icon(Icons.Filled.ArrowUpward, contentDescription = tr("Send"), tint = if (can) p.inkText else p.faint, modifier = Modifier.size(20.dp)) }
                }
            }
        }
    }

    Scaffold(
        containerColor = p.bg,
        snackbarHost = { BotSnackbarHost(snack) },
        topBar = {
            TopAppBar(navigationIcon = { BackButton(onBack) }, colors = TopAppBarDefaults.topAppBarColors(containerColor = p.bg), title = {
                Column {
                    Text(BoardWords.NAME, style = MaterialTheme.typography.titleMedium)
                    // The refresh button (#452): its arrows, turning while every tile is read, and the age of the newest value.
                    val newest = BoardKit.newestAt(dash?.tiles.orEmpty())
                    if (dash?.tiles.orEmpty().any { it.source != null }) {
                        val turn by rememberInfiniteTransition(label = "refresh").animateFloat(0f, 360f, infiniteRepeatable(tween(800, easing = LinearEasing), RepeatMode.Restart), label = "turn")
                        Row(
                            Modifier.clip(CircleShape).clickable(onClickLabel = tr("Refresh")) { refreshAll() }.padding(end = Space.s8, top = Space.s4, bottom = Space.s4),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Icon(Icons.Filled.Refresh, contentDescription = tr("Refresh"), tint = p.okText, modifier = Modifier.size(14.dp).graphicsLayer { rotationZ = if (refreshing) turn else 0f })
                            if (newest > 0) Text(" " + BoardKit.ageWords((now - newest) / 1000), color = p.okText, fontSize = Type.s12)
                        }
                    }
                }
            }, actions = { if (dash?.tiles.orEmpty().isNotEmpty()) RoundButton(Icons.Filled.Add, BoardWords.ADD, onClick = onAdd) })
        },
    ) { pad ->
        PullToRefreshBox(isRefreshing = refreshing, onRefresh = { refreshAll() }, modifier = Modifier.padding(pad).fillMaxSize()) {
            val d = dash
            val waiting = d?.pending.orEmpty().map { it.id }.toSet()
            val tilesById = d?.tiles.orEmpty().associateBy { it.id }
            // The grid as a list of keys: "h:<heading>", tile ids, and around an open group's tiles "in:<group>" … "out:<group>".
            // While you drag, this is the order you see; letting go saves where the tile ended up.
            fun layoutOf(): List<String> = BoardKit.layout(d, filter, open.filterValues { it }.keys)
            val rows = remember { androidx.compose.runtime.mutableStateListOf<String>() }
            var dragged by remember { mutableStateOf<String?>(null) }
            var moved by remember { mutableStateOf(false) }
            var held by remember { mutableStateOf<String?>(null) } // a hold isn't a tap too: the release after it is ignored
            val fresh = layoutOf()
            if (dragged == null && rows.toList() != fresh) { rows.clear(); rows.addAll(fresh) }
            val gridState = androidx.compose.foundation.lazy.grid.rememberLazyGridState()
            // Home asked for a tile (ADR 283): its heading shown and its group opened (each a change the grid is drawn again for),
            // then it scrolls into view, once.
            val want = app.boardTile
            LaunchedEffect(want, d, filter, rows.size) {
                if (want == null || d == null) return@LaunchedEffect
                val r = BoardKit.reveal(d, want, filter)
                if (r == null) { app.boardTile = null; return@LaunchedEffect }
                if (r.filter != filter) { filter = r.filter; return@LaunchedEffect }
                val group = r.open
                if (group != null && open[group] != true) { open[group] = true; return@LaunchedEffect }
                val at = rows.indexOf(want)
                if (at < 0) return@LaunchedEffect
                gridState.scrollToItem((if (d.tiles.isEmpty()) 1 else 0) + (if (BoardKit.headings(d).size > 1) 1 else 0) + at)
                app.boardTile = null
            }
            val reorder = sh.calvin.reorderable.rememberReorderableLazyGridState(gridState) { from, to ->
                // A group stays out of groups (BoardKit.moved).
                val next = BoardKit.moved(rows.toList(), from.key as? String ?: return@rememberReorderableLazyGridState, to.key as? String ?: return@rememberReorderableLazyGridState, d?.tiles.orEmpty())
                    ?: return@rememberReorderableLazyGridState
                rows.clear(); rows.addAll(next)
                moved = true
                haptic.performHapticFeedback(HapticFeedbackType.SegmentFrequentTick)
            }
            // Let go: its heading, group and place, from where it is in the list. Held without moving: remove it?
            fun dropped(t: Tile) {
                dragged = null
                scope.launch { delay(400); if (held == t.id) held = null } // no tap came after it
                if (!moved) { if (TileAsk.shows(server?.features)) asking = t else removing = t; return }
                moved = false
                val at = BoardKit.placeOf(rows.toList(), t.id)
                scope.launch {
                    runCatching { api!!.moveTile(t.id, at.section, at.parent, at.before) }.onError { tell(it.message ?: tr("Couldn't move it")) }
                    load(quiet = true)
                }
            }
            // The headings there are, for the filter; a heading's tiles, for its bots and where their values come from.
            val named = BoardKit.headings(d)
            if (filter.isNotEmpty() && filter !in named) filter = ""
            fun under(name: String) = d?.tiles.orEmpty().filter { it.parent == null && it.section == name }
            // A switch or button row of a Controls box: whether the rows before and after it are of the same box.
            fun ctl(k: String) = tilesById[k]?.let { it.parent == null && BoardKit.isControlRow(it) } == true
            BoxWithConstraints(Modifier.fillMaxSize()) {
            val cols = BoardKit.columns(maxWidth.value)
            val gap = 10.dp
            LazyVerticalGrid(GridCells.Fixed(cols), Modifier.fillMaxSize(), state = gridState, contentPadding = PaddingValues(Space.s16), horizontalArrangement = Arrangement.spacedBy(gap)) {
                // The apps the Chief is building, or failed to (ADR 354, ADR 360): a card each above the tiles.
                items(d?.building.orEmpty(), key = { "build:${it.id}" }, span = { GridItemSpan(maxLineSpan) }) { b ->
                    Box(Modifier.padding(bottom = gap)) {
                        BuildingCard(b, now, AppBuilds.canTryAgain(server?.features, b),
                            onEnd = { failed -> scope.launch { runCatching { api!!.endAppBuild(b.id) }.onSuccess { store.dashboard.update { x -> x.copy(building = x.building.filter { it.id != b.id }) } }.onError { failed(); tell(it.message ?: tr("That didn't work")) } } },
                            onAgain = { failed -> scope.launch { runCatching { api!!.appBuildAgain(b.id) }.onSuccess { store.dashboard.update { x -> x.copy(building = AppBuilds.tried(x.building, b.id)) } }.onError { failed(); tell(it.message ?: tr("That didn't work")) } } })
                    }
                }
                if (d != null && d.tiles.isEmpty()) item(span = { GridItemSpan(maxLineSpan) }) { Empty(onAdd) }
                // One heading at a time, or all of them.
                if (named.size > 1) item(key = "f:filter", span = { GridItemSpan(maxLineSpan) }) {
                    androidx.compose.foundation.layout.FlowRow(Modifier.padding(bottom = Space.s4), horizontalArrangement = Arrangement.spacedBy(Space.s8), verticalArrangement = Arrangement.spacedBy(Space.s8)) {
                        (listOf("") + named).forEach { n ->
                            val on = n == filter
                            Text(n.ifEmpty { tr("All") }, color = if (on) p.inkText else p.text, fontSize = Type.s14,
                                modifier = Modifier.clip(Radius.pill).background(if (on) p.ink else p.raise2).clickable { filter = n }.padding(horizontal = Space.s16, vertical = Space.s8))
                        }
                    }
                }
                val colorOf = { t: Tile -> tileColor(t, d?.tiles.orEmpty(), bots) }
                items(rows.toList(), key = { it }, span = { k -> GridItemSpan(if (k.contains(':') || ctl(k)) maxLineSpan else tilesById[k]?.let { if (AppCards.isApp(server?.features, it)) AppCards.span(it, maxLineSpan) else BoardKit.span(it, maxLineSpan) } ?: maxLineSpan) }) { k ->
                    val i = rows.indexOf(k)
                    val firstRow = ctl(k) && !ctl(rows.getOrNull(i - 1) ?: "")
                    val lastRow = ctl(k) && !ctl(rows.getOrNull(i + 1) ?: "")
                    ReorderableItem(reorder, key = k) { lifted ->
                        // The gap under it: none between the rows of one Controls box, so they read as one.
                        Box(Modifier.padding(bottom = if (ctl(k) && !lastRow) 0.dp else gap)) {
                        when {
                            k.startsWith("h:") -> SectionHead(k.removePrefix("h:"), under(k.removePrefix("h:")), bots, now)
                            k.startsWith("in:") -> {
                                // The top of an open group's tiles; "Nothing in it yet" while it's empty.
                                val empty = d?.tiles.orEmpty().none { it.parent == k.removePrefix("in:") }
                                if (empty) Text(tr("Nothing in it yet."), color = p.faint, fontSize = Type.s14, modifier = Modifier.padding(start = Space.s4))
                                else Spacer(Modifier.size(1.dp))
                            }
                            k.startsWith("out:") -> Spacer(Modifier.fillMaxWidth().size(1.dp).background(p.line))
                            else -> tilesById[k]?.let { t ->
                                val inGroup = t.parent != null
                                val bump by animateFloatAsState(if (taps.popped[t.id] == true) 1.05f else 1f, tween(180), label = "pop")
                                val handle = Modifier.longPressDraggableHandle(
                                    onDragStarted = { dragged = t.id; held = t.id; moved = false; haptic.performHapticFeedback(HapticFeedbackType.LongPress) },
                                    onDragStopped = { dropped(t) },
                                ).clickable { if (held == t.id) held = null else tap(t, t.id in waiting) }
                                Box(Modifier.graphicsLayer { val s = if (lifted) 1.04f else bump; scaleX = s; scaleY = s }) {
                                    if (ctl(k)) ControlRow(t, t.id in waiting, taps.flash[t.id], handle, firstRow, lastRow)
                                    // An interactive page is its app (ADR 353): the page itself in a card; the head takes the tap and the hold, the page its own.
                                    else if (AppCards.isApp(server?.features, t)) {
                                        val page = t.page!!
                                        AppCard(t, store.appData, api, if (page.bot == dev.botdot.app.data.Pages.CHIEF) chiefName else bots.firstOrNull { it.id == page.bot }?.name.orEmpty(), TileAsk.shows(server?.features), handle,
                                            onFull = { tap(t, t.id in waiting) }, onChange = onChangeApp, onChanged = { scope.launch { load(quiet = true) } }, tell = ::tell)
                                    }
                                    else TileCard(t, colorOf(t), t.id in waiting, taps.flash[t.id], controlsFor(t), handle, now,
                                        inside = d?.tiles.orEmpty().filter { it.parent == t.id }.map { it to colorOf(it) },
                                        open = inGroup || open[t.id] == true,
                                        where = BoardKit.where(t, cols),
                                        sourced = !inGroup && BoardKit.sectionSource(under(t.section)).isNotEmpty() && t.section.isNotEmpty())
                                }
                            }
                        }
                        }
                    }
                }
                // What bots suggested: faded, who and why, Add or ✕.
                val suggested = d?.suggestions.orEmpty()
                if (suggested.isNotEmpty()) item(key = "s:suggested", span = { GridItemSpan(maxLineSpan) }) {
                    Text(tr("Suggested"), color = p.muted, fontSize = Type.s14, fontWeight = FontWeight.SemiBold, modifier = Modifier.padding(start = Space.s4, top = Space.s12))
                }
                items(suggested, key = { "sug:${it.id}" }, span = { GridItemSpan(maxLineSpan) }) { x ->
                    val b = bots.firstOrNull { it.id == x.bot }
                    Box(Modifier.padding(bottom = gap)) {
                        SuggestedCard(x, b) { add -> scope.launch { runCatching { api!!.answerSuggestion(x.id, add) }.onError { tell(it.message ?: tr("That didn't work")) }; load(quiet = true) } }
                    }
                }
            }
            }
        }
    }
}

/**
 * An app the Chief is building onto the Board, or failed to (ADR 354): its name, a badge, what its run does now ("Writing
 * app.js") and for how long as of [now] (ADR 360), the run's last steps, or the line of its failure, the ✕ that stops or
 * dismisses it, and Try again on a failed one ([again], #2249).
 */
@Composable
private fun BuildingCard(b: AppBuild, now: Long, again: Boolean, onEnd: (failed: () -> Unit) -> Unit, onAgain: (failed: () -> Unit) -> Unit) {
    val p = LocalPaper.current
    var busy by remember(b.id, b.state) { mutableStateOf(false) }
    Column(Modifier.fillMaxWidth().raised(Radius.card, p.raise2).padding(horizontal = Space.s16, vertical = Space.s16), verticalArrangement = Arrangement.spacedBy(Space.s8)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Space.s8)) {
            Text(b.name, color = p.text, fontSize = Type.s14, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
            Text(AppBuilds.badge(b), color = p.muted, fontSize = Type.s12, modifier = Modifier.clip(Radius.pill).background(p.fill).padding(horizontal = Space.s8, vertical = 1.dp))
            IconButton(onClick = { if (!busy) { busy = true; onEnd { busy = false } } }, modifier = Modifier.size(32.dp)) {
                Icon(Icons.Default.Close, contentDescription = AppBuilds.endWords(b), tint = p.muted, modifier = Modifier.size(18.dp))
            }
        }
        if (b.failed) {
            Text(b.error.orEmpty(), color = p.muted, fontSize = Type.s14)
            if (again) SmallButton(tr("Try again")) { if (!busy) { busy = true; onAgain { busy = false } } }
        } else {
            val doing = AppBuilds.doing(b)
            val elapsed = AppBuilds.elapsed(b, now)
            if (doing.isNotEmpty() || elapsed.isNotEmpty()) Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Space.s8)) {
                Text(doing, color = p.text, fontSize = Type.s14, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
                if (elapsed.isNotEmpty()) Text(elapsed, color = p.muted, fontSize = Type.s14)
            }
            val steps = AppBuilds.steps(b)
            steps.forEachIndexed { i, s ->
                val going = b.now == null && i == steps.lastIndex // an older botdot: its last step is the one at work
                Text(AppBuilds.stepWords(s) + if (going) "…" else "", color = if (going) p.text else p.muted, fontSize = Type.s14)
            }
        }
    }
}

/** What the Board is for, and Add a tile, while nothing is on it. */
@Composable
private fun Empty(onAdd: () -> Unit) {
    val p = LocalPaper.current
    Column(Modifier.padding(horizontal = Space.s4, vertical = Space.s8), verticalArrangement = Arrangement.spacedBy(Space.s16)) {
        Text(BoardWords.WHAT_FOR, color = p.muted, style = MaterialTheme.typography.bodyLarge)
        GoButton(BoardWords.ADD_TILE, onClick = onAdd)
    }
}

/**
 * A tile as a card. A tile of one number has a kpi's head (a small square, its title muted); at the end of the head,
 * quietly, that a bot or the Chief wrote it, or how long ago it read its value ("1 min ago", as of [now]) unless its
 * heading says it ([sourced]); a note says when it was written. [where]: how its face is drawn (see [BlockView]).
 */
@Composable
private fun TileCard(t: Tile, color: String, waiting: Boolean, flash: String?, ctl: TileControls, click: Modifier, now: Long, inside: List<Pair<Tile, String>> = emptyList(), open: Boolean = false, where: String = "face", sourced: Boolean = false) {
    val p = LocalPaper.current
    val c = parseColor(color, p.faint)
    val shape = Radius.card
    val look = t.look
    val kpi = BoardKit.isKpiTile(t)
    Column(
        Modifier.fillMaxWidth().heightIn(min = if (t.size == "big") 220.dp else 104.dp).alpha(if (waiting) 0.55f else 1f).raised(shape, if (open) p.fill else p.raise2)
            .then(click).padding(horizontal = Space.s16, vertical = Space.s16),
        verticalArrangement = Arrangement.spacedBy(Space.s8),
    ) {
        val dot = look?.dot
        when {
            // A group: one dot per tile inside (filled when on, in its own colour).
            t.kind == "group" -> {
                Title(t.title)
                androidx.compose.foundation.layout.FlowRow(horizontalArrangement = Arrangement.spacedBy(Space.s8), verticalArrangement = Arrangement.spacedBy(Space.s8)) {
                    if (inside.isEmpty()) Text("·", color = p.faint)
                    inside.forEach { (x, hex) ->
                        val xd = x.look?.dot
                        val off = xd != null && xd.filled != true
                        val fill = if (off) Color.Transparent else tint(xd?.color, parseColor(hex, p.faint))
                        Box(Modifier.size(14.dp).clip(CircleShape).background(fill).then(if (off) Modifier.border(1.5.dp, p.faint, CircleShape) else Modifier))
                    }
                }
            }
            // A big dot (a switch, a light): the dot on top, the title under it with the whole width, two lines.
            dot?.big == true -> {
                TileDotView(dot.filled, tint(dot.color, c), true)
                Title(t.title, lines = 2)
            }
            else -> Row(verticalAlignment = Alignment.CenterVertically) {
                if (dot != null && kpi) {
                    val off = dot.filled == false
                    Box(Modifier.size(8.dp).clip(RoundedCornerShape(2.dp)).background(if (off) Color.Transparent else tint(dot.color, c)).then(if (off) Modifier.border(1.5.dp, tint(dot.color, c), RoundedCornerShape(2.dp)) else Modifier))
                    Spacer(Modifier.size(8.dp))
                } else if (dot != null) { TileDotView(dot.filled, tint(dot.color, c), false); Spacer(Modifier.size(8.dp)) }
                if (t.kind == "page") { Icon(Icons.Outlined.Description, contentDescription = null, tint = p.muted, modifier = Modifier.size(15.dp)); Spacer(Modifier.size(8.dp)) }
                Box(Modifier.weight(1f, fill = false)) {
                    if (kpi) Text(t.title, color = p.muted, fontSize = Type.s14, maxLines = 1, overflow = TextOverflow.Ellipsis) else Title(t.title)
                }
                // An alert (ADR 303): a small bell after the title, in a warning's colour while the value is past the mark; its words are the server's.
                t.alert?.takeIf { it.text.isNotEmpty() }?.let { a -> Icon(Icons.Outlined.Notifications, contentDescription = a.text, tint = if (a.passed) p.warnText else p.faint, modifier = Modifier.padding(start = Space.s8).size(14.dp)) }
                if (t.kind == "note" && t.at != null) Text("  " + shortTime(t.at), color = p.faint, fontSize = Type.s12, maxLines = 1)
                Spacer(Modifier.weight(1f).size(1.dp))
                if (t.kind == "page" && t.at != null) Text(dev.botdot.app.data.Pages.age(t.at, kotlin.time.Instant.fromEpochMilliseconds(now)), color = p.faint, fontSize = Type.s12, fontFamily = GeistMono, maxLines = 1, modifier = Modifier.padding(start = Space.s8))
                if (t.ai && BoardKit.hasMarkdown(look?.face.orEmpty())) {
                    Text(BoardWords.WRITTEN_BY_AI, color = p.faint, fontSize = Type.s12, fontFamily = GeistMono, maxLines = 1,
                        modifier = Modifier.padding(start = Space.s8).background(p.fill, Radius.pill).padding(horizontal = Space.s8, vertical = 1.dp))
                } else if (t.source != null && !kpi && !sourced) BoardKit.newestAt(listOf(t)).takeIf { it > 0 }?.let { Text(BoardKit.ageWords((now - it) / 1000), color = p.faint, fontSize = Type.s12, fontFamily = GeistMono, maxLines = 1, modifier = Modifier.padding(start = Space.s8)) }
            }
        }
        if (t.kind != "group" && look != null) Blocks(look.face, c, where, ctl)
        val note = BoardKit.note(t, waiting, flash)
        if (note != null) Text(note, color = p.muted, fontSize = Type.s12)
    }
}

/** A heading: its name, the bots its tiles come from, and how long ago their values were read when they come from one source. */
@Composable
private fun SectionHead(name: String, tiles: List<Tile>, bots: List<Bot>, now: Long) {
    val p = LocalPaper.current
    Row(Modifier.fillMaxWidth().padding(start = Space.s4, top = Space.s12), verticalAlignment = Alignment.CenterVertically) {
        Text(name, color = p.text, fontSize = Type.s16, fontWeight = FontWeight.SemiBold, maxLines = 1)
        BoardKit.sectionBots(tiles, bots).takeIf { it.isNotEmpty() }?.let {
            Text("  $it", color = p.faint, fontSize = Type.s12, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false))
        }
        Spacer(Modifier.weight(1f).size(1.dp))
        BoardKit.newestAt(tiles.filter { it.source != null }).takeIf { it > 0 && BoardKit.sectionSource(tiles).isNotEmpty() }?.let { Text(BoardKit.ageWords((now - it) / 1000), color = p.faint, fontSize = Type.s12, fontFamily = GeistMono, maxLines = 1, modifier = Modifier.padding(start = Space.s8)) }
    }
}

/**
 * A switch or a button as a row of a Controls box: the rows that follow each other under a heading read as one box,
 * "Controls" over the first. Its title and line, and a switch (on, off, not known) or a go mark. A tap does what a
 * tap on the tile did; a press and hold moves or removes it.
 */
@Composable
private fun ControlRow(t: Tile, waiting: Boolean, flash: String?, click: Modifier, first: Boolean, last: Boolean) {
    val p = LocalPaper.current
    val r = Radius.r14
    val shape = RoundedCornerShape(topStart = if (first) r else 0.dp, topEnd = if (first) r else 0.dp, bottomStart = if (last) r else 0.dp, bottomEnd = if (last) r else 0.dp)
    val note = BoardKit.note(t, waiting, flash)
    Column(Modifier.fillMaxWidth().alpha(if (waiting) 0.55f else 1f).clip(shape).background(p.panel).padding(horizontal = Space.s16)) {
        if (first) Text(BoardWords.CONTROLS, color = p.text, fontSize = Type.s14, fontWeight = FontWeight.SemiBold, modifier = Modifier.padding(top = Space.s16, bottom = Space.s4))
        else Box(Modifier.fillMaxWidth().size(1.dp).background(p.line))
        Row(Modifier.fillMaxWidth().then(click).padding(vertical = Space.s12), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text(t.title, color = p.text, fontSize = Type.s14, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                note?.let { Text(it, color = p.muted, fontSize = Type.s12) }
            }
            if (t.kind == "switch") {
                val on = t.look?.dot?.filled
                Box(Modifier.size(width = 40.dp, height = 24.dp).alpha(if (on == null) 0.5f else 1f).clip(Radius.pill).background(if (on == true) p.ok else p.line2).padding(Space.s4),
                    contentAlignment = if (on == true) Alignment.CenterEnd else Alignment.CenterStart) {
                    Box(Modifier.size(18.dp).clip(CircleShape).background(Color.White))
                }
            } else Box(Modifier.size(30.dp).clip(CircleShape).background(p.fill), contentAlignment = Alignment.Center) {
                Text("›", color = p.muted, fontSize = Type.s16)
            }
        }
        if (last) Spacer(Modifier.size(4.dp))
    }
}

/** A tile a bot suggested, as a faded card: its title, why, its script if it has one, and Add or ✕. */
@Composable
fun SuggestedCard(x: dev.botdot.app.data.TileSuggestion, bot: Bot?, onAnswer: (Boolean) -> Unit) {
    val p = LocalPaper.current
    val shape = Radius.card
    var script by remember { mutableStateOf(false) }
    Column(Modifier.fillMaxWidth().clip(shape).border(1.dp, p.line2, shape).padding(horizontal = Space.s16, vertical = Space.s16), verticalArrangement = Arrangement.spacedBy(Space.s8)) {
        Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.alpha(0.75f)) {
            Box(Modifier.size(10.dp).clip(CircleShape).background(parseColor(bot?.color ?: CHIEF_COLOR, p.faint)))
            Spacer(Modifier.size(8.dp))
            Title(x.tile.title)
        }
        Text(buildAnnotatedString {
            if (bot != null) { withStyle(SpanStyle(color = p.text, fontWeight = FontWeight.SemiBold)) { append(bot.name) }; append(" · ") }
            append(x.reason)
        }, color = p.muted, fontSize = Type.s14)
        if (x.tile.scripts.isNotEmpty()) {
            Text(if (script) tr("Hide its script") else tr("Its script"), color = p.muted, fontSize = Type.s12, modifier = Modifier.clip(Radius.small).combinedClickable(onClick = { script = !script }).padding(vertical = Space.s4))
            if (script) x.tile.scripts.forEach { Text(it, color = p.text, fontSize = Type.s12, fontFamily = GeistMono, modifier = Modifier.fillMaxWidth().background(p.sunk, Radius.small).padding(Space.s8)) }
        }
        Row(verticalAlignment = Alignment.CenterVertically) {
            Spacer(Modifier.weight(1f))
            SecondaryButton(onClick = { onAnswer(false) }) { Text("✕", color = p.text) }
            Spacer(Modifier.size(8.dp))
            androidx.compose.material3.Button(onClick = { onAnswer(true) }, colors = androidx.compose.material3.ButtonDefaults.buttonColors(containerColor = p.ink, contentColor = p.inkText)) { Text(tr("Add")) }
        }
    }
}

@Composable
internal fun Title(text: String, lines: Int = 1) =
    Text(text, color = LocalPaper.current.text, fontSize = Type.s14, fontWeight = FontWeight.SemiBold, maxLines = lines, overflow = TextOverflow.Ellipsis)

/**
 * A Board tile's four sizes (ADR 323, #2053), in its change sheet as on the web page's change pop: small, wide, big and
 * full width, [now] on. A segmented group: TalkBack names it Size and says which is on.
 */
@Composable
internal fun TileSizeChoice(now: String, modifier: Modifier = Modifier, onPick: (String) -> Unit) {
    val p = LocalPaper.current
    Row(modifier.fillMaxWidth().clip(Radius.card).background(p.raise2).padding(Space.s4).semantics { contentDescription = TileSize.LABEL }.selectableGroup()) {
        TileSize.SIZES.forEach { s ->
            val on = s == now
            Box(Modifier.weight(1f).clip(Radius.small).background(if (on) p.fill else Color.Transparent).selectable(selected = on, role = Role.RadioButton) { if (!on) onPick(s) }
                .heightIn(min = 36.dp), contentAlignment = Alignment.Center) {
                Text(TileSize.words(s), color = if (on) p.text else p.muted, fontSize = Type.s12, fontWeight = if (on) FontWeight.SemiBold else FontWeight.Normal, maxLines = 1)
            }
        }
    }
}
