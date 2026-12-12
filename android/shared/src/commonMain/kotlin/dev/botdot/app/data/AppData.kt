package dev.botdot.app.data

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlin.random.Random

/** An interactive page's data as botdot keeps it (`GET …/pages/<slug>/data`): [rev] null while nothing is saved. */
@Serializable
data class AppDataRead(val data: JsonElement? = null, val rev: String? = null, val at: String? = null, val version: String? = null)

/** What a save answers: when, and the new revision. */
@Serializable
data class AppSaved(val at: String? = null, val rev: String? = null, val version: String? = null)

/** Where an app's data is kept: botdot's API ([Api.appData], [Api.saveAppData]), or a stand-in in a test. */
interface AppDataSource {
    suspend fun read(botId: String, slug: String): AppDataRead
    /** Saves [data] whole for the page; [source] names this device, so the feed does not tell it of its own save. Returns the new revision. */
    suspend fun save(botId: String, slug: String, data: JsonElement, source: String, base: String?): AppSaved
}

/** The frame of an app as it is drawn: an interactive page in the locked-down WebView (ADR 072, ADR 353). */
class AppFrame internal constructor(
    private val owner: AppData,
    internal val botId: String,
    internal val slug: String,
    internal val rev: String?,
    internal val post: (JsonElement) -> Unit,
    private val onHeight: (Int) -> Unit,
) {
    internal var attached = true
    /** The revision this frame was last handed (null: none saved); [handedOnce] false until it was handed anything. */
    internal var sent: String? = null
    internal var version: String? = null
    internal var sentKnown = false
    internal var handedOnce = false
    /** The page's document is there to be handed something: from its load to the next one. A post to a frame that has not loaded goes to nothing. */
    internal var ready = false
    internal var gen = 0

    /** A new document starts to load in the frame: what it was handed is no longer there, and it is handed its data again once it has loaded. */
    fun started() { ready = false; handedOnce = false; gen++ }

    /** The frame has loaded: it is handed what is kept for its page. */
    fun loaded() { ready = true; owner.hand(this) }

    /** The frame saved [data]; kept only when the frame was handed its data first and it is JSON botdot keeps. */
    fun save(data: JsonElement) { if (attached && handedOnce && AppCards.fits(data)) owner.save(this, data) }

    /** The frame said how high its content is. */
    fun height(px: Double) { if (attached && px.isFinite()) AppCards.clamp(px).let { owner.heightIs(this, it); onHeight(it) } }

    /** The frame is no longer on screen. */
    fun release() { attached = false; owner.release(this) }
}

/**
 * The data of the apps on the Board, and of an app page in full screen (ADR 353): what each frame is handed and what it
 * saves, for both phones (the web page's app-frame.js is its twin). Written for one thread, the one the frames are on.
 *
 * - A frame that has loaded is handed the data kept for its page, `null` when none. A read that fails is tried again,
 *   ever later (1 s up to 30 s), while the frame is there; until the frame was handed its data, what it saves is
 *   not kept, so an app that started empty never overwrites what was saved.
 * - A frame's saves go to botdot a moment after its last, whole, one request at a time per page, naming [me].
 * - The Board's `rev` of the data saves a read when this device has that revision. A Board read that said nothing is
 *   saved (null) is always asked again: it may be older than a save another device made since.
 * - The feed's `page-data` ([told]) hands another device's save or reset to the frames of that page; this device's own is not.
 * - [reset] hands nothing kept to every frame of the page here and drops a save still waiting.
 */
class AppData(private val scope: CoroutineScope, private val source: AppDataSource, val me: String = newSource()) {
    private class Got(val data: JsonElement, val rev: String?, val revKnown: Boolean = true, val version: String? = null)
    private class Saving(var frame: AppFrame, var data: JsonElement, var base: String?, var timer: Job? = null, var busy: Boolean = false, var again: Boolean = false, var conflict: Boolean = false)

    private val frames = mutableSetOf<AppFrame>()
    private val known = mutableMapOf<String, Got>() // the data this device last read or saved
    private val saving = mutableMapOf<String, Saving>()
    private val heights = mutableMapOf<String, Int>()
    private val _errors = MutableSharedFlow<String>(extraBufferCapacity = 8)
    /** What a save that failed says, for the screen to show. */
    val errors: SharedFlow<String> = _errors.asSharedFlow()

    private fun keyOf(botId: String, slug: String) = "$botId/$slug"
    private fun live(): List<AppFrame> = frames.filter { it.attached }

    /** Takes a frame under its care. [post] hands it { botdot: "data", data }; [onHeight] is told a height it reports, within limits. [rev]: the Board's read of the data's revision. */
    fun hold(botId: String, slug: String, rev: String?, post: (JsonElement) -> Unit, onHeight: (Int) -> Unit = {}): AppFrame =
        AppFrame(this, botId, slug, rev, post, onHeight).also {
            val key = keyOf(botId, slug)
            if (saving[key]?.conflict == true && frames.none { f -> f.botId == botId && f.slug == slug }) {
                saving.remove(key)
                known.remove(key)
            }
            frames += it
        }

    /** How high a page's card last was: kept while the Board is drawn again. */
    fun heightOf(botId: String, slug: String): Int = heights[keyOf(botId, slug)] ?: AppCards.HEIGHT_FIRST
    internal fun heightIs(f: AppFrame, px: Int) { heights[keyOf(f.botId, f.slug)] = px }

    internal fun release(f: AppFrame) { frames -= f }

