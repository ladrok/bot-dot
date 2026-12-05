package dev.botdot.app.ui

import dev.botdot.app.data.without
import dev.botdot.app.data.locale
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.outlined.CalendarMonth
import androidx.compose.material.icons.outlined.Person
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CheckboxDefaults
import androidx.compose.material3.DatePicker
import androidx.compose.material3.DatePickerDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberDatePickerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.botdot.app.data.Bot
import dev.botdot.app.data.Company
import dev.botdot.app.data.CompanyFloor
import dev.botdot.app.data.Decision
import dev.botdot.app.data.I18n
import dev.botdot.app.data.ProjectDecisions
import dev.botdot.app.data.ProjectTodo
import dev.botdot.app.data.Repeat
import dev.botdot.app.data.Todo
import dev.botdot.app.data.tr
import kotlinx.coroutines.launch
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset
import java.time.format.TextStyle

/** A weekday's short name in the interface's language, 0 Sunday. */
internal fun weekdayName(d: Int): String = java.time.DayOfWeek.of(if (d == 0) 7 else d).getDisplayName(TextStyle.SHORT, I18n.locale)

/** A day as the To-do and the calendar say it: Today, Tomorrow, else "3 Nov". */
internal fun dueLabel(due: String): String = when (ProjectTodo.dueKind(due)) {
    ProjectTodo.Due.TODAY -> tr("Today")
    ProjectTodo.Due.TOMORROW -> tr("Tomorrow")
    else -> runCatching { LocalDate.parse(due).format(java.time.format.DateTimeFormatter.ofPattern(I18n.shortDay, I18n.locale)) }.getOrDefault(due)
}

/** The owner's own head: a person on a filled circle. */
@Composable
internal fun YouHead(size: Int = 24) {
    val p = LocalPaper.current
    Box(Modifier.size(size.dp).clip(CircleShape).background(p.fill), contentAlignment = Alignment.Center) {
        Icon(Icons.Outlined.Person, null, tint = p.text, modifier = Modifier.size((size * 0.6f).dp))
    }
}

/**
 * The To-do panel under the floor (#692, #694; web: todoPanelHTML in public/company-home.js): All, You, Bots and
 * Done; in All and You the week's plan; the project's items, each with whom it is for, its chip (how it repeats, that
 * its bot works, its due day), its tick and Delete; Add a task with who and when; then the decisions. What waits for
 * the owner is in Needs you, not here (#1833). A server without `project-todos` gets the owner's tasks as before.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun TodoPanel(ui: CompanyUi, c: Company, bots: List<Bot>, features: Collection<String>) {
    val p = LocalPaper.current
    var filter by rememberSaveable { mutableStateOf("all") }
    // What it holds and its number are the shared ProjectTodo.panel (both phones).
    val panel = ProjectTodo.panel(c, bots, filter, features)
    val full = panel.full
    val n = panel.count
    Column(Modifier.fillMaxWidth().cardRing("todo").raised(Radius.card).padding(Space.s16),
        verticalArrangement = Arrangement.spacedBy(Space.s12)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(panel.title, color = p.text, fontSize = Type.s16, fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f))
            CardPencil("todo", panel.title)
            if (n > 0) Text(n.toString(), color = p.inkText, fontSize = Type.s12, fontWeight = FontWeight.SemiBold, modifier = Modifier.clip(CircleShape).background(p.ink).padding(horizontal = Space.s8, vertical = Space.s4))
        }
        if (full) Filters(filter) { filter = it }
        if (panel.plan != null) PlanCard(ui, c)
        panel.rows.forEach { r -> TodoRow(ui, r, full) }
        if (full) AddTodo(ui, c, bots) else AddTask(ui, bots)
        if (ProjectDecisions.FEATURE in features) Decisions(ui, c)
    }
}

@Composable
private fun Filters(on: String, onPick: (String) -> Unit) {
    val p = LocalPaper.current
    val words = mapOf("all" to tr("All"), "you" to tr("You"), "bots" to tr("Bots"), "done" to tr("Done"))
    Row(Modifier.fillMaxWidth().clip(Radius.card).background(p.raise2).padding(Space.s4)) {
        ProjectTodo.FILTERS.forEach { k ->
            Box(Modifier.weight(1f).clip(Radius.small).background(if (k == on) p.fill else Color.Transparent).clickable(onClickLabel = words[k]) { onPick(k) }
                .heightIn(min = 36.dp).semantics { contentDescription = words[k].orEmpty() }, contentAlignment = Alignment.Center) {
                Text(words[k].orEmpty(), color = if (k == on) p.text else p.muted, fontSize = Type.s12, fontWeight = if (k == on) FontWeight.SemiBold else FontWeight.Normal)
            }
        }
    }
}

/** An item: whom it is for, its text, its chip, its tick, and Delete (the owner's alone) on a server with the full To-do. */
@Composable
private fun TodoRow(ui: CompanyUi, r: ProjectTodo.Row, full: Boolean) {
    val p = LocalPaper.current
    val t = r.todo
    val bot = r.bot
    Row(Modifier.fillMaxWidth().heightIn(min = 44.dp), verticalAlignment = Alignment.CenterVertically) {
        if (bot != null) BotFigure(bot.color, "idle", 24, bot.outfit) else YouHead()
        Text(t.text, color = if (t.done) p.faint else p.text, fontSize = Type.s14, lineHeight = Type.line20, maxLines = 3, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f).padding(horizontal = Space.s12))
        if (full) TodoChip(r)
        Checkbox(t.done, { ui.call({ a -> a.tickTodo(t.id, it) }) }, colors = CheckboxDefaults.colors(checkedColor = p.ink, checkmarkColor = p.inkText, uncheckedColor = p.line2),
            modifier = Modifier.semantics { contentDescription = tr("Done") })
        if (full) RoundButton(Icons.Filled.Close, tr("Delete"), size = 32.dp) { ui.call({ it.deleteTodo(t.id) }) }
    }
}

