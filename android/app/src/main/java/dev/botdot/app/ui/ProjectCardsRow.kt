package dev.botdot.app.ui

import androidx.activity.compose.BackHandler
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.ArrowUpward
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.MoreHoriz
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.Edit
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.layout.SubcomposeLayout
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import dev.botdot.app.data.CardBody
import dev.botdot.app.data.CardItem
import dev.botdot.app.data.Overviews
import dev.botdot.app.data.ProjectCard
import dev.botdot.app.data.ProjectBoard
import dev.botdot.app.data.ProjectCards
import dev.botdot.app.data.ProjectDesk
import dev.botdot.app.data.ProjectState
import dev.botdot.app.data.tr
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlin.time.Clock

/**
 * The cards made by Claude at the top of a project's floor (#776; web: public/project-cards.js; the rules are
 * [ProjectCards]'s): two to a line, a table, a list, the ask field and the questions over two. The page header's Add card turns in
 * place into the ask field; the Chief's questions follow in the same place (dashes for how far, the ask and earlier
 * answers as chips, ready answers and an Other field); while a run builds a card it shows its title, a shimmer, one live
 * line and a bar; a card built a moment ago has a green outline. Each card: refresh, and a menu Change, Refresh, Remove.
 */
/**
 * What the cards share while drawn (#776): the project's shared [ProjectDesk] (ADR 242), which holds the open ask, the
 * refused words, the fresh cards and the cards on their way off, and [state], what it says now. Each tap is sent in
 * [scope], the app's, which outlives the screen; a card's Add login opens the project's settings ([onLogin]). [drafts] hold what is half-typed in them.
 */
internal class CardsState(val desk: ProjectDesk, val state: ProjectState, private val scope: CoroutineScope, private val drafts: ProjectDrafts, val onLogin: () -> Unit) {
    private val project = state.project?.id.orEmpty()
    /** The cards and the ask, not New card: the page header's Add card (web: ProjectCards.addHTML) opens the ask, so no tile of the board does. */
    fun slots(): List<ProjectCards.Slot> = state.cards.orEmpty().filterNot { it is ProjectCards.Slot.New }
    fun send(block: suspend (ProjectDesk) -> Unit) { scope.launch { block(desk) } }
    /** What is half-typed in a card's field, the project's own (#2638); null, nothing. */
    fun draft(field: String): String? = drafts[project, field]
    fun type(field: String, words: String?) { drafts[project, field] = words }
    /** The ask field's Send: its words stay kept until botdot took them. */
    fun ask(field: String, words: String) { type(field, words); send { if (it.ask(words)) drafts.sent(project, field, words) } }
    fun other(k: ProjectCard) = ProjectDrafts.answer(k.id, k.next?.q)
    /** Back in a project where an ask was left half-typed: its field opens again. */
    fun reopen() { if (state.asking == null) drafts.ask(project, state.project?.cards.orEmpty().map { it.id })?.let(desk::openCard) }
    fun close(field: String) { type(field, null); desk.closeCard() }
}

/** The cards as the project's desk has them; null while there is no desk (no botdot to reach). */
@Composable
internal fun rememberCards(ui: CompanyUi): CardsState? {
    val desk = ui.desk ?: return null
    val s by desk.state.collectAsState()
    // Back on Close: the ask field closes, nothing is sent.
    val st = CardsState(desk, s, ui.app.scope, ui.app.projectDrafts) { ui.settingsOpen = true }
    LaunchedEffect(desk, s.project?.id) { st.reopen() }
    BackHandler(enabled = s.asking != null) { st.close(ProjectDrafts.card(s.asking?.takeIf { it != ProjectCards.NEW })) }
    return st
}

