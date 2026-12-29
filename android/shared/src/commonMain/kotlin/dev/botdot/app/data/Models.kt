package dev.botdot.app.data

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.intOrNull

// What botdot's API returns (docs/api.md). Unknown fields are ignored, so newer servers are fine.

@Serializable
data class VersionInfo(
    val app: String = "",
    val version: String = "",
    val revision: String? = null, // the commit it was built from: it changes with every update, the version doesn't
    val short: String? = null,
    val apiVersion: Int = 0,
    val features: List<String> = emptyList(),
    val frontDoor: Boolean = false, // a front door's own answer, before signing in (ADR 028): botdot is behind it
    val docker: Boolean = false,
    val boat: Boolean = false, // the admin set a boat.dev key: a bot's computer may be there (ADR 088)
    val android: AndroidRelease? = null, // the app this botdot hands out, to update from
) {
    /**
     * Which figure definition this server has, as far as the app can tell: its version and revision, or null when it
     * hands none out (no `figure` in its features). The app asks for the definition again when this changes: an update
     * may bring a new one, and changes the revision though the version stays the same.
     */
    val figureKey: String? get() = if ("figure" in features) "$version ${revision.orEmpty()}" else null
}

@Serializable
data class AndroidRelease(val versionCode: Int = 0, val versionName: String? = null, val sha256: String? = null, val size: Long = 0, val release: ReleaseManifest? = null)

/**
 * How a job's last time went. With `job-line` (docs/api.md) the server writes the whole line for under the job
 * ([text]) and says how many failed runs in a row the job has ([failures], while the last one failed); [status] may
 * then be `missed`: its time passed and it did not run. Both are kept as they came: one of a kind this app does not
 * expect leaves the jobs readable.
 */
@Serializable
data class JobLast(
    val status: String = "", val at: String? = null,
    @SerialName("text") val textValue: JsonElement? = null,
    @SerialName("failures") val failuresValue: JsonElement? = null,
) {
    /** The line for under the job, in the server's words, or null: the app writes its own. */
    val text: String? get() = textValue.textOrNull()

    /** How many failed runs in a row the job has; 0 when the server names none. */
    val failures: Int get() = (failuresValue as? JsonPrimitive)?.takeIf { !it.isString }?.intOrNull ?: 0
}

@Serializable
data class Job(
    val id: String,
    val name: String = "",
    val kind: String = "ai",
    val cron: String = "",
    @SerialName("when") val words: String? = null, // its schedule in words, "Every hour, 08:00 to 21:00"; null from a server older than `when`
    val enabled: Boolean = true,
    val approved: Boolean = true,
    val alwaysApprove: Boolean = false, // you trust it: its later changes need no OK
    val nextRunAt: String? = null,
    val prompt: String = "",
    val script: String = "",
    val aiWhen: String? = null,
    val assessment: String = "",
    val notifyUrl: String? = null, // where botdot sends the end of each run (#37); null without one, or from an older server
    val call: Boolean = false, // it takes calls (`job-calls`)
    val callMode: String? = null, // "signed" for a job that takes signed calls (#37, `job-call-signed`); null otherwise
    val createdBy: String? = null,
    val changedBy: String? = null,
    val last: JobLast? = null,
    // A change that waits beside the approved job (`staged-changes`), what its buttons read (`decline-words`,
    // `staged-changes`) and what a yes would start, kept as they came: one of a kind this app does not expect leaves
    // the bots readable. Read them through [change], [no], [yes] and [then].
    @SerialName("change") val changeValue: JsonElement? = null,
    @SerialName("no") val noValue: JsonElement? = null,
    @SerialName("yes") val yesValue: JsonElement? = null,
    @SerialName("then") val thenValue: JsonElement? = null,
    // Whether the owner hears of every run ("always"), only of what it reports ("report-only") or of nothing ("never"), kept as it came.
    @SerialName("notify") val notifyValue: JsonElement? = null,
    // The Vault logins a script job's script may use (`job-logins`, ADR 085), kept as they came.
    @SerialName("logins") val loginsValue: JsonElement? = null,
) {
    /** Its report setting, "always", "report-only" or "never"; null from a server that does not say. */
    val notify: String? get() = notifyValue.textOrNull()

    /** The Vault logins its script may use, by name; empty without any, or from an older server. */
    val logins: List<String> get() = loginNames(loginsValue).orEmpty()

    /** The change that waits for the owner's answer while the job runs on as approved, or null. */
    val change: JobChange? get() = JobChange.of(changeValue)

    /** What its no button reads, in the server's words ("Decline and remove", "Keep as it is"), or null: the app's own. */
    val no: String? get() = noValue.textOrNull()

    /** What its yes button reads, in the server's words ("Approve the change"), or null: the app's own. */
    val yes: String? get() = yesValue.textOrNull()

    /** What a yes would start, where the job itself says it (see [Then]); the feed says it too ([JobThens]). */
    val then: Then? get() = Then.of(thenValue)

    /** It waits for the owner: never approved, or approved with a change beside it. */
    val waits: Boolean get() = !approved || change != null

    /** Who asked for what waits: "chief", "bot" or null. A change says so itself; a new job by who changed it last. */
    val askedBy: String? get() = change?.let { it.by ?: changedBy } ?: changedBy

    /**
     * Whether a yes approves a script: the job runs one, or its waiting change makes it one or carries one. Such a
     * job is answered on its card, where the script shows, and never by "Approve all".
     */
    val touchesScript: Boolean get() = kind == "script" || change?.runsScript == true

    /**
     * Whether a yes makes a connection (#154: a call or an address to tell): its waiting change turns calls on, switches how they are let
     * in, or gives an address to tell when a run ends. Its key or secret is made in the Vault, which takes seconds; the
     * pressed button then says "Creating connection…" with a spinner, as on the web page.
     */
    val createsConnection: Boolean get() {
        val c = change?.takeIf { approved } ?: return false
        val mode = { m: String? -> if (m == "signed") "signed" else "bearer" }
        return (c.call == true && (!call || mode(c.callMode) != mode(callMode))) || (!c.notifyUrl.isNullOrEmpty() && c.notifyUrl != notifyUrl)
    }
}

/**
 * A change to an approved job that waits for the owner (`change` on a job, docs/api.md): the job as proposed. A field
 * the server leaves out, or sends as something else than text, is null here and reads as unchanged. [words]: its
 * schedule in words (`when`). [notify]: its report setting. [aiWhen]: when a script job asks the AI. [by]: "chief" or "bot".
 * [at]: when it was proposed, which tells one change to a job from the next. [summary]: what it changes, in one sentence
 * of whoever proposed it (`change-summary`); null from a server that sends none.
 */
data class JobChange(
    val name: String? = null, val kind: String? = null, val words: String? = null,
    val prompt: String? = null, val script: String? = null, val by: String? = null,
    val notify: String? = null, val aiWhen: String? = null, val at: String? = null, val summary: String? = null,
    val call: Boolean? = null, val callMode: String? = null, val notifyUrl: String? = null,
    val logins: List<String>? = null,
) {
    /** The job as proposed runs a script: it says so, or it carries one. The card then shows that script. */
    val runsScript: Boolean get() = kind == "script" || !script.isNullOrBlank()

    companion object {
        /** `change` as the server sent it; null when it is no object: nothing waits beside the job. */
        fun of(v: JsonElement?): JobChange? {
            val o = v as? JsonObject ?: return null
            val whole = { key: String -> (o[key] as? JsonPrimitive)?.takeIf { it.isString }?.content }
            return JobChange(
                o["name"].textOrNull(), o["kind"].textOrNull(), o["when"].textOrNull(), whole("prompt"), whole("script"), o["by"].textOrNull(), o["notify"].textOrNull(), o["aiWhen"].textOrNull(), o["at"].textOrNull(), whole("summary")?.trim()?.ifEmpty { null },
                (o["call"] as? JsonPrimitive)?.takeIf { !it.isString }?.booleanOrNull, o["callMode"].textOrNull(), o["notifyUrl"].textOrNull(),
                loginNames(o["logins"]),
            )
        }
    }
}

@Serializable
data class Bot(
    val id: String,
    val name: String,
    val emoji: String = "🤖",
    val color: String? = null,
    val description: String = "",
    val group: String = "",
    val pinned: Int = 0, // its place right below the Chief (1 = first); 0 = not pinned
    val order: Int = 0, // its place in its group (1 = first); 0 = pinned, or never placed (then A–Z)
    val running: Boolean = false,
    val runningCount: Int = 0, // its runs going now, up to three (ADR 062); 0 from a server without it
    val state: String = "idle", // what its figure shows: idle, working, waiting, needs_you, failed, paused
    val outfit: JsonElement? = null, // what it wears: { hat }, a kit name, "" or a hat drawn inline; null: none
    val computer: String = "none", // where it works now: its own place, else the account's
    val computerPlace: String = "", // its place of its own (ADR 261, `bot-computer-place`): "" follows the account's, else "linux", "boat" or "own" (the own PC, ADR 333, `bot-own-pc`)
    val boatOwnMachine: Boolean = false, // a machine of its own on the Boat PC (ADR 263, `bot-own-machine`); false: the account's one
    val nextRunAt: String? = null,
    val jobs: List<Job> = emptyList(),
    val prompt: String = "",
    val model: String? = null,
    val effort: String? = null,
    val computerAlwaysOn: Boolean = false,
    val computerMove: ComputerMove? = null, // its files on their way to its new computer (#556)
    val proxy: String = "", // its proxy (ADR 171): "" the account's, "none", or one of the account's by id
    val useSkills: Boolean = true,
    val skills: List<String> = emptyList(),
    val disabledSkills: List<String> = emptyList(), // skills from your Claude account or Claude Code switched off for it
    val connectors: List<String> = emptyList(),
    /** Which account of an app it uses (ADR 174): app slug to connection id. An app without one uses the newest. */
    val accounts: Map<String, String> = emptyMap(),
    val mayMessageAll: Boolean = false, // it may message every other bot, bots made later too
    val mayMessage: List<String> = emptyList(),
    val othersMayAsk: Boolean? = null, // "Other bots may ask it" (#136); null from a server without it, which shows no switch
    val hotkey: Int? = null, // its own digit on the keypad, 1 to 9, 0 for none (#366); null from a server without it, which shows no setting
    val overrides: List<BotOverride> = emptyList(), // the rules the owner lifted for it with "Allow always for this bot" (#253)
    val alwaysAllowed: List<AlwaysAllowed> = emptyList(), // its lasting grants in connected apps, "Always allow" on their cards (#474)
    val undo: String? = null, // the change a card made to its main assignment or rules that one tap undoes (#596); null when none, or from an older server
    val unread: Int = 0, // its new replies, as the botdot server counts them; 0 from a server without the feature
    val firstUnread: String? = null, // the run that is the first of them in its chat: the "New" line goes there
    val readAt: String? = null, // how far the owner has read its chat: a run that ended before says Idle on its key, not Done
    // The owner's messages that wait for it (`message-waits`), kept as they came. Read them through [queued].
    @SerialName("queued") val queuedValue: JsonElement? = null,
    // Its open question to the owner (`asks-you`), kept as it came. Read it through [asks].
    @SerialName("asks") val asksValue: JsonElement? = null,
    // Its shared-room settings (`room-settings`, ADR 060), kept as they came. Read them through [rooms].
    @SerialName("rooms") val roomsValue: JsonElement? = null,
) {
    /** The owner's messages that wait until it is free, oldest first; none from a server that keeps none. */
    val queued: List<Queued> get() = Queued.list(queuedValue)

    /** What it asks the owner, until the owner writes to it; null when it asks nothing, or the server does not say. */
    val asks: Asks? get() = Asks.of(asksValue)

    /** Whether it may take part in shared rooms and who may mention it there; null from a server that does not say. */
    val rooms: BotRooms? get() = BotRooms.of(roomsValue)
}

/**
 * A bot's open question to the owner (`asks` on a bot, docs/api.md): [text] in one line, and the run that asked, the
 * newest. [others]: the runs of its other open questions, newest first (`asks.open`, #1380): two runs of the bot that
 * went at once and both asked keep both questions.
 */
data class Asks(val text: String, val runId: String? = null, val at: String? = null, val others: List<String> = emptyList(), val firstStarted: String? = null) {
    /** The runs of every open question of the bot, newest first: under each of them its answers are drawn. */
    val runs: List<String> get() = listOfNotNull(runId) + others

    /**
     * The run the chat reads back to: of the open questions, the one whose run started first, as the chat lists runs
     * by their start ([firstStarted], from each one's `startedAt`); from a server that sends no starts, the oldest reply.
     */
    val reachBack: String? get() = firstStarted ?: runs.lastOrNull()

    companion object {
        /** `asks` as the server sent it; null without a question to show. */
        fun of(v: JsonElement?): Asks? {
            val o = v as? JsonObject ?: return null
            val runId = o["runId"].textOrNull()
            val open = (o["open"] as? JsonArray).orEmpty().mapNotNull { e -> (e as? JsonObject)?.let { x -> x["runId"].textOrNull()?.let { it to x["startedAt"].textOrNull() } } }
            val others = open.map { it.first }.filter { it != runId }.distinct()
            val firstStarted = open.takeIf { l -> l.isNotEmpty() && l.all { it.second != null } }?.minByOrNull { it.second!! }?.first
            return Asks(o["text"].textOrNull() ?: return null, runId, o["at"].textOrNull(), others, firstStarted)
        }

        /**
         * The bots after the feed's `asks` event about one bot's question (`{ botId, asks }`, `asks` null when it
         * ends): that bot with the question, or without one; the others as they were. The event of the same name
         * about what waits for the owner's OK (`{ waiting, list }`) names no bot and changes nothing here.
         */
        fun on(bots: List<Bot>, ev: FeedEvent): List<Bot> {
            if (ev.type != "asks" || "asks" !in ev.data) return bots
            val id = ev.data["botId"].textOrNull() ?: return bots
            val asks = ev.data["asks"].takeIf { it is JsonObject }
            return bots.map { if (it.id == id) it.copy(asksValue = asks) else it }
        }
    }
}

/**
 * A message of the owner that waits its turn (`queued` on a bot and on a Chief chat, docs/api.md): [text] as the
 * owner wrote it, its files, and when it was sent. [id] is what "Take back" and "Steer" name. [steering]: the owner
 * steered it into the run that is going, which has not read it yet (`steer`, ADR 040).
 */
data class Queued(val id: String, val text: String = "", val attachments: List<Attachment> = emptyList(), val at: String? = null, val steering: Boolean = false, val card: TileRef? = null, val replyTo: String? = null) {
    companion object {
        /** The list as the server sent it, each entry read by itself: one without an id cannot be taken back, and is left out. */
        fun list(v: JsonElement?): List<Queued> = (v as? JsonArray).orEmpty().mapNotNull { e ->
            val o = e as? JsonObject ?: return@mapNotNull null
            Queued(
                o["id"].textOrNull() ?: return@mapNotNull null,
                (o["text"] as? JsonPrimitive)?.takeIf { it.isString }?.content.orEmpty(),
                attachments(o["attachments"]),
                o["at"].textOrNull(),
                isTrue(o["steering"]),
                (o["card"] as? JsonObject)?.let { c -> TileRef(c["id"].textOrNull().orEmpty(), c["label"].textOrNull().orEmpty()) }?.takeIf { it.label.isNotEmpty() },
                o["replyTo"].textOrNull(),
            )
        }

        /** Files as a run has them; none when they are not what this app expects. */
        internal fun attachments(v: JsonElement?): List<Attachment> = (v as? JsonArray)?.let { list ->
            runCatching { Api.JSON.decodeFromJsonElement(ListSerializer(Attachment.serializer()), list) }.getOrNull()
        }.orEmpty()

        /**
         * The feed's `queued` event: the chat it is about ("bot:<id>", "chief:<chatId>") and its list as it stands
         * now, as it came. null for any other event, and for one that names no chat or carries no list.
         */
        fun event(ev: FeedEvent): Pair<String, JsonArray>? {
            if (ev.type != "queued") return null
            val chat = ev.data.str("chat").ifEmpty { return null }
            return chat to (ev.data["queued"] as? JsonArray ?: return null)
        }
    }
}

