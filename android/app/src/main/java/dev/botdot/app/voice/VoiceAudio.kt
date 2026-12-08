package dev.botdot.app.voice

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaDataSource
import android.media.MediaPlayer
import android.media.MediaRecorder
import android.media.audiofx.AcousticEchoCanceler
import android.media.audiofx.AutomaticGainControl
import android.media.audiofx.NoiseSuppressor
import androidx.core.content.ContextCompat
import dev.botdot.app.data.Api
import dev.botdot.app.data.CLIENT
import dev.botdot.app.data.Voice
import dev.botdot.app.data.VoiceMic
import dev.botdot.app.data.VoiceOut
import dev.botdot.app.data.VoiceSocket
import dev.botdot.app.data.VoiceSockets
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import java.util.concurrent.TimeUnit

/**
 * The microphone of a voice conversation (ADR 328, #2092): 16 kHz mono 16-bit PCM in pieces of 100 ms, the form
 * ElevenLabs' realtime speech to text takes (`audio_format=pcm_16000`), read on a thread of its own. The source is the
 * one for a call (`VOICE_COMMUNICATION`), which turns on the phone's echo cancelling and noise suppression where it has
 * them; they are asked for too, as the web page asks the browser for them.
 */
class AndroidVoiceMic(private val context: Context) : VoiceMic {
    private var record: AudioRecord? = null
    private var thread: Thread? = null
    private val effects = mutableListOf<android.media.audiofx.AudioEffect>()
    @Volatile private var running = false

    override fun start(onPcm: (ByteArray) -> Unit) {
        if (ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) throw VoiceMic.Unavailable()
        val piece = Voice.SAMPLE_RATE / 10 * 2 // bytes in 100 ms
        val least = AudioRecord.getMinBufferSize(Voice.SAMPLE_RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
        if (least <= 0) throw VoiceMic.Unavailable()
        val r = try {
            AudioRecord(MediaRecorder.AudioSource.VOICE_COMMUNICATION, Voice.SAMPLE_RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, maxOf(least, piece * 4))
        } catch (e: SecurityException) {
            throw VoiceMic.Unavailable()
        } catch (e: IllegalArgumentException) {
            throw VoiceMic.Unavailable()
        }
        if (r.state != AudioRecord.STATE_INITIALIZED) { r.release(); throw VoiceMic.Unavailable() }
        // What the phone can do for the sound: each is only asked for where it exists.
        runCatching { if (AcousticEchoCanceler.isAvailable()) AcousticEchoCanceler.create(r.audioSessionId)?.also { it.enabled = true; effects += it } }
        runCatching { if (NoiseSuppressor.isAvailable()) NoiseSuppressor.create(r.audioSessionId)?.also { it.enabled = true; effects += it } }
        runCatching { if (AutomaticGainControl.isAvailable()) AutomaticGainControl.create(r.audioSessionId)?.also { it.enabled = true; effects += it } }
        try {
            r.startRecording()
        } catch (e: IllegalStateException) {
            r.release(); throw VoiceMic.Unavailable()
        }
        // Another app holds the microphone (a call): it records nothing.
        if (r.recordingState != AudioRecord.RECORDSTATE_RECORDING) { r.stop(); r.release(); throw VoiceMic.Unavailable() }
        record = r
        running = true
        thread = Thread({
            val buf = ByteArray(piece)
            while (running) {
                var got = 0
                while (running && got < piece) {
                    val n = r.read(buf, got, piece - got)
                    if (n < 0) { running = false; break }
                    got += n
                }
                if (running && got == piece) onPcm(buf.copyOf())
            }
        }, "botdot-voice-mic").also { it.isDaemon = true; it.start() }
    }

    override fun stop() {
        running = false
        thread?.let { runCatching { it.join(300) } }
        thread = null
        effects.forEach { runCatching { it.release() } }
        effects.clear()
        record?.let { runCatching { it.stop() }; runCatching { it.release() } }
        record = null
    }
}

/**
 * The connection to ElevenLabs' realtime speech to text, on the app's one OkHttp pool. A socket has no read timeout (it is
 * quiet while the owner is), and a ping every 20 s tells a connection that only looks open.
 */
class OkHttpVoiceSockets(private val client: OkHttpClient = Api.CLIENT) : VoiceSockets {
    private val sockets = client.newBuilder().readTimeout(0, TimeUnit.MILLISECONDS).pingInterval(20, TimeUnit.SECONDS).build()

    override fun open(url: String, listener: VoiceSockets.Listener): VoiceSocket {
        val ws = sockets.newWebSocket(Request.Builder().url(url).build(), object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) = listener.onOpen()
            override fun onMessage(webSocket: WebSocket, text: String) = listener.onMessage(text)
            // ElevenLabs closes the socket: OkHttp calls onClosed only once we answer the close, which nothing else does.
            override fun onClosing(webSocket: WebSocket, code: Int, reason: String) { webSocket.close(1000, null); listener.onClosed() }
            override fun onClosed(webSocket: WebSocket, code: Int, reason: String) = listener.onClosed()
            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) = listener.onClosed()
        })
        return object : VoiceSocket {
            override fun send(text: String) { ws.send(text) }
            override fun close() { ws.close(1000, null) }
        }
    }
}

/** Plays the speech botdot makes (mp3), a piece at a time, as media: through the speaker at the media volume. Used on the main thread. */
class MediaVoiceOut : VoiceOut {
    private var player: MediaPlayer? = null
    private var paused = false
    private var ready: (() -> Unit)? = null // the piece is prepared and waits to start (it was paused before it could)
    private var playingNow = false

    override fun play(audio: ByteArray, started: () -> Unit, done: () -> Unit) {
        release()
        val mp = MediaPlayer()
        player = mp
        var ended = false
        val finish = { if (!ended && player === mp) { ended = true; release(); done() } }
        try {
            mp.setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build())
            mp.setDataSource(object : MediaDataSource() {
                override fun readAt(position: Long, buffer: ByteArray, offset: Int, size: Int): Int {
                    if (position >= audio.size) return -1
                    val n = minOf(size, audio.size - position.toInt())
                    System.arraycopy(audio, position.toInt(), buffer, offset, n)
                    return n
                }
                override fun getSize(): Long = audio.size.toLong()
                override fun close() {}
            })
            val begin = { if (player === mp) { playingNow = true; mp.start(); started() } }
            mp.setOnPreparedListener { if (player === mp) { if (paused) ready = begin else begin() } }
            mp.setOnCompletionListener { finish() }
            mp.setOnErrorListener { _, _, _ -> finish(); true }
            mp.prepareAsync()
        } catch (e: Exception) {
            finish()
        }
    }

    override fun pause() {
        paused = true
        if (playingNow) runCatching { player?.pause() }
    }

    override fun resume() {
        paused = false
        val go = ready
        ready = null
        if (go != null) go() else if (playingNow) runCatching { player?.start() }
    }

    override fun stop() = release()

    private fun release() {
        paused = false
        ready = null
        playingNow = false
        val mp = player ?: return
        player = null
        mp.setOnPreparedListener(null)
        mp.setOnCompletionListener(null)
        mp.setOnErrorListener(null)
        runCatching { mp.stop() }
        runCatching { mp.release() }
    }
}