/** How it repeats, else that its bot works now, else its due day (late in the warning colour): ProjectTodo.chip. */
@Composable
private fun TodoChip(r: ProjectTodo.Row) {
    val p = LocalPaper.current
    val t = r.todo
    val (text, color) = when (r.chip) {
        ProjectTodo.Chip.REPEAT -> ProjectTodo.rhythmLabel(t.repeat!!, ::weekdayName) to p.muted
        ProjectTodo.Chip.WORKING -> tr("Working") to p.okText
        ProjectTodo.Chip.DUE -> dueLabel(t.due!!) to if (r.late) p.warnText else p.muted
        null -> return
    }
    Text(text, color = color, fontSize = Type.s12, maxLines = 1, overflow = TextOverflow.Ellipsis,
        modifier = Modifier.widthIn(max = 110.dp).clip(Radius.pill).background(p.sunk).padding(horizontal = Space.s8, vertical = Space.s4))
}

/** Add a task: whom it is for (a head that opens the project's bots), the text, when (a day and how it repeats), Add. "@Bot text" still gives it to that bot. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun AddTodo(ui: CompanyUi, c: Company, bots: List<Bot>) {
    val p = LocalPaper.current
    var typed by rememberSaveable { mutableStateOf("") }
    var who by rememberSaveable { mutableStateOf<String?>(null) }
    var due by rememberSaveable { mutableStateOf<String?>(null) }
    var repeat by remember { mutableStateOf<Repeat?>(null) }
    var whoOpen by remember { mutableStateOf(false) }
    var whenOpen by remember { mutableStateOf(false) }
    var adding by remember { mutableStateOf(false) }
    val bot = who?.let { id -> bots.firstOrNull { it.id == id } }
    fun go() {
        val t = CompanyFloor.task(typed, bots)
        if (t.text.isEmpty() || adding) return
        adding = true
        ui.call({ it.addTodo(t.text, t.bot ?: bot?.id, due, repeat) }) { ok -> adding = false; if (ok) { typed = ""; who = null; due = null; repeat = null } }
    }
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Space.s8)) {
        Box {
            Box(Modifier.size(40.dp).clip(CircleShape).clickable(onClickLabel = bot?.name ?: tr("You")) { whoOpen = true }, contentAlignment = Alignment.Center) {
                if (bot != null) BotFigure(bot.color, "idle", 28, bot.outfit) else YouHead(28)
            }
            DropdownMenu(whoOpen, { whoOpen = false }) {
                DropdownMenuItem({ Text(tr("You"), color = p.text) }, { who = null; whoOpen = false }, leadingIcon = { YouHead() })
                ProjectTodo.projectBots(c, bots).forEach { b ->
                    DropdownMenuItem({ Text(b.name, color = p.text) }, { who = b.id; whoOpen = false }, leadingIcon = { BotFigure(b.color, "idle", 24, b.outfit) })
                }
            }
        }
        Field(typed, { typed = it.take(300) }, singleLine = true, enabled = !adding, placeholder = { Text(tr("Add a task")) },
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done), keyboardActions = KeyboardActions(onDone = { if (typed.isNotBlank()) go() }),
            modifier = Modifier.weight(1f).semantics { contentDescription = tr("Add a task") })
        val r = repeat
        val whenWords = if (r != null) ProjectTodo.rhythmLabel(r, ::weekdayName) else due?.let(::dueLabel)
        if (whenWords != null) Text(whenWords, color = p.text, fontSize = Type.s12, maxLines = 1, overflow = TextOverflow.Ellipsis,
            modifier = Modifier.widthIn(max = 90.dp).clip(Radius.pill).background(p.sunk).clickable(onClickLabel = tr("Due")) { whenOpen = true }.padding(horizontal = Space.s12, vertical = Space.s8))
        else RoundButton(Icons.Outlined.CalendarMonth, tr("Due"), size = 40.dp) { whenOpen = true }
        GoButton(tr("Add"), enabled = typed.isNotBlank(), busy = adding) { go() }
    }
    if (whenOpen) ModalBottomSheet(onDismissRequest = { whenOpen = false }) {
        WhenSheet(due, repeat) { d, rr -> due = d; repeat = rr }
    }
}

/** When: a day (picked on a calendar, or none) and how it repeats; a weekly one on its weekdays, a custom one every N days. */
@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
private fun WhenSheet(due: String?, repeat: Repeat?, onChange: (String?, Repeat?) -> Unit) {
    val p = LocalPaper.current
    var picking by remember { mutableStateOf(false) }
    val words = mapOf("" to tr("None"), "day" to tr("Daily"), "week" to tr("Weekly"), "month" to tr("Monthly"), "days" to tr("Custom"))
    Column(Modifier.fillMaxWidth().padding(horizontal = Space.s16).padding(bottom = Space.s24).navigationBarsPadding(), verticalArrangement = Arrangement.spacedBy(Space.s16)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(due?.let(::dueLabel) ?: tr("Due"), color = if (due != null) p.text else p.muted, fontSize = Type.s16,
                modifier = Modifier.weight(1f).clip(Radius.card).background(p.raise2).clickable { picking = true }.padding(horizontal = Space.s16, vertical = Space.s12))
            if (due != null) RoundButton(Icons.Filled.Close, tr("Remove"), size = 40.dp, modifier = Modifier.padding(start = Space.s8)) { onChange(null, repeat) }
        }
        Chips(ProjectTodo.RHYTHMS.map { it to words[it].orEmpty() }, repeat?.every ?: "") { onChange(due, ProjectTodo.rhythm(it, due)) }
        val r = repeat
        if (r?.every == "week") FlowRow(horizontalArrangement = Arrangement.spacedBy(Space.s8), verticalArrangement = Arrangement.spacedBy(Space.s8)) {
            listOf(1, 2, 3, 4, 5, 6, 0).forEach { d ->
                val on = d in r.days.orEmpty()
                Text(weekdayName(d), color = if (on) p.inkText else p.text, fontSize = Type.s12,
                    modifier = Modifier.clip(Radius.pill).background(if (on) p.ink else p.sunk).clickable { onChange(due, ProjectTodo.flipDay(r, d)) }.padding(horizontal = Space.s12, vertical = Space.s8))
            }
        }
        if (r?.every == "days") {
            var n by remember(r.n) { mutableStateOf((r.n ?: 2).toString()) }
            Field(n, { v -> n = v.filter(Char::isDigit).take(3); n.toIntOrNull()?.let { onChange(due, ProjectTodo.everyN(r, it)) } }, singleLine = true,
                label = { Text(tr("Days")) }, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number), modifier = Modifier.widthIn(max = 160.dp))
        }
    }
    if (picking) {
        val start = due?.let { runCatching { LocalDate.parse(it) }.getOrNull() } ?: LocalDate.now()
        val state = rememberDatePickerState(initialSelectedDateMillis = start.atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli())
        DatePickerDialog(onDismissRequest = { picking = false },
            confirmButton = { TextButton({ state.selectedDateMillis?.let { ms -> onChange(Instant.ofEpochMilli(ms).atZone(ZoneOffset.UTC).toLocalDate().toString(), repeat) }; picking = false }) { Text(tr("Save")) } },
            dismissButton = { TextButton({ picking = false }) { Text(tr("Cancel")) } }) { DatePicker(state) }
    }
}