/**
 * What "Run now" answers (docs/api.md): the job started, it waits until the bot is free (`queued: true`), or it was
 * skipped, with the server's reason (`skipped`).
 */
sealed interface RunNow {
    data object Started : RunNow
    data object Queued : RunNow
    data class Skipped(val why: String) : RunNow

    companion object {
        /** From the answer as it came: anything that names neither is a job that started, as before. */
        fun of(answer: String): RunNow {
            val o = runCatching { Api.JSON.parseToJsonElement(answer) as? JsonObject }.getOrNull()
            o?.get("skipped").textOrNull()?.let { return Skipped(it) }
            return if (isTrue(o?.get("queued"))) Queued else Started
        }
    }
}

/**
 * What a tap on a tile, or one of its controls, answers: the tile as it is now, and, when the tap asked a busy bot
 * (`message-waits`), that the bot will do it when it is free (`{ runId, queued: true }`). [tile] is null when the
 * answer carries none this app can read: the Board keeps the one it has.
 */
data class TileTap(val tile: Tile?, val queued: Boolean) {
    companion object {
        fun of(answer: String): TileTap {
            val o = runCatching { Api.JSON.parseToJsonElement(answer) as? JsonObject }.getOrNull()
            val tile = o?.takeIf { it["id"].textOrNull() != null }?.let { runCatching { Api.JSON.decodeFromJsonElement(Tile.serializer(), it) }.getOrNull() }
            return TileTap(tile, isTrue(o?.get("queued")))
        }
    }
}

/** The JSON value `true`, and nothing else. */
fun isTrue(v: JsonElement?): Boolean = (v as? JsonPrimitive)?.takeIf { !it.isString }?.booleanOrNull == true

/**
 * Whether Claude is signed out, from `claude` in the feed's "hello" or the data of its `claude` event
 * (`{ loggedIn }`, docs/api.md). null when it does not say: the server could not tell yet.
 */
fun claudeSignedOut(v: JsonElement?): Boolean? =
    ((v as? JsonObject)?.get("loggedIn") as? JsonPrimitive)?.takeIf { !it.isString }?.booleanOrNull?.let { !it }

/**
 * When the bots carry on after Claude's usage limit (#1090): `backAt` of a signed-in `claude` (docs/api.md), while it is
 * still to come. null when it does not say, or the time has passed.
 */
fun claudeBackAt(v: JsonElement?, now: kotlin.time.Instant = kotlin.time.Clock.System.now()): String? {
    val o = v as? JsonObject ?: return null
    if (claudeSignedOut(o) != false) return null
    val at = (o["backAt"] as? JsonPrimitive)?.takeIf { it.isString }?.content ?: return null
    return at.takeIf { runCatching { kotlin.time.Instant.parse(it) > now }.getOrDefault(false) }
}

/**
 * Whose limit `backAt` is, when it is not Claude's (`backAtName` of a `claude`, docs/api.md): the account default is a provider
 * that reached its own. null when it does not say, as a botdot from before does: the line then says Claude's.
 */
fun claudeBackAtName(v: JsonElement?): String? =
    ((v as? JsonObject)?.get("backAtName") as? JsonPrimitive)?.takeIf { it.isString }?.content?.takeIf { it.isNotBlank() }

/**
 * A connection other than the account default's that botdot holds ([claudeHeld]): a provider's usage limit, or Claude's
 * sign-out or limit while the account default runs on a provider (#1668). One line each, beside the default's own.
 */
data class ClaudeHeld(val name: String, val signedOut: Boolean, val backAt: String?, val disconnected: Boolean = false, val problem: String? = null)

/**
 * `held` of a `claude` (docs/api.md): each connection that is signed out, or whose usage limit has still to end. Empty
 * when it does not say, which is what a botdot from before does.
 */
fun claudeHeld(v: JsonElement?, now: kotlin.time.Instant = kotlin.time.Clock.System.now()): List<ClaudeHeld> {
    val list = (v as? JsonObject)?.get("held") as? kotlinx.serialization.json.JsonArray ?: return emptyList()
    return list.mapNotNull { e ->
        val h = e as? JsonObject ?: return@mapNotNull null
        val name = (h["name"] as? JsonPrimitive)?.takeIf { it.isString }?.content ?: return@mapNotNull null
        if ((h["disconnected"] as? JsonPrimitive)?.booleanOrNull == true) return@mapNotNull ClaudeHeld(
            name, false, null, disconnected = true, problem = (h["problem"] as? JsonPrimitive)?.takeIf { it.isString }?.content,
        )
        if (((h["signedOut"] as? JsonPrimitive)?.takeIf { !it.isString }?.booleanOrNull) == true) return@mapNotNull ClaudeHeld(name, true, null)
        val at = (h["backAt"] as? JsonPrimitive)?.takeIf { it.isString }?.content
            ?.takeIf { runCatching { kotlin.time.Instant.parse(it) > now }.getOrDefault(false) } ?: return@mapNotNull null
        ClaudeHeld(name, false, at)
    }
}

/** What botdot newly announces with Milestone 7, "busy and stopped": a message waits, a run says who ended it, a job has its line. */
private val BUSY_AND_STOPPED = setOf("message-waits", "ended-by", "job-line")

/**
 * Whether the apps of this botdot say that Claude is signed out, with a line above the message box and one
 * notification: a botdot that names one of Milestone 7's features. `claude` in the feed is older than that and has
 * no feature of its own; against a botdot from before, where its jobs still start and fail one by one, nothing new
 * is shown. null: its features are not known yet.
 */
fun saysSignedOut(features: Collection<String>?): Boolean = features != null && features.any { it in BUSY_AND_STOPPED }

/**
 * A message of the owner that a run read while it worked, after "Steer" (`steered` on a run, ADR 040): as the owner
 * wrote it, with its files, and when it was sent. Drawn after the run's request, as the owner's, without buttons.
 */
data class Steered(val id: String, val text: String = "", val attachments: List<Attachment> = emptyList(), val at: String? = null, val fromBot: BotRef? = null) {
    companion object {
        /**
         * The run's list as the server sent it, each entry read by itself; one without an id is left out. [fromBot]: a
         * teammate's message steered into the run (#1278), drawn as that bot's, not the owner's.
         */
        fun list(v: JsonElement?): List<Steered> {
            val from = (v as? JsonArray).orEmpty().mapNotNull { e ->
                val o = e as? JsonObject ?: return@mapNotNull null
                val id = o["id"].textOrNull() ?: return@mapNotNull null
                id to (o["fromBot"] as? JsonObject)?.let { runCatching { Api.JSON.decodeFromJsonElement(BotRef.serializer(), it) }.getOrNull() }?.takeIf { it.id.isNotEmpty() }
            }.toMap()
            return Queued.list(v).map { Steered(it.id, it.text, it.attachments, it.at, from[it.id]) }
        }
    }
}

/** What "Take back" answers: the message's text and files, for the message box. */
data class TakenBack(val text: String, val attachments: List<Attachment>) {
    companion object {
        /** From the answer as it came; what cannot be read is left empty, since the message is gone from the server either way. */
        fun of(answer: String): TakenBack {
            val o = runCatching { Api.JSON.parseToJsonElement(answer) as? JsonObject }.getOrNull()
            return TakenBack((o?.get("text") as? JsonPrimitive)?.takeIf { it.isString }?.content.orEmpty(), Queued.attachments(o?.get("attachments")))
        }
    }
}

@Serializable
data class Attachment(
    val name: String,
    val file: String = "", // "" for a file named only: a mail draft's file the chat has none of
    val size: Long = 0,
    val readable: String? = null,
)

@Serializable
data class Run(
    val id: String,
    val botId: String = "",
    val botName: String = "",
    val botEmoji: String = "🤖",
    val prompt: String = "",
    val customPrompt: Boolean = false,
    val status: String = "",
    val result: String? = null,
    val error: String? = null,
    val problem: String? = null, // the error said plainly, for showing (the raw error stays in error)
    val trigger: String? = null,
    val jobName: String? = null,
    val watchName: String? = null, // the watch whose end started it (trigger "watch", ADR 248)
    val kind: String? = null,
    val projectUpdate: String? = null, // a project update's delivery key (kind "project-update")
    val startedAt: String = "",
    val endedAt: String? = null,
    val costUsd: Double? = null,
    val attachments: List<Attachment>? = null,
    val files: List<Attachment>? = null, // files attached to the reply, including a teammate's
    val linkFilePaths: Boolean = true, // a follow-up opens its attachments by their source run instead
    val fromBot: BotRef? = null, // a run started by another bot's message
    val startedBy: String? = null, // "chief" when the Chief handed the bot this task
    val notificationAudience: String? = null, // "owner" when its reply addresses the owner, a teammate's request too
    val inbox: List<InboxNote>? = null, // notes other bots left, read at its start
    val replyTo: String? = null, // the run the owner replied to (#627): this run is a further round of its block
    val card: TileRef? = null, // the tile of the project's board the owner's message pointed at (ADR 276)
    val answers: String? = null, // the run whose question this message of the owner answers (a tapped answer, or words that are one of its choices)
    val groupMessageId: String? = null, // a turn in a group: the owner's message there it belongs to (ADR 018)
    val sentTo: SentTo? = null, // the latest teammate this run messaged
    val sentToAll: List<SentTo>? = null, // every teammate it messaged, once each
    val asked: List<AskedBot>? = null, // a turn in a group: the bots outside the group it asked, and what came back (ADR 219)
    val cards: List<String>? = null, // the cards in Needs you it names, drawn under it while they wait (ADR 252)
    val choices: List<String>? = null, // quick answers to its closing question
    val yes: Int? = null, // the index of the choice that says yes: filled with the bot's colour
    val choicesDismissed: Boolean = false, // the owner put its quick answers away with the small × (`choices-dismiss`): drawn without them
    val questions: List<String>? = null, // several questions at once: a card with a box under each
    val questionChoices: List<List<String>?>? = null, // each question's choices (null for one without), drawn under its box
    val quiet: Boolean = false, // a scheduled run with nothing for the owner: no bubble, no notification
    val btw: Boolean = false, // a quick side question beside the runs going (ADR 063): not one of them
    val learned: List<Learned>? = null, // what it remembered or changed about itself on this run
    val screenshots: Int = 0, // how many screenshots its tools took
    val openingLine: String? = null, // while it runs: what it said it is about to do (OpeningLine)
    val workingLine: String? = null, // while it runs, from a server with `working-line`: what its line reads now (OpeningLine)
    // `continues` and `waitingFor` as the server sends them, kept as they came: one of a kind this app does not
    // expect leaves the chat readable. Read them through [continues] and [waitsForOk].
    @SerialName("continues") val continuesValue: JsonElement? = null,
    @SerialName("waitingFor") val waitingForValue: JsonElement? = null,
    // Who ended it (`ended-by`): "owner", "chief", "signout" or "limit". Kept as it came; read it through [endedBy].
    @SerialName("endedBy") val endedByValue: JsonElement? = null,
    // Its reply holds a question for the owner, what its notification is titled and the question in one line
    // (`asks-you`), kept as they came.
    @SerialName("asks") val asksValue: JsonElement? = null,
    @SerialName("title") val titleValue: JsonElement? = null,
    @SerialName("question") val questionValue: JsonElement? = null,
    // Its bot's colour as the server says it, for a reply in a group whose bot is gone. Kept as it came.
    @SerialName("botColor") val botColorValue: JsonElement? = null,
    // What the owner steered into it and it read (`steer`, ADR 040), kept as it came. Read it through [steered].
    @SerialName("steered") val steeredValue: JsonElement? = null,
    // Its plan (`plan`), kept as it came. Read it through [plan].
    @SerialName("plan") val planValue: JsonElement? = null,
    // The pages it saved (`pages`, #346), kept as they came. Read them through [pages].
    @SerialName("pages") val pagesValue: JsonElement? = null,
    // The connected apps it found signed out, a Reconnect card each (#431), kept as they came. Read them through [reconnect].
    @SerialName("reconnect") val reconnectValue: JsonElement? = null,
    // Its steps (docs/api.md, "A run's steps"; #625), kept as they came. Read them through [steps].
    @SerialName("steps") val stepsValue: JsonElement? = null,
    // A project update's data (`update`, `project-update-card`, #1755), kept as it came. Read it through [update].
    @SerialName("update") val updateValue: JsonElement? = null,
    // What it says when it did not finish, for the chat (`run-retry`): the sentence without what Claude Code said, and whether
    // Try again is offered. Kept as it came; read it through [failure].
    @SerialName("failure") val failureValue: JsonElement? = null,
) {
    /** What the chat says of a run that did not finish, and whether Try again is offered; null from a server without `run-retry`. */
    val failure: RunFailure? get() = RunFailure.of(failureValue)

    /** A project update's data, for its card; null for any other run and from a server without `project-update-card`. */
    val update: ProjectUpdateCard? get() = if (kind == "project-update") ProjectUpdateCard.of(updateValue) else null

    /** The card a chat draws in this run's reply's place: its [update] once it finished; a record from before it shows its text. */
    val updateCard: ProjectUpdateCard? get() = update?.takeIf { status == "success" }

    /** The key that keeps its card unfolded while the owner scrolls: the update's delivery key, else the run's id. */
    val updateKey: String get() = projectUpdate ?: id

    /** Its steps, for its block's step line ([RunSteps]); null from a server without them, or for a run that took none. */
    val steps: RunSteps? get() = RunSteps.of(stepsValue)

    val isRunning get() = status == "running"

    /** The pages it saved with save_page, once each; none from a server without `pages`. */
    val pages: List<PageRef> get() = Pages.refs(pagesValue)

    /** The Reconnect cards under its reply; none from a server older than #431. */
    val reconnect: List<ReconnectCard> get() = ReconnectCard.list(reconnectValue)

    /** The steps of its work, as the server read them from its TodoWrite calls, or null for none. */
    val plan: Plan? get() = Plan.of(planValue)

    /** The owner's messages it read while it worked, in the order read; none from a server without `steer`. */
    val steered: List<Steered> get() = Steered.list(steeredValue)

    /** Its bot's colour as the run carries it, or null. */
    val botColor: String? get() = botColorValue.textOrNull()

    /** Its reply holds a question for the owner (`asks: true`). */
    val asks: Boolean get() = isTrue(asksValue)

    /** What its notification is titled, in the server's words ("Mail Sorter asks"), or null. */
    val title: String? get() = titleValue.textOrNull()

    /** The question its reply asks, in one line and in the server's words, or null: the server sends none. */
    val question: String? get() = questionValue.textOrNull()

    /** The answer of a send to a busy bot (`message-waits`): no run yet, the message waits its turn. */
    val isQueued get() = status == "queued"

    /** Who ended it, or null: it ended by itself, or the server does not say. */
    val endedBy: String? get() = endedByValue.textOrNull()

    /**
     * The earlier run that stopped for the owner's OK and that this run goes on from (`continues`, docs/api.md "What
     * follows a yes"), or null. The request stands once, above that run's reply: this run draws no message of the owner.
     */
    val continues: String? get() = continuesValue.textOrNull()

    /** While it runs: it waits for the owner's OK on an action in a connected app (`waitingFor: "ok"`). */
    val waitsForOk: Boolean get() = isRunning && OpeningLine.waitsForOk(waitingForValue)
}

