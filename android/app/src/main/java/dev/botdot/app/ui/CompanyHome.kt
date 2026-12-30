package dev.botdot.app.ui

import dev.botdot.app.markdown.sitesShown
import dev.botdot.app.data.Keypad
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.combinedClickable
import androidx.compose.ui.platform.testTag
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.outlined.ChevronRight
import androidx.compose.material.icons.outlined.ExpandMore
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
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
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import dev.botdot.app.data.BoardCanvas
import dev.botdot.app.data.Bot
import dev.botdot.app.data.Groups
import dev.botdot.app.data.CheckinDue
import dev.botdot.app.data.Company
import dev.botdot.app.data.GoalAsk
import dev.botdot.app.data.CompanyFloor
import dev.botdot.app.data.ProjectDispatch
import dev.botdot.app.data.CompanyTeam
import dev.botdot.app.data.Objective
import dev.botdot.app.data.OpeningLine
import dev.botdot.app.data.Suggested
import dev.botdot.app.data.tr
import kotlinx.coroutines.launch

/** Where the Company's home leads: a bot's chat, the Chief's, Needs you, and a new Chief or bot chat with words started. */
internal class CompanyWays(
    val onBot: (String) -> Unit = {},
    val onChief: () -> Unit = {},
    val onNeeds: () -> Unit = {},
    val onChiefSay: (String) -> Unit = {},
    /** A team's chat, from its name (#697, #705): the id of its group; null where the botdot has no team chats. */
    val onTeam: ((String) -> Unit)? = null,
    /** A project's folder in Files, alone (#702, #703): its name. */
    val onFolder: ((String) -> Unit)? = null,
    /** A folder of a project's folder in Files (the board's Files tile): the project's folder's name, the path in it. */
    val onFolderAt: ((name: String, path: String) -> Unit)? = null,
    /** A file of the project's folder (the Files tile): opened over its folder in Files. */
    val onFolderFile: (name: String, path: String) -> Unit = { _, _ -> },
    /** A Chief chat a goal's "Change" started (#820): its id; null where the botdot can't. */
    val onGoalChat: ((String) -> Unit)? = null,
    /** The project's own Chief chat, from the Chief's head beside the gear (`project-chief`): its id. */
    val onChiefChat: ((String) -> Unit)? = null,
)

@Composable
private fun DispatchPlan(plan: ProjectDispatch, bots: List<Bot>, teams: List<CompanyTeam>, sending: Boolean, submit: (Boolean) -> Unit) {
    val p = LocalPaper.current
    fun name(id: String) = bots.find { it.id == id }?.name ?: id
    Column(Modifier.fillMaxWidth().raised(Radius.card).padding(Space.s16), verticalArrangement = Arrangement.spacedBy(Space.s12)) {
        Row(horizontalArrangement = Arrangement.spacedBy(Space.s8)) {
            Text(tr("Plan"), color = p.text, fontSize = Type.s16, fontWeight = FontWeight.SemiBold, modifier = Modifier.semantics { heading() })
            Text(plan.manager?.let(::name) ?: tr("Chief of Staff"), color = p.muted)
        }
        plan.steps.forEachIndexed { index, step ->
            Column(verticalArrangement = Arrangement.spacedBy(Space.s4)) {
                val recipient = step.team?.let { id -> teams.find { it.id == id }?.name }?.let { "$it · ${name(step.bot)}" } ?: name(step.bot)
                Text("${index + 1}. $recipient", color = p.text, fontWeight = FontWeight.SemiBold)
                Text(step.task, color = p.text)
                Text(tr("Tools it uses: {tools}", "tools" to step.tools.joinToString(", ").ifEmpty { tr("None") }), color = p.muted)
                if (step.approvals.isNotEmpty()) Text("${tr("Needs you")}: ${step.approvals.joinToString(", ")}", color = p.muted)
                step.available?.let { available ->
                    Text(tr("Available to this bot"), color = p.text, fontWeight = FontWeight.SemiBold)
                    Text("${tr("Allowed tools")}: ${available.tools.joinToString(", ").ifEmpty { tr("None") }}", color = p.muted)
                    Text("${tr("Connected apps")}: ${available.connections.joinToString(", ").ifEmpty { tr("None") }}", color = p.muted)
                    Text("${tr("Computer")}: ${if (available.computer) tr("Yes") else tr("No")}", color = p.muted)
                }
                val status = when (step.status) {
                    "queued" -> tr("Planned")
                    "running" -> tr("Working")
                    "needs-approval" -> tr("Needs you")
                    "done" -> tr("Done")
                    "failed" -> tr("Failed")
                    "stopped" -> tr("Stopped")
                    else -> null
                }
                status?.let { Text(it, color = p.muted) }
            }
        }
        plan.result?.let { Text(it, color = p.text) }
        val active = plan.approved && plan.steps.any { it.status in setOf("queued", "running", "needs-approval") } &&
            plan.steps.none { it.status in setOf("failed", "stopped") }
        if (!plan.approved) SmallButton(tr("Approve"), onClick = { if (!sending) submit(true) })
        if (active) SmallButton(tr("Stop"), onClick = { if (!sending) submit(false) })
    }
}

private val GOLD = Color(0xFFE8B44A)

/**
 * A project's page on Android (#675, #841; web: public/company-home.js), the same order as Home's: the header (its
 * name, "Day N of 90"), the project's own Needs you, its board (the days 30, 60 and 90, the check-in that waits, the
 * objectives as the owner picked under "Show as" ([Goals], #690), the cards, the bot the Chief suggests, New team,
 * the Calendar tile, the To-do panel ([TodoPanel])), then one row of keys per team ([TeamKeys]). The team's name
 * opens its chat, held it opens the team as a sheet, with Make lead; a key opens its bot's chat. The Chief has no
 * key here: it is Home's.
 */
