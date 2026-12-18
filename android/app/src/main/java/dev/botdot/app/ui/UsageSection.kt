package dev.botdot.app.ui

import dev.botdot.app.data.without
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import dev.botdot.app.data.Api
import dev.botdot.app.data.Usage
import dev.botdot.app.data.tr
import kotlinx.coroutines.launch

/**
 * Settings → Usage (#301): a timeframe (Today, 7 days, 30 days or custom days), the totals of that timeframe, a bar a
 * day and a row a bot, the Chief of Staff among them. Shown only from a server whose features have `token-usage`.
 */
@Composable
fun UsageSection(api: Api) {
    val p = LocalPaper.current
    val scope = rememberCoroutineScope()
    var preset by remember { mutableStateOf(Usage.Preset.WEEK) }
    var answer by remember { mutableStateOf<Usage.Answer?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var from by remember { mutableStateOf("") }
    var to by remember { mutableStateOf("") }
    var changed by remember { mutableStateOf("from") }

    suspend fun load(f: String?, t: String?) {
        runCatching { api.usage(f, t) }
            .onSuccess { answer = it; error = null; from = it.from; to = it.to }
            .onFailure { error = it.message ?: tr("Couldn't load the usage") }
    }
    fun pick(next: Usage.Preset) {
        preset = next
        val today = answer?.today ?: return
        if (next == Usage.Preset.CUSTOM) return
        val r = Usage.rangeOf(next, today) ?: return
        scope.launch { load(r.first, r.second) }
    }
    // The first answer says the account's today; the 7 days are counted from it.
    LaunchedEffect(api) {
        runCatching { api.usage() }
            .onSuccess { first ->
                val r = Usage.rangeOf(Usage.Preset.WEEK, first.today)
                if (r == null) { answer = first; from = first.from; to = first.to } else load(r.first, r.second)
            }
            .onFailure { error = it.message ?: tr("Couldn't load the usage") }
    }

    FoldSection(tr("Usage")) {
        FlowRow(horizontalArrangement = Arrangement.spacedBy(Space.s8), verticalArrangement = Arrangement.spacedBy(Space.s8)) {
            Usage.Preset.entries.forEach { option ->
                if (option == preset) Button(onClick = { pick(option) }, colors = ButtonDefaults.buttonColors(containerColor = p.ink, contentColor = p.inkText)) { Text(option.label) }
                else SecondaryButton(onClick = { pick(option) }) { Text(option.label, color = p.text) }
            }
        }
        if (preset == Usage.Preset.CUSTOM) {
            Row(horizontalArrangement = Arrangement.spacedBy(Space.s8), verticalAlignment = Alignment.CenterVertically) {
                Field(from, { from = it.trim(); changed = "from" }, label = { Text(tr("From")) }, placeholder = { Text("YYYY-MM-DD") }, singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number, autoCorrectEnabled = false), modifier = Modifier.weight(1f))
                Field(to, { to = it.trim(); changed = "to" }, label = { Text(tr("To")) }, placeholder = { Text("YYYY-MM-DD") }, singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number, autoCorrectEnabled = false), modifier = Modifier.weight(1f))
            }
            val range = Usage.custom(from, to, changed)
            SecondaryButton(enabled = range != null, onClick = { range?.let { r -> scope.launch { load(r.first, r.second) } } }) { Text(tr("Show"), color = p.text) }
        }
        val a = answer
        when {
            error != null -> Text(error ?: "", color = p.err, style = MaterialTheme.typography.bodySmall)
            a == null -> Hint(tr("Loading…"))
            else -> {
                Hint(Usage.range(a))
                // Advanced (ADR 205): without it no tokens are shown, only the bars and each bot's share of the whole.
                val adv by dev.botdot.app.data.Advanced.on.collectAsState()
                if (adv) Totals(a.totals)
                if (a.days.size > 1) DayBars(a.days, adv)
                Text(tr("By bot"), color = p.text, style = MaterialTheme.typography.titleSmall)
                if (a.bots.isEmpty()) Hint(Usage.none(adv))
                Usage.rows(a, adv).forEach { BotRow(it) }
            }
        }
    }
}

@Composable
private fun Totals(t: Usage.Totals) {
    val cells = Usage.cells(t).map { it.label to it.value }
    FlowRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(Space.s8), verticalArrangement = Arrangement.spacedBy(Space.s8)) {
        cells.forEach { (label, value) -> Stat(label, value) }
    }
}

@Composable
private fun Stat(label: String, value: String) {
    val p = LocalPaper.current
    Column(Modifier.background(p.sunk, Radius.card).padding(horizontal = Space.s12, vertical = Space.s8)) {
        Text(label, color = p.faint, style = MaterialTheme.typography.bodySmall)
        Text(value, color = p.text, style = MaterialTheme.typography.titleMedium)
    }
}

/** One bar a day, its height the day's tokens against the busiest day of the range. */
@Composable
private fun DayBars(days: List<Usage.Day>, adv: Boolean = true) {
    val p = LocalPaper.current
    val shares = Usage.bars(days)
    Column {
        Row(Modifier.fillMaxWidth().height(96.dp).semantics { contentDescription = if (adv) tr("Tokens per day") else tr("Usage") }, horizontalArrangement = Arrangement.spacedBy(Space.s4), verticalAlignment = Alignment.Bottom) {
            shares.forEach { share ->
                Box(Modifier.weight(1f).fillMaxHeight(), contentAlignment = Alignment.BottomCenter) {
                    if (share > 0f) Box(Modifier.fillMaxWidth().fillMaxHeight(share).background(p.muted, RoundedCornerShape(topStart = 3.dp, topEnd = 3.dp)))
                }
            }
        }
        Box(Modifier.fillMaxWidth().height(1.dp).background(p.line2))
        Row(Modifier.fillMaxWidth().padding(top = Space.s4)) {
            Text(Usage.dayLabel(days.first().day), color = p.faint, style = MaterialTheme.typography.bodySmall, modifier = Modifier.weight(1f))
            Text(Usage.dayLabel(days.last().day), color = p.faint, style = MaterialTheme.typography.bodySmall)
        }
    }
}

@Composable
private fun BotRow(row: Usage.Row) {
    val p = LocalPaper.current
    Column(Modifier.fillMaxWidth()) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Text(row.name, color = p.text, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.weight(1f))
            Text(row.amount, color = p.muted, style = MaterialTheme.typography.bodySmall)
        }
        Box(Modifier.fillMaxWidth().padding(top = Space.s4).height(4.dp).background(p.sunk, RoundedCornerShape(2.dp))) {
            Box(Modifier.fillMaxWidth(row.share.coerceIn(0f, 1f)).fillMaxHeight().background(p.muted, RoundedCornerShape(2.dp)))
        }
    }
}
