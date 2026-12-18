package dev.botdot.app.widget

import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import dev.botdot.app.BotDotApp
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull

/**
 * The home-screen widget (ADR 301): a window on what the app already holds. What it keeps and when is the shared layer's
 * ([WidgetFollow], the iPhone's widget's too); this draws it when it changes.
 */
class WidgetSync(private val app: BotDotApp, private val keep: WidgetKeep) {
    private val component get() = ComponentName(app, BotWidget::class.java)
    private fun ids(): IntArray = AppWidgetManager.getInstance(app).getAppWidgetIds(component)

    /** Whether the owner put the widget on a home screen: until then nothing is kept and nothing is read for it. */
    private fun placed() = ids().isNotEmpty()

    private val follower by lazy { WidgetFollow(keep, app.store, app.feed.events, { app.api.value }, ::placed, ::draw) }

    /**
     * Follows the feed and what the app holds, until cancelled: the feed's service while it runs, and the app while it is in
     * front. A head comes with its card and goes when the card is answered; the Chief's unasked message is the line.
     */
    suspend fun follow() = follower.follow()

    /** The Chief's latest unasked message, read from its chats: when the app opens, after a hello, and on the widget's schedule. */
    suspend fun refreshLine() = follower.refreshLine()

    /** From the widget's own schedule, with nobody looking: reads what waits and the line again. */
    suspend fun refreshNow() {
        if (!placed()) return
        val server = withTimeoutOrNull(5_000) { app.api.filterNotNull().first() }?.baseUrl ?: return
        follower.refreshNow(server)
    }

    /** The account the app is on: another botdot's, and a signed-out or paused one's, are not shown or kept. */
    fun account(server: String?, blocked: Boolean) = follower.account(server, blocked)

    /** The last widget was taken off the home screen: nothing is kept. */
    fun removed() = follower.removed()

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
