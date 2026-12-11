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
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import dev.botdot.app.data.Api
import dev.botdot.app.data.ChiefName
import dev.botdot.app.data.ModelApiKey
import dev.botdot.app.data.ModelKeyConnection
import dev.botdot.app.data.SetupInfo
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
    Scaffold(containerColor = p.bg, topBar = { TopAppBar(title = { Text(tr("Setup")) }) }) { pad ->
        Column(Modifier.padding(pad).fillMaxSize().imePadding().verticalScroll(rememberScrollState()).padding(Space.s16),
            verticalArrangement = Arrangement.spacedBy(Space.s16)) {
            setup?.openaiProjectKey?.let { key ->
                FoldSection(tr("OpenAI project key"), key.label, startOpen = true) {
                    ModelApiKeyControls(api, ModelKeyConnection.OpenAI, key) { updated ->
                        setup = setup?.copy(openaiProjectKey = updated)
                        load()
                    }
                }
            }
            setup?.chatgpt?.let { plan ->
                ChatgptControls(api, plan, inSetup = true, onChanged = { scope.launch { load() } })
            }
            setup?.mistralApiKey?.let { key ->
                FoldSection("Mistral", key.label, startOpen = true) {
                    ModelApiKeyControls(api, ModelKeyConnection.Mistral, key) { updated ->
                        setup = setup?.copy(mistralApiKey = updated)
                        load()
                    }
                }
            }
            setup?.customResponses?.let { connections ->
                FoldSection(customConnectionsTitle(allowsCustomChat), startOpen = true) {
                    CustomResponsesControls(api, connections, allowsCustomChat) { updated ->
                        setup = setup?.copy(customResponses = updated)
                        load()
                    }
                }
            }
            SecondaryButton(onClick = onSettings) { Text(tr("Claude settings"), color = p.text) }
            val asksName = setup?.chiefNameAsked == false
            if (asksName) Field(name, { name = it.take(ChiefName.MAX) }, label = { Text(ChiefName.question) },
                placeholder = { Text(ChiefName.role) }, singleLine = true, modifier = Modifier.fillMaxWidth())
            if (error.isNotBlank()) {
                Text(error, color = p.warnText, modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite })
                if (setup == null) TextButton(onClick = { scope.launch { load() } }) { Text(tr("Try again")) }
            }
            Button(enabled = setup?.canFinishModelSetup == true && !finishing,
                colors = ButtonDefaults.buttonColors(containerColor = p.ink, contentColor = p.inkText),
                onClick = {
                    finishing = true
                    scope.launch {
                        try { api.finishSetup(name.takeIf { asksName }); onDone() }
                        catch (e: CancellationException) { throw e }
                        catch (e: Exception) { error = e.message ?: tr("Couldn't save") }
                        finally { finishing = false }
                    }
                }) { Text(tr("Meet your Chief of Staff")) }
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
