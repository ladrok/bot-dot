package dev.botdot.app.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material3.Icon
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.State
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import dev.botdot.app.BotDotApp
import dev.botdot.app.data.BoardKit
import dev.botdot.app.data.BoardTap
import dev.botdot.app.data.HomeTap
import dev.botdot.app.data.Bot
import dev.botdot.app.data.ChiefChatSummary
import dev.botdot.app.data.HomeKept
import dev.botdot.app.data.HomeState
import dev.botdot.app.data.homeNow
import dev.botdot.app.data.homeStates
import dev.botdot.app.data.Run
import dev.botdot.app.data.Tile
import dev.botdot.app.data.TodayRuns
import dev.botdot.app.data.tileColor
import dev.botdot.app.data.tileKeeper
import dev.botdot.app.data.tr
import kotlinx.coroutines.launch

// Home, the main panel's first page (ADR 283, #2558): Needs you first, only when something waits (its cards, answered here as on the
// Needs you screen, and the runs that could not finish, each with Try again), then the Board's tiles, then Today's runs. From 840 dp the
// list stands on the left and this page, or the chat that is open, on the right.

/**
 * What Home puts around the cards of Needs you, in one list with them: [head] (the heading, when something waits: whether
 * cards do), the list's [state], and [below] (the runs that could not finish, the Board, Today).
 */
class HomeEmbed(val state: LazyListState, val head: LazyListScope.(Boolean) -> Unit, val below: LazyListScope.() -> Unit = {})

/** Home as the shared module decides it for both phones ([homeStates], ADR 376), with what this phone keeps; what the [BotDotApp]'s store holds is there in the first frame. */
@Composable
internal fun rememberHome(app: BotDotApp): State<HomeState> =
    remember(app) { homeStates(app.store, HomeKept.of(app.settings)) }.collectAsState(initial = remember(app) { homeNow(app.store) })

/** The tag of Home's page, of a run that could not finish and of an Activity line (the tests of Home). */
internal const val HOME_PAGE = "home-page"
internal const val FAILED_ROW = "failed-row"
internal const val ACTIVITY_LINE = "activity-line"
internal const val HOME_TILE = "home-tile"

/** How many cards wait for the owner: what the list's "Waiting on me" and the phone's Needs you count. */
internal fun waitingCount(waiting: List<dev.botdot.app.data.Waiting>): Int = waiting.size

/** The page: [onAllTiles] the Board's own page, [onTile] that page at one tile (a tile that is not a switch or a button), [onBot] a bot's chat (Details of a run that could not finish). [scrollToNeeds]: a shortcut to what waits was pressed, so Needs you, the top of the page, comes into view ([onScrolled] says it did). */
@Composable
internal fun HomePage(app: BotDotApp, onAllTiles: () -> Unit, onTile: (String) -> Unit, onChat: (String) -> Unit, onGroup: (String) -> Unit, scrollToNeeds: Boolean, onScrolled: () -> Unit, modifier: Modifier = Modifier, onBot: (String) -> Unit = {}) {
    val p = LocalPaper.current
    val scope = rememberCoroutineScope()
    val state = rememberLazyListState()
    val home by rememberHome(app)
    val bots = home.bots.orEmpty()
    val byId = remember(bots) { bots.associateBy { it.id } }
    val first = home.homeQuestion
    val failed = home.failed
    val api by app.api.collectAsState()
    val retrying = remember { mutableSetOf<String>() }
    val snack = remember { SnackbarHostState() }
    val taps = rememberTileTaps(app) { msg -> scope.launch { snack.showSnackbar(msg) } }
    LaunchedEffect(scrollToNeeds) { if (scrollToNeeds) { state.animateScrollToItem(0); onScrolled() } }
    // Needs you is first and hidden when empty: no heading over nothing.
    val head: LazyListScope.(Boolean) -> Unit = { cards ->
        if (cards || failed.isNotEmpty()) item(key = "needs-head") { Text(tr("Needs you"), color = p.text, fontSize = Type.s24, fontWeight = FontWeight.SemiBold, modifier = Modifier.semantics { heading() }) }
    }
    val below: LazyListScope.() -> Unit = {
        // A run that could not finish stands under the asks, and is no wait: "Waiting on me" counts asks, cards and unread.
        items(failed, key = { "failed:${it.run.id}" }) { f ->
            FailedLine(f, byId[f.bot.id] ?: f.bot, onDetails = { onBot(f.bot.id) },
                // One Try again at a time: a second tap while the first is going sends nothing.
                onRetry = { if (retrying.add(f.run.id)) scope.launch { runCatching { (api ?: throw dev.botdot.app.data.ApiException(tr("Can't reach botdot."))).retryRun(f.run.id) }.onFailure { snack.showSnackbar(it.message ?: tr("Couldn't start it")) }; app.store.recent.refresh(); app.store.bots.refresh(); retrying.remove(f.run.id) } })
        }
        // A tile that waits for the owner's OK is answered among the cards at the top.
        item(key = "board") { BoardSection(app, bots, taps, onAllTiles, onTile, first, onChat, onNeeds = { scope.launch { state.animateScrollToItem(0) } }) }
        item(key = "today") { Text(tr("Today"), color = p.text, fontSize = Type.s24, fontWeight = FontWeight.SemiBold, modifier = Modifier.padding(top = Space.s24).semantics { heading() }) }
        if (home.today.isEmpty()) item(key = "none") { Text(tr("No runs today yet."), color = p.muted, fontSize = Type.s16, modifier = Modifier.padding(vertical = Space.s12)) }
        items(home.today, key = { "run:${it.id}" }) { r -> ActivityLine(r, byId[r.botId]) }
    }
    Box(modifier.fillMaxSize().testTag(HOME_PAGE)) {
        NeedsYouScreen(app, onChat = onChat, onGroup = onGroup, onBack = {}, home = HomeEmbed(state, head, below))
        BotSnackbarHost(snack, Modifier.align(Alignment.BottomCenter))
    }
}

