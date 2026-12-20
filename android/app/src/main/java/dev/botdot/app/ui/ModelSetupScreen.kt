package dev.botdot.app.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import android.content.Intent
import android.net.Uri
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import dev.botdot.app.data.Api
import dev.botdot.app.data.ChiefName
import dev.botdot.app.data.GoogleSignIn
import dev.botdot.app.data.ModelApiKey
import dev.botdot.app.data.ModelKeyConnection
import dev.botdot.app.data.SetupInfo
import dev.botdot.app.data.VibePlan
import dev.botdot.app.data.followVibeSignIn
import dev.botdot.app.data.tr
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ModelSetupScreen(api: Api, allowsCustomChat: Boolean, onSettings: () -> Unit, onDone: () -> Unit) {
    val p = LocalPaper.current
    val scope = rememberCoroutineScope()
    var setup by remember(api) { mutableStateOf<SetupInfo?>(null) }
    var error by remember(api) { mutableStateOf("") }
    var finishing by remember(api) { mutableStateOf(false) }
    var name by remember(api) { mutableStateOf("") }
    suspend fun load() {
        try { setup = api.setup(); error = "" }
        catch (e: CancellationException) { throw e }
        catch (e: Exception) { error = e.message ?: tr("Couldn't load") }
    }
    LaunchedEffect(api) {
        load()
        if (setup?.let { it.savedTimezone == null } == true) {
            try { api.deviceTimezone(java.util.TimeZone.getDefault().id) }
            catch (e: CancellationException) { throw e }
            catch (_: Exception) { /* Setup can continue with the server's time zone. */ }
        }
    }
    val scroll = rememberScrollState()
    LaunchedEffect(setup?.canFinishModelSetup) {
        if (setup?.canFinishModelSetup == true) scroll.scrollTo(0)
    }
    Scaffold(containerColor = p.bg, topBar = { TopAppBar(title = { Text(tr("Setup")) }) }) { pad ->
        Column(Modifier.padding(pad).fillMaxSize().imePadding().verticalScroll(scroll).padding(Space.s16),
            verticalArrangement = Arrangement.spacedBy(Space.s16)) {
            val info = setup
            val connected = info?.canFinishModelSetup == true
            val asksName = info != null && !info.done && !info.chiefNameAsked
            val finishSetup: @Composable () -> Unit = {
                if (asksName) Field(name, { name = it.take(ChiefName.MAX) },
                    label = { Text(tr("Chief of Staff name (optional)")) }, placeholder = { Text(ChiefName.role) },
                    singleLine = true, modifier = Modifier.fillMaxWidth())
                Button(modifier = Modifier.fillMaxWidth(), enabled = connected && !finishing,
                    colors = ButtonDefaults.buttonColors(containerColor = p.ink, contentColor = p.inkText),
                    onClick = {
                        if (info?.done == true) { onDone(); return@Button }
                        finishing = true
                        scope.launch {
                            try { api.finishSetup(name.takeIf { asksName }); onDone() }
                            catch (e: CancellationException) { throw e }
                            catch (e: Exception) { error = e.message ?: tr("Couldn't save") }
                            finally { finishing = false }
                        }
                    }) { Text(if (info?.done == true) tr("Back to your bots") else tr("Meet your Chief of Staff")) }
            }
            if (error.isNotBlank()) {
                Text(error, color = p.warnText, modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite })
                if (setup == null) TextButton(onClick = { scope.launch { load() } }) { Text(tr("Try again")) }
            }
            if (info != null) {
                Text(if (connected) tr("Model connected") else tr("Choose one model connection"), color = p.text,
                    style = MaterialTheme.typography.titleMedium, modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite })
                if (connected) finishSetup()
                ModelConnections(api, info, allowsCustomChat, onSettings) { scope.launch { load() } }
                if (!connected) finishSetup()
            }
        }
    }
}

