package dev.botdot.app.ui

import dev.botdot.app.data.CHIEF_COLOR
import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.outlined.BarChart
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.DesktopWindows
import androidx.compose.material.icons.outlined.Edit
import androidx.compose.material.icons.outlined.Key
import androidx.compose.material.icons.outlined.Link
import androidx.compose.material.icons.outlined.Lock
import androidx.compose.material.icons.outlined.TrackChanges
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.botdot.app.data.CompanySetup
import dev.botdot.app.data.CompanySetupDesk
import dev.botdot.app.data.ExistingBot
import dev.botdot.app.data.SetupBotCard
import dev.botdot.app.data.SetupGap
import dev.botdot.app.data.SetupOption
import dev.botdot.app.data.SetupState
import dev.botdot.app.data.SetupSteps
import dev.botdot.app.data.VaultItem
import dev.botdot.app.data.tr
import dev.botdot.app.data.trn
import kotlinx.coroutines.launch

/**
 * The Team step (#671; web: public/company-team.js), and the review of a first step with the Chief, drawn from the
 * shared [CompanySetupDesk] ([s]) as the iPhone does: the Chief's proposed bots as cards the owner edits (rename,
 * remove, Routines, Asks first, Connect), "Add a bot" (one of the owner's bots as it is, ADR 244, or a new one through
 * the Chief), "Add existing bot" (Duplicate), "Change the team…" with Undo, the starter board's objectives and cards to
 * untick (#810), and "Create N bots", which goes on to Start.
 */
@Composable
internal fun TeamStep(ui: CompanyUi, desk: CompanySetupDesk, s: SetupState) {
    val p = LocalPaper.current
    val steps = desk.steps
    val team = s.steps?.team // null on the review, which has no "Add existing bot" nor a proposal to wait for
    if (team?.proposing == true) return StepPage(null) {
        if (team.failed.isNotEmpty()) {
            Text(team.failed, color = p.muted, fontSize = Type.s16)
            GoButton(tr("Try again"), onClick = steps::retryPropose)
        } else ChiefAtWork(team.wait)
    }
    StepPage({
        Foot({ WordsButton(tr("Back"), onClick = desk::back) }) {
            GoButton(s.approve, enabled = s.approveOn || s.creating, busy = s.creating) { ui.scope.launch { desk.approve(s.company?.creationReview) } }
        }
    }) {
        if (team == null && s.firstStep.isNotBlank()) { Text(tr("First step")); Text(s.firstStep) }
        (team?.cards ?: s.cards).forEach { b -> if (b.existing) JoinedCard(b) { desk.remove(b.key) } else BotCard(ui, desk, b, team?.asks ?: s.asks) }
        // "Add a bot" on the review: the owner's bots to tick, each joining as it is (ADR 244); "New bot" asks the Chief
        // in "Change the team…", as "Add a bot" does in the older setup, which has "Add existing bot".
        var picking by remember { mutableStateOf(false) }
        val askForABot = { ui.draft = tr("Add a bot that ") }
        CoChip(tr("Add a bot"), dashed = false, icon = Icons.Filled.Add) { if (s.joinable.isEmpty()) askForABot() else picking = true }
        if (picking) BotPicker(tr("Add a bot"), s.joinable, max = CompanySetup.JOIN_MOST, action = tr("Add"), hint = { "" }, more = tr("New bot") to askForABot, onDismiss = { picking = false }) { picked, _ -> desk.join(picked) }
        CoPanel {
            if (team != null) CoChip(tr("Add existing bot"), on = false, dashed = false, icon = Icons.Filled.Add, onClick = steps::adding)
            team?.existing?.forEach { b -> ExistingRow(b) { ui.scope.launch { steps.duplicate(b.id) } } }
            s.teamChat.forEach { m ->
                if (m.who == "you") Text(m.text, color = p.text, fontSize = Type.s14, modifier = Modifier.fillMaxWidth().padding(start = Space.s32).clip(Radius.card).background(p.sunk).padding(Space.s12))
                else Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Space.s8)) {
                    BotFigure(CHIEF_COLOR, "idle", 24, dev.botdot.app.data.FigureDef.CHIEF)
                    Text(m.text, color = p.text, fontSize = Type.s14, modifier = Modifier.weight(1f))
                    if (m.undo && s.canUndo) WordsButton(tr("Undo")) { ui.scope.launch { desk.undo() } }
                }
            }
            AskField(ui.draft, { ui.draft = it.take(300) }, label = tr("Change the team…"), placeholder = tr("Change the team…"), button = tr("Send"), busy = s.sending) {
                val typed = ui.draft
                ui.scope.launch { if (desk.changeTeam(typed)) ui.draft = "" }
            }
        }
        if (s.starter.isNotEmpty()) CoPanel(tr("Board")) {
            s.starter.forEach { r -> StarterLine(if (r.goal) Icons.Outlined.TrackChanges else Icons.Outlined.BarChart, r.label, r.on) { desk.tick(r.key, it) } }
        }
        if (s.never.isNotEmpty()) CoPanel(tr("Never without asking")) {
            s.never.forEachIndexed { i, t ->
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Icon(Icons.Outlined.Lock, null, tint = p.muted, modifier = Modifier.size(16.dp))
                    Text(t, color = p.text, fontSize = Type.s14, modifier = Modifier.weight(1f).padding(horizontal = Space.s12))
                    RoundButton(Icons.Filled.Close, tr("Remove"), size = 36.dp) { desk.removeNever(i) }
                }
            }
        }
        CoPanel(tr("Project memory")) { Text(trn(s.facts, "{n} fact", "{n} facts"), color = p.text, fontSize = Type.s14) }
    }
}

