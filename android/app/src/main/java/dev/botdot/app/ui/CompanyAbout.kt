package dev.botdot.app.ui

import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.ArrowDropDown
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.botdot.app.data.AboutStepState
import dev.botdot.app.data.ReviewLine
import dev.botdot.app.data.SetupSteps
import dev.botdot.app.data.Swot
import dev.botdot.app.data.tr

/**
 * The About step (#670; web: public/company-about.js), drawn from the shared [SetupSteps] ([a]), as the iPhone does.
 * botdot first asks the Chief to read the company: a site gets its About cards and the review; an idea the questions
 * the server sends for it (#805), with chips, one per screen, then "I want my <who> to…" stories where it has them, the
 * delivery date (#800), then the review: the SWOT where it has one and one list of what was answered. Each answer is
 * saved as it is given, so the setup goes on where it was.
 */
@Composable
internal fun AboutStep(steps: SetupSteps, a: AboutStepState) = when (a.screen) {
    "reading" -> Reading(steps, a)
    "question" -> Question(steps, a)
    "stories" -> Stories(steps, a)
    "delivery" -> DeliveryQuestion(steps, a)
    else -> Review(steps, a)
}

/** The Chief reads the site, or names the idea: what the owner gave, until it has. */
@Composable
private fun Reading(steps: SetupSteps, a: AboutStepState) {
    val p = LocalPaper.current
    StepPage(null) {
        CoTitle(a.title)
        if (a.named) Text(a.start, color = p.muted, fontSize = Type.s16)
        SourceList(a.sources)
        if (a.readFailed) GoButton(tr("Try again"), onClick = steps::retryRead) else ChiefAtWork()
    }
}

/** The ticks under the step bar (#800): one a screen of a new idea's, the ones done grey, the one on screen white; none on a site's. */
@Composable
private fun Ticks(a: AboutStepState) {
    val p = LocalPaper.current
    if (a.ticks == 0) return
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(Space.s8)) {
        repeat(a.ticks) { i -> Box(Modifier.weight(1f).height(3.dp).clip(RoundedCornerShape(2.dp)).background(if (i == a.tick) p.text else if (i < a.tick) p.muted else p.line2)) }
    }
}

/** The answer the question builds on, as a small chip over it. */
@Composable
private fun Previous(text: String) {
    val p = LocalPaper.current
    Row(Modifier.raised(Radius.pill).padding(horizontal = Space.s12, vertical = Space.s8), verticalAlignment = Alignment.CenterVertically) {
        Icon(Icons.Filled.Check, null, tint = p.muted, modifier = Modifier.size(15.dp))
        Text(text, color = p.muted, fontSize = Type.s14, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(start = Space.s8))
    }
}

/** Grey chips in the place of the Chief's while it writes them (#787, #800). */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun SkeletonChips() {
    val p = LocalPaper.current
    val pulse = rememberInfiniteTransition(label = "skeleton")
    val alpha by pulse.animateFloat(0.5f, 1f, infiniteRepeatable(tween(Motion.SLOW * 3), RepeatMode.Reverse), label = "alpha")
    FlowRow(Modifier.alpha(alpha).semantics { contentDescription = tr("Working") }, horizontalArrangement = Arrangement.spacedBy(Space.s8), verticalArrangement = Arrangement.spacedBy(Space.s8)) {
        listOf(180, 132, 156).forEach { w -> Box(Modifier.width(w.dp).height(36.dp).clip(Radius.pill).background(p.raise2)) }
    }
}

/** Where a question's title will be while the Chief writes it (#1298). */
@Composable
private fun SkeletonTitle() {
    val p = LocalPaper.current
    val pulse = rememberInfiniteTransition(label = "skeleton-title")
    val alpha by pulse.animateFloat(0.5f, 1f, infiniteRepeatable(tween(Motion.SLOW * 3), RepeatMode.Reverse), label = "alpha")
    Box(Modifier.alpha(alpha).semantics { contentDescription = tr("Working") }.fillMaxWidth(0.8f).height(32.dp).clip(Radius.small).background(p.raise2))
}

/** A question's foot: Skip quiet on the left, Next on the right. */
@Composable
private fun NextFoot(enabled: Boolean, onSkip: () -> Unit, onNext: () -> Unit) =
    Foot({ WordsButton(tr("Skip"), onClick = onSkip) }) { GoButton(tr("Next"), enabled = enabled, arrow = true, onClick = onNext) }

