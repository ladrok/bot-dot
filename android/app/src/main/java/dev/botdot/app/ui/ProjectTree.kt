package dev.botdot.app.ui

import dev.botdot.app.data.CHIEF_COLOR
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.shape.CircleShape
import kotlinx.coroutines.launch
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.MoreHoriz
import androidx.compose.material.icons.outlined.Dashboard
import androidx.compose.material.icons.outlined.ExpandMore
import androidx.compose.material.icons.outlined.Settings
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.botdot.app.data.Company
import dev.botdot.app.data.FigureDef
import dev.botdot.app.data.ManyProjects
import dev.botdot.app.data.ProjectCards
import dev.botdot.app.data.tr

/**
 * The project's name over its page (#703, #840, #841): on a phone a tap opens the sheet of spaces ([SpaceSheet]), with
 * the project's square before the name; beside the rail it only says where the owner is. The gear beside it opens the
 * project's settings (#701), from a botdot with `project-settings`. The project tree it opened before spaces is gone:
 * the spaces switch projects and the team keys reach the bots (#841).
 *
 * On the board page ([head]; web: headActsHTML) the name takes the room, whole, and its actions stand at the right: with a
 * rail beside it ([CompanyUi.railed]) Add card, Team and "…" (the project's settings, Tidy up), the Chief's and the Project
 * Manager's heads kept; on a phone only "…", whose menu holds all of those, so the name keeps its width.
 */
@Composable
internal fun ProjectTitle(ui: CompanyUi, c: Company?, ways: CompanyWays, modifier: Modifier = Modifier, boardTools: Boolean = true, head: ProjectHead? = null, after: @Composable () -> Unit = {}) {
    val p = LocalPaper.current
    val server by ui.app.store.version.value.collectAsState()
    val features = server?.features
    val name = c?.let(ManyProjects::nameOf) ?: tr("New project")
    val switches = ui.spaces?.shown == true && !ui.railed
    val menu = head != null && boardTools && c != null && c.phase == "running"
    Row(modifier, verticalAlignment = Alignment.CenterVertically) {
        Box(if (menu) Modifier.weight(1f) else Modifier.weight(1f, fill = false)) {
            Row(Modifier.clip(Radius.small).clickable(enabled = switches, onClickLabel = tr("Projects")) { ui.spaceSheet = true }.padding(vertical = Space.s4)
                .then(if (switches) Modifier.testTag(SPACE_TITLE) else Modifier),
                verticalAlignment = Alignment.CenterVertically) {
                if (switches && c != null) SpaceSquare(name, c.color ?: ManyProjects.DEFAULT_COLOR, 28.dp)
                Text(name, color = p.text, fontSize = if (menu && !ui.railed) Type.s20 else Type.s24, fontWeight = FontWeight.SemiBold, maxLines = if (menu) Int.MAX_VALUE else 1, overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.padding(start = if (switches && c != null) Space.s8 else 0.dp).weight(1f, fill = false))
                if (switches) Icon(Icons.Outlined.ExpandMore, null, tint = p.muted, modifier = Modifier.padding(start = Space.s4).size(22.dp))
            }
        }
        if (menu && c != null && head != null) {
            after()
            if (ui.railed) {
                if (features != null && ManyProjects.CHIEF in features && ways.onChiefChat != null) ProjectChiefButton(ui, c, ways.onChiefChat, Modifier.padding(start = Space.s4))
                if (features != null && ManyProjects.MANAGER_BOT in features) ProjectManagerButton(ui, c, ways.onBot, Modifier.padding(start = Space.s4))
                if (ProjectCards.canAdd(features, c)) Box(Modifier.padding(start = Space.s8)) { SmallButton(tr("Add card")) { ui.desk?.openCard(ProjectCards.NEW) } }
                Box(Modifier.padding(start = Space.s8)) { SmallButton(tr("Team"), onClick = head.onTeam) }
            }
            ProjectHeadMenu(ui, c, ways, head, features, ui.railed)
            return@Row
        }
        if (c != null && features != null && ManyProjects.SETTINGS in features) RoundButton(Icons.Outlined.Settings, tr("Project settings"), Modifier.padding(start = Space.s4)) { ui.settingsOpen = true }
        if (boardTools && c != null && c.phase == "running" && features != null && ManyProjects.TIDY in features && ways.onChiefChat != null) TidyButton(ui, ways.onChiefChat, Modifier.padding(start = Space.s4))
        if (c != null && features != null && ManyProjects.CHIEF in features && ways.onChiefChat != null) ProjectChiefButton(ui, c, ways.onChiefChat, Modifier.padding(start = Space.s4))
        if (c != null && features != null && ManyProjects.MANAGER_BOT in features) ProjectManagerButton(ui, c, ways.onBot, Modifier.padding(start = Space.s4))
        after()
    }
}

/** What the board page's header needs of its page: the way to the Team view. */
internal class ProjectHead(val onTeam: () -> Unit)

/**
 * The "…" of the board page's header (web: headItems): the project's settings and Tidy up; on a phone ([wide] false) also
 * Add card, the Chief, the Project Manager and Team, which a rail's width keeps beside the name. Search and the app's
 * settings are the phone's own bar's here, so this menu has no item for them.
 */
