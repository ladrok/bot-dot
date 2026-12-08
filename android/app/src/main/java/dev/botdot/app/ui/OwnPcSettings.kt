package dev.botdot.app.ui

import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import dev.botdot.app.data.Api
import dev.botdot.app.data.Bot
import dev.botdot.app.data.ComputerPlace
import dev.botdot.app.data.OwnPc
import dev.botdot.app.data.OwnPcLine
import dev.botdot.app.data.OwnPcRules
import dev.botdot.app.data.tr
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlin.time.Clock
import kotlin.time.Instant

/**
 * Settings → Computer, the account's own PC (#2127, ADR 330), as the web page draws it: "Add your own PC" says what it means
 * (the bots will be root there), then shows the line to paste on that PC with its copy button, its ten minutes and "New
 * line", and waits; the section turns to Connected with the PC's name, CPUs and memory by itself, or Away since a time, with
 * the choice of where the account's computer is and Remove. A botdot that only this computer reaches shows no line.
 *
 * [pc] and [place] are the parent's (the row's value follows [place]); [reload] asks the server for both again, [askCopy] asks whether the bots' files go along on a move between this machine and boat.dev. The state is
 * asked again every few seconds while this is on the screen, which is while its section is open.
 */
@Composable
fun OwnPcControls(
    api: Api, pc: OwnPc, place: ComputerPlace?, bots: List<Bot>?,
    reload: suspend () -> Unit, tell: (String) -> Unit, saved: () -> Unit, botsChanged: () -> Unit, askCopy: (String) -> Unit,
) {
    val p = LocalPaper.current
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    var step by remember { mutableStateOf("idle") } // idle, explain (what it means), line (the line, waiting for the PC)
    var line by remember { mutableStateOf<OwnPcLine?>(null) }
    var now by remember { mutableStateOf(Clock.System.now()) }
    var copied by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var askRemove by remember { mutableStateOf(false) }
    var askMoveTo by remember { mutableStateOf<String?>(null) } // the place a move to or from the PC asks about first

    LaunchedEffect(Unit) { while (true) { delay(OwnPcRules.POLL_MS); runCatching { reload() } } }
    // The line is done with once the PC linked.
    LaunchedEffect(pc.linked) { if (pc.linked) { step = "idle"; line = null } }
    // The countdown, every second, while the line shows.
    LaunchedEffect(line) { while (line != null) { now = Clock.System.now(); delay(1_000) } }
    LaunchedEffect(copied) { if (copied) { delay(1_500); copied = false } }

    fun makeLine() {
        if (busy) return
        busy = true
        scope.launch {
            runCatching { api.ownPcLine() }.onSuccess { line = it; step = "line" }.onFailure { tell(it.message ?: tr("Couldn't save")) }
            busy = false
        }
    }
    fun move(to: String) {
        scope.launch {
            // A move to or from the PC always starts empty: its files are not copied (the server says no to it).
            runCatching { api.setComputerPlace(to, false) }.onSuccess { saved(); botsChanged(); reload() }.onFailure { tell(it.message ?: tr("Couldn't save")) }
        }
    }

    val word = tr("Own PC")
    Column(verticalArrangement = Arrangement.spacedBy(Space.s12)) {
        when {
            pc.linked -> {
                Fact(word, OwnPcRules.state(pc), warn = OwnPcRules.away(pc))
                OwnPcRules.facts(pc).takeIf { it.isNotEmpty() }?.let { Hint(it) }
                // The setup of its screens and browsers, in the server's words; in the error colour once it failed (the web page's danger text).
                OwnPcRules.screens(pc)?.let { Text(it, color = if (OwnPcRules.screensFailed(pc)) p.err else p.muted, style = MaterialTheme.typography.bodyMedium) }
                place?.takeIf { it.ownPc }?.let { w ->
                    Choice(tr("Where"), w.place, OwnPcRules.places(w)) { to ->
                        if (to == w.place) return@Choice
                        when {
                            // To or from the PC the files are not copied: said first, where a bot has a computer that is left.
                            OwnPcRules.movesEmpty(w.place, to) -> if (OwnPcRules.asksBeforeMove(w.place, to, bots)) askMoveTo = to else move(to)
                            // Between this machine and boat.dev they are copied or not, as in the key's own Where (ADR 091).
                            bots.orEmpty().any { it.computer == "linux" || it.computer == "boat" } -> askCopy(to)
                            else -> move(to)
                        }
                    }
                }
                TextButton(onClick = { askRemove = true }, enabled = !busy) { Text(tr("Remove"), color = p.text) }
            }
            !pc.reachable -> Fact(word, tr("A PC can't reach your botdot yet."))
            step == "idle" -> Row(Modifier.fillMaxWidth().heightIn(min = 52.dp), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                Text(word, color = p.text, style = MaterialTheme.typography.bodyLarge)
                SecondaryButton({ step = "explain" }, Modifier.heightIn(min = 48.dp)) { Text(tr("Add your own PC")) }
            }
            step == "explain" -> {
                Text(word, color = p.text, style = MaterialTheme.typography.bodyLarge)
                Text(tr("The bots will be root on this PC. Use a machine for the bots alone, one you would reinstall: Ubuntu 24.04 Server with 4 GB of memory and 20 GB of disk or more."), color = p.text, style = MaterialTheme.typography.bodyMedium)
                Row(horizontalArrangement = Arrangement.spacedBy(Space.s12)) {
                    Button(onClick = { makeLine() }, enabled = !busy, colors = ButtonDefaults.buttonColors(containerColor = p.ink, contentColor = p.inkText)) { Text(tr("Show the line")) }
                    TextButton(onClick = { step = "idle" }) { Text(tr("Cancel"), color = p.text) }
                }
            }
            else -> {
                Fact(word, tr("Waiting for your PC…"))
                Text(tr("Paste this line in a terminal on that PC:"), color = p.text, style = MaterialTheme.typography.bodyMedium)
                val text = line?.line.orEmpty()
                SelectionContainer {
                    Text(text, color = p.text, fontFamily = FontFamily.Monospace, style = MaterialTheme.typography.bodySmall,
                        modifier = Modifier.fillMaxWidth().background(p.raise2, Radius.card).padding(Space.s12))
                }
                Row(horizontalArrangement = Arrangement.spacedBy(Space.s12), verticalAlignment = Alignment.CenterVertically) {
                    SecondaryButton({ copyToClipboard(context, text); copied = true }, Modifier.heightIn(min = 48.dp)) { Text(if (copied) tr("Copied") else tr("Copy")) }
                    val script = line?.scriptUrl.orEmpty()
                    if (script.isNotEmpty()) TextButton(onClick = { runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(script))) } }) { Text(tr("Download the script"), color = p.text) }
                }
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                    Text(OwnPcRules.countdown(line, now), color = p.muted, style = MaterialTheme.typography.bodyMedium)
                    TextButton(onClick = { makeLine() }, enabled = !busy) { Text(tr("New line"), color = p.text) }
                }
            }
        }
    }

    if (askRemove) AlertDialog(
        onDismissRequest = { askRemove = false },
        text = { Text(OwnPcRules.removeQuestion()) },
        confirmButton = {
            TextButton(onClick = {
                askRemove = false
                scope.launch {
                    busy = true
                    runCatching { api.removeOwnPc() }.onSuccess { tell(tr("Removed")); step = "idle"; line = null; botsChanged(); reload() }.onFailure { tell(it.message ?: tr("Couldn't remove it")) }
                    busy = false
                }
            }) { Text(tr("Remove"), color = p.text) }
        },
        dismissButton = { TextButton(onClick = { askRemove = false }) { Text(tr("Cancel"), color = p.text) } },
    )
    askMoveTo?.let { to ->
        AlertDialog(
            onDismissRequest = { askMoveTo = null },
            text = { Text(OwnPcRules.moveQuestion(to)) },
            confirmButton = { TextButton(onClick = { askMoveTo = null; move(to) }) { Text(tr("Start empty"), color = p.text) } },
            dismissButton = { TextButton(onClick = { askMoveTo = null }) { Text(tr("Cancel"), color = p.text) } },
        )
    }
}
