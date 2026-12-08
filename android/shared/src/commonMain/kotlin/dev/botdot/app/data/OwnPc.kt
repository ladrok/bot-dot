package dev.botdot.app.data

import kotlinx.serialization.Serializable
import kotlin.math.roundToInt
import kotlin.time.Clock
import kotlin.time.Instant

/**
 * The account's own PC as `GET /api/settings/own-pc` says it (ADR 330, `own-pc`): whether one is [linked] and its connector
 * [connected] now (since [since]) or away (since [awaySince]), and what the connector said of itself, never its key.
 * [reachable] is false for a botdot that only its own computer can reach: then no line can work.
 */
@Serializable
data class OwnPc(
    val linked: Boolean = false,
    val connected: Boolean = false,
    val since: String? = null,
    val awaySince: String? = null,
    val name: String? = null,
    val cpus: Int = 0,
    /** In bytes. */
    val memory: Long = 0,
    val system: String? = null,
    val version: String? = null,
    val linkedAt: String? = null,
    val reachable: Boolean = false,
    /** What the PC's screen setup is doing while it is connected (#2124, ADR 332); left out when it has nothing to say. */
    val screens: OwnPcScreens? = null,
)

/** The setup of an own PC's screens and browsers: [state] `installing`, `failed` or `ready`, and [text], the server's words for it in the owner's language. */
@Serializable
data class OwnPcScreens(val state: String = "", val text: String = "")

/** `POST /api/settings/own-pc/line`: the [line] to paste on the PC, the address of its [scriptUrl] to read first, and when it [expires] (ISO 8601, ten minutes on). */
@Serializable
data class OwnPcLine(val line: String = "", val scriptUrl: String = "", val expires: String = "")

/** What Settings → Computer says of the own PC (#2127), for both phones: when it shows, its words, the countdown, the place choices and the question before a move. */
object OwnPcRules {
    const val FEATURE = "own-pc"

    /** How often the state is asked again while its section is open: the PC turns to Connected by itself. */
    const val POLL_MS = 3_000L

    /** With Advanced on, on a server that knows the own PC. */
    fun shows(features: Collection<String>?, advanced: Boolean) = advanced && FEATURE in features.orEmpty()

    /** "Ubuntu · 4 CPUs · 8 GB": its name, and its CPUs and memory when the connector said them; never a price or a limit. */
    fun facts(pc: OwnPc): String = listOfNotNull(
        pc.name?.takeIf { it.isNotBlank() },
        if (pc.cpus > 0 && pc.memory > 0) tr("{cpus} CPUs · {memory} GB", "cpus" to pc.cpus, "memory" to maxOf(1, (pc.memory / (1024.0 * 1024 * 1024)).roundToInt())) else null,
    ).joinToString(" · ")

    /** The row's value: Connected, away since a time, or waiting for the first connection. "" before it is linked. */
    fun state(pc: OwnPc): String = when {
        !pc.linked -> ""
        pc.connected -> tr("Connected")
        pc.awaySince != null -> tr("Away since {when}", "when" to chatClock(pc.awaySince))
        else -> tr("Waiting for your PC…")
    }

    /** The screen setup's words under the Connected row, as the server says them: only while the PC is connected and it has something to say ("Setting up…", "failed at …"); null otherwise. */
    fun screens(pc: OwnPc): String? = if (pc.linked && pc.connected) pc.screens?.text?.takeIf { it.isNotBlank() } else null

    /** Whether the screen setup failed: its line is then drawn in the error colour. */
    fun screensFailed(pc: OwnPc) = screens(pc) != null && pc.screens?.state == "failed"

    /** Whether the state is the warning kind: away since a time. */
    fun away(pc: OwnPc) = pc.linked && !pc.connected && pc.awaySince != null

    /** The seconds a line is good for yet, from [now]; 0 once it ended or when its time can't be read. */
    fun secondsLeft(line: OwnPcLine?, now: Instant = Clock.System.now()): Long {
        val end = line?.expires?.let { runCatching { Instant.parse(it) }.getOrNull() } ?: return 0
        val ms = (end - now).inWholeMilliseconds
        return if (ms <= 0) 0 else (ms + 999) / 1000
    }

    /** "Expires in 9:59", and "This line has expired." once it did. */
    fun countdown(line: OwnPcLine?, now: Instant = Clock.System.now()): String {
        val s = secondsLeft(line, now)
        return if (s > 0) tr("Expires in {time}", "time" to "${s / 60}:${(s % 60).toString().padStart(2, '0')}") else tr("This line has expired.")
    }

    /** The choices of Where once the PC is linked: this machine, the PC, and the External Virtual PC only with the account's own boat.dev key (or while it is there). */
    fun places(where: ComputerPlace): List<Pair<String, String>> = listOf("linux" to tr("This machine"), "own" to tr("Own PC")) +
        (if (where.ownKey || where.place == "boat") listOf("boat" to tr("External Virtual PC")) else emptyList())

    /** A move to or from the PC starts empty, whatever the owner picks: its files stay where they are (copying them is not there yet). */
    fun movesEmpty(from: String, to: String) = from == "own" || to == "own"

    /** Whether the owner is asked before such a move: only when a bot has a computer that is left. */
    fun asksBeforeMove(from: String, to: String, bots: List<Bot>?) = movesEmpty(from, to) && bots.orEmpty().any { it.computer != "none" && it.computer.isNotEmpty() }

    /** What the question says: where the bots will work, and where their files stay. */
    fun moveQuestion(to: String): String = when {
        to == "own" -> tr("Your bots will work on your own PC, with empty folders. Their files stay where they are.")
        to == "boat" -> tr("Your bots will work on the External Virtual PC, with empty folders. Their files stay on your own PC.")
        else -> tr("Your bots will work here, with empty folders. Their files stay on your own PC.")
    }

    /** The question before the PC is removed. */
    fun removeQuestion(): String = tr("Remove this PC? Its connector stops and disables itself, and your bots can no longer reach it. Nothing else is deleted from it.")
}
