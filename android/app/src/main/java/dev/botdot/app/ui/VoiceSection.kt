package dev.botdot.app.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import dev.botdot.app.data.Api
import dev.botdot.app.data.VoiceInfo
import dev.botdot.app.data.VoiceList
import dev.botdot.app.data.tr
import dev.botdot.app.voice.VoiceHost
import kotlinx.coroutines.launch

/**
 * Settings → Voice conversation (ADR 328, #2092): the owner's ElevenLabs key, saved and removed here and shown by its last
 * four, and the voice a conversation speaks with. Drawn as the web page draws it (public/voice-card.js). Shown only from a
 * botdot whose features have `voice-conversation`. What it saves is told to [host], so that the voice button comes and goes
 * with the key.
 */
@Composable
fun VoiceSection(api: Api, host: VoiceHost, tell: (String) -> Unit, saved: () -> Unit) {
    val p = LocalPaper.current
    val scope = rememberCoroutineScope()
    var info by remember { mutableStateOf<VoiceInfo?>(null) }
    var voices by remember { mutableStateOf<VoiceList?>(null) }
    var voicesError by remember { mutableStateOf<String?>(null) }
    var key by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var askRemove by remember { mutableStateOf(false) }
    LaunchedEffect(api) { runCatching { api.voice() }.onSuccess { info = it }.onError { tell(it.message ?: tr("Couldn't load")) } }
    val now = info ?: return
    // The account's voices, once there is a key to ask with.
    LaunchedEffect(now.key != null) {
        voices = null
        voicesError = null
        if (now.key != null) runCatching { api.voices() }.onSuccess { voices = it }.onError { voicesError = it.message ?: tr("Couldn't load") }
    }

    FoldSection(tr("Voice conversation"), now.key?.let { tr("ElevenLabs key {key}", "key" to it) }) {
        if (now.key == null) {
            Field(key, { key = it.trim() }, label = { Text(tr("ElevenLabs API key")) }, singleLine = true, visualTransformation = PasswordVisualTransformation(),
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password, autoCorrectEnabled = false), modifier = Modifier.fillMaxWidth())
            Button(
                enabled = key.isNotBlank() && !busy,
                onClick = {
                    busy = true
                    scope.launch {
                        // ElevenLabs checks it first; why it was refused comes back in the error.
                        runCatching { api.saveVoiceKey(key) }.onSuccess { info = it; host.changed(it); key = ""; tell(tr("Voice key saved")) }.onError { tell(it.message ?: tr("Couldn't save")) }
                        busy = false
                    }
                },
                colors = ButtonDefaults.buttonColors(containerColor = p.ink, contentColor = p.inkText),
            ) { Text(if (busy) tr("Checking…") else tr("Save")) }
        } else {
            Hint(tr("ElevenLabs key {key}", "key" to now.key.orEmpty()))
            val list = voices
            if (list != null) Choice(tr("Voice"), list.voice?.id.orEmpty(), listOf("" to tr("Default voice")) + list.voices.map { it.id to it.name }) { to ->
                scope.launch {
                    runCatching { api.chooseVoice(to) }.onSuccess { info = it; host.changed(it); voices = list.copy(voice = it.voice); saved() }.onError { tell(it.message ?: tr("Couldn't save")) }
                }
            } else Hint(voicesError ?: tr("Checking…"))
            Row(horizontalArrangement = Arrangement.spacedBy(Space.s12)) {
                TextButton(onClick = { askRemove = true }) { Text(tr("Remove the key"), color = p.err) }
            }
        }
    }

    if (askRemove) AlertDialog(
        onDismissRequest = { askRemove = false },
        title = { Text(tr("Remove the ElevenLabs key? Voice conversations stop until you save a key again.")) },
        confirmButton = {
            TextButton(onClick = {
                askRemove = false
                scope.launch { runCatching { api.removeVoiceKey() }.onSuccess { info = it; host.changed(it); tell(tr("Voice key removed")) }.onError { tell(it.message ?: tr("Couldn't remove it")) } }
            }) { Text(tr("Remove"), color = p.err) }
        },
        dismissButton = { TextButton(onClick = { askRemove = false }) { Text(tr("Cancel"), color = p.text) } },
    )
}
