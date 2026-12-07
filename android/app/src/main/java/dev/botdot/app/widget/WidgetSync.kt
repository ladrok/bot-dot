package dev.botdot.app.widget

import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import dev.botdot.app.BotDotApp
import dev.botdot.app.data.isReplayOf
import dev.botdot.app.data.ChiefName
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull

/** The home-screen widget (ADR 301): a window on what the app already holds. It keeps its [WidgetState] and draws it when it changes. */
class WidgetSync(private val app: BotDotApp, private val keep: WidgetKeep) {
    private val component get() = ComponentName(app, BotWidget::class.java)
    private fun ids(): IntArray = AppWidgetManager.getInstance(app).getAppWidgetIds(component)

    /** Whether the owner put the widget on a home screen: until then nothing is kept and nothing is read for it. */
    private fun placed() = ids().isNotEmpty()

    private fun server(): String? = app.api.value?.baseUrl

    // Signed out or paused here: nothing is made from what the app still holds of the account.
    @Volatile private var blocked = false

    /** One change of what is kept, under the keep's lock; drawn when it changed. [server]: the botdot it was made for, nothing of another one is kept. */
    private fun commit(server: String, next: (WidgetState) -> WidgetState) {
        val changed = keep.change { held ->
            if (blocked || this.server() != server) held else next(WidgetModel.forServer(held, server) ?: WidgetState(server))
        }
        if (changed) draw()
    }

    /** What waits, from what the app holds now (read inside the lock, so a read made earlier never lands after a newer one). */
    private fun heads(server: String) = commit(server) { held ->
        val store = app.store
        val bots = store.bots.value.value
        WidgetModel.refreshed(held, server, store.chiefName.value.takeIf { it != ChiefName.role }, WidgetModel.waitingRead(bots, store.chief.value.value, store.needs.value.value, store.dashboard.value.value), bots.orEmpty())
    }

    /**
     * Follows the feed and what the app holds, until cancelled: the feed's service while it runs, and the app while it is in
     * front. A head comes with its card and goes when the card is answered; the Chief's unasked message is the line.
     */
    suspend fun follow(): Unit = coroutineScope {
        val store = app.store
        launch {
            combine(store.bots.value, store.chief.value, store.needs.value, store.dashboard.value, store.chiefName) { _, _, _, _, _ -> }.collect {
                if (placed()) server()?.let(::heads)
            }
        }
        var helloAt: String? = null
        app.feed.events.collect { ev ->
            if (!placed()) return@collect
            if (ev.type == "hello") {
                helloAt = (ev.data["lastEventId"] as? JsonPrimitive)?.contentOrNull
                launch { refreshLine() } // what the Chief wrote while the phone was away
                return@collect
            }
            val line = WidgetModel.lineOf(ev, isReplayOf(ev.id, helloAt), System.currentTimeMillis()) ?: return@collect
            server()?.let { s -> commit(s) { WidgetModel.withLine(it, line) } }
        }
    }

    /** The Chief's latest unasked message, read from its chats (the three written to last): when the app opens, after a hello, and on the widget's schedule. */
    suspend fun refreshLine() {
        if (!placed()) return
        val api = app.api.value ?: return
        val began = System.currentTimeMillis() // the phone's time: only set against when the feed's lines were heard
        val chats = try { api.chief().chats } catch (e: CancellationException) { throw e } catch (e: Exception) { null }
        val found = chats?.let { all ->
            WidgetModel.latest(all.sortedByDescending { it.updatedAt }.take(3).mapNotNull { c ->
                try { api.chiefChat(c.id, limit = 30) } catch (e: CancellationException) { throw e } catch (e: Exception) { null }
            })
        }
        commit(api.baseUrl) { it.copy(line = WidgetModel.settle(it.line, found, chats?.map { c -> c.id }, began)) }
    }

    /** From the widget's own schedule, with nobody looking: reads what waits and the line again. */
    suspend fun refreshNow() {
        if (!placed()) return
        val server = withTimeoutOrNull(5_000) { app.api.filterNotNull().first() }?.baseUrl ?: return
        val store = app.store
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
        if (keep.change { held -> WidgetModel.forAccount(held, server, blocked) }) draw()
    }

    /** The last widget was taken off the home screen: nothing is kept. */
    fun removed() { keep.change { null } }

    /** Draws what is kept on every widget. */
    fun draw() {
        if (!placed()) return
        // One draw at a time, each reading what is kept when its turn comes: the last to draw has drawn the newest state.
        app.scope.launch {
            drawing.withLock {
                val ids = ids().takeIf { it.isNotEmpty() } ?: return@withLock
                val server = try { app.settings.serverNow() } catch (e: CancellationException) { throw e } catch (e: Exception) { null }
                val state = server?.let { WidgetModel.forServer(keep.read(), it) }
                val views = withContext(Dispatchers.Default) { WidgetRender.views(app, state, app.figure.value) }
                AppWidgetManager.getInstance(app).updateAppWidget(ids, views)
            }
        }
    }

    private val drawing = Mutex()
}

/** The widget on the home screen. It only shows: nothing can be answered or changed from it. */
class BotWidget : AppWidgetProvider() {
    override fun onUpdate(context: Context, manager: AppWidgetManager, appWidgetIds: IntArray) {
        val app = BotDotApp.of(context)
        val done = goAsync()
        app.widget.draw() // what is kept, at once
        app.scope.launch {
            try { withTimeoutOrNull(8_000) { app.widget.refreshNow() } } finally { done.finish() }
        }
    }

    override fun onDisabled(context: Context) = BotDotApp.of(context).widget.removed()
}