/** One objective or card of the starter board, ticked or not. */
@Composable
private fun StarterLine(icon: ImageVector, text: String, on: Boolean, onChange: (Boolean) -> Unit) {
    val p = LocalPaper.current
    Row(verticalAlignment = Alignment.CenterVertically) {
        Icon(icon, null, tint = p.muted, modifier = Modifier.size(16.dp))
        Text(text, color = p.text, fontSize = Type.s14, modifier = Modifier.weight(1f).padding(horizontal = Space.s12))
        Switch(on, onChange, colors = switchColors())
    }
}

@Composable
private fun CoPanel(title: String? = null, content: @Composable () -> Unit) {
    val p = LocalPaper.current
    Column(Modifier.fillMaxWidth().clip(Radius.card).background(p.panel).padding(Space.s16), verticalArrangement = Arrangement.spacedBy(Space.s12)) {
        if (title != null) Text(title, color = p.muted, fontSize = Type.s12, fontWeight = FontWeight.Normal)
        content()
    }
}

/** One of the account's bots under "Add existing bot", with Duplicate, or Added when its copy is in the team. */
@Composable
private fun ExistingRow(b: ExistingBot, onDuplicate: () -> Unit) {
    val p = LocalPaper.current
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Space.s12)) {
        BotFigure(b.color, "idle", 28, b.outfit)
        Column(Modifier.weight(1f)) {
            Text(b.name, color = p.text, fontSize = Type.s14, fontWeight = FontWeight.SemiBold)
            if (b.description.isNotEmpty()) Text(b.description, color = p.muted, fontSize = Type.s12, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        if (b.added) Text(tr("Added"), color = p.muted, fontSize = Type.s12)
        else WordsButton(tr("Duplicate"), onClick = onDuplicate)
    }
}

/** One of the owner's bots that joins as it is (ADR 244): its own head, name and description, and Remove. */
@Composable
private fun JoinedCard(b: SetupBotCard, onRemove: () -> Unit) {
    val p = LocalPaper.current
    Row(Modifier.fillMaxWidth().raised(Radius.card).padding(Space.s16), verticalAlignment = Alignment.CenterVertically) {
        BotFigure(b.color, "idle", 40, b.outfit)
        Column(Modifier.weight(1f).padding(horizontal = Space.s12)) {
            Text(b.name, color = p.text, fontSize = Type.s16, fontWeight = FontWeight.SemiBold)
            if (b.description.isNotEmpty()) Text(b.description, color = p.muted, fontSize = Type.s12)
        }
        RoundButton(Icons.Outlined.Delete, tr("Remove"), size = 36.dp, onClick = onRemove)
    }
}

/** One proposed bot: its name (renamed in place), what it owns, the apps it connects, its routine, when it asks first, and its preview line. */
@Composable
private fun BotCard(ui: CompanyUi, desk: CompanySetupDesk, b: SetupBotCard, asks: List<SetupOption>) {
    val p = LocalPaper.current
    val context = LocalContext.current
    val steps = desk.steps
    var renaming by remember(b.key) { mutableStateOf(false) }
    var name by remember(b.key, b.name) { mutableStateOf(b.name) }
    Column(Modifier.fillMaxWidth().raised(Radius.card).padding(Space.s16), verticalArrangement = Arrangement.spacedBy(Space.s12)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            BotFigure(b.color, "idle", 40)
            Column(Modifier.weight(1f).padding(horizontal = Space.s12)) {
                if (renaming) AskField(name, { name = it.take(60) }, label = tr("Name"), button = tr("Save"), focus = true) {
                    renaming = false
                    desk.rename(b.key, name)
                } else Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(b.name, color = p.text, fontSize = Type.s16, fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f, fill = false))
                    RoundButton(Icons.Outlined.Edit, tr("Rename"), size = 32.dp) { renaming = true }
                }
                if (b.description.isNotEmpty() && !renaming) Text(b.description, color = p.muted, fontSize = Type.s12)
            }
            RoundButton(Icons.Outlined.Delete, tr("Remove"), size = 36.dp) { desk.remove(b.key) }
        }
        CreationBotDetails(b)
        Row2(tr("Owns")) { if (b.owns.isEmpty()) None() else b.owns.forEach { Tag(it) } }
        Row2(tr("Connects")) { if (b.connects.isEmpty()) None() else b.connects.forEach { Tag(it.text, off = it.off, icon = Icons.Outlined.Link) } }
        Row2(tr("Routines")) {
            if (b.routines.isEmpty()) None()
            else Row(verticalAlignment = Alignment.CenterVertically) {
                Switch(b.routinesOn, { steps.routines(b.key, it) }, colors = switchColors())
                Text(b.routines, color = p.text, fontSize = Type.s14, modifier = Modifier.padding(start = Space.s8))
            }
        }
        if (b.computer || b.access.isNotEmpty()) Row2(tr("Access")) {
            if (b.computer) Tag(tr("Computer"), icon = Icons.Outlined.DesktopWindows)
            b.access.forEach { Tag(it.text, off = it.off, icon = Icons.Outlined.Key) }
        }
        b.asksFirst?.let { now -> Choice(tr("Asks first"), now, asks.map { it.key to it.label }) { steps.asksFirst(b.key, it) } }
        if (b.previewShown) Column(Modifier.fillMaxWidth().clip(Radius.card).background(p.sunk).padding(Space.s12), verticalArrangement = Arrangement.spacedBy(Space.s8)) {
            Row {
                Text(b.previewLabel, color = p.muted, fontSize = Type.s12, modifier = Modifier.width(84.dp))
                Text(b.preview, color = p.text, fontSize = Type.s14)
            }
            b.connect.forEach { app ->
                WordsButton(app.label) {
                    ui.scope.launch { steps.connect(app.key).takeIf { it.isNotEmpty() }?.let { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(it))) } }
                }
            }
            b.gaps.forEach { g -> GapButton(ui, steps, g) { id -> steps.fill(b.key, g.kind, g.need, id) } }
        }
    }
}

