package dev.botdot.app.ui

import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Checkbox
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.input.KeyboardType
import dev.botdot.app.R
import dev.botdot.app.data.Api
import dev.botdot.app.data.ChatgptCatcher
import dev.botdot.app.data.ChatgptPlan
import dev.botdot.app.data.tr
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.net.ServerSocket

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
    var address by remember(api) { mutableStateOf("") }
    var busy by remember(api) { mutableStateOf(false) }
    var error by remember(api) { mutableStateOf("") }
    var chosen by remember(api) { mutableStateOf("") }
    var manual by remember(api) { mutableStateOf(false) }
    var catcher by remember(api) { mutableStateOf<Job?>(null) }
    // The phone answers the redirect of a sign-in on a server that is not here (ADR 346): one request on its own loopback
    // address, only while the sign-in waits, and what the page says is what the server says.
    fun catchRedirect(server: ServerSocket) {
        catcher?.cancel()
        val words = ChatgptCatcher.Words(
            tr("ChatGPT sign-in did not finish. Go back to botdot and start again."),
            tr("This is not the answer of ChatGPT that botdot waits for. Go back to botdot and start again."),
            tr("Return to botdot"),
        )
        catcher = scope.launch {
            try {
                ChatgptCatcher.run(server, ChatgptCatcher.ATTEMPT_MS, words) { address ->
                    try {
                        val result = api.chatgptPaste(address)
                        ChatgptCatcher.reply(result, tr("Signed in. You can close this tab and go back to botdot."), words.notDone)
                    } catch (e: CancellationException) {
                        throw e
                    } catch (e: Exception) {
                        ChatgptCatcher.Reply(false, e.message ?: words.notDone)
                    }
                }
            } finally {
                // Whatever ended the listening, the page must not go on waiting for it: it asks for the pasted address.
                withContext(NonCancellable) { try { api.chatgptCatching(false) } catch (_: Exception) { /* none to tell */ } }
            }
        }
    }
    DisposableEffect(api) { onDispose { catcher?.cancel() } }
    // The listener lives only while a pasted-back sign-in waits: pasted by hand, cancelled, expired or finished elsewhere
    // frees the port at once, and an attempt that follows is not told by the old listener that nothing listens.
    LaunchedEffect(api, plan.signingIn, plan.pasteBack) { if (!ChatgptCatcher.pending(plan)) catcher?.cancel() }
    fun act(block: suspend () -> Unit) {
        busy = true
        error = ""
        scope.launch {
            try {
                block()
                plan = api.chatgptPlan()
                if (!plan.signingIn) { link = ""; address = ""; manual = false; onChanged() }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                error = e.message ?: tr("Connection needs a check")
            } finally { busy = false }
        }
    }
    // A sign-in begun on this phone: the port is taken before the server is asked, so the server is told the truth.
    suspend fun login(id: String?, consent: Boolean) {
        val server = ChatgptCatcher.bind()
        val started = try { api.chatgptLogin(id, consent, catching = server != null) } catch (e: Exception) { server?.close(); throw e }
        link = started.url
        manual = false
        if (server != null && started.paste) catchRedirect(server) else server?.close()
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
                    TextButton(onClick = { act { login(connection.id, connection.status == "consent_required") } }, enabled = !busy) {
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
            if (plan.pasteBack && plan.catching && !manual) {
                // This phone, or an app of the owner's, answers the redirect: nothing to paste.
                Hint(tr("Waiting for ChatGPT sign-in"))
                if (link.isNotEmpty()) {
                    SecondaryButton(onClick = { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(link))) }) { Text(tr("Open the sign-in page")) }
                }
                TextButton(onClick = { manual = true }) { Text(tr("Paste the address instead")) }
            } else if (plan.pasteBack) {
                // The server is not the browser's computer, and the phone could not answer the redirect: sign in on this
                // phone, then paste back the address its browser is left on.
                Hint(tr("After you approve, your browser shows a page that does not load. Copy its address and paste it here."))
                if (link.isNotEmpty()) {
                    SecondaryButton(onClick = { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(link))) }) { Text(tr("Open the sign-in page")) }
                }
                Field(address, { address = it.trim() }, label = { Text(tr("Paste the address from your browser's address bar")) }, singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri, autoCorrectEnabled = false), modifier = Modifier.fillMaxWidth())
                TextButton(onClick = { act { api.chatgptPaste(address) } }, enabled = address.isNotBlank() && !busy) { Text(tr("Finish sign-in")) }
            } else {
                Hint(tr("Open the sign-in link on the computer running botdot."))
                if (link.isNotEmpty()) {
                    TextButton(onClick = {
                        val share = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, link)
                        context.startActivity(Intent.createChooser(share, tr("Share sign-in link")))
                    }) { Text(tr("Share sign-in link")) }
                }
            }
            TextButton(onClick = { catcher?.cancel(); act { api.chatgptCancel() } }, enabled = !busy) { Text(tr("Cancel")) }
        } else {
            SecondaryButton(onClick = { act { login(null, false) } }, enabled = !busy) {
                ChatgptSignInLabel()
            }
        }
        if (error.isNotEmpty()) Hint(error)
        else if (plan.signInResult in listOf("failed", "denied")) Hint(tr("ChatGPT sign-in did not finish."))
    }
}