/** One of a new idea's questions, the answer before it over it (#800). */
@Composable
private fun Question(steps: SetupSteps, a: AboutStepState) {
    StepPage({ NextFoot(a.nextOn, onSkip = steps::skip, onNext = steps::next) }) {
        Ticks(a)
        a.previous?.let { Previous(it) }
        if (a.titleWaiting) SkeletonTitle() else CoTitle(a.title)
        if (a.chipsWaiting) SkeletonChips()
        ChipQuestion("question:${a.tick}", a.chips, onPick = steps::pick, onWrite = steps::write)
    }
}

/** "I want my <who> to…": the stories, by group; the Chief suggests some for each group, and a group that is missing. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Stories(steps: SetupSteps, a: AboutStepState) {
    val p = LocalPaper.current
    var typed by remember(a.who) { mutableStateOf("") }
    StepPage({ NextFoot(true, onSkip = steps::storiesDone, onNext = steps::storiesDone) }) {
        Ticks(a)
        a.previous?.let { Previous(it) }
        FlowRow(verticalArrangement = Arrangement.Center, horizontalArrangement = Arrangement.spacedBy(Space.s8)) {
            CoTitle(a.title)
            Row(Modifier.clip(Radius.small).background(p.raise2).clickable(onClick = steps::chooseWho).padding(horizontal = Space.s8),
                verticalAlignment = Alignment.CenterVertically) {
                CoTitle(a.whoLabel)
                Icon(Icons.Filled.ArrowDropDown, null, tint = p.muted)
            }
            CoTitle(tr("to…"))
        }
        if (a.choosingWho) ChipQuestion("who", a.whoChips, onPick = { steps.pickWho(it) }, onWrite = { steps.pickWho(it, typed = true) })
        AskField(typed, { typed = it.take(200) }, label = tr("I want my") + " " + a.whoLabel + " " + tr("to…"), button = tr("Add")) { steps.addStory(typed); typed = "" }
        if (a.ideas.isNotEmpty()) FlowRow(horizontalArrangement = Arrangement.spacedBy(Space.s8), verticalArrangement = Arrangement.spacedBy(Space.s8)) {
            a.ideas.forEach { t -> CoChip(t, icon = Icons.Filled.Add) { steps.addStory(t) } }
        }
        a.stories.forEachIndexed { gi, g ->
            Column(verticalArrangement = Arrangement.spacedBy(Space.s4)) {
                Text(g.label, color = p.muted, fontSize = Type.s12, fontWeight = FontWeight.Normal)
                g.items.forEachIndexed { si, s ->
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text("${si + 1}", color = p.faint, fontSize = Type.s12, modifier = Modifier.width(22.dp))
                        Text(s.text, color = p.text, fontSize = Type.s16, modifier = Modifier.weight(1f))
                        Text(if (s.start) tr("Start") else tr("Later"), color = if (s.start) p.inkText else p.muted, fontSize = Type.s12,
                            modifier = Modifier.clip(Radius.pill).background(if (s.start) p.ink else p.sunk).clickable { steps.flipStory(gi, si) }
                                .padding(horizontal = Space.s12, vertical = Space.s8))
                        RoundButton(Icons.Filled.Close, tr("Remove"), size = 36.dp) { steps.dropStory(gi, si) }
                    }
                }
            }
        }
        if (!a.choosingWho) CoChip(tr("I want my…"), dashed = false, icon = Icons.Filled.Add, onClick = steps::chooseWho)
    }
}

/** The delivery date as its own question (#800): the presets, a day, or Indefinite. */
@Composable
private fun DeliveryQuestion(steps: SetupSteps, a: AboutStepState) {
    StepPage({ NextFoot(a.nextOn, onSkip = steps::skipDelivery, onNext = steps::deliveryDone) }) {
        Ticks(a)
        CoTitle(a.title)
        DeliveryChips(a.delivery, onTap = steps::deliver, onDay = steps::deliverOn)
    }
}

/**
 * The review (#800): the project's name, a new idea's SWOT, and one list of what was answered, a row a field; a tap
 * on a row opens it to change it. "Build my team" goes on to Team.
 */
