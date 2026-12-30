package dev.botdot.app.data

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.update

/** Where an upload or a delete of Files works: the place and folder shown when it was started. */
data class FilesSpot(val place: String, val path: String)

/** A delete asked about ([FilesWork.askDelete]): what goes, from where, and the question's words. */
data class FilesDelete(val at: FilesSpot, val entries: List<WorkspaceEntry>, val words: String)

/**
 * The uploads and deletes of Files, for both phones (#2625). Each keeps the place and folder it was started in, whatever
 * is opened before it ends, and is kept here rather than by its screen: the screen that shows the same files by then,
 * be it another one, says how far it is ([going]) and reads its folder again when it ends ([follow]).
 */
object FilesWork {
    /** One under way: whose files, and how far it is ("Deleting 2 of 4"). */
    data class Going(val key: Any, val api: Api, val ownerId: String, val words: String)
    /** One that ended, in [at], and what to [say]. */
    data class Ended(val api: Api, val ownerId: String, val at: FilesSpot, val say: String)

    /** How many ends wait for a screen of their files: nobody may open those again. */
    private const val KEPT_ENDS = 20

    private val _going = MutableStateFlow<List<Going>>(emptyList())
    val going: StateFlow<List<Going>> = _going
    private val ended = MutableStateFlow<List<Ended>>(emptyList())

    /** What is under way in [ownerId]'s files, in one line; null for nothing. */
    fun words(going: List<Going>, api: Api?, ownerId: String): String? =
        going.filter { it.api === api && it.ownerId == ownerId }.joinToString(" · ") { it.words }.ifEmpty { null }

    /** Hands [on] the works of [ownerId]'s files as they end, each once: first, together, those that ended while no screen followed. */
    suspend fun follow(api: Api, ownerId: String, on: suspend (List<Ended>) -> Unit) {
        ended.collect { takeEnded(api, ownerId).takeIf { it.isNotEmpty() }?.let { on(it) } }
    }

    private fun takeEnded(api: Api, ownerId: String): List<Ended> {
        while (true) {
            val all = ended.value
            val (mine, rest) = all.partition { it.api === api && it.ownerId == ownerId }
            if (mine.isEmpty() || ended.compareAndSet(all, rest)) return mine
        }
    }

    /** The question before [entries] of [at] are deleted: one is counted, several are asked about together; where they are is named under it. */
    @Throws(Exception::class)
    suspend fun askDelete(api: Api, ownerId: String, at: FilesSpot, entries: List<WorkspaceEntry>): FilesDelete {
        val words = entries.singleOrNull()?.let { WorkspaceFiles.deleteWords(it.name, api.workspaceCount(ownerId, FilesExplorer.rootOf(at.place), it.path)) }
            ?: FilesExplorer.deleteManyWords(entries.size)
        return FilesDelete(at, entries, "$words\n\n${FilesExplorer.whereWords(at)}")
    }

    /** Deletes what [ask] asked about; answers what went, or each that didn't with why. */
    @Throws(Exception::class)
    suspend fun delete(api: Api, ownerId: String, ask: FilesDelete): String = work(api, ownerId, ask.at) { progress ->
        val n = ask.entries.size
        val missed = mutableListOf<String>()
        ask.entries.forEachIndexed { i, x ->
            progress(if (n == 1) tr("Deleting…") else tr("Deleting {i} of {n}", "i" to i + 1, "n" to n))
            attempt { api.deleteFromWorkspace(ownerId, FilesExplorer.rootOf(ask.at.place), x.path) }?.let { missed += "${x.name}: ${it.message}" }
        }
        if (missed.isNotEmpty()) missed.joinToString("\n")
        else if (n == 1) tr("Deleted {name}", "name" to ask.entries[0].name) else trn(n, "Deleted {n} item", "Deleted {n} items")
    }

    /**
     * Uploads the [n] files picked for [at], each made by [file] as its turn comes, at most [WorkspaceFiles.MAX_FILES];
     * [said]: what already went wrong with others picked. Answers what went wrong, or "".
     */
    @Throws(Exception::class)
    suspend fun upload(api: Api, ownerId: String, at: FilesSpot, n: Int, said: List<String> = emptyList(), file: suspend (Int) -> OutgoingFile): String = work(api, ownerId, at) { progress ->
        val wrong = said.toMutableList()
        if (n > WorkspaceFiles.MAX_FILES) wrong += tr("Upload at most {n} files at a time.", "n" to WorkspaceFiles.MAX_FILES)
        val some = n.coerceAtMost(WorkspaceFiles.MAX_FILES)
        repeat(some) { i ->
            progress(tr("Uploading {i} of {n}", "i" to i + 1, "n" to some))
            attempt { api.uploadToWorkspace(file(i), ownerId, at.path, FilesExplorer.rootOf(at.place)) }?.let { wrong += it.message ?: tr("Couldn't upload") }
        }
        wrong.joinToString("\n")
    }

    /**
     * Uploads a whole folder [name] picked for [at] (#576): its top made first under a free name, then its files one by
     * one, each made by [file] as its turn comes, [dirs] the folder each is in inside the picked one ("" at its top),
     * their folders made as they come. Answers what went.
     */
    @Throws(Exception::class)
    suspend fun uploadFolder(api: Api, ownerId: String, at: FilesSpot, name: String, dirs: List<String>, file: suspend (Int) -> OutgoingFile): String {
        return work(api, ownerId, at) { progress ->
            if (dirs.size > WorkspaceFiles.MAX_FOLDER_FILES) return@work FilesExplorer.folderTooManyWords(name)
            val root = FilesExplorer.rootOf(at.place)
            val top = api.makeWorkspaceFolder(ownerId, at.path, name, root, free = true)
            val missed = dirs.withIndex().count { (i, dir) ->
                progress(FilesExplorer.folderProgressWords(name, i + 1, dirs.size))
                attempt { api.uploadToWorkspace(file(i), ownerId, WorkspaceFiles.folderDir(top, dir), root, made = true) } != null
            }
            FilesExplorer.folderDoneWords(name, missed, dirs.size)
        }
    }

    /** Runs [block], which says how far it is; its answer, or why it failed, is what to say, also handed to [follow]. */
    private suspend fun work(api: Api, ownerId: String, at: FilesSpot, block: suspend ((String) -> Unit) -> String): String {
        val key = Any()
        val say = try {
            block { words ->
                val now = Going(key, api, ownerId, words)
                _going.update { all -> if (all.any { it.key === key }) all.map { if (it.key === key) now else it } else all + now }
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            e.message ?: tr("That didn't work")
        } finally {
            _going.update { all -> all.filterNot { it.key === key } }
        }
        ended.update { (it + Ended(api, ownerId, at, say)).takeLast(KEPT_ENDS) }
        return say
    }

    /** Why [block] failed, or null when it went. */
    private suspend fun attempt(block: suspend () -> Unit): Exception? = try {
        block()
        null
    } catch (e: CancellationException) {
        throw e
    } catch (e: Exception) {
        e
    }
}
