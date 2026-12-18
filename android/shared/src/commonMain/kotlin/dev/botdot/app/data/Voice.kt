package dev.botdot.app.data

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import kotlin.io.encoding.Base64
import kotlin.time.Instant

/**
 * Voice conversation (ADR 328, #2092; docs/api.md, "Voice conversation"): the owner talks to a bot, or to the Chief of
 * Staff, and the reply is read aloud. The hearing goes from the phone to ElevenLabs' realtime speech to text with a
 * single-use token botdot mints, the speaking is botdot's `POST /api/voice/speak` a sentence at a time, and what is said
 * is an ordinary message with `voice: true`. The rules are the web page's (`public/voice.js`), written once for both
 * phones; what the platform does (the microphone, the socket, playing a sound) comes in through [VoiceMic],
 * [VoiceSockets] and [VoiceOut].
 */
object Voice {
    const val FEATURE = "voice-conversation"

    /** Whether the botdot this app talks to has voice conversations at all. While its features are not known yet: no. */
    fun offered(features: Collection<String>?): Boolean = features != null && FEATURE in features

    /** Whether the voice button is drawn: botdot offers it, and the owner saved their ElevenLabs key. */
    fun available(features: Collection<String>?, info: VoiceInfo?): Boolean = offered(features) && info?.key != null

    const val STT = "wss://api.elevenlabs.io/v1/speech-to-text/realtime"

    /**
     * The silence that ends the owner's turn when the turn model has not (ADR 328, "Turn end"): with
     * `commit_strategy=turn_prediction` ElevenLabs commits when the model's turn probability reaches 0.9 or this silence
     * is reached. 0.8 s is above the pauses between two clauses and 0.4 s sooner than the 1.2 s it was.
     */
    const val TURN_SILENCE_SECS = "0.8"

    /** The microphone's form: 16 kHz mono 16-bit PCM (`audio_format=pcm_16000`). */
    const val SAMPLE_RATE = 16000

    /** The address of the realtime speech to text for [token]: the interface's language is the hint, English the second. */
    fun socketUrl(token: String, language: String): String {
        val lang = language.substringBefore('-').ifEmpty { "en" }
        val query = buildList {
            add("model_id" to "scribe_v3_live")
            add("audio_format" to "pcm_16000")
            add("commit_strategy" to "turn_prediction")
            add("vad_silence_threshold_secs" to TURN_SILENCE_SECS)
            if (lang != "en") { add("language_code" to lang); add("secondary_languages" to "en") }
            add("token" to token)
        }
        return STT + "?" + query.joinToString("&") { (k, v) -> "$k=${formEncode(v)}" }
    }

    /** A piece of the microphone (16 kHz PCM) as ElevenLabs takes it. */
    @OptIn(kotlin.io.encoding.ExperimentalEncodingApi::class)
    fun audioChunk(pcm: ByteArray): String = buildJsonObject {
        put("message_type", "input_audio_chunk")
        put("audio_base_64", Base64.encode(pcm))
        put("commit", false)
        put("sample_rate", SAMPLE_RATE)
    }.toString()

    /** What ElevenLabs' socket says that a conversation reads. */
    sealed interface Heard {
        /** Words heard so far, not final yet. */
        data class Partial(val text: String) : Heard
        /** The owner's turn ended: these words are what they said. */
        data class Committed(val text: String) : Heard
        /** An error of the service ([type], e.g. "auth_error"). */
        data class Failed(val type: String, val message: String) : Heard
    }

    private val ERRORS = setOf("auth_error", "quota_exceeded", "invalid_request", "transcriber_error", "input_error", "error")

    /** A message of the socket, or null for one that is not ours. */
    fun heard(message: String): Heard? {
        val o = runCatching { Api.JSON.parseToJsonElement(message).jsonObject }.getOrNull() ?: return null
        val type = o["message_type"]?.jsonPrimitive?.contentOrNull ?: return null
        fun text() = (o["text"]?.jsonPrimitive?.contentOrNull ?: "").trim()
        return when (type) {
            "partial_transcript" -> Heard.Partial(text())
            "committed_transcript" -> Heard.Committed(text())
            in ERRORS -> Heard.Failed(type, o["error"]?.jsonPrimitive?.contentOrNull ?: o["message"]?.jsonPrimitive?.contentOrNull ?: "")
            else -> null
        }
    }

    /** Whether a failure of the service ends the conversation: a key ElevenLabs refuses or a plan that is used up. */
    fun endsConversation(f: Heard.Failed): Boolean = f.type == "auth_error" || f.type == "quota_exceeded"

    /** The few lines the voice says while the bot gets going, in the interface's language (ADR 328, "Fillers"). */
    class Fillers(val ack: List<String>, val still: List<String>)

    fun fillerTexts(): Fillers = Fillers(
        ack = listOf(tr("Mhm."), tr("Okay, let me see."), tr("One moment."), tr("Let me check.")),
        still = listOf(tr("Still on it."), tr("Still working on it.")),
    )

    /** A chat's reply as the conversation sees it, from a bot's run or a Chief message. */
    fun replyAt(iso: String?): Long = runCatching { Instant.parse(iso ?: return 0L).toEpochMilliseconds() }.getOrDefault(0L)
}

/** `GET /api/voice`: the owner's ElevenLabs key by its last four, never the key, and the voice they chose. */
@Serializable
data class VoiceInfo(val key: String? = null, val voice: VoiceChoice? = null)

/** A voice of the owner's ElevenLabs account (`GET /api/voice/voices`). */
@Serializable
data class VoiceChoice(val id: String = "", val name: String = "", val premade: Boolean = false)

