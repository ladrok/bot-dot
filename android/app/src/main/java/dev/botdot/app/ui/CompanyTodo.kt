package dev.botdot.app.ui

import dev.botdot.app.data.without
import dev.botdot.app.data.locale
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.wrapContentHeight
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Description
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Repeat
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
import androidx.compose.material3.SwipeToDismissBox
import androidx.compose.material3.SwipeToDismissBoxValue
import androidx.compose.material3.rememberSwipeToDismissBoxState
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberDatePickerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.key
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.botdot.app.data.Bot
import dev.botdot.app.data.Company
import dev.botdot.app.data.Decision
import dev.botdot.app.data.I18n
import dev.botdot.app.data.ProjectDecisions
import dev.botdot.app.data.ProjectDesk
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

/** A day as a date, "3 Nov". */
internal fun dateLabel(due: String): String = runCatching { LocalDate.parse(due).format(java.time.format.DateTimeFormatter.ofPattern(I18n.shortDay, I18n.locale)) }.getOrDefault(due)

/** A day as the To-do and the calendar say it: Today, Tomorrow, else "3 Nov". */
internal fun dueLabel(due: String): String = when (ProjectTodo.dueKind(due)) {
    ProjectTodo.Due.TODAY -> tr("Today")
    ProjectTodo.Due.TOMORROW -> tr("Tomorrow")
    else -> dateLabel(due)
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
 * Done; in All and You the week's plan; the project's items, each with whom it is for, its chip (that its bot works
 * on it or was sent it, its due day, late in words; a repeat is a small mark beside it), who added, edited or ticked it, its tick and Delete; Add a task with who and when; then the decisions. What waits for
 * the owner is in Needs you, not here (#1833). A server without `project-todos` gets the owner's tasks as before.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun TodoPanel(ui: CompanyUi, c: Company, bots: List<Bot>, features: Collection<String>, ways: CompanyWays = CompanyWays(), tilesMove: Boolean = false) {
    val p = LocalPaper.current
    // What it holds, its number, its filter and each tap are the shared ProjectDesk's (both phones); CompanyScreen keeps the filter over a rotation.
    val desk = ui.desk ?: return
    val s by desk.state.collectAsState()
    val panel = s.todo ?: return
    val full = panel.full
    val n = panel.count
    Column(Modifier.fillMaxWidth().cardRing("todo").raised(Radius.card).padding(Space.s16),
        verticalArrangement = Arrangement.spacedBy(Space.s12)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(panel.title, color = p.text, fontSize = Type.s16, fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f))
            CardPencil("todo", panel.title)
            if (n > 0) Text(n.toString(), color = p.inkText, fontSize = Type.s12, fontWeight = FontWeight.SemiBold, modifier = Modifier.clip(CircleShape).background(p.ink).padding(horizontal = Space.s8, vertical = Space.s4))
        }
        if (full) Filters(panel.filter, desk::todoFilter)
        if (panel.plan != null) PlanCard(ui, c)
        panel.rows.forEach { r -> key(r.todo.id) { TodoRow(ui, desk, r, full, c, bots, ways, tilesMove) } }
        key(c.id) { if (full) AddTodo(ui, desk, s.adding, c, bots) else AddTask(ui, desk, s.adding, c) }
        if (ProjectDecisions.FEATURE in features) key(c.id) { Decisions(ui, desk, c) }
    }
}

@Composable
private fun Filters(on: String, onPick: (String) -> Unit) {
    val p = LocalPaper.current
    val words = mapOf("all" to tr("All"), "you" to tr("You"), "bots" to tr("Bots"), "done" to tr("Done"))
    // A segmented group (selectable, one on): its words name each, and TalkBack says which is selected; not tabs, there is no tab panel.
    Row(Modifier.fillMaxWidth().clip(Radius.card).background(p.raise2).padding(Space.s4).selectableGroup()) {
        ProjectTodo.FILTERS.forEach { k ->
            Box(Modifier.weight(1f).clip(Radius.small).background(if (k == on) p.fill else Color.Transparent).selectable(selected = k == on, role = Role.RadioButton) { onPick(k) }
                .heightIn(min = 36.dp), contentAlignment = Alignment.Center) {
                Text(words[k].orEmpty(), color = if (k == on) p.text else p.muted, fontSize = Type.s12, fontWeight = if (k == on) FontWeight.SemiBold else FontWeight.Normal)
            }
        }
    }
}

