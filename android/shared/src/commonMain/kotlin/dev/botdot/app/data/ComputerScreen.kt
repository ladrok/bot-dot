package dev.botdot.app.data

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/**
 * A bot's computer screen, as the Android app's LiveScreen and the iPhone's ScreenView open it (#1371): botdot's own
 * screen page (noVNC) in a web view, which carries the app's session. Where it opens (running, its own screen off, or
 * started), the page's address, when "I'm done" shows (ADR 225) and what it sends, and the words of each state.
 */
object ComputerScreen {
    const val CHECKING = "checking"
    const val STARTING = "starting"
    const val RUNNING = "running"
    const val OFF = "off"
    const val ERROR = "error"
    const val RESETTING = "resetting"
    const val RESET = "reset"
    const val UPDATING = "updating"

    /**
     * Whether [bot] has this screen: a seat on the account's computer. A machine of its own on boat.dev shows another
     * page ([BoatPage]).
     */
    fun opens(bot: Bot): Boolean = bot.computer == "linux"

    /** The server's `features` entry for the viewer of an own PC's screens (ADR 335): an older server has none. */
    const val OWN_PC_VIEWER = "own-pc-viewer"

    /**
     * Whether the Android app offers [bot]'s screen: the account's computer, or the owner's own PC (ADR 335) on a server
     * that carries its viewer.
     */
    fun shows(bot: Bot?, features: List<String>?): Boolean =
        bot?.computer == "linux" || (bot?.computer == "own" && features?.contains(OWN_PC_VIEWER) == true)

    /**
     * Whether "Its screen" shows for [bot]: this screen ([shows]), or the desktop of its machine on boat.dev ([BoatPage]).
     */
    fun offers(bot: Bot?, features: List<String>?): Boolean = shows(bot, features) || BoatPage.opens(bot, features)

    /** The screen's title: the bot's emoji and name, as Android's. */
    fun title(bot: Bot): String = "${bot.emoji} ${bot.name}"

    /** A state the screen is in, the server's words for the computer, and why it couldn't start. */
    data class Opened(val state: String, val info: ComputerInfo? = null, val error: String? = null)

    /** The session's cookie the page and its WebSocket carry through the front door (ADR 028). */
    data class Cookie(val name: String, val value: String, val secure: Boolean) {
        /** As Android's CookieManager takes it. */
        val header: String get() = "$name=$value; Path=/; Secure; HttpOnly"
    }

    /**
     * Where the screen opens: a running computer shows its screen, or says its own screen is off (#134), started only
     * when asked, rather than a viewer that can't connect. Any other is started; [starting] is told so first, with what
     * the server said of it (null when that read failed).
     */
    @Throws(Exception::class)
    suspend fun open(api: Api, botId: String, starting: (ComputerInfo?) -> Unit = {}): Opened {
        val found = quietly { api.computer(botId) }
        // An own PC is not started from here: its screen shows the viewer's own note while the PC is away, its screen is off,
        // or its connector is old, and its off screen is started with "Start its screen" (ADR 335).
        if (found?.kind == "own") return Opened(if (found.screenOff != null) OFF else RUNNING, found)
        if (found?.state == "running") return Opened(if (found.screenOff != null) OFF else RUNNING, found)
        starting(found)
        return start(api, botId).copy(info = found)
    }

    /** Starts its computer and its screen: running, or the error and why. */
    @Throws(Exception::class)
    suspend fun start(api: Api, botId: String): Opened = try {
        api.startComputer(botId)
        Opened(RUNNING)
    } catch (e: CancellationException) {
        throw e
    } catch (e: Exception) {
        Opened(ERROR, error = e.message)
    }

    /** "I'm done" (ADR 225): shown while the owner has control of a running screen, on a botdot with `screen-done`. */
    fun canHandBack(state: String, control: Boolean, features: List<String>?): Boolean =
        state == RUNNING && control && features?.contains(SCREEN_DONE) == true

