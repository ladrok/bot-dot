package dev.botdot.app.ui

import dev.botdot.app.data.I18n
import dev.botdot.app.data.without
import dev.botdot.app.data.CHIEF_COLOR
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material.icons.outlined.ExpandMore
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import dev.botdot.app.data.Spaces
import dev.botdot.app.data.tr

/**
 * The spaces (#836, #840) as the screens draw them: [list] the projects with their counts, [current] the space on
 * screen ([Spaces.HOME] or a project's id). [pick] opens a space, [new] starts a project with today's setup. [on]: the
 * botdot has projects (`company`); then the rail and the sheet are there with an empty [list] too, with Home and New
 * project, the way to the first one (#853). Off: no rail, no sheet, and the title is the logo alone. [newBot]: "+" is
 * generic (#853), a new bot (the Chief's new chat, its box started) or a new project.
 */
internal class SpaceWays(val list: List<Spaces.Space>, val current: String, val pick: (String) -> Unit, val new: () -> Unit, val on: Boolean = list.isNotEmpty(), val newBot: () -> Unit = {}) {
    val shown: Boolean get() = on
    val project: Spaces.Space? get() = list.firstOrNull { it.id == current }
}

/**
 * The same [SpaceWays] while the spaces, the one on screen and [on] are the same (#1114): a bot that starts or ends
 * work changes the bot list, not the spaces, and a new SpaceWays then would make the window's NavHost build its
 * graph again. The taps reach the latest [pick], [new] and [newBot].
 */
@Composable
internal fun rememberSpaceWays(list: List<Spaces.Space>, current: String, on: Boolean, pick: (String) -> Unit, new: () -> Unit, newBot: () -> Unit): SpaceWays {
    val pickNow by rememberUpdatedState(pick)
    val newNow by rememberUpdatedState(new)
    val newBotNow by rememberUpdatedState(newBot)
    return remember(list, current, on) { SpaceWays(list, current, pick = { pickNow(it) }, new = { newNow() }, on = on, newBot = { newBotNow() }) }
}

internal const val SPACE_RAIL = "space-rail"
internal const val SPACE_SHEET = "space-sheet"
internal const val SPACE_TITLE = "space-title"
private val RAIL_WIDTH = 60.dp

/** A project's square: its colour, its first letter. */
@Composable
internal fun SpaceSquare(name: String, color: String, size: Dp) {
    val p = LocalPaper.current
    val fill = parseColor(color, p.muted)
    Box(Modifier.size(size).clip(Radius.small).background(fill), contentAlignment = Alignment.Center) {
        Text(I18n.upper(name.take(1)), color = inkOn(fill), fontSize = if (size >= 40.dp) Type.s16 else Type.s12, fontWeight = FontWeight.SemiBold)
    }
}

/** What waits in a space, as a count in the strong dot colour (#1858: it waits for you); nothing while nothing waits. */
@Composable
internal fun SpaceCount(n: Int, modifier: Modifier = Modifier) = CountChip(n, modifier, hot = true)

/**
 * A phone's title (C-4, C-5): the logo on Home, a project's square and name in a project, with a chevron that opens
 * the sheet of spaces. On a botdot without projects: the logo alone.
 */
@Composable
internal fun SpaceTitle(ways: SpaceWays?, busy: Boolean, onOpen: () -> Unit, modifier: Modifier = Modifier) {
    val p = LocalPaper.current
    val project = ways?.project
    if (ways == null || !ways.shown) return Box(modifier) { Logo(busy = busy) }
    Row(modifier.clip(Radius.small).clickable(onClickLabel = tr("Projects"), role = Role.Button, onClick = onOpen).padding(vertical = Space.s4).testTag(SPACE_TITLE),
        verticalAlignment = Alignment.CenterVertically) {
        if (project == null) Logo(busy = busy)
        else {
            SpaceSquare(project.name, project.color, 28.dp)
            Text(project.name, color = p.text, fontSize = Type.s20, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis,
                modifier = Modifier.padding(start = Space.s8).weight(1f, fill = false))
        }
        Icon(Icons.Outlined.ExpandMore, null, tint = p.muted, modifier = Modifier.padding(start = Space.s4).size(20.dp))
    }
}

/** The sheet the title opens (C-6): Home, each project with its count, New project. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun SpaceSheet(ways: SpaceWays, onDismiss: () -> Unit) {
    val p = LocalPaper.current
    ModalBottomSheet(onDismissRequest = onDismiss) {
        Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).navigationBarsPadding().padding(horizontal = Space.s12, vertical = Space.s8).testTag(SPACE_SHEET)) {
            SheetRow(here = ways.current == Spaces.HOME, label = tr("Home"), onClick = { onDismiss(); ways.pick(Spaces.HOME) }) {
                Box(Modifier.size(36.dp).clip(Radius.small).background(p.sunk), contentAlignment = Alignment.Center) { Logo(size = Type.s12) }
            }
            ways.list.forEach { s ->
                SheetRow(here = ways.current == s.id, label = s.name, count = s.asks, onClick = { onDismiss(); ways.pick(s.id) }) { SpaceSquare(s.name, s.color, 36.dp) }
            }
            listOf(tr("New bot") to ways.newBot, tr("New project") to ways.new).forEach { (label, run) ->
                SheetRow(here = false, label = label, onClick = { onDismiss(); run() }) {
                    Box(Modifier.size(36.dp).clip(Radius.small).border(1.dp, p.line2, Radius.small), contentAlignment = Alignment.Center) {
                        Icon(Icons.Filled.Add, null, tint = p.muted, modifier = Modifier.size(20.dp))
                    }
                }
            }
        }
    }
}

@Composable
private fun SheetRow(here: Boolean, label: String, count: Int = 0, onClick: () -> Unit, mark: @Composable () -> Unit) {
    val p = LocalPaper.current
    Row(Modifier.fillMaxWidth().heightIn(min = 52.dp).clip(Radius.card).background(if (here) p.sunk else Color.Transparent)
        .clickable(onClickLabel = label, onClick = onClick).semantics { selected = here }.padding(horizontal = Space.s12, vertical = Space.s8),
        verticalAlignment = Alignment.CenterVertically) {
        mark()
        Text(label, color = p.text, fontSize = Type.s16, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(start = Space.s16).weight(1f))
        SpaceCount(count)
    }
}

/**
 * The rail from 840 dp (C-1, C-2), a dark floating block (#1858): Home (the logo), one square per project with its
 * count, "+" for a new project, and search at its foot. Settings stands apart in a block of its own under it. The
 * space on screen stands on a lighter patch. Shown on a botdot with projects, also before the first one (#853).
 */
