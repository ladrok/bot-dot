package dev.botdot.app.widget

import dev.botdot.app.data.Bot
import dev.botdot.app.data.ChiefName
import dev.botdot.app.data.ChiefChat
import dev.botdot.app.data.ChiefMessage
import dev.botdot.app.data.ChiefOverview
import dev.botdot.app.data.Dashboard
import dev.botdot.app.data.FeedEvent
import dev.botdot.app.data.Needs
import dev.botdot.app.data.PushNotices
import dev.botdot.app.data.Waiting
import dev.botdot.app.data.isTrue
import dev.botdot.app.data.plainText
import dev.botdot.app.data.tr
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.atomicfu.locks.SynchronizedObject
import kotlinx.atomicfu.locks.synchronized
import kotlin.time.Instant
import io.ktor.http.decodeURLQueryComponent
import io.ktor.http.encodeURLParameter

/** One head in the widget's row: a bot in its colour with its hat (null [bot]: the Chief of Staff, drawn as in a notification). */
@Serializable
data class WidgetHead(val bot: String? = null, val color: String? = null, val outfit: JsonElement? = null, val name: String? = null)

/**
 * The first line of the Chief's latest unasked message, the chat it is in ("chief:<chatId>") and when it was written
 * (epoch ms, the server's time: [at], 0 when it is not known). [heard] is the phone's own time when the feed brought it
 * (0 for a line read from the chats): the two clocks are never compared with each other.
 */
@Serializable
data class WidgetLine(val text: String, val chat: String, val at: Long = 0, val heard: Long = 0)

/**
 * All the widget shows (ADR 301), kept on the phone so that it can be drawn without the app running: the [heads] of the
 * bots that wait in Needs you ([more]: there are more than the row holds), the Chief's latest unasked [line], and the
 * Chief's name. [server] is the botdot it was made from: what another botdot held is never shown.
 */
@Serializable
data class WidgetState(
    val server: String,
    val heads: List<WidgetHead> = emptyList(),
    val more: Boolean = false,
    val line: WidgetLine? = null,
    val chief: String? = null,
)

/**
 * The few words a widget says, in the account's language as the app last knew it: kept beside the [WidgetState] for a
 * widget drawn where the app's dictionary is not (the iPhone's widget, another process).
 */
@Serializable
data class WidgetWords(val chief: String, val more: String, val bot: String)

/** A place in the widget's row. */
sealed interface WidgetPlace {
    data class Head(val head: WidgetHead) : WidgetPlace
    /** The fifth place when more bots wait than the row holds: a mark, never a number. */
    data object More : WidgetPlace
    /** Nothing waits: the Chief's head and its name ([name] null: the role's own). */
    data class Chief(val name: String?) : WidgetPlace
}

/** What the widget keeps and shows, as plain data (the views and the provider only draw it). */
object WidgetModel {
    /** The row holds five places: with more bots waiting, the fifth is a mark for "more". */
    const val PLACES = 5
    /** The longest line kept; the view shortens it to its own width. */
    // Not LINE_MAX: a C macro of that name stops the framework's Objective-C header from declaring it.
    const val LONGEST_LINE = 300

    /** What the mark for "more" says aloud. */
    fun moreSays(): String = tr("More bots wait for you")

    /** The widget's words now, in the app's language. */
    fun words(): WidgetWords = WidgetWords(ChiefName.role, moreSays(), tr("A bot"))

    /** What a place says aloud: its bot's name, the Chief's, or the mark's words. */
    fun says(p: WidgetPlace, w: WidgetWords): String = when (p) {
        is WidgetPlace.Head -> p.head.name ?: if (p.head.bot == null) w.chief else w.bot
        WidgetPlace.More -> w.more
        is WidgetPlace.Chief -> p.name ?: w.chief
    }

    /** The name shown beside the Chief's head when nothing waits ([WidgetPlace.Chief]): its name, or the role's. */
    fun chiefName(p: WidgetPlace.Chief, w: WidgetWords): String = p.name ?: w.chief

    /** The heads of the bots with something in Needs you, one each, in the order of Needs you; the second of the pair: more wait than the row holds. */
    fun heads(waiting: List<Waiting>, bots: List<Bot> = emptyList()): Pair<List<WidgetHead>, Boolean> {
        val seen = LinkedHashMap<String?, WidgetHead>()
        waiting.forEach { w -> seen.getOrPut(w.bot) { WidgetHead(w.bot, w.color.takeIf { w.bot != null }, w.outfit, bots.firstOrNull { it.id == w.bot }?.name) } }
        val all = seen.values.toList()
        return if (all.size > PLACES) all.take(PLACES - 1) to true else all to false
    }

