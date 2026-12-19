package dev.botdot.app.data

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch

/**
 * What the Chief watches (ADR 248), the answer botdot waits for to a mail the owner sent with a tap among them (ADR 311):
 * chips under the Chief's chat on both phones (ADR 242), as on the web page. Read from botdot once its `features` have
 * `watches`, again on the feed's `watches` event with no bot (a bot's are its own chat's) and after a `reset`; an older
 * botdot is asked for none. [stop] takes one away at once and tells botdot; a stop it refuses is said ([say]) and the
 * list is read again, as botdot has it.
 */
class ChiefWatches(
    private val scope: CoroutineScope,
    private val api: () -> Api?,
    private val store: Store,
    private val say: (String) -> Unit,
) {
    private val _list = MutableStateFlow<List<Watch>>(emptyList())
    /** The Chief's watches as botdot last said, less the ones stopped here since. */
    val list: StateFlow<List<Watch>> = _list.asStateFlow()

    private fun offered() = FEATURE in store.version.value.value?.features.orEmpty()

    /** Reads them once the botdot is known to have them, and again whenever the feed says they changed; cancel to stop. */
    fun follow(events: Flow<FeedEvent>): Job = scope.launch {
        launch { store.version.value.map { FEATURE in it?.features.orEmpty() }.distinctUntilChanged().collect { if (it) read() } }
        events.collect { ev ->
            if (ev.type == "reset" || ev.type == "watches" && ev.data.str("botId").isEmpty()) read()
        }
    }

    /** As botdot has them now; nothing from an older botdot, and a failed read keeps what is shown. */
    suspend fun read() {
        val a = api() ?: return
        if (!offered()) return
        try { _list.value = a.chiefWatches() } catch (e: CancellationException) { throw e } catch (_: Exception) {}
    }

    /** ✕ on a chip: gone at once here, and on the server. */
    fun stop(id: String) {
        _list.value = _list.value.filterNot { it.id == id }
        scope.launch {
            val a = api() ?: return@launch
            try { a.stopChiefWatch(id) } catch (e: CancellationException) { throw e } catch (e: Exception) { say(e.message ?: tr("Couldn't stop it")); read() }
        }
    }

    companion object {
        const val FEATURE = "watches"
    }
}