@Composable
private fun Review(steps: SetupSteps, a: AboutStepState) {
    val p = LocalPaper.current
    StepPage({ Foot({}) { GoButton(tr("Build my team"), arrow = true, onClick = steps::buildTeam) } }) {
        Ticks(a)
        CoTitle(a.title)
        if (a.swotShown) SwotGrid(a.swot)
        Column(Modifier.fillMaxWidth().raised(Radius.card)) {
            a.rows.forEachIndexed { n, row ->
                if (n > 0) Box(Modifier.fillMaxWidth().height(1.dp).background(p.line))
                ReviewRow(steps, row)
            }
        }
    }
}

/** One row of the review: its label over its answer; a tap opens what changes it, a tap on its label closes it. */
@Composable
private fun ReviewRow(steps: SetupSteps, row: ReviewLine) {
    val p = LocalPaper.current
    val value = row.day?.let(Delivery::value) ?: row.value
    Column(Modifier.fillMaxWidth().clickable(onClickLabel = tr("Change")) { steps.openRow(row.key) }.padding(horizontal = Space.s16, vertical = Space.s12), verticalArrangement = Arrangement.spacedBy(Space.s4)) {
        Text(row.label, color = if (row.wanted) p.warnText else p.muted, fontSize = Type.s12)
        if (!row.open) Text(value ?: "—", color = if (value == null) p.faint else p.text, fontSize = Type.s16)
    }
    if (row.open) Column(Modifier.fillMaxWidth().padding(start = Space.s16, end = Space.s16, bottom = Space.s16), verticalArrangement = Arrangement.spacedBy(Space.s12)) {
        RowEditor(steps, row)
    }
}

/** What changes a row: the Chief's chips for the goal, the rules and the time, the presets for the date, a field for an answer. */
@Composable
private fun RowEditor(steps: SetupSteps, row: ReviewLine) {
    if (row.waiting) SkeletonChips()
    when (row.editor) {
        "delivery" -> DeliveryChips(row.delivery, onTap = steps::deliver, onDay = steps::deliverOn)
        "field" -> {
            var typed by remember(row.key) { mutableStateOf(row.answer) }
            AskField(typed, { typed = it.take(300) }, label = row.question, button = tr("Save"), focus = true) { steps.answerRow(row.key, typed) }
        }
        else -> ChipQuestion(row.key, row.chips, plus = true, onPick = { steps.rowPick(row.key, it) }, onWrite = { steps.rowWrite(row.key, it) })
    }
}

/** The SWOT of a new idea: four cells, each its word in its colour over what it holds, then the one first test; while the Chief writes it, four empty cells. */
@Composable
private fun SwotGrid(w: Swot?) {
    val p = LocalPaper.current
    @Composable
    fun Cell(label: String, list: List<String>, tint: Color, modifier: Modifier) {
        Column(modifier.raised(Radius.card).padding(Space.s16), verticalArrangement = Arrangement.spacedBy(Space.s8)) {
            Text(label, color = tint, fontWeight = FontWeight.SemiBold, fontSize = Type.s14)
            list.forEach { Text(it, color = p.text, fontSize = Type.s14) }
        }
    }
    Column(verticalArrangement = Arrangement.spacedBy(Space.s4)) {
        Row(Modifier.height(IntrinsicSize.Min), horizontalArrangement = Arrangement.spacedBy(Space.s4)) {
            Cell(tr("Strengths"), w?.strengths.orEmpty(), p.okText, Modifier.weight(1f).fillMaxHeight())
            Cell(tr("Weaknesses"), w?.weaknesses.orEmpty(), p.warnText, Modifier.weight(1f).fillMaxHeight())
        }
        Row(Modifier.height(IntrinsicSize.Min), horizontalArrangement = Arrangement.spacedBy(Space.s4)) {
            Cell(tr("Opportunities"), w?.opportunities.orEmpty(), p.mentionText, Modifier.weight(1f).fillMaxHeight())
            Cell(tr("Threats"), w?.threats.orEmpty(), p.err, Modifier.weight(1f).fillMaxHeight())
        }
        if (w != null && w.firstTest.isNotEmpty()) Row(Modifier.fillMaxWidth().padding(top = Space.s4).raised(Radius.card).padding(Space.s12), verticalAlignment = Alignment.CenterVertically) {
            Icon(Icons.Filled.PlayArrow, null, tint = p.text, modifier = Modifier.size(18.dp))
            Text(w.firstTest, color = p.text, fontSize = Type.s14, modifier = Modifier.padding(start = Space.s8))
        }
    }
}
