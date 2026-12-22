package dev.botdot.app.data

import kotlinx.serialization.json.JsonElement

/**
 * A bot named in a chat's folded line: its name as the run wrote it, as on the web page, its colour and hat as it looks
 * now (from the bots the app has, else the run's colour). [chief]: the Chief, drawn with its own head and colour. [head]: it has a small head beside its name;
 * a job's call and "a bot" have none.
 */
data class ChatWho(val id: String?, val name: String, val color: String?, val outfit: JsonElement? = null, val chief: Boolean = false, val head: Boolean = true)

/** What a run sent one teammate, under its folded reply: "To Coder" and the words. */
data class FoldMessage(val to: ChatWho, val text: String)

/**
 * One folded line of a bot's chat (FromBotBubble and ExchangeFold draw it on Android): [lead] ("Message from", "Replied to",
 * "Messaged", "Replied") and [who], then [peek], the first words. Open, it shows [text] with its [attachments], or for
 * a reply the [messages] it sent its teammates above the reply.
 */
data class ChatFold(
    val lead: String,
    val who: List<ChatWho>,
    val peek: String,
    val text: String = "",
    val attachments: List<Attachment> = emptyList(),
    val messages: List<FoldMessage> = emptyList(),
)

/** A message a run read while it worked (ADR 040): the owner's, or a teammate's ([from], folded with its [peek], #1278). */
data class SteeredView(val id: String, val text: String, val attachments: List<Attachment>, val foot: String, val from: ChatWho?, val peek: String)

/** One note in a folded list of notes: who left it ([who]), [time] ("13:52", "" for none), and whether the wake gate held it ([later], ADR 083). */
data class NoteView(val who: ChatWho, val text: String, val time: String, val later: Boolean)

/** Notes other bots left (Android's NotesFold): "[heading] Web Surfer, Coder", each named once, opening to each note. [later]: one of them waits for the next run. */
data class NotesView(val heading: String, val who: List<ChatWho>, val notes: List<NoteView>, val later: Boolean)

/**
 * What the run drawn last in the chat offers under why it failed (#2548): Try again where botdot takes it ([retry]), the Chief, asked in
 * the words of [ask] for the owner to send, and Details, where what was said stands ([detail]).
 */
data class FailOffer(val retry: Boolean, val ask: String, val detail: String?)

/** A job an empty chat offers to run now (#727). */
data class JobChip(val id: String, val name: String)

/**
 * What a bot's chat decides beside a run's request and reply, for both phones: what folds
 * (a message from another bot or the Chief, a reply between bots, a long reply), the notes it read, the messages that
 * steered it, its chip and its footer.
 */
object ChatParts {
    /** The first words of a folded message: its text as one plain line. */
    fun peek(text: String?): String = plainText(text.orEmpty()).replace(Regex("\\s+"), " ").trim().take(160)

    private fun who(id: String?, name: String, color: String?, bots: List<Bot>): ChatWho {
        val now = id?.let { i -> bots.firstOrNull { it.id == i } }
        return ChatWho(id, name, now?.color ?: color, now?.outfit)
    }

    private fun chief(name: String) = ChatWho(null, name, null, chief = true)

    /** A run another bot's message or a Chief task started: "Message from Fleet Doctor", folded; null for any other. */
    fun from(r: Run, bots: List<Bot>, chiefName: String): ChatFold? {
        if (Unread.asked(r) != Unread.Asked.MESSAGE) return null
        val f = r.fromBot
        val who = when {
            f != null -> who(f.id, f.name, f.color, bots)
            r.startedBy == "chief" -> chief(chiefName)
            else -> ChatWho(null, tr("a bot"), null, head = false)
        }
        return ChatFold(tr("Message from"), listOf(who), peek(r.prompt), r.prompt, r.attachments.orEmpty())
    }