/** A run that could not finish, under Needs you: its bot's head, what went wrong, Details (its chat) and, when the server offers it, Try again. */
@Composable
internal fun FailedLine(f: dev.botdot.app.data.FailedRows.Row, bot: Bot, onDetails: () -> Unit, onRetry: () -> Unit) {
    val p = LocalPaper.current
    Row(Modifier.fillMaxWidth().widthIn(max = 720.dp).testTag(FAILED_ROW).raised(Radius.card).padding(horizontal = Space.s16, vertical = Space.s12),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Space.s12)) {
        BotFigure(bot.color, "idle", 28, bot.outfit)
        Column(Modifier.weight(1f)) {
            Text(bot.name, color = p.text, fontSize = Type.s14, fontWeight = FontWeight.SemiBold)
            Text(f.text, color = p.muted, fontSize = Type.s14, lineHeight = Type.line20)
        }
        Text(tr("Details"), color = p.muted, fontSize = Type.s14, modifier = Modifier.clip(Radius.card).clickable(role = Role.Button, onClick = onDetails).padding(horizontal = Space.s12, vertical = Space.s8))
        if (f.retry) Text(tr("Try again"), color = p.inkText, fontSize = Type.s14, modifier = Modifier.clip(Radius.card).background(p.ink).clickable(role = Role.Button, onClick = onRetry).padding(horizontal = Space.s16, vertical = Space.s8))
    }
}

/** The Chief’s first question, in the space an empty Home has on a phone and in the main panel. */
@Composable
internal fun HomeQuestion(chat: ChiefChatSummary, modifier: Modifier = Modifier, onChat: (String) -> Unit) {
    val question = chat.firstQuestion ?: return
    val p = LocalPaper.current
    val chief = chiefNamed()
    Row(modifier.widthIn(max = 480.dp).fillMaxWidth().shadowed(p.sh.sm, Radius.card).raised(Radius.card).clip(Radius.card)
        .clickable(role = Role.Button) { onChat(chat.id) }.padding(Space.s16),
        horizontalArrangement = Arrangement.spacedBy(Space.s12), verticalAlignment = Alignment.CenterVertically) {
        BotFigure(chief.color, "idle", 48, chief.outfit)
        Column(Modifier.weight(1f)) {
            Text(chief.name, color = p.muted, fontSize = Type.s16)
            Text(question, color = p.text, fontSize = Type.s16, fontWeight = FontWeight.SemiBold)
        }
        Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, contentDescription = null, tint = p.muted)
    }
}

