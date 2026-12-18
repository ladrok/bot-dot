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
 * whose `features` name `file-comments`, and only for a file of a bot's own folder or of a project the bot is in, however it
 * was opened (#2117): a path in a reply (`/bots/<id>/path?path=…`, the file's real place the view's `place`), a chip in the
 * chat or the Files screen (`/bots/<id>/workspace/file?root=server|project&path=…`). A file on the computer takes none.
 * What the owner wrote and what the bot answers is plain text, drawn as it is, never as markup (ADR 004).
 */
object FileComments {
    const val FEATURE = "file-comments"
    /** The server keeps a project's files' comments and says where a path in a reply is (#2117). */
    const val PLACES = "file-comments-places"
    const val PROJECT_FILES = "project-file-comments"

    fun shows(features: Collection<String>?): Boolean = features != null && FEATURE in features

    /**
     * The bot and the place of a viewed file: [path] in the bot's folder on botdot ([root] "server"), or in the folder of the
     * project [project] ([root] "project"). One file has one place however it was opened, so every way of opening it shows the
     * same comments.
     */
    data class Target(val botId: String, val path: String, val root: String = "server", val project: String = "", val projectFiles: Boolean = false)

    private val BOT_PATH = Regex("""^/bots/([^/?#]+)/path\?path=([^&#]+)(?:&view=1)?$""")
    private val PROJECT_FILE = Regex("""^/projects/[^/?#]+/workspace/file\?""")
    private val WORKSPACE_FILE = Regex("""^/bots/([^/?#]+)/workspace/file\?([^#]+)$""")

    private fun inFolder(path: String) = path.isNotEmpty() && !path.startsWith("/") && !path.startsWith("~/")
    private fun clean(path: String) = path.replace(Regex("""^(\./)+"""), "")

    /**
     * The place a file is, or null when it takes no comments: [src] is its address (DocumentView), [place] the view's `place`
     * (where the server says a path in a reply really is), [places] whether the server has `file-comments-places`, which a
     * workspace file's address needs. A file on the account's computer (an absolute path, `root=computer`, a place of
     * `computer`) takes none.
     */
    fun target(src: String, place: FilePlace? = null, places: Boolean = true): Target? {
        val t = pathTarget(src, place) ?: if (places) workspaceTarget(src) else null
        return t?.takeIf { inFolder(it.path) }?.let { it.copy(path = clean(it.path)) }
    }

    private fun pathTarget(src: String, place: FilePlace?): Target? {
        val m = BOT_PATH.find(src) ?: return null
        val bot = Api.dec(m.groupValues[1])
        // A server that says where the file is has the last word; an older one says nothing: the bot's folder.
        return when (place?.root) {
            null -> Target(bot, Api.dec(m.groupValues[2]))
            "server" -> Target(bot, place.path)
            "project" -> Target(bot, place.path, "project", place.project)
            else -> null
        }
    }

    private fun workspaceTarget(src: String): Target? {
        val m = WORKSPACE_FILE.find(src) ?: return null
        val q = m.groupValues[2].split('&').mapNotNull { kv -> kv.split('=', limit = 2).takeIf { it.size == 2 }?.let { it[0] to Api.dec(it[1]) } }.toMap()
        val bot = Api.dec(m.groupValues[1])
        return when (q["root"] ?: "server") {
            "server" -> Target(bot, q["path"].orEmpty())
            "project" -> q["project"]?.takeIf { it.isNotEmpty() }?.let { Target(bot, q["path"].orEmpty(), "project", it) }
            else -> null
        }
    }

    /** A comment may be made on this file: a Markdown file of a bot's folder or a project's, shown rendered, from a server that has comments. */
    fun takes(features: Collection<String>?, src: String, kind: String?, rendered: Boolean, page: Boolean, place: FilePlace? = null): Target? {
        if (!shows(features) || kind != "markdown" || !rendered || page) return null
        if (PROJECT_FILES in features.orEmpty() && PROJECT_FILE.containsMatchIn(src) && place?.root == "project" &&
            place.project.isNotEmpty() && !place.commentBot.isNullOrEmpty() && inFolder(place.path)
        ) return Target(place.commentBot, clean(place.path), "project", place.project, projectFiles = true)
        return target(src, place, PLACES in features.orEmpty())
    }

    /** Whether the feed's `file_comments` ([file] and, for a project's file, [root] and [project]) names [target]'s file; no file names every one. */
    fun names(target: Target, file: String, root: String = "", project: String = ""): Boolean =
        file.isEmpty() || (file == target.path && root.ifEmpty { "server" } == target.root && project == target.project)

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

    /** The file [text] cut into its paragraphs, with each of [state]'s comments and the card being written placed among them. */
    fun layout(text: String, state: FileCommentsState): CommentLayout = CommentLayout(chunks(text), state)

    private val DRAWN_MARK = Regex("""^\s*(?:[•☐☑]\uFE0E?\s*|\d+[.)]\s+)""")

    /**
     * The words of a passage selected where the phone draws the file (the iPhone's selection takes a list's marks with
     * its words): each line without the bullet, box or number it is drawn with, a run of space as one, as [Chunk.plain]
     * has them.
     */
    fun selected(text: String): String = text.lines().joinToString(" ") { DRAWN_MARK.replace(it, "") }.replace(Regex("""\s+"""), " ").trim()

    /** The drafts' bar: how many wait. */
    fun unsent(n: Int): String = trn(n, "{n} comment not sent yet", "{n} comments not sent yet")

    /** The drafts' bar's button: [n] drafts to the bot [name]. */
    fun sendTo(n: Int, name: String): String = if (n == 1) tr("Send to {name}", "name" to name) else tr("Send {n} to {name}", "n" to n, "name" to name)

    /** Where a comment is, on its card: "draft", "sent" or "done". */
    fun stateWord(state: String): String = when (state) { "draft" -> tr("Not sent"); "done" -> tr("Done"); else -> tr("Sent") }
}

/**
 * A file's comments placed in it as the phones draw it: each under the paragraph ([chunks]) its passage is in, those the
 * file no longer has at the end ([lost]); a card just opened on a passage under its paragraph ([newAt]), or at the end when
 * the file hasn't it ([newLost]); a draft being changed stays where the draft stands ([editing]).
 */
class CommentLayout(val chunks: List<FileComments.Chunk>, private val state: FileCommentsState) {
    private val byChunk: Map<Int, List<FileComment>>
    val lost: List<FileComment>
    /** The paragraph a new card stands under; -1 when none is being written or its passage has no place. */
    val newAt: Int
    /** A new card is being written on a passage the file hasn't: it stands after the paragraphs. */
    val newLost: Boolean

    init {
        val placed = state.comments.groupBy { FileComments.placeOf(chunks, it.quote) }
        byChunk = placed.filterKeys { it >= 0 }
        lost = placed[-1].orEmpty()
        val new = state.editing?.takeIf { it.id == null }
        val at = new?.let { FileComments.placeOf(chunks, it.quote) } ?: -1
        newAt = at
        newLost = new != null && at < 0
    }

    /** The comments under paragraph [i], in the order they were made. */
    fun under(i: Int): List<FileComment> = byChunk[i].orEmpty()

    /** The card being written in [c]'s place (its words being changed), or null. */
    fun editing(c: FileComment): CommentEdit? = state.editing?.takeIf { it.id == c.id }

    /** The new card being written, or null. */
    val newCard: CommentEdit? get() = state.editing?.takeIf { it.id == null }
}

@Serializable
data class FileComment(
    val id: String,
    val file: String = "",
    /** "project" for a file in a project's folder, with its [project]; "" for the bot's folder. */
    val root: String = "",
    val project: String = "",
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
        try { _state.value = _state.value.copy(comments = api.fileComments(target.botId, target.path, target.root, target.project)) } catch (e: CancellationException) { throw e } catch (_: Exception) {}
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
                val c = if (e.id == null) api.addFileComment(target.botId, target.path, e.quote, e.before, e.after, text, target.root, target.project) else api.editFileComment(target.botId, e.id, text)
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
                api.discardFileComments(target.botId, target.path, target.root, target.project)
                _state.value = _state.value.let { s -> s.copy(comments = s.comments.filter { it.state != "draft" }, editing = s.editing?.takeIf { it.id != null && s.comments.any { c -> c.id == it.id && c.state != "draft" } }) }
            }
        }
    }

    /** Every draft to the bot, one message in its chat. */
    fun send() {
        if (_state.value.sending || _state.value.drafts.isEmpty()) return
        _state.value = _state.value.copy(sending = true, error = null)
        scope.launch {
            guarded { _state.value = _state.value.copy(comments = api.sendFileComments(target.botId, target.path, target.root, target.project, target.projectFiles)) }
            _state.value = _state.value.copy(sending = false)
        }
    }

    /** The feed says a comment of this bot changed: read again. Returns whether the bot answered one since, which means it edited the file. */
    suspend fun changed(file: String, root: String = "", project: String = ""): Boolean {
        if (!FileComments.names(target, file, root, project)) return false
        val was = _state.value.comments.associate { it.id to it.state }
        read()
        return _state.value.comments.any { it.state == "done" && was[it.id] != "done" }
    }

    fun errorSeen() { _state.value = _state.value.copy(error = null) }

    companion object {
        const val MAX_QUOTE = 500
        /** The most a comment says. */
        const val MAX_TEXT = 2000
    }
}

/** One `file_comments` event: its id, and the file it names ("" for any) with, for a project's file, `root` "project" and its name. */
data class FileCommentSave(val id: String, val file: String, val root: String = "", val project: String = "")

/** The live feed's `file_comments`: a comment of a bot's file changed. The newest event of each bot, so a viewer that has the file open reads it again. */
class FileCommentSaves {
    private val _value = MutableStateFlow<Map<String, FileCommentSave>>(emptyMap())
    /** By bot id. */
    val value: StateFlow<Map<String, FileCommentSave>> = _value.asStateFlow()

    fun handle(ev: FeedEvent) {
        if (ev.type != "file_comments") return
        val bot = ev.data.str("botId")
        if (bot.isEmpty()) return
        _value.value = _value.value + (bot to FileCommentSave(ev.id ?: "", ev.data.str("file"), ev.data.str("root"), ev.data.str("project")))
    }

    fun clear() { _value.value = emptyMap() }
}