/** One card, the ask field, the questions or New card, in [m]; [canvas]: on an arranged board, a card's list fits its height. */
@Composable
internal fun CardSlot(st: CardsState, s: ProjectCards.Slot, m: Modifier, canvas: Boolean = false) {
    when (s) {
        is ProjectCards.Slot.New -> Unit // drawn by the page header's Add card, in no tile (slots() leaves it out)
        // Refused, the desk opens the field again with the words ([ProjectState.refused]).
        is ProjectCards.Slot.Ask -> {
            val field = ProjectDrafts.card(s.card?.id)
            AskCard(m, st.draft(field) ?: st.state.refused ?: s.card?.name.orEmpty(), onType = { st.type(field, it) }, onClose = { st.close(field) }) { text -> st.ask(field, text) }
        }
        is ProjectCards.Slot.Questions -> QuestionsCard(m, s.card, typed = st.draft(st.other(s.card)).orEmpty(), onType = { st.type(st.other(s.card), it) },
            onAnswer = { text, done ->
                val field = st.other(s.card)
                st.send { val ok = it.answer(s.card.id, text); if (ok) st.type(field, null); done(ok) }
            },
            onClose = { st.type(st.other(s.card), null); st.send { it.closeQuestions(s.card.id) } })
        // A removed card stands as "Removed · Undo" until its DELETE is sent (#1882); Undo sends nothing.
        is ProjectCards.Slot.Removed -> RemovedCard(m, canvas) { st.desk.undoRemoveCard(s.card.id) }
        is ProjectCards.Slot.Card -> BoardCard(m, s.card, fresh = s.card.id in st.state.fresh, size = st.state.textSize(s.card), canvas = canvas,
            onRefresh = { st.send { it.refreshCard(s.card.id) } },
            onChange = { st.desk.openCard(s.card.id) },
            onRemove = { st.send { it.removeCard(s.card.id) } },
            onSize = if (st.state.sizes) ({ to -> st.send { it.sizeCard(s.card.id, to) } }) else null,
            onLogin = if (st.state.addsLogin(s.card)) st.onLogin else null)
    }
}

/** "Removed · Undo" in the place of a card removed a moment ago (#1882): a line, not a control that stays. */
@Composable
private fun RemovedCard(modifier: Modifier, fill: Boolean, onUndo: () -> Unit) {
    val p = LocalPaper.current
    Box(modifier.then(if (fill) Modifier.fillMaxSize() else Modifier).heightIn(min = 44.dp).clip(Radius.card).background(p.fill), contentAlignment = Alignment.Center) {
        UndoLine(tr("Removed"), onUndo)
    }
}

/** The board's pieces not on it yet (#780), as picks under the ask of a new card. */
@Composable
internal fun CardPicks(st: CardsState) {
    if (st.state.asking == ProjectCards.NEW && st.state.pieces.isNotEmpty()) PiecePicks(st.state.pieces) { k -> st.type(ProjectDrafts.card(null), null); st.send { it.putPiece(k) } }
}

@Composable
internal fun ProjectCardsRow(ui: CompanyUi) {
    val st = rememberCards(ui) ?: return
    Column(verticalArrangement = Arrangement.spacedBy(Space.s12)) {
        ProjectCards.lines(st.slots()).forEach { line ->
            Row(Modifier.fillMaxWidth().then(if (line.size > 1) Modifier.height(IntrinsicSize.Min) else Modifier), horizontalArrangement = Arrangement.spacedBy(Space.s12)) {
                line.forEach { s -> CardSlot(st, s, Modifier.weight(1f).then(if (line.size > 1) Modifier.fillMaxHeight() else Modifier)) }
                if (line.size == 1 && !line[0].wide) Spacer(Modifier.weight(1f))
            }
        }
        CardPicks(st)
    }
}

private fun Modifier.cardBox(p: Paper, outline: Color? = null): Modifier =
    raised(Radius.card).then(if (outline != null) Modifier.border(1.dp, outline, Radius.card) else Modifier)