@Composable
internal fun CompanyHome(ui: CompanyUi, c: Company, ways: CompanyWays, overview: Boolean = false, teamView: Boolean = false, onTeamView: () -> Unit = {}, onBoard: () -> Unit = {}, onOverview: () -> Unit = {}) {
    // The pencil on a board tile (ADR 276): the project's own chat it opens, and the tile it points at now.
    val app = ui.app
    val bots = ui.bots.collectAsState().value.orEmpty()
    val server by app.store.version.value.collectAsState()
    val features = server?.features.orEmpty()
    val chat = dev.botdot.app.data.CardEdit.chatOf(c, features, bots)?.takeIf { it.kind == dev.botdot.app.data.ProjectChats.BOT || ways.onChiefChat != null }
    val pointed = app.cardTarget?.takeIf { it.project == c.id && chat != null && it.chat == chat }
    val handle = if (chat == null) null else CardEditHandle(pointed) { id, label ->
        app.cardTarget = dev.botdot.app.data.CardEdit.Target(c.id, id, label, chat)
        if (chat.kind == dev.botdot.app.data.ProjectChats.BOT) {
            app.workTargets.remove(chat.id)
            ways.onBot(chat.id)
        } else ways.onChiefChat?.invoke(chat.id)
    }
    androidx.compose.runtime.CompositionLocalProvider(LocalCardEdit provides handle) { CompanyHomeBody(ui, c, ways, overview, teamView, onTeamView, onBoard, onOverview) }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun CompanyHomeBody(ui: CompanyUi, c: Company, ways: CompanyWays, overview: Boolean = false, teamView: Boolean = false, onTeamView: () -> Unit = {}, onBoard: () -> Unit = {}, onOverview: () -> Unit = {}) {
    val p = LocalPaper.current
    val bots = ui.bots.collectAsState().value.orEmpty()
    val waiting by ui.app.store.waiting.collectAsState(initial = emptyList())
    val lines by ui.app.store.lines.lines.collectAsState()
    val server by ui.app.store.version.value.collectAsState()
    val features = server?.features.orEmpty()
    val info = remember(bots, waiting) {
        val waits = waiting.mapNotNull { it.bot }.groupingBy { it }.eachCount()
        val byId = bots.associateBy { it.id }
        CompanyFloor.Info(
            asks = { id -> (waits[id] ?: 0) + if (byId[id]?.let(::question) != null) 1 else 0 },
            working = { id -> byId[id]?.running == true },
        )
    }
    // Each team's chat (#697): its name opens it, on a botdot that has them.
    val groups by ui.app.store.groups.value.collectAsState()
    val teamChat: (String) -> (() -> Unit)? = { id ->
        ways.onTeam?.let { open -> dev.botdot.app.data.ProjectRules.teamChat(features, groups.orEmpty(), id)?.let { g -> { open(g) } } }
    }
    fun lineOf(b: Bot): String = dev.botdot.app.data.ProjectRules.lineOf(b, lines["bot:${b.id}"])
    var teamOpen by rememberSaveable { mutableStateOf<String?>(null) }
    // "+" at the end of a team's row: the team it adds to, while its picker is open.
    var adding by rememberSaveable { mutableStateOf<String?>(null) }
    fun offered(t: CompanyTeam): List<Bot> = dev.botdot.app.data.ProjectRules.offered(c, t, bots)
    // "Add bot" (ADR 233): the project's own bots in no team, on a botdot that has them; the account's bots not in the
    // project are offered, and with none the Chief is asked for a new one.
    val ownBots = dev.botdot.app.data.ProjectBots.FEATURE in features
    val notIn = remember(c, bots) { dev.botdot.app.data.ProjectBots.addable(c, bots) }
    var addingOwn by rememberSaveable { mutableStateOf(false) }
    val addOwn: () -> Unit = { if (ui.projectBotsSaving) Unit else if (notIn.isEmpty()) ways.onChiefSay(newBotWords(c)) else addingOwn = true }
    // The pieces the owner put on the board (#780); a project made before has them all.
    fun on(k: String) = dev.botdot.app.data.ProjectBoard.shows(c, k)
    // The Files tile (project-files): a running project's folder, on a botdot that has it, when the app can open Files.
    val filesAt = ways.onFolderAt.takeIf { dev.botdot.app.data.ProjectFiles.FEATURE in features && on(dev.botdot.app.data.ProjectFiles.PIECE) && c.phase == "running" && c.folder != null }
    val canvas = BoardCanvas.FEATURE in features
    val saved = remember(c.layout) { BoardCanvas.of(c.layout) }
    // A save botdot refused counts here: the canvas then starts again from the saved board, not from the dragged places (#1884).
    val arrangeRefused = ui.desk?.state?.collectAsState()?.value?.arrangeRefused ?: 0
    // A long press on the flow puts the tiles on the canvas (#821): from then on a long press and a drag moves one.
    var started by rememberSaveable(c.id) { mutableStateOf(false) }
    val haptic = LocalHapticFeedback.current
    // The overview is the board (overview-board, ADR 245): Needs you, Current work, Blockers and Latest replies are its tiles.
    val one = dev.botdot.app.data.ProjectOverview.BOARD in features
    val feed = if (one && !teamView) rememberOverviewFeed(ui, c) else null
    val openEntry = remember(c, ways) { overviewOpener(ui, c, ways) }
    val openWork = remember(c, ways) { overviewOpener(ui, c, ways, currentWork = true) }
    Column(Modifier.fillMaxSize().verticalScroll(androidx.compose.runtime.key(c.id, overview, teamView) { rememberScrollState() }).padding(horizontal = Space.s16, vertical = Space.s12).navigationBarsPadding(), verticalArrangement = Arrangement.spacedBy(Space.s16)) {
        // Its name picks another project and its gear opens its settings (#703).
        // On the board page of overview-board the header's "…" (and, beside a rail, Add card and Team) are ProjectTitle's (web: headActsHTML).
        ProjectTitle(ui, c, ways, boardTools = !overview && !teamView, head = if (one && !overview && !teamView) ProjectHead(onTeamView) else null) {
            if (overview) { SmallButton(tr("Team"), onClick = onTeamView); SmallButton(tr("Board"), onClick = onBoard) }
            else if (one) { if (teamView) SmallButton(tr("Board"), onClick = onOverview) }
            else if (dev.botdot.app.data.ProjectOverview.FEATURE in features) SmallButton(tr("Overview"), onClick = onOverview)
            // A server without overview-board has no header menu: Add card stands in the header here (web: the floor's header).
            if (!one && !overview && !teamView && dev.botdot.app.data.ProjectCards.canAdd(features, c)) SmallButton(tr("Add card")) { ui.desk?.openCard(dev.botdot.app.data.ProjectCards.NEW) }
            c.day?.takeIf { !overview && !teamView }?.takeIf { on("days") }?.let { Text(tr("Day {n} of 90", "n" to it), color = p.muted, fontSize = Type.s12, fontFamily = GeistMono,
                modifier = Modifier.padding(start = Space.s12).clip(Radius.pill).background(p.fill).padding(horizontal = Space.s12, vertical = Space.s4)) }
        }
        if (one && !overview && !teamView) {
            val teamWaits = remember(c, waiting, groups, bots) { dev.botdot.app.data.Spaces.teamWaits(c, waiting, groups.orEmpty(), bots.filter { question(it) != null }.map { it.id }) }
            TeamChips(dev.botdot.app.data.ProjectRules.teamChips(c, bots, features, groups.orEmpty(), teamWaits)) { chip -> teamChat(chip.team.id)?.invoke() }
        }
        if (!teamView) {
        // What waits in this project only (#841): its team bots' asks, answered here as on Home.
        val here = remember(c, waiting, groups, bots) { dev.botdot.app.data.Spaces.needsIn(c, waiting, groups.orEmpty()).let { dev.botdot.app.data.Spaces.underLeads(c, it, bots) }.sortedBy { if (it.act != null) 0 else 1 } } // what stops its bots' work first: a missing app
        val rows: @Composable () -> Unit = {
            if (here.isNotEmpty()) NeedsRows(here, onReview = ways.onNeeds, onChat = { w -> if (w.group != null) ways.onTeam?.invoke(w.group!!) ?: ways.onNeeds() else w.bot?.let(ways.onBot) ?: ways.onNeeds() }, onAnswer = { id, yes ->
                ui.scope.launch {
                    runCatching { (ui.api ?: throw dev.botdot.app.data.ApiException(tr("Can't reach botdot."))).answerAsk(id, yes) }.onFailure { ui.tell(it.message ?: tr("Couldn't answer")) }
                    ui.app.store.needs.refresh()
                }
            }, onAlways = { id ->
                ui.scope.launch {
                    runCatching { (ui.api ?: throw dev.botdot.app.data.ApiException(tr("Can't reach botdot."))).answerAsk(id, true, always = true) }.onFailure { ui.tell(it.message ?: tr("Couldn't answer")) }
                    ui.app.store.needs.refresh()
                }
            })
        }
        if (!overview && !one) rows()
        // Needs you: its cards, and the questions bots and the Chief ask in this project's chats, only when something waits,
        // and then always, first, above the arranged tiles (ADR 252).
        val boardNeeds by ui.app.store.needs.value.collectAsState()
        // A board card's question is answered by its choice through the project's shared desk, which says a refusal and reads the project again.
        val answerCard: (String, String, (Boolean) -> Unit) -> Unit = { card, text, done -> ui.scope.launch { done(ui.desk?.answer(card, text) ?: false) } }
        val needsYou = if (one) dev.botdot.app.data.Overviews.needsYou(c, here, boardNeeds, feed?.snapshot?.questions().orEmpty()) else null
        val needsTile = needsYou != null
        val needsBox: @Composable (Modifier) -> Unit = { m ->
            Column(m.fillMaxWidth().raised(Radius.card).padding(Space.s16), verticalArrangement = Arrangement.spacedBy(Space.s12)) {
                Text(tr("Needs you"), color = p.text, fontSize = Type.s16, fontWeight = FontWeight.SemiBold, modifier = Modifier.semantics { heading() })
                needsYou?.let { n ->
                    if (n.questions.isNotEmpty()) OverviewRows(n.questions, bots, openEntry, onAnswer = answerCard)
                    n.asks.forEach { ask -> Text(dev.botdot.app.data.Overviews.askText(ask), color = p.text, modifier = Modifier.clickable(onClickLabel = tr("Review"), onClick = ways.onNeeds)) }
                }
                rows()
            }
        }
        if (overview) {
            val needs by ui.app.store.needs.value.collectAsState()
            // Needs you holds what waits: its cards, and the questions bots and the Chief ask in this project's chats.
            FixedProjectOverview(ui, c, ways) { asked, open ->
                dev.botdot.app.data.Overviews.needsYou(c, here, needs, asked)?.let { n ->
                    Text(tr("Needs you"), fontSize = Type.s16, fontWeight = FontWeight.SemiBold)
                    if (n.questions.isNotEmpty()) OverviewRows(n.questions, bots, open, sites = sitesShown(features), onAnswer = answerCard)
                    n.asks.forEach { ask -> Text(dev.botdot.app.data.Overviews.askText(ask), color = p.text, modifier = Modifier.clickable(onClickLabel = tr("Review"), onClick = ways.onNeeds)) }
                    rows()
                }
            }
        } else {
        if ("project-dispatch" in features) c.dispatch?.let { plan ->
            var sending by remember(plan.id) { mutableStateOf(false) }
            DispatchPlan(plan, bots, c.teams, sending) { approve ->
                if (!sending) {
                    sending = true
                    ui.scope.launch {
                        try { if (approve) ui.desk?.approveDispatch(plan.id) else ui.desk?.stopDispatch(plan.id) } finally { sending = false }
                    }
                }
            }
        }
        // The owner's arrangement (#784): every tile where it was put, on a canvas scaled to the screen.
        if (canvas && (saved != null || started)) {
            val cards = rememberCards(ui)
            // Needs you is never an arranged tile: always first, above them (ADR 252).
            if (needsTile) needsBox(Modifier)
            // Which tiles the board has, in the order they take free spots, is the shared BoardCanvas.tiles (both phones).
            val slots = if (dev.botdot.app.data.ProjectCards.shows(features, c)) cards?.slots() else null
            val slotOf = slots.orEmpty().associateBy { dev.botdot.app.data.ProjectCards.tileOf(it) }
            val ids = BoardCanvas.tiles(features, c, false, one, slots, filesAt != null)
                .filterNot { it.startsWith("goal:") && it.removePrefix("goal:") in ui.removingGoals }
            val tiles = ids.mapNotNull { id ->
                when {
                    id == "work" || id == "blockers" || id == "replies" -> feed?.let { f -> Tile(id) { m, fixed -> OverviewTile(id, f, bots, if (id == "work") openWork else openEntry, m, fixed) } }
                    id == "days" -> if (on("days")) c.day?.let { day -> Tile(id) { m, _ -> Column(m, verticalArrangement = Arrangement.spacedBy(Space.s12)) { DaysLine(c, day); c.checkin?.let { CheckinCard(ui, it, ways) } } } }
                        // An ongoing project's monthly review (#925) stands where the 90-day line would.
                        else c.checkin?.let { k -> Tile(id) { m, _ -> Box(m) { CheckinCard(ui, k, ways, ongoing = true) } } }
                    id.startsWith("goal:") -> c.objectives.firstOrNull { "goal:${it.id}" == id }?.let { o -> Tile(id) { m, _ -> Box(m) { GoalCard(ui, c, o, ways.onGoalChat.takeIf { GoalAsk.shows(features) }, GoalAsk.removes(features)) } } }
                    id == "new-card" || id.startsWith("card:") -> cards?.let { st -> slotOf[id]?.let { s ->
                        // New card opened: its ask and the picks under it get a card's height, not the button's.
                        val asks = s is dev.botdot.app.data.ProjectCards.Slot.Ask && s.card == null
                        Tile(id, open = if (asks) BoardCanvas.KINDS.getValue("card").h else 0) { m, fixed -> Column(m, verticalArrangement = Arrangement.spacedBy(Space.s12)) {
                            // On the canvas a card fills its tile, its list as many lines as it holds; in the phone's column
                            // it takes its own height, as in the flow. The ask keeps its picks under it.
                            CardSlot(st, s, if (fixed) Modifier.fillMaxWidth().weight(1f, fill = s is dev.botdot.app.data.ProjectCards.Slot.Card) else Modifier.fillMaxWidth(), canvas = fixed)
                            if (asks) CardPicks(st)
                        } }
                    } }
                    id == "suggest" -> c.suggestion?.let { sg -> Tile(id) { m, _ -> Box(m) { SuggestedCard(ui, c, sg) } } }
                    id == "new-team" -> Tile(id) { m, _ -> Box(m) { NewTeam(ui, c, addOwn.takeIf { ownBots && c.bots.isEmpty() }) } }
                    id == "calendar" -> Tile(id) { m, _ -> Box(m) { CalendarTile(ui, c, bots, apart = on("todo")) } }
                    id == "todo" -> Tile(id) { m, _ -> Column(m) { TodoPanel(ui, c, bots, features, ways, tilesMove = true) } }
                    id == "files" -> filesAt?.let { at -> Tile(id) { m, _ -> Box(m) { ProjectFilesTile(ui, c, at, ways.onFolderFile) } } }
                    else -> null
                }
            }
            // A moved or resized tile saves the whole board through the shared desk, which reads the project again if refused.
            BoardCanvasView(tiles, saved, arrangeRefused) { l -> ui.desk?.let { d -> ui.scope.launch { d.arrange(l) } } }
        } else {
        // The flow of a project never arranged; with the canvas, a long press here starts it.
        // On a width the canvas would be drawn too small at (ADR 147, ADR 273) the board is read as a column: the tiles are arranged on a wider screen.
        val roomy = !BoardCanvas.column(androidx.compose.ui.platform.LocalConfiguration.current.screenWidthDp.toDouble())
        // A long press in a text field is the field's (ADR 130): it neither starts the canvas nor saves a layout.
        val flowFields = remember { FieldBounds() }
        androidx.compose.runtime.CompositionLocalProvider(LocalFieldBounds provides flowFields) {
        Column(Modifier.fillMaxWidth().then(flowFields.tracking()).then(if (canvas && roomy) Modifier.pointerInput(Unit) {
            holdAndDrag(onHold = { at -> if (flowFields.holdsLocal(at)) false else { started = true; haptic.performHapticFeedback(HapticFeedbackType.LongPress); true } })
        } else Modifier), verticalArrangement = Arrangement.spacedBy(Space.s16)) {
        if (needsTile) needsBox(Modifier)
        feed?.let { f -> listOf("work", "blockers").filter { on(it) }.forEach { k -> OverviewTile(k, f, bots, if (k == "work") openWork else openEntry) } }
        if (on("days")) {
            c.day?.let { DaysLine(c, it) }
            c.checkin?.let { CheckinCard(ui, it, ways) }
        } else if (c.ongoing) c.checkin?.let { CheckinCard(ui, it, ways, ongoing = true) }
        val goals = CompanyFloor.DISPLAY in features
        if (goals && on("goals")) Goals(ui, c, ways.onGoalChat.takeIf { GoalAsk.shows(features) }, GoalAsk.removes(features))
        // The teams first; then the Chief, a suggested bot and New team (#690's side column, under them on a phone).
        Column(Modifier.fillMaxWidth().raised(Radius.card).padding(Space.s12),
            verticalArrangement = Arrangement.spacedBy(Space.s12)) {
            if (!goals) Board(c)
            // The cards made by Claude, at the top of the floor (#776).
            if (dev.botdot.app.data.ProjectCards.shows(features, c)) ProjectCardsRow(ui)
            if (on("teams")) {
                c.suggestion?.let { SuggestedCard(ui, c, it) }
                NewTeam(ui, c, addOwn.takeIf { ownBots && c.bots.isEmpty() })
            }
            if (dev.botdot.app.data.ProjectCalendar.FEATURE in features && on("calendar")) CalendarTile(ui, c, bots, apart = on("todo"))
            if (filesAt != null) ProjectFilesTile(ui, c, filesAt, ways.onFolderFile)
        }
        if (on("todo")) TodoPanel(ui, c, bots, features, ways)
        if (feed != null && on("replies")) OverviewTile("replies", feed, bots, openEntry)
        }
        }
        }
        }
        }
        if (teamView) {
            Text(tr("Team"), color = p.text, fontSize = Type.s20, fontWeight = FontWeight.SemiBold)
            ProjectTeamSettings(ui, c, bots, features)
            if (ownBots && c.bots.isEmpty() && !ui.projectBotsSaving) SmallButton(tr("Add bot"), onClick = addOwn)
        }
        if (!overview && !one) {
        // Its teams' keys (#841), in place of the floor's rooms and desks; with overview-board they are under Team (ADR 238).
        val waits = remember(c, waiting, groups, bots) { dev.botdot.app.data.Spaces.teamWaits(c, waiting, groups.orEmpty(), bots.filter { question(it) != null }.map { it.id }) }
        TeamKeys(c, bots, info, wide = ui.railed, line = { lineOf(it) }, chatOf = teamChat, onBot = ways.onBot, onAdd = { id -> c.teams.firstOrNull { it.id == id }?.let { t -> if (offered(t).isEmpty()) ways.onChiefSay(newBotWords(c, t)) else adding = id } }, waits = waits) { teamOpen = it }
        if (ownBots) OwnKeys(c, bots, info, wide = ui.railed, line = { lineOf(it) }, onBot = ways.onBot, onAdd = addOwn.takeUnless { ui.projectBotsSaving })
        }
    }
    if (addingOwn) BotPicker(tr("Add bot"), notIn, max = 40, action = tr("Add"), hint = { "" }, more = tr("New bot") to { ways.onChiefSay(newBotWords(c)) }, onDismiss = { addingOwn = false }) { picked, _ ->
        ui.setOwnBots(c.bots + picked)
    }
    adding?.let { id -> c.teams.firstOrNull { it.id == id } }?.let { t ->
        BotPicker(tr("Add to {team}", "team" to t.name), offered(t), max = 40, action = tr("Add"), hint = { "" }, more = tr("New bot") to { ways.onChiefSay(newBotWords(c, t)) }, onDismiss = { adding = null }) { picked, _ ->
            val a = ui.api ?: throw dev.botdot.app.data.ApiException(tr("Can't reach botdot."))
            ui.took(a.setTeamBots(t.id, t.bots + picked))
        }
    }
    val team = teamOpen?.let { id -> c.teams.firstOrNull { it.id == id } }
    if (team != null) ModalBottomSheet(onDismissRequest = { teamOpen = null }) {
        TeamSheet(ui, c, team, bots, reports = CompanyFloor.LEADS in features, reportControls = dev.botdot.app.data.ProjectUpdates.FEATURE !in features, line = { lineOf(it) }, onBot = { teamOpen = null; ways.onBot(it) })
    }
}

/** The words the project's "New bot" starts a Chief chat with (ADR 233). */
private fun newBotWords(c: Company): String = dev.botdot.app.data.ProjectRules.newBotWords(c)

/**
 * The project's own bots in no team (ADR 233; web: company-home.js teamsHTML), as keys under its teams with "+" after
 * them; none: nothing here, "Add bot" stands beside New team.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun OwnKeys(c: Company, bots: List<Bot>, info: CompanyFloor.Info, wide: Boolean, line: (Bot) -> String, onBot: (String) -> Unit, onAdd: (() -> Unit)?) {
    val p = LocalPaper.current
    val own = c.bots.mapNotNull { id -> bots.firstOrNull { it.id == id } }
    if (own.isEmpty()) return
    FlowRow(Modifier.fillMaxWidth().clip(Radius.card).background(p.panel).padding(Space.s8).testTag(OWN_KEYS), horizontalArrangement = Arrangement.spacedBy(Space.s4), verticalArrangement = Arrangement.spacedBy(Space.s4)) {
        own.forEach { b ->
            val ask = info.asks(b.id) > 0
            val look = KeyLook(b.name, line(b), b.color, b.state, outfit = b.outfit, unread = b.unread, asks = ask,
                status = Keypad.status(b.running, needs = ask, unread = b.unread, runs = b.runningCount))
            TeamKey(look, crown = false, wide = wide) { onBot(b.id) }
        }
        if (onAdd != null) TeamAddKey(tr("Add bot"), wide, onAdd)
    }
}

/** The tag of the project's own bots' keys. */
internal const val OWN_KEYS = "own-keys"

/** The tag of "Add bot" beside New team. */
internal const val OWN_ADD = "own-add"

/** The words a team's "New bot" starts a Chief chat with. */
private fun newBotWords(c: Company, t: CompanyTeam): String = dev.botdot.app.data.ProjectRules.newBotWords(c, t)

/** A bot's open question, while it is not working: what its desk and its row say. */
internal fun question(b: Bot): String? = dev.botdot.app.data.ProjectRules.question(b)

// ---------- the 90 days (#673) ----------

/** Days 30, 60 and 90 on a thin line, filled up to today; an answered day in the colour of its answer, the one that waits marked. */
@Composable
private fun DaysLine(c: Company, day: Int) {
    val p = LocalPaper.current
    BoxWithConstraints(Modifier.fillMaxWidth().height(34.dp)) {
        val w = maxWidth
        Box(Modifier.fillMaxWidth().padding(top = Space.s8).height(2.dp).clip(RoundedCornerShape(1.dp)).background(p.line2))
        Box(Modifier.width(w * CompanyFloor.gone(day)).padding(top = Space.s8).height(2.dp).background(p.muted))
        CompanyFloor.DAYS.forEach { d ->
            val k = c.checkins.firstOrNull { it.day == d }
            val due = c.checkin?.day == d
            val color = when { k?.decision == "keep" -> p.ok; k?.decision == "stop" -> p.err; k != null -> p.warn; due -> p.warn; d <= day -> p.muted; else -> p.line2 }
            val x = w * (d.toFloat() / CompanyFloor.DAYS_ALL)
            val label = tr("Day {n}", "n" to d)
            Box(Modifier.offset(x = x - 5.dp, y = 2.dp).size(10.dp).clip(CircleShape).background(color))
            Text(label, color = if (due) p.warnText else p.faint, fontSize = Type.s12, textAlign = TextAlign.End, maxLines = 1,
                modifier = Modifier.offset(x = (x - 60.dp).coerceAtLeast(0.dp), y = 16.dp).width(60.dp))
        }
    }
}

@Composable
private fun CheckinCard(ui: CompanyUi, k: CheckinDue, ways: CompanyWays, ongoing: Boolean = false) {
    val p = LocalPaper.current
    // The answer goes through the shared desk, one at a time ([dev.botdot.app.data.ProjectState.answeringCheckin]); a refusal is said there.
    val desk = ui.desk ?: return
    val s by desk.state.collectAsState()
    val busy = s.answeringCheckin
    fun answer(decision: String) {
        if (busy) return
        // Stop's count is said by the desk; Change direction starts a Chief chat with the desk's words.
        ui.scope.launch { desk.answerCheckin(k.day, decision).takeIf { it.went && it.words.isNotEmpty() }?.let { ways.onChiefSay(it.words) } }
    }
    Column(Modifier.fillMaxWidth().raised(Radius.card, p.warnSoft).padding(Space.s16),
        verticalArrangement = Arrangement.spacedBy(Space.s12)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(if (ongoing) tr("Monthly review") else tr("Day {n} check-in", "n" to k.day), color = p.text, fontSize = Type.s16, fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f))
            ByChief()
        }
        k.objectives.forEach { o ->
            Row(verticalAlignment = Alignment.CenterVertically) {
                Dot(o.color)
                Text(o.name, color = p.text, fontSize = Type.s14, maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f).padding(horizontal = Space.s8))
                Text("${CompanyFloor.num(o.current)} / ${CompanyFloor.num(o.target)}", color = p.muted, fontSize = Type.s12, fontFamily = GeistMono)
                Text(if (o.onTrack) tr("On track") else tr("Behind"), color = if (o.onTrack) p.okText else p.warnText, fontSize = Type.s12, modifier = Modifier.padding(start = Space.s12))
            }
        }
        Row(verticalAlignment = Alignment.CenterVertically) {
            WordsButton(tr("Stop"), enabled = !busy) { answer("stop") }
            Spacer(Modifier.weight(1f))
            WordsButton(tr("Change direction"), enabled = !busy) { answer("change") }
            GoButton(tr("Keep going"), busy = busy) { answer("keep") }
        }
    }
}