/** A field as text: a JSON string that is not blank, without the blanks around it. Anything else is none. */
/** A list of login names (`logins`, ADR 085): its texts, or null when it is no list. */
internal fun loginNames(v: JsonElement?): List<String>? = (v as? JsonArray)?.mapNotNull { it.textOrNull() }

fun JsonElement?.textOrNull(): String? = (this as? JsonPrimitive)?.takeIf { it.isString }?.content?.trim()?.ifEmpty { null }

/**
 * Something a bot learned or changed about itself on a run, a chip under its reply. [chip]: the whole line, as the
 * botdot server wrote it (`memory-chips`, docs/api.md "What a run learned"); kept as it came, read through [line].
 */
@Serializable
data class Learned(val kind: String = "", val text: String = "", @SerialName("chip") val chipValue: JsonElement? = null, val skill: String? = null, val at: String? = null) {
    /**
     * What the chip reads. Against a server that announces `memory-chips`, the item's `chip`, whole, with no word
     * of the app's own. An item without one (a job, a connected app, a note in a run from before the chips), and
     * every item of a server that does not announce it, is drawn from its kind and `text` as before. [features]:
     * the server's, null while they are not known: what it sent is then printed.
     */
    fun line(features: Collection<String>?): String {
        val chip = chipValue.textOrNull().takeIf { announces(features, MEMORY_CHIPS) }
        return (LEARN_ICON[kind] ?: "🧠") + " " + (chip ?: ((BEFORE_CHIPS[kind] ?: "") + text))
    }

    /** What a tap on the chip opens. A chip about a note opens nothing: memory has no screen. */
    val opens: Opens? get() = when {
        kind == "job" -> Opens.JOBS
        kind == "instructions" || kind == "connector" || kind.startsWith("skill") -> Opens.SETTINGS
        else -> null
    }

    /** The skill the settings open on: a skill's chip names it ("" when the server did not), any other chip none. */
    val opensSkill: String? get() = if (kind.startsWith("skill")) skill.orEmpty() else null

    enum class Opens { JOBS, SETTINGS }
}

/** What a run learned, a chip under its reply ([LearnedChips]): its words, and what a tap opens (a skill's settings on [skill]). */
class LearnedChip(val text: String, val opens: Learned.Opens?, val skill: String?)

/** The "Learned" chips under a reply in a bot's chat, for both phones (#625; Android's TheirBubble chips). */
object LearnedChips {
    /** A chip from a server before `memory-chips` is cut to this many characters. */
    const val CHARS = 90

    /** What [r] learned, but the skills it used (those are on its step line, [RunSteps.skills]), in [Learned.line]'s words. */
    fun of(r: Run, features: Collection<String>?): List<LearnedChip> {
        val whole = announces(features, MEMORY_CHIPS)
        return r.learned.orEmpty().filter { it.kind !in RunSteps.SKILL_KINDS }.map { x -> LearnedChip(shown(x.line(features), whole), x.opens, x.opensSkill) }
    }

    /**
     * The "Learned" chips under a member's reply in a group (Android's GroupReply): everything [r] learned, the skills
     * too, in [Learned.line]'s words, cut as [shown] cuts them. None opens anything.
     */
    fun inGroup(r: Run, features: Collection<String>?): List<String> {
        val whole = announces(features, MEMORY_CHIPS)
        return r.learned.orEmpty().map { shown(it.line(features), whole) }
    }

    /** Where a chip's tap goes: a job's to the bot's scheduled jobs, a skill's, its instructions' or an app's to its settings (on that skill); a note's nowhere. */
    sealed class Open {
        data object Jobs : Open()
        /** The bot's settings, its Skills open on [skill] when the chip names one. */
        data class Settings(val skill: String?) : Open()
    }

    fun open(c: LearnedChip): Open? = when (c.opens) {
        Learned.Opens.JOBS -> Open.Jobs
        Learned.Opens.SETTINGS -> Open.Settings(c.skill)
        null -> null
    }

    /** A chip's words: whole from a server that writes them, else cut to [CHARS] with "…". */
    fun shown(text: String, whole: Boolean): String = if (!whole && text.length > CHARS) text.take(CHARS - 1) + "…" else text
}

/** The server's features that say it writes the words of a chip and of a waiting memory change's card. */
const val MEMORY_CHIPS = "memory-chips"
const val MEMORY_CARDS = "memory-cards"

/**
 * Whether the app draws what the feature [name] brings: the server announces it, or its [features] are not known
 * yet (null), and what it sent is then drawn as it came. A server that announces others and not this one is older.
 */
fun announces(features: Collection<String>?, name: String): Boolean = features == null || name in features

// The app's own words for a note in a run from before the chips, which the server sends without `chip`.
private val BEFORE_CHIPS: Map<String, String> get() = mapOf("memory" to tr("Remembered:") + " ", "memory-shared" to tr("Remembered for all bots:") + " ", "forgot" to tr("Forgot:") + " ")

private val LEARN_ICON = mapOf("memory-pending" to "⏳", "skill-pending" to "⏳", "forgot" to "🧹", "instructions" to "✏️",
    "skill" to "✦", "skill-updated" to "✦", "job" to "⏰", "connector" to "🔌")

/** What the Chief did while replying: "Created Web Surfer", "Started Coder". */
@Serializable
data class ChiefAction(
    val kind: String = "", val text: String = "", val botId: String? = null, val runId: String? = null,
    // `waits` as the server sends it; anything but words is none. Read it through [waits].
    @SerialName("waits") val waitsValue: JsonElement? = null,
) {
    /** What still waits for the owner's OK, in the server's words ("web access waits for your OK"), or null. */
    val waits: String? get() = (waitsValue as? JsonPrimitive)?.takeIf { it.isString }?.content?.trim()?.ifEmpty { null }

    // "from": a late result, the reply of the bot the Chief had asked ("↩ From Web Surfer").
    val label get() = (mapOf("created" to "✨", "updated" to "✏️", "run" to "→", "deleted" to "🗑", "stopped" to "■", "skill" to "✦", "job" to "⏰", "from" to "↩")[kind]?.let { "$it " } ?: "") + text
}

/**
 * A mail draft on a Chief reply (docs/api.md, "A mail draft"): `state` "draft", "kept" (Not now) or "sent" (at
 * [sentAt]); [earlier] when the Chief wrote it again later; the bot whose run wrote it, drawn in the card's footer.
 */
@Serializable
data class MailDraft(
    val to: String = "", val subject: String = "", val text: String = "", val state: String = "draft",
    val sentAt: String? = null, val earlier: Boolean = false,
    val botId: String? = null, val runId: String? = null, val bot: String? = null,
    val unsaved: Boolean = false, // a look's draft (#422): in no mailbox until Send now
    val attachments: List<Attachment> = emptyList(), // the files the mail carries; a file of the chat has its `file`
)

/**
 * What the server keeps to do when the owner taps a card (`prepared-actions`, ADR 291): its [kind] ("mail" is the one
 * drawn; any other kind is shown as the message's text), its [state] ("ready", "sending", "sent", "failed" or "unknown", the send may have gone, with
 * [error], "declined" or "handed" to the Chief) and the [lines] its card shows. The tap is `POST …/messages/<index>/prepared`.
 */
@Serializable
data class PreparedAction(
    val id: String = "", val kind: String = "", val state: String = "ready", val lines: List<String> = emptyList(), val error: String? = null, val from: String? = null,
    val card: PreparedCardData? = null, // a kind with no draft beside it comes with its whole card as data (`prepared-cards`, ADR 308)
)

/**
 * A prepared action's card as the server hands it out (`prepared-cards`, ADR 308): the [title] it is announced by, its [status] line
 * in the account's language, whether it is [folded] to its first line (put away), and its [buttons]. The lines are the action's own.
 */
@Serializable
data class PreparedCardData(val title: String = "", val status: String = "", val folded: Boolean = false, val buttons: List<PreparedButton> = emptyList())

/** One button of a prepared card: the [answer] the route takes ("accept", "decline" or "no"), its [label] and whether it is the proposed one. */
@Serializable
data class PreparedButton(val answer: String = "", val label: String = "", val primary: Boolean = false)

/** A bot outside its group a turn asked (ADR 219): its question, and its reply once it came. */
@Serializable
data class AskedBot(val id: String = "", val name: String = "", val color: String? = null, val text: String = "", val reply: String? = null, val at: String? = null)
@Serializable
data class SentTo(val id: String = "", val name: String = "", val emoji: String = "🤖", val color: String? = null, val delivered: String? = null, val text: String? = null, val at: String? = null) // text: the latest it sent that bot; at: when (its row among the run's steps)

/** What a bot watches (ADR 248): botdot reads it without AI, and its end starts the bot. state: what it read last. */
@Serializable
data class Watch(val id: String = "", val name: String = "", val until: String = "", val state: String = "", val error: String? = null)

@Serializable
data class InboxNote(val fromId: String? = null, val from: String = "", val emoji: String? = null, val color: String? = null, val text: String = "", val at: String? = null, val call: Boolean = false, val later: Boolean = false) // call: a job's call, `from` its job; later: the wake gate held it for the next run (ADR 083)

/** What "Run now" under the notes did: "started", or "queued" for a bot at work. */
@Serializable
data class NotesRun(val status: String = "")

@Serializable
data class ChiefInfo(val id: String = "chief", val name: String = "Chief of Staff", val emoji: String = "🧭")

@Serializable
data class ChiefChatSummary(
    val id: String, val title: String = tr("New chat"), val updatedAt: String = "", val waiting: WaitingPlan? = null,
    val unread: Int = 0, // its new replies
    val firstUnread: Int? = null, // the place of the first of them in the whole chat
    val openingLine: String? = null, // while the Chief replies in it: what it said it is about to do (OpeningLine)
    val firstQuestion: String? = null, // the unanswered first question of a new account (ADR 304)
)

/** A bot's plan for the Chief that waits for your "Approve". */
@Serializable
data class WaitingPlan(val from: BotRef = BotRef(), val text: String = "")

@Serializable
data class ChiefOverview(
    val chief: ChiefInfo = ChiefInfo(), val chats: List<ChiefChatSummary> = emptyList(), val busy: Boolean = false,
    val unread: Int = 0, // the new replies of all its chats, for the Chief's one place in the list
    val catchUp: CatchUpLine? = null, // the line for its row after hours away (CatchUp, ADR 299)
)

@Serializable
data class ChiefActivity(val tool: String = "", val text: String? = null)

/** What a Chief message is about (ADR 223, ADR 260): its team, and its project where the chat is not that project's own; the project alone for a check-in or a bot's result. */
@Serializable
data class MessageAbout(val team: AboutTeam? = null, val project: AboutProject? = null)

@Serializable
data class AboutTeam(val id: String = "", val name: String = "", val color: String? = null)

@Serializable
data class AboutProject(val id: String = "", val name: String = "", val color: String? = null)

/** The answer an unasked message was given, kept on it (`notification-answers`, ADR 300): its buttons are gone, and a tap on its old notification sends nothing. */
@Serializable
data class AnswerGiven(val text: String = "", val at: String = "")

@Serializable
data class ChiefMessage(
    val role: String,
    val projectUpdate: String? = null,
    val activity: ChiefActivity? = null,
    val text: String = "",
    val attachments: List<Attachment>? = null,
    // `error` as the server sends it: words for the Chief's own failed reply, `true` for a bot's report that
    // didn't finish (its text says why). Read it through [error] and [failed].
    @SerialName("error") val errorValue: JsonElement? = null,
    val pending: Boolean = false,
    val at: String? = null,
    val endedAt: String? = null, // a Chief reply: when it finished
    val from: BotRef? = null, // role "suggestion" or "report": the bot that sent it
    val files: List<Attachment>? = null, // report, and a Chief reply about a bot's result: files the bot attached to its reply
    val status: String? = null, // suggestion: pending | answered | dismissed
    val card: TileRef? = null, // the owner's message: the tile of the project's board it pointed at (ADR 276)
    val cards: List<String>? = null, // the cards in Needs you it names, drawn under it while they wait (ADR 252)
    val choices: List<String>? = null, // quick answers to its closing question
    val yes: Int? = null, // the index of the choice that says yes: filled with the bot's colour
    val choicesDismissed: Boolean = false, // the owner put its quick answers away with the small × (`choices-dismiss`): drawn without them
    val questions: List<String>? = null, // several questions at once: a card with a box under each
    val questionChoices: List<List<String>?>? = null, // each question's choices (null for one without), drawn under its box
    val actions: List<ChiefAction>? = null, // what it did while replying
    val draft: MailDraft? = null, // a mail draft waiting for the owner's word to send it (`mail-draft`, #415)
    val prepared: PreparedAction? = null, // what the server sends when its card is tapped (`prepared-actions`, ADR 291)
    val facts: Facts? = null, // the facts a get-to-know-me look read, as the "Remember these" card (`facts-card`, ADR 290); its answer buttons stay under it
    val answered: AnswerGiven? = null, // an unasked message that was answered, with the answer that went: its buttons are not drawn (`notification-answers`, ADR 300)
    val answerKey: String? = null, // an unasked message with answer buttons: the key a tap sends them with, here and in its notification, so it is sent once (`notification-answers`, ADR 300)
    val unasked: Boolean = false, // the Chief wrote it without being asked: it gets 👍 and 👎 (Ratings)
    val job: JsonElement? = null, // the Chief's own job wrote it ({ id, name }): the feed announces it as unasked, though the chat has no `unasked` on it (the widget's line, ADR 301)
    val kept: JsonElement? = null, // a page's keeping run wrote it ({ slug, title }): the feed announces it as unasked too, though the chat has no `unasked` on it (the widget's line, ADR 301)
    val rating: String? = null, // an unasked message: "up" or "down" as the owner rated it, or none
    // A Chief reply: what the owner steered into it and it read (`chief-steer`, ADR 040), kept as it came. Read it through [steered].
    @SerialName("steered") val steeredValue: JsonElement? = null,
    // A Chief reply's plan (`plan`), kept as it came. Read it through [plan].
    @SerialName("plan") val planValue: JsonElement? = null,
    // A Chief reply: the pages it saved with save_page (#384), kept as they came. Read them through [pages].
    @SerialName("pages") val pagesValue: JsonElement? = null,
    // A Chief reply: the pages its bots saved in the task it handed them, each with its `botId` and `bot`. Read them through [botPages].
    @SerialName("botPages") val botPagesValue: JsonElement? = null,
    val about: MessageAbout? = null, // the team it is about (ADR 223), drawn above it
    // A project update's data (`update`, `project-update-card`, #1755), kept as it came. Read it through [update].
    @SerialName("update") val updateValue: JsonElement? = null,
    // The note of a new version as data (`versionUpdate`, `version-update-card`, #1759), kept as it came. Read it through [versionUpdate].
    @SerialName("versionUpdate") val versionUpdateValue: JsonElement? = null,
) {
    /** A project update's data, for its card; null for any other message and from a server without `project-update-card`. */
    val update: ProjectUpdateCard? get() = if (projectUpdate != null) ProjectUpdateCard.of(updateValue) else null

    /** The note of a new version as data, for its card; null for any other message and from a server without `version-update-card`. */
    val versionUpdate: VersionUpdateCard? get() = VersionUpdateCard.of(versionUpdateValue)

    /** The steps of its work, or null for none. */
    val plan: Plan? get() = Plan.of(planValue)

    /** The pages it saved, a chip each under it; none from a server without `chief-pages`. */
    val pages: List<PageRef> get() = Pages.refs(pagesValue)

    /** The pages its bots saved, by bot, a chip each under it, opened at that bot's routes. */
    val botPages: Map<String, List<PageRef>> get() = Pages.refs(botPagesValue).filter { it.botId.isNotBlank() }.groupBy { it.botId }

    /** The owner's messages this reply read while it worked, in the order read: drawn before it, without buttons. */
    val steered: List<Steered> get() = Steered.list(steeredValue)

    /** Why it failed, in words, or null. */
    val error: String? get() = (errorValue as? JsonPrimitive)?.takeIf { it.isString }?.content

    /** It didn't finish: `error` came as words or as `true`. */
    val failed: Boolean get() = error != null || (errorValue as? JsonPrimitive)?.booleanOrNull == true
}