/** Add a task as before #692: "@Bot text" is that bot's, anything else the owner's. */
@Composable
private fun AddTask(ui: CompanyUi, bots: List<Bot>) {
    var typed by rememberSaveable { mutableStateOf("") }
    var adding by remember { mutableStateOf(false) }
    AskField(typed, { typed = it.take(300) }, label = tr("Add a task"), placeholder = tr("Add a task"), button = tr("Add"), busy = adding) {
        val t = CompanyFloor.task(typed, bots)
        if (t.text.isEmpty() || adding) return@AskField
        adding = true
        ui.call({ it.addTodo(t.text, t.bot) }) { ok -> adding = false; if (ok) typed = "" }
    }
}

/** The owner's decisions (#694): the last five, newest first, with the reason under each and its day; Add a decision under them. */
@Composable
private fun Decisions(ui: CompanyUi, c: Company) {
    val p = LocalPaper.current
    var typed by rememberSaveable { mutableStateOf("") }
    var adding by remember { mutableStateOf(false) }
    Column(Modifier.fillMaxWidth().padding(top = Space.s8), verticalArrangement = Arrangement.spacedBy(Space.s8)) {
        Text(tr("Decisions"), color = p.text, fontSize = Type.s14, fontWeight = FontWeight.SemiBold)
        ProjectDecisions.shown(c.decisions).forEach { d -> DecisionRow(ui, d) }
        AskField(typed, { typed = it.take(600) }, label = tr("Add a decision"), placeholder = tr("Add a decision"), button = tr("Add"), busy = adding) {
            val d = ProjectDecisions.split(typed)
            if (d.text.isEmpty() || adding) return@AskField
            adding = true
            ui.call({ it.addDecision(d) }) { ok -> adding = false; if (ok) typed = "" }
        }
    }
}

@Composable
private fun DecisionRow(ui: CompanyUi, d: Decision) {
    val p = LocalPaper.current
    val text = ProjectDecisions.textOf(d, ui.company()?.ongoing == true)
    val day = ProjectDecisions.dayOf(d)
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.Top) {
        Column(Modifier.weight(1f)) {
            Text(text, color = p.text, fontSize = Type.s14, lineHeight = Type.line20)
            if (!d.why.isNullOrBlank()) Text(d.why!!, color = p.muted, fontSize = Type.s12, lineHeight = Type.line16)
        }
        if (day != null) Text(dueLabel(day), color = p.faint, fontSize = Type.s12, fontFamily = GeistMono, modifier = Modifier.padding(start = Space.s8, top = Space.s4))
        RoundButton(Icons.Filled.Close, tr("Remove"), size = 32.dp, modifier = Modifier.padding(start = Space.s8)) { ui.call({ it.deleteDecision(d.id) }) }
    }
}