@Composable
internal fun ByChief() {
    val p = LocalPaper.current
    val chief = chiefNamed()
    Row(verticalAlignment = Alignment.CenterVertically) {
        BotFigure(chief.color, "idle", 20, chief.outfit)
        Text(chief.name, color = p.muted, fontSize = Type.s12, modifier = Modifier.padding(start = Space.s8))
    }
}

/** The week's plan at the top of You: its items, each with its team and in its objective's colour, with Change and Approve until approved. */
@Composable
internal fun PlanCard(ui: CompanyUi, c: Company) {
    val p = LocalPaper.current
    val plan = dev.botdot.app.data.ProjectPlan.of(c) ?: return
    val drafts = ui.app.projectDrafts
    val typed = drafts[c.id, ProjectDrafts.CHANGE] // Change's field is open while it has a draft
    var busy by remember(c.id) { mutableStateOf(false) }
    Column(Modifier.fillMaxWidth().clip(Radius.card).background(p.sunk).padding(Space.s12), verticalArrangement = Arrangement.spacedBy(Space.s8)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(tr("This week"), color = p.text, fontSize = Type.s16, fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f))
            ByChief()
        }
        dev.botdot.app.data.ProjectPlan.rows(c).forEachIndexed { i, x ->
            val color = x.color
            val team = x.team
            Row(verticalAlignment = Alignment.Top) {
                Text("${i + 1}.", color = p.faint, fontSize = Type.s14, modifier = Modifier.width(22.dp))
                Text(x.text, color = if (plan.approved) p.muted else p.text, fontSize = Type.s14, lineHeight = Type.line20, modifier = Modifier.weight(1f))
                if (team != null) TeamChip(team)
                if (color != null) Box(Modifier.padding(start = Space.s8, top = Space.s4)) { Dot(color) }
            }
        }
        if (!plan.approved) {
            if (typed != null) AskField(typed, { drafts[c.id, ProjectDrafts.CHANGE] = it.take(1000) }, label = tr("Change"), button = tr("Send"), busy = busy, focus = true) {
                val text = typed.trim()
                if (text.isEmpty()) return@AskField
                val desk = ui.desk ?: return@AskField ui.tell(tr("Can't reach botdot."))
                busy = true
                ui.app.scope.launch { try { if (desk.changePlan(text)) drafts[c.id, ProjectDrafts.CHANGE] = null } finally { busy = false } }
            } else Row(verticalAlignment = Alignment.CenterVertically) {
                Spacer(Modifier.weight(1f))
                WordsButton(tr("Change")) { drafts[c.id, ProjectDrafts.CHANGE] = "" }
                GoButton(tr("Approve"), busy = busy) { val desk = ui.desk ?: return@GoButton ui.tell(tr("Can't reach botdot.")); busy = true; ui.scope.launch { try { desk.approvePlan() } finally { busy = false } } }
            }
        }
    }
}

