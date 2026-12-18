package dev.botdot.app.widget

import dev.botdot.app.data.Api
import dev.botdot.app.data.ChiefName
import dev.botdot.app.data.FeedEvent
import dev.botdot.app.data.Store
import dev.botdot.app.data.isReplayOf
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.emptyFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlin.concurrent.Volatile
import kotlin.time.Clock

/**
 * What keeps the home-screen widget's [WidgetState] (ADR 301), for Android's widget and the iPhone's alike: what waits,
 * read from the app's [store], and the Chief's latest unasked line, from the feed's [events] and the Chief's chats.
 * Every change is one step of the [keep]; [drawn] is told when one changed anything, to draw the widgets again.
 * Nothing is read or kept while [placed] says no widget is on a home screen. [api] is the botdot the app is on now.
 */
class WidgetFollow(
    private val keep: WidgetKeep,
    private val store: Store,
    private val events: Flow<FeedEvent>,
    private val api: () -> Api?,
    private val placed: () -> Boolean,
    private val drawn: () -> Unit,
) {
    // Signed out or paused here: nothing is made from what the app still holds of the account.
    @Volatile private var blocked = false

    private fun server(): String? = api()?.baseUrl

    private fun now(): Long = Clock.System.now().toEpochMilliseconds()

    /** One change of what is kept, under the keep's lock; drawn when it changed. [server]: the botdot it was made for, nothing of another one is kept. */
    private fun commit(server: String, next: (WidgetState) -> WidgetState) {
        val changed = keep.change { held ->
            if (blocked || server() != server) held else next(WidgetModel.forServer(held, server) ?: WidgetState(server))
        }
        if (changed) drawn()
    }

    /** What waits, from what the app holds now (read inside the lock, so a read made earlier never lands after a newer one). */
    private fun heads(server: String) = commit(server) { held ->
        val bots = store.bots.value.value
        WidgetModel.refreshed(held, server, store.chiefName.value.takeIf { it != ChiefName.role }, WidgetModel.waitingRead(bots, store.chief.value.value, store.needs.value.value, store.dashboard.value.value), bots.orEmpty())
    }

    /** What waits, from what the app holds now: when it changes, and when a widget was found on a home screen. */
    fun look() { if (placed()) server()?.let(::heads) }

    /**
     * Follows the feed and what the app holds, until cancelled: a head comes with its card and goes when the card is
     * answered; the Chief's unasked message is the line.
     */
    @Throws(Exception::class)
    suspend fun follow(): Unit = coroutineScope {
        launch {
            combine(store.bots.value, store.chief.value, store.needs.value, store.dashboard.value, store.chiefName) { _, _, _, _, _ -> }.collect { look() }
        }
        var helloAt: String? = null
        events.collect { ev ->
            if (!placed()) return@collect
            if (ev.type == "hello") {
                helloAt = (ev.data["lastEventId"] as? JsonPrimitive)?.contentOrNull
                launch { refreshLine() } // what the Chief wrote while the phone was away
                return@collect
            }
            val line = WidgetModel.lineOf(ev, isReplayOf(ev.id, helloAt), now()) ?: return@collect
            server()?.let { s -> commit(s) { WidgetModel.withLine(it, line) } }
        }
    }

    /** The Chief's latest unasked message, read from its chats (the three written to last): when the app opens, after a hello, and on the widget's schedule. */
    @Throws(Exception::class)
    suspend fun refreshLine() {
        if (!placed()) return
        val api = api() ?: return
        val began = now() // the phone's time: only set against when the feed's lines were heard
        val chats = try { api.chief().chats } catch (e: CancellationException) { throw e } catch (e: Exception) { null }
        val found = chats?.let { all ->
            WidgetModel.latest(all.sortedByDescending { it.updatedAt }.take(3).mapNotNull { c ->
                try { api.chiefChat(c.id, limit = 30) } catch (e: CancellationException) { throw e } catch (e: Exception) { null }
            })
        }
        commit(api.baseUrl) { it.copy(line = WidgetModel.settle(it.line, found, chats?.map { c -> c.id }, began)) }
    }

    /** From the widget's own schedule, with nobody looking: reads what waits on [server] and the line again. */
    @Throws(Exception::class)
    suspend fun refreshNow(server: String) {
        if (!placed()) return
        coroutineScope {
            listOf(async { store.bots.refresh() }, async { store.chief.refresh() }, async { store.needs.refresh() }, async { store.dashboard.refresh() })
                .awaitAll()
        }
        heads(server)
        refreshLine()
    }

    /** The account the app is on: another botdot's, and a signed-out or paused one's, are not shown or kept. */
    fun account(server: String?, blocked: Boolean) {
        this.blocked = blocked
        if (keep.account(server, blocked)) drawn()
    }

    /** The last widget was taken off the home screen: nothing is kept. */
    fun removed() { if (keep.change { null }) drawn() }
}

/**
 * The iPhone widget's own read on its schedule, with the app not running (ADR 301's four a day, as Android's
 * `updatePeriodMillis`): what waits on [api]'s botdot and the Chief's line, for at most [READ_MS]. Only for the account
 * the app keeps the widget's state of: one signed out, paused or left is read for by nobody.
 */
class WidgetRead(private val api: Api, private val keep: WidgetKeep) {
    /** Reads and keeps; says whether what is kept changed. */
    @Throws(Exception::class)
    suspend fun now(): Boolean = coroutineScope {
        if (keep.read()?.server != api.baseUrl) return@coroutineScope false
        val job = Job(coroutineContext[Job])
        try {
            val store = Store(CoroutineScope(coroutineContext + job), MutableStateFlow(api))
            var changed = false
            val follow = WidgetFollow(keep, store, emptyFlow(), { api }, { true }, { changed = true })
            withTimeoutOrNull(READ_MS) { follow.refreshNow(api.baseUrl) }
            changed
        } finally {
            job.cancel()
        }
    }

    companion object {
        const val READ_MS = 8_000L
        /** Four reads a day, as Android's `updatePeriodMillis`: the app has it drawn again whenever what it shows changes. */
        const val EVERY_MS = 6 * 60 * 60 * 1000L

        /** Whether the widget's own read is due at [now], the last one having been at [last] (epoch ms; 0: never, or a clock set back). */
        fun due(last: Long, now: Long): Boolean = last <= 0 || now < last || now - last >= EVERY_MS
    }
}