    /** Hands the screen back to the bot, whose last run carries on: null once it went, or why not in the server's words. */
    @Throws(Exception::class)
    suspend fun handBack(api: Api, botId: String): String? = try {
        api.computerDone(botId)
        null
    } catch (e: CancellationException) {
        throw e
    } catch (e: Exception) {
        e.message ?: tr("Couldn't hand it back")
    }

    /** The page's address: watching only, or with [control] taps and typing go to the bot's screen. */
    fun url(api: Api, botId: String, control: Boolean): String = api.screenUrl(botId, control)

    /** The cookie for the page, or null without a session (a botdot with no front door). */
    fun cookie(api: Api): Cookie? =
        api.session?.token(api.baseUrl)?.let { Cookie(Session.COOKIE, it, api.baseUrl.startsWith("https://")) }

    /** What the button that takes or gives up control reads. */
    fun controlLabel(control: Boolean): String = if (control) tr("Stop controlling") else tr("Take control")

    /** The line under the spinner while it waits. */
    fun waitLine(state: String): String = when (state) {
        STARTING -> tr("Starting its computer…")
        RESETTING -> tr("Resetting…")
        UPDATING -> tr("Updating…")
        else -> ""
    }

    /** Why it couldn't start: the server's words, or the app's. */
    fun errorLine(error: String?): String = error ?: tr("Couldn't start its computer.")

    /** What the button that starts its own screen reads: the server's word, or the app's. */
    fun startLabel(info: ComputerInfo?): String = info?.screenOff?.start?.ifBlank { null } ?: tr("Start its screen")

    /** Reset (#107): on a running or failed screen, never on the owner's own PC. */
    fun resets(state: String, info: ComputerInfo?): Boolean = (state == RUNNING || state == ERROR) && info?.kind != "own"

    /** What the screen says once Reset erased it: the account's computer for every bot, or, on a server from before, the bot's own. */
    fun resetLine(info: ComputerInfo?): String =
        if (info?.resetsAll == true) tr("The account's computer was erased. The next computer tool of any bot starts it again, fresh.")
        else tr("Its computer was erased. The next run starts from a fresh desktop.")

}

/** [read]'s answer, or null when it failed; a cancellation goes on. */
private suspend fun <T> quietly(read: suspend () -> T): T? = try {
    read()
} catch (e: CancellationException) {
    throw e
} catch (_: Exception) {
    null
}

/**
 * One bot's screen while it is open, on the iPhone: what it shows ([ScreenState]), from the same rules as Android's
 * LiveScreen ([ComputerScreen]). [features] are the botdot's, for "I'm done".
 */
class ScreenDesk(private val api: Api, val botId: String, private val scope: CoroutineScope, private val features: StateFlow<VersionInfo?>) {
    private data class Own(val state: String = ComputerScreen.CHECKING, val control: Boolean = false, val info: ComputerInfo? = null,
        val error: String? = null, val notice: String? = null, val noticeId: Int = 0, val closed: Boolean = false,
        /** "I'm done" is on its way: not sent twice. */
        val handing: Boolean = false,
        /** What happened for a moment on the open screen (a copy, a reset or update that failed); new with each [toastId]. */
        val toast: String? = null, val toastId: Int = 0) {
        fun say(text: String) = copy(toast = text, toastId = toastId + 1)
    }

    private val own = MutableStateFlow(Own())

    val state: StateFlow<ScreenState> = combine(own, features) { o, v -> of(o, v?.features) }
        .stateIn(scope, SharingStarted.Eagerly, of(Own(), features.value?.features))

    private fun of(o: Own, features: List<String>?) = ScreenState(
        o.state, o.control, o.info, o.error,
        url = if (o.state == ComputerScreen.RUNNING) ComputerScreen.url(api, botId, o.control) else null,
        handBack = ComputerScreen.canHandBack(o.state, o.control, features) && !o.handing && !o.closed,
        notice = o.notice, noticeId = o.noticeId, closed = o.closed, toast = o.toast, toastId = o.toastId,
    )

    /** Opens the screen ([ComputerScreen.open]). */
    fun open() {
        scope.launch {
            val o = ComputerScreen.open(api, botId) { found -> own.update { it.copy(state = ComputerScreen.STARTING, info = found) } }
            own.update { it.copy(state = o.state, info = o.info, error = o.error) }
        }
    }

