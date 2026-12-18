package dev.botdot.app.ui

import dev.botdot.app.data.ListWidth
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.wrapContentHeight
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.GridView
import androidx.compose.material.icons.outlined.Notifications
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import kotlinx.coroutines.launch
import androidx.compose.runtime.setValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.botdot.app.data.CHIEF_COLOR
import dev.botdot.app.data.Keypad
import dev.botdot.app.data.ListLayout
import dev.botdot.app.data.tr
import sh.calvin.reorderable.ReorderableItem
import sh.calvin.reorderable.rememberReorderableLazyListState

// The list of a wide window (ADR 283), the web page's: the Board, the Chief of Staff and Needs you first, then the
// pages of Keypad.pages, each bot and group a row with its head, its name and its status line. The rows' order, their
// digits and their status are the keypad's pure rules; this file only draws them.

/** The tags of the list's rows of the top group (the tests of the list). */
internal const val NAV_BOARD = "nav-board"
internal const val NAV_CHIEF = "nav-chief"
internal const val NAV_NEEDS = "nav-needs"

/** What a row of the top group stands for: a mark (an icon, or the Chief's head) before its name. */
internal sealed interface NavMark {
    data class Icon(val icon: ImageVector) : NavMark
    data object ChiefHead : NavMark
}

internal val BOARD_MARK = NavMark.Icon(Icons.Outlined.GridView)
internal val NEEDS_MARK = NavMark.Icon(Icons.Outlined.Notifications)

/**
 * A row of the list's top group (Board, the Chief, Needs you): its mark, its name and what stands after it ([after]: a
 * count, or the dots of new replies). [active]: its page is the one in the main panel, so the row is raised.
 */
@Composable
internal fun NavRow(mark: NavMark, name: String, active: Boolean, tag: String, busy: Boolean = false, after: @Composable () -> Unit = {}, onClick: () -> Unit) {
    val p = LocalPaper.current
    val shape = Radius.card
    val shows = LocalListShows.current
    Row(
        Modifier.fillMaxWidth().padding(horizontal = Space.s8).then(if (active) Modifier.lifted(shape, p.raise2) else Modifier.clip(shape))
            .semantics { selected = active }.testTag(tag).clickable(onClickLabel = name, onClick = onClick).padding(horizontal = Space.s8, vertical = Space.s8),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = if (shows == ListWidth.Shows.FIGURES) Arrangement.Center else Arrangement.Start,
    ) {
        Box(Modifier.size(40.dp), contentAlignment = Alignment.Center) {
            when (mark) {
                is NavMark.Icon -> Icon(mark.icon, null, tint = p.muted, modifier = Modifier.size(24.dp))
                NavMark.ChiefHead -> BotFigure(CHIEF_COLOR, if (busy) "working" else "idle", 40, dev.botdot.app.data.FigureDef.CHIEF)
            }
        }
        if (shows != ListWidth.Shows.FIGURES) {
            Spacer(Modifier.size(10.dp))
            Text(name, color = p.text, fontSize = Type.s16, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
            after()
        }
    }
}

/** A thin line between the groups of the list. */
@Composable
internal fun ListSeparator() {
    Box(Modifier.fillMaxWidth().padding(horizontal = Space.s16, vertical = Space.s8).height(1.dp).background(LocalPaper.current.line))
}

/**
 * A bot's or a group's row in the list: its head, its name with the dots of its new replies after it, and under the name
 * its status line ([KeyLook.status]): a dot in the state's colour and the status's words, or while it works what it
 * does. [active]: its chat is the one in the main panel. [number]: its digit (1 to 9), shown while a hardware keyboard is
 * attached; 0: none. [lifted]: it is being dragged; the list shows where it lands as it moves.
 */
@Composable
internal fun PanelRow(look: KeyLook, active: Boolean, modifier: Modifier = Modifier, number: Int = 0, lifted: Boolean = false, onClick: () -> Unit) {
    val p = LocalPaper.current
    val shape = Radius.card
    val shows = LocalListShows.current
    val lift by animateFloatAsState(if (lifted) 1f else 0f, spring(dampingRatio = 0.7f, stiffness = Spring.StiffnessMediumLow), label = "lift")
    val pop = donePop(look.status.kind)
    if (shows == ListWidth.Shows.FIGURES) {
        // A list of figures: the head alone in the middle, the dots of a new reply under it.
        Column(
            Modifier.fillMaxWidth().padding(horizontal = Space.s4).graphicsLayer { scaleX = 1f + 0.03f * lift; scaleY = scaleX }
                .then(if (active) Modifier.lifted(shape, p.raise2) else Modifier.clip(shape)).then(modifier)
                .semantics { selected = active }.clickable(onClickLabel = look.name, onClick = onClick).padding(top = Space.s8, bottom = Space.s4),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            KeyHead(look, 40)
            Box(Modifier.height(9.dp), contentAlignment = Alignment.Center) { if (!look.asks) UnreadDots(look.unread, look.color) }
        }
        return
    }
    Row(
        Modifier.fillMaxWidth().padding(horizontal = Space.s8).graphicsLayer { scaleX = pop + 0.03f * lift; scaleY = scaleX }
            .then(if (lift > 0.01f) Modifier.shadowed(p.sh.md, shape).background(p.panel.copy(alpha = lift), shape) else Modifier)
            .then(if (active) Modifier.lifted(shape, p.raise2) else Modifier.clip(shape)).then(modifier)
            .semantics { selected = active }.clickable(onClickLabel = look.name, onClick = onClick).padding(horizontal = Space.s8, vertical = Space.s8),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        KeyHead(look, 40)
        Spacer(Modifier.size(10.dp))
        Column(Modifier.weight(1f)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(look.name, color = p.text, fontSize = Type.s16, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false).testTag(KEY_NAME))
                // What asks the owner says so in its status line: the dots are for what is only new.
                if (!look.asks) UnreadDots(look.unread, look.color, Modifier.padding(start = Space.s8))
                Spacer(Modifier.weight(1f))
                if (number in 1..9) Text("$number", color = p.faint, fontSize = Type.s12, fontFamily = FontFamily.Monospace, modifier = Modifier.padding(start = Space.s8))
            }
            if (shows == ListWidth.Shows.ALL) StatusLine(look)
        }
    }
}