/** "Done · Undo", "Deleted · Undo" or "Removed · Undo" (#1882): the line stands a few seconds, and Undo sends nothing the owner would lose. */
@Composable
internal fun UndoLine(what: String, onUndo: () -> Unit) {
    val p = LocalPaper.current
    Row(verticalAlignment = Alignment.CenterVertically) {
        Text("$what · ", color = p.muted, fontSize = Type.s14)
        Text(tr("Undo"), color = p.text, fontSize = Type.s14, textDecoration = TextDecoration.Underline,
            modifier = Modifier.clickable(onClickLabel = tr("Undo"), onClick = onUndo).heightIn(min = 44.dp).padding(horizontal = Space.s4).wrapContentHeight(Alignment.CenterVertically))
    }
}

/**
 * An item: whom it is for, its text, its chip, its tick, and Delete (the owner's alone) on a server with the full To-do.
 * Editing it (#1882) is its own pieces, no new buttons: a long press on its text opens a field in the row, a tap on its chip
 * (or the empty spot where it would be) the When sheet with quick picks, a tap on its head the Who menu. Ticked a moment
 * ago it reads "Done · Undo"; deleted, "Deleted · Undo" in its place.
 */
@OptIn(ExperimentalFoundationApi::class, ExperimentalMaterial3Api::class)
@Composable
private fun TodoRow(ui: CompanyUi, desk: ProjectDesk, r: ProjectTodo.Row, full: Boolean, c: Company, bots: List<Bot>, ways: CompanyWays, tilesMove: Boolean) {
    val p = LocalPaper.current
    val t = r.todo
    val bot = r.bot
    if (r.hold == ProjectTodo.Hold.DELETED) {
        Row(Modifier.fillMaxWidth().heightIn(min = 44.dp), verticalAlignment = Alignment.CenterVertically) { UndoLine(tr("Deleted")) { desk.undoDeleteTodo(t.id) } }
        return
    }
    val canEdit = full && ProjectTodo.editable(t)
    // Its field is open while it has a draft, which stays with the project (#2638).
    val drafts = ui.app.projectDrafts
    val field = ProjectDrafts.todo(t.id)
    val editing = drafts[c.id, field]
    var whoOpen by remember(t.id) { mutableStateOf(false) }
    var whenOpen by remember(t.id) { mutableStateOf(false) }
    if (editing != null && canEdit) { EditText(ui, desk, t, bot, editing, { drafts[c.id, field] = it }) { drafts[c.id, field] = null }; return }
    val swipes = ProjectTodo.swipes(full, tilesMove, r.hold)
    SwipeRow(swipes, t.done, r.deleteWords, ProjectTodo.tickWords(t), onTick = { ui.scope.launch { desk.tickTodo(t.id, !t.done) } }, onDelete = { ui.scope.launch { desk.deleteTodo(t.id) } }) {
    Row(Modifier.fillMaxWidth().heightIn(min = 44.dp), verticalAlignment = Alignment.CenterVertically) {
        Box {
            Box(Modifier.semantics { contentDescription = r.forWords }.then(if (canEdit) Modifier.clip(CircleShape).clickable(onClickLabel = bot?.name ?: tr("You")) { whoOpen = true } else Modifier)) {
                if (bot != null) BotFigure(bot.color, "idle", 24, bot.outfit) else YouHead()
            }
            DropdownMenu(whoOpen, { whoOpen = false }) {
                DropdownMenuItem({ Text(tr("You"), color = p.text) }, { whoOpen = false; ui.scope.launch { desk.editTodo(t.id, ProjectTodo.Edit(bot = "")) } }, leadingIcon = { YouHead() })
                ProjectTodo.projectBots(c, bots).forEach { b ->
                    DropdownMenuItem({ Text(b.name, color = p.text) }, { whoOpen = false; ui.scope.launch { desk.editTodo(t.id, ProjectTodo.Edit(bot = b.id)) } }, leadingIcon = { BotFigure(b.color, "idle", 24, b.outfit) })
                }
            }
        }
        Column(Modifier.weight(1f).padding(horizontal = Space.s12)) {
            Text(t.text, color = if (t.done) p.faint else p.text, fontSize = Type.s14, lineHeight = Type.line20, maxLines = 3, overflow = TextOverflow.Ellipsis,
                textDecoration = if (t.done) TextDecoration.LineThrough else null,
                modifier = Modifier.then(if (canEdit) Modifier.combinedClickable(onLongClickLabel = tr("Edit"), onLongClick = { drafts[c.id, field] = t.text }, onClick = {}) else Modifier))
            // Who added, edited or ticked it, when that was not the owner (#1887).
            r.by?.let { Text(it, color = p.faint, fontSize = Type.s12, lineHeight = Type.line16, maxLines = 1, overflow = TextOverflow.Ellipsis) }
            // What the bot or the Chief recorded (ADR 286): its note, plain text, and what came out of it as a tap target.
            if (r.note.isNotEmpty()) Text(r.note, color = p.muted, fontSize = Type.s12, lineHeight = Type.line16, maxLines = 2, overflow = TextOverflow.Ellipsis)
            r.result?.let { res -> TodoResult(ui, c, res, ways) }
        }
        if (r.hold == ProjectTodo.Hold.DONE) {
            UndoLine(tr("Done")) { ui.scope.launch { desk.untickTodo(t.id) } }
        } else {
            if (full) TodoChip(r, if (canEdit) ({ whenOpen = true }) else null)
            // The tick and Delete are named by their item: a list of twenty is not twenty "Done" (Material gives the checked state).
            Checkbox(t.done, { done -> ui.scope.launch { desk.tickTodo(t.id, done) } }, colors = CheckboxDefaults.colors(checkedColor = p.ink, checkmarkColor = p.inkText, uncheckedColor = p.line2),
                modifier = Modifier.semantics { contentDescription = t.text })
            if (full) RoundButton(Icons.Filled.Close, r.deleteWords, size = 48.dp) { ui.scope.launch { desk.deleteTodo(t.id) } }
        }
    }
    }
    if (whenOpen) ModalBottomSheet(onDismissRequest = { whenOpen = false }) {
        // The picks and the sheet send only what differs (ProjectTodo.changes); the item itself is what the sheet shows.
        WhenSheet(t.due, t.repeat, quick = ProjectTodo.quickPicks(t), onQuick = { q -> whenOpen = false; ui.scope.launch { desk.editTodo(t.id, ProjectTodo.quickEdit(q)) } }) { d, rr ->
            ui.scope.launch { desk.editTodo(t.id, ProjectTodo.Edit(due = d ?: "", repeat = rr, stopRepeat = rr == null)) }
        }
    }
}