@Serializable
data class ChiefChat(
    val id: String,
    val title: String = tr("New chat"),
    val messages: List<ChiefMessage> = emptyList(),
    val busy: Boolean = false,
    val offset: Int = 0, // where messages start in the whole chat (a part of a long one)
    val total: Int = -1, // how many the whole chat has; -1: an older botdot, which sends them all
    val unread: Int = 0, // its new replies
    val firstUnread: Int? = null, // the place of the first of them in the whole chat (counted like offset)
    val openingLine: String? = null, // while the Chief replies: what it said it is about to do (OpeningLine)
    // The owner's messages that wait for the reply to end (`message-waits`), kept as they came. Read them through [queued].
    @SerialName("queued") val queuedValue: JsonElement? = null,
) {
    /** The owner's messages that wait until the Chief is free, oldest first. */
    val queued: List<Queued> get() = Queued.list(queuedValue)
}

/** What botdot answers to the report of the chat on screen (POST /api/read). */
@Serializable
data class ReadAnswer(val ok: Boolean = false, val chat: String? = null, val readAt: String? = null, val repeatMs: Long = 0)

/** One line of a run's live stream (?simple): start, a step, text the bot says, end. */
sealed interface RunEvent {
    data class Step(val text: String) : RunEvent
    data class Text(val text: String) : RunEvent
    data class End(val status: String) : RunEvent
    /** It attached a file while it keeps working. */
    data object File : RunEvent
    /**
     * Its line: its opening line, what it said it is about to do; or ([working]) its working line, what the line reads now.
     * [spoken]: how a voice says a working line, when it is one of the server's fixed phrases (ADR 328, "What is said while it works").
     */
    data class Line(val text: String, val working: Boolean = false, val spoken: String? = null) : RunEvent
    /** Its reply as it is written so far, the whole draft ("" when a tool call took it away): see [ReplyDraft]. */
    data class Draft(val text: String) : RunEvent
    /** Its plan, each time it changes, kept as it came: the whole plan, or none when it was cleared (docs/api.md, "The plan"). */
    data class Planned(val value: JsonElement?) : RunEvent {
        val plan: Plan? get() = Plan.of(value)
    }

    companion object {
        /** One event of the stream as the server sent it; null for one this app does not draw. */
        fun of(o: JsonObject): RunEvent? = when (o.str("type")) {
            "step" -> Step(o.str("text"))
            "text" -> Text(o.str("text"))
            "end" -> End((o["run"] as? JsonObject)?.str("status").orEmpty())
            "file" -> File
            "opening_line" -> Line(o.str("text"))
            "working_line" -> Line(o.str("text"), working = true, spoken = o.str("spoken").trim().ifEmpty { null })
            "reply_draft" -> Draft(o.str("text"))
            "plan" -> Planned(o["plan"])
            else -> null
        }
    }
}

/** One event from the live feed (/api/events). */
data class FeedEvent(val id: String?, val type: String, val data: kotlinx.serialization.json.JsonObject)

/** Whether event [id] is one the feed replays from before [hello] (where it stood when we connected): same run of
 *  botdot ("<boot>.<n>"), and not after it. */
fun isReplayOf(id: String?, hello: String?): Boolean {
    if (hello == null || id == null || id.substringBeforeLast('.') != hello.substringBeforeLast('.')) return false
    val n = id.substringAfterLast('.').toLongOrNull() ?: return false
    return n <= (hello.substringAfterLast('.').toLongOrNull() ?: return false)
}

// ---------- things that need the owner (phase 2) ----------

@Serializable
data class BotRef(val id: String = "", val name: String = "", val emoji: String = "🤖", val color: String? = null)

/**
 * A message the search box found, or one a tap goes to: a bot's run (runId, bot, fromBot between bots), a member's turn
 * in a group (runId, bot, group) or a Chief reply (chatId, index). snippet marks matches with «…».
 */
@Serializable
data class ChatHit(
    val runId: String? = null, val bot: BotRef? = null, val fromBot: BotRef? = null, val group: GroupRef? = null,
    val chatId: String? = null, val index: Int? = null, val title: String? = null,
    val at: String? = null, val snippet: String = "",
)

/** The words of the row of a secret a bot asks to save (`vault-save`, ADR 153): its label, and Show and Hide. */
data class SecretWords(val label: String, val show: String, val hide: String)

/**
 * Something a bot (or the Chief) asked you for: a permission it lacks, a skill to install from a link, or a tool to
 * install on the botdot server for one bot ([bot]).
 */
@Serializable
data class Ask(
    val id: String,
    val kind: String = "permission", // "permission" | "skill" | "tool" | "bot-change" | "connector-action" | "vault-switch" | "vault-remove" | "vault-save" | "vault-file" | "override" | "chief-action" | "room-tool" | "room-post" | "computer-step"
    val permission: String? = null,
    val reason: String = "",
    val bot: BotRef? = null,
    val forBots: List<BotRef> = emptyList(),
    val url: String = "",
    val skill: AskSkill? = null,
    val what: AskWhat? = null,
    // The card's title, which a changed bot and an action in a connected app now get in the owner's words. Kept as
    // it came, like the fields below; read it through [title].
    @SerialName("title") val titleValue: JsonElement? = null,
    val details: String = "",
    // A tool to install: what its card shows, as the server wrote it (see ToolCard). These five are kept as they
    // came: one of them of a kind this app does not expect is left out of the card, and the asks are still read.
    val meta: JsonElement? = null,
    val body: JsonElement? = null,
    val warning: JsonElement? = null,
    val facts: JsonElement? = null,
    val tool: JsonElement? = null,
    // What says who carries on after the yes, who asked for a changed bot and what changes, and what an action in a
    // connected app sends and whether its run still waits (docs/api.md, "What follows a yes"). Kept as they came,
    // like the five above: one of a kind this app does not expect leaves today's card, and the asks are still read.
    @SerialName("then") val thenValue: JsonElement? = null,
    @SerialName("by") val byValue: JsonElement? = null,
    @SerialName("parts") val partsValue: JsonElement? = null,
    @SerialName("rows") val rowsValue: JsonElement? = null,
    @SerialName("held") val heldValue: JsonElement? = null,
    @SerialName("stoppedAt") val stoppedAtValue: JsonElement? = null,
    // What the yes button of a changed bot reads, and whether an action is too long to show in full ("A changed
    // bot" and "An action in a connected app"). Kept as they came, like the fields above.
    @SerialName("yes") val yesValue: JsonElement? = null,
    // A rule a bot asks to lift (`override`, #253): the words of its second yes, "Allow always for this bot".
    @SerialName("always") val alwaysValue: JsonElement? = null,
    // "Always allow" for one bot or all bots (ADR 201): { question, note, only, all }, kept as it came.
    @SerialName("everyBot") val everyBotValue: JsonElement? = null,
    // What each answer does (`answers`, with `ask-answers` in features): the action as the question (`headline`), one line
    // under it (`lead`) and the three buttons with their lines. Kept as they came, like the fields above.
    @SerialName("headline") val headlineValue: JsonElement? = null,
    @SerialName("lead") val leadValue: JsonElement? = null,
    @SerialName("answers") val answersValue: JsonElement? = null,
    @SerialName("more") val moreValue: JsonElement? = null,
    // A skill a bot wrote after its run read content from others (docs/api.md, "A skill that waits"): `written`,
    // and the server's line for it (`text`). Kept as they came, like the fields above.
    @SerialName("written") val writtenValue: JsonElement? = null,
    @SerialName("text") val textValue: JsonElement? = null,
    // The Chief's own action in a connected app (docs/api.md, "An action in a connected app"): `chief: true`.
    @SerialName("chief") val chiefValue: JsonElement? = null,
    // The group it was asked in (docs/api.md, "A card and a question in a group"), kept as it came. Read it through [group].
    @SerialName("groupId") val groupIdValue: JsonElement? = null,
    @SerialName("groupName") val groupNameValue: JsonElement? = null,
    // The card it shares with everything else its run waits on (docs/api.md, "One card per run"), kept as it came.
    @SerialName("batch") val batchValue: JsonElement? = null,
    // A secret a bot asks to save in the Vault (`vault-save`, ADR 153): the words of its row, never the secret itself.
    @SerialName("secret") val secretValue: JsonElement? = null,
    // A missing connected app (`connect-app`, ADR 168): the app's slug and name, connect, reconnect or setup, its main
    // button by a verb (`act`, see AskAct), its no word, and the Chief chat it was offered in. Kept as they came.
    @SerialName("app") val appValue: JsonElement? = null,
    @SerialName("name") val nameValue: JsonElement? = null,
    @SerialName("mode") val modeValue: JsonElement? = null,
    // The address of an MCP server the Chief proposes (mode `server`, ADR 266).
    @SerialName("serverUrl") val serverUrlValue: JsonElement? = null,
    @SerialName("act") val actValue: JsonElement? = null,
    // A new version that waits (`update`, #1690, ADR 271): its buttons by verb (`acts`) and whether the account is busy.
    @SerialName("acts") val actsValue: JsonElement? = null,
    @SerialName("busy") val busyValue: JsonElement? = null,
    @SerialName("no") val noValue: JsonElement? = null,
    @SerialName("chatId") val chatIdValue: JsonElement? = null,
) {
    /** Its main button as the server names it by a verb, or null: the buttons of its kind. */
    val act: AskAct? get() = AskAct.of(actValue)
    /** A new version's buttons in the server's order, the main one first; none while it moves (see [updateButtons]). */
    val acts: List<AskAct> get() = (actsValue as? JsonArray).orEmpty().mapNotNull { AskAct.of(it) }
    /** Whether the account is busy, as the front door asked it; null when it could not. "Now" asks first only when it is. */
    val busy: Boolean? get() = (busyValue as? JsonPrimitive)?.takeIf { !it.isString }?.booleanOrNull
    /** A missing app's slug ("gmail"), or "". */
    val app: String get() = appValue.textOrNull().orEmpty()
    /** A missing app's name ("Gmail"), else its slug. */
    val appName: String get() = nameValue.textOrNull() ?: app
    /** A missing app's card: "connect", "reconnect" or "setup", or "server" for an MCP server the Chief proposes; "" for any other card. */
    val mode: String get() = modeValue.textOrNull().orEmpty()
    /** The proposed MCP server's address, or "". */
    val serverUrl: String get() = serverUrlValue.textOrNull().orEmpty()
    /** The no button's word the server gives ("Not now"), or null. */
    val no: String? get() = noValue.textOrNull()
    /** The Chief chat a card was offered in, or null. */
    val chatId: String? get() = chatIdValue.textOrNull()

    /** The row of the secret a yes saves (`vault-save`), hidden until Show, or null. */
    val secret: SecretWords? get() = (secretValue as? JsonObject)?.let { o ->
        SecretWords(o["label"].textOrNull() ?: return@let null, o["show"].textOrNull() ?: return@let null, o["hide"].textOrNull() ?: return@let null)
    }

    /** The card of several it is on, or null: a card of its own. */
    val batch: AskBatch? get() = AskBatch.of(batchValue)

    /** The group it was asked in, or null: a card of its bot's own chat. */
    val group: GroupRef? get() = GroupRef.of(groupIdValue, groupNameValue)

    /** A skill the bot wrote itself, which waits for the owner's OK: its card shows the whole text a yes would save. */
    val written: Boolean get() = kind == "skill" && isTrue(writtenValue)

    /** The server's line for the ask ("Wants to keep a skill it wrote: “weekly-roundup”"); "" when it sent none. */
    val line: String get() = textValue.textOrNull().orEmpty()

    /** The card's title as the server wrote it; "" when it sent none, or one that is no text. */
    val title: String get() = titleValue.textOrNull().orEmpty()
    /** The words of a second yes the server offers ("Allow always for this bot"), or null. */
    val always: String? get() = alwaysValue.textOrNull()
    /** Whom "Always allow" asks about, this bot or all bots (ADR 201); null on a card that offers this bot only. */
    val everyBot: EveryBot? get() = EveryBot.of(everyBotValue)
    /** The action itself as the card's question (a rule a bot asks to lift), or null: the card's [title]. */
    val headline: String? get() = headlineValue.textOrNull()
    /** The one line under the question that says why, or null. */
    val lead: String? get() = leadValue.textOrNull()
    /** What each answer does, in the server's words, or null from a server that sends none: the card as it was. */
    val answers: AskAnswers? get() = AskAnswers.of(answersValue)

    /** What a yes would start, or null: the yes only changes the setting, or the server says nothing of it. */
    val then: Then? get() = Then.of(thenValue)

    /** A changed bot that the Chief asked for (`by: "chief"`): its card stands in the Chief's chat too. */
    val byChief: Boolean get() = byValue.textOrNull() == "chief"
    /** The Chief's own action in a connected app, not a bot's (ADR 047). */
    val chiefsAction: Boolean get() = isTrue(chiefValue)

    /**
     * What a bot change changes, one entry per field, or none: the card then shows `details`. All of them or none:
     * with one entry this app cannot read the card would show less than the yes approves. An entry is read when it
     * has a label, what the field becomes as text, and what it was either left out or as text.
     */
    val parts: List<ChangedPart> get() = whole(partsValue) { o ->
        val label = o["label"].textOrNull() ?: return@whole null
        val was = when (val w = o["was"]) {
            null, JsonNull -> null
            else -> (w as? JsonPrimitive)?.takeIf { it.isString }?.content?.trim() ?: return@whole null
        }
        if (said(o["now"])) ChangedPart(label, was, ToolCard.text(o["now"])) else null
    }

    /** What an action in a connected app sends, as rows of a label and its value, or none: the card then shows `details`. All of them or none, as [parts]. */
    val rows: List<ToolCard.Fact> get() = whole(rowsValue) { o ->
        ToolCard.Fact(ToolCard.text(o["label"]), ToolCard.text(o["value"])).takeIf { it.label.isNotEmpty() && said(o["value"]) }
    }

    /** A connected-app action: true while its run waits for the answer, false once it stopped waiting; null when the server does not say. */
    val held: Boolean? get() = (heldValue as? JsonPrimitive)?.takeIf { !it.isString }?.booleanOrNull

    /** When the run stopped waiting for the answer, as the server wrote it. */
    val stoppedAt: String? get() = stoppedAtValue.textOrNull()

    /** What the yes button reads, in the server's word ("Allow"), or null: the app's own "Approve". */
    val yes: String? get() = yesValue.textOrNull()

    /**
     * Whether a row of a connected-app action was clipped: `more: true` on the row, as the feed's short form marks
     * it. Such a value is less than the action sends, so the card that draws it takes no yes. No row of
     * `GET /api/asks` is clipped.
     */
    val rowsCut: Boolean get() = (rowsValue as? JsonArray).orEmpty().any { isTrue((it as? JsonObject)?.get("more")) }

    /**
     * Whether the action is too long to show in full: `more: true` on the ask, beside its rows. In `GET /api/asks`,
     * where the app's cards come from, the rows are then the first that fit, each whole, and the server refuses
     * "Allow once": it would send what no card shows.
     */
    val tooLong: Boolean get() = isTrue(moreValue)

    /**
     * What the Chief asked to do after it read the web in a chat (kind "chief-action", docs/api.md "The Chief reads
     * the web"): why it waits, in the server's words (`meta`), or "".
     */
    val chiefActionLine: String get() = meta.textOrNull().orEmpty()

    /** Whether such a card takes a yes: it shows all the yes does, no row clipped and nothing too long to show. */
    val chiefActionYes: Boolean get() = kind == "chief-action" && !rowsCut && !tooLong

    /**
     * Whether Home's row answers a rule to lift on its own: the card says the whole action (`headline`), its answers come in
     * the server's words (`answers`), and nothing is too long to show or cut. Any other card is opened from its row.
     */
    val rowSaysAll: Boolean get() = kind == "override" && !headline.isNullOrBlank() && answers != null && !tooLong && !rowsCut

    /** A shared room's card (kind "room-tool" or "room-post", docs/api.md "Shared rooms: the owner's mention"). */
    val isRoomCard: Boolean get() = kind == "room-tool" || kind == "room-post"

    /** Why such a card waits, in the server's words (`meta`), or "". */
    val roomLine: String get() = meta.textOrNull().orEmpty()

    /** Whether such a card takes a yes: it shows all the yes approves, no row clipped and nothing too long to show. */
    val roomYes: Boolean get() = isRoomCard && !rowsCut && !tooLong

    companion object {
        /** A value the card can show: text (also empty: an email without a subject) or a number. */
        private fun said(v: JsonElement?): Boolean = v is JsonPrimitive && (v.isString || ToolCard.text(v).isNotEmpty())

        /** Every entry of a list read with [read], or nothing when the list is none or one entry cannot be read. */
        private fun <T : Any> whole(list: JsonElement?, read: (JsonObject) -> T?): List<T> =
            (list as? JsonArray).orEmpty().map { (it as? JsonObject)?.let(read) ?: return emptyList() }

        /**
         * The asks of `GET /api/asks`, each read by itself: one this app cannot read is left out, and the others
         * are still there to answer. So is one whose main button has a verb this app does not know (`act`).
         */
        fun list(answer: String): List<Ask> = (Api.JSON.parseToJsonElement(answer) as JsonArray)
            .mapNotNull { runCatching { Api.JSON.decodeFromJsonElement(serializer(), it) }.getOrNull()?.takeIf { a -> !a.unknownAct } }
    }
}