/**
 * A row's status line (#664): a dot in the state's colour and the status's muted words (#724), or while it works what it
 * does now (and which member, for a group). Needs you, the one that asks for the owner, keeps its amber and weight 600.
 * TalkBack reads the status's words and its time.
 */
@Composable
private fun StatusLine(look: KeyLook) {
    val p = LocalPaper.current
    val kind = look.status.kind
    val loud = Keypad.loud(kind)
    val live = kind == Keypad.StatusKind.WORKING && look.line.isNotBlank()
    val text = if (!live) look.status.text else if (look.who.isNotEmpty()) "${look.who}: ${look.line}" else look.line
    val said = listOf(look.status.text, look.time).filter { it.isNotEmpty() }.joinToString(", ")
    Row(Modifier.padding(top = Space.s4).testTag(KEY_STATE).semantics(mergeDescendants = true) { contentDescription = if (live) "$said: $text" else said },
        verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(6.dp).clip(CircleShape).background(statusDot(kind, p)))
        Spacer(Modifier.width(Space.s8))
        Text(text, color = if (loud) p.warnText else p.muted, fontSize = Type.s12, fontWeight = if (loud) FontWeight.SemiBold else FontWeight.Normal, lineHeight = Type.line16, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

/** The heading of a page that is no Pinned one: the page's name, how many keys it holds, and a chevron that folds it; folded, a green dot says one of its bots works. */
@Composable
private fun PageHeading(page: Keypad.Page, folded: Boolean, onFold: (() -> Unit)?) {
    val p = LocalPaper.current
    val shows = LocalListShows.current
    if (shows == ListWidth.Shows.FIGURES) {
        // A list of figures has no room for a page's name: a line stands where it begins.
        Box(Modifier.fillMaxWidth().padding(horizontal = Space.s16, vertical = Space.s8).height(1.dp).background(p.line))
        return
    }
    Row(
        Modifier.fillMaxWidth().then(if (onFold != null) Modifier.clickable(onClickLabel = if (folded) tr("Show this category") else tr("Hide this category"), onClick = onFold) else Modifier)
            .padding(start = Space.s16, end = Space.s16, top = Space.s12, bottom = Space.s4).testTag(PAGE_HEADING),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(page.name, color = p.muted, fontSize = Type.s14, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false))
        if (onFold != null) Text("▾", color = p.faint, fontSize = Type.s12, modifier = Modifier.padding(start = Space.s8).rotate(if (folded) -90f else 0f))
        Text(page.keys.size.toString(), color = p.faint, fontSize = Type.s12, modifier = Modifier.padding(start = Space.s8))
        if (folded && page.keys.any { it is Keypad.Key.OfBot && it.bot.running }) Box(Modifier.padding(start = Space.s8).size(7.dp).clip(CircleShape).background(p.ok).testTag(FOLDED_BUSY))
    }
}

/** The tag of a page's heading (the tests of the list); [FOLDED_BUSY] is the green dot on a folded one while one of its bots works. */
internal const val PAGE_HEADING = "page-heading"

private const val PAGE = "page:"

/** The Board row of the wide list is the active one while Home (or the Board's page) is in the main panel. */
internal const val BOARD = "board"

/** The Chief's row is the active one while its chat is in the main panel. */
internal const val CHIEF_ROW = "chief"

/**
 * The list under the top group: [pages] ([Keypad.pages]) as headed groups of [PanelRow]s, the Pinned page first and
 * without a heading, a category's heading folding it (#171). Press and hold a row, then drag it to another place or
 * page: where it lands is [Keypad.move], saved by [onMove] (it returns once the list is read again, and the row then stands where the list puts it); nothing is called when it
 * would stay where it is. [lead]: the rows above the pages (the Board, the Chief, Needs you). [digits]: the digit of a
 * row, shown while a hardware keyboard is attached. [active]: the row whose chat is in the main panel.
 */
@Composable
internal fun PanelList(
    pages: List<Keypad.Page>, active: String?, look: (Keypad.Key) -> KeyLook, folded: Set<String>, onFold: (Keypad.Page) -> Unit,
    onKey: (Keypad.Key) -> Unit, onMove: suspend (Keypad.Key, ListLayout.Place) -> Unit, modifier: Modifier = Modifier, digitsShown: Boolean = false,
    all: List<Keypad.Page> = pages, movable: Boolean = true,
    lead: LazyListScope.() -> Unit,
) {
    val haptic = LocalHapticFeedback.current
    val keyById = remember(pages) { pages.flatMap { it.keys }.associateBy { it.id } }
    val digits = remember(all, folded) { Keypad.digits(all, Keypad.shownKeys(all, folded)) } // as the keyboard opens them: by every page, filtered or not
    // The rows as they stand: each page's marker, then its keys (none while it is folded). While a row is dragged, this is the order you see.
    val flat = remember(pages, folded) { pages.flatMapIndexed { i, page -> listOf("$PAGE$i") + (if (Keypad.isFolded(page, folded)) emptyList() else page.keys.map { it.id }) } }
    val order = remember(flat) { mutableStateListOf<String>().apply { addAll(flat) } }
    val scope = rememberCoroutineScope()
    val rows by rememberUpdatedState(flat)
    var dragging by remember { mutableStateOf<String?>(null) }
    val listState = rememberLazyListState()
    val reorder = rememberReorderableLazyListState(listState) { from, to ->
        val a = order.indexOf(from.key as? String ?: return@rememberReorderableLazyListState)
        val b = order.indexOf(to.key as? String ?: return@rememberReorderableLazyListState)
        if (a < 0 || b < 0) return@rememberReorderableLazyListState
        order.add(b, order.removeAt(a))
        haptic.performHapticFeedback(HapticFeedbackType.SegmentFrequentTick)
    }
    // Let go: where the row ended up ([landing]), saved by whoever draws the list; a row that stays goes back.
    fun dropped() {
        val id = dragging ?: return
        dragging = null
        haptic.performHapticFeedback(HapticFeedbackType.GestureEnd)
        val place = landing(order, id, pages, folded)
        if (place == null) { order.clear(); order.addAll(flat); return } // it stays where it was
        // Saved, or not: the rows stand as the list says then (a save that failed leaves the same pages, so the row goes back).
        scope.launch { onMove(keyById.getValue(id), place); order.clear(); order.addAll(rows) }
    }
    LazyColumn(modifier.fillMaxSize().testTag(PANEL_LIST), state = listState, contentPadding = WindowInsets.navigationBars.asPaddingValues()) {
        lead()
        items(order, key = { it }) { e ->
            if (e.startsWith(PAGE)) {
                val i = e.removePrefix(PAGE).toInt()
                val page = pages.getOrNull(i) ?: return@items
                ReorderableItem(reorder, key = e) {
                    // Pinned has no heading: its keys stand right under the Chief's group, and a row dragged above the first heading is pinned.
                    if (page.kind != Keypad.Kind.PINNED) PageHeading(page, Keypad.isFolded(page, folded), onFold = Keypad.foldName(page)?.let { { onFold(page) } })
                }
            } else {
                val k = keyById[e] ?: return@items
                ReorderableItem(reorder, key = e) { lifted ->
                    PanelRow(look(k), active = k.id == active, number = if (digitsShown) Keypad.digitOf(digits, k) else 0, lifted = lifted,
                        modifier = Modifier.longPressDraggableHandle(
                            enabled = movable,
                            onDragStarted = { dragging = k.id; haptic.performHapticFeedback(HapticFeedbackType.GestureThresholdActivate) },
                            onDragStopped = { dropped() },
                        )) { onKey(k) }
                }
            }
        }
    }
}

/** The tag of the list's rows, which scroll (the tests of the list). */
internal const val PANEL_LIST = "panel-list"

/**
 * Where the row [id] landed in [order] (each page's marker, then its keys, as the list shows them while one is dragged): under
 * the heading it stands below, at the place it has there ([Keypad.move]; on a folded page, last). null: it stays where it was,
 * or is no row of [pages].
 */
internal fun landing(order: List<String>, id: String, pages: List<Keypad.Page>, folded: Set<String>): ListLayout.Place? {
    val key = pages.flatMap { it.keys }.firstOrNull { it.id == id } ?: return null
    val at = order.indexOf(id)
    var page = -1
    var before = 0
    for (j in 0 until at) {
        val e = order[j]
        if (e.startsWith(PAGE)) { page = e.removePrefix(PAGE).toInt(); before = 0 } else before++
    }
    if (page !in pages.indices) return null
    return Keypad.move(pages, key, page, before.takeUnless { Keypad.isFolded(pages[page], folded) })
}

/**
 * The top group of the list (ADR 283): the Board, which opens Home, the Chief of Staff and Needs you with how many wait
 * ([needs]); under it a line. [active]: [BOARD], the Chief ([CHIEF_ROW]), or none of them.
 */
internal fun LazyListScope.topGroup(active: String?, chiefName: String, chiefBusy: Boolean, chiefUnread: Int, needs: Int, onBoard: () -> Unit, onChief: () -> Unit, onNeeds: () -> Unit, catchUp: (@Composable () -> Unit)? = null) {
    item(key = "nav-board") { NavRow(BOARD_MARK, dev.botdot.app.data.BoardWords.NAME, active == BOARD, NAV_BOARD, onClick = onBoard) }
    item(key = "nav-chief") { NavRow(NavMark.ChiefHead, chiefName, active == CHIEF_ROW, NAV_CHIEF, busy = chiefBusy, after = { UnreadDots(chiefUnread, CHIEF_COLOR) }, onClick = onChief) }
    if (catchUp != null) item(key = "catch-up") { catchUp() }
    item(key = "nav-needs") { NavRow(NEEDS_MARK, tr("Needs you"), false, NAV_NEEDS, after = { CountChip(needs, hot = true) }, onClick = onNeeds) }
    item(key = "nav-sep") { ListSeparator() }
}

/**
 * The list's switch over its bots (#2074): All, or Waiting on me with how many wait ([count], none: no number), as the
 * web page's. A segmented group: TalkBack says which is on. [on]: only those that wait are shown.
 */
@Composable
internal fun WaitingSwitch(on: Boolean, count: Int, modifier: Modifier = Modifier, onChange: (Boolean) -> Unit) {
    val p = LocalPaper.current
    Row(modifier.fillMaxWidth().clip(Radius.card).background(p.sunk).padding(Space.s4).selectableGroup().testTag(WAITING_SWITCH)) {
        listOf(false, true).forEach { waiting ->
            val picked = waiting == on
            Row(Modifier.weight(1f).clip(Radius.small).background(if (picked) p.raise2 else Color.Transparent).selectable(selected = picked, role = Role.RadioButton) { onChange(waiting) }
                .heightIn(min = 36.dp), horizontalArrangement = Arrangement.Center, verticalAlignment = Alignment.CenterVertically) {
                Text(if (waiting) tr("Waiting on me") else tr("All"), color = if (picked) p.text else p.muted, fontSize = Type.s12, fontWeight = if (picked) FontWeight.SemiBold else FontWeight.Normal, maxLines = 1)
                if (waiting && count > 0) Text("$count", color = p.dotText, fontSize = Type.s12, modifier = Modifier.padding(start = Space.s4))
            }
        }
    }
}

/** Waiting on me, with nothing that waits: it says so, and Show all turns the switch off. */
@Composable
internal fun NothingWaits(modifier: Modifier = Modifier, onShowAll: () -> Unit) {
    val p = LocalPaper.current
    Row(modifier.fillMaxWidth().padding(horizontal = Space.s16, vertical = Space.s12), verticalAlignment = Alignment.CenterVertically) {
        Text(tr("No bot waits on you."), color = p.muted, fontSize = Type.s14, modifier = Modifier.weight(1f, fill = false))
        Text(tr("Show all"), color = p.text, fontSize = Type.s14, fontWeight = FontWeight.SemiBold,
            modifier = Modifier.clickable(onClickLabel = tr("Show all"), onClick = onShowAll).heightIn(min = 44.dp).padding(horizontal = Space.s8).wrapContentHeight(Alignment.CenterVertically))
    }
}

/** The tag of the list's switch (the tests of the list). */
internal const val WAITING_SWITCH = "waiting-switch"
