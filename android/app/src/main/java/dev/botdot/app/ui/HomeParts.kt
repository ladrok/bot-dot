package dev.botdot.app.ui

import dev.botdot.app.data.ListWidth
import dev.botdot.app.data.BoardKit
import dev.botdot.app.data.BoardWords
import dev.botdot.app.data.tileColor
import dev.botdot.app.data.without
import dev.botdot.app.data.stripTiles
import dev.botdot.app.data.stripKpi
import dev.botdot.app.data.stripNote
import dev.botdot.app.data.NOTE_LINES
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import dev.botdot.app.data.Bot
import dev.botdot.app.data.tr
import dev.botdot.app.data.trn
import kotlinx.serialization.json.JsonElement

// The pieces of the home screen that the list's rows and a phone's keys share (HomeScreen, KeypadSections).

/**
 * A big figure on top of the list: the Chief, or a bot you pinned, with its new replies' dots under its head and its
 * name below. One that [asks] the owner something has the mark at its head's corner, and no dots: it has no line to say it in.
 * [picture]: what stands in the head's place (a group's members).
 */
@Composable
internal fun Pin(color: String?, state: String, name: String, modifier: Modifier = Modifier, active: Boolean = false, lifted: Boolean = false, outfit: JsonElement? = null, unread: Int = 0, asks: Boolean = false, picture: (@Composable () -> Unit)? = null, onClick: () -> Unit) {
    val p = LocalPaper.current
    val lift by animateFloatAsState(if (lifted) 1f else 0f, spring(dampingRatio = 0.7f, stiffness = Spring.StiffnessMediumLow), label = "lift")
    val shape = Radius.card
    val figures = LocalListShows.current == ListWidth.Shows.FIGURES // no room for its name
    Column(
        Modifier.width(if (figures) 64.dp else 74.dp).graphicsLayer { scaleX = 1f + 0.1f * lift; scaleY = scaleX }.then(if (active) Modifier.lifted(shape, p.raise2) else Modifier.clip(shape))
            .then(modifier).clickable(onClickLabel = name, onClick = onClick).padding(horizontal = Space.s4, vertical = Space.s8),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Box {
            if (picture != null) picture() else BotFigure(color, state, 52, outfit)
            if (asks) AsksMark(color, Modifier.align(Alignment.TopEnd))
        }
        // The dots have their room between the head and the name whether there are any, so a new reply moves nothing.
        Box(Modifier.height(9.dp), contentAlignment = Alignment.Center) { if (!asks) UnreadDots(unread, color) }
        if (!figures) Text(name, color = p.muted, fontSize = Type.s12, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

/** The test tag of the catch-up line. */
internal const val CATCH_UP = "catch-up"

/**
 * The catch-up line (CatchUp, ADR 299): one quiet line under the Chief's row, in the server's words; a tap opens what it points to. It is botdot's
 * state line, not a message: no dot, no sound, in no chat.
 */
@Composable
internal fun CatchUpRow(line: dev.botdot.app.data.CatchUpLine, modifier: Modifier = Modifier, onClick: () -> Unit) {
    val p = LocalPaper.current
    Text(line.text, color = p.muted, fontSize = Type.s12, maxLines = 1, overflow = TextOverflow.Ellipsis,
        modifier = modifier.fillMaxWidth().clickable(onClickLabel = line.text, onClick = onClick).padding(horizontal = Space.s16, vertical = Space.s4).testTag(CATCH_UP))
}

/**
 * A row of the list: a bot, or a group. [picture]: what stands in the head's place (a group's members). [who]: the
 * bot named before the line under the name ("Coder: …"), in a group's row.
 */
@Composable
internal fun Contact(color: String?, state: String, name: String, sub: String, time: String = "", modifier: Modifier = Modifier, active: Boolean = false, lifted: Boolean = false, outfit: JsonElement? = null, unread: Int = 0, asks: Boolean = false, who: String = "", picture: (@Composable () -> Unit)? = null, onClick: () -> Unit) {
    val p = LocalPaper.current
    // Picked up to drag: the row grows a little and floats on a card; its figure pulses once. Let go: it settles back.
    val lift by animateFloatAsState(if (lifted) 1f else 0f, spring(dampingRatio = 0.7f, stiffness = Spring.StiffnessMediumLow), label = "lift")
    val pulse = remember { Animatable(1f) }
    LaunchedEffect(lifted) {
        if (lifted) { pulse.animateTo(1.25f, tween(140)); pulse.animateTo(1f, spring(dampingRatio = 0.4f, stiffness = Spring.StiffnessMediumLow)) }
    }
    val shape = Radius.card
    val shows = LocalListShows.current
    // A list of figures: the figure alone in the middle, the mark at its corner or the dots under it, as a big figure's.
    if (shows == ListWidth.Shows.FIGURES) {
        Column(
            Modifier.fillMaxWidth().padding(horizontal = Space.s4)
                .graphicsLayer { scaleX = 1f + 0.03f * lift; scaleY = scaleX }
                .then(if (active) Modifier.lifted(shape, p.raise2) else Modifier.clip(shape))
                .then(modifier).clickable(onClickLabel = name, onClick = onClick).padding(top = Space.s8, bottom = Space.s4),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Box(Modifier.graphicsLayer { scaleX = pulse.value; scaleY = pulse.value }) {
                if (picture != null) picture() else BotFigure(color, state, 40, outfit)
                if (asks) AsksMark(color, Modifier.align(Alignment.TopEnd))
            }
            Box(Modifier.height(9.dp), contentAlignment = Alignment.Center) { if (!asks) UnreadDots(unread, color) }
        }
        return
    }
    Row(
        Modifier.fillMaxWidth().padding(horizontal = Space.s8)
            .graphicsLayer { scaleX = 1f + 0.03f * lift; scaleY = scaleX }
            .then(if (lift > 0.01f) Modifier.shadow(8.dp * lift, shape).background(p.panel.copy(alpha = lift), shape) else Modifier)
            .then(if (active) Modifier.lifted(shape, p.raise2) else Modifier.clip(shape))
            .then(modifier).clickable(onClick = onClick).padding(horizontal = Space.s8, vertical = Space.s8),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.graphicsLayer { scaleX = pulse.value; scaleY = pulse.value }) { if (picture != null) picture() else BotFigure(color, state, 40, outfit) }
        Spacer(Modifier.size(10.dp))
        Column(Modifier.weight(1f)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(name, color = p.text, fontSize = Type.s16, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
                if (time.isNotEmpty() && shows == ListWidth.Shows.ALL) Text(time, color = p.faint, fontSize = Type.s12, maxLines = 1, modifier = Modifier.padding(start = Space.s8))
                // It asks the owner something: the mark, in place of the dots. Else one dot per new reply, after the time.
                if (asks) AsksMark(color, Modifier.padding(start = Space.s8)) else UnreadDots(unread, color, Modifier.padding(start = Space.s8))
            }
            // What it asks stands out from what a bot last said: the list's stronger colour, as on the web page.
            val line = if (who.isEmpty()) androidx.compose.ui.text.AnnotatedString(sub) else buildAnnotatedString {
                withStyle(SpanStyle(color = p.text, fontWeight = FontWeight.SemiBold)) { append("$who: ") }
                append(sub)
            }
            if (sub.isNotBlank() && shows == ListWidth.Shows.ALL) Text(line, color = if (asks) p.text else if (state == "working") p.okText else p.muted, fontWeight = if (asks) FontWeight.SemiBold else null,
                fontSize = Type.s14, lineHeight = Type.line20, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
    }
}

/** The mark of a bot that asks the owner something: round, in the bot's colour, holding "?". */
@Composable
internal fun AsksMark(color: String?, modifier: Modifier = Modifier) {
    Box(modifier.size(18.dp).clip(CircleShape).background(parseColor(color, LocalPaper.current.faint)).semantics { contentDescription = tr("Asks you") }, contentAlignment = Alignment.Center) {
        Text("?", color = Color.White, fontSize = Type.s12, lineHeight = Type.line16, fontWeight = FontWeight.SemiBold)
    }
}

/**
 * The Board's strip at the top of the list: each tile's dot and name, and a value's value (a switch's dot is
 * filled when it's on). As many as fit whole, or the first cut short; a tap opens the Board. With no tile to show it says so
 * ("Board · Nothing on it yet"); not there before the Board has loaded.
 */
@Composable
internal fun DashboardStrip(dash: dev.botdot.app.data.Dashboard?, bots: List<Bot>, onClick: () -> Unit) {
    val p = LocalPaper.current
    val tiles = stripTiles(dash) ?: return
    // A list of figures: the Board's mark, four small squares, in place of its tiles.
    if (LocalListShows.current == ListWidth.Shows.FIGURES) {
        Box(Modifier.fillMaxWidth().padding(horizontal = Space.s8, vertical = Space.s4).clip(Radius.card).clickable(onClickLabel = BoardWords.NAME, onClick = onClick).padding(vertical = Space.s12), contentAlignment = Alignment.Center) {
            Column(verticalArrangement = Arrangement.spacedBy(Space.s4)) {
                repeat(2) { Row(horizontalArrangement = Arrangement.spacedBy(Space.s4)) { repeat(2) { Box(Modifier.size(7.dp).border(1.5.dp, p.muted, RoundedCornerShape(2.dp))) } } }
            }
        }
        return
    }
    Row(Modifier.fillMaxWidth().padding(horizontal = Space.s12, vertical = Space.s4).clip(Radius.card).clickable(onClick = onClick)
        .padding(horizontal = Space.s8, vertical = Space.s12), verticalAlignment = Alignment.CenterVertically) {
        if (tiles.isEmpty()) Text(buildAnnotatedString {
            withStyle(SpanStyle(color = p.text, fontWeight = FontWeight.SemiBold)) { append(BoardWords.NAME) }
            append(" · ${BoardWords.NOTHING}")
        }, color = p.muted, style = MaterialTheme.typography.bodyMedium, maxLines = 1, overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
        else FitRow(Modifier.weight(1f), gap = 14.dp) {
            for (t in tiles) {
                val c = parseColor(tileColor(t, dash?.tiles.orEmpty(), bots), p.faint)
                // Its dot and first value as its look has them (a light's own colour, a value's level).
                val look = t.look?.dot
                val dot = tint(look?.color, c)
                val off = look != null && look.filled != true
                val text = t.look?.short.orEmpty()
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Box(Modifier.size(8.dp).clip(CircleShape).then(if (off) Modifier.border(1.5.dp, dot, CircleShape) else Modifier.background(dot)))
                    Spacer(Modifier.size(6.dp))
                    Text(buildAnnotatedString {
                        append(t.title)
                        if (text.isNotEmpty()) withStyle(SpanStyle(color = p.text, fontWeight = FontWeight.SemiBold)) { append(" $text") }
                    }, color = p.muted, style = MaterialTheme.typography.bodyMedium, maxLines = 1, softWrap = false, overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis)
                }
            }
        }
        Spacer(Modifier.size(8.dp))
        Text("›", color = p.faint, style = MaterialTheme.typography.bodyMedium)
    }
}

/**
 * The Board's numbers over the keys, on the keypad and a phone (#397, #636): each tile's title over its first number
 * ([stripKpi]) with its sparkline or bar where there is room, or its dot (a switch On or Off), with no box around
 * them. Columns of one grid ([boardColumns]), a value in words two of them wide and a long one the whole row
 * ([boardSpan], [boardRows]), as many rows as it takes: none is cut off. A tap opens the Board; with no tile it says
 * so. Not there before the Board has loaded. A long press chooses its tiles ([onEdit], #447), where the server can.
 */
@OptIn(androidx.compose.foundation.ExperimentalFoundationApi::class)
@Composable
internal fun BoardCards(dash: dev.botdot.app.data.Dashboard?, bots: List<Bot>, onClick: () -> Unit, onEdit: (() -> Unit)? = null) {
    val p = LocalPaper.current
    val tiles = stripTiles(dash) ?: return
    if (tiles.isEmpty()) {
        Text(buildAnnotatedString {
            withStyle(SpanStyle(color = p.text, fontWeight = FontWeight.SemiBold)) { append(BoardWords.NAME) }
            append(" · ${BoardWords.NOTHING}")
        }, color = p.muted, style = MaterialTheme.typography.bodyMedium, maxLines = 1, modifier = Modifier.fillMaxWidth().combinedClickable(onClick = onClick, onLongClick = onEdit).padding(horizontal = Space.s16, vertical = Space.s12))
        return
    }
    androidx.compose.foundation.layout.BoxWithConstraints(Modifier.fillMaxWidth().padding(horizontal = Space.s12, vertical = Space.s4).testTag(BOARD_CARDS)) {
        val cols = boardColumns(maxWidth.value)
        val narrow = maxWidth < PHONE_BOARD // a phone: the numbers alone
        val spans = tiles.map { if (stripNote(it) != null) boardNoteSpan(cols, maxWidth.value) else boardSpan(stripKpi(it)?.text, cols) }
        Column {
            for (row in boardRows(spans, cols)) Row(Modifier.fillMaxWidth()) {
                for (n in row) {
                    val t = tiles[n]
                    val c = parseColor(tileColor(t, dash?.tiles.orEmpty(), bots), p.faint)
                    Box(Modifier.weight(spans[n].toFloat()).clip(Radius.card).combinedClickable(onClickLabel = BoardWords.NAME, onClick = onClick, onLongClickLabel = if (onEdit != null) HOME_TILES else null, onLongClick = onEdit).padding(horizontal = Space.s8, vertical = Space.s8)) {
                        val kpi = stripKpi(t)
                        val note = stripNote(t)
                        if (kpi != null) KitKpi(if (narrow) kpi.copy(points = emptyList(), ratio = null) else kpi, tint(kpi.color, c), compact = true, small = true)
                        else if (note != null) Column(verticalArrangement = Arrangement.spacedBy(Space.s4)) {
                            Text(t.title, color = p.muted, fontSize = Type.s12, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            NoteText(note)
                        }
                        else Column(verticalArrangement = Arrangement.spacedBy(Space.s4)) {
                            Text(t.title, color = p.muted, fontSize = Type.s12, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            val look = t.look?.dot
                            val dot = tint(look?.color, c)
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Box(Modifier.size(10.dp).clip(CircleShape).then(if (look != null && look.filled != true) Modifier.border(1.5.dp, dot, CircleShape) else Modifier.background(dot)))
                                if (look?.big == true) Text(if (look.filled == true) tr("On") else if (look.filled == false) tr("Off") else "·", color = p.text, fontSize = Type.s20, fontWeight = FontWeight.SemiBold, modifier = Modifier.padding(start = Space.s8))
                            }
                        }
                    }
                }
                val left = cols - row.sumOf { spans[it] }
                if (left > 0) Spacer(Modifier.weight(left.toFloat()))
            }
        }
    }
}

/** A note's text on the strip (#1505): plain, folded to its block's lines, fading at the bottom when there is more. */
@Composable
internal fun NoteText(b: dev.botdot.app.data.Block) {
    val p = LocalPaper.current
    var more by remember(b.text, b.lines) { mutableStateOf(false) }
    Text(BoardKit.plain(b.text.orEmpty()), color = p.text, fontSize = Type.s12, lineHeight = Type.s12 * 1.45f, maxLines = b.lines ?: NOTE_LINES, overflow = TextOverflow.Clip,
        onTextLayout = { more = it.hasVisualOverflow },
        modifier = Modifier.fillMaxWidth().testTag(if (more) NOTE_FADES else NOTE_TEXT).then(if (more) Modifier.graphicsLayer { compositingStrategy = CompositingStrategy.Offscreen }.drawWithContent {
            drawContent()
            drawRect(Brush.verticalGradient(listOf(Color.Black, Color.Transparent), startY = size.height * 0.5f, endY = size.height), blendMode = BlendMode.DstIn)
        } else Modifier))
}

/** The tags of a note's text on the strip, and of one that fades (it has more). */
internal const val NOTE_TEXT = "board-note"
internal const val NOTE_FADES = "board-note-fades"

/** Below this width the Board's numbers stand without their sparklines, three a row. */
private val PHONE_BOARD = dev.botdot.app.data.BoardGrid.PHONE.dp

/** How many columns the Board's numbers over the keys have in [width] dp ([dev.botdot.app.data.BoardGrid], shared with the iPhone). */
internal fun boardColumns(width: Float): Int = dev.botdot.app.data.BoardGrid.columns(width)

/** How many of [cols] columns a number takes ([dev.botdot.app.data.BoardGrid.span]). */
internal fun boardSpan(text: String?, cols: Int): Int = dev.botdot.app.data.BoardGrid.span(text, cols)

/** How many of [cols] columns a note's text takes in [width] dp ([dev.botdot.app.data.BoardGrid.noteSpan]). */
internal fun boardNoteSpan(cols: Int, width: Float): Int = dev.botdot.app.data.BoardGrid.noteSpan(cols, width)

/** The rows of a grid of [cols] columns ([dev.botdot.app.data.BoardGrid.rows]). */
internal fun boardRows(spans: List<Int>, cols: Int): List<List<Int>> = dev.botdot.app.data.BoardGrid.rows(spans, cols)

/** The tag of the Board's numbers over the keys (KeypadUiTest). */
internal const val BOARD_CARDS = "board-cards"
/** What a long press on the strip does, for TalkBack, and the sheet's name (#447). */
internal val HOME_TILES: String get() = tr("Tiles on home")

/**
 * Needs you over the keys (#636): one warm card, a row per thing that waits, its bot's head and what it wants. A
 * permission a bot asks for is all its row says, so the row answers it with No and Allow ([onAnswer]: its id and the
 * answer); a tap on its words opens the chat its card stands in ([onChat]: the group it was asked in, else its bot's), where
 * the card says what it is about. A missing app's row has its card's main button (Connect, Open Connectors) in place
 * of Review, and its words open that chat too. A tap on any other row opens Needs you ([onReview]), where its card
 * shows the rest. The first [NEEDS_ROWS] rows, then how many more.
 */
@Composable
internal fun NeedsRows(waiting: List<dev.botdot.app.data.Waiting>, projectOf: (dev.botdot.app.data.Waiting) -> dev.botdot.app.data.Spaces.Space? = { null }, onReview: () -> Unit, onChat: (dev.botdot.app.data.Waiting) -> Unit = { onReview() }, onAnswer: (String, Boolean) -> Unit, onAlways: (String) -> Unit) {
    val p = LocalPaper.current
    val shape = Radius.card
    val chief = chiefNamed()
    val context = androidx.compose.ui.platform.LocalContext.current
    val app = dev.botdot.app.BotDotApp.of(context)
    val needs by app.store.needs.value.collectAsState()
    val openConnectors = LocalOpenConnectors.current
    val scope = rememberCoroutineScope()
    val connects by app.store.connects.at.collectAsState()
    Column(Modifier.fillMaxWidth().padding(horizontal = Space.s12, vertical = Space.s8).raised(shape)) {
        for (w in waiting.take(NEEDS_ROWS)) Row(
            Modifier.fillMaxWidth().then(if (!dev.botdot.app.data.NeedsRows.opensChat(w)) Modifier.clickable(onClickLabel = tr("Needs you"), onClick = onReview) else Modifier)
                .heightIn(min = 52.dp).padding(start = Space.s12, end = Space.s8, top = Space.s8, bottom = Space.s8),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            if (w.color == null) BotFigure(chief.color, "idle", 28, chief.outfit) else BotFigure(w.color, "idle", 28, w.outfit)
            Spacer(Modifier.size(10.dp))
            Box(Modifier.size(6.dp).clip(CircleShape).background(p.warn)) // what was the tinted frame (#723)
            Spacer(Modifier.size(Space.s8))
            val words = if (!dev.botdot.app.data.NeedsRows.opensChat(w)) Modifier else Modifier.clip(Radius.small).clickable(onClickLabel = w.text) { onChat(w) }
            // A rule a bot asks to lift says its whole action, its line and its answers in the server's words, answered on the row (#2558);
            // no row is cut to two lines: what it says is all there is, else its card is a tap away.
            val says = dev.botdot.app.data.NeedsRows.says(w, needs?.asks)
            Column(Modifier.weight(1f).then(words)) {
                Text(w.text, color = p.text, fontSize = Type.s14, lineHeight = Type.line20, fontWeight = if (says != null) FontWeight.SemiBold else FontWeight.Normal)
                says?.lead?.let { Text(it, color = p.muted, fontSize = Type.s12, lineHeight = Type.line16) }
            }
            // An ask from a project's bot, on Home (#841): that project's small square.
            projectOf(w)?.let { s -> Box(Modifier.padding(start = Space.s8).semantics { contentDescription = s.name }) { SpaceSquare(s.name, s.color, 18.dp) } }
            if (says != null) {
                val id = says.id
                Spacer(Modifier.size(6.dp))
                Column(horizontalAlignment = Alignment.End) {
                    says.yes?.let { Text(it, color = p.inkText, fontSize = Type.s14, fontWeight = FontWeight.Normal, modifier = Modifier.clip(Radius.card).background(p.ink).clickable { onAnswer(id, true) }.padding(horizontal = Space.s16, vertical = Space.s8)) }
                    says.always?.let { Text(it, color = p.text, fontSize = Type.s14, fontWeight = FontWeight.Normal, modifier = Modifier.clip(Radius.card).clickable { onAlways(id) }.padding(horizontal = Space.s12, vertical = Space.s8)) }
                    Text(says.no, color = p.muted, fontSize = Type.s14, fontWeight = FontWeight.Normal, modifier = Modifier.clip(Radius.card).clickable { onAnswer(id, false) }.padding(horizontal = Space.s12, vertical = Space.s8))
                }
            } else w.permission?.let { id ->
                Spacer(Modifier.size(6.dp))
                Text(tr("No"), color = p.muted, fontSize = Type.s14, fontWeight = FontWeight.Normal, modifier = Modifier.clip(Radius.card).clickable { onAnswer(id, false) }.padding(horizontal = Space.s12, vertical = Space.s8))
                Text(tr("Allow"), color = p.inkText, fontSize = Type.s14, fontWeight = FontWeight.Normal, modifier = Modifier.clip(Radius.card).background(p.ink).clickable { onAnswer(id, true) }.padding(horizontal = Space.s16, vertical = Space.s8))
            }
            w.act?.let { id ->
                val a = needs?.asks?.firstOrNull { it.id == id }
                val opening = connects[id]?.step == dev.botdot.app.data.NeedsRows.Step.OPENING
                Spacer(Modifier.size(6.dp))
                Text(a?.let { dev.botdot.app.data.Connects.button(connects[id], w.actLabel.orEmpty()) } ?: w.actLabel.orEmpty(), color = p.inkText, fontSize = Type.s14, fontWeight = FontWeight.Normal,
                    modifier = Modifier.clip(Radius.card).background(p.ink).clickable(enabled = a != null && !opening) { a?.let { ConnectAsks.press(scope, app, context, it, openConnectors) } }
                        .padding(horizontal = Space.s16, vertical = Space.s8))
            }
        }
        dev.botdot.app.data.NeedsRows.more(waiting)?.let { more -> Text(more, color = p.warnText, fontSize = Type.s14,
            modifier = Modifier.fillMaxWidth().clickable(onClickLabel = tr("Needs you"), onClick = onReview).padding(horizontal = Space.s16, vertical = Space.s12)) }
    }
}

/** How many of what waits home's Needs you shows as rows (the shared NeedsRows, the iPhone's too). */
internal const val NEEDS_ROWS = dev.botdot.app.data.NeedsRows.ROWS

/** "1 needs you", "3 need you": the Needs you card's first line, the web page's words. */
internal fun needsCount(n: Int) = trn(n, "{n} needs you", "{n} need you")

/** Its children in a row, as many as fit whole: the rest are left out, not cut off. When none fits, the first is cut short. */
@Composable
internal fun FitRow(modifier: Modifier, gap: androidx.compose.ui.unit.Dp, content: @Composable () -> Unit) {
    androidx.compose.ui.layout.Layout(content, modifier) { children, constraints ->
        val space = gap.roundToPx()
        val shown = mutableListOf<Pair<androidx.compose.ui.layout.Placeable, Int>>()
        var x = 0
        // Each child is measured once (Compose allows no more), against the room left plus one pixel: one that comes
        // out wider than the room did not fit whole and is left out. The first gets the whole width, so it is cut
        // short when even it does not fit (a narrow list, #493), rather than the row left blank.
        for (child in children) {
            val at = if (shown.isEmpty()) 0 else x + space
            val room = constraints.maxWidth - at
            if (shown.isNotEmpty() && room <= 0) break
            val it = child.measure(androidx.compose.ui.unit.Constraints(maxWidth = if (shown.isEmpty()) room else room + 1))
            if (it.width > room) break
            shown += it to at
            x = at + it.width
        }
        val h = shown.maxOfOrNull { it.first.height } ?: 0
        layout(constraints.maxWidth, h) { for ((it, at) in shown) it.placeRelative(at, (h - it.height) / 2) }
    }
}
