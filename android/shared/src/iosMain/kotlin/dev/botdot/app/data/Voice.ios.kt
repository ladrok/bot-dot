package dev.botdot.app.data

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import platform.Foundation.NSData

/**
 * The iPhone's microphone as the app drives it (AVAudioEngine): 16 kHz mono 16-bit PCM in pieces of about 100 ms, as
 * [VoiceMic] takes them, handed over as NSData.
 */
interface PhoneMic {
    /** Starts recording; [onPcm] gets each piece, on any thread. False when the microphone can't be used. */
    fun start(onPcm: (NSData) -> Unit): Boolean
    fun stop()
}

/** Plays the speech botdot makes (mp3) as the app does it (AVAudioPlayer): [VoiceOut]'s calls, with the audio as NSData. */
interface PhoneSpeaker {
    fun play(audio: NSData, started: () -> Unit, done: () -> Unit)
    fun pause()
    fun resume()
    fun stop()
}

private class MicOfPhone(private val mic: PhoneMic) : VoiceMic {
    override val refused: String get() = tr("Can't use the microphone. Allow it for botdot in the iPhone's Settings.")
    override fun start(onPcm: (ByteArray) -> Unit) { if (!mic.start { onPcm(bytesOf(it)) }) throw VoiceMic.Unavailable() }
    override fun stop() = mic.stop()
}

private class SpeakerOfPhone(private val speaker: PhoneSpeaker) : VoiceOut {
    override fun play(audio: ByteArray, started: () -> Unit, done: () -> Unit) = speaker.play(dataOf(audio), started, done)
    override fun pause() = speaker.pause()
    override fun resume() = speaker.resume()
    override fun stop() = speaker.stop()
}

/**
 * What the iPhone knows of the owner's voice setup (ADR 328, Android's VoiceHost): their ElevenLabs key by its last four
 * and the voice they chose, read when the app comes to front and again after Settings → Voice conversation changed them,
 * which it does through here. The voice button is drawn only when botdot offers voice conversations and a key is saved.
 */
class VoiceSetup internal constructor(private val scope: CoroutineScope, private val api: Api, private val store: Store) {
    private val _info = MutableStateFlow<VoiceInfo?>(null)
    /** Null until botdot answered, and while it offers no voice conversations. */
    val info: StateFlow<VoiceInfo?> = _info

    /** Calls [onChange] with the setup now and after every change, on the main thread. */
    fun watch(onChange: (VoiceInfo?) -> Unit): Job = scope.launch { _info.collect { onChange(it) } }

    /** Settings shows Voice conversation: botdot offers it ([Voice.offered]). */
    fun offered(): Boolean = Voice.offered(store.version.value.value?.features)

    /** Calls [onChange] with whether botdot offers voice conversations, now and when its features change (they come after Settings opens). */
    fun watchOffered(onChange: (Boolean) -> Unit): Job =
        scope.launch { store.version.value.map { Voice.offered(it?.features) }.distinctUntilChanged().collect { onChange(it) } }

    /** The voice button is drawn ([Voice.available]). */
    fun available(): Boolean = Voice.available(store.version.value.value?.features, _info.value)

    /** Read again from botdot; a read that fails keeps what was known. */
    @Throws(Exception::class)
    suspend fun refresh() {
        if (!offered()) { _info.value = null; return }
        _info.value = try { api.voice() } catch (e: CancellationException) { throw e } catch (e: Exception) { _info.value }
    }

    /** Settings → Voice conversation: the key by its last four and the voice. A failure throws its sentence. */
    @Throws(Exception::class)
    suspend fun load(): VoiceInfo = api.voice().also { _info.value = it }

    /** The account's voices and the one chosen, once a key is saved. */
    @Throws(Exception::class)
    suspend fun voices(): VoiceList = api.voices()

    /** Saves the key once ElevenLabs accepted it; why it was refused is the error's sentence. */
    @Throws(Exception::class)
    suspend fun saveKey(key: String): VoiceInfo = api.saveVoiceKey(key.trim()).also { _info.value = it }