/**
 * A swipe on a row (#1890): toward the end ticks (or unticks), toward the start deletes, where [ProjectTodo.swipes] offers it: the
 * flow, not the canvas where tiles are moved, and not a row held for Undo. The row springs back and the same "Done · Undo" or
 * "Deleted · Undo" line stands in its place. The tick and Delete buttons stay; TalkBack gets the two as actions of the row.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun SwipeRow(swipes: ProjectTodo.Swipes, done: Boolean, deleteWords: String, tickWords: String, onTick: () -> Unit, onDelete: () -> Unit, content: @Composable () -> Unit) {
    if (!swipes.toEnd && !swipes.toStart) { content(); return }
    val p = LocalPaper.current
    val state = rememberSwipeToDismissBoxState(confirmValueChange = { v ->
        when (v) {
            SwipeToDismissBoxValue.StartToEnd -> if (swipes.toEnd) onTick()
            SwipeToDismissBoxValue.EndToStart -> if (swipes.toStart) onDelete()
            SwipeToDismissBoxValue.Settled -> Unit
        }
        false // the row springs back: the hold line (Undo) or the new state is drawn by the desk
    })
    SwipeToDismissBox(state, enableDismissFromStartToEnd = swipes.toEnd, enableDismissFromEndToStart = swipes.toStart,
        modifier = Modifier.semantics { customActions = listOfNotNull(
            if (swipes.toEnd) CustomAccessibilityAction(tickWords) { onTick(); true } else null,
            if (swipes.toStart) CustomAccessibilityAction(deleteWords) { onDelete(); true } else null) },
        backgroundContent = {
            val toEnd = state.dismissDirection == SwipeToDismissBoxValue.StartToEnd
            val toStart = state.dismissDirection == SwipeToDismissBoxValue.EndToStart
            Box(Modifier.fillMaxSize().clip(Radius.small).background(if (toStart) p.errSoft else if (toEnd) p.okSoft else Color.Transparent).padding(horizontal = Space.s16),
                contentAlignment = if (toStart) Alignment.CenterEnd else Alignment.CenterStart) {
                if (toEnd) Icon(Icons.Filled.Check, null, tint = p.okText)
                if (toStart) Icon(Icons.Filled.Delete, null, tint = p.err)
            }
        }) { content() }
}

/** What came out of an item (ADR 286): a file opens in Files over the project's folder, a run in the chat of the bot that made it; a card is named only. */
@Composable
private fun TodoResult(ui: CompanyUi, c: Company, res: ProjectTodo.Result, ways: CompanyWays) {
    val p = LocalPaper.current
    val open: (() -> Unit)? = when (val o = ProjectTodo.opens(res, c.folder?.name)) {
        is ProjectTodo.Opens.File -> { { ways.onFolderFile(o.folder, o.path) } }
        // the chat of the bot that made the run (the item's bot may be another, or none)
        is ProjectTodo.Opens.Run -> { { ui.app.jump = o.hit; ways.onBot(o.bot) } }
        null -> null
    }
    val icon = if (res.kind == "run") Icons.Filled.PlayArrow else Icons.Filled.Description
    Row(Modifier.heightIn(min = if (open != null) 44.dp else 0.dp).then(if (open != null) Modifier.clickable(onClickLabel = ProjectTodo.resultOpenWords(res), onClick = open) else Modifier),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Space.s4)) {
        Icon(icon, null, tint = p.muted, modifier = Modifier.size(14.dp))
        Text(ProjectTodo.resultWords(res), color = p.text, fontSize = Type.s12, maxLines = 1, overflow = TextOverflow.Ellipsis, textDecoration = if (open != null) TextDecoration.Underline else null)
    }
}