/** A need with no Vault entry (#808): its menu lists the Vault's entries of its kind, and a pick fills it. */
@Composable
private fun GapButton(ui: CompanyUi, steps: SetupSteps, gap: SetupGap, onPick: (String) -> Unit) {
    val p = LocalPaper.current
    var entries by remember { mutableStateOf(emptyList<VaultItem>()) }
    var menu by remember { mutableStateOf(false) }
    Box {
        WordsButton(gap.label) { ui.scope.launch { steps.pickable(gap.kind)?.let { entries = it; menu = true } } }
        DropdownMenu(menu, { menu = false }) {
            entries.forEach { e -> DropdownMenuItem(text = { Text(e.name, color = p.text, fontSize = Type.s14) }, onClick = { menu = false; onPick(e.id) }) }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Row2(label: String, content: @Composable () -> Unit) {
    val p = LocalPaper.current
    Row(verticalAlignment = Alignment.Top) {
        Text(label, color = p.muted, fontSize = Type.s12, modifier = Modifier.width(84.dp).padding(top = Space.s8))
        FlowRow(Modifier.weight(1f), horizontalArrangement = Arrangement.spacedBy(Space.s8), verticalArrangement = Arrangement.spacedBy(Space.s8)) { content() }
    }
}

@Composable
private fun None() = Text(tr("None"), color = LocalPaper.current.faint, fontSize = Type.s14, modifier = Modifier.padding(top = Space.s4))

@Composable
private fun Tag(text: String, off: Boolean = false, icon: ImageVector? = null) {
    val p = LocalPaper.current
    Row(Modifier.clip(Radius.small).background(p.sunk).padding(horizontal = Space.s8, vertical = Space.s4), verticalAlignment = Alignment.CenterVertically) {
        if (icon != null) { Icon(icon, null, tint = if (off) p.faint else p.muted, modifier = Modifier.size(13.dp)); Spacer(Modifier.size(4.dp)) }
        Text(text, color = if (off) p.faint else p.text, fontSize = Type.s12)
    }
}

/** The effective grant displayed before approving a conversational project's first step; nothing in a setup without the conversation. */
@Composable
internal fun CreationBotDetails(b: SetupBotCard) {
    val p = LocalPaper.current
    val assignment = b.assignment ?: return
    Row2(tr("Main assignment")) { Text(assignment, color = p.text, fontSize = Type.s14) }
    Row2(tr("Allowed tools")) { if (b.tools.isEmpty()) None() else b.tools.forEach { Tag(it) } }
    b.schedule?.let { Row2(tr("Schedule")) { Text(it, color = p.text, fontSize = Type.s14) } }
}