    @Throws(Exception::class)
    suspend fun removeKey(): VoiceInfo = api.removeVoiceKey().also { _info.value = it }

    /** The voice a conversation speaks with, by its id ("": the default). */
    @Throws(Exception::class)
    suspend fun choose(id: String): VoiceInfo = api.chooseVoice(id).also { _info.value = it }

    /** What a conversation on this phone is made of, with the platform's pieces the app gives. */
    internal fun ports(mic: PhoneMic, sockets: VoiceSockets, speaker: PhoneSpeaker, send: suspend (String, String) -> String?) = VoiceConversation.Ports(
        speech = { text -> api.speak(text) },
        token = { api.voiceToken() },
        mic = MicOfPhone(mic),
        sockets = sockets,
        out = SpeakerOfPhone(speaker),
        send = send,
        voice = { _info.value?.voice?.id.orEmpty() },
        language = { I18n.language },
        log = { println("botdot $it") },
    )
}

/**
 * One chat's voice conversation on the iPhone (Android's VoiceCall), a bot's or the Chief's: the shared
 * [VoiceConversation] on Home's scope, its bar while it goes (null when none does) and what it tells the owner. The app
 * hangs it up when the chat leaves the screen or the app goes to the background.
 */
class VoiceCallDesk internal constructor(
    private val scope: CoroutineScope,
    private val setup: VoiceSetup,
    private val chat: Flow<VoiceChat>,
    private val drafts: Flow<VoiceDraft>,
    private val lines: Flow<VoiceLine>,
    private val send: suspend (String, String) -> String?,
) {
    private val _bar = MutableStateFlow<VoiceBar?>(null)
    private val _notices = MutableSharedFlow<String>(extraBufferCapacity = 16)
    private val _ended = MutableSharedFlow<Unit>(extraBufferCapacity = 16)
    private var conversation: VoiceConversation? = null
    private var barJob: Job? = null

    /** Calls [onChange] with the bar now and after every change: null while no conversation goes. On the main thread. */
    fun watch(onChange: (VoiceBar?) -> Unit): Job = scope.launch { _bar.collect { onChange(it) } }

    /** Calls [onNotice] with each line a conversation tells the owner (the microphone can't be used, a message did not go). */
    fun notices(onNotice: (String) -> Unit): Job = scope.launch { _notices.collect { onNotice(it) } }

    /**
     * Calls [onEnd] each time a conversation ended, hung up or by itself: the phone's sound is given back. Not read off the
     * bar, whose flow may never show a conversation that ended at once (a microphone that can't be used).
     */
    fun ended(onEnd: () -> Unit): Job = scope.launch { _ended.collect { onEnd() } }

    /** A conversation goes. */
    val on: Boolean get() = conversation != null

    /** Starts a conversation with the platform's microphone, socket and speaker; one that goes is kept. */
    fun start(mic: PhoneMic, sockets: VoiceSockets, speaker: PhoneSpeaker) {
        if (conversation != null) return
        val c = VoiceConversation(scope, setup.ports(mic, sockets, speaker, send), chat, drafts, lines, now = { kotlin.time.Clock.System.now().toEpochMilliseconds() })
        conversation = c
        _bar.value = c.bar.value
        // The bar's flow never ends: its collector is cancelled when the conversation is closed. The notices end by
        // themselves once the conversation is over and its last send has (a send still on its way can say "Not sent").
        barJob = scope.launch { c.bar.collect { b -> if (conversation === c) { if (b.open) _bar.value = b else close(c) } } }
        scope.launch { c.notices.collect { _notices.emit(it) } }
        c.start()
    }

    fun mute() { conversation?.mute() }

    /** Hang up: the voice stops, the microphone and the connection close. Nothing when none goes. */
    fun hangUp() { conversation?.let { c -> c.hangUp(); close(c) } }

    private fun close(c: VoiceConversation) {
        if (conversation !== c) return
        conversation = null
        barJob?.cancel()
        barJob = null
        _bar.value = null
        _ended.tryEmit(Unit)
    }
}