/** An item's text turned into a field in its row: Save (or Done on the keyboard) sends only a change, Cancel restores it. Max 300. */
@Composable
private fun EditText(ui: CompanyUi, desk: ProjectDesk, t: Todo, bot: Bot?, typed: String, onType: (String) -> Unit, onClose: () -> Unit) {
    var busy by remember { mutableStateOf(false) }
    fun save() {
        if (busy) return
        busy = true
        ui.app.scope.launch { try { if (desk.editTodo(t.id, ProjectTodo.Edit(text = typed))) onClose() } finally { busy = false } }
    }
    Row(Modifier.fillMaxWidth().heightIn(min = 44.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Space.s8)) {
        if (bot != null) BotFigure(bot.color, "idle", 24, bot.outfit) else YouHead()
        Field(typed, { onType(it.take(300)) }, singleLine = true, enabled = !busy,
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done), keyboardActions = KeyboardActions(onDone = { save() }),
            modifier = Modifier.weight(1f).semantics { contentDescription = tr("Edit") })
        RoundButton(Icons.Filled.Check, tr("Save"), size = 40.dp) { save() }
        RoundButton(Icons.Filled.Close, tr("Cancel"), size = 40.dp) { onClose() }
    }
}

/**
 * Its one chip (ProjectTodo.chip, #1887): that its bot works on it or was sent it today, else its due day, late in words ("Late ·
 * 3 Dec") as well as the warning colour, a repeating item's too; a repeat is a small mark beside it, named "Repeats Weekly".
 * [onClick] makes it the way to the When sheet (#1882), also where it is empty.
 */
