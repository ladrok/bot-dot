package dev.botdot.app.data

import kotlin.concurrent.Volatile
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.getAndUpdate
import kotlinx.coroutines.flow.updateAndGet

/**
 * The AI notice ([AiNotice]) between an app and what it sends, as public/ai-notice.js is on the web page: shown once signed
 * in, and again by a request that would go to a bot while it is not accepted ([Api.consent]), which waits for the answer.
 * "Not now" refuses that request with a sentence, so each place that sends keeps what it held, as for any refusal. [front]:
 * whether a screen can show it; without one (a reply in a notification) the request is refused at once.
 */
class AiConsent(private val settings: Settings, private val front: StateFlow<Boolean>) {
    private val _asking = MutableStateFlow<CompletableDeferred<Boolean>?>(null)
    /** The notice on screen, or null: every request that waits for it shares one. */
    val asking: StateFlow<CompletableDeferred<Boolean>?> = _asking

    // Accepted while the app runs, also where the phone could not write it down.
    @Volatile private var here = false
    private suspend fun accepted() = here || settings.aiNoticeSeenNow()

    /** The app is signed in: the notice shows, unless this phone accepted it. Once while the app runs: "Not now" also holds when the phone turns. */
    suspend fun start() { if (!started && !accepted()) show(); started = true }
    private var started = false

    /** Passes once the notice is accepted, asking when it can be shown; else throws the refusal. */
    suspend fun ask() {
        if (accepted()) return
        if (!front.value || !show().await()) throw refusal()
    }

    /** Passes only when it was accepted before: for what is sent from outside the app's screens. */
    suspend fun mustBeAccepted() { if (!accepted()) throw refusal() }

    private fun show(): CompletableDeferred<Boolean> {
        val question = _asking.updateAndGet { it ?: CompletableDeferred() }!!
        if (here) close(true) // Continue came in between
        return question
    }

    suspend fun accept() {
        here = true
        try { settings.setAiNoticeSeen() } catch (e: CancellationException) { throw e } catch (_: Exception) { /* asked again when the app next starts */ } finally { close(true) }
    }

    fun later() = close(false)

    private fun close(yes: Boolean) { _asking.getAndUpdate { null }?.complete(yes) }

    private fun refusal() = ApiException(AiNotice.refused, said = true)
}
