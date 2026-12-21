package dev.botdot.app.data

import kotlin.time.Clock
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable

/** What the server sends as `catchUp` of `GET /api/chief` (ADR 299): the key of the thing, the line in the account's language, where a tap leads. */
@Serializable
data class CatchUpLine(val key: String = "", val text: String = "", val target: CatchUpTarget = CatchUpTarget())

/** [kind] "needs" (Needs you) or "bot" (that bot's chat, [id]). */
@Serializable
data class CatchUpTarget(val kind: String = "", val id: String = "")

/**
 * The catch-up line on the Chief's row (ADR 299, docs/api.md "The catch-up line"; the web page's public/catch-up.js does the same). The server writes
 * one line; the app decides when to show it: it remembers when it was last in front, and coming back after [AWAY_MS] or more shows the line, which
 * stays until the owner opens what it points to or the Chief's chat, and does not come back for the same thing (its key). The first read of the Chief
 * after coming back that has no line turns it off for the visit ([settled]). It is botdot's state line,
 * not a message: in no chat, no dot, no sound.
 */
object CatchUp {
    const val AWAY_MS = 4 * 60 * 60 * 1000L
    /** While in front, the time it was last there is kept this often. */
    const val TICK_MS = 60_000L

    /** What is kept on the device: when the app was last in front (null: never), whether the line is to be shown, and the key of the line last opened. */
    data class Kept(val front: Long? = null, val on: Boolean = false, val done: String = "")

    /** What the owner opened. */
    sealed class Opened {
        object Chief : Opened()
        object Needs : Opened()
        data class Bot(val id: String) : Opened()
    }

    /** The app comes to the front: away for [AWAY_MS] or more turns the line on. Never in front before: not away. */
    fun came(k: Kept, now: Long): Kept = k.copy(front = now, on = k.on || (k.front != null && now - k.front >= AWAY_MS))

    /** The app is in front, or leaves it: when it was last there. */
    fun seen(k: Kept, now: Long): Kept = k.copy(front = now)

    /** The line to draw: the server's, while it is on and is not what the owner opened already. */
    fun shown(k: Kept, line: CatchUpLine?): CatchUpLine? = line?.takeIf { k.on && it.key.isNotEmpty() && it.text.isNotEmpty() && it.key != k.done }

    /**
     * The first read of the Chief after coming back had no line ([line] null or without words): nothing waited then, so the line is off for the rest of the visit, and a card that
     * comes later is no catch-up. Null: nothing changes (a line came, or nothing is on).
     */
    fun settled(k: Kept, line: CatchUpLine?): Kept? = if (k.on && (line == null || line.key.isEmpty() || line.text.isEmpty())) k.copy(on = false) else null

    /** Whether coming back turned the line on, in the change from [was] to [now]: the turn that wants the Chief read at once. */
    fun turnedOn(was: Kept, now: Kept): Boolean = !was.on && now.on

    /** The owner opened [what]: the Chief's chat ends any line, Needs you or a bot's chat the line that points to it. Null: nothing changes. */
    fun opened(k: Kept, line: CatchUpLine?, what: Opened): Kept? {
        if (!k.on) return null
        val ends = when (what) {
            Opened.Chief -> true
            Opened.Needs -> line?.target?.kind == "needs"
            is Opened.Bot -> line?.target?.kind == "bot" && line.target.id == what.id
        }
        if (!ends) return null
        return k.copy(on = false, done = shown(k, line)?.key ?: k.done)
    }

    /**
     * Reads the Chief now and settles the line by what the read says (the first read after coming back). True when the read worked, whatever it said; false
     * when it failed, and then nothing is settled: [Store.Part.refresh] does not throw on a failed read, it keeps the old value and says why in `error`, so the
     * value after it is not this read's answer. The line stays on for the next read that works.
     */
    suspend fun settleOnRead(chief: Store.Part<ChiefOverview>, settings: Settings): Boolean {
        chief.refresh()
        if (chief.error.value != null) return false
        val read = chief.value.value ?: return false
        settings.changeCatchUp { settled(it, read.catchUp) }
        return true
    }

    /**
     * What the screen on show opens, by its navigation destination ([route] as declared, "bot/{id}?…", and the argument [id]): whatever way the owner got
     * there (the list, the line, a notification, a link inside a chat) the screen is what ends the line. Null for any other screen.
     */
    fun openedBy(route: String?, id: String?): Opened? = when {
        route == null -> null
        route == "needs" -> Opened.Needs
        route.startsWith("chief/") -> Opened.Chief
        route.startsWith("bot/") && !id.isNullOrEmpty() -> Opened.Bot(id)
        else -> null
    }

    /** What a route of the app opens ("chief/…", "needs", "bot/<id>"), or null for any other. */
    fun opens(route: String): Opened? = when {
        route == "chief" || route.startsWith("chief/") -> Opened.Chief
        route == "needs" -> Opened.Needs
        route.startsWith("bot/") && route.length > 4 -> Opened.Bot(route.removePrefix("bot/"))
        else -> null
    }
}

/**
 * The owner's visits to the app, for the catch-up line ([CatchUp], ADR 299), on both phones: when the app was last in
 * front is kept as it comes to the front, every minute while it is, and as it leaves. Coming back that turns the line on
 * has the Chief read at once, and a read with no line turns it off for the visit: a card that comes later is no
 * catch-up. A read that fails settles nothing ([CatchUp.settleOnRead]): it is tried again with the next minute's tick.
 * [settings] keep the line's state (null: none yet, and nothing is kept). Called on [scope]'s thread.
 */
class CatchUpVisit(
    private val scope: CoroutineScope,
    private val chief: Store.Part<ChiefOverview>,
    private val now: () -> Long = { Clock.System.now().toEpochMilliseconds() },
    private val settings: () -> Settings?,
) {
    private var front: Job? = null
    private var settling: Job? = null
    private var settlePending = false

    /** The app came to the front ([on]) or left it. */
    fun front(on: Boolean) {
        front?.cancel()
        front = scope.launch {
            came(on)
            while (on) {
                delay(CatchUp.TICK_MS)
                came(true) // a gap far longer than a minute is being away too
            }
        }
    }

    private suspend fun came(inFront: Boolean) {
        val settings = settings() ?: return
        val was = quietly { settings.catchUp.first() }
        val at = now()
        quietly { settings.changeCatchUp { if (inFront) CatchUp.came(it, at) else CatchUp.seen(it, at) } } // a write that fails: not kept
        val kept = quietly { settings.catchUp.first() }
        if (!inFront) return
        if (was != null && kept != null && CatchUp.turnedOn(was, kept)) settlePending = true
        if (kept?.on == false) settlePending = false // opened since: nothing is left to settle
        // The read starts after this call: what it says is what botdot holds now.
        if (settlePending && settling?.isActive != true) settling = scope.launch {
            if (quietly { CatchUp.settleOnRead(chief, settings) } == true) settlePending = false
        }
    }

    /** The owner opened [what] (the Chief's chat, Needs you, a bot's chat), any way: the line that points to it ends ([CatchUp.opened]). */
    fun opened(what: CatchUp.Opened) {
        val settings = settings() ?: return
        scope.launch { quietly { settings.changeCatchUp { CatchUp.opened(it, chief.value.value?.catchUp, what) } } }
    }

    private suspend fun <T> quietly(block: suspend () -> T): T? = try { block() } catch (e: CancellationException) { throw e } catch (_: Exception) { null }
}