/** The Board's heading with its two tools, then its tiles as large values. */
@Composable
private fun BoardSection(app: BotDotApp, bots: List<Bot>, taps: TileTaps, onAllTiles: () -> Unit, onTile: (String) -> Unit, first: ChiefChatSummary?, onChat: (String) -> Unit, onNeeds: () -> Unit) {
    val p = LocalPaper.current
    val store = app.store
    val api by app.api.collectAsState()
    val dash by store.dashboard.value.collectAsState()
    val server by store.version.value.collectAsState()
    var choosing by remember { mutableStateOf(false) }
    // A desk for each time the sheet opens, gone with it, as the list's long press has it.
    val tilesApi = api
    if (choosing && dash != null && tilesApi != null) {
        val tilesScope = rememberCoroutineScope()
        val desk = remember(tilesApi) { dev.botdot.app.data.HomeTilesDesk(tilesScope, tilesApi, store) }
        HomeTilesSheet(desk, onDismiss = { choosing = false })
    }
    val tiles = dev.botdot.app.data.stripTiles(dash)
    val waiting = dash?.pending.orEmpty().map { it.id }.toSet()
    fun tap(t: Tile, asked: Boolean = false) = homeTap(t, t.id in waiting, bots, onNeeds, onTile, onAsk = { on -> taps.sure = t to on }, onSend = { on -> taps.send(t, on, bots) }, asked = asked)
    taps.Question { t -> tap(t, asked = true) }
    Column {
        Row(Modifier.fillMaxWidth().padding(bottom = Space.s16), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Space.s8)) {
            Text(tr("Board"), color = p.text, fontSize = Type.s24, fontWeight = FontWeight.SemiBold, lineHeight = Type.line32, modifier = Modifier.weight(1f).semantics { heading() })
            if (tiles != null && dev.botdot.app.data.HomeTiles.shows(server?.features)) RoundButton(Icons.Filled.Edit, HOME_TILES, size = 36.dp) { choosing = true }
            SecondaryButton(onClick = onAllTiles) { Text(tr("All tiles")) }
        }
        if (tiles == null) return
        if (tiles.isEmpty()) {
            if (first != null) HomeQuestion(first, onChat = onChat)
            else Text(tr("Nothing on it yet"), color = p.muted, fontSize = Type.s16)
            return
        }
        BoxWithConstraints(Modifier.fillMaxWidth()) {
            val columns = (maxWidth / TILE_WIDTH).toInt().coerceIn(1, 5)
            Column(verticalArrangement = Arrangement.spacedBy(Space.s12)) {
                for (row in tiles.chunked(columns)) Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(Space.s12)) {
                    for (t in row) Box(Modifier.weight(1f)) {
                        val keeper = tileKeeper(t, dash?.tiles.orEmpty(), bots)
                        HomeTile(t, tileColor(t, dash?.tiles.orEmpty(), bots), keeper,
                            waiting = t.id in waiting, said = taps.flash[t.id], popped = taps.popped[t.id] == true, onTap = { tap(t) })
                    }
                    repeat(columns - row.size) { Spacer(Modifier.weight(1f)) }
                }
            }
        }
    }
}

private val TILE_WIDTH: Dp = 200.dp

/**
 * A tap on a tile of Home (ADR 283). A tile that waits for the owner's OK sends them to Needs you ([onNeeds]), as the Board's
 * page does. A switch or a button does its thing here, with the Board page's call, value and words ([TileTaps]); any other
 * tile is opened on the Board's page at that tile ([onTile]).
 */
internal fun homeTap(t: Tile, waiting: Boolean, bots: List<Bot>, onNeeds: () -> Unit, onTile: (String) -> Unit, onAsk: (Boolean?) -> Unit, onSend: (Boolean?) -> Unit, asked: Boolean = false) {
    when (val a = HomeTap.of(t, waiting, bots.map { it.id }, asked)) {
        HomeTap.Needs -> onNeeds()
        is HomeTap.OnBoard -> onTile(a.id)
        is HomeTap.Ask -> onAsk(a.on)
        is HomeTap.Send -> onSend(a.on)
        HomeTap.Quiet -> Unit
    }
}