/**
 * Whether the ask's card stands at the end of the chat [scope]: a bot's id, or "chief" for the Chief's chats. A bot's
 * chat has what that bot asked for; the Chief's, the skills the Chief asked for. A tool to install is in both, as on
 * the web page: the Chief asked for it, and it is installed for that bot. So is a changed bot that the Chief asked
 * for: the card is where the owner asked, and in the chat of the bot it changes. What the Chief asked to do after it
 * read the web stands in the Chief's chats. A card asked in a group
 * (`groupId`) stands in that group's chat ([scope] "group:<id>") and nowhere else.
 */
fun Ask.standsInChat(scope: String): Boolean = when {
    group != null -> groupOfChat(scope) == group?.id // asked in a group: at the end of that group's chat, and in no other
    groupOfChat(scope) != null -> false
    ToolCard.isTool(this) || (kind == "bot-change" && byChief) -> scope == "chief" || bot?.id == scope
    // A missing app's card: the Chief's own in its chat, and one the Chief offered for a bot in both chats.
    kind == "connect-app" && bot != null && chatId != null -> scope == "chief" || bot?.id == scope
    scope == "chief" -> ((kind == "skill" || kind == "vault-remove") && bot == null) || (kind == "connect-app" && bot == null) || kind == "chief-action"
    else -> bot?.id == scope
}

/** The words of "Always allow" for one bot or all bots (ADR 201), as the server wrote them. */
data class EveryBot(val question: String, val note: String, val only: String, val all: String) {
    companion object {
        /** `everyBot` as the server sent it; null when any of its words is missing. */
        fun of(v: JsonElement?): EveryBot? {
            val o = v as? JsonObject ?: return null
            return EveryBot(o["question"].textOrNull() ?: return null, o["note"].textOrNull().orEmpty(), o["only"].textOrNull() ?: return null, o["all"].textOrNull() ?: return null)
        }
    }
}

/** One answer of a card: the button's words and the one line under them that says what it does. */
data class AskAnswer(val label: String, val line: String)

/**
 * What the three answers of a card do (`answers`, docs/api.md "A rule a bot asks to lift"), as the server worded them: a
 * bot can't soften what a yes gives. [yes] and [always] are missing where the card can't give them.
 */
data class AskAnswers(val yes: AskAnswer?, val always: AskAnswer?, val no: AskAnswer) {
    companion object {
        /** `answers` as the server sent it; null without a no and a yes or an always, so that a card never shows fewer buttons than it has. */
        fun of(v: JsonElement?): AskAnswers? {
            val o = v as? JsonObject ?: return null
            fun one(e: JsonElement?): AskAnswer? { val a = e as? JsonObject ?: return null; return AskAnswer(a["label"].textOrNull() ?: return null, a["line"].textOrNull().orEmpty()) }
            val yes = one(o["yes"]); val always = one(o["always"])
            return AskAnswers(yes, always, one(o["no"]) ?: return null).takeIf { yes != null || always != null }
        }
    }
}

/** What every bot may do without asking: `GET /api/connector-actions`. */
@Serializable
data class GrantList(val grants: List<AlwaysAllowed> = emptyList())

/**
 * What a yes on a card would start (`then`, docs/api.md "What follows a yes"): the server's sentence, shown on the
 * card as it is. [chatId] and [here] when the Chief carries on: the Chief chat it does so in, and the sentence for a
 * card drawn in that chat.
 */
data class Then(val text: String, val chatId: String? = null, val here: String? = null) {
    /** The card's line: [here] on a card that stands in the Chief chat [chiefChat] it speaks of, [text] everywhere else. */
    fun line(chiefChat: String? = null): String = here?.takeIf { chatId != null && chatId == chiefChat } ?: text

    companion object {
        /** `then` as the server sent it; null without a sentence to show. */
        fun of(v: JsonElement?): Then? {
            val o = v as? JsonObject ?: return null
            return Then(o["text"].textOrNull() ?: return null, o["chatId"].textOrNull(), o["here"].textOrNull())
        }

        /**
         * Who carries on after the yes on each waiting job, from the feed's `approvals`: "<botId>/<jobId>" to the
         * job's `then`. null when it lists no jobs.
         */
        fun ofJobs(approvals: JsonObject): Map<String, Then>? = approvals.arr("jobs")?.mapNotNull { j ->
            (j as? JsonObject)?.let { o -> of(o["then"])?.let { "${o.str("botId")}/${o.str("jobId")}" to it } }
        }?.toMap()
    }
}

/**
 * What the owner's yes started (`carriesOn` in its answer): the server's words, printed after the app's own word
 * for the answer ("Allowed · it carries on").
 */
data class CarriesOn(val text: String) {
    companion object {
        /** From the answer of a yes, as it came. null when it names nothing, or is not what this app expects: the yes still went. */
        fun of(answer: String): CarriesOn? = runCatching {
            ((Api.JSON.parseToJsonElement(answer) as? JsonObject)?.get("carriesOn") as? JsonObject)?.get("text").textOrNull()?.let(::CarriesOn)
        }.getOrNull()
    }
}

/**
 * What the server answers to a yes or a no on a card: its own words for an answered card ([text]: "Declined and
 * removed", "Changed: daily at 07:00", "Kept as it was: daily at 08:00"), whether a no kept an approved job or tile
 * as it was ([kept]), and what a yes started ([carriesOn]). All of it is none from a server that says none of it.
 */
data class Answered(val text: String? = null, val kept: Boolean = false, val carriesOn: CarriesOn? = null) {
    companion object {
        /** From the answer as it came. What is not what this app expects is left out: the answer still went. */
        fun of(answer: String): Answered {
            val o = runCatching { Api.JSON.parseToJsonElement(answer) as? JsonObject }.getOrNull()
            return Answered(o?.get("text").textOrNull(), isTrue(o?.get("kept")), CarriesOn.of(answer))
        }
    }
}

/**
 * The card of everything one bot run, or the Chief in one chat, waits on (`batch`, docs/api.md "One card per run"):
 * its [id], the server's [title], and whether "Allow all" leaves this ask's yes to its own buttons ([own]: a Vault
 * secret, an action too long to show in full).
 */
data class AskBatch(val id: String, val title: String, val own: Boolean = false) {
    companion object {
        fun of(v: JsonElement?): AskBatch? {
            val o = v as? JsonObject ?: return null
            val id = o["id"].textOrNull()?.takeIf { it.isNotBlank() } ?: return null
            return AskBatch(id, o["title"].textOrNull().orEmpty(), isTrue(o["own"]))
        }
    }
}

/** What Needs you draws of the asks: an ask on its own card, or the asks of one card of several ([Several]). */
sealed interface AskCard {
    val key: String
    data class One(val ask: Ask) : AskCard { override val key get() = "a:${ask.id}" }
    data class Several(val id: String, val title: String, val asks: List<Ask>) : AskCard { override val key get() = "b:$id" }
}

/**
 * The asks as cards, in their order: those that share a `batch` are one card where the first of them stood. A batch
 * with one ask left (the others answered) is that ask's own card again. The web page does the same (needs.js batched).
 */
fun askCards(asks: List<Ask>): List<AskCard> {
    val byBatch = asks.filter { it.batch != null }.groupBy { it.batch!!.id }.filterValues { it.size > 1 }
    val drawn = mutableSetOf<String>()
    return asks.mapNotNull { a ->
        val id = a.batch?.id
        val several = id?.let { byBatch[it] } ?: return@mapNotNull AskCard.One(a)
        if (drawn.add(id)) AskCard.Several(id, several.first().batch!!.title, several) else null
    }
}

/**
 * The server's answer to "Allow all" or "Decline all" (`POST /api/asks/batch/:id`): each ask it answered, by id, with
 * what its own card's answer says, or [Done.error] where it could not be answered and keeps its card.
 */
data class BatchAnswered(val done: List<Done>) {
    data class Done(val id: String, val answered: Answered?, val error: String?)
    companion object {
        fun of(answer: String): BatchAnswered {
            val list = runCatching { (Api.JSON.parseToJsonElement(answer) as? JsonObject)?.get("answers") as? JsonArray }.getOrNull().orEmpty()
            return BatchAnswered(list.mapNotNull { e ->
                val o = e as? JsonObject ?: return@mapNotNull null
                val id = o["id"].textOrNull() ?: return@mapNotNull null
                if ((o["ok"] as? JsonPrimitive)?.booleanOrNull == false) Done(id, null, o["error"].textOrNull() ?: tr("It could not be answered."))
                else Done(id, Answered.of(o.toString()), null)
            })
        }
    }
}

/** One changed field of a bot change (`parts`): a text has what it [was] and what it is [now]; anything else has no [was]. */
data class ChangedPart(val label: String, val was: String?, val now: String)

/** The skill of a skill ask. [instructions]: of a skill a bot wrote, the whole text a yes would save (`GET /api/asks`). */
@Serializable
data class AskSkill(val name: String = "", val description: String = "", val files: Int = 0, val exists: Boolean = false, val instructions: String = "")

@Serializable
data class AskWhat(val label: String = "", val hint: String = "")

@Serializable
data class CardRef(val id: String = "", val name: String = "", val brand: String? = null, val last4: String? = null)

@Serializable
data class ExistingLogin(val id: String, val name: String = "", val username: String = "", val allowed: Boolean = false)

/**
 * The login already shared with the bot that a save of a request replaces (`replaces` of a login request, #1818): the
 * card names it and fills in its username and type, so that the save updates it in place.
 */
@Serializable
data class ReplacedLogin(val id: String, val name: String = "", val username: String = "", val type: String = "login")

/** A login saved for another website than the one a bot asks a login for (see OtherLogins). */
@Serializable
data class OtherLogin(val id: String, val name: String = "", val username: String = "", val site: String = "")

/** A bot asking for a login ("login") or to pay with a saved card ("card"). */
@Serializable
data class LoginRequest(
    val id: String,
    val kind: String = "login",
    // What the bot or the Chief asked for: login, api-token or other (VaultTypes).
    val type: String = "login",
    val site: String = "",
    val name: String = "",
    val username: String = "",
    val reason: String = "",
    val from: String = "bot",
    val amount: String = "",
    val card: CardRef? = null,
    val bot: BotRef? = null,
    val existing: List<ExistingLogin> = emptyList(),
    // The saved logins of other websites; a server from before them sends none.
    val others: List<OtherLogin> = emptyList(),
    // A bot's request that the Chief asked for too (#1818): it stands in the Chief's chat as well as the bot's.
    val chiefAsked: Boolean = false,
    // The saved login a save replaces, when one is shared with the bot; a server from before it sends none.
    val replaces: ReplacedLogin? = null,
    // The group it was asked in (docs/api.md, "A card and a question in a group"), kept as it came. Read it through [group].
    @SerialName("groupId") val groupIdValue: JsonElement? = null,
    @SerialName("groupName") val groupNameValue: JsonElement? = null,
) {
    /** The group it was asked in, or null: a card of its bot's own chat. */
    val group: GroupRef? get() = GroupRef.of(groupIdValue, groupNameValue)

    /** The username the card starts with: the replaced login's, so that the save lands on it, else the one asked for. */
    val askedUsername: String get() = replaces?.username ?: username

    /** The type the card starts with: the replaced login's, else the one asked for. */
    val askedType: String get() = replaces?.type ?: type

    /**
     * Whether its card stands at the end of the Chief's chat ([chief]) or of the chat of bot [scope] (outside a group): the
     * Chief's own request in the Chief's, a bot's in its bot's, and one the Chief joined (`chiefAsked`) in both (#1818).
     */
    fun standsInChat(chief: Boolean, scope: String): Boolean =
        if (chief) from == "chief" || chiefAsked else bot?.id == scope && from != "chief"
}

@Serializable
data class BitwardenStatus(
    val installed: Boolean = true,
    val configured: Boolean = false,
    val unlocked: Boolean = false,
    val email: String? = null,
    val server: String? = null,
    val items: Int? = null,
    val lastSync: String? = null,
    val error: String? = null,
    val wantedBy: BotRef? = null,
)

@Serializable
data class NoteRef(val id: String = "", val text: String = "")

/**
 * A memory change that waits for the owner's OK: one to the shared memory from a run that read outside content, or
 * a guarded one (a change to what the owner said, and a forget that waits; docs/api.md, "The contract"). The card's
 * words are the server's, kept as they came and read through [memoryCard].
 */