    /** Another account or botdot: nothing known of the data is kept. */
    fun clear() {
        saving.values.forEach { it.timer?.cancel() }
        saving.clear(); known.clear(); heights.clear(); frames.clear()
    }

    private fun deliver(f: AppFrame, got: Got) {
        f.version = got.version; f.sentKnown = got.revKnown; f.sent = got.rev; f.handedOnce = true
        f.post(got.data)
    }

    /** The data of a page as botdot has it now; with the Board's [rev] at hand and this device having that revision nothing is asked. */
    private suspend fun read(botId: String, slug: String, rev: String?): Got {
        val key = keyOf(botId, slug)
        saving[key]?.let { return Got(it.data, null, revKnown = false, version = it.base) } // a save still on its way is the newest data there is
        val have = known[key]
        if (rev != null && have != null && have.rev == rev) return have
        val r = source.read(botId, slug)
        saving[key]?.let { return Got(it.data, null, revKnown = false, version = it.base) }
        return Got(r.data ?: JsonNull, r.rev, version = r.version).also { known[key] = it }
    }

    internal fun hand(f: AppFrame, tries: Int = 0) {
        val gen = if (tries == 0) ++f.gen else f.gen // a load that came again starts the tries over: one chain of them per document
        scope.launch {
            val got = try { read(f.botId, f.slug, f.rev) } catch (e: kotlinx.coroutines.CancellationException) { throw e } catch (e: Exception) {
                if (f.attached) scope.launch { delay(AppCards.RETRY_MS[minOf(tries, AppCards.RETRY_MS.size - 1)]); if (f.attached && f.gen == gen) hand(f, tries + 1) }
                return@launch
            }
            if (f.attached && f.gen == gen) deliver(f, got)
        }
    }

    internal fun save(f: AppFrame, data: JsonElement) {
        val key = keyOf(f.botId, f.slug)
        val q = saving.getOrPut(key) { Saving(f, data, f.version) }
        q.timer?.cancel()
        q.frame = f; q.data = data
        q.timer = scope.launch { delay(AppCards.SAVE_AFTER_MS); q.timer = null; flush(key) }
    }

    private suspend fun flush(key: String) {
        val q = saving[key] ?: return
        if (q.busy) { q.again = true; return }
        q.busy = true
        val f = q.frame
        val data = q.data
        try {
            val saved = source.save(f.botId, f.slug, data, me, q.base)
            // A reset meanwhile dropped this save: what it wrote is not what is kept to be told.
            if (saving[key] === q) {
                q.base = saved.version
                f.version = saved.version
                f.sentKnown = true
                f.sent = saved.rev
                val got = Got(data, saved.rev, version = saved.version)
                known[key] = got
                // The page open in another frame of this device (the Board's card, and the page in full screen) shows it too.
                for (o in live()) if (o !== f && o.ready && keyOf(o.botId, o.slug) == key) deliver(o, got)
            }
        } catch (e: kotlinx.coroutines.CancellationException) { throw e } catch (e: Exception) {
            if (saving[key] !== q) return
            _errors.tryEmit(e.message?.takeIf { it.isNotBlank() } ?: tr("Couldn't save what the app keeps"))
            // Keep the unsaved copy on screen. Never retry against the other device’s version.
            if (e is ApiException && e.status == 409) { q.conflict = true; q.busy = false; q.again = false; return }
        }
        q.busy = false
        if (q.again) { q.again = false; flush(key) } else if (q.data === data) saving.remove(key)
    }

    /** The feed's `page-data` ({ botId, slug, rev, source? }): another device saved or reset a page's data. What this device saved is not told to it again. */
    fun told(d: JsonObject) {
        val botId = (d["botId"] as? JsonPrimitive)?.takeIf { it.isString }?.content.orEmpty()
        val slug = (d["slug"] as? JsonPrimitive)?.takeIf { it.isString }?.content.orEmpty()
        val from = (d["source"] as? JsonPrimitive)?.takeIf { it.isString }?.content
        if (botId.isEmpty() || slug.isEmpty() || from == me) return
        val key = keyOf(botId, slug)
        known.remove(key)
        val mine = live().filter { keyOf(it.botId, it.slug) == key }
        if (mine.isEmpty() || key in saving) return // read again when a frame needs it
        scope.launch {
            val got = try { read(botId, slug, null) } catch (e: kotlinx.coroutines.CancellationException) { throw e } catch (e: Exception) { return@launch }
            if (key in saving) return@launch
            for (r in mine) if (r.attached && r.ready && !(r.handedOnce && r.sentKnown == got.revKnown && r.sent == got.rev && r.version == got.version)) deliver(r, got)
        }
    }

    /**
     * The page's data was reset from this device. The feed's `page-data` names this device as the source and is not told
     * to it, so every frame of the page here is handed nothing kept now, and a save still waiting to go is dropped: it
     * would bring back what was reset.
     */
    fun reset(botId: String, slug: String, version: String? = null) {
        val key = keyOf(botId, slug)
        saving.remove(key)?.timer?.cancel()
        val got = Got(JsonNull, null, version = version)
        known[key] = got
        for (r in live()) if (r.ready && keyOf(r.botId, r.slug) == key) deliver(r, got)
    }

    companion object {
        /** The name botdot keeps of the device that saved, at most 40 characters: one per app start. */
        fun newSource(): String = (1..10).joinToString("") { "0123456789abcdefghijklmnopqrstuvwxyz"[Random.nextInt(36)].toString() }
    }
}