/** A pick for each piece the board can get (#780): a tap puts it on. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun PiecePicks(pieces: List<String>, onPick: (String) -> Unit) {
    val p = LocalPaper.current
    FlowRow(horizontalArrangement = Arrangement.spacedBy(Space.s8), verticalArrangement = Arrangement.spacedBy(Space.s8)) {
        pieces.forEach { k ->
            Row(Modifier.clip(Radius.pill).background(p.fill).clickable(onClickLabel = ProjectBoard.label(k)) { onPick(k) }.heightIn(min = 40.dp).padding(horizontal = Space.s12),
                verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Space.s4)) {
                Icon(Icons.Filled.Add, null, tint = p.muted, modifier = Modifier.size(16.dp))
                Text(ProjectBoard.label(k), color = p.text, fontSize = Type.s14)
            }
        }
    }
}

/** The Chief's head, as the ask field and the questions show it. */
@Composable
private fun ChiefHead(size: Int = 28) {
    val chief = chiefNamed()
    BotFigure(chief.color, "idle", size, chief.outfit)
}

/** A white round arrow that sends; faint while there is nothing to send. */
@Composable
private fun SendArrow(enabled: Boolean, onClick: () -> Unit) {
    val p = LocalPaper.current
    Box(Modifier.size(40.dp).clip(CircleShape).background(if (enabled) p.ink else p.fill).clickable(enabled = enabled, onClickLabel = tr("Send"), onClick = onClick),
        contentAlignment = Alignment.Center) {
        Icon(Icons.Filled.ArrowUpward, tr("Send"), tint = if (enabled) p.inkText else p.faint, modifier = Modifier.size(18.dp))
    }
}

/** The ask field: a new card's, or a card's Change with its title in it. */
@Composable
private fun AskCard(modifier: Modifier, typed: String, onType: (String) -> Unit, onClose: () -> Unit, onGo: (String) -> Unit) {
    val p = LocalPaper.current
    val requester = remember { FocusRequester() }
    LaunchedEffect(Unit) { runCatching { requester.requestFocus() } }
    fun go() { val text = typed.trim(); if (text.isNotEmpty()) onGo(text) }
    Row(modifier.heightIn(min = 148.dp).cardBox(p).padding(Space.s12), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Space.s8)) {
        ChiefHead(32)
        Field(typed, { onType(it.take(200)) }, singleLine = true, keyboardOptions = KeyboardOptions(imeAction = ImeAction.Send), keyboardActions = KeyboardActions(onSend = { go() }),
            modifier = Modifier.weight(1f).focusRequester(requester).semantics { contentDescription = tr("New card") })
        SendArrow(typed.isNotBlank()) { go() }
        CardIcon(Icons.Filled.Close, tr("Close"), onClose)
    }
}