    /** The places of the row. Nothing waiting: the Chief's head and its name, with the line under them if there is one. */
    fun places(s: WidgetState): List<WidgetPlace> =
        if (s.heads.isEmpty()) listOf(WidgetPlace.Chief(s.chief))
        else s.heads.map<WidgetHead, WidgetPlace> { WidgetPlace.Head(it) } + if (s.more) listOf(WidgetPlace.More) else emptyList()

    /** What a tap on a place opens (Notifier.EXTRA_OPEN): the bot's chat, or the Chief's latest. The mark for "more" opens Needs you. */
    fun opens(p: WidgetPlace): String = when (p) {
        is WidgetPlace.Head -> p.head.bot?.let { "bot:$it" } ?: PushNotices.CHIEF_LATEST
        WidgetPlace.More -> "needs"
        is WidgetPlace.Chief -> PushNotices.CHIEF_LATEST
    }

    /** The first line of a message in plain words (a heading or a bold word loses its marks); null when it has none. Cut on a character, not in the middle of one. */
    fun firstLine(markdown: String): String? {
        val line = plainText(markdown).lineSequence().firstOrNull { it.isNotBlank() }?.trim() ?: return null
        if (line.length <= LONGEST_LINE) return line
        val end = if (line[LONGEST_LINE - 1].isHighSurrogate()) LONGEST_LINE - 1 else LONGEST_LINE
        return line.substring(0, end)
    }

    private fun timeOf(iso: String?): Long? = iso?.let { runCatching { Instant.parse(it).toEpochMilliseconds() }.getOrNull() }

    /**
     * The line a feed event brings: the Chief's own unasked message, announced as `chief_reply` with `unasked: true`.
     * Its server time is the event's `at`, which every event has: when the server announced it, on the same clock as a
     * message's `at` in the chats. If an event has none, the time is 0 (unknown), never the phone's clock; [now] is the
     * phone's time, kept only as when the line was heard.
     * Not one the owner asked for, a reply that failed or was stopped, a bot's message in the chat, a side answer, or one
     * the feed replays (what the Chief wrote while the phone was away is read again, [latest]).
     */
    fun lineOf(ev: FeedEvent, replay: Boolean, now: Long): WidgetLine? {
        if (ev.type != "chief_reply" || replay) return null
        val d = ev.data
        fun value(key: String) = (d[key] as? kotlinx.serialization.json.JsonPrimitive)?.takeIf { it.isString }?.content.orEmpty()
        if (!isTrue(d["unasked"]) || value("status") != "success" || d["from"] is JsonObject || isTrue(d["btw"])) return null
        val chat = value("chatId").ifBlank { return null }
        val text = firstLine(value("text")) ?: return null
        return WidgetLine(text, "chief:$chat", timeOf(value("at")) ?: 0, heard = now)
    }

    /**
     * What the server counts as the Chief's own unasked message (lib/chief.js: `m.unasked || m.kept || m.job`): a look's,
     * a page's keeping run's and a job's report. The feed announces all three with `unasked: true`, so the line read from
     * the stored chats ([latest]) and the line the feed brings ([lineOf]) are the same messages only while this is the one rule.
     */
    fun isUnasked(m: ChiefMessage): Boolean = m.unasked || m.kept != null || m.job != null

    /** The words the feed announces for [m]: its text, or the subject of the mail draft that is all a look wrote (lib/chief.js `postUnasked`). */
    private fun wordsOf(m: ChiefMessage): String = m.text.ifBlank { m.draft?.subject.orEmpty() }

    /** The Chief's latest unasked message in [chats] (a look's, a page's keeping run's or a job's report: [isUnasked]), or null. */
    fun latest(chats: List<ChiefChat>): WidgetLine? = chats.mapNotNull { chat ->
        chat.messages.filter { it.role == "chief" && isUnasked(it) && it.errorValue.let { e -> e == null || e is kotlinx.serialization.json.JsonNull } }
            .mapNotNull { m -> firstLine(wordsOf(m))?.let { WidgetLine(it, "chief:${chat.id}", timeOf(m.at) ?: 0) } }
            .maxByOrNull { it.at }
    }.maxByOrNull { it.at }

    /**
     * The line to keep after a read that began at [readBegan] (the phone's time): so a read that began before a message
     * came never takes it back. Both lines with the server's time: the newer. A held line without it (from a server that
     * sends none with the feed's event) is kept only if the feed brought it after the read began; one heard earlier may
     * have been in what the read found, so what was found stands. The phone's clock is never set against the server's.
     * A held line whose chat is not among [chats] (deleted) goes; [chats] null: the chats were not read, and the line
     * stays as it was.
     */
    fun settle(held: WidgetLine?, found: WidgetLine?, chats: Collection<String>?, readBegan: Long): WidgetLine? {
        val alive = held?.takeIf { chats == null || it.chat.removePrefix("chief:") in chats } ?: return found
        if (found == null) return alive
        val keep = if (alive.at > 0 && found.at > 0) alive.at > found.at else alive.heard > readBegan
        return if (keep) alive else found
    }

