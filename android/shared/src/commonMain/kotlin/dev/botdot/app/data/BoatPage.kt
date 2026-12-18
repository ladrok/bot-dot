package dev.botdot.app.data

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/**
 * The desktop of a bot's machine of its own on boat.dev (#564), as Android's BoatScreen and the iPhone's BoatView open
 * it: boat.dev's stream in a web view, from a new address botdot hands out each time the screen opens and again every
 * few minutes while it is open, which keeps the machine on. The address is shown, never kept.
 */
object BoatPage {
    /** The server's `features` entry for the desktop of a machine on boat.dev. */
    const val FEATURE = "boat-desktop"

    /** How often the desktop is asked for again while it is open: keeps the machine on, and is under boat.dev's 10 minutes. */
    const val ASK_AGAIN_MS = 4 * 60_000L

    /** How soon it is asked again while the machine is still starting. */
    const val STARTING_MS = 3_000L

    /** Whether [bot]'s screen is this page: a machine of its own on boat.dev, on a botdot that hands out its desktop. */
    fun opens(bot: Bot?, features: List<String>?): Boolean = bot?.computer == "boat" && features?.contains(FEATURE) == true

    /** The screen's title: the bot's emoji and name, or "Its screen" without one, as Android's. */
    fun title(name: String): String = name.ifBlank { tr("Its screen") }
}

/**
 * One bot's boat.dev desktop while it is open, on the iPhone: what it shows ([BoatState]), by the same rules as
 * Android's BoatScreen. [features] are the botdot's, for "I'm done". [open] starts asking; the asking ends with [scope].
 */
class BoatDesk(private val api: Api, val botId: String, private val scope: CoroutineScope, private val features: StateFlow<VersionInfo?>) {
    private data class Own(val url: String? = null, val control: Boolean = false, val error: String? = null,
        val handing: Boolean = false, val closed: Boolean = false, val notice: String? = null, val noticeId: Int = 0) {
        /** "I'm done" can be sent now: the desktop shows, the owner has control, and none is on its way or went. */
        fun handsBack(features: List<String>?) =
            url != null && !handing && !closed && ComputerScreen.canHandBack(ComputerScreen.RUNNING, control, features)
    }

    private val own = MutableStateFlow(Own())
    private var asking: Job? = null

    val state: StateFlow<BoatState> = combine(own, features) { o, v -> of(o, v?.features) }
        .stateIn(scope, SharingStarted.Eagerly, of(Own(), features.value?.features))

    private fun of(o: Own, features: List<String>?) = BoatState(
        url = o.url, control = o.control, error = o.error,
        handBack = o.handsBack(features),
        notice = o.notice, noticeId = o.noticeId, closed = o.closed,
    )

    /**
     * Asks botdot for the desktop now and again while it is open: every few minutes while it runs, sooner while it
     * starts. A running desktop keeps the address it shows; a new one shows only after it stopped showing.
     */
    fun open() {
        if (asking != null) return
        asking = scope.launch {
            while (true) delay(ask())
        }
    }

    /** One ask, and how long until the next. */
    private suspend fun ask(): Long = try {
        val d = api.boatDesktop(botId)
        if (d.running) {
            own.update { it.copy(error = null, url = it.url ?: d.url) }
            BoatPage.ASK_AGAIN_MS
        } else {
            own.update { it.copy(error = null, url = null, control = false) }
            BoatPage.STARTING_MS
        }
    } catch (e: CancellationException) {
        throw e
    } catch (e: Exception) {
        own.update { it.copy(url = null, control = false, error = e.message ?: tr("Couldn't open its screen.")) }
        BoatPage.ASK_AGAIN_MS
    }

    /** "Take control" or "Stop controlling", while the desktop shows. */
    fun control() {
        own.update { if (it.url != null) it.copy(control = !it.control) else it }
    }

    /**
     * "I'm done" (ADR 225): hands the screen back to the bot, whose last run carries on. The screen closes whatever
     * botdot answers (#1743); when it did not go back, the notice carries why. Whether it went back.
     */
    @Throws(Exception::class)
    suspend fun done(): Boolean {
        var claimed = false
        own.update {
            claimed = it.handsBack(features.value?.features)
            if (claimed) it.copy(handing = true) else it
        }
        if (!claimed) return false
        val failed = try {
            ComputerScreen.handBack(api, botId)
        } catch (e: CancellationException) {
            own.update { it.copy(handing = false) }
            throw e
        }
        own.update { if (failed == null) it.copy(handing = false, closed = true) else it.copy(handing = false, closed = true, notice = failed, noticeId = it.noticeId + 1) }
        return failed == null
    }
}

/**
 * What a bot's boat.dev desktop shows now: boat.dev's stream at [url] while it runs, or [error], or a wait while it
 * starts; whether the owner has [control]; whether "I'm done" shows ([handBack]); a [notice] for the screen below once
 * this one is [closed].
 */
data class BoatState(
    val url: String?,
    val control: Boolean,
    val error: String?,
    val handBack: Boolean,
    val notice: String?,
    val noticeId: Int,
    val closed: Boolean,
) {
    /** Take control and Stop controlling show only while the desktop shows. */
    val canControl: Boolean get() = url != null
    val controlLabel: String get() = ComputerScreen.controlLabel(control)
    val doneLabel: String get() = tr("I'm done")
    /** The line under the spinner while its machine starts. */
    val waitLine: String get() = tr("Starting…")
}