@Composable
private fun TodoChip(r: ProjectTodo.Row, onClick: (() -> Unit)?) {
    val p = LocalPaper.current
    val t = r.todo
    val tap = if (onClick != null) Modifier.clickable(onClickLabel = tr("Due"), onClick = onClick) else Modifier
    val chip = r.chip
    if (chip == null) {
        if (onClick != null) RoundButton(Icons.Outlined.CalendarMonth, tr("Due"), size = 32.dp, onClick = onClick)
    } else {
        val color = when (chip) {
            ProjectTodo.Chip.LATE -> p.warnText
            ProjectTodo.Chip.WORKING -> p.okText
            ProjectTodo.Chip.SENT -> p.faint
            ProjectTodo.Chip.DUE -> p.muted
        }
        Text(ProjectTodo.chipWords(chip, t, ::dueLabel), color = color, fontSize = Type.s12, maxLines = 1, overflow = TextOverflow.Ellipsis,
            modifier = Modifier.widthIn(max = 110.dp).clip(Radius.pill).background(p.sunk).then(tap).padding(horizontal = Space.s8, vertical = Space.s4))
    }
    t.repeat?.let { rep ->
        Icon(Icons.Filled.Repeat, contentDescription = ProjectTodo.repeatWords(rep, ::weekdayName), tint = p.faint, modifier = Modifier.padding(start = Space.s4).size(14.dp))
    }
}