/**
 * One tile: its keeper's head and its title over its value, large. The card is a button: [onTap] (a switch says whether it is on); [waiting]: it waits for the
 * owner's OK; [said]: what a tap just said, under the value; [popped]: a tap that just worked, the card pops once.
 */
@Composable
internal fun HomeTile(t: Tile, color: String, keeper: Bot?, waiting: Boolean = false, said: String? = null, popped: Boolean = false, onTap: () -> Unit = {}) {
    val p = LocalPaper.current
    val bump by animateFloatAsState(if (popped) 1.05f else 1f, tween(180), label = "pop")
    val toggles = BoardTap.actsInPlace(t) && t.look?.tap == "toggle"
    val card = Modifier.fillMaxWidth().graphicsLayer { scaleX = bump; scaleY = bump; alpha = if (waiting) 0.55f else 1f }.testTag(HOME_TILE).shadowed(p.sh.md, Radius.card).raised(Radius.card).clip(Radius.card)
        .let { if (toggles) it.toggleable(t.look?.dot?.filled == true, role = Role.Switch, onValueChange = { onTap() }) else it.clickable(role = Role.Button, onClick = onTap) }
        .padding(start = Space.s16, end = Space.s16, top = Space.s12, bottom = Space.s16)
    val c = parseColor(color, p.faint)
    Column(card) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Space.s8)) {
            if (keeper != null) BotFigure(keeper.color, keeper.state, 20, keeper.outfit) else BotFigure(dev.botdot.app.data.CHIEF_COLOR, "idle", 20, dev.botdot.app.data.FigureDef.CHIEF)
            Text(t.title, color = p.text, fontSize = Type.s16, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        Spacer(Modifier.height(Space.s12))
        val kpi = dev.botdot.app.data.stripKpi(t)
        val note = dev.botdot.app.data.stripNote(t)
        val blocks = dev.botdot.app.data.homeBlocks(t)
        if (blocks != null) Blocks(blocks, c, "face", HOME_SHOWS_ONLY)
        else if (kpi != null) KitKpi(kpi.copy(label = null), tint(kpi.color, c), compact = true)
        else if (note != null) NoteText(note)
        else {
            val look = t.look?.dot
            val dot = tint(look?.color, c)
            Row(verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.size(16.dp).clip(CircleShape).then(if (look != null && look.filled != true) Modifier.border(2.dp, dot, CircleShape) else Modifier.background(dot)))
                if (look?.big == true) Text(if (look.filled == true) tr("On") else if (look.filled == false) tr("Off") else "·", color = p.text, fontSize = Type.s32, fontWeight = FontWeight.SemiBold, modifier = Modifier.padding(start = Space.s12))
            }
        }
        BoardKit.note(t, waiting, said)?.let { Text(it, color = p.muted, fontSize = Type.s12, modifier = Modifier.padding(top = Space.s8)) }
    }
}

/** The controls of a tile's blocks on Home: none, as its view there only shows (home-view); a tap is the card's. */
private val HOME_SHOWS_ONLY = TileControls(act = { _, _, _ -> }, openColor = {}, openChat = null, chatName = null, chatColor = null, chatOutfit = null, imageUrl = { null })

/** One run: the bot's small head, its name and what it did (cut to one line), the time after. */
@Composable
internal fun ActivityLine(r: Run, bot: Bot?) {
    val p = LocalPaper.current
    val said = TodayRuns.said(r)
    Row(
        Modifier.fillMaxWidth().widthIn(max = 720.dp).testTag(ACTIVITY_LINE).drawBehind { drawLine(p.line, Offset(0f, size.height), Offset(size.width, size.height), 1.dp.toPx()) }.padding(vertical = Space.s12),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Space.s12),
    ) {
        BotFigure(bot?.color, TodayRuns.figureState(r), 24, bot?.outfit)
        Text(buildAnnotatedString {
            withStyle(SpanStyle(color = p.text, fontWeight = FontWeight.SemiBold)) { append(bot?.name ?: r.botName) }
            append("  $said")
        }, color = p.muted, fontSize = Type.s16, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
        Text(shortTime(r.startedAt), color = p.faint, fontSize = Type.s12, maxLines = 1)
    }
}