/** The Chief's questions for a card, in its place on the board. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun QuestionsCard(modifier: Modifier, k: ProjectCard, typed: String, onType: (String) -> Unit, onAnswer: (String, (Boolean) -> Unit) -> Unit, onClose: () -> Unit) {
    val p = LocalPaper.current
    val q = k.next
    var sent by remember(k.id, k.answers.size) { mutableStateOf(false) }
    // Locked from the tap until the server answered: a refusal (said by `done`) unlocks it, and the words stay for another try (#1872).
    fun answer(text: String) { if (!sent && text.isNotBlank()) { sent = true; onAnswer(text.trim()) { ok -> if (!ok) sent = false } } }
    Column(modifier.cardBox(p).padding(Space.s12), verticalArrangement = Arrangement.spacedBy(Space.s12)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            ChiefHead()
            Text(k.name, color = p.text, fontSize = Type.s16, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f).padding(horizontal = Space.s12))
            val dashes = ProjectCards.dashes(k)
            if (dashes.isNotEmpty()) Row(horizontalArrangement = Arrangement.spacedBy(Space.s4), modifier = Modifier.padding(end = Space.s8)) {
                dashes.forEach { d -> Box(Modifier.width(18.dp).height(3.dp).clip(RoundedCornerShape(2.dp)).background(when (d) { "done" -> p.ok; "now" -> p.text; else -> p.line2 })) }
            }
            CardIcon(Icons.Filled.Close, tr("Close"), onClose)
        }
        FlowRow(horizontalArrangement = Arrangement.spacedBy(Space.s8), verticalArrangement = Arrangement.spacedBy(Space.s8), itemVerticalAlignment = Alignment.CenterVertically) {
            // The ask is in the head until the Chief names the card: not twice.
            if (k.title.isNotBlank() && k.title != k.ask) SaidChip(k.ask)
            k.answers.forEach { a ->
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(a.q, color = p.muted, fontSize = Type.s14, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.widthIn(max = 180.dp).padding(end = Space.s8))
                    SaidChip(a.a)
                }
            }
        }
        if (q == null) {
            // Every question answered: the card waits in the line of builds (#1880), or the Chief still thinks of its questions.
            val line = if (k.questions != null) ProjectCards.queueLine(k) else null
            if (line != null) QueuedLine(line) else Waiting()
        } else {
            Text(q.q, color = p.text, fontSize = Type.s16, fontWeight = FontWeight.SemiBold, lineHeight = Type.line24)
            if (q.choices.isNotEmpty()) FlowRow(horizontalArrangement = Arrangement.spacedBy(Space.s8), verticalArrangement = Arrangement.spacedBy(Space.s8)) {
                q.choices.forEach { x ->
                    Text(x, color = p.text, fontSize = Type.s14, maxLines = 1, overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.clip(Radius.pill).background(p.fill).clickable(enabled = !sent) { answer(x) }.heightIn(min = 40.dp).padding(horizontal = Space.s16, vertical = Space.s8))
                }
            }
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Space.s8)) {
                Field(typed, { onType(it.take(120)) }, singleLine = true, enabled = !sent, placeholder = { Text(tr("Other")) },
                    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Send), keyboardActions = KeyboardActions(onSend = { answer(typed) }),
                    modifier = Modifier.weight(1f).semantics { contentDescription = tr("Other") })
                SendArrow(typed.isNotBlank() && !sent) { answer(typed) }
            }
        }
    }
}

/** What the owner said: the ask, an answer. */
@Composable
private fun SaidChip(text: String) {
    val p = LocalPaper.current
    Text(text, color = p.text, fontSize = Type.s14, maxLines = 1, overflow = TextOverflow.Ellipsis,
        modifier = Modifier.widthIn(max = 240.dp).clip(Radius.pill).background(p.fill).padding(horizontal = Space.s12, vertical = Space.s4))
}

/** A card that waits its turn to be built, in a quiet line (#1880): "Starts next", or how many builds are ahead. */
@Composable
private fun QueuedLine(line: String) {
    val p = LocalPaper.current
    Text(line, color = p.faint, fontSize = Type.s14, modifier = Modifier.padding(vertical = Space.s4))
}

/** Three dots while the Chief thinks of its questions. */
@Composable
private fun Waiting() {
    val p = LocalPaper.current
    val t by rememberInfiniteTransition(label = "asking").animateFloat(0.3f, 1f, infiniteRepeatable(tween(600), RepeatMode.Reverse), label = "a")
    Row(horizontalArrangement = Arrangement.spacedBy(Space.s4), modifier = Modifier.padding(vertical = Space.s8).semantics { contentDescription = tr("Thinking of questions…") }) {
        repeat(3) { i -> Box(Modifier.size(6.dp).alpha(if (i == 1) 1.3f - t else t).clip(CircleShape).background(p.muted)) }
    }
}

@Composable
private fun CardIcon(icon: ImageVector, label: String, onClick: () -> Unit) {
    val p = LocalPaper.current
    Box(Modifier.size(32.dp).clip(CircleShape).clickable(onClickLabel = label, onClick = onClick), contentAlignment = Alignment.Center) {
        Icon(icon, label, tint = p.faint, modifier = Modifier.size(18.dp))
    }
}

/**
 * A card: its title, refresh and the menu; then what it shows, or while it is built for the first time its shimmer, line
 * and bar. [size]: its text size (card-text-size) as the desk draws it, the one picked at once ([ProjectState.textSize]).
 */
