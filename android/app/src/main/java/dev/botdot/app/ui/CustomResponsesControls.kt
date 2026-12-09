package dev.botdot.app.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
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
import dev.botdot.app.data.CustomResponsesConnection
import dev.botdot.app.data.ProviderModel
import dev.botdot.app.data.tr
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun CustomResponsesControls(
    api: Api,
    connections: List<CustomResponsesConnection>,
    onChanged: suspend (List<CustomResponsesConnection>) -> Unit,
) {
    val p = LocalPaper.current
    val scope = rememberCoroutineScope()
    var editing by remember(api) { mutableStateOf<String?>(null) }
    var removing by remember(api) { mutableStateOf<CustomResponsesConnection?>(null) }
    var busy by remember(api) { mutableStateOf(false) }
    var error by remember(api) { mutableStateOf("") }

    for (entry in connections) {
        Column {
            Text(entry.name, color = p.text)
            Hint(entry.model)
            when (entry.status) {
                "invalid" -> Hint(tr("Not connected"))
                "limited" -> Hint(tr("On hold"))
            }
            if (editing == entry.id) CustomResponsesForm(api, entry, onCancel = { editing = null }, onSaved = { updated ->
                editing = null
                onChanged(updated)
            }) else FlowRow(horizontalArrangement = Arrangement.spacedBy(Space.s8)) {
                TextButton(onClick = { error = ""; editing = entry.id }, enabled = editing == null && !busy) {
                    Text(if (entry.status == "invalid") tr("Reconnect") else tr("Edit"), color = p.text)
                }
                TextButton(onClick = { removing = entry }, enabled = editing == null && !busy) { Text(tr("Remove"), color = p.text) }
            }
        }
    }
    when (editing) {
        null -> SecondaryButton(enabled = !busy, onClick = { error = ""; editing = "" }) { Text(tr("Add connection"), color = p.text) }
        "" -> CustomResponsesForm(api, null, onCancel = { editing = null }, onSaved = { updated ->
            editing = null
            onChanged(updated)
        })
    }
    if (busy) Hint(tr("Checking…"))
    if (error.isNotBlank()) Text(error, color = p.warnText, modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite })
    removing?.let { entry ->
        AlertDialog(onDismissRequest = { removing = null }, title = { Text(entry.name) },
            text = { Text(tr("Work on this connection will wait until you choose another model.")) },
            confirmButton = {
                TextButton(onClick = {
                    removing = null
                    busy = true
                    error = ""
                    scope.launch {
                        try { onChanged(api.removeCustomResponses(entry.id)) }
                        catch (e: CancellationException) { throw e }
                        catch (e: Exception) { error = e.message ?: tr("Couldn't change it") }
                        finally { busy = false }
                    }
                }) { Text(tr("Remove"), color = p.warnText) }
            },
            dismissButton = { TextButton(onClick = { removing = null }) { Text(tr("Cancel"), color = p.text) } })
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun CustomResponsesForm(
    api: Api,
    entry: CustomResponsesConnection?,
    onCancel: () -> Unit,
    onSaved: suspend (List<CustomResponsesConnection>) -> Unit,
) {
    val p = LocalPaper.current
    val scope = rememberCoroutineScope()
    var name by remember(entry?.id) { mutableStateOf(entry?.name.orEmpty()) }
    var url by remember(entry?.id) { mutableStateOf(entry?.baseUrl.orEmpty()) }
    var model by remember(entry?.id) { mutableStateOf(entry?.model.orEmpty()) }
    var key by remember(entry?.id) { mutableStateOf("") }
    var clearKey by remember(entry?.id) { mutableStateOf(false) }
    var choices by remember(entry?.id) { mutableStateOf(emptyList<String>()) }
    var working by remember(entry?.id) { mutableStateOf("") }
    var error by remember(entry?.id) { mutableStateOf("") }
    var noModels by remember(entry?.id) { mutableStateOf(false) }
    val idle = working.isEmpty()
    val addressKeyboard = KeyboardOptions(keyboardType = KeyboardType.Uri, autoCorrectEnabled = false)

    fun enteredKey() = if (clearKey) "" else key.takeIf { it.isNotEmpty() }
    fun resetModels() { choices = emptyList(); noModels = false }
    fun change(status: String, action: suspend () -> Unit) {
        working = status
        error = ""
        scope.launch {
            try { action() }
            catch (e: CancellationException) { throw e }
            catch (e: Exception) { error = e.message ?: tr("Couldn't change it") }
            finally { working = "" }
        }
    }

    Column(verticalArrangement = Arrangement.spacedBy(Space.s8)) {
        Field(name, { name = it.take(60) }, label = { Text(tr("Name")) }, modifier = Modifier.fillMaxWidth(), singleLine = true, enabled = idle)
        Field(url, { url = it.take(2000); resetModels() }, label = { Text(tr("Base URL")) }, modifier = Modifier.fillMaxWidth(),
            singleLine = true, enabled = idle, keyboardOptions = addressKeyboard)
        Field(key, { key = it.take(4096); resetModels() }, label = { Text(tr("API key (optional)")) }, modifier = Modifier.fillMaxWidth(),
            singleLine = true, enabled = idle && !clearKey, visualTransformation = PasswordVisualTransformation(),
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password, autoCorrectEnabled = false))
        if (entry?.hasKey == true) SwitchRow(tr("Remove key"), checked = clearKey, enabled = idle) { clearKey = it; resetModels() }
        Field(model, { model = it.take(256) }, label = { Text(tr("Model ID")) }, modifier = Modifier.fillMaxWidth(),
            singleLine = true, enabled = idle, keyboardOptions = addressKeyboard)
        TextButton(onClick = {
            resetModels()
            change(tr("Loading models…")) {
                choices = api.discoverResponsesModels(entry?.id, url, enteredKey())
                noModels = choices.isEmpty()
            }
        }, enabled = idle && url.isNotBlank()) { Text(tr("Load models"), color = p.text) }
        if (choices.isNotEmpty() && idle) ModelOptions(choices.map { ProviderModel(it, it) }, model, searchFrom = 8) { model = it; resetModels() }
        if (noModels) Hint(tr("No model list. Enter a model ID."))
        FlowRow(horizontalArrangement = Arrangement.spacedBy(Space.s8)) {
            TextButton(onClick = onCancel, enabled = idle) { Text(tr("Cancel"), color = p.text) }
            Button(onClick = {
                val secret = enteredKey()
                key = ""
                change(tr("Checking…")) { onSaved(api.saveCustomResponses(entry?.id, name, url, model, secret)) }
            }, enabled = idle && name.isNotBlank() && url.isNotBlank() && model.isNotBlank(),
                colors = ButtonDefaults.buttonColors(containerColor = p.ink, contentColor = p.inkText)) { Text(tr("Verify and save")) }
        }
        if (!idle) Text(working, color = p.muted, modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite })
        if (error.isNotBlank()) Text(error, color = p.warnText, modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite })
    }
}
