package dev.botdot.app.data

import kotlinx.coroutines.Job
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch

/**
 * Comments on a Markdown file in the iPhone's viewer (#2349), as Android's DocumentViewer has them (#2109, ADR 329): the
 * shared desk ([desk]) for the file's place, read with the file, the bot they go to, and the feed's `file_comments`
 * followed while the file is open. Swift draws the paragraphs, the cards and the drafts' bar, and nothing else.
 */
class ViewerComments internal constructor(val desk: FileCommentsDesk, private val scope: kotlinx.coroutines.CoroutineScope, private val opening: DocumentView.Opening, private val view: FileView?) {
    /** Each state of the file's comments to [onChange], from the one it has now. */
    fun watch(onChange: (FileCommentsState) -> Unit): Job = scope.launch { desk.state.collect { onChange(it) } }

    /**
     * The feed's `file_comments` for the file's bot ([saves], the Store's): the comments read again, and [onEdited] when
     * the bot answered one since, which means it edited the file (read it again).
     */
    fun follow(saves: FileCommentSaves, onEdited: () -> Unit): Job = scope.launch {
        saves.value.map { it[desk.target.botId] }.filterNotNull().distinctUntilChanged().collect { s ->
            if (desk.changed(s.file, s.root, s.project)) onEdited()
        }
    }

    /** The bot's name the comments go to: a project's file names the bot the server says keeps its comments, else the one it is from. */
    fun recipient(bots: List<Bot>?, view: FileView? = this.view): String =
        view?.place?.commentBot?.let { id -> bots?.firstOrNull { it.id == id }?.name.orEmpty() } ?: opening.from

    /** [recipient] with the bots [store] knows (Home's). */
    fun recipient(store: Store?, view: FileView?): String = recipient(store?.bots?.value?.value, view)

    /** The file [text] with its comments placed ([FileComments.layout]). */
    fun layout(text: String, state: FileCommentsState): CommentLayout = FileComments.layout(text, state)

    /** The header's second line ([sub]) with "Edited after your comments" once the bot edited the file for one. */
    fun subtitle(sub: String, state: FileCommentsState): String =
        if (FileComments.edited(state.comments)) listOf(sub, tr("Edited after your comments")).filter { it.isNotEmpty() }.joinToString(" · ") else sub

    /** The viewer went: nothing more is followed or saved. */
    fun close() = scope.cancel()
}

/**
 * Comments on [view], where the shared rules take them ([FileComments.takes]: a Markdown file of a bot's or a project's
 * folder, not a page, from a botdot with `file-comments`), read once made; null for any other file.
 */
@Throws(Exception::class)
suspend fun DocumentViewer.comments(view: FileView?): ViewerComments? = comments(view, MainScope())

/** [comments] in [scope] (the tests' own). */
internal suspend fun DocumentViewer.comments(view: FileView?, scope: kotlinx.coroutines.CoroutineScope): ViewerComments? {
    if (view == null) return null
    val target = FileComments.takes(features(), opening.src, view.kind, rendered = true, page = page, place = view.place) ?: return null
    val desk = FileCommentsDesk(scope, api, target)
    desk.read()
    return ViewerComments(desk, scope, opening, view)
}