    /** A line from the feed: it replaces the held one unless the server's time says it is older (without it, it is the newest the feed brought). */
    fun withLine(s: WidgetState, line: WidgetLine): WidgetState = if (s.line != null && line.at > 0 && s.line.at > 0 && line.at < s.line.at) s else s.copy(line = line)

    /**
     * Everything that waits for the owner, only when it was all read: a list of cards that failed to load is not a list
     * of nothing waiting, and the widget would say all is quiet.
     */
    fun waitingRead(bots: List<Bot>?, chief: ChiefOverview?, needs: Needs?, dashboard: Dashboard?): List<Waiting>? {
        if (bots == null || chief == null || needs == null || !needs.cardsRead || dashboard == null) return null
        return dev.botdot.app.data.waitingOf(bots, chief, needs, dashboard)
    }

    /** What stays kept for the account the app is on: nothing without a botdot, nothing of another's, nothing while its sign-in is needed or it is paused. */
    fun forAccount(held: WidgetState?, server: String?, blocked: Boolean): WidgetState? = if (server == null || blocked) null else forServer(held, server)

    /** What [held] says of [server]: nothing of another botdot's. */
    fun forServer(held: WidgetState?, server: String): WidgetState? = held?.takeIf { it.server == server }

    /** The state after [waiting] was read ([waiting] null: it was not, and the heads stay as they were). The line is the caller's to settle. */
    fun refreshed(held: WidgetState?, server: String, chief: String?, waiting: List<Waiting>?, bots: List<Bot> = emptyList()): WidgetState {
        val keep = forServer(held, server) ?: WidgetState(server)
        if (waiting == null) return keep
        val (heads, more) = heads(waiting, bots)
        return keep.copy(heads = heads, more = more, chief = chief)
    }

    private val json = Json { ignoreUnknownKeys = true; explicitNulls = false }
    fun encode(s: WidgetState): String = json.encodeToString(WidgetState.serializer(), s)
    /** What was kept, or null when there is none or it cannot be read. */
    fun decode(text: String?): WidgetState? = text?.let { runCatching { json.decodeFromString(WidgetState.serializer(), it) }.getOrNull() }
    fun encodeWords(w: WidgetWords): String = json.encodeToString(WidgetWords.serializer(), w)
    /** The words kept, or when there are none or they cannot be read, [words] in the language of whoever reads them. */
    fun decodeWords(text: String?): WidgetWords = text?.let { runCatching { json.decodeFromString(WidgetWords.serializer(), it) }.getOrNull() } ?: words()

    /** The address a tap on the iPhone's widget opens the app with: [target] as [opens] names it, or none (the app as it is). */
    fun link(target: String?): String = if (target == null) LINK else "$LINK?open=${target.encodeURLParameter()}"

    /** What a link of [link] asks the app to open ([opens]'s words), "" for the app as it is; null when [url] is no widget's link. */
    fun opened(url: String): String? {
        if (url != LINK && !url.startsWith("$LINK?")) return null
        val query = url.substringAfter('?', "")
        return query.split('&').firstOrNull { it.startsWith("open=") }?.removePrefix("open=")?.decodeURLQueryComponent() ?: ""
    }

    private const val LINK = "botdot://widget"
}

/**
 * The widget's state on the phone. Every change is one step under one lock, whoever asks (the feed's service, the app,
 * the widget's own schedule). Each step reads what is on the disk, so a write by another process (the iPhone's widget
 * reads on its own schedule) is not overwritten with an older copy.
 */
class WidgetKeep(private val disk: Disk) : SynchronizedObject() {
    interface Disk {
        fun read(): String?
        fun write(value: String?)
    }

    fun read(): WidgetState? = synchronized(this) { WidgetModel.decode(disk.read()) }

    /** Makes the next state from the held one, inside the lock; says whether it changed anything. */
    fun change(next: (WidgetState?) -> WidgetState?): Boolean = synchronized(this) {
        val state = WidgetModel.decode(disk.read())
        val now = next(state)
        if (now == state) return@synchronized false
        disk.write(now?.let(WidgetModel::encode))
        true
    }

    /** The account the app is on ([WidgetModel.forAccount]): nothing of another botdot's, a signed-out or a paused one's. Says whether that took anything away. */
    fun account(server: String?, blocked: Boolean): Boolean = change { held -> WidgetModel.forAccount(held, server, blocked) }
}
