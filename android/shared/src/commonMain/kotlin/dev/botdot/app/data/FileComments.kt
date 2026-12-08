package dev.botdot.app.data

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject

/**
 * Comments on a bot's file (ADR 329, #2109; docs/api.md, "Comments on a bot's file"), for both phones. The owner selects
 * a passage of a Markdown file a bot made, writes a comment, and sends the drafts to the bot in one message; the bot
 * edits the file and answers each comment, and botdot says so on the live feed (`file_comments`). Only from a server
 * whose `features` name `file-comments`, and only for a file of a bot's own folder (`/bots/<id>/path?path=…`).
 * What the owner wrote and what the bot answers is plain text, drawn as it is, never as markup (ADR 004).
 */
object FileComments {
    const val FEATURE = "file-comments"

    fun shows(features: Collection<String>?): Boolean = features != null && FEATURE in features

    /** The bot and the path of a viewed file, or null when it is no file of a bot's folder. */
    data class Target(val botId: String, val path: String)

    private val BOT_PATH = Regex("""^/bots/([^/?#]+)/path\?path=([^&#]+)(?:&view=1)?$""")

    fun target(src: String): Target? {
        val m = BOT_PATH.find(src) ?: return null
        val path = Api.dec(m.groupValues[2])
        // A file on the account's computer (/home/box/…, ~/…) takes none, only one of the bot's folder.
        if (path.startsWith("/") || path.startsWith("~/")) return null
        return Target(Api.dec(m.groupValues[1]), path)
    }

    /** A comment may be made on this file: a Markdown file of a bot's folder, shown rendered, from a server that has comments. */
    fun takes(features: Collection<String>?, src: String, kind: String?, rendered: Boolean, page: Boolean): Target? =
        if (shows(features) && kind == "markdown" && rendered && !page) target(src) else null

    /** A paragraph of the file as the phones draw it: [text] the Markdown, and the words it shows, for finding a passage in it. */
    class Chunk(val text: String, val plain: String)

    private val FENCE = Regex("""^\s{0,3}(```|~~~)""")
    private val LINK = Regex("""!?\[([^\]]*)]\([^)]*\)""")
    private val MARKUP = Regex("""[*_`~]+""")
    private val LEAD = Regex("""^\s*(?:#{1,6}\s+|>\s?|[-*+]\s+(?:\[[ xX]]\s+)?|\d+[.)]\s+)""")

    /** The words a line of Markdown shows: its marks and link addresses left out, a run of space as one. */
    fun plain(markdown: String): String =
        markdown.lines().joinToString(" ") { l -> LEAD.replace(l, "").let { LINK.replace(it, "$1") }.let { MARKUP.replace(it, "") } }
            .replace(Regex("""\s+"""), " ").trim()

    /**
     * The file's text cut into its paragraphs (blank lines between them, a code fence kept whole), each drawn by the
     * Markdown view of its own so a comment can stand under it. A list is one chunk, as its lines have no blank between.
     */
    fun chunks(text: String): List<Chunk> {
        val out = mutableListOf<Chunk>()
        val cur = mutableListOf<String>()
        var fenced = false
        fun flush() { if (cur.isNotEmpty()) { val t = cur.joinToString("\n"); out += Chunk(t, plain(t)); cur.clear() } }
        for (line in text.replace("\r\n", "\n").lines()) {
            if (FENCE.containsMatchIn(line)) fenced = !fenced
            if (!fenced && line.isBlank()) flush() else cur += line
        }
        flush()
        return out
    }

    private fun squeeze(s: String) = s.replace(Regex("""\s+"""), " ").trim()

    /** The chunk a passage is in: the one that holds all of it, else the first that holds its first 40 characters; -1 when none (the file changed). */
    fun placeOf(chunks: List<Chunk>, quote: String): Int {
        val q = squeeze(quote)
        if (q.isEmpty()) return -1
        val whole = chunks.indexOfFirst { q in it.plain }
        if (whole >= 0) return whole
        val head = q.take(40)
        return chunks.indexOfFirst { head in it.plain }
    }

    /** The words before and after a passage in the paragraph it is in (up to 60 characters each), "" when it is not found. */
    fun around(paragraph: String, quote: String): Pair<String, String> {
        val at = paragraph.indexOf(quote)
        if (quote.isEmpty() || at < 0) return "" to ""
        return paragraph.substring(0, at).takeLast(60).trim() to paragraph.substring(at + quote.length).take(60).trim()
    }

    /** The file's meta says when the bot edited it for a comment. */
    fun edited(comments: List<FileComment>): Boolean = comments.any { it.state == "done" && it.changed }
}

@Serializable
data class FileComment(
    val id: String,
    val file: String = "",
    val quote: String = "",
    val before: String = "",
    val after: String = "",
    val text: String = "",
    /** "draft" (not sent), "sent" (waits for the bot) or "done" (the bot answered). */
    val state: String = "draft",
    val at: String = "",
    val sentAt: String? = null,
    val reply: String? = null,
    val repliedAt: String? = null,
    /** Whether the bot changed the file for it; only with a reply. */
    val changed: Boolean = true,
)

@Serializable
data class FileCommentList(val comments: List<FileComment> = emptyList())

@Serializable
data class FileCommentSent(val comments: List<FileComment> = emptyList())