/** The team that does a plan item (#696): its name in its colour. */
@Composable
private fun TeamChip(t: CompanyTeam) {
    val color = parseColor(t.color, LocalPaper.current.muted)
    Text(t.name, color = color, fontSize = Type.s12, maxLines = 1, overflow = TextOverflow.Ellipsis,
        modifier = Modifier.padding(start = Space.s8).widthIn(max = 120.dp).clip(Radius.pill).background(color.copy(alpha = 0.16f)).padding(horizontal = Space.s8, vertical = Space.s4))
}

// ---------- the floor ----------

/** The whiteboard: each objective, its number and the one aimed at, and a bar in its colour. */
@Composable
private fun Board(c: Company) {
    val p = LocalPaper.current
    val shape = Radius.card
    Row(Modifier.fillMaxWidth().raised(shape).padding(Space.s12), horizontalArrangement = Arrangement.spacedBy(Space.s12)) {
        if (c.objectives.isEmpty()) Text(c.goal, color = p.muted, fontSize = Type.s14)
        c.objectives.forEach { o -> Kpi(o, Modifier.weight(1f)) }
    }
}

@Composable
private fun Kpi(o: Objective, modifier: Modifier) {
    val p = LocalPaper.current
    val color = parseColor(o.color, p.muted)
    Column(modifier, verticalArrangement = Arrangement.spacedBy(Space.s4)) {
        Row(verticalAlignment = Alignment.Top) {
            Box(Modifier.padding(top = Space.s4)) { Dot(o.color) }
            Text(o.name, color = p.muted, fontSize = Type.s12, lineHeight = Type.line16, maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(start = Space.s4))
        }
        Row(verticalAlignment = Alignment.Bottom) {
            Text(CompanyFloor.num(o.current), color = p.text, fontSize = Type.s16, fontWeight = FontWeight.SemiBold)
            Text(" / ${CompanyFloor.num(o.target)}", color = p.faint, fontSize = Type.s12, modifier = Modifier.padding(bottom = Space.s4))
        }
        Box(Modifier.fillMaxWidth().height(3.dp).clip(RoundedCornerShape(2.dp)).background(p.line2)) {
            Box(Modifier.fillMaxWidth(CompanyFloor.ratio(o)).height(3.dp).background(color))
        }
    }
}