/** Only unused connections fold away. A failed check or a sign-in in progress still needs its controls. */
@Composable
private fun ModelConnections(api: Api, info: SetupInfo, allowsCustomChat: Boolean, onSettings: () -> Unit, reload: () -> Unit) {
    val p = LocalPaper.current
    val main = mutableListOf<@Composable () -> Unit>()
    val other = mutableListOf<@Composable () -> Unit>()
    fun choice(unused: Boolean, content: @Composable () -> Unit) {
        if (info.canFinishModelSetup && unused) other.add(content) else main.add(content)
    }
    fun keyChoice(provider: ModelKeyConnection, title: String, key: ModelApiKey?) {
        if (key == null) return
        val unused = key.status == "disconnected"
        choice(unused) {
            FoldSection(title, startOpen = true) {
                if (!unused) Hint(key.label)
                ModelApiKeyControls(api, provider, key) { reload() }
            }
        }
    }
    keyChoice(ModelKeyConnection.OpenAI, tr("OpenAI project key"), info.openaiProjectKey)
    info.chatgpt?.let { plan ->
        choice(plan.connections.isEmpty() && !plan.signingIn && plan.signInResult !in listOf("denied", "failed")) {
            ChatgptControls(api, plan, inSetup = true, onChanged = reload)
        }
    }
    info.vibePlan?.let { plan ->
        choice(plan.unused) {
            FoldSection("Mistral Vibe", startOpen = true) {
                if (plan.status == "ready") Hint(plan.label)
                VibePlanControls(api, plan) { reload() }
            }
        }
    }
    keyChoice(ModelKeyConnection.Mistral, "Mistral", info.mistralApiKey)
    val google = info.agyGoogle
    if (google != null && google.available) {
        choice(google.status == "disconnected" && google.signIn == null) {
            FoldSection("Google", startOpen = true) {
                if (google.status != "disconnected") Hint(google.label)
                GoogleSignInControls(api, google) { reload() }
            }
        }
    }
    info.customResponses?.let { connections ->
        choice(connections.isEmpty()) {
            FoldSection(customConnectionsTitle(allowsCustomChat), startOpen = true) {
                CustomResponsesControls(api, connections, allowsCustomChat) { reload() }
            }
        }
    }
    val claude = info.claude
    if (claude.installed) {
        choice(!claude.loggedIn && claude.error.isNullOrBlank() && claude.apiKey == null && claude.savedProviders.isEmpty()) {
            claude.error?.let { Text(it, color = p.warnText) }
            SecondaryButton(onClick = onSettings) { Text(tr("Claude settings"), color = p.text) }
        }
    }
    main.forEach { it() }
    if (other.isNotEmpty()) FoldSection(tr("Other connections")) { other.forEach { it() } }
    if (google?.available == false || !claude.installed) {
        FoldSection(tr("Unavailable connections")) {
            if (google?.available == false) {
                Text("Google", color = p.text)
                Hint(google.reason)
            }
            if (!claude.installed) Hint(tr("Claude Code isn't installed on this machine."))
        }
    }
}