@Composable
internal fun BoardCard(modifier: Modifier, k: ProjectCard, fresh: Boolean, size: Double, canvas: Boolean = false, onRefresh: () -> Unit, onChange: () -> Unit, onRemove: () -> Unit, onLogin: (() -> Unit)? = null, onSize: ((Double) -> Unit)? = null) {
    val p = LocalPaper.current
    var menu by remember(k.id) { mutableStateOf(false) }
    val d = LocalDensity.current
    val scaled = Density(d.density, d.fontScale * size.toFloat())
    Column(modifier.heightIn(min = 148.dp).cardRing("card:${k.id}").cardBox(p, if (fresh) p.ok else null).padding(start = Space.s16, end = Space.s8, top = Space.s8, bottom = Space.s16),
        verticalArrangement = Arrangement.spacedBy(Space.s8)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            CompositionLocalProvider(LocalDensity provides scaled) { Text(k.name, color = p.muted, fontSize = Type.s14, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f)) }
            CardPencil("card:${k.id}", k.name)
            // The spin runs only while the card is built: an idle card does not animate, or recompose every frame (#1888).
            val spin = if (k.building) rememberInfiniteTransition(label = "refresh").animateFloat(0f, 360f, infiniteRepeatable(tween(1000, easing = LinearEasing)), label = "r").value else 0f
            // Each card's buttons name the card, so a screen of cards is not a list of buttons called Refresh and More.
            Box(Modifier.rotate(spin)) { CardIcon(Icons.Filled.Refresh, tr("Refresh {name}", "name" to k.name)) { if (!k.building && !k.waiting) onRefresh() } }
            Box {
                CardIcon(Icons.Filled.MoreHoriz, tr("More for {name}", "name" to k.name)) { menu = true }
                DropdownMenu(menu, { menu = false }) {
                    if (onSize != null) TextSizeRow(size, onSize)
                    MenuRow(Icons.Outlined.Edit, tr("Change"), p.text) { menu = false; onChange() }
                    MenuRow(Icons.Filled.Refresh, tr("Refresh"), p.text) { menu = false; if (!k.building && !k.waiting) onRefresh() }
                    MenuRow(Icons.Outlined.Delete, tr("Remove"), p.err) { menu = false; onRemove() }
                    // How often it updates (#1886): a line of text, not a control.
                    ProjectCards.everyLine(k)?.let { Text(it, color = p.faint, fontSize = Type.s12, modifier = Modifier.padding(horizontal = Space.s12, vertical = Space.s8)) }
                }
            }
        }
        CompositionLocalProvider(LocalDensity provides scaled) {
            Column(Modifier.padding(end = Space.s8), verticalArrangement = Arrangement.spacedBy(Space.s8)) {
                val body = k.body
                if (k.building && body == null) Building(k)
                else {
                    // How fresh its value is (#1881): under the body, the age moving on every half minute.
                    val now by produceState(Clock.System.now()) { while (true) { delay(30_000); value = Clock.System.now() } }
                    val age = ProjectCards.age(k, now)
                    if (body != null) Body(body, canvas, ProjectCards.ageLines(k, now))
                    if (age.isNotEmpty()) AgeLine(age, ProjectCards.staleWhy(k, login = onLogin != null))
                    // A card that needs one of the owner's servers no login of the project reaches (#804): which, and Add login.
                    val said = if (onLogin != null) tr("No login for {host}", "host" to k.needsLogin.orEmpty()) else k.error ?: tr("Could not build it")
                    // A failed card with a body says it in its age line; one with none, why, in red.
                    if (k.failed && (body == null || age.isEmpty())) Text(said, color = if (body != null) p.faint else p.err, fontSize = Type.s12, maxLines = 2, overflow = TextOverflow.Ellipsis)
                    // In the line of builds, one at a time (#1880): where it stands; its Refresh waits, as while it builds.
                    ProjectCards.queueLine(k)?.let { QueuedLine(it) }
                    // A button keeps its size: only the card's text grows.
                    if (onLogin != null) CompositionLocalProvider(LocalDensity provides d) { SmallButton(tr("Add login"), onClick = onLogin) }
                }
            }
        }
    }
}

