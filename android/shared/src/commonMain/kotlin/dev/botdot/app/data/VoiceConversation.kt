package dev.botdot.app.data

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.async
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.receiveAsFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.supervisorScope
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlin.concurrent.Volatile
import kotlin.random.Random

/**
 * A voice conversation with a bot, in its chat, or with the Chief of Staff (ADR 328, #2092; `Voice` of
 * `public/voice.js`, and the same rules): the microphone goes to ElevenLabs' realtime speech to text with a token botdot
 * mints, what it hears as a finished turn is sent as the owner's message ([Ports.send], marked `voice: true`), and the
 * reply is spoken a sentence at a time as its draft grows (ADR 042), through botdot's `/api/voice/speak`. Speaking over the
 * voice pauses it, and the owner's committed words stop it for good and tell the bot what was left unsaid (#2116); the reply goes on. While the reply is awaited the voice says a short filler, made once for the
 * conversation, and each turn logs where its time went.
 *
 * It follows its chat by [chat] (the replies the chat has, whose end brings what remains of each reply) and [drafts] (the
 * reply being written, as the stream sends it). Everything but the microphone's and the socket's callbacks runs on
 * [scope]'s thread.
 */
class VoiceConversation(
    private val scope: CoroutineScope,
    private val ports: Ports,
    chat: Flow<VoiceChat>,
    drafts: Flow<VoiceDraft>,
    lines: Flow<VoiceLine>,
    private val now: () -> Long,
) {
    /** What the platform and botdot give a conversation. */
    class Ports(
        /** The audio of a text (`POST /api/voice/speak`): mp3. */
        val speech: suspend (String) -> ByteArray,
        /** A single-use token for the speech to text (`POST /api/voice/token`). */
        val token: suspend () -> String,
        val mic: VoiceMic,
        val sockets: VoiceSockets,
        val out: VoiceOut,
        /**
         * Sends what the owner said as their message with `voice: true`: null once it went, else the line that says why. The second
         * is what the voice had not said when their words cut it off ("" when they did not), which botdot tells the bot (`unsaid`).
         */
        val send: suspend (String, String) -> String?,
        /** The voice the owner chose (its id, "" for the default) and the interface's language: the fillers are made in them. */
        val voice: () -> String,
        val language: () -> String,
        /** One line a turn, for the developers: where its time went. */
        val log: (String) -> Unit = {},
    )

    private class Filler(val text: String, val audio: ByteArray)
    private class Turn(val at: Long, val before: Set<String>) {
        val marks = HashMap<String, Long>()
        var runId: String? = null
        var timer: Job? = null
        /** The latest working line of the turn's run, and what has been said of it already. */
        var line: VoiceLine? = null
        val said = HashSet<String>()
        var reported = false
    }

    private val _bar = MutableStateFlow(VoiceBar())
    /** What the bar shows; [VoiceBar.open] is false once the conversation ended. */
    val bar: StateFlow<VoiceBar> = _bar
    private val _notices = Channel<String>(Channel.UNLIMITED)
    /**
     * What the owner is told: the microphone can't be used, speech could not be made, the connection was lost, a message
     * was not sent. The flow ends, after the last notice, once the conversation is hung up and the sends it made are over
     * (a send in flight when the owner hangs up can still fail, and its "Not sent" still reaches the chat), so whoever
     * collects it holds nothing of an ended conversation. One collector.
     */
    val notices: Flow<String> = _notices.receiveAsFlow()
    private var sendsInFlight = 0

    private val player = VoicePlayer(scope, now, ports.speech, ports.out) { if (!spokeFailed) { spokeFailed = true; _notices.trySend(tr("Couldn't speak the reply. Check the ElevenLabs key in Settings.")) } }
    private var spokeFailed = false
    private var closed = false
    @Volatile private var muted = false
    @Volatile private var socket: VoiceSocket? = null
    @Volatile private var socketOpen = false
    private var failures = 0
    private var caption = ""
    private var view = VoiceChat.EMPTY
    // What was in the chat when the conversation began: not said. Taken from the first view of a chat that is loaded.
    private var before: Set<String>? = null
    private var since = 0L
    private val seenWorking = HashSet<String>()
    private val finished = HashSet<String>()
    private val planners = HashMap<String, SpeechText.Planner>()
    private var turn: Turn? = null
    private var pauseTimer: Job? = null
    private var sending = false
    // What the owner said goes one turn after another: a second turn spoken while the first is still on its way waits for it.
    private val sends = Mutex()
    private var lastStill = Long.MIN_VALUE / 2
    private var ackFillers = ArrayList<Filler>()
    private var stillFillers = ArrayList<Filler>()
    private var fillersKey: String? = null
    private var fillerJob: Job? = null
    private val lastFiller = HashMap<String, String>()
    private val jobs = ArrayList<Job>()
    // The spoken form of working lines, made the first time one is needed and kept for the conversation, as the fillers are.
    private val spoken = HashMap<String, Deferred<ByteArray?>>()

    init {
        player.listen { draw() }
        jobs += scope.launch { chat.collect { observe(it) } }
        jobs += scope.launch { drafts.collect { draft(it.replyId, it.text) } }
        jobs += scope.launch { lines.collect { line(it) } }
    }

    /**
     * Opens the microphone and the connection to ElevenLabs, and makes the fillers. When something fails the owner is told
     * and the conversation ends ([bar] closed).
     */
    fun start() {
        scope.launch {
            try {
                ensureFillers() // the owner's first turn is seconds away: the fillers are ready by then
                ports.mic.start { pcm -> microphone(pcm) }
                openSocket()
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                if (closed) return@launch
                _notices.trySend(if (e is VoiceMic.Unavailable) tr("Can't use the microphone. Allow it for botdot in Android's settings.") else e.message ?: tr("Couldn't start the voice conversation."))
                hangUp()
                return@launch
            }
            if (closed) return@launch
            jobs += scope.launch { while (isActive) { delay(TICK_MS); stillOnIt(); draw() } }
            draw()
        }
    }

    // ---------- what is heard ----------

    private val zeros = HashMap<Int, ByteArray>()

    // Called on the microphone's thread: a muted microphone sends silence, so the connection stays as it is.
    private fun microphone(pcm: ByteArray) {
        val s = socket ?: return
        if (!socketOpen) return
        s.send(Voice.audioChunk(if (muted) zeros.getOrPut(pcm.size) { ByteArray(pcm.size) } else pcm))
    }

    // The connection that is current: what an older one calls back is not heard.
    @Volatile private var connection: Any? = null

    private suspend fun openSocket() {
        val url = Voice.socketUrl(ports.token(), ports.language())
        if (closed) return
        val mine = Any()
        connection = mine
        socket = ports.sockets.open(url, object : VoiceSockets.Listener {
            override fun onOpen() { if (connection === mine) { socketOpen = true; scope.launch { failures = 0 } } }
            override fun onMessage(text: String) { scope.launch { if (connection === mine) heard(text) } }
            override fun onClosed() { scope.launch { if (!closed && connection === mine) reconnect() } }
        })
    }

    // A connection that ended is opened again with a new token (one is used up by one connection), a few times.
    private fun reconnect() {
        connection = null
        socket = null
        socketOpen = false
        if (++failures > 3) { _notices.trySend(tr("The voice conversation ended: botdot lost the connection to ElevenLabs.")); hangUp(); return }
        scope.launch {
            delay(1000L * failures)
            if (!closed) try { openSocket() } catch (e: CancellationException) { throw e } catch (e: Exception) { if (!closed) reconnect() }
        }
    }

    internal fun heard(message: String) {
        when (val h = Voice.heard(message) ?: return) {
            is Voice.Heard.Partial -> {
                // Over the voice: the owner's words are at least 3 letters that the voice is not saying. That only pauses it: a cough,
                // a "mhm" or a voice in the room is no reason to lose the rest of the reply. It is stopped when the committed words
                // are the owner's, and carries on when they are not or none come ([pauseFor]).
                if (h.text.isNotEmpty() && player.busy() && SpeechText.isInterruption(h.text, player.saying())) pauseFor()
                caption = h.text
                draw()
            }
            is Voice.Heard.Committed -> {
                caption = ""
                draw()
                if (h.text.isEmpty() || muted) { carryOn(); return }
                // The voice heard again, not the owner (and nothing the voice is saying is theirs to answer).
                if (!SpeechText.isInterruption(h.text, player.saying()) && (player.busy() || player.saying().isNotEmpty())) { carryOn(); return }
                if (!player.busy()) carryOn() // nothing is left to say (a pause is over with it)
                sendHeard(h.text, if (player.busy()) interrupt() else "")
            }
            is Voice.Heard.Failed -> {
                ports.log("[voice] ${h.type}: ${h.message}")
                if (Voice.endsConversation(h)) { _notices.trySend(tr("ElevenLabs refused the voice conversation. Check the key and the plan in ElevenLabs.")); hangUp() }
            }
        }
    }

    // The voice pauses for words that look like the owner's, and carries on where it paused when no more come for PAUSE_MS (each
    // partial transcript that still looks like them starts the wait again: someone speaking a while is not talked over).
    private fun pauseFor() {
        player.pause()
        pauseTimer?.cancel()
        pauseTimer = scope.launch { delay(PAUSE_MS); carryOn() }
    }

    // What was heard was not the owner's words (nothing, the voice heard again, or the microphone is muted), or none came: the
    // voice carries on.
    private fun carryOn() {
        pauseTimer?.cancel()
        pauseTimer = null
        if (!closed) player.resume()
    }

    // The owner's words cut the voice off: what waits stops, and what the runs still write of the reply is not said (the runs go
    // on). Returns the words of the reply that were not said, for the bot: what was playing (the owner heard part of it) and
    // what waited, and what the planners held back; the words the runs write after it are not known yet.
    private fun interrupt(): String {
        pauseTimer?.cancel()
        pauseTimer = null
        val unsaid = (player.unsaid() + planners.values.map { it.held() }).filter { it.isNotEmpty() }.joinToString(" ").take(UNSAID_MAX)
        player.stop()
        planners.values.forEach { it.drop() }
        return unsaid
    }

    // [unsaid]: the words of the reply the owner's words cut off, which botdot tells the bot.
    private fun sendHeard(text: String, unsaid: String = "") {
        report(turn)
        turn?.timer?.cancel()
        val t = Turn(now(), view.replies.mapTo(HashSet()) { it.id })
        turn = t
        scope.launch { ensureFillers() } // a no-op unless the voice changed
        t.timer = scope.launch { delay(FILLER_AFTER_MS); acknowledge(t) }
        sending = true
        sendsInFlight++
        scope.launch {
            try {
                val why = sends.withLock { ports.send(text, unsaid) }
                if (why == null) mark(t, "sent") else { t.timer?.cancel(); if (turn === t) turn = null; _notices.trySend(why) }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                t.timer?.cancel()
                if (turn === t) turn = null
                _notices.trySend(e.message ?: tr("Couldn't send"))
            }
            sending = false
            sendsInFlight--
            draw()
            settle()
        }
    }

    // The conversation is over and nothing it sent is still on its way: no notice can come, the flow of them ends.
    private fun settle() { if (closed && sendsInFlight == 0) _notices.close() }

    // ---------- the replies ----------

    private fun isNew(r: VoiceReply): Boolean = before?.let { r.id !in it && r.startedAt >= since } == true

    private fun planner(id: String) = planners.getOrPut(id) { SpeechText.Planner() }

    private fun observe(v: VoiceChat) {
        view = v
        if (closed) return
        if (before == null) {
            if (!v.loaded) return
            before = v.replies.mapTo(HashSet()) { it.id }
            since = v.replies.maxOfOrNull { it.startedAt } ?: 0L
        }
        for (r in v.replies) {
            if (!isNew(r) || r.id in finished) continue
            if (r.working) { seenWorking += r.id; turnOf(r.id) }
            // Done: what remains of it is said. One that was never seen at work counts only once the owner has spoken: a
            // chat read again may bring in older replies.
            else if (r.id in seenWorking || (turn != null && v.unseen)) finish(r)
            else finished += r.id // older than the conversation, brought in by a chat read again: never said
        }
        draw()
    }

    // Only a reply the chat shows as the owner's (a bot's manual runs, the Chief's replies) is heard: a job's or a watch's run
    // that starts meanwhile streams its draft and lines too, but is not said and is not the turn's reply.
    private fun inView(id: String) = view.replies.any { it.id == id }

    private fun draft(id: String, text: String) {
        val known = before ?: return
        if (closed || id in known || id in finished || !inView(id)) return
        seenWorking += id
        if (text.isNotEmpty()) mark(turnOf(id), "text")
        for (piece in planner(id).draft(text)) speak(id, piece)
    }

    // The latest working line of the turn's run, with how a voice says it (null: not one of the server's fixed phrases).
    private fun line(l: VoiceLine) {
        val known = before ?: return
        if (closed || l.replyId in known || l.replyId in finished || !inView(l.replyId)) return
        turnOf(l.replyId)?.line = if (l.text.isEmpty()) null else l
    }

    // The reply is over: what remains of it is said ([VoiceReply.text] is '' when it failed or said nothing).
    private fun finish(r: VoiceReply) {
        finished += r.id
        val p = planner(r.id)
        if (!r.failed && r.text.isNotEmpty()) for (piece in p.end(r.text)) speak(r.id, piece)
        planners.remove(r.id)
        val t = turn
        if (t != null && t.runId == r.id && t.marks["sentence"] == null) report(t) // the reply ended without a word to say
    }

    // The turn a reply's news belongs to: the owner's latest, whose reply is the first one that starts after their words. A
    // reply the chat already had then (it was still writing when they spoke over it) is not it.
    private fun turnOf(id: String): Turn? {
        val t = turn ?: return null
        if (id in t.before || (t.runId != null && t.runId != id)) return null
        if (t.runId == null) { t.runId = id; mark(t, "run") }
        return t
    }

    // A piece of the reply to say. The first of a turn's reply is timed.
    private fun speak(id: String, piece: String) {
        val t = turnOf(id)
        if (t != null && t.marks["sentence"] == null) {
            mark(t, "sentence")
            player.say(piece, VoicePlayer.Marks(fetched = { mark(t, "fetched") }, playing = { mark(t, "playing") }))
        } else player.say(piece)
    }

    // ---------- fillers and the turn's timings ----------

    private fun fillerKey() = "${ports.voice()}|${ports.language()}"

    // Made through the same /api/voice/speak as the reply, once for the conversation and again only when the voice (or the
    // language) is not the one they were made in. A filler that could not be made is left out: it is never an error.
    private fun ensureFillers() {
        if (closed) return
        val key = fillerKey()
        if (fillersKey == key) return
        fillersKey = key
        fillerJob?.cancel()
        releaseLines()
        val ack = ArrayList<Filler>().also { ackFillers = it }
        val still = ArrayList<Filler>().also { stillFillers = it }
        val texts = Voice.fillerTexts()
        fillerJob = scope.launch {
            supervisorScope {
                for ((into, list) in listOf(ack to texts.ack, still to texts.still)) for (text in list) launch {
                    try { into.add(Filler(text, ports.speech(text))) } catch (e: CancellationException) { throw e } catch (e: Exception) { /* left out */ }
                }
            }
        }
    }

    // One of the kind, at random and never the one before it; null when none is made yet.
    private fun pick(all: List<Filler>, kind: String): Filler? {
        val others = all.filter { it.text != lastFiller[kind] }
        val list = others.ifEmpty { all }
        if (list.isEmpty()) return null
        return list[Random.nextInt(list.size)].also { lastFiller[kind] = it.text }
    }

    // The owner's words went, and by now no sentence of the reply is ready or on its way: say "Mhm." The reply wins: a
    // sentence that is ready first means no filler; the owner starting to speak again means none either.
    private fun acknowledge(t: Turn) {
        if (closed || turn !== t || t.marks["sentence"] != null || player.busy() || caption.isNotEmpty()) return
        pick(ackFillers, "ack")?.let { player.filler(it.text, it.audio) }
    }

    private fun working(): Boolean = view.waiting || view.replies.any { it.working && isNew(it) }

    // Called often: while the bot's run goes on and nothing was said for a while, what it is doing now if that was not said
    // yet (its working line, in its spoken form), else "still on it"; not more often than every STILL_EVERY_MS and never
    // while the owner is speaking (a partial transcript is coming in). The line is the latest of the turn's run; one with a
    // name in it has no spoken form (the server leaves it out) and is "still on it"; once the reply's first sentence is
    // ready no line is said.
    private fun stillOnIt() {
        val t = turn ?: return
        if (caption.isNotEmpty() || player.busy() || !working()) return
        val at = now()
        if (minOf(at - t.at, player.silentFor()) < STILL_AFTER_MS || at - lastStill < STILL_EVERY_MS) return
        val line = t.line?.spoken
        if (line != null && t.marks["sentence"] == null && line !in t.said) { sayLine(t, line, at); return }
        val f = pick(stillFillers, "still") ?: return
        lastStill = at
        player.filler(f.text, f.audio)
    }

    // Is it still the moment to say something of the bot's work (the reply, the owner or the end of the run may have come)?
    private fun stillWorking(t: Turn): Boolean = !closed && turn === t && t.marks["sentence"] == null && !player.busy() && caption.isEmpty() && working()

    // The line's audio is made the first time it is needed and kept for the conversation (a repeated phrase is free). It is
    // said once a turn; when it can't be made, "still on it" is.
    private fun sayLine(t: Turn, text: String, at: Long) {
        t.said += text
        lastStill = at
        val made = spoken.getOrPut(text) { scope.async { try { ports.speech(text) } catch (e: CancellationException) { throw e } catch (e: Exception) { null } } }
        scope.launch {
            val audio = made.await()
            if (audio == null && spoken[text] === made) spoken.remove(text) // made again next time
            if (!stillWorking(t)) return@launch
            if (audio != null) player.filler(text, audio)
            else pick(stillFillers, "still")?.let { player.filler(it.text, it.audio) }
        }
    }

    private fun releaseLines() {
        spoken.values.forEach { it.cancel() }
        spoken.clear()
    }

    // Where a turn's time goes, from the committed transcript (turn.at): one log line a turn.
    private fun mark(t: Turn?, name: String) {
        if (t == null || name in t.marks) return
        t.marks[name] = now() - t.at
        if (name == "playing") report(t)
    }

    private fun report(t: Turn?) {
        if (t == null || t.reported) return
        t.reported = true
        ports.log("[voice] turn: " + LABELS.joinToString(", ") { (k, label) -> t.marks[k]?.let { "$label +${it}ms" } ?: "$label none" })
    }

    // ---------- the bar, mute, hang up ----------

    private fun draw() {
        if (closed) return
        val mode = if (player.busy()) VoiceMode.SPEAKING else if (working()) VoiceMode.THINKING else VoiceMode.LISTENING
        val next = VoiceBar(mode, caption, muted, open = true)
        if (_bar.value != next) _bar.value = next
    }

    /** The mute button: the microphone sends silence, and what is heard meanwhile is nobody's message. */
    fun mute() {
        muted = !muted
        if (muted) caption = ""
        draw()
    }

    /** Hang up: the voice stops, the microphone and the connection close. */
    fun hangUp() {
        if (closed) return
        closed = true
        report(turn)
        turn?.timer?.cancel()
        pauseTimer?.cancel()
        fillerJob?.cancel()
        releaseLines()
        // The fillers and the planners are of this conversation: let go of them, the chat's model may keep it a long while.
        ackFillers = ArrayList()
        stillFillers = ArrayList()
        lastFiller.clear()
        planners.clear()
        jobs.forEach { it.cancel() }
        player.stop()
        connection = null
        runCatching { socket?.close() }
        socket = null
        socketOpen = false
        runCatching { ports.mic.stop() }
        _bar.value = VoiceBar(open = false, muted = muted)
        settle()
    }

    companion object {
        const val FILLER_AFTER_MS = 600L // the owner's words are sent and no sentence of the reply is ready by now: an acknowledgement
        const val STILL_AFTER_MS = 8000L // nothing said for this long while the bot's run goes on: "still on it"
        const val STILL_EVERY_MS = 15000L // and not more often than this
        const val TICK_MS = 300L
        const val PAUSE_MS = 2000L // the voice paused for a partial transcript carries on when no more words (nor a committed transcript) come in this long
        const val UNSAID_MAX = 3000 // the words of the reply not said, as many as botdot is sent (it keeps fewer)
        private val LABELS = listOf("sent" to "sent", "run" to "run", "text" to "first text", "sentence" to "first sentence", "fetched" to "audio fetched", "playing" to "playing")
    }
}
