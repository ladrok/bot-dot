package dev.botdot.app.ui

import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.material3.Checkbox
import androidx.compose.material3.Icon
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
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import dev.botdot.app.R
import dev.botdot.app.data.Api
import dev.botdot.app.data.ChatgptPlan
import dev.botdot.app.data.tr
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

private fun statusText(status: String) = when (status) {
    "ready" -> tr("Connected")
    "signed_out" -> tr("Signed out")
    "reconnect" -> tr("Sign in again")
    "held" -> tr("ChatGPT has paused requests. Check the connection to try again.")
    "ineligible" -> tr("This account or workspace cannot use a ChatGPT plan in botdot.")
    "consent_required" -> tr("ChatGPT plan access needs your consent.")
    else -> tr("Connection needs a check")
}

@Composable
private fun ChatgptSignInLabel() {
    Row(horizontalArrangement = Arrangement.spacedBy(Space.s8), verticalAlignment = Alignment.CenterVertically) {
        Icon(painterResource(R.drawable.chatgpt_sign_in), contentDescription = null)
        Text(tr("Continue with ChatGPT"))
    }
}

@Composable
internal fun ChatgptControls(api: Api, initial: ChatgptPlan, inSetup: Boolean = false, onChanged: () -> Unit = {}) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var plan by remember(api, initial) { mutableStateOf(initial) }
    var link by remember(api) { mutableStateOf("") }
    var busy by remember(api) { mutableStateOf(false) }
    var error by remember(api) { mutableStateOf("") }
    var chosen by remember(api) { mutableStateOf("") }
    fun act(block: suspend () -> Unit) {
        busy = true
        error = ""
        scope.launch {
            try {
                block()
                plan = api.chatgptPlan()
                if (!plan.signingIn) { link = ""; onChanged() }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                error = e.message ?: tr("Connection needs a check")
            } finally { busy = false }
        }
    }
    LaunchedEffect(api, plan.signingIn) {
        while (plan.signingIn) {
            delay(1500)
            try {
                plan = api.chatgptPlan()
                if (!plan.signingIn) { link = ""; onChanged() }
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) { /* Keep waiting; the browser can still finish. */ }
        }
    }
    Column(verticalArrangement = Arrangement.spacedBy(Space.s8)) {
        if (inSetup) Text("ChatGPT")
        plan.connections.forEach { connection ->
            Text(connection.label ?: connection.email.ifBlank { "ChatGPT" })
            Hint(statusText(connection.status))
            if (connection.status == "held") {
                TextButton(onClick = { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("https://chatgpt.com/settings/usage"))) }) {
                    Text(tr("ChatGPT Settings"))
                }
            }
            Row {
                if (!plan.signingIn && connection.status in listOf("signed_out", "reconnect", "consent_required")) {
                    TextButton(onClick = { act { link = api.chatgptLogin(connection.id, connection.status == "consent_required").url } }, enabled = !busy) {
                        ChatgptSignInLabel()
                    }
                } else if (!plan.signingIn) {
                    TextButton(onClick = { act { api.chatgptCheck(connection.id) } }, enabled = !busy) { Text(tr("Check connection")) }
                }
                if (connection.status !in listOf("signed_out", "reconnect")) {
                    TextButton(onClick = { act {
                        if (!api.chatgptSignOut(connection.id).revoked) error = tr("Disconnect botdot in ChatGPT Settings to finish signing out.")
                    } }, enabled = !busy) { Text(tr("Sign out")) }
                }
            }
            if ((connection.status == "ready" || connection.background) && !inSetup) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Checkbox(connection.background, { allowed -> act { api.chatgptBackground(connection.id, allowed) } }, enabled = !busy)
                    Text(tr("Allow background work"))
                }
            }
            if (connection.status == "ready" && inSetup) {
                connection.models.forEach { model ->
                    val id = "chatgpt:${connection.id}:${model.id}"
                    TextButton(onClick = { act { api.chatgptForSetup(id); chosen = id } }, enabled = !busy && id != chosen) {
                        Text(if (id == chosen) model.name else tr("Use {name}", "name" to model.name))
                    }
                }
            }
        }
        if (plan.signingIn) {
            Hint(tr("Open the sign-in link on the computer running botdot."))
            if (link.isNotEmpty()) {
                TextButton(onClick = {
                    val share = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, link)
                    context.startActivity(Intent.createChooser(share, tr("Share sign-in link")))
                }) { Text(tr("Share sign-in link")) }
            }
            TextButton(onClick = { act { api.chatgptCancel() } }, enabled = !busy) { Text(tr("Cancel")) }
        } else {
            SecondaryButton(onClick = { act { link = api.chatgptLogin(null, false).url } }, enabled = !busy) {
                ChatgptSignInLabel()
            }
        }
        if (error.isNotEmpty()) Hint(error)
        else if (plan.signInResult in listOf("failed", "denied")) Hint(tr("ChatGPT sign-in did not finish."))
    }
}