/**
 * Add a task: whom it is for (a head that opens the project's bots), the text, when (a day and how it repeats), Add. "@Bot text" still gives it to that
 * bot. A day or a rhythm at the end of the text ("Call the bank tomorrow", "invoices every Monday", #1890) is read as it is typed and shown in When, with a
 * button that keeps the words as plain text; a day picked by hand wins. iOS shows it once it draws this row (#1375).
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun AddTodo(ui: CompanyUi, desk: ProjectDesk, adding: Boolean, c: Company, bots: List<Bot>) {
    val p = LocalPaper.current
    val drafts = ui.app.projectDrafts
    val row = drafts.adding(c.id)
    val (typed, who, due, repeat, dropped) = row
    fun keep(now: ProjectDrafts.Adding) = drafts.keepAdding(c.id, now)
    var whoOpen by remember { mutableStateOf(false) }
    var whenOpen by remember { mutableStateOf(false) }
    val bot = who?.let { id -> bots.firstOrNull { it.id == id } }
    val pv = ProjectTodo.preview(typed, bots, who, due, repeat, dropped, day = ::dateLabel)
    // Opening When over typed words takes them over: what was read becomes the pick and leaves the text, so None is no rhythm.
    fun openWhen() {
        val t = ProjectTodo.takeOver(typed, bots, due, repeat, dropped)
        keep(row.copy(typed = t.typed, due = t.due, repeat = t.repeat))
        whenOpen = true
    }
    // "@Bot text" gives it to that bot; one at a time, while [adding] Add waits.
    fun go() {
        if (adding) return
        ui.app.scope.launch { if (desk.addTyped(typed, bot?.id, due, repeat, dropped)) keep(ProjectDrafts.Adding()) }
    }
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Space.s8)) {
        Box {
            Box(Modifier.size(40.dp).clip(CircleShape).clickable(onClickLabel = bot?.name ?: tr("You")) { whoOpen = true }, contentAlignment = Alignment.Center) {
                if (bot != null) BotFigure(bot.color, "idle", 28, bot.outfit) else YouHead(28)
            }
            DropdownMenu(whoOpen, { whoOpen = false }) {
                DropdownMenuItem({ Text(tr("You"), color = p.text) }, { keep(row.copy(who = null)); whoOpen = false }, leadingIcon = { YouHead() })
                ProjectTodo.projectBots(c, bots).forEach { b ->
                    DropdownMenuItem({ Text(b.name, color = p.text) }, { keep(row.copy(who = b.id)); whoOpen = false }, leadingIcon = { BotFigure(b.color, "idle", 24, b.outfit) })
                }
            }
        }
        Field(typed, { keep(row.copy(typed = it.take(300))) }, singleLine = true, enabled = !adding, placeholder = { Text(tr("Add a task")) },
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done), keyboardActions = KeyboardActions(onDone = { if (typed.isNotBlank()) go() }),
            modifier = Modifier.weight(1f).semantics { contentDescription = tr("Add a task") })
        // What adding will give: the day and rhythm picked here, else those read from the words (shown the same).
        val r = pv.repeat
        val whenWords = if (r != null) ProjectTodo.rhythmLabel(r, ::weekdayName) else pv.due?.let(::dueLabel)
        if (whenWords != null) Text(whenWords, color = p.text, fontSize = Type.s12, maxLines = 1, overflow = TextOverflow.Ellipsis,
            modifier = Modifier.widthIn(max = 90.dp).clip(Radius.pill).background(p.sunk).clickable(onClickLabel = tr("Due")) { openWhen() }.padding(horizontal = Space.s12, vertical = Space.s8))
        else RoundButton(Icons.Outlined.CalendarMonth, tr("Due"), size = 40.dp) { openWhen() }
        // The words it understood stay text if the owner says so: a misread day would delay a bot's start.
        if (pv.read.isNotEmpty()) RoundButton(Icons.Filled.Close, tr("Keep “{words}” as text", "words" to pv.read), size = 40.dp) { keep(row.copy(dropped = pv.read)) }
        // Says that adding sends the bot to work, or starts it on a day (ADR 190): "Send to Ada", "Add · starts Ada on Fri".
        GoButton(pv.addWords, enabled = typed.isNotBlank(), busy = adding, modifier = Modifier.widthIn(max = 180.dp), maxLines = 1) { go() }
    }
    if (whenOpen) {
        // The sheet shows, and acts on, what the typed words say taken over (also words typed while it is open): a change takes them over with it.
        val t = ProjectTodo.takeOver(typed, bots, due, repeat, dropped)
        ModalBottomSheet(onDismissRequest = { whenOpen = false }) {
            WhenSheet(t.due, t.repeat) { d, rr -> keep(row.copy(typed = t.typed, due = d, repeat = rr)) }
        }
    }
}

/** When: a day (picked on a calendar, or none) and how it repeats; a weekly one on its weekdays, a custom one every N days. */
@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
private fun WhenSheet(due: String?, repeat: Repeat?, quick: List<ProjectTodo.Quick> = emptyList(), onQuick: (ProjectTodo.Quick) -> Unit = {}, onChange: (String?, Repeat?) -> Unit) {
    val p = LocalPaper.current
    var picking by remember { mutableStateOf(false) }
    val words = mapOf("" to tr("None"), "day" to tr("Daily"), "week" to tr("Weekly"), "month" to tr("Monthly"), "days" to tr("Custom"))
    Column(Modifier.fillMaxWidth().padding(horizontal = Space.s16).padding(bottom = Space.s24).navigationBarsPadding(), verticalArrangement = Arrangement.spacedBy(Space.s16)) {
        // The quick picks of an item's chip (#1882): Tomorrow, Next week, No date, Stop repeating.
        if (quick.isNotEmpty()) FlowRow(horizontalArrangement = Arrangement.spacedBy(Space.s8), verticalArrangement = Arrangement.spacedBy(Space.s8)) {
            quick.forEach { q ->
                Text(ProjectTodo.quickWords(q), color = p.text, fontSize = Type.s14,
                    modifier = Modifier.clip(Radius.pill).background(p.sunk).clickable { onQuick(q) }.heightIn(min = 44.dp).padding(horizontal = Space.s16).wrapContentHeight(Alignment.CenterVertically))
            }
        }
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(due?.let(::dueLabel) ?: tr("Due"), color = if (due != null) p.text else p.muted, fontSize = Type.s16,
                modifier = Modifier.weight(1f).clip(Radius.card).background(p.raise2).clickable { picking = true }.padding(horizontal = Space.s16, vertical = Space.s12))
            if (due != null) RoundButton(Icons.Filled.Close, tr("Remove"), size = 40.dp, modifier = Modifier.padding(start = Space.s8)) { onChange(null, repeat) }
        }
        Chips(ProjectTodo.RHYTHMS.map { it to words[it].orEmpty() }, repeat?.every ?: "") { onChange(due, ProjectTodo.rhythmPick(it, repeat, due)) }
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
private fun AddTask(ui: CompanyUi, desk: ProjectDesk, adding: Boolean, c: Company) {
    val drafts = ui.app.projectDrafts
    val typed = drafts[c.id, ProjectDrafts.ADD_PLAIN].orEmpty()
    AskField(typed, { drafts[c.id, ProjectDrafts.ADD_PLAIN] = it.take(300) }, label = tr("Add a task"), placeholder = tr("Add a task"), button = tr("Add"), busy = adding) {
        if (!adding) ui.app.scope.launch { if (desk.addTodo(typed, null, null, null)) drafts[c.id, ProjectDrafts.ADD_PLAIN] = null }
    }
}

/** The owner's decisions (#694): the last five, newest first, with the reason under each and its day; Add a decision under them. */
@Composable
private fun Decisions(ui: CompanyUi, desk: ProjectDesk, c: Company) {
    val p = LocalPaper.current
    val drafts = ui.app.projectDrafts
    val typed = drafts[c.id, ProjectDrafts.DECIDE].orEmpty()
    var adding by remember { mutableStateOf(false) }
    Column(Modifier.fillMaxWidth().padding(top = Space.s8), verticalArrangement = Arrangement.spacedBy(Space.s8)) {
        Text(tr("Decisions"), color = p.text, fontSize = Type.s14, fontWeight = FontWeight.SemiBold)
        ProjectDecisions.shown(c.decisions).forEach { d -> DecisionRow(ui, desk, c, d) }
        AskField(typed, { drafts[c.id, ProjectDrafts.DECIDE] = it.take(600) }, label = tr("Add a decision"), placeholder = tr("Add a decision"), button = tr("Add"), busy = adding) {
            if (adding) return@AskField
            adding = true
            ui.app.scope.launch { try { if (desk.addDecision(typed)) drafts[c.id, ProjectDrafts.DECIDE] = null } finally { adding = false } }
        }
    }
}

@Composable
private fun DecisionRow(ui: CompanyUi, desk: ProjectDesk, c: Company, d: Decision) {
    val p = LocalPaper.current
    val text = ProjectDecisions.textOf(d, c.ongoing)
    val day = ProjectDecisions.dayOf(d)
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.Top) {
        Column(Modifier.weight(1f)) {
            Text(text, color = p.text, fontSize = Type.s14, lineHeight = Type.line20)
            if (!d.why.isNullOrBlank()) Text(d.why!!, color = p.muted, fontSize = Type.s12, lineHeight = Type.line16)
        }
        if (day != null) Text(dueLabel(day), color = p.faint, fontSize = Type.s12, modifier = Modifier.padding(start = Space.s8, top = Space.s4))
        RoundButton(Icons.Filled.Close, tr("Remove"), size = 32.dp, modifier = Modifier.padding(start = Space.s8)) { ui.scope.launch { desk.deleteDecision(d.id) } }
    }
}