/** `GET /api/voice/voices`: the account's voices (the first hundred) and the one chosen. */
@Serializable
data class VoiceList(val voices: List<VoiceChoice> = emptyList(), val voice: VoiceChoice? = null)

/** The microphone: 16 kHz mono 16-bit PCM in pieces of about 100 ms. The platform's (Android's AudioRecord). */
interface VoiceMic {
    /** Starts recording; [onPcm] gets each piece, on any thread. Throws [Unavailable] when the microphone can't be used. */
    fun start(onPcm: (ByteArray) -> Unit)
    fun stop()

    /** What the owner is told when the microphone can't be used: where this phone allows it. */
    val refused: String get() = tr("Can't use the microphone. Allow it for botdot in Android's settings.")

    /** The microphone can't be used: no permission, or another app holds it. */
    class Unavailable(message: String = "The microphone is not available.") : Exception(message)
}

/** An open connection to ElevenLabs' speech to text. */
interface VoiceSocket {
    fun send(text: String)
    fun close()
}

/** Opens [VoiceSocket]s. The listener is called on any thread. */
interface VoiceSockets {
    interface Listener {
        fun onOpen()
        fun onMessage(text: String)
        fun onClosed()
    }
    fun open(url: String, listener: Listener): VoiceSocket
}

/** Plays the speech: mp3. The platform's (Android's MediaPlayer). */
interface VoiceOut {
    /** Plays [audio]; [started] once it plays, [done] once when it has ended or failed. After [stop] neither is called. */
    fun play(audio: ByteArray, started: () -> Unit, done: () -> Unit)
    /** Pauses what plays, to carry on from where it paused with [resume] (a partial transcript that looks like the owner, #2116). */
    fun pause()
    fun resume()
    fun stop()
}

/** One reply of the chat the conversation is in. */
data class VoiceReply(
    /** A bot's run id, or "chief:<at>" for a Chief reply (known by its message's time, which botdot gives). */
    val id: String,
    /** When it began, by botdot's clock: what was there before the conversation is not said. */
    val startedAt: Long,
    /** It is being written. */
    val working: Boolean,
    /** Its whole text, once it is done. */
    val text: String = "",
    /** It did not finish: it says nothing. */
    val failed: Boolean = false,
)

/** What the conversation sees of its chat, at one moment. */
data class VoiceChat(
    val loaded: Boolean = false,
    /** The replies of the chat that the owner did not ask for by a job or a schedule. */
    val replies: List<VoiceReply> = emptyList(),
    /** The owner's message waits for the bot or the Chief to be free. */
    val waiting: Boolean = false,
    /**
     * A reply that was never seen being written may still be said when it is found done once the owner has spoken (a bot's
     * quick run). Not the Chief's: a message of the Chief that nobody saw being written is a notice, not an answer.
     */
    val unseen: Boolean = true,
) {
    companion object { val EMPTY = VoiceChat() }
}

/**
 * What the bot is doing as its line reads now, and how a voice says it ([spoken]: only for one of the server's fixed phrases,
 * never one with a name in it; null for none): a voice conversation says it after a long silence in place of "Still on it."
 */
data class VoiceLine(val replyId: String, val text: String, val spoken: String?)

/** The reply being written, as it stands (a bot run's or the Chief's draft; "" when a tool call cleared it). */
data class VoiceDraft(val replyId: String, val text: String)

/** The chat's replies for a bot's chat: its manual runs. */
fun BotChatState.voiceChat(): VoiceChat = VoiceChat(
    loaded = loaded,
    replies = shown.filter { it.jobName == null && (it.trigger ?: "manual") == "manual" }.map {
        VoiceReply(it.id, Voice.replyAt(it.startedAt), working = it.isRunning, text = it.result.orEmpty(), failed = it.status != "success" && !it.isRunning)
    },
    waiting = queued.isNotEmpty(),
)

/** A Chief reply is known by its message's time, which botdot gives: a count of the ends seen would miss one when a stream drops. */
fun chiefReplyId(at: String): String = "chief:$at"

/**
 * The replies of a Chief chat as a conversation sees them; none while the chat is not loaded. A chat that does not exist
 * yet ([isNew]: no id, and none to be picked) is loaded and empty: its baseline is taken at once, so the first reply of
 * the chat a spoken message makes (which `POST /chief/chats/:id/messages` answers already holding the pending reply) is new.
 */
fun ChiefChat?.voiceChat(isNew: Boolean = false): VoiceChat = if (this == null) (if (isNew) VoiceChat(loaded = true, unseen = false) else VoiceChat.EMPTY) else VoiceChat(
    loaded = true,
    replies = messages.filter { it.role == "chief" && it.at != null }.map { VoiceReply(chiefReplyId(it.at.orEmpty()), Voice.replyAt(it.at), working = it.pending, text = it.text, failed = it.failed) },
    waiting = queued.isNotEmpty(),
    unseen = false,
)

/** Where a conversation is, as the bar shows it. */
enum class VoiceMode { LISTENING, THINKING, SPEAKING }

/** The bar of a conversation: what it does, what is heard so far, and whether the microphone is muted. */
data class VoiceBar(val mode: VoiceMode = VoiceMode.LISTENING, val caption: String = "", val muted: Boolean = false, val open: Boolean = true) {
    /** The word the bar shows. */
    val label: String get() = when {
        muted -> tr("Muted")
        mode == VoiceMode.SPEAKING -> tr("Speaking")
        mode == VoiceMode.THINKING -> tr("Working")
        else -> tr("Listening")
    }
}