@Composable
fun ModelApiKeyControls(api: Api, provider: ModelKeyConnection, connection: ModelApiKey, onChanged: suspend (ModelApiKey) -> Unit) {
    val p = LocalPaper.current
    val scope = rememberCoroutineScope()
    var value by remember(api, provider) { mutableStateOf("") }
    var editing by remember(api, provider) { mutableStateOf(false) }
    var removing by remember(api, provider) { mutableStateOf(false) }
    var busy by remember(api, provider) { mutableStateOf(false) }
    var error by remember(api, provider) { mutableStateOf("") }
    fun change(refreshOnError: Boolean = false, action: suspend () -> ModelApiKey) {
        busy = true
        error = ""
        scope.launch {
            try {
                val updated = action()
                editing = false
                onChanged(updated)
            } catch (e: CancellationException) { throw e }
            catch (e: Exception) {
                error = e.message ?: tr("Couldn't change it")
                if (refreshOnError) runCatching { api.modelApiKey(provider) }.getOrNull()?.let { onChanged(it) }
            } finally { busy = false }
        }
    }
    if (editing) {
        Field(value, { value = it }, label = { Text(tr("API key")) }, singleLine = true, enabled = !busy,
            modifier = Modifier.fillMaxWidth(), visualTransformation = PasswordVisualTransformation(),
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password, autoCorrectEnabled = false))
        Row(horizontalArrangement = Arrangement.spacedBy(Space.s8)) {
            TextButton(onClick = { editing = false; value = ""; error = "" }, enabled = !busy) { Text(tr("Cancel"), color = p.text) }
            Button(onClick = { val key = value; value = ""; change { api.saveModelApiKey(provider, key) } }, enabled = !busy && value.isNotBlank(),
                colors = ButtonDefaults.buttonColors(containerColor = p.ink, contentColor = p.inkText)) { Text(tr("Verify and save")) }
        }
    } else {
        TextButton(onClick = { editing = true; error = "" }, enabled = !busy) { Text(if (connection.key != null) tr("Replace key") else if (provider == ModelKeyConnection.Mistral) tr("Connect {app}", "app" to "Mistral") else tr("Connect OpenAI"), color = p.text) }
        if (connection.key != null) {
            TextButton(onClick = { change(refreshOnError = true) { api.verifyModelApiKey(provider) } }, enabled = !busy) { Text(tr("Verify key"), color = p.text) }
            TextButton(onClick = { removing = true }, enabled = !busy) { Text(tr("Remove key"), color = p.text) }
        }
    }
    if (busy) Hint(tr("Checking…"))
    if (error.isNotBlank()) Text(error, color = p.warnText, style = MaterialTheme.typography.bodyMedium,
        modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite })
    if (removing) AlertDialog(onDismissRequest = { removing = false }, title = { Text(tr("Remove key")) },
        text = { Text(tr("Work on this key will wait until you connect a key or choose another model.")) },
        confirmButton = { TextButton(onClick = { removing = false; change { api.removeModelApiKey(provider) } }) { Text(tr("Remove"), color = p.warnText) } },
        dismissButton = { TextButton(onClick = { removing = false }) { Text(tr("Cancel"), color = p.text) } })
}

/** The Google sign-in of the Antigravity CLI (ADR 356): Google's link opens in the browser, and the code it gives is pasted back here. */
@Composable
fun GoogleSignInControls(api: Api, connection: GoogleSignIn, onChanged: suspend (GoogleSignIn) -> Unit) {
    val p = LocalPaper.current
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    var code by remember(api) { mutableStateOf("") }
    var signingOut by remember(api) { mutableStateOf(false) }
    var busy by remember(api) { mutableStateOf(false) }
    var error by remember(api) { mutableStateOf("") }
    fun change(refreshOnError: Boolean = false, action: suspend () -> GoogleSignIn) {
        busy = true
        error = ""
        scope.launch {
            try { onChanged(action()) }
            catch (e: CancellationException) { throw e }
            catch (e: Exception) {
                error = e.message ?: tr("Couldn't change it")
                if (refreshOnError || connection.signIn != null) runCatching { api.googleSignIn() }.getOrNull()?.let { onChanged(it) }
            } finally { busy = false }
        }
    }
    // Where Google's CLI can't run (ADR 359): the server's reason, and nothing to start.
    if (!connection.available) { Hint(connection.reason); return }
    val link = connection.signIn?.link
    if (link != null) {
        SecondaryButton(onClick = { runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(link))) } }) { Text(tr("Open Google's sign-in page")) }
        Hint(tr("Sign in and allow access. Google then shows a code, or a page that does not load. Copy the code or the address of that page."))
        Hint(tr("Come back here and paste it."))
        Field(code, { code = it }, label = { Text(tr("The code or the page address")) }, singleLine = true, enabled = !busy,
            modifier = Modifier.fillMaxWidth(), keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri, autoCorrectEnabled = false))
        Row(horizontalArrangement = Arrangement.spacedBy(Space.s8)) {
            TextButton(onClick = { code = ""; change { api.googleCancel() } }, enabled = !busy) { Text(tr("Cancel"), color = p.text) }
            Button(onClick = { val text = code; code = ""; change { api.googlePaste(text) } }, enabled = !busy && code.isNotBlank(),
                colors = ButtonDefaults.buttonColors(containerColor = p.ink, contentColor = p.inkText)) { Text(tr("Finish sign-in")) }
        }
    } else {
        val made = connection.status != "disconnected"
        TextButton(onClick = { change { api.googleStart() } }, enabled = !busy) { Text(if (made) tr("Sign in again") else tr("Sign in with Google"), color = p.text) }
        if (connection.status == "ready" || connection.status == "limited") {
            TextButton(onClick = { change(refreshOnError = true) { api.googleCheck() } }, enabled = !busy) { Text(tr("Check connection"), color = p.text) }
        }
        if (made) TextButton(onClick = { signingOut = true }, enabled = !busy) { Text(tr("Sign out"), color = p.text) }
    }
    if (busy) Hint(tr("Checking…"))
    if (error.isNotBlank()) Text(error, color = p.warnText, style = MaterialTheme.typography.bodyMedium,
        modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite })
    if (signingOut) AlertDialog(onDismissRequest = { signingOut = false }, title = { Text(tr("Sign out")) },
        text = { Text(tr("Work on Google models will wait until you sign in again or choose another model.")) },
        confirmButton = { TextButton(onClick = { signingOut = false; change { api.googleSignOut() } }) { Text(tr("Sign out"), color = p.warnText) } },
        dismissButton = { TextButton(onClick = { signingOut = false }) { Text(tr("Cancel"), color = p.text) } })
}