/** The lead's crown: the web page's shape, in gold. */
@Composable
internal fun Crown(modifier: Modifier = Modifier) {
    val p = LocalPaper.current
    Box(modifier.size(18.dp).clip(CircleShape).background(p.sunk), contentAlignment = Alignment.Center) {
        Canvas(Modifier.size(12.dp)) {
            val s = size.width / 24f
            val path = Path().apply {
                moveTo(4 * s, 17 * s); lineTo(3 * s, 7 * s); lineTo(8 * s, 11 * s); lineTo(12 * s, 5 * s); lineTo(16 * s, 11 * s); lineTo(21 * s, 7 * s); lineTo(20 * s, 17 * s); close()
            }
            drawPath(path, GOLD)
        }
    }
}

@Composable
internal fun Dot(color: String?) = Box(Modifier.size(8.dp).clip(CircleShape).background(parseColor(color, LocalPaper.current.muted)))

/** The bot the Chief suggests: a dashed card in the colour of the team it would join, Add and dismiss. */
@Composable
private fun SuggestedCard(ui: CompanyUi, c: Company, s: Suggested) {
    val p = LocalPaper.current
    val color = dev.botdot.app.data.ManyProjects.suggestedColor(c, s)
    var busy by remember(s.name) { mutableStateOf(false) }
    Row(Modifier.fillMaxWidth().dashedBox(parseColor(color, p.line2)).padding(Space.s12), verticalAlignment = Alignment.CenterVertically) {
        BotFigure(color, "idle", 40)
        Column(Modifier.weight(1f).padding(horizontal = Space.s12)) {
            Text(s.name, color = p.text, fontSize = Type.s14, fontWeight = FontWeight.SemiBold)
            if (s.why.isNotBlank()) Text(s.why, color = p.muted, fontSize = Type.s12, lineHeight = Type.line16)
        }
        RoundButton(Icons.Filled.Close, tr("Dismiss"), size = 36.dp) { if (!busy) { busy = true; ui.call({ it.dismissSuggested() }) { busy = false } } }
        GoButton(tr("Add"), busy = busy) { busy = true; ui.call({ it.addSuggested() }) { busy = false } }
    }
}