    /** "Start its screen", when its own screen is off. */
    fun start() {
        if (own.value.state != ComputerScreen.OFF) return
        own.update { it.copy(state = ComputerScreen.STARTING) }
        scope.launch {
            val o = ComputerScreen.start(api, botId)
            own.update { it.copy(state = o.state, error = o.error) }
            // The server's words read again, as Android's: kept as they were when that read fails.
            if (o.state == ComputerScreen.RUNNING) describe()
        }
    }

    /** "Take control" or "Stop controlling", on a running screen. */
    fun control() {
        own.update { if (it.state == ComputerScreen.RUNNING) it.copy(control = !it.control) else it }
    }

    /**
     * "I'm done": whether the screen went back to the bot. The owner said they are done, so the screen closes whatever
     * the server answers (#1743); if it did not go back, the notice carries why, for the app to show once the screen is gone.
     */
    @Throws(Exception::class)
    suspend fun done(): Boolean {
        // Checked and claimed in one step (a compare-and-set): of two taps at once, from any thread, one sends it.
        var claimed = false
        own.update {
            // Not while one is on its way, nor once it went back: a tap that comes after the first one's answer sends nothing.
            claimed = !it.handing && !it.closed && ComputerScreen.canHandBack(it.state, it.control, features.value?.features)
            if (claimed) it.copy(handing = true) else it
        }
        if (!claimed) return false
        val failed = try {
            ComputerScreen.handBack(api, botId)
        } catch (e: CancellationException) {
            // Cancelled (the screen left): let go, saying nothing went wrong.
            own.update { it.copy(handing = false) }
            throw e
        }
        // Let go together with what it came to: no moment when it is neither on its way nor closed.
        own.update { if (failed == null) it.copy(handing = false, closed = true) else it.copy(handing = false, closed = true, notice = failed, noticeId = it.noticeId + 1) }
        return failed == null
    }

    /** The cookie the page carries ([ComputerScreen.cookie]). */
    fun cookie(): ComputerScreen.Cookie? = ComputerScreen.cookie(api)

    /** The server's words for the computer read again; kept as they were when that read fails. */
    private suspend fun describe() {
        val info = quietly { api.computer(botId) }
        if (info != null) own.update { it.copy(info = info) }
    }

    /** What [call] threw, as the screen says it: the server's words, or [otherwise]; null once it went. */
    private suspend fun failed(otherwise: String, call: suspend () -> Unit): String? = try {
        call()
        null
    } catch (e: CancellationException) {
        throw e
    } catch (e: Exception) {
        e.message ?: otherwise
    }

    /**
     * Reset, once the owner said yes to [ScreenState.resetWords]: erases the account's computer for every bot that works on
     * it, or, on a server from before, the bot's own (#107). A failure leaves the screen as it was and says why.
     */
    @Throws(Exception::class)
    suspend fun reset() {
        // Checked and claimed in one step: of two taps at once, one sends it.
        var before: Own? = null
        own.update {
            before = if (ComputerScreen.resets(it.state, it.info)) it else null
            if (before != null) it.copy(state = ComputerScreen.RESETTING, control = false) else it
        }
        val was = before ?: return
        val why = failed(tr("Couldn't reset")) { if (was.info?.resetsAll == true) api.resetAccountComputer() else api.resetComputer(botId) }
        if (why == null) { own.update { it.copy(state = ComputerScreen.RESET) }; describe() }
        else own.update { it.copy(state = was.state).say(why) }
    }

    /** Update, once the owner said yes: the account's computer made again from the newer desktop the server offers. */
    @Throws(Exception::class)
    suspend fun update() {
        var claimed = false
        own.update {
            claimed = it.state == ComputerScreen.RUNNING && it.info?.update != null
            if (claimed) it.copy(state = ComputerScreen.UPDATING, control = false) else it
        }
        if (!claimed) return
        var answer: ComputerChanged? = null
        val why = failed(tr("Couldn't update")) { answer = api.updateAccountComputer() }
        val r = answer
        if (why != null || r == null) { own.update { it.copy(state = ComputerScreen.RUNNING).say(why ?: tr("Couldn't update")) }; return }
        own.update {
            val next = it.copy(state = if (r.state == ComputerScreen.RUNNING) ComputerScreen.RUNNING else ComputerScreen.ERROR, error = if (r.updated) it.error else r.error)
            r.error?.let(next::say) ?: next
        }
        describe()
    }

