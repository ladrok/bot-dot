package dev.botdot.app.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CheckboxDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import dev.botdot.app.data.Facts
import dev.botdot.app.data.FactsCard
import dev.botdot.app.data.tr
import kotlinx.coroutines.launch

/**
 * The "Remember these" card (docs/api.md, "The Remember these card", ADR 290): the facts a get-to-know-me look read, a
 * line each that the owner can strike out, with Remember these and Not now. [onAnswer] sends the places of the lines
 * kept, or null for Not now, and throws when botdot refuses; [onError] says why. The lines struck are kept while the
 * card is on screen. Once saved, the card says how many notes it made; a card put away is not drawn (FactsCard.card).
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun FactsCardView(f: Facts, onAnswer: suspend (List<Int>?) -> Unit, onError: (Throwable) -> Unit) {
    val p = LocalPaper.current
    val scope = rememberCoroutineScope()
    val shape = Radius.card
    var struckText by rememberSaveable(f.lines) { mutableStateOf("") }
    val struck = remember(struckText) { struckText.split(",").mapNotNull { it.toIntOrNull() }.toSet() }
    var busy by remember { mutableStateOf(false) }
    val title = tr("From your mail")
    Column(Modifier.padding(end = Space.s32)) {
        Column(Modifier.widthIn(max = 560.dp).fillMaxWidth().raised(shape).semantics { paneTitle = title; contentDescription = title }) {
            Text(title, color = p.faint, fontSize = Type.s12, fontWeight = FontWeight.SemiBold, modifier = Modifier.padding(start = Space.s16, end = Space.s16, top = Space.s16, bottom = Space.s8))
            if (!FactsCard.open(f)) {
                Row(Modifier.padding(start = Space.s16, end = Space.s16, bottom = Space.s16), verticalAlignment = Alignment.CenterVertically) {
                    Box(Modifier.size(8.dp).clip(CircleShape).background(p.ok))
                    Spacer(Modifier.size(8.dp))
                    Text(FactsCard.saved(f), color = p.okText, fontSize = Type.s14)
                }
                return@Column
            }
            f.lines.forEachIndexed { i, line ->
                val kept = i !in struck
                Row(
                    Modifier.fillMaxWidth().heightIn(min = 48.dp)
                        .toggleable(value = kept, enabled = !busy, role = Role.Checkbox) { now ->
                            struckText = (if (now) struck - i else struck + i).sorted().joinToString(",")
                        }
                        .padding(horizontal = Space.s16, vertical = Space.s8),
                    horizontalArrangement = Arrangement.spacedBy(Space.s12),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Checkbox(checked = kept, onCheckedChange = null, colors = CheckboxDefaults.colors(checkedColor = p.ink, checkmarkColor = p.inkText, uncheckedColor = p.faint))
                    Text(line, color = if (kept) p.text else p.faint, fontSize = Type.s14, lineHeight = Type.line20, textDecoration = if (kept) null else TextDecoration.LineThrough)
                }
            }
            Text(tr("Tap a line to strike it out."), color = p.faint, fontSize = Type.s12, modifier = Modifier.padding(start = Space.s16, end = Space.s16, top = Space.s4))
            val keep = FactsCard.keep(f, struck)
            val answer = { places: List<Int>? -> scope.launch { busy = true; runCatching { onAnswer(places) }.onFailure(onError); busy = false }; Unit }
            FlowRow(Modifier.padding(start = Space.s16, end = Space.s16, top = Space.s12, bottom = Space.s16), horizontalArrangement = Arrangement.spacedBy(Space.s8), verticalArrangement = Arrangement.spacedBy(Space.s8)) {
                Button(onClick = { answer(keep) }, enabled = !busy && keep.isNotEmpty(), modifier = Modifier.heightIn(min = 44.dp), colors = ButtonDefaults.buttonColors(containerColor = p.ink, contentColor = p.inkText)) { Text(tr("Remember these")) }
                SecondaryButton(onClick = { answer(null) }, enabled = !busy, modifier = Modifier.heightIn(min = 44.dp)) { Text(tr("Not now"), color = p.text) }
            }
        }
    }
}