@Composable
internal fun SpaceRail(ways: SpaceWays, busy: Boolean, onSearch: () -> Unit, onSettings: () -> Unit) {
    val outer = LocalPaper.current
    val shape = Radius.card
    Column(Modifier.width(RAIL_WIDTH).fillMaxHeight().testTag(SPACE_RAIL), verticalArrangement = Arrangement.spacedBy(Space.s8)) {
        CompositionLocalProvider(LocalPaper provides outer.onRail()) {
            val p = LocalPaper.current
            Column(Modifier.weight(1f).fillMaxWidth().shadowed(p.sh.lg, shape).raised(shape, p.rail).padding(vertical = Space.s12).testTag(SPACE_RAIL_BLOCK),
                horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(Space.s8)) {
                RailItem(here = ways.current == Spaces.HOME, label = tr("Home"), onClick = { ways.pick(Spaces.HOME) }) {
                    Box(Modifier.size(44.dp), contentAlignment = Alignment.Center) { Logo(size = Type.s14, busy = busy) }
                }
                Box(Modifier.width(24.dp).padding(vertical = Space.s4).heightIn(min = 1.dp, max = 1.dp).background(p.line))
                Column(Modifier.weight(1f, fill = false).verticalScroll(rememberScrollState()), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(Space.s8)) {
                    ways.list.forEach { s ->
                        RailItem(here = ways.current == s.id, label = s.name, onClick = { ways.pick(s.id) }) {
                            Box(Modifier.size(44.dp), contentAlignment = Alignment.Center) {
                                SpaceSquare(s.name, s.color, 32.dp)
                                SpaceCount(s.asks, Modifier.align(Alignment.TopEnd).offset(x = 2.dp, y = (-2).dp))
                            }
                        }
                    }
                    // "+": New bot or New project (#853).
                    var menu by remember { mutableStateOf(false) }
                    Box {
                        RailItem(here = false, label = tr("New"), onClick = { menu = true }) {
                            Box(Modifier.size(44.dp), contentAlignment = Alignment.Center) {
                                Icon(Icons.Filled.Add, null, tint = p.text, modifier = Modifier.size(20.dp))
                            }
                        }
                        DropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
                            DropdownMenuItem(text = { Text(tr("New bot"), color = outer.text) }, onClick = { menu = false; ways.newBot() })
                            DropdownMenuItem(text = { Text(tr("New project"), color = outer.text) }, onClick = { menu = false; ways.new() })
                        }
                    }
                }
                Spacer(Modifier.weight(1f))
                RoundButton(Icons.Filled.Search, tr("Search"), onClick = onSearch)
            }
            // Settings, apart: a block of its own at the foot, as dark as the rail.
            Box(Modifier.fillMaxWidth().shadowed(p.sh.lg, shape).raised(shape, p.rail).padding(vertical = Space.s8).testTag(SPACE_RAIL_FOOT), contentAlignment = Alignment.Center) {
                RoundButton(Icons.Filled.Settings, tr("Settings"), onClick = onSettings)
            }
        }
    }
}

internal const val SPACE_RAIL_BLOCK = "space-rail-block"
internal const val SPACE_RAIL_FOOT = "space-rail-foot"

@Composable
private fun RailItem(here: Boolean, label: String, onClick: () -> Unit, content: @Composable () -> Unit) {
    val p = LocalPaper.current
    Box(Modifier.width(RAIL_WIDTH), contentAlignment = Alignment.Center) {
        Box(Modifier.then(if (here) Modifier.raised(Radius.small, p.rail2) else Modifier.clip(Radius.small))
            .clickable(onClickLabel = label, role = Role.Button, onClick = onClick).semantics { contentDescription = label; selected = here }) { content() }
    }
}

/**
 * A space's chat field at the bottom of a phone's project (C-5), as the Chief's is on Home: its faces and its name,
 * a tap opens that chat.
 */
@Composable
internal fun SpaceChatField(name: String, unread: Int, color: String?, onClick: () -> Unit, picture: @Composable () -> Unit) {
    val p = LocalPaper.current
    Row(Modifier.fillMaxWidth().navigationBarsPadding().padding(horizontal = Space.s12, vertical = Space.s8).raised(Radius.pill)
        .clickable(onClickLabel = name, onClick = onClick).padding(horizontal = Space.s12, vertical = Space.s8).testTag(SPACE_CHAT_FIELD),
        verticalAlignment = Alignment.CenterVertically) {
        picture()
        Spacer(Modifier.width(Space.s12))
        Text(name, color = p.faint, fontSize = Type.s16, maxLines = 1, modifier = Modifier.weight(1f))
        UnreadDots(unread, color ?: CHIEF_COLOR)
    }
}

internal const val SPACE_CHAT_FIELD = "space-chat-field"
