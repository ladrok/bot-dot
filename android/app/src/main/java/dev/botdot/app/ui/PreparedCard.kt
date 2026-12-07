package dev.botdot.app.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import dev.botdot.app.data.PreparedAction
import dev.botdot.app.data.PreparedCards
import kotlinx.coroutines.launch

/**
 * A prepared action's card that the server hands out as data (`prepared-cards`, ADR 308): the answer to an invitation. Every
 * word on it is the server's, in the account's language: [prepared]'s lines (the first is its title), its state line and its
 * buttons, so a kind this app has never seen is drawn as well. A button taps the card's own route with its answer: [onTap]
 * says whether botdot took it, and the card then says how it ended (the chat is read again). A put-away card folds to its first line.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun PreparedDataCard(prepared: PreparedAction, onTap: suspend (String) -> Boolean) {
    val p = LocalPaper.current
    val card = prepared.card ?: return
    val scope = rememberCoroutineScope()
    var tapping by remember(prepared.state) { mutableStateOf(false) } // a tap on the route is on its way
    val done = prepared.state == "sent"
    val lines = if (card.folded) prepared.lines.take(1) else prepared.lines
    Column(Modifier.padding(end = Space.s32)) {
        Column(Modifier.widthIn(max = 560.dp).fillMaxWidth().raised(Radius.card).semantics { paneTitle = card.title; contentDescription = card.title }) {
            Column(Modifier.padding(start = Space.s16, end = Space.s16, top = Space.s16, bottom = Space.s12), verticalArrangement = Arrangement.spacedBy(Space.s4)) {
                lines.forEachIndexed { i, line ->
                    Text(line, color = p.text, fontSize = Type.s14, fontWeight = if (i == 0) FontWeight.SemiBold else null)
                }
            }
            HorizontalDivider(color = p.line)
            Row(Modifier.padding(start = Space.s16, end = Space.s16, top = Space.s12, bottom = if (prepared.state in setOf("ready", "failed")) 0.dp else Space.s12), verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.size(8.dp).clip(CircleShape).background(if (done) p.ok else p.warn))
                Spacer(Modifier.size(8.dp))
                Text(card.status, color = if (done) p.okText else p.muted, fontSize = Type.s12)
            }
            PreparedCards.error(prepared)?.let { words -> Text(words, color = p.text, fontSize = Type.s14, lineHeight = Type.line20,
                modifier = Modifier.padding(start = Space.s16, end = Space.s16, top = Space.s8).fillMaxWidth().clip(Radius.card).background(p.errSoft).padding(horizontal = Space.s12, vertical = Space.s8)) }
            if (card.buttons.isNotEmpty() && !tapping) FlowRow(Modifier.padding(start = Space.s16, end = Space.s16, top = Space.s12, bottom = Space.s16), horizontalArrangement = Arrangement.spacedBy(Space.s8), verticalArrangement = Arrangement.spacedBy(Space.s8)) {
                card.buttons.forEach { b ->
                    val tap = { scope.launch { tapping = true; onTap(b.answer); tapping = false }; Unit }
                    if (b.primary) Button(onClick = tap, modifier = Modifier.heightIn(min = 44.dp), colors = ButtonDefaults.buttonColors(containerColor = p.ink, contentColor = p.inkText)) { Text(b.label) }
                    else SecondaryButton(onClick = tap, modifier = Modifier.heightIn(min = 44.dp)) { Text(b.label, color = p.text) }
                }
            }
        }
    }
}