/**
 * How fresh a card's value is, one muted line under its body (#1881): "Updated 3h ago", or in the warn tone, after a refresh
 * that failed, "Couldn't refresh · from 2d ago"; a tap on that one says why ([why]), and the reader says it with the line.
 */
@Composable
private fun AgeLine(age: String, why: String?) {
    val p = LocalPaper.current
    var shown by remember(why) { mutableStateOf(false) }
    Column(Modifier.then(if (why != null) Modifier.clickable { shown = !shown } else Modifier)
        .semantics { contentDescription = if (why != null) "$age. $why" else age }) {
        Text(age, color = if (why != null) p.warnText else p.faint, fontSize = Type.s12, maxLines = 1, overflow = TextOverflow.Ellipsis)
        if (shown && why != null) Text(why, color = p.faint, fontSize = Type.s12, maxLines = 3, overflow = TextOverflow.Ellipsis)
    }
}

/** A small A and a large A at the top of a card's menu: its text a step smaller or larger; the menu stays open. */
@Composable
private fun TextSizeRow(now: Double, onSize: (Double) -> Unit) {
    val p = LocalPaper.current
    Row(Modifier.widthIn(min = 160.dp).padding(horizontal = Space.s4), horizontalArrangement = Arrangement.spacedBy(Space.s4)) {
        for ((by, label, fs) in listOf(Triple(-1, tr("Smaller text"), Type.s12), Triple(1, tr("Larger text"), Type.s20))) {
            val to = ProjectCards.stepSize(now, by)
            Box(Modifier.weight(1f).height(44.dp).clip(Radius.small).clickable(enabled = to != null, onClickLabel = label) { to?.let(onSize) }
                .semantics { contentDescription = label }, contentAlignment = Alignment.Center) {
                Text("A", color = if (to != null) p.text else p.faint, fontSize = fs, fontWeight = FontWeight.SemiBold)
            }
        }
    }
}

@Composable
private fun MenuRow(icon: ImageVector, label: String, color: Color, onClick: () -> Unit) =
    DropdownMenuItem(text = { Text(label, color = color, fontSize = Type.s14) }, leadingIcon = { Icon(icon, null, tint = color, modifier = Modifier.size(18.dp)) }, onClick = onClick)

/** A card built for the first time: a shimmer, the run's line beside the Chief's head, and a bar. */
@Composable
private fun Building(k: ProjectCard) {
    val p = LocalPaper.current
    val glow by rememberInfiniteTransition(label = "shimmer").animateFloat(0.45f, 1f, infiniteRepeatable(tween(900), RepeatMode.Reverse), label = "g")
    Column(Modifier.alpha(glow), verticalArrangement = Arrangement.spacedBy(Space.s8)) {
        Box(Modifier.width(56.dp).height(28.dp).clip(Radius.small).background(p.fill))
        Box(Modifier.fillMaxWidth().height(8.dp).clip(Radius.pill).background(p.fill))
        Box(Modifier.fillMaxWidth(0.7f).height(8.dp).clip(Radius.pill).background(p.fill))
    }
    Row(verticalAlignment = Alignment.CenterVertically) {
        ChiefHead(20)
        Text(ProjectCards.stepText(k.step), color = p.text, fontSize = Type.s14, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(start = Space.s8))
    }
    Box(Modifier.fillMaxWidth().height(3.dp).clip(Radius.pill).background(p.line2)) {
        Box(Modifier.fillMaxWidth(ProjectCards.progress(k.steps)).height(3.dp).clip(Radius.pill).background(p.ok))
    }
}

