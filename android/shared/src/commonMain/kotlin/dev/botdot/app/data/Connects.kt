package dev.botdot.app.data

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.sync.Mutex

/**
 * Where the Connect of each missing app's card stands, by ask (docs/api.md "A missing connected app", as the web page's
 * `connecting`), once for one botdot: Home's Needs you rows, Needs you and a chat's cards all read it, on Android and the
 * iPhone (ADR 242). Connect opens the app's sign-in page in the browser; as the app comes back to the front ([check])
 * each Connect that waits asks how the connection stands, and its card goes once it is connected.
 */
class Connects internal constructor(private val refreshNeeds: suspend () -> Unit) {
    /** One Connect: [step] where it stands, and [error] why it did not go when it failed. */
    data class At(val step: NeedsRows.Step, val error: String? = null)

    private val _at = MutableStateFlow<Map<String, At>>(emptyMap())
    /** Each Connect pressed, by its card's id. */
    val at: StateFlow<Map<String, At>> = _at.asStateFlow()
    private val checking = Mutex()

    /**
     * The card [a]'s main button pressed, on the botdot of [api] (null: none is reached). Open Apps, and Connect on a botdot without connect cards ([features]), leave the
     * Apps screen to the app ([NeedsRows.Press.Apps]). Connect asks botdot for the app's sign-in page
     * (`POST /api/asks/:id/connect`) and waits for it there ([NeedsRows.Press.Page], for the browser); an app with no
     * sign-in is connected at once. A refusal says why on the card and Try again on its button, and what waits is read again.
     */
    @Throws(Exception::class)
    suspend fun press(api: Api?, a: Ask, features: Collection<String>?): NeedsRows.Press {
        if (a.act == null) return NeedsRows.Press.Done
        if (NeedsRows.opensApps(a, features)) return NeedsRows.Press.Apps
        if (_at.value[a.id]?.step == NeedsRows.Step.OPENING) return NeedsRows.Press.Done
        set(a.id, At(NeedsRows.Step.OPENING))
        return try {
            val c = (api ?: throw ApiException(tr("Can't reach botdot."))).connectAsk(a.id)
            val url = c.redirectUrl
            if (c.outcome == AskConnect.Outcome.Connected || url == null) {
                drop(a.id)
                refresh()
                NeedsRows.Press.Done
            } else {
                set(a.id, At(NeedsRows.Step.WAITING))
                NeedsRows.Press.Page(url)
            }
        } catch (e: CancellationException) {
            drop(a.id)
            throw e
        } catch (e: Exception) {
            set(a.id, At(NeedsRows.Step.FAILED, e.message ?: couldNot(a)))
            refresh()
            NeedsRows.Press.Done
        }
    }

    /** The sign-in page of [a]'s Connect could not be opened on the phone: its button says Try again. */
    fun notOpened(a: Ask) = set(a.id, At(NeedsRows.Step.FAILED, couldNot(a)))

    /**
     * Back in the app: how each Connect that waits stands (`GET /api/asks/:id/connect`). Connected, or answered elsewhere
     * meanwhile (404): the card goes with the next list. Failed or expired: its button again. Still waiting: as it was.
     * Asked again while it asks (Home and Needs you both come back to the front), the one check already going answers.
     */
    @Throws(Exception::class)
    suspend fun check(api: Api?) {
        if (api == null || !checking.tryLock()) return
        try { checkNow(api) } finally { checking.unlock() }
    }

    private suspend fun checkNow(api: Api) {
        val waiting = _at.value.filterValues { it.step == NeedsRows.Step.WAITING }.keys.toList()
        if (waiting.isEmpty()) return
        var changed = false
        for (id in waiting) {
            val s = try { api.askConnectStatus(id) } catch (e: CancellationException) { throw e } catch (e: Exception) {
                if ((e as? ApiException)?.status == 404) AskConnect(settled = true) else null
            } ?: continue
            when (s.outcome) {
                AskConnect.Outcome.Connected -> { drop(id); changed = true }
                AskConnect.Outcome.Ended -> drop(id)
                AskConnect.Outcome.Waiting -> {}
            }
        }
        if (changed) refresh()
    }

    /** Another botdot: no Connect of this one stands. */
    internal fun clear() { _at.value = emptyMap() }

    private fun set(id: String, at: At) = _at.update { it + (id to at) }
    private fun drop(id: String) = _at.update { it - id }
    private suspend fun refresh() { try { refreshNeeds() } catch (e: CancellationException) { throw e } catch (_: Exception) {} }
    private fun couldNot(a: Ask) = tr("Couldn't connect {name}.", "name" to a.appName)

    companion object {
        /** The card's main button as it reads now: "Opening…" while it opens, "Try again" after it failed, else its own [label]. */
        fun button(at: At?, label: String): String = when (at?.step) {
            NeedsRows.Step.OPENING -> tr("Opening…")
            NeedsRows.Step.FAILED -> tr("Try again")
            else -> label
        }

        /** The card's line under its title: that it waits for the sign-in, or nothing. */
        fun line(at: At?): String? = if (at?.step == NeedsRows.Step.WAITING) tr("Waiting for sign-in") else null

        /** Why the last Connect did not go, in Composio's or botdot's words, or null. */
        fun error(at: At?): String? = at?.takeIf { it.step == NeedsRows.Step.FAILED }?.error
    }
}
