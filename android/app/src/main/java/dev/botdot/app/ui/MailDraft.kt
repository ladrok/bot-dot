package dev.botdot.app.ui

import dev.botdot.app.data.without
import dev.botdot.app.data.messageKey
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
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
import androidx.compose.ui.unit.dp
import dev.botdot.app.data.Attachment
import dev.botdot.app.data.MailCard
import dev.botdot.app.data.MailDraft
import dev.botdot.app.data.PreparedAction
import dev.botdot.app.data.tr
import kotlinx.coroutines.launch

/**
 * The card: To and Subject, the state, the text, its buttons and the bot in its footer ([bot], with "Screen" when
 * [screen]). An earlier version folds to one line, a sent mail to its header, one put away too; a tap opens them.
 * [onPick] sends a button's words as the owner's message, with its key, and says whether it went. A card whose
 * action the server keeps ([prepared], ADR 291) taps its own route instead: [onTap] with yes for Send now, and says
 * whether botdot took it; the card says how it ended (Sending…, Sent, or why it failed, with its buttons again).
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun MailDraftCard(d: MailDraft, bot: String?, screen: Boolean, onBot: () -> Unit, onScreen: () -> Unit, prepared: PreparedAction? = null, onTap: suspend (Boolean) -> Boolean = { false }, onPick: suspend (String, String) -> Boolean) {
    val p = LocalPaper.current
    var open by rememberSaveable(d.earlier) { mutableStateOf(!d.earlier) }
    val folded = MailCard.folded(d, prepared)
    var textShown by rememberSaveable(folded) { mutableStateOf(!folded) }
    if (!open) {
        Text(tr("Earlier version · show"), color = p.faint, fontSize = Type.s12,
            modifier = Modifier.clip(Radius.pill).background(p.raise2)
                .clickable(role = Role.Button) { open = true }.heightIn(min = 44.dp).padding(horizontal = Space.s16, vertical = Space.s12))
        return
    }
    val scope = rememberCoroutineScope()
    val actions = MailCard.actions(d, prepared)
    val keys = remember(actions) { actions.map { messageKey() } }
    var used by remember(actions) { mutableStateOf(false) }
    var tapping by remember(prepared?.state) { mutableStateOf(false) } // a tap on the server's route is on its way
    val shape = Radius.card
    Column(Modifier.padding(end = Space.s32)) {
        Column(Modifier.widthIn(max = 560.dp).fillMaxWidth().raised(shape).semantics { paneTitle = tr("Mail draft"); contentDescription = tr("Mail draft") }) {
            Column(Modifier.padding(start = Space.s16, end = Space.s16, top = Space.s16, bottom = Space.s12), verticalArrangement = Arrangement.spacedBy(Space.s4)) {
                for ((label, value) in listOfNotNull(MailCard.from(prepared)?.let { tr("From") to it }, tr("To") to d.to, tr("Subject") to d.subject)) Row {
                    Text(label, color = p.faint, fontSize = Type.s14, modifier = Modifier.widthIn(min = 60.dp))
                    Text(value, color = p.text, fontSize = Type.s14, modifier = Modifier.weight(1f), fontWeight = if (label == tr("Subject")) FontWeight.SemiBold else null)
                }
            }
            HorizontalDivider(color = p.line)
            val sent = d.state == "sent"
            Row(Modifier.padding(start = Space.s16, end = Space.s16, top = Space.s12, bottom = if (sent && bot == null) Space.s12 else 0.dp), verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.size(8.dp).clip(CircleShape).background(if (sent) p.ok else p.warn))
                Spacer(Modifier.size(8.dp))
                Text(if (sent) tr("Sent {time}", "time" to shortTime(d.sentAt)).trimEnd() else MailCard.state(d, prepared), color = if (sent) p.okText else p.muted, fontSize = Type.s12)
            }
            MailCard.error(prepared)?.let { words -> Text(words, color = p.text, fontSize = Type.s14, lineHeight = Type.line20,
                modifier = Modifier.padding(start = Space.s16, end = Space.s16, top = Space.s8).fillMaxWidth().clip(Radius.card).background(p.errSoft).padding(horizontal = Space.s12, vertical = Space.s8)) }
            if (textShown && d.text.isNotBlank()) Text(d.text, color = p.text, fontSize = Type.s14, lineHeight = Type.line20, modifier = Modifier.holdToCopy(d.text).padding(start = Space.s16, end = Space.s16, top = Space.s12, bottom = Space.s4))
            if ((textShown || d.text.isBlank()) && d.attachments.isNotEmpty()) MailFiles(d.attachments)
            if (actions.isNotEmpty() && !used && !tapping) FlowRow(Modifier.padding(start = Space.s16, end = Space.s16, top = Space.s12, bottom = Space.s16), horizontalArrangement = Arrangement.spacedBy(Space.s8), verticalArrangement = Arrangement.spacedBy(Space.s8)) {
                actions.forEachIndexed { i, c ->
                    val pick = if (prepared != null) ({ scope.launch { tapping = true; onTap(c == MailCard.SEND); tapping = false }; Unit })
                        else ({ scope.launch { if (onPick(c, keys[i])) used = true }; Unit })
                    if (i == 0) Button(onClick = pick, modifier = Modifier.heightIn(min = 44.dp), colors = ButtonDefaults.buttonColors(containerColor = p.ink, contentColor = p.inkText)) { Text(c) }
                    else SecondaryButton(onClick = pick, modifier = Modifier.heightIn(min = 44.dp)) { Text(c, color = p.text) }
                }
            }
            if (bot != null) Row(Modifier.padding(start = Space.s16, end = Space.s16, top = if (sent) Space.s4 else 0.dp, bottom = Space.s8), verticalAlignment = Alignment.CenterVertically) {
                Text(bot, color = p.muted, fontSize = Type.s12, modifier = Modifier.clickable(role = Role.Button, onClick = onBot).heightIn(min = 32.dp).padding(vertical = Space.s8))
                if (screen) {
                    Text(" · ", color = p.faint, fontSize = Type.s12)
                    Text(tr("Screen"), color = p.muted, fontSize = Type.s12, modifier = Modifier.clickable(role = Role.Button, onClick = onScreen).heightIn(min = 32.dp).padding(vertical = Space.s8))
                }
            }
        }
        if (!textShown && d.text.isNotBlank()) Text(tr("Show the text"), color = p.muted, fontSize = Type.s12,
            modifier = Modifier.clickable(role = Role.Button) { textShown = true }.heightIn(min = 44.dp).padding(start = Space.s16, top = Space.s12, bottom = Space.s12))
    }
}

/** The files the mail carries, as chips: the owner's upload opens as in their message, a bot's file as under its reply. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun MailFiles(files: List<Attachment>) {
    val own = LocalOwnFiles.current
    val run = rememberRunFileOpener()
    FlowRow(Modifier.padding(start = Space.s16, end = Space.s16, top = Space.s8), horizontalArrangement = Arrangement.spacedBy(Space.s4), verticalArrangement = Arrangement.spacedBy(Space.s4)) {
        files.forEach { f ->
            val open: (() -> Unit)? = when (MailCard.opens(f)) {
                MailCard.Opens.OWN -> own?.invoke(f)?.let { src -> { DocViewer.open = DocViewer.Request(src, f.name) } }
                MailCard.Opens.RUN -> ({ if (run.opening == null) run.open(f) })
                MailCard.Opens.NONE -> null
            }
            val chip = @Composable { FileChip(f.name, note = if (run.opening == f.file && f.file.isNotBlank()) tr("opening…") else null, onCard = true) }
            if (open != null) Box(Modifier.clip(Radius.pill).clickable(role = Role.Button, onClick = open)) { chip() } else chip()
        }
    }
}