@Composable
private fun toneColor(tone: String?): Color {
    val p = LocalPaper.current
    return when (tone) { "ok" -> p.okText; "bad" -> p.err; "muted" -> p.faint; else -> p.okText }
}

/**
 * What a card shows: the big number and its line, then its spark, bars, list or table ([canvas]: as many lines as fit,
 * leaving room for the [ageLines] under it).
 */
@Composable
private fun Body(b: CardBody, canvas: Boolean = false, ageLines: Int = 0) {
    val p = LocalPaper.current
    Row(verticalAlignment = Alignment.Bottom) {
        // The whole value is its description, where a narrow tile or a larger text size cuts the number short (#1888).
        Text(b.value, color = p.text, fontSize = Type.s32, fontWeight = FontWeight.SemiBold, lineHeight = Type.line40, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false).semantics { contentDescription = b.value })
        b.sub?.let { Text(it, color = toneColor(b.tone ?: "muted"), fontSize = Type.s12, fontFamily = GeistMono, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(start = Space.s8, bottom = 6.dp)) }
    }
    when (b.show) {
        // KitSpark has no semantics of its own (the kpi shows its number): the card gives it the line in words, from the shared rule.
        "spark" -> KitSpark(b.points, if (b.tone == "bad") p.err else p.ok, Modifier.fillMaxWidth().height(44.dp).then(ProjectCards.sparkSummary(b.points)?.let { s -> Modifier.semantics { contentDescription = s } } ?: Modifier))
        "bars" -> Bars(b)
        "list" -> FitRows(canvas, ProjectCards.FLOW_LIST, ageLines, b.list.map { { Column { Box(Modifier.fillMaxWidth().height(1.dp).background(p.line)); ListLine(it) } } })
        "table" -> FitRows(canvas, ProjectCards.FLOW_ROWS, ageLines, b.rows.map { r -> { Column {
            Box(Modifier.fillMaxWidth().height(1.dp).background(p.line))
            Row(Modifier.fillMaxWidth().padding(vertical = Space.s8), verticalAlignment = Alignment.CenterVertically) {
                Text(r.label, color = p.text, fontSize = Type.s14, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
                Text(r.value, color = p.text, fontSize = Type.s14, fontWeight = FontWeight.Normal, fontFamily = GeistMono, modifier = Modifier.padding(start = Space.s12))
                Text(r.change.orEmpty(), color = toneColor(r.tone ?: "muted"), fontSize = Type.s12, fontFamily = GeistMono, textAlign = TextAlign.End, modifier = Modifier.width(56.dp))
            }
        } } })
    }
}

/**
 * A card's lines one under another: in the row of cards the first [flow]; on an arranged board ([fit]) as many whole
 * lines as the card's height holds, one at least, so a card resized taller shows more of what it read, and a muted "N more"
 * for the rest (web: `fit` in public/project-cards.js; [Overviews.fit] counts, as for the overview tiles) rather than
 * cutting them off silently (#1888). [ageLines]: the lines of its age under them, which the height keeps room for
 * ([ProjectCards.AGE_LINES]). Every line is measured as a probe, which is no node for a screen reader; only the lines that
 * fit are composed again as themselves.
 */