/**
 * A dashed "New team": a name and its bots, the first picked its lead; the bots in no team are offered first. With
 * [addBot], "Add bot" beside it (ADR 233): the project has none of its own yet.
 */
@Composable
private fun NewTeam(ui: CompanyUi, c: Company, addBot: (() -> Unit)? = null) {
    val p = LocalPaper.current
    var picking by remember { mutableStateOf(false) }
    @Composable
    fun Dashed(label: String, m: Modifier, onClick: () -> Unit) = Row(m.heightIn(min = 56.dp).dashedBox(p.line2).clickable(onClickLabel = label, onClick = onClick).padding(Space.s12),
        horizontalArrangement = Arrangement.Center, verticalAlignment = Alignment.CenterVertically) {
        Icon(Icons.Filled.Add, null, tint = p.muted, modifier = Modifier.size(18.dp))
        Text(label, color = p.muted, fontSize = Type.s14, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(start = Space.s8))
    }
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(Space.s8)) {
        Dashed(tr("New team"), Modifier.weight(1f)) { picking = true }
        if (addBot != null) Dashed(tr("Add bot"), Modifier.weight(1f).testTag(OWN_ADD), addBot)
    }
    if (picking) {
        val bots = dev.botdot.app.data.ManyProjects.teamCandidates(c, ui.bots.collectAsState().value.orEmpty())
        BotPicker(tr("New team"), bots, max = 40, action = tr("Create"), hint = { "" }, name = "", onDismiss = { picking = false }) { picked, name ->
            val a = ui.api ?: throw dev.botdot.app.data.ApiException(tr("Can't reach botdot."))
            ui.took(a.newCompanyTeam(name, picked))
        }
    }
}