    /** Copy its files: the home of the bot's old computer of its own into its folder on the account's computer. */
    @Throws(Exception::class)
    suspend fun copyOld() {
        if (own.value.info?.old == null) return
        var copied = ""
        val why = failed(tr("Couldn't copy its files")) { copied = api.copyOldComputer(botId).copied }
        own.update { it.say(why ?: tr("Copied into {place}", "place" to copied)) }
    }

    /** Erase it, once the owner said yes to [OldComputer.confirm]: the bot's old computer of its own is gone. */
    @Throws(Exception::class)
    suspend fun eraseOld() {
        if (own.value.info?.old == null) return
        val why = failed(tr("Couldn't erase it")) { api.resetComputer(botId) }
        if (why == null) describe() else own.update { it.say(why) }
    }
}

/**
 * What a bot's screen shows now: its [state] (ComputerScreen's), whether the owner has [control], the page's [url]
 * while it runs, whether "I'm done" shows ([handBack]), a [notice] (new with each [noticeId]; the app shows it once
 * the screen is gone), and [closed] once the owner said "I'm done", whether or not the screen went back to the bot.
 */
data class ScreenState(
    val state: String,
    val control: Boolean,
    val info: ComputerInfo?,
    val error: String?,
    val url: String?,
    val handBack: Boolean,
    val notice: String?,
    val noticeId: Int,
    val closed: Boolean,
    /** What happened on the open screen, said for a moment; new with each [toastId]. */
    val toast: String? = null,
    val toastId: Int = 0,
) {
    val waiting: Boolean get() = state == ComputerScreen.CHECKING || state == ComputerScreen.STARTING
    /** Take control and Stop controlling show only on a running screen. */
    val canControl: Boolean get() = state == ComputerScreen.RUNNING
    /** Its own screen is off: the server's line and a start button. */
    val off: Boolean get() = state == ComputerScreen.OFF
    val failed: Boolean get() = state == ComputerScreen.ERROR
    val waitLine: String get() = ComputerScreen.waitLine(state)
    val errorLine: String get() = ComputerScreen.errorLine(error)
    /** The server's line when its own screen is off, and its start button. */
    val offLine: String get() = info?.screenOff?.text.orEmpty()
    val startLabel: String get() = ComputerScreen.startLabel(info)
    val controlLabel: String get() = ComputerScreen.controlLabel(control)
    val doneLabel: String get() = tr("I'm done")

    /** Reset shows on a running or failed screen, not on the owner's own PC. */
    val resets: Boolean get() = ComputerScreen.resets(state, info)
    /** Reset's question, with [botName] for a server from before that erases the bot's own computer; its yes is never empty. */
    fun resetWords(botName: String): ComputerWords = (info ?: ComputerInfo()).resetWords(botName).let { it.copy(yes = it.yes.ifBlank { tr("Reset") }) }
    /** What the screen says once it was erased. */
    val resetLine: String get() = ComputerScreen.resetLine(info)
    /** Update's button while a newer desktop is offered and the screen runs; null without it. */
    val updateLabel: String? get() = info?.update?.takeIf { state == ComputerScreen.RUNNING }?.let { it.yes.ifBlank { tr("Update") } }
    /** Update's question, in the server's words. */
    val updateText: String get() = info?.update?.text.orEmpty()
    /** The bot's old computer of its own, kept and stopped until its files are copied and it is erased (#107). */
    val old: OldComputer? get() = info?.old
    val oldCopy: String get() = info?.old?.copy?.ifBlank { null } ?: tr("Copy its files")
    val oldErase: String get() = info?.old?.erase?.ifBlank { null } ?: tr("Erase it")
}