@Composable
internal fun FitRows(fit: Boolean, flow: Int, ageLines: Int = 0, rows: List<@Composable () -> Unit>) {
    val p = LocalPaper.current
    SubcomposeLayout { c ->
        val free = c.copy(minHeight = 0, maxHeight = Constraints.Infinity)
        val room = if (c.hasBoundedHeight) c.maxHeight - if (fit && ageLines > 0) ageLines * (Type.line16.roundToPx()) + Space.s8.roundToPx() else 0 else c.maxHeight
        val limit = ProjectCards.shownLines(rows.size, flow, fit)
        val measured = rows.take(limit)
        val moreOf = { slot: String, k: Int, probe: Boolean -> subcompose(slot) { Text(tr("{n} more", "n" to k), color = p.faint, fontSize = Type.s12, modifier = Modifier.padding(top = Space.s4).then(if (probe) Modifier.clearAndSetSemantics {} else Modifier)) }.first().measure(free) }
        val n = if (fit && c.hasBoundedHeight) {
            val heights = measured.mapIndexed { i, r -> subcompose("probe-$i") { Box(Modifier.clearAndSetSemantics {}) { r() } }.first().measure(free).height }
            Overviews.fit(heights, if (measured.size > 1) moreOf("more-room", measured.size - 1, true).height else 0, room)
        } else measured.size
        val lines = measured.take(n).mapIndexed { i, r -> subcompose("row-$i") { r() }.first().measure(free) }
        val more = if (fit && c.hasBoundedHeight && n < rows.size) moreOf("more", rows.size - n, false) else null
        val h = lines.sumOf { it.height } + (more?.height ?: 0)
        val w = if (c.hasBoundedWidth) c.maxWidth else (lines + listOfNotNull(more)).maxOfOrNull { it.width } ?: 0
        layout(w, h.coerceIn(c.minHeight, c.maxHeight)) {
            var y = 0
            for (l in lines) { l.placeRelative(0, y); y += l.height }
            more?.placeRelative(0, y)
        }
    }
}

@Composable
private fun Bars(b: CardBody) {
    val p = LocalPaper.current
    val heights = ProjectCards.barHeights(b.bars)
    // The last bar takes the card's tone, as its spark does: a falling series does not end on the colour of good news.
    val last = when (ProjectCards.lastBarTone(b.tone)) { "ok" -> p.ok; "bad" -> p.err; else -> p.fill }
    Row(Modifier.fillMaxWidth().height(64.dp), horizontalArrangement = Arrangement.spacedBy(Space.s4), verticalAlignment = Alignment.Bottom) {
        b.bars.forEachIndexed { i, bar ->
            // Each bar is one thing for a screen reader: its label and value, said by the shared rule.
            val said = ProjectCards.barLabel(bar)
            Column(Modifier.weight(1f).fillMaxHeight().clearAndSetSemantics { contentDescription = said }, horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Bottom) {
                Box(Modifier.weight(1f).fillMaxWidth(), contentAlignment = Alignment.BottomCenter) {
                    Box(Modifier.fillMaxWidth().fillMaxHeight(heights[i]).clip(RoundedCornerShape(3.dp)).background(if (i == b.bars.lastIndex) last else p.fill))
                }
                Text(bar.label, color = p.faint, fontSize = Type.s12, maxLines = 1, fontFamily = GeistMono, modifier = Modifier.padding(top = Space.s4))
            }
        }
    }
}

/** A line of a list card: its ref, its words, its pill; a link opens in the browser. */
@Composable
private fun ListLine(x: CardItem) {
    val p = LocalPaper.current
    val uri = LocalUriHandler.current
    val url = x.url?.takeIf { it.startsWith("https://") }
    Row(Modifier.fillMaxWidth().heightIn(min = 36.dp).then(if (url != null) Modifier.clickable { runCatching { uri.openUri(url) } } else Modifier).padding(vertical = Space.s4),
        verticalAlignment = Alignment.CenterVertically) {
        x.ref?.let { Text(it, color = p.faint, fontSize = Type.s12, fontFamily = GeistMono, maxLines = 1, modifier = Modifier.padding(end = Space.s8)) }
        Text(x.text, color = p.text, fontSize = Type.s14, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
        x.tag?.let { tag ->
            val (fg, bg) = when (x.level) {
                "ok" -> p.okText to p.okSoft
                "warn" -> p.warnText to p.warnSoft
                "err" -> p.err to p.errSoft
                "plan" -> p.muted to p.sunk
                else -> p.mention to p.mention.copy(alpha = 0.14f)
            }
            Text(tag, color = fg, fontSize = Type.s12, maxLines = 1, modifier = Modifier.padding(start = Space.s8).clip(Radius.pill).background(bg).padding(horizontal = Space.s8, vertical = 2.dp))
        }
    }
}