@Composable
private fun ProjectHeadMenu(ui: CompanyUi, c: Company, ways: CompanyWays, head: ProjectHead, features: Collection<String>?, wide: Boolean) {
    val p = LocalPaper.current
    var open by remember { mutableStateOf(false) }
    val botsNow by ui.app.store.bots.value.collectAsState()
    val chief by ui.app.store.chief.value.collectAsState()
    val needs by ui.app.store.needs.value.collectAsState()
    val waiting = dev.botdot.app.data.ProjectRules.chiefWaiting(c, chief, needs)
    val chiefName = LocalChiefName.current
    val manager = if (features != null && ManyProjects.MANAGER_BOT in features) ManyProjects.manager(c, botsNow.orEmpty()) else null
    val openChat = ways.onChiefChat
    Box(Modifier.padding(start = Space.s4)) {
        RoundButton(Icons.Filled.MoreHoriz, tr("More"), onClick = { open = true })
        DropdownMenu(expanded = open, onDismissRequest = { open = false }, modifier = Modifier.background(p.raise2)) {
            if (!wide && ProjectCards.canAdd(features, c)) DropdownMenuItem(text = { Text(tr("Add card")) }, onClick = { open = false; ui.desk?.openCard(ProjectCards.NEW) })
            if (features != null && ManyProjects.SETTINGS in features) DropdownMenuItem(text = { Text(tr("Project settings")) }, onClick = { open = false; ui.settingsOpen = true })
            if (features != null && ManyProjects.TIDY in features && openChat != null) DropdownMenuItem(text = { Text(tr("Tidy up the board")) }, onClick = {
                open = false
                val desk = ui.desk
                if (desk != null && !desk.state.value.tidying) ui.scope.launch { desk.tidy().takeIf { it.isNotEmpty() }?.let(openChat) }
            })
            if (!wide && features != null && ManyProjects.CHIEF in features && openChat != null) DropdownMenuItem(text = { Text(if (waiting > 0) "$chiefName ($waiting)" else chiefName) }, onClick = { open = false; ui.openChief(c, openChat) })
            if (!wide && manager != null) DropdownMenuItem(text = { Text("${tr("Project Manager")}: ${manager.name}") }, onClick = { open = false; ways.onBot(manager.id) })
            if (!wide) DropdownMenuItem(text = { Text(tr("Team")) }, onClick = { open = false; head.onTeam() })
        }
    }
}

/** The project's Project Manager beside the Chief (ADR 230; web: Company.chiefHTML): the bot the owner picked, its head opening its chat. */
@Composable
private fun ProjectManagerButton(ui: CompanyUi, c: Company, open: (String) -> Unit, modifier: Modifier = Modifier) {
    val botsNow by ui.app.store.bots.value.collectAsState()
    val b = ManyProjects.manager(c, botsNow.orEmpty()) ?: return
    RoundButton("${tr("Project Manager")}: ${b.name}", modifier, onClick = { open(b.id) }, content = { BotFigure(b.color, b.state, 28, b.outfit) })
}

/**
 * Tidy up (web: Company.tidyHTML): the project's Chief arranges the whole board, asked in its chat, which opens. The
 * shared desk sends a board never arranged with the tiles as the phone shows them ([dev.botdot.app.data.BoardCanvas.seen]),
 * says a refusal (#1872), and is busy ([dev.botdot.app.data.ProjectState.tidying]) until botdot answers.
 */
@Composable
private fun TidyButton(ui: CompanyUi, open: (String) -> Unit, modifier: Modifier = Modifier) {
    val desk = ui.desk ?: return
    RoundButton(Icons.Outlined.Dashboard, tr("Tidy up the board"), modifier) {
        if (!desk.state.value.tidying) ui.scope.launch { desk.tidy().takeIf { it.isNotEmpty() }?.let(open) }
    }
}

/**
 * The Chief's head beside the gear (web: Company.chiefHTML): the project's own Chief chat, made on the first tap. The
 * number is what waits for the owner there, its unread replies and the Chief's cards asked in it.
 */
@Composable
private fun ProjectChiefButton(ui: CompanyUi, c: Company, open: (String) -> Unit, modifier: Modifier = Modifier) {
    val p = LocalPaper.current
    val chief by ui.app.store.chief.value.collectAsState()
    val needs by ui.app.store.needs.value.collectAsState()
    val waiting = dev.botdot.app.data.ProjectRules.chiefWaiting(c, chief, needs)
    // The project's own chat is always the Chief's (ADR 230).
    val name = LocalChiefName.current
    val tap = { ui.openChief(c, open) }
    RoundButton(if (waiting > 0) "$name ($waiting)" else name, modifier, onClick = tap, content = {
        Box(contentAlignment = Alignment.Center) {
            BotFigure(CHIEF_COLOR, if (chief?.busy == true) "working" else "idle", 28, FigureDef.CHIEF)
            CountChip(waiting, Modifier.align(Alignment.TopEnd).offset(x = 6.dp, y = (-6).dp), hot = true)
        }
    })
}