@Serializable
data class MemoryChange(
    val id: String,
    val action: String = "add", // "add" | "edit" | "remove" | "erase" (a forget that waits)
    val owner: String = "",
    val text: String = "",
    val topic: String = "",
    val by: String? = null,
    val botId: String? = null,
    val reason: String = "",
    val at: String? = null,
    val current: NoteRef? = null,
    val bot: BotRef? = null,
    @SerialName("title") val titleValue: JsonElement? = null,
    @SerialName("meta") val metaValue: JsonElement? = null,
    @SerialName("yes") val yesValue: JsonElement? = null,
    @SerialName("no") val noValue: JsonElement? = null,
    @SerialName("guarded") val guardedValue: JsonElement? = null,
    // The group it was asked in (docs/api.md, "A card and a question in a group"), kept as it came. Read it through [group].
    @SerialName("groupId") val groupIdValue: JsonElement? = null,
    @SerialName("groupName") val groupNameValue: JsonElement? = null,
) {
    /** The group it was asked in, or null: a card of its bot's own chat. */
    val group: GroupRef? get() = GroupRef.of(groupIdValue, groupNameValue)

    /** A guarded change: a card of its own, never part of "Approve all" or its count. */
    val guarded: Boolean get() = isTrue(guardedValue)
}

/**
 * What the card of a waiting memory change shows. [now]: the note that comes, the note that goes, or what a forget
 * would erase. [was]: what a change takes away; with [oneBlock] it stands struck above [now] in one block, so that a
 * closed card shows the start of both, as the web page draws it. Without, each is a block of its own, as before.
 */
data class MemoryCard(val title: String, val meta: String, val was: String?, val now: String, val yes: String, val no: String, val oneBlock: Boolean = false)

/**
 * The card of [m]. Against a server that announces `memory-cards` and sends them, its title, why it waits and
 * both buttons are the server's words ([cardWords]), the same in every app, and the app adds none. Otherwise the
 * card reads as it did before: the app's titles, "Now: …" and "New: …", and a yes that reads "Forget it" for a removal.
 */
fun memoryCard(m: MemoryChange, features: Collection<String>?): MemoryCard {
    val current = m.current?.text?.trim().orEmpty()
    val text = m.text.trim()
    // A guarded change is never drawn in the words of a change to the shared memory: without the server's (a
    // server that breaks the contract), the app's copy of them, so that no "Approve" stands on a forget.
    val words = cardWords(features, m.titleValue, m.yesValue, m.noValue) ?: guardedWords(m.action).takeIf { m.guarded }
    if (words != null) {
        val meta = listOfNotNull(m.metaValue.textOrNull(), m.reason.trim().ifEmpty { null }).joinToString(" · ")
        return when (m.action) {
            "edit" -> MemoryCard(words.title, meta, current.takeIf { it.isNotEmpty() && it != text }, text, words.yes, words.no, oneBlock = true)
            "remove" -> MemoryCard(words.title, meta, null, current, words.yes, words.no)
            else -> MemoryCard(words.title, meta, null, text, words.yes, words.no)
        }
    }
    val own = when (m.action) { "edit" -> tr("Change in the shared memory"); "remove" -> tr("Remove from the shared memory"); else -> tr("Add to the shared memory") }
    val meta = listOfNotNull(tr("after reading outside content"), m.reason.takeIf { it.isNotBlank() }).joinToString(" · ")
    return MemoryCard(own, meta, current.takeIf { it.isNotEmpty() && m.action != "add" }?.let { tr("Now: {text}", "text" to it) },
        if (m.text.isBlank()) "" else if (m.action == "edit") tr("New: {text}", "text" to m.text) else m.text, if (m.action == "remove") tr("Forget it") else tr("Approve"), tr("Decline"))
}

/** The title and the two buttons of a waiting memory change. */
data class CardWords(val title: String, val yes: String, val no: String)

/**
 * The server's words for a waiting memory change, for its card and for its notification alike: all three, from a
 * server that announces `memory-cards` (or whose [features] are not known yet). null when it announces none or one
 * of them is missing or no text: the change then reads as it did before.
 */
fun cardWords(features: Collection<String>?, title: JsonElement?, yes: JsonElement?, no: JsonElement?): CardWords? {
    if (!announces(features, MEMORY_CARDS)) return null
    return CardWords(title.textOrNull() ?: return null, yes.textOrNull() ?: return null, no.textOrNull() ?: return null)
}

/** The words of a guarded change as docs/api.md has them ("A waiting memory change"), for one that came without. */
private fun guardedWords(action: String): CardWords = when (action) {
    "erase" -> CardWords(tr("Forget for good"), tr("Forget for good"), tr("Keep"))
    "remove" -> CardWords(tr("Remove what you said"), tr("Remove it"), tr("Keep it"))
    else -> CardWords(tr("Change what you said"), tr("Change it"), tr("Keep it"))
}

// ---------- phase 3: settings, skills, connectors ----------

@Serializable
data class AppSettings(val defaultModel: String = "", val defaultEffort: String = "", val chiefModel: String = "", val chiefEffort: String = "", val chiefRules: String = "",
                       /** The background model (ADR 357): null from a server without it, and not sent; "" is Automatic. */
                       val backgroundModel: String? = null,
                       /** The library skills the owner gave the Chief (ChiefSkills); null from a server without them, and not sent. */
                       val chiefSkills: List<String>? = null,
                       /** Advanced (ADR 205): null from a server without it, and not sent unless changed. */
                       val advanced: Boolean? = null)

@Serializable
data class ModelChoice(
    val id: String, val label: String = "", val group: String? = null, val note: String? = null,
    val effort: Boolean = true, val efforts: List<String>? = null,
    /** The saved provider's preset a model runs on (ADR 267); null for Claude's models. */
    val provider: String? = null,
)

/** A connected model provider as the model list names it (`providers` of the settings answer, ADR 267). */
@Serializable
data class ListedProvider(val preset: String = "", val name: String = "", val refreshable: Boolean = false)

@Serializable
data class EffortChoice(val id: String, val label: String = "", val note: String? = null)

/** The size of the account's boat.dev machines (#539): the choice, and the sizes with whether boat.dev makes each now. */
@Serializable
data class BoatSize(val id: String, val cpus: Int = 0, val memoryGB: Int = 0, val perHour: Double = 0.0, val available: Boolean = true) {
    val label get() = "${id.replaceFirstChar { it.uppercase() }} · $cpus CPU · $memoryGB GB"
}

/**
 * Where the account's computer is (#579, `account-computer`): "linux" (this machine), "boat" (its Boat PC) or,
 * with `own-pc` (ADR 330, #2127), "own" (the owner's own PC, while [ownPc] says one is linked).
 */
@Serializable
data class ComputerPlace(val place: String = "linux", val boat: Boolean = false, val ownKey: Boolean = false, val ownPc: Boolean = false) {
    companion object {
        val options get() = listOf("linux" to tr("This machine"), "boat" to tr("Boat PC"))
        /** The place's name as the apps say it: "This machine", "Boat PC", "Own PC" (ADR 330); null for one this app doesn't know. */
        fun name(place: String): String? = (options + ("own" to tr("Own PC"))).firstOrNull { it.first == place }?.second
        fun shows(features: List<String>?, boat: Boolean?) = boat == true && "account-computer" in features.orEmpty()
        /** A bot's own place may be the own PC (ADR 333, `bot-own-pc`): whether a PC is linked is then read from [ownPc]. */
        fun asksOwnPc(features: Collection<String>?) = "bot-own-pc" in features.orEmpty()
        /** Only the admin moves it, on the admin page (ADR 146): the owner sees where it is, no switch. */
        fun byAdmin(features: List<String>?) = "computer-place-admin" in features.orEmpty()
        /** While the account pays with its own boat.dev key ([ownKey], ADR 263) the owner moves it, in Settings → Computer. */
        fun byOwner(features: List<String>?, place: ComputerPlace?) = "boat-own-key" in features.orEmpty() && place?.ownKey == true
    }
}

@Serializable
data class BoatSizes(val size: String = "default", val sizes: List<BoatSize> = emptyList(), val ownKey: Boolean = false) {
    /** What the picker offers: the sizes boat.dev makes now, and the chosen one even when not. */
    val offered get() = sizes.filter { it.available || it.id == size }.map { it.id to it.label }
    /** The chosen size's name: "Large". */
    val sizeName get() = size.replaceFirstChar { it.uppercase() }
    companion object {
        /** Only the admin chooses it, on the admin page (ADR 163): the owner sees it, no picker. */
        fun byAdmin(features: List<String>?) = "boat-size-admin" in features.orEmpty()
    }
}

/**
 * The account's own boat.dev key (ADR 263, `boat-own-key`) as the server says it, never the key: whether one is [set], what
 * boat.dev said of it ([check]: ok, refused, billing or unreachable), how many [machines] it made, and whether this machine has
 * the admin's key ([machineKey]), which the account's own wins over.
 */
@Serializable
data class BoatKey(val set: Boolean = false, val check: String? = null, val machines: Int = 0, val machineKey: Boolean = false) {
    /** What the row says: "Not set", "Set", "Set · Works", "Set · boat.dev refuses it". */
    val stateLine: String get() = if (!set) tr("Not set") else listOfNotNull(tr("Set"), when (check) {
        "ok" -> tr("Works")
        "refused" -> tr("boat.dev refuses it")
        "billing" -> tr("boat.dev wants a plan or a payment method first")
        "unreachable" -> tr("boat.dev can't be reached")
        else -> null
    }).joinToString(" · ")
    /** Whether the key is not working: the row is said in the warning's colour. */
    val failing get() = set && check != null && check != "ok"
    companion object {
        const val FEATURE = "boat-own-key"
        /** With Advanced on, on a server that knows the account's own key. */
        fun shows(features: List<String>?, advanced: Boolean) = advanced && FEATURE in features.orEmpty()
    }
}

@Serializable
data class ProviderModelChoices(val name: String = "", val main: String = "", val helper: String = "", val refreshable: Boolean = false)

@Serializable
data class ModelCatalogStatus(val error: String? = null, val source: String? = null)

@Serializable
data class SettingsInfo(
    val settings: AppSettings = AppSettings(),
    val models: List<ModelChoice> = emptyList(),
    val efforts: List<EffortChoice> = emptyList(),
    /** The account default's provider (the older single-provider shape, still sent). */
    val provider: ProviderModelChoices? = null,
    val catalog: ModelCatalogStatus? = null,
    /** Every connected provider (ADR 267, `provider-mix`); null from a server that runs on one at a time. */
    val providers: List<ListedProvider>? = null,
) {
    /** The server lists every connected provider's models at once: a model decides its provider. */
    val mixed: Boolean get() = providers != null

    fun shownModel(id: String): String = when {
        id.isEmpty() || models.any { it.id == id } -> id
        id.startsWith("provider:") -> ""
        provider != null && !mixed -> if (id.contains("haiku", ignoreCase = true)) provider.helper else provider.main
        else -> id
    }

    /** The model whose levels and reasoning apply: [id], or the account default's when it is blank (a bot and the Chief follow it). */
    private fun effectiveModel(id: String): String = shownModel(id).ifEmpty { if (mixed) shownModel(settings.defaultModel) else provider?.main.orEmpty() }

    fun canThink(id: String): Boolean {
        val model = shownModel(id)
        if (effectiveModel(model).startsWith("codex:custom-responses-") || effectiveModel(model).startsWith("vibe:") || effectiveModel(model).startsWith("agy:google:")) return false
        return if (mixed) models.firstOrNull { it.id == effectiveModel(model) }?.effort ?: !effectiveModel(model).startsWith("codex:project-key:")
        else if (provider == null) BotSettings.canThink(models, model)
        else models.firstOrNull { it.id == model.ifEmpty { provider.main } }?.effort == true
    }

    fun availableEfforts(model: String): List<EffortChoice> {
        val levels = models.firstOrNull { it.id == effectiveModel(model) }?.efforts
        return if (levels == null) efforts else efforts.filter { it.id in levels }
    }
    fun shownEffort(id: String, model: String = ""): String = if ((provider == null && !mixed) || availableEfforts(model).any { it.id == id }) id else ""
    fun defaultModelLabel(): String = if (mixed) tr("Claude Code's default")
        else models.firstOrNull { it.id == provider?.main }?.let { tr("Default ({model})", "model" to it.label) } ?: tr("Claude Code's default")

    /**
     * A bot's or the Chief's "Default" Model choice: the account default's model, named ("Default (Claude Sonnet 5.5)").
     * A row cuts a long line at its end, so a provider's model has its provider first (see [modelLabel]).
     */
    fun inheritedModelLabel(): String {
        val model = shownModel(settings.defaultModel)
        return if (mixed && model.isNotEmpty()) tr("Default ({model})", "model" to modelLabel(model)) else tr("Default")
    }

    /**
     * A bot's or the Chief's "Default" Reasoning choice for [model] (blank: the account default's), as the server's
     * `pick` decides it: a provider's model takes the account default's level only when it offers it and else runs on
     * its own (no level is sent); Claude's takes the level the account has, if any.
     */
    fun inheritedEffortLabel(model: String): String {
        if (!mixed) return tr("Default")
        val level = settings.defaultEffort
        val choice = models.firstOrNull { it.id == effectiveModel(model) }
        if (choice?.provider != null && (level.isEmpty() || level !in choice.efforts.orEmpty())) {
            return tr("{provider}'s own", "provider" to (choice.group?.takeIf { it.isNotBlank() } ?: choice.provider))
        }
        return if (level.isEmpty()) tr("Claude Code's default") else tr("Default ({level})", "level" to (efforts.firstOrNull { it.id == level }?.label ?: level))
    }

    /** A model's name, with its provider's first when it is not Claude's: "DeepSeek · DeepSeek V4 Pro". */
    fun modelLabel(id: String): String {
        val shown = shownModel(id)
        if (shown == "vibe:plan:default") return "Mistral Vibe"
        val choice = models.firstOrNull { it.id == shown } ?: return when {
            shown.startsWith("codex:custom-responses-") -> shown.substringAfter(':').substringAfter(':')
            shown.startsWith("vibe:mistral:") -> "Mistral · ${shown.removePrefix("vibe:mistral:")}"
            shown.startsWith("agy:google:") -> "Google · ${shown.removePrefix("agy:google:")}"
            shown.startsWith("codex:project-key:") -> "OpenAI · ${shown.substringAfterLast(':')}"
            else -> shown.ifEmpty { defaultModelLabel() }
        }
        val name = choice.label.ifBlank { choice.id }
        return if (choice.provider != null && !choice.group.isNullOrBlank()) "${choice.group} · $name" else name
    }

    /** The one line a model and its reasoning level make: "DeepSeek · DeepSeek V4 Pro · High". */
    fun summary(model: String, effort: String): String {
        val level = shownEffort(effort, model).takeIf { it.isNotEmpty() && canThink(model) }?.let { id -> efforts.firstOrNull { it.id == id }?.label ?: id }
        return modelLabel(model) + (level?.let { " · $it" } ?: "")
    }
}

@Serializable
data class BackupInfo(val offsite: OffsiteBackup? = null, val preparing: Boolean = false, val minPassphrase: Int = 12)

/** The account's off-site backup (ADR 158): state off, backing-up, done or failed; lastSuccess when its data last went off-site. */
@Serializable
data class OffsiteBackup(val state: String = "off", val lastSuccess: String? = null, val late: Boolean = false)

/** A download asked for: fetched once at [url] (under /api) within 15 minutes, saved as [name]. */
@Serializable
data class BackupDownloadAsked(val url: String, val name: String)

