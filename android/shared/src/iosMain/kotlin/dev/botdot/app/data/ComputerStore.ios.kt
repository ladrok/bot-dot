package dev.botdot.app.data

import kotlinx.coroutines.Job
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.launch

/**
 * Settings → Computer on the iPhone (#2331): its [ComputerDesk] on Home's Store. [watch] hands the screen a new
 * [ComputerState] after every change, on the main thread; [poll] asks for the own PC again every few seconds until its job is
 * cancelled (while the screen is open). [close] it when Settings goes.
 */
class ComputerStore(home: HomeStore) {
    private val scope = MainScope()
    private val desk = ComputerDesk(home.api, home.store)

    fun watch(onChange: (ComputerState) -> Unit): Job = scope.launch { desk.state.collect { onChange(it) } }

    // Advanced switched in Settings shows or hides the own key and the own PC at once; the first value is the load's.
    init { scope.launch { Advanced.on.drop(1).collect { desk.takeAdvanced(it) } } }

    /** The own PC turns to Connected by itself: asked again every [OwnPcRules.POLL_MS] while the returned job runs. */
    fun poll(): Job = scope.launch { while (true) { delay(OwnPcRules.POLL_MS); runCatching { desk.reloadOwnPc() } } }

    @Throws(Exception::class) suspend fun load() = desk.load()
    @Throws(Exception::class) suspend fun move(to: String, copy: Boolean) = desk.move(to, copy)
    @Throws(Exception::class) suspend fun setSize(size: String) = desk.setSize(size)
    @Throws(Exception::class) suspend fun setBoatKey(key: String): Boolean = desk.setBoatKey(key)
    @Throws(Exception::class) suspend fun removeBoatKey(machines: String?) = desk.removeBoatKey(machines)
    @Throws(Exception::class) suspend fun makeLine() = desk.makeLine()
    @Throws(Exception::class) suspend fun removeOwnPc() = desk.removeOwnPc()

    fun close() = scope.cancel()
}
