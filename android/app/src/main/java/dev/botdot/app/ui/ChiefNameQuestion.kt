package dev.botdot.app.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import dev.botdot.app.BotDotApp
import dev.botdot.app.data.ChatgptPlan
import dev.botdot.app.data.ChiefName
import dev.botdot.app.data.tr
import kotlinx.coroutines.launch

/**
 * The question for the Chief of Staff's name (#41), as the web page's first-run setup asks it: once, on a botdot
 * whose setup is not done and that has had no answer from any app ([ChiefName.ask]). Skip keeps "Chief of Staff";
 * either answer is the owner's, and nothing asks again. Later the owner asks the Chief for another name.
 */
@Composable
fun ChiefNameQuestion(app: BotDotApp) {
    val p = LocalPaper.current
    val api by app.api.collectAsState()
    val version by app.store.version.value.collectAsState()
    var asking by remember(api) { mutableStateOf(false) }
    var plan by remember(api) { mutableStateOf<ChatgptPlan?>(null) }
    var planReady by remember(api) { mutableStateOf(false) }
    LaunchedEffect(api, version?.features) {
        val a = api ?: return@LaunchedEffect
        val features = version?.features ?: return@LaunchedEffect
        // No time zone of its own yet (#756): the botdot takes this device's, once.
        asking = ChiefName.firstRun(a, features, java.util.TimeZone.getDefault().id)
        if (asking && "chatgpt-plan" in features) runCatching { a.setup() }.onSuccess {
            plan = it.chatgpt
            planReady = it.chatgptReady
        }
    }
    if (!asking) return
    var name by remember { mutableStateOf("") }
    var error by remember { mutableStateOf<String?>(null) }
    var saving by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    val answer = { given: String ->
        saving = true
        scope.launch {
            // A bot's name, or botdot away: the question stays, saying why.
            val a = api
            val failed = when {
                a == null -> tr("Couldn't save the name")
                planReady -> runCatching { a.finishChatgptSetup(given) }.exceptionOrNull()?.let { it.message ?: tr("Couldn't save the name") }
                else -> ChiefName.answer(a, given)
            }
            if (failed == null) { asking = false; app.store.chief.refresh() } else error = failed
            saving = false
        }
        Unit
    }
    AlertDialog(
        onDismissRequest = {}, // answered with Save or Skip
        title = { Text(ChiefName.question) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(Space.s8)) {
                Text(ChiefName.explain)
                Field(name, { name = it.take(ChiefName.MAX); error = null }, placeholder = { Text(ChiefName.role) }, singleLine = true, modifier = Modifier.fillMaxWidth())
                error?.let { Text(it, color = p.err) }
                val connected = api
                val localPlan = plan
                if (connected != null && localPlan != null) ChatgptControls(connected, localPlan, inSetup = true, onChanged = {
                    scope.launch { runCatching { connected.setup() }.onSuccess { planReady = it.chatgptReady } }
                })
            }
        },
        confirmButton = { TextButton(onClick = { answer(name) }, enabled = !saving) { Text(tr("Save"), color = p.text) } },
        dismissButton = { TextButton(onClick = { answer("") }, enabled = !saving) { Text(tr("Skip"), color = p.text) } },
    )
}