@Serializable
data class Skill(val name: String, val description: String = "", val instructions: String = "", val source: String? = null, val createdBy: String? = null, val usedBy: List<String> = emptyList(),
                 val sourceUrl: String? = null, val fileCount: Int = 1)

@Serializable
data class BuiltinSkill(val name: String, val origin: String = "", val description: String = "")

@Serializable
data class SkillsInfo(val library: List<Skill> = emptyList(), val machine: List<BuiltinSkill> = emptyList(), val builtin: List<BuiltinSkill> = emptyList())

@Serializable
data class AppInfo(val slug: String = "", val name: String = "", val description: String? = null, val logo: String? = null)

@Serializable
data class Connection(val id: String, val toolkit: String = "", val status: String = "", val app: AppInfo? = null, val usedBy: List<String> = emptyList(),
    /** Which account it is (ADR 174), and how many accounts its app has. */
    val label: String? = null, val accounts: Int = 1, val createdAt: String? = null)

@Serializable
data class ConnectorsInfo(val configured: Boolean = false, val account: String? = null, val keyHint: String? = null, val machine: Boolean = false, val error: String? = null, val keyRejected: Boolean = false, val connections: List<Connection> = emptyList(), val reconnect: List<ReconnectApp> = emptyList())

/** One of the owner's own MCP servers (ADR 266): its address, whether it has a key (never the key) and the bots that have it. */
@Serializable
data class CustomServer(val id: String, val name: String = "", val url: String = "", val hasKey: Boolean = false, val toolCount: Int? = null, val usedBy: List<String> = emptyList())

@Serializable
data class CustomServers(val servers: List<CustomServer> = emptyList())

/** An app connected before a switch to another Composio account, offered with "Connect again" (#409). */
@Serializable
data class ReconnectApp(val slug: String, val name: String = "", val usedBy: List<String> = emptyList())

@Serializable
data class CatalogApp(val slug: String, val name: String = "", val description: String? = null)

@Serializable
data class Catalog(val items: List<CatalogApp> = emptyList())

@Serializable
data class ConnectLink(val redirectUrl: String? = null, val noAuth: Boolean = false)

@Serializable
data class Disconnected(val note: String? = null)

/** A model provider the server offers for Claude Code to run on (ADR 255; `providers` of `GET /api/setup`): [big] the model bots run on, [small] the one for short helper calls, "" when the preset has no default. */
@Serializable
data class ProviderPreset(val id: String, val name: String = "", val url: String = "", val big: String = "", val small: String = "", val keyless: Boolean = false, val custom: Boolean = false, val askUrl: Boolean = false)

/** The saved provider (`claude.provider`): its [key] as the last four ("…wxyz"), or null for none, never the key. */
@Serializable
data class ClaudeProvider(val preset: String = "", val name: String = "", val key: String? = null, val big: String = "", val small: String = "", val url: String? = null)

/**
 * Claude's sign-in (docs/api.md, `GET /api/setup`). With an Anthropic API key as well as the subscription (#35):
 * [using] says which one bots run on ("api-key", "provider" or "subscription"), [apiKey] the saved key's last four
 * ("…wxyz"), never the key, [subscription] what the check said of the subscription, and [provider] a saved other
 * model provider (ADR 255). On a key or a provider, [loggedIn] is true.
 */
@Serializable
data class ClaudeStatus(
    val installed: Boolean = true, val loggedIn: Boolean = false, val email: String? = null, val method: String? = null, val fromEnv: Boolean = false, val error: String? = null,
    val using: String? = null, val apiKey: String? = null, val subscription: Boolean? = null, val provider: ClaudeProvider? = null,
    /** The Claude connection, "api-key" or "subscription" (ADR 267); null from a server that runs on one connection at a time. */
    val connection: String? = null,
    /** Every saved provider, none one by one switched to: the model picks which runs. null from an older server. */
    val providers: List<ClaudeProvider>? = null,
) {
    /** The server keeps several connections at once (ADR 267): Claude's, and any number of providers. */
    val mixed get() = providers != null
    /** The Claude connection is the Anthropic API key. */
    val claudeOnKey get() = if (mixed) connection == "api-key" else onApiKey
    /** The Claude connection is the subscription and it is not signed in: Claude's own models can't run. */
    val claudeOut get() = mixed && connection != "api-key" && subscription == false
    /** Claude is signed out while bots run on a provider's model (`loggedIn` follows the account default): the providers lead, never a bare "Not signed in" (#2107). */
    val claudeOutOnProvider get() = claudeOut && loggedIn && !providers.isNullOrEmpty()
    /** The saved providers, from either shape of the server's answer. */
    val savedProviders: List<ClaudeProvider> get() = providers ?: listOfNotNull(provider)
    /** Bots run on the owner's Anthropic API key. */
    val onApiKey get() = using == "api-key"
    /** Bots run on another model provider. */
    val onProvider get() = using == "provider" && provider != null
    /** The server says which one bots run on, so it takes a key; one that does not is drawn as before. */
    val knowsKeys get() = using == "api-key" || using == "subscription" || using == "provider"
}

/** What Settings → Claude says of a sign-in that is known: which one bots run on, and the other, when it is there too, as not used. */
fun claudeSays(c: ClaudeStatus): String {
    if (c.mixed) return claudeSaysMixed(c)
    val other = if (c.knowsKeys && c.provider != null && !c.onProvider) " " + tr("{name} is saved too; bots don't use it.", "name" to c.provider.name) else ""
    if (c.onProvider) {
        val p = c.provider!!
        return (if (p.key != null) tr("Bots run on {name} ({key}).", "name" to p.name, "key" to p.key) else tr("Bots run on {name}.", "name" to p.name)) +
            if (c.subscription == true) " " + tr("Your Claude subscription{email} is signed in too; bots don't use it.", "email" to c.email?.let { " ($it)" }.orEmpty()) else ""
    }
    if (c.onApiKey) return tr("Bots run on your Anthropic API key {key}.", "key" to c.apiKey.orEmpty()) +
        if (c.subscription == true) " " + tr("Your Claude subscription{email} is signed in too; bots don't use it.", "email" to c.email?.let { " ($it)" }.orEmpty()) else ""
    val key = if (c.knowsKeys && c.apiKey != null) " " + tr("An Anthropic API key ({key}) is saved too; bots don't use it.", "key" to c.apiKey) else ""
    return when {
        !c.loggedIn -> tr("Not signed in, so bots can't run.")
        c.fromEnv -> tr("Signed in with a token from the server's settings.")
        else -> c.email?.let { tr("Signed in with {email}.", "email" to it) } ?: tr("Signed in.")
    } + key + other
}

/** The same on a server that keeps several connections at once (ADR 267): the Claude connection, and the providers connected beside it. */
private fun claudeSaysMixed(c: ClaudeStatus): String {
    val subscriptionToo = if (c.subscription == true) " " + tr("Your Claude subscription{email} is signed in too; bots don't use it.", "email" to c.email?.let { " ($it)" }.orEmpty()) else ""
    val connected = c.providers.orEmpty().map { it.name }.takeIf { it.isNotEmpty() }?.let { " " + tr("Connected: {names}.", "names" to it.joinToString(", ")) }.orEmpty()
    if (c.claudeOnKey) return tr("Claude runs on your Anthropic API key {key}.", "key" to c.apiKey.orEmpty()) + subscriptionToo + connected
    val key = if (c.apiKey != null) " " + tr("An Anthropic API key ({key}) is saved too; bots don't use it.", "key" to c.apiKey) else ""
    if (c.claudeOutOnProvider) return connected.trim() + " " + tr("Claude isn't signed in; sign in to use its models too.") + key
    val base = when {
        c.claudeOut -> tr("Not signed in, so Claude's models can't run.")
        c.fromEnv -> tr("Signed in with a token from the server's settings.")
        else -> c.email?.let { tr("Signed in with {email}.", "email" to it) } ?: tr("Signed in.")
    }
    return base + key + connected
}

/** What a sign-in answers (docs/api.md, `POST /api/setup/claude/code`): `claude`, the status after it. */
@Serializable
data class ClaudeAnswer(val claude: ClaudeStatus? = null)

/** `claude` of a sign-in's answer; null when the answer has none, as from an older server, or cannot be read. */
fun claudeOfAnswer(body: String): ClaudeStatus? = runCatching { Api.JSON.decodeFromString<ClaudeAnswer>(body).claude }.getOrNull()

/** The sentence of a check that could not tell (`error`): the sign-in is not known then. Null when the check could tell. */
fun claudeCouldNotTell(claude: ClaudeStatus?): String? = claude?.error?.takeIf { it.isNotBlank() }

@Serializable
data class ProviderModel(val id: String, val label: String, val group: String? = null)

@Serializable
data class ProviderModelCatalog(val models: List<ProviderModel> = emptyList(), val main: String = "", val helper: String = "", val limited: Boolean = false)

@Serializable
data class ModelApiKey(val status: String = "disconnected", val key: String? = null, val modelCount: Int = 0, val backAt: String? = null) {
    val label: String get() = when (status) {
        "ready" -> tr("Connected ({key})", "key" to key.orEmpty())
        "invalid" -> tr("Key rejected ({key})", "key" to key.orEmpty())
        "limited" -> tr("Temporarily on hold ({key})", "key" to key.orEmpty())
        else -> tr("Not connected")
    }
}

typealias OpenAIProjectKey = ModelApiKey

/** The owner's Google sign-in for the Antigravity CLI (ADR 356): `GET /api/setup/agy-google`. [signIn] is the one that waits for the owner's code. */
@Serializable
data class GoogleSignIn(
    val status: String = "disconnected", val modelCount: Int = 0, val backAt: String? = null, val signIn: GoogleLink? = null,
    // Why Google can't be used on this server, with status "unavailable" (ADR 359): the server's sentence, in the account's language.
    val reason: String = "",
) {
    val available: Boolean get() = status != "unavailable"
    val label: String get() = when (status) {
        "ready" -> tr("Connected")
        "limited" -> tr("Temporarily on hold")
        "invalid" -> tr("Sign in again")
        "unavailable" -> tr("Not available")
        else -> tr("Not connected")
    }
}

/** Google's page for the owner to sign in at, and when the attempt ends. */
@Serializable
data class GoogleLink(val link: String, val expiresAt: String = "")

@Serializable
data class VibeLogin(val url: String? = null, val code: String? = null, val checking: Boolean = false)

@Serializable
data class VibePlan(val status: String = "disconnected", val login: VibeLogin? = null, val error: String? = null) {
    val unused: Boolean get() = status == "disconnected" && login == null && error == null
    val label: String get() = when {
        login != null -> tr("Waiting for sign-in")
        status == "ready" -> tr("Connected")
        else -> tr("Not connected")
    }
}

enum class ModelKeyConnection(internal val path: String) {
    OpenAI("/setup/openai-project-key"),
    Mistral("/setup/mistral-api-key"),
}

@Serializable
data class SetupInfo(
    val done: Boolean = false, val timezone: String = "", val claude: ClaudeStatus = ClaudeStatus(), val running: Int = 0,
    // The model providers Claude Code can run on (ADR 255), from a server with `llm-provider`; none from an older one.
    val providers: List<ProviderPreset> = emptyList(),
    // The zone the owner chose, or null while the botdot has none of its own (#756): the app then sends its device's.
    val savedTimezone: String? = null,
    // The Chief's name, and whether the owner answered the question for it (ChiefName). A botdot from before the name
    // sends neither: nothing is asked.
    val chiefName: String = ChiefName.ROLE, val chiefNameAsked: Boolean = true,
    val chatgpt: ChatgptPlan? = null,
    val chatgptReady: Boolean = false,
    val openaiProjectKey: OpenAIProjectKey? = null,
    val vibePlan: VibePlan? = null,
    val mistralApiKey: ModelApiKey? = null,
    val agyGoogle: GoogleSignIn? = null,
    val modelReady: Boolean? = null,
    val customResponses: List<CustomResponsesConnection>? = null,
) {
    val opensModelSetup: Boolean get() = !done && (chatgpt != null || ((openaiProjectKey != null || vibePlan != null || mistralApiKey != null || agyGoogle?.available == true || customResponses != null) && !claude.loggedIn))
    val canFinishModelSetup: Boolean get() = modelReady ?: (chatgptReady || claude.loggedIn)
}

@Serializable
data class ChatgptPlan(
    val connections: List<ChatgptConnection> = emptyList(),
    val signingIn: Boolean = false,
    /** Where the browser is not on the server's computer: the owner pastes back the address it was left on (#2195). */
    val pasteBack: Boolean = false,
    /** An app on the owner's computer or phone says it catches the redirect: nothing to paste (ADR 346). */
    val catching: Boolean = false,
    val signInResult: String? = null,
    /** What the page the app answers the browser with says, from the paste answer, in the account's language. */
    val message: String = "",
)

@Serializable
data class ChatgptConnection(
    val id: String,
    val email: String = "",
    val label: String? = null,
    val status: String,
    val models: List<ChatgptModel> = emptyList(),
    val background: Boolean = false,
)

@Serializable
data class ChatgptModel(val id: String, val name: String)

@Serializable
data class ChatgptSignOut(val revoked: Boolean = false)

@Serializable
data class CustomResponsesConnection(
    val id: String, val name: String, val baseUrl: String, val model: String, val hasKey: Boolean = false,
    val status: String = "ready", val backAt: String? = null,
    val protocol: String = "responses", val capabilities: CustomModelCapabilities? = null,
)

@Serializable
data class CustomModelCapabilities(val streamingText: Boolean = false, val functionTools: Boolean = false)

@Serializable
internal data class CustomResponsesList(val connections: List<CustomResponsesConnection>)

@Serializable
internal data class CustomResponsesModels(val models: List<String>)

@Serializable
data class LoginLink(val url: String, val paste: Boolean = false, val catching: Boolean = false)

/**
 * A bot's computer (`GET /api/bots/:id/computer`): the account's one computer, which every bot with a computer works
 * on. With `computer-reset` the server adds its own words (#107): [bots] that work on it, [reset] for the confirmation
 * of a reset, which erases it for all of them, [update] when a newer desktop is offered, and [old], the bot's old
 * computer of its own while it has one. A server from before sends none of them.
 */
@Serializable
data class ComputerInfo(
    val state: String = "none",
    val bots: List<ComputerUser> = emptyList(),
    val reset: ComputerWords? = null,
    val update: ComputerWords? = null,
    val old: OldComputer? = null,
    val screenOff: ScreenOff? = null,
    /** "boat" for a bot's machine of its own on boat.dev (ADR 088): only [state] and [text] are about it. */
    val kind: String = "",
    val text: String = "",
) {
    /** Whether Reset erases the account's computer for every bot ([reset]), or, on a server from before, the bot's own. */
    val resetsAll: Boolean get() = reset != null

    /** What the confirmation of Reset says: the server's words, or the words for the bot's own computer of before. */
    fun resetWords(botName: String): ComputerWords = reset ?: ComputerWords(
        if (botName.isBlank()) tr("Reset its computer?") else tr("Reset {name}'s computer?", "name" to botName),
        tr("Everything installed on it, its files and its browser logins are erased. The next run starts from a fresh desktop."),
        tr("Reset"),
    )
}

/** The bot's own screen is off on the running computer (#134): the server's line and what its start button reads. */
@Serializable
data class ScreenOff(val text: String = "", val start: String = "")

@Serializable
data class ComputerUser(val id: String = "", val name: String = "")

/** A confirmation as the server words it: its title (may be empty), its text, and what its yes button reads. */
@Serializable
data class ComputerWords(val title: String = "", val text: String = "", val yes: String = "")

