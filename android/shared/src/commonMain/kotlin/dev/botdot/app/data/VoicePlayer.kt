package dev.botdot.app.data

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.async
import kotlinx.coroutines.launch

/**
 * What a voice conversation says, in order (ADR 328; `player` of `public/voice.js`): each piece is made by botdot
 * ([speech], one request a piece) and played by the platform ([VoiceOut]). Only the piece playing and the one after it
 * are fetched, no more, so speech the owner talks over is not paid for; [stop] aborts every request that is going (botdot
 * ends its request to ElevenLabs with it). All of it runs on [scope]'s one thread.
 */
class VoicePlayer(
    private val scope: CoroutineScope,
    private val now: () -> Long,
    private val speech: suspend (String) -> ByteArray,
    private val out: VoiceOut,
    /** A piece could not be made: told once for the conversation. */
    private val failed: () -> Unit,
) {
    /** Called when a piece's audio was fetched and when it plays, for the turn's timings. */
    class Marks(val fetched: () -> Unit = {}, val playing: () -> Unit = {})

    private class Item(val text: String, var audio: Deferred<ByteArray?>?, val marks: Marks?)

    private val queue = ArrayDeque<Item>()
    private var playing: Item? = null
    private var generation = 0
    private var said = ArrayList<Pair<String, Long>>() // the last pieces, for telling the voice from the owner: text and when it ended
    private var lastEnd = now() // when the voice last stopped
    private val listeners = ArrayList<() -> Unit>()

    private fun changed() = listeners.toList().forEach { it() }

    private fun fetch(item: Item, g: Int): Deferred<ByteArray?> = scope.async {
        try {
            val audio = speech(item.text)
            if (g != generation) null else { item.marks?.fetched?.invoke(); audio }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            if (g == generation) failed()
            null
        }
    }

    // The piece playing and the one after it are fetched, no more: the rest waits, so speech talked over is not paid for.
    private fun fetchAhead() {
        for (item in listOfNotNull(playing, queue.firstOrNull())) if (item.audio == null) item.audio = fetch(item, generation)
    }

    private fun next() {
        if (playing != null || queue.isEmpty()) { fetchAhead(); changed(); return }
        val item = queue.removeFirst()
        playing = item
        val g = generation
        fetchAhead()
        changed()
        scope.launch {
            val audio = item.audio?.await()
            if (g != generation) return@launch
            if (audio == null) { playing = null; next(); return@launch }
            out.play(
                audio,
                started = { if (g == generation) item.marks?.playing?.invoke() },
                done = {
                    if (g == generation) {
                        lastEnd = now()
                        said.add(item.text to lastEnd)
                        said = ArrayList(said.takeLast(2))
                        playing = null
                        next()
                    }
                },
            )
        }
    }

    /** Played in order; the next piece is fetched while one plays (and no further ahead). */
    fun say(text: String, marks: Marks? = null) { queue.addLast(Item(text, audio = null, marks = marks)); next() }

    /**
     * A filler: its audio was made before and is kept, so it plays at once. It goes through the same queue, so [stop] and
     * [saying] cover it as they cover the reply, and what the reply says next follows it straight after.
     */
    fun filler(text: String, audio: ByteArray) { queue.addLast(Item(text, audio = CompletableDeferred<ByteArray?>(audio), marks = null)); next() }

    /** The owner spoke over it (or hung up): what is playing stops, what waits is dropped, and what is being fetched is aborted. */
    fun stop() {
        generation++
        out.stop()
        lastEnd = now()
        for (item in listOfNotNull(playing) + queue) item.audio?.cancel()
        queue.clear()
        playing = null
        changed()
    }

    fun busy(): Boolean = playing != null || queue.isNotEmpty()

    /** How long the voice has been silent (0 while it speaks). */
    fun silentFor(): Long = if (busy()) 0L else now() - lastEnd

    /**
     * What is being said, with the piece before it and (for a moment after it ended) the last: the words the microphone
     * may hear again.
     */
    fun saying(): String = (said.filter { now() - it.second < ECHO_MS }.map { it.first } + (playing?.text ?: "")).joinToString(" ")

    fun listen(fn: () -> Unit) { listeners.add(fn) }

    companion object {
        /** A transcript this soon after the voice stopped may be the voice, heard through the microphone. */
        const val ECHO_MS = 1500L
    }
}