internal fun Modifier.dashedBox(color: Color): Modifier = clip(Radius.card).drawBehind {
    drawRoundRect(color, cornerRadius = CornerRadius(14.dp.toPx()), style = Stroke(1.dp.toPx(), pathEffect = PathEffect.dashPathEffect(floatArrayOf(5.dp.toPx(), 4.dp.toPx()))))
}

// ---------- You, and a team ----------

@Composable
internal fun SmallButton(label: String, onClick: () -> Unit) {
    val p = LocalPaper.current
    Text(label, color = p.text, fontSize = Type.s14, fontWeight = FontWeight.Normal,
        modifier = Modifier.clip(Radius.pill).background(p.fill).clickable(onClick = onClick).padding(horizontal = Space.s12, vertical = Space.s8))
}

/** A team, opened from its room: its objective, its bots with what each does, the lead's chip, Make lead on the others, its reports. */
@Composable
private fun TeamSheet(ui: CompanyUi, c: Company, team: CompanyTeam, bots: List<Bot>, reports: Boolean, reportControls: Boolean, line: (Bot) -> String, onBot: (String) -> Unit) {
    val p = LocalPaper.current
    val o = CompanyFloor.objectiveOf(team, c.objectives)
    val members = team.bots.mapNotNull { id -> bots.firstOrNull { it.id == id } }
    var moving by remember(team.id) { mutableStateOf<String?>(null) }
    Column(Modifier.fillMaxWidth().padding(horizontal = Space.s16).padding(bottom = Space.s24).navigationBarsPadding(), verticalArrangement = Arrangement.spacedBy(Space.s12)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Dot(team.color)
            Text(team.name, color = p.text, fontSize = Type.s20, fontWeight = FontWeight.SemiBold, modifier = Modifier.padding(start = Space.s12))
        }
        if (o != null) Row(Modifier.fillMaxWidth().clip(Radius.card).background(p.sunk).padding(Space.s12), verticalAlignment = Alignment.CenterVertically) {
            Text(o.name, color = p.muted, fontSize = Type.s12, modifier = Modifier.weight(1f))
            Text("${CompanyFloor.num(o.current)} / ${CompanyFloor.num(o.target)}", color = p.text, fontSize = Type.s16, fontWeight = FontWeight.SemiBold)
        }
        members.forEach { b ->
            val lead = b.id == team.lead || (team.lead == null && b == members.first())
            Row(Modifier.fillMaxWidth().heightIn(min = 52.dp), verticalAlignment = Alignment.CenterVertically) {
                Row(Modifier.weight(1f).clip(Radius.small).clickable(onClickLabel = b.name) { onBot(b.id) }.padding(vertical = Space.s4), verticalAlignment = Alignment.CenterVertically) {
                    Box {
                        BotFigure(b.color, b.state, 36, b.outfit)
                        if (lead && members.size > 1) Crown(Modifier.align(Alignment.TopEnd).offset(x = 8.dp, y = (-4).dp))
                    }
                    Column(Modifier.padding(start = Space.s12)) {
                        Text(b.name, color = p.text, fontSize = Type.s16, fontWeight = FontWeight.SemiBold)
                        Text(line(b), color = p.muted, fontSize = Type.s12, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                }
                if (lead) Text(tr("Lead"), color = GOLD, fontSize = Type.s12, modifier = Modifier.padding(start = Space.s8))
                else if (moving == null) SmallButton(tr("Make lead")) { moving = b.id; ui.call({ it.makeLead(team.id, b.id) }) { moving = null } }
            }
        }
        if (reports) Reports(ui, team, bots, reportControls)
    }
}

/** How often the team's lead reports (#696), and its latest report with its bot's head and time. */
@Composable
private fun Reports(ui: CompanyUi, team: CompanyTeam, bots: List<Bot>, controls: Boolean) {
    val p = LocalPaper.current
    val words = mapOf("" to tr("Off"), "daily" to tr("Daily"), "twice-weekly" to tr("Twice a week"), "weekly" to tr("Weekly"))
    if (controls) Choice(tr("Reports"), team.report.orEmpty(), CompanyFloor.RHYTHMS.map { it to words[it].orEmpty() }) { every ->
        if (every != team.report.orEmpty()) ui.call({ it.setReportRhythm(team.id, every) })
    }
    val r = team.lastReport?.takeIf { it.text.isNotBlank() } ?: return
    val by = bots.firstOrNull { it.id == r.bot }
    Row(Modifier.fillMaxWidth().clip(Radius.card).background(p.sunk).padding(Space.s12), verticalAlignment = Alignment.Top) {
        if (by != null) BotFigure(by.color, "idle", 28, by.outfit)
        Column(Modifier.weight(1f).padding(start = if (by != null) Space.s12 else 0.dp)) {
            Text(r.text, color = p.text, fontSize = Type.s14, lineHeight = Type.line20)
            Text(shortTime(r.at), color = p.faint, fontSize = Type.s12, modifier = Modifier.padding(top = Space.s4))
        }
    }
}

/** The tag of a team's chip under the title. */
internal const val TEAM_CHIP = "team-chip"

/**
 * One chip per team under the project's title (web: teamChipsHTML): its faces, its name and "Needs you" when something
 * waits; a tap opens the team's chat. Team beside the title stays the way to who is in a team and who leads it (ADR 238).
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun TeamChips(chips: List<dev.botdot.app.data.ProjectRules.TeamChip>, onOpen: (dev.botdot.app.data.ProjectRules.TeamChip) -> Unit) {
    if (chips.isEmpty()) return
    val p = LocalPaper.current
    FlowRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(Space.s8), verticalArrangement = Arrangement.spacedBy(Space.s8)) {
        chips.forEach { chip ->
            Row(Modifier.heightIn(min = 44.dp).clip(Radius.pill).background(p.panel).clickable(onClickLabel = tr("Team chat")) { onOpen(chip) }.testTag(TEAM_CHIP)
                .padding(start = Space.s8, end = Space.s12), verticalAlignment = Alignment.CenterVertically) {
                TeamPicture(chip.bots.take(3), if (chip.bots.size > 1) chip.team.lead else null, 24)
                Text(chip.team.name, color = p.text, fontSize = Type.s14, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(start = Space.s8).widthIn(max = 200.dp))
                if (chip.asks) {
                    Box(Modifier.padding(start = Space.s8).size(7.dp).clip(CircleShape).background(p.warn))
                    Text(tr("Needs you"), color = p.warnText, fontSize = Type.s12, fontWeight = FontWeight.SemiBold, maxLines = 1, modifier = Modifier.padding(start = Space.s4))
                }
            }
        }
    }
}

/** The tag of a team's row of keys (#841). */
internal const val TEAM_KEYS = "team-keys"
/** The tag of a team's chevron, which shows or hides its keys (ADR 196). */
internal const val TEAM_FOLD = "team-fold"

/**
 * One row per team (#841, ADR 196), folded by default: the team's faces (the lead first, with the crown), its name and
 * what it is at ("Needs you", "2 working"). The row opens the team chat ([chatOf]; held, or with no chat, the team's
 * sheet: [onTeam]). The chevron before it shows the team's bots as keys, the lead first with the crown, and "+"; a
 * key opens that bot's own chat. Which teams are unfolded is kept per project on this device. A team with none of its
 * bots left is not shown.
 */
@OptIn(ExperimentalLayoutApi::class, androidx.compose.foundation.ExperimentalFoundationApi::class)
@Composable
internal fun TeamKeys(c: Company, bots: List<Bot>, info: CompanyFloor.Info, wide: Boolean, line: (Bot) -> String, chatOf: (String) -> (() -> Unit)?, onBot: (String) -> Unit, onAdd: ((String) -> Unit)? = null, waits: Map<String, dev.botdot.app.data.Spaces.TeamWait> = emptyMap(), onTeam: (String) -> Unit) {
    val p = LocalPaper.current
    val prefs = androidx.compose.ui.platform.LocalContext.current.getSharedPreferences("teams-open", android.content.Context.MODE_PRIVATE)
    var open by remember(c.id) { mutableStateOf(prefs.getStringSet(c.id, emptySet()).orEmpty().toSet()) }
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(Space.s8)) {
        for (branch in dev.botdot.app.data.ManyProjects.branches(c, bots)) {
            val t = branch.team
            val chat = chatOf(t.id)
            val unfold = t.id in open
            // Who waits (ADR 205): its bots by name, then its chat; a bot on several teams only on its home team.
            val w = waits[t.id] ?: dev.botdot.app.data.Spaces.TeamWait()
            val said = dev.botdot.app.data.ProjectRules.teamWord(w, bots, dev.botdot.app.data.ProjectRules.workingCount(info, branch.bots))
            Column(Modifier.fillMaxWidth().clip(Radius.card).background(p.panel).testTag(TEAM_KEYS)) {
                Row(Modifier.fillMaxWidth().heightIn(min = 56.dp).padding(start = Space.s4, end = Space.s8), verticalAlignment = Alignment.CenterVertically) {
                    Box(Modifier.size(44.dp).clip(Radius.small).clickable(onClickLabel = tr("Members")) {
                        open = if (unfold) open - t.id else open + t.id
                        prefs.edit().putStringSet(c.id, open).apply()
                    }.testTag(TEAM_FOLD), contentAlignment = Alignment.Center) {
                        Icon(if (unfold) Icons.Outlined.ExpandMore else Icons.Outlined.ChevronRight, contentDescription = tr("Members"), tint = p.muted, modifier = Modifier.size(20.dp))
                    }
                    Row(Modifier.weight(1f).heightIn(min = 48.dp).clip(Radius.small)
                        .combinedClickable(onClickLabel = if (chat != null) tr("Team chat") else t.name, onLongClickLabel = t.name, onLongClick = { onTeam(t.id) }, onClick = { chat?.invoke() ?: onTeam(t.id) })
                        .padding(horizontal = Space.s8), verticalAlignment = Alignment.CenterVertically) {
                        TeamPicture(branch.bots.take(3), if (branch.bots.size > 1) t.lead else null, 26)
                        Text(t.name, color = p.text, fontSize = Type.s16, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f).padding(start = Space.s12))
                        val word = said.text
                        val (dot, ink) = if (said.asks) p.warn to p.warnText else p.ok to p.muted
                        if (word.isNotEmpty()) {
                            Box(Modifier.padding(start = Space.s8).size(7.dp).clip(CircleShape).background(dot))
                            Text(word, color = ink, fontSize = Type.s14, fontWeight = if (said.asks) FontWeight.SemiBold else FontWeight.Normal, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(start = Space.s8).widthIn(max = 200.dp))
                        }
                    }
                }
                if (unfold) FlowRow(Modifier.fillMaxWidth().padding(start = Space.s8, end = Space.s8, bottom = Space.s12), horizontalArrangement = Arrangement.spacedBy(Space.s4), verticalArrangement = Arrangement.spacedBy(Space.s4)) {
                    branch.bots.forEach { b ->
                        val ask = info.asks(b.id) > 0
                        val look = KeyLook(b.name, line(b), b.color, b.state, outfit = b.outfit, unread = b.unread, asks = ask,
                            status = Keypad.status(b.running, needs = ask, unread = b.unread, runs = b.runningCount))
                        TeamKey(look, crown = b.id == t.lead && branch.bots.size > 1, wide = wide) { onBot(b.id) }
                    }
                    if (onAdd != null) TeamAddKey(tr("Add bots to {team}", "team" to t.name), wide) { onAdd(t.id) }
                }
            }
        }
    }
}
