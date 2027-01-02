package dev.botdot.app.voice

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.net.Uri
import android.provider.Settings
import android.util.Log
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.SnackbarResult
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import dev.botdot.app.BotDotApp
import dev.botdot.app.data.I18n
import dev.botdot.app.data.Voice
import dev.botdot.app.data.VoiceBar
import dev.botdot.app.data.VoiceChat
import dev.botdot.app.data.VoiceConversation
import dev.botdot.app.data.VoiceDraft
import dev.botdot.app.data.VoiceInfo
import dev.botdot.app.data.VoiceLine
import dev.botdot.app.data.ApiException
import dev.botdot.app.data.tr
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.launch

/**
 * What the app knows of the owner's voice setup (ADR 328): their ElevenLabs key (by its last four) and the voice they
 * chose, read from botdot when the app connects and again after Settings changed them. The voice button is drawn only
 * when botdot offers voice conversations and a key is saved ([Voice.available]).
 */
class VoiceHost(private val app: BotDotApp) {
    /** Null until botdot answered; a plain Compose state, so the button appears when the key is saved. */
    var info by mutableStateOf<VoiceInfo?>(null)
        private set

    suspend fun refresh() {
        val api = app.api.value ?: run { info = null; return }
        if (!Voice.offered(app.store.version.value.value?.features)) { info = null; return }
        info = runCatching { api.voice() }.getOrNull() ?: info
    }

    /** Settings saved or removed the key, or chose a voice: [now] is what botdot answered. */
    fun changed(now: VoiceInfo) { info = now }

    /** What the owner's conversation is made of on this phone. */
    fun ports(send: suspend (String, String) -> String?): VoiceConversation.Ports {
        val api = app.api.value ?: error("not connected")
        return VoiceConversation.Ports(
            speech = { text -> api.speak(text) },
            token = { api.voiceToken() },
            mic = AndroidVoiceMic(app),
            sockets = OkHttpVoiceSockets(),
            out = MediaVoiceOut(),
            send = send,
            voice = { info?.voice?.id.orEmpty() },
            language = { I18n.language },
            log = { Log.i("botdot", it) },
        )
    }
}

/**
 * One chat's voice conversation, kept by the chat's model so that turning the phone does not end it. Everything the
 * conversation says to the owner (the microphone can't be used, speech could not be made) goes to [say], the chat's notes.
 */
class VoiceCall(
    private val app: BotDotApp,
    private val scope: CoroutineScope,
    private val chat: Flow<VoiceChat>,
    private val drafts: Flow<VoiceDraft>,
    private val lines: Flow<VoiceLine>,
    private val send: suspend (String, String) -> String?,
    private val say: (String) -> Unit,
) {
    /** The bar of the conversation that is going; null when there is none. */
    var bar by mutableStateOf<VoiceBar?>(null)
        private set
    private var conversation: VoiceConversation? = null
    private var focus: AudioFocusRequest? = null
    private var barJob: Job? = null

    val on: Boolean get() = conversation != null

    fun start() {
        scope.launch {
            // The AI notice first, before the microphone opens (AiConsent).
            try { app.aiConsent.ask() } catch (e: ApiException) { say(e.message.orEmpty()); return@launch }
            begin()
        }
    }

    private fun begin() {
        if (conversation != null) return
        val c = VoiceConversation(scope, app.voice.ports(send), chat, drafts, lines, now = { System.currentTimeMillis() })
        conversation = c
        bar = c.bar.value
        takeFocus()
        // The bar's flow never ends: its collector is cancelled when the conversation is closed. The notices end by
        // themselves once the conversation is over and its last send has (a send still on its way can say "Not sent").
        barJob = scope.launch { c.bar.collect { b -> if (conversation === c) { if (b.open) bar = b else close(c) } } }
        scope.launch { c.notices.collect { say(it) } }
        c.start()
    }

    fun mute() { conversation?.mute() }

    fun hangUp() { conversation?.let { c -> c.hangUp(); close(c) } }

    private fun close(c: VoiceConversation) {
        if (conversation !== c) return
        conversation = null
        barJob?.cancel()
        barJob = null
        bar = null
        giveFocus()
    }

    // The owner's music or podcast pauses while the conversation goes on, and carries on after it (AUDIOFOCUS_GAIN_TRANSIENT).
    private fun takeFocus() {
        val audio = app.getSystemService(Context.AUDIO_SERVICE) as AudioManager
        val request = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
            .setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build())
            .build()
        focus = request
        runCatching { audio.requestAudioFocus(request) }
    }

    private fun giveFocus() {
        val request = focus ?: return
        focus = null
        runCatching { (app.getSystemService(Context.AUDIO_SERVICE) as AudioManager).abandonAudioFocusRequest(request) }
    }
}

/** What the message box needs of a voice conversation: whether one goes, its bar, and the three taps. */
class VoiceControl(val bar: VoiceBar?, val onStart: () -> Unit, val onMute: () -> Unit, val onHangUp: () -> Unit)

/**
 * Ends the conversation when its chat leaves: the app goes to the background, or the chat is no longer drawn (a chat in
 * the Company floor's sheet is closed or replaced by another while its screen stays RESUMED, and its model, which keeps
 * the call, lives on). Turning the phone does both too, and the conversation goes on through it.
 */
@Composable
internal fun HangUpWhenLeft(hangUp: () -> Unit) {
    val context = LocalContext.current
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    val latest by rememberUpdatedState(hangUp)
    DisposableEffect(lifecycle) {
        val turning = { (context as? Activity)?.isChangingConfigurations == true }
        val watch = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_STOP && !turning()) latest()
        }
        lifecycle.addObserver(watch)
        onDispose {
            lifecycle.removeObserver(watch)
            if (!turning()) latest()
        }
    }
}

/**
 * The voice button's logic for a chat screen: null while the button is not offered (botdot has no voice conversations,
 * or no ElevenLabs key is saved). The microphone is asked for at the tap; when it is refused the owner is told where to
 * allow it (Android's settings for the app), once it is refused for good the dialog no longer comes. The conversation
 * ends when the app leaves the front: the phone does not let an app in the background listen, and a voice with nobody
 * listening would be a mistake.
 */
@Composable
fun rememberVoiceControl(call: VoiceCall, features: Collection<String>?, snack: SnackbarHostState): VoiceControl? {
    val context = LocalContext.current
    val app = context.applicationContext as BotDotApp
    val scope = rememberCoroutineScope()
    val denied = tr("Allow the microphone to talk to botdot.")
    val settings = tr("Settings")
    val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (granted) call.start() else scope.launch {
            val answer = snack.showSnackbar(denied, actionLabel = settings)
            if (answer == SnackbarResult.ActionPerformed) {
                runCatching { context.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", context.packageName, null)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
            }
        }
    }
    HangUpWhenLeft(call::hangUp)
    val offered = Voice.available(features, app.voice.info)
    return remember(offered, call.bar) {
        if (!offered) null else VoiceControl(
            bar = call.bar,
            onStart = {
                if (androidx.core.content.ContextCompat.checkSelfPermission(context, android.Manifest.permission.RECORD_AUDIO) == android.content.pm.PackageManager.PERMISSION_GRANTED) call.start()
                else ask.launch(android.Manifest.permission.RECORD_AUDIO)
            },
            onMute = { call.mute() },
            onHangUp = { call.hangUp() },
        )
    }
}
