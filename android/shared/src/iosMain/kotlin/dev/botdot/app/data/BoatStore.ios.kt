package dev.botdot.app.data

import kotlinx.coroutines.Job
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull

/**
 * A bot's boat.dev desktop on the iPhone (#564), for the botdot of [home]: its [BoatDesk] with the botdot's features
 * from Home's Store, asked for at once and again while it is open. [watch] hands the screen a new [BoatState] after
 * every change, on the main thread. [close] it when the screen goes: the asking, which keeps the machine on, ends.
 */
class BoatStore(home: HomeStore, botId: String) {
    private val scope = MainScope()
    private val desk = BoatDesk(home.api, botId, scope, home.store.version.value)

    init {
        desk.open()
    }

    /** Calls [onChange] with the desktop now and after every change, until the returned job is cancelled or [close]. */
    fun watch(onChange: (BoatState) -> Unit): Job = scope.launch { desk.state.collect { onChange(it) } }

    /** "Take control" or "Stop controlling". */
    fun control() = desk.control()

    /** "I'm done": whether the screen went back to the bot. */
    @Throws(Exception::class)
    suspend fun done(): Boolean = desk.done()

    fun close() = scope.cancel()

    companion object {
        /** How long [opens] waits for Home's Store to know the bots and the botdot's features. */
        private const val KNOWN_MS = 5_000L

        /**
         * Whether bot [botId]'s screen is its boat.dev desktop ([BoatPage.opens]), once Home's Store knows the bots and
         * the botdot's features: decided once, so the screen never changes page while it is open. Not known in time:
         * botdot's own screen page, which says why it can't open.
         */
        @Throws(Exception::class)
        suspend fun opens(home: HomeStore, botId: String): Boolean = withTimeoutOrNull(KNOWN_MS) {
            val bots = home.store.bots.value.filterNotNull().first()
            val features = home.store.version.value.filterNotNull().first().features
            BoatPage.opens(bots.firstOrNull { it.id == botId }, features)
        } ?: false
    }
}