    /**
     * The reply of a run another bot or the Chief started (#413): one folded line, "Replied to Fleet Doctor" or "Messaged
     * Coder, …" with what it sent each, unless it addresses the owner (#465) or did not finish; null then.
     */
    fun exchange(r: Run, bots: List<Bot>, chiefName: String): ChatFold? {
        if (!((r.fromBot != null && r.trigger == "bot") || r.startedBy == "chief") || r.status != "success" || r.notificationAudience == "owner") return null
        val to = r.sentToAll?.takeIf { it.isNotEmpty() } ?: listOfNotNull(r.sentTo)
        val (lead, named) = when {
            to.isEmpty() -> if (r.startedBy == "chief") tr("Replied to") to listOf(chief(chiefName)) else tr("Replied") to emptyList()
            to.all { it.id == r.fromBot?.id } -> tr("Replied to") to listOf(r.fromBot!!.let { who(it.id, it.name, it.color, bots) })
            else -> tr("Messaged") to to.map { who(it.id, it.name, it.color, bots) }
        }
        val messages = to.filter { !it.text.isNullOrBlank() }.map { FoldMessage(who(it.id, it.name, it.color, bots), it.text.orEmpty()) }
        return ChatFold(lead, named, peek(r.result), messages = messages)
    }

    /** The heading of the notes a run read at its start. */
    fun readHeading(count: Int): String = if (count == 1) tr("Read a note from") else tr("Read notes from")

    /** Notes under [heading]: who left them, each once, and each note; a job's call is named "⏰ job", without a head. */
    fun notes(notes: List<InboxNote>, heading: String, bots: List<Bot>): NotesView {
        fun whoOf(n: InboxNote) = if (n.call) ChatWho(null, "⏰ ${n.from}", null, head = false) else who(n.fromId, n.from, n.color, bots)
        return NotesView(heading, notes.distinctBy { it.from }.map { whoOf(it) }, notes.map { NoteView(whoOf(it), it.text, chatClock(it.at), it.later) }, notes.any { it.later })
    }

    /** The messages that steered [r], in order: "Steered · 13:52" under each, a teammate's folded under its name. */
    fun steered(r: Run, bots: List<Bot>): List<SteeredView> = r.steered.map { s ->
        SteeredView(s.id, s.text, s.attachments, steeredFoot(s.at), s.fromBot?.let { who(it.id, it.name, it.color, bots) }, peek(s.text))
    }

    /** Under a message a run read while it worked: "Steered · 13:52", or "Steered" when botdot does not say when. */
    fun steeredFoot(at: String?): String = chatClock(at).let { if (it.isEmpty()) tr("Steered") else tr("Steered") + " · $it" }

    /** What [r] offers under why it failed; only an error does, not a run that was stopped. [botName]: its bot, when the run does not name it. */
    fun failOffer(r: Run, botName: String, features: Collection<String>?): FailOffer? {
        if (r.status != "error") return null
        val task = r.prompt.replace(Regex("\\s+"), " ").trim().let { if (it.length > 120) it.take(119) + "…" else it }
        return FailOffer(offersRetry(r, features), tr("{name} couldn't finish “{task}”. What stopped it, and can you fix it?", "name" to r.botName.ifBlank { botName }, "task" to task), r.error?.ifBlank { null })
    }

    /** What started a run when it was not the owner's words: a job, a schedule, a watch that ended, its main assignment. */
    fun chip(r: Run): String? = when (Unread.asked(r)) {
        Unread.Asked.JOB -> "${Unread.jobChip(r)} · ${chatClock(r.startedAt)}"
        Unread.Asked.SCHEDULE -> "⏰ " + tr("Scheduled run") + " · ${chatClock(r.startedAt)}"
        Unread.Asked.WATCH -> "${r.watchName.orEmpty()} · ${chatClock(r.startedAt)}"
        Unread.Asked.USUAL -> "▶ " + tr("Ran its main assignment")
        else -> null
    }

    /** Under a reply: when it ended and how long it took; "" when its step line says how long ([timed], #636). */
    fun footer(r: Run, timed: Boolean): String =
        if (timed) "" else listOf(chatClock(r.endedAt ?: r.startedAt), RunSteps.took(r.startedAt, r.endedAt)).filter { it.isNotEmpty() }.joinToString(" · ")

    /**
     * A long reply folded to its first paragraph and "More" (#625), or null. [answerable]: its question can be answered
     * where it stands, so its quick answers stand under it and it never folds.
     */
    fun folded(r: Run, answerable: Boolean): String? {
        if (r.status != "success") return null
        val asks = !r.questions.isNullOrEmpty() || (answerable && !r.choices.isNullOrEmpty())
        return RunSteps.folded(replyText(r, answerable), asks, asked = !asks && !r.choices.isNullOrEmpty())
    }
}