/** A bot's old computer of its own, kept and stopped: its line, the folder its files are copied into, and the buttons. */
@Serializable
data class OldComputer(val state: String = "", val folder: String = "", val text: String = "", val copy: String = "", val erase: String = "", val confirm: String = "")

/** What `POST /api/computer/reset` and `/api/computer/update` answer: the account computer's state, and why an update failed. */
@Serializable
data class ComputerChanged(val state: String = "none", val erased: Boolean = false, val updated: Boolean = false, val error: String? = null)

/** What copying a bot's old computer answers: the folder its home was copied into. */
@Serializable
data class OldCopied(val copied: String = "")

/**
 * The Board (GET /api/dashboard): headings in order, the tiles, and those whose script waits for your OK. [home]: the
 * ids of the tiles on home, in order (#447); null from a botdot from before it. [building]: the apps the Chief is
 * building or failed to (ADR 354, #2248; [AppBuilds]).
 */
@Serializable
data class Dashboard(val sections: List<String> = emptyList(), val tiles: List<Tile> = emptyList(), val pending: List<Tile> = emptyList(), val suggestions: List<TileSuggestion> = emptyList(), val home: List<String>? = null, val building: List<AppBuild> = emptyList()) {
    /**
     * The tiles that wait for the owner, each once: those never approved ([pending]) and the approved ones with a
     * change beside them (`staged-changes`), wherever the server lists those.
     */
    val waiting: List<Tile> get() = (pending + tiles.filter { it.change != null }).distinctBy { it.id }
}

/** A tile a bot suggested: it becomes one when you tap Add. [tile] has its scripts, if any. */
@Serializable
data class TileSuggestion(
    val id: String, val bot: String? = null, val reason: String = "", val tile: SuggestedTile = SuggestedTile(),
    @SerialName("then") val thenValue: JsonElement? = null, // what an Add would start, kept as it came
) {
    /** What an Add would start, or null (see [Then]). */
    val then: Then? get() = Then.of(thenValue)
}

@Serializable
data class SuggestedTile(val kind: String = "value", val title: String = "", val section: String = "", val wide: Boolean = false, val scripts: List<String> = emptyList())

/**
 * A tile: switch, button, value, list, note, group, or custom (built from blocks). [look] is what to draw,
 * already filled in by botdot (its dot, face, panel and what a tap does); [value] is the older way to read it.
 * The sources are only in [Dashboard.pending].
 */
/** The page a page tile opens (#451): its bot ("chief" for the Chief's), slug, when it was saved and its kind. */
@Serializable
data class TilePage(val bot: String = "", val slug: String = "", val updatedAt: String? = null, val kind: String = "", val version: Int? = null)

/**
 * An interactive page's tile as an app (ADR 353, `app` with `app-tiles` in `features`): [frame] its address on the sandbox, signed anew with each
 * read of the Board (so a drawn card does not load again for it), [expires] when that stops working, [rev] the data's revision (null: none saved).
 */
@Serializable
data class TileApp(val frame: String = "", val expires: String? = null, val rev: String? = null)

/**
 * A value tile's alert (ADR 303, `alert` of a tile, with `tile-alert` in `features`): [text] is the alert in the server's words for the owner's
 * language ("Alerts above 100"), drawn as it comes, and [passed] whether the tile's value is past the mark now. The mark itself (`op`, `value`) is the server's.
 */
@Serializable
data class TileAlert(val text: String = "", val passed: Boolean = false)

@Serializable
data class Tile(
    val id: String,
    val kind: String = "value",
    val title: String = "",
    val section: String = "",
    val parent: String? = null, // the group tile it's in
    val wide: Boolean = false,
    val size: String = "small", // small, wide, big (two across, two high), row
    val color: String? = null,
    val bot: String? = null,
    val unit: String = "",
    val alert: TileAlert? = null, // it tells the owner when its value passes a mark they asked for; null: it has none, or the server does not say
    val every: Int? = null, // how often it reads again while the Board is open, in seconds; 0: only when tapped; null: it reads nothing
    val look: TileLook? = null,
    val approved: Boolean = true,
    val createdBy: String? = null,
    val changedBy: String? = null,
    val tappable: Boolean = false,
    val asks: Boolean = false, // a tap starts a run of its bot
    val value: kotlinx.serialization.json.JsonElement? = null,
    val error: String? = null,
    val at: String? = null, // when its value came
    val source: String? = null, // where its value comes from, quietly: "script · 30 s"
    val ai: Boolean = false, // a bot or the Chief wrote its value
    val read: TileSource? = null,
    @kotlinx.serialization.SerialName("do") val doIt: TileSource? = null,
    val turnOn: TileSource? = null,
    val turnOff: TileSource? = null,
    // The named reads and actions of a tile built from blocks, and the server's own list of every script the tile
    // runs (`scripts`), kept as they came: one of a kind this app does not expect leaves the Board readable.
    val reads: JsonElement? = null,
    val actions: JsonElement? = null,
    /** A page's tile (#451, kind "page"): the page it opens. */
    val page: TilePage? = null,
    /** An interactive page's tile as an app (ADR 353): where its frame is, and the revision of its data. Only from a server with `app-tiles`. */
    val app: TileApp? = null,
    val confirm: String? = null, // a tap asks first: "off" (a switch before it turns off), "on" or "always"
    @SerialName("scripts") val scriptList: JsonElement? = null,
    @SerialName("then") val thenValue: JsonElement? = null, // a waiting tile: what a yes would start, kept as it came
    // A change that waits beside the approved tile, and what its buttons read, kept as they came (as on a [Job]).
    @SerialName("change") val changeValue: JsonElement? = null,
    @SerialName("no") val noValue: JsonElement? = null,
    @SerialName("yes") val yesValue: JsonElement? = null,
) {
    /** What a yes on a waiting tile would start, or null (see [Then]). */
    val then: Then? get() = Then.of(thenValue)

    /** The change that waits for the owner's answer while the tile works on as approved, or null. */
    val change: TileChange? get() = TileChange.of(changeValue)

    /** What its no button reads, in the server's words, or null: the app's own. */
    val no: String? get() = noValue.textOrNull()

    /** What its yes button reads, in the server's words, or null: the app's own. */
    val yes: String? get() = yesValue.textOrNull()

    /** Who asked for what waits: "chief", "bot" or null. A change says so itself; a new tile by who changed it last. */
    val askedBy: String? get() = change?.let { it.by ?: changedBy } ?: changedBy

    /**
     * Every script the card of a waiting tile lists: the server's `scripts`, or, from a server that sends none, those
     * of `read`, `do`, `turnOn`, `turnOff` and of every named read and action, as the web page gathers them.
     */
    val scripts: List<String> get() = (scriptList as? JsonArray)?.mapNotNull { (it as? JsonPrimitive)?.takeIf { s -> s.isString }?.content }?.takeIf { it.isNotEmpty() }
        ?: (listOfNotNull(read, doIt, turnOn, turnOff) + named(reads) + named(actions)).filter { it.type == "script" }.map { it.script }

    private fun named(sources: JsonElement?): List<TileSource> = (sources as? JsonObject)?.values.orEmpty().mapNotNull { v ->
        (v as? JsonObject)?.let { o -> TileSource(o.str("type"), o.str("script")) }
    }
}

@Serializable
data class TileSource(val type: String = "", val script: String = "")

/** How a tile is drawn. tap: toggle, act, refresh, panel, chat, group or none. short: a few words for one line. */
@Serializable
data class TileLook(val dot: TileDot? = null, val face: List<Block> = emptyList(), val panel: List<Block>? = null, val tap: String = "none", val short: String = "", val home: List<Block>? = null /* what Home shows instead (home-view) */)

/** filled: null while it isn't known. color: "#rrggbb", a theme name (ok, warn, bad, faint, muted, text), or null for the tile's own. */
@Serializable
data class TileDot(val filled: Boolean? = true, val color: String? = null, val big: Boolean = false)

/**
 * One block of a tile's face or panel (lib/tile-blocks.js), already filled in. Controls (switch, button,
 * slider, color, choice) have a [key]: using one is POST /dashboard/tiles/:id/act { block: key, value }.
 */
@Serializable
data class Block(
    val type: String,
    val key: String? = null,
    val text: String? = null,
    val label: String? = null,
    val size: String? = null,
    val muted: Boolean = false,
    val markdown: Boolean = false,
    val lines: Int? = null,
    val unit: String? = null,
    val color: String? = null,
    val filled: Boolean? = true,
    val big: Boolean = false,
    val items: List<String> = emptyList(),
    val ratio: Double? = null,
    val points: List<Double> = emptyList(),
    val src: String? = null,
    val height: String? = null,
    val fit: String? = null,
    val on: Boolean? = null,
    val value: kotlinx.serialization.json.JsonElement? = null,
    val min: Double = 0.0,
    val max: Double = 100.0,
    val step: Double = 1.0,
    val percent: Boolean = false,
    val options: List<BlockOption> = emptyList(),
    val blocks: List<Block> = emptyList(),
    // A kpi (and a value with its recent values): "of N", the line under it, how it changed and since when (ISO 8601).
    val of: String? = null,
    val sub: String? = null,
    val subColor: String? = null,
    val delta: BlockDelta? = null,
    val since: String? = null,
    // A chart: line (null), area, bar, stacked or hbar; its series, the times or names of its points, its bars.
    val times: List<Long> = emptyList(),
    val style: String? = null,
    val series: List<ChartSeries> = emptyList(),
    val labels: List<String> = emptyList(),
    val bars: List<ChartBar> = emptyList(),
    // A status pill or a callout: ok, warn, err, info or plan; a callout's title.
    val level: String? = null,
    val title: String? = null,
    // On a bot's page (#395): a hero's line above its title, its lead and tags; a grid's columns.
    val eyebrow: String? = null,
    val lead: String? = null,
    val tags: List<String> = emptyList(),
    val columns: Int? = null,
    // A table (#396): its header, its rows of cells, the column its filter switches on, how it starts sorted, and how
    // many rows a page shows; search false: no search box.
    val head: List<TableHead> = emptyList(),
    val rows: List<List<TableCell>> = emptyList(),
    val filter: TableFilter? = null,
    val sort: TableSort? = null,
    val pageSize: Int? = null,
    val search: Boolean = true,
)

/** A table's column: its label, and text, number, date, status or ref. */
@Serializable
data class TableHead(val label: String = "", val type: String = "text")

/** A table's cell: its words, what it sorts by ([n]: a number, a date's time, a reference's number), a status's level, a reference's links. */
@Serializable
data class TableCell(val text: String = "", val n: Double? = null, val level: String? = null, val refs: List<TableRef> = emptyList())

@Serializable
data class TableRef(val text: String = "", val url: String? = null)

@Serializable
data class TableFilter(val column: Int = 0, val options: List<String> = emptyList())

@Serializable
data class TableSort(val column: Int = 0, val dir: String = "asc")

/** How a kpi's number changed over its recent values: [dir] up, down or flat; [good] whether that is good news (null: neither). */
@Serializable
data class BlockDelta(val text: String = "", val dir: String = "flat", val good: Boolean? = null)

/** One line (or set of bars) of a chart; a point that is null is a gap. */
@Serializable
data class ChartSeries(val points: List<Double?> = emptyList(), val label: String? = null, val color: String? = null)

/** One horizontal bar: its name, its value as text, and how full it is (0 to 1). */
@Serializable
data class ChartBar(val label: String = "", val text: String = "", val ratio: Double = 0.0)

@Serializable
data class BlockOption(val label: String, val value: kotlinx.serialization.json.JsonElement)

/** Its files copied from one computer to the other (`computer-move`, #556): `state` "copying" or "failed". */
@Serializable
data class ComputerMove(val from: String = "", val to: String = "", val state: String = "", val done: Long = 0, val total: Long = 0, val error: String? = null)

/** A rule of a bot's the owner lifted for one action, for good (`override`, #253): taken back with "Revoke". */
@Serializable
data class BotOverride(val id: String, val rule: String, val action: String, val at: String = "")

/** A lasting grant of a bot in a connected app (#474): `action` "<app>:<ACTION>", `label` in the owner's words ("Send email with Gmail"). */
@Serializable
data class AlwaysAllowed(val action: String, val label: String = "")

/** Something in the vault a bot may use: a login, or from Bitwarden also a card or an identity. Secrets never come back. */
@Serializable
data class VaultItem(
    val id: String,
    val name: String,
    val kind: String = "login",
    // Of a login-kind item: login, api-token or other (VaultTypes); a server from before the types sends none.
    val type: String = "login",
    // The group the owner put it in (`vault-categories`, ADR 213), "" for none; any kind may have one.
    val category: String = "",
    val site: String = "",
    val username: String = "",
    val allowedBots: List<String> = emptyList(),
    val allowedHosts: List<String> = emptyList(),
    val hasTotp: Boolean = false,
    val reprompt: Boolean = false,
    val brand: String? = null,
    val last4: String? = null,
    val expiry: String? = null,
    val holder: String? = null,
    val email: String? = null,
    // An SSH key of Bitwarden (kind "ssh-key", `vault-ssh-keys`): its fingerprint and public key, never the private key.
    val fingerprint: String? = null,
    val publicKey: String? = null,
    // A file of Bitwarden (kind "file", `vault-files`, #157): its file name and size in bytes, never its content.
    val fileName: String? = null,
    val size: Long? = null,
    // Where botdot keeps it in a file, by the owner's yes (`vault-file`, #253): each can be removed.
    val placedIn: List<SecretFilePlace> = emptyList(),
)

/** A file botdot wrote a Vault secret to (`placedIn` of a [VaultItem]): where, for which bot, and when. */
@Serializable
data class SecretFilePlace(val id: String, val where: String, val botId: String = "", val at: String = "", val written: Boolean = true)

/**
 * A change to an approved tile that waits for the owner (`change` on a tile, docs/api.md): the tile as proposed, with
 * every script it would run ([scripts]; null when the server lists none: the card then shows none as proposed, never
 * the approved ones). [by]: "chief" or "bot". [at]: when it was proposed, which tells one change to a tile from the next.
 */
data class TileChange(val title: String? = null, val scripts: List<String>? = null, val by: String? = null, val at: String? = null) {
    companion object {
        /** `change` as the server sent it; null when it is no object: nothing waits beside the tile. */
        fun of(v: JsonElement?): TileChange? {
            val o = v as? JsonObject ?: return null
            val scripts = (o["scripts"] as? JsonArray)?.mapNotNull { (it as? JsonPrimitive)?.takeIf { s -> s.isString }?.content }
            return TileChange(o["title"].textOrNull(), scripts, o["by"].textOrNull() ?: o["changedBy"].textOrNull(), o["at"].textOrNull())
        }
    }
}

/**
 * The desktop of a bot's machine on boat.dev (#564), from `POST /api/bots/:id/computer/desktop`: "starting" until it
 * runs, then boat.dev's stream [url], which a new viewer may open until [expiresAt] (10 minutes). A secret: shown, never kept.
 */
/** The server's feature for [ScreenDone]. */
const val SCREEN_DONE = "screen-done"

/** "I'm done" on a bot's screen (ADR 225), from `POST /api/bots/:id/computer/done`: its last run carries on. */
@Serializable
data class ScreenDone(val ok: Boolean = false, val text: String = "")

@Serializable
data class BoatDesktop(val state: String = "starting", val url: String? = null, val expiresAt: String? = null) {
    val running: Boolean get() = state == "running" && url?.startsWith("https://") == true
}