/** A passage being commented on, or a draft being edited ([id]). */
data class CommentEdit(val id: String?, val quote: String, val before: String = "", val after: String = "", val text: String = "")

/** A file's comments at one moment. */
data class FileCommentsState(
    val comments: List<FileComment> = emptyList(),
    val editing: CommentEdit? = null,
    val sending: Boolean = false,
    /** A word of botdot's that was not taken (a send that failed), said once. */
    val error: String? = null,
) {
    val drafts: List<FileComment> get() = comments.filter { it.state == "draft" }
}

/**
 * One file's comments in the viewer, for both phones: read with the file, a passage selected becomes a card being
 * written ([comment]), [save] keeps it as a draft, a draft can be changed ([edit]) or deleted, [discard] deletes every
 * draft, and [send] puts them all in the bot's chat as one message. [changed] reads them again when botdot says the
 * bot answered or another app wrote.
 */
class FileCommentsDesk(private val scope: CoroutineScope, private val api: Api, val target: FileComments.Target) {
    private val _state = MutableStateFlow(FileCommentsState())
    val state: StateFlow<FileCommentsState> = _state.asStateFlow()

    private suspend fun guarded(act: suspend () -> Unit) {
        try { act() } catch (e: CancellationException) { throw e } catch (e: Exception) { _state.value = _state.value.copy(error = e.message ?: "") }
    }

    /** The comments read from botdot; a file without any, or a read that fails, shows without. */
    suspend fun read() {
        try { _state.value = _state.value.copy(comments = api.fileComments(target.botId, target.path)) } catch (e: CancellationException) { throw e } catch (_: Exception) {}
    }

    /** A passage was selected ([paragraph]: the words of the paragraph it is in): its card opens, empty. */
    fun comment(quote: String, paragraph: String = "") {
        val q = quote.replace(Regex("""\s+"""), " ").trim().take(MAX_QUOTE)
        val (before, after) = FileComments.around(paragraph, q)
        _state.value = _state.value.copy(editing = CommentEdit(null, q, before, after).takeIf { it.quote.isNotEmpty() })
    }

    fun edit(id: String) {
        val c = _state.value.comments.firstOrNull { it.id == id && it.state == "draft" } ?: return
        _state.value = _state.value.copy(editing = CommentEdit(c.id, c.quote, c.before, c.after, c.text))
    }

    fun typing(text: String) { _state.value.editing?.let { _state.value = _state.value.copy(editing = it.copy(text = text)) } }

    fun cancel() { _state.value = _state.value.copy(editing = null) }

    /** Saves the card being written as a draft (or the draft's new words). */
    fun save() {
        val e = _state.value.editing ?: return
        val text = e.text.trim()
        if (text.isEmpty()) return
        scope.launch {
            guarded {
                val c = if (e.id == null) api.addFileComment(target.botId, target.path, e.quote, e.before, e.after, text) else api.editFileComment(target.botId, e.id, text)
                val now = _state.value
                _state.value = now.copy(comments = if (now.comments.any { it.id == c.id }) now.comments.map { if (it.id == c.id) c else it } else now.comments + c, editing = null)
            }
        }
    }

    fun delete(id: String) {
        scope.launch {
            guarded {
                api.deleteFileComment(target.botId, id)
                _state.value = _state.value.let { s -> s.copy(comments = s.comments.filter { it.id != id }, editing = s.editing?.takeIf { it.id != id }) }
            }
        }
    }

    fun discard() {
        scope.launch {
            guarded {
                api.discardFileComments(target.botId, target.path)
                _state.value = _state.value.let { s -> s.copy(comments = s.comments.filter { it.state != "draft" }, editing = s.editing?.takeIf { it.id != null && s.comments.any { c -> c.id == it.id && c.state != "draft" } }) }
            }
        }
    }

    /** Every draft to the bot, one message in its chat. */
    fun send() {
        if (_state.value.sending || _state.value.drafts.isEmpty()) return
        _state.value = _state.value.copy(sending = true, error = null)
        scope.launch {
            guarded { _state.value = _state.value.copy(comments = api.sendFileComments(target.botId, target.path)) }
            _state.value = _state.value.copy(sending = false)
        }
    }

    /** The feed says a comment of this bot changed: read again. Returns whether the bot answered one since, which means it edited the file. */
    suspend fun changed(file: String): Boolean {
        if (file.isNotEmpty() && file != target.path) return false
        val was = _state.value.comments.associate { it.id to it.state }
        read()
        return _state.value.comments.any { it.state == "done" && was[it.id] != "done" }
    }

    fun errorSeen() { _state.value = _state.value.copy(error = null) }

    companion object { const val MAX_QUOTE = 500 }
}

/** The live feed's `file_comments`: a comment of a bot's file changed. The newest event of each bot, so a viewer that has the file open reads it again. */
class FileCommentSaves {
    private val _value = MutableStateFlow<Map<String, Pair<String, String>>>(emptyMap())
    /** By bot id: the event's id and the file it names ("" for any). */
    val value: StateFlow<Map<String, Pair<String, String>>> = _value.asStateFlow()

    fun handle(ev: FeedEvent) {
        if (ev.type != "file_comments") return
        val bot = ev.data.str("botId")
        if (bot.isEmpty()) return
        _value.value = _value.value + (bot to ((ev.id ?: "") to ev.data.str("file")))
    }

    fun clear() { _value.value = emptyMap() }
}