@Composable
fun VibePlanControls(api: Api, connection: VibePlan, onChanged: suspend (VibePlan) -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val p = LocalPaper.current
    var plan by remember(api, connection) { mutableStateOf(connection) }
    var busy by remember(api) { mutableStateOf(false) }
    var signingOut by remember(api) { mutableStateOf(false) }
    var error by remember(api) { mutableStateOf("") }
    fun open(url: String) {
        runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))) }
    }
    fun change(launch: Boolean = false, action: suspend () -> VibePlan) {
        busy = true
        error = ""
        scope.launch {
            try {
                plan = action()
                if (launch) plan.login?.url?.let { open(it) }
                onChanged(plan)
            } catch (e: CancellationException) { throw e }
            catch (e: Exception) { error = e.message ?: tr("Couldn't change it") }
            finally { busy = false }
        }
    }
    LaunchedEffect(api, plan.login != null, busy) {
        if (!busy && plan.login != null) api.followVibeSignIn({ error = it }) { next ->
            if (busy) return@followVibeSignIn false
            error = ""
            plan = next
            if (next.login == null) onChanged(next)
            true
        }
    }
    val login = plan.login
    if (login != null) {
        if (login.checking) Hint(tr("Checking…")) else {
            login.url?.let { url -> SecondaryButton(onClick = { open(url) }) { Text(tr("Open the sign-in page")) } }
            login.code?.let { Text(it, style = MaterialTheme.typography.titleMedium) }
            Hint(tr("Waiting for sign-in"))
        }
        TextButton(onClick = { change { api.vibeCancel() } }, enabled = !busy) { Text(tr("Cancel"), color = p.text) }
    } else {
        val ready = plan.status == "ready"
        TextButton(onClick = { change(launch = true) { api.vibeStart() } }, enabled = !busy) {
            Text(if (ready) tr("Sign in again") else tr("Sign in with Mistral"), color = p.text)
        }
        if (ready) TextButton(onClick = { signingOut = true }, enabled = !busy) { Text(tr("Sign out"), color = p.text) }
    }
    if (busy) Hint(tr("Checking…"))
    val message = error.ifBlank { plan.error.orEmpty() }
    if (message.isNotBlank()) Text(message, color = p.warnText, modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite })
    if (signingOut) AlertDialog(onDismissRequest = { signingOut = false }, title = { Text(tr("Sign out")) },
        text = { Text(tr("Work on Mistral Vibe will wait until you sign in again or choose another model.")) },
        confirmButton = { TextButton(onClick = { signingOut = false; change { api.vibeSignOut() } }) { Text(tr("Sign out"), color = p.warnText) } },
        dismissButton = { TextButton(onClick = { signingOut = false }) { Text(tr("Cancel"), color = p.text) } })
}
