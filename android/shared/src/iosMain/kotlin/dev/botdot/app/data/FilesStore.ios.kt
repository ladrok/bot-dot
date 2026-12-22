package dev.botdot.app.data

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.cancel
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/**
 * One folder of Files on the iPhone (#1368), at one moment: what FilesStore read, and what Android's Files decides
 * from it (FilesExplorer): the entries in their order, what each can do, and what the folder's space shows.
 */
data class FilesState(
    val ownerId: String,
    /** Whose files: the bot's name, the Chief's, or a project's. */
    val name: String,
    val place: String,
    val path: String,
    val places: List<String>,
    val features: List<String>?,
    val listing: WorkspaceListing?,
    val failed: Throwable?,
    val kept: List<UploadedFile>,
    val query: String,
    val found: List<FoundFile>?,
    val sort: FilesExplorer.Sort,
    /** Why the search couldn't be made; null when it was, or when nothing is searched. */
    val searchFailed: Throwable? = null,
    /** The paths picked by a long press (Android's selection); empty when none is. */
    val selected: Set<String> = emptySet(),
    /** The entries as a grid, a picture as itself, in place of the list. */
    val grid: Boolean = false,
    /** The bot's computer ("linux", "own", "boat", "none"): whether its place menu offers New project. */
    val computer: String = "none",
    /** The shared projects and the bots, for a project's ⋯ (Bots…, Delete project); read only where New project is offered. */
    val projects: List<Project> = emptyList(),
    val bots: List<Bot> = emptyList(),
) {
    /** The folder's name, or whose files at the top. */
    val title: String get() = path.substringAfterLast('/').ifEmpty { name }
    val placeName: String get() = FilesExplorer.placeName(place)
    fun placeName(of: String): String = FilesExplorer.placeName(of)
    /** The places to switch to, at the top: what is kept in mind last (none in a project's folder). */
    val placeChoices: List<String> get() = places + listOfNotNull(FilesExplorer.KEPT.takeIf { UploadedFiles.folderOf(ownerId) == null })
    /** The entries as shown, and where each is (a search finds them in every place). */
    val shown: List<WorkspaceEntry> by lazy { FilesExplorer.shown(found, place, kept, listing, sort) }
    val shownAt: List<String> by lazy { FilesExplorer.shownAt(found, shown, place) }
    val pane: FilesExplorer.Pane get() = FilesExplorer.pane(found, place, failed, listing, shown, searchFailed)
    val searchFailedWords: String get() = FilesExplorer.searchFailedWords(searchFailed)
    val failedWords: String get() = failed?.message ?: tr("Couldn't load it.")
    val emptyWords: String get() = FilesExplorer.emptyWords(found)
    val writesHere: Boolean get() = FilesExplorer.writesHere(found, place, listing)
    /** Search is at the top of Files, as the folder's own field. */
    val searches: Boolean get() = path.isEmpty() && FilesExplorer.searchesFor(ownerId, features)
    private val pinned: Set<String> by lazy { kept.filter { it.pinned }.map { it.file }.toSet() }
    fun can(e: WorkspaceEntry): FilesExplorer.Can = FilesExplorer.can(place, listing, e, pinned)
    fun kind(e: WorkspaceEntry): FilesExplorer.Kind = FilesExplorer.kindOf(e)
    /** The line under the [i]th entry's name: its size and when it changed, or for a search hit where it is. */
    fun detail(i: Int): String {
        val e = shown[i]
        return if (found != null) listOf(placeName(shownAt[i]), WorkspaceFiles.parentOf(e.path)).filter { it.isNotEmpty() }.joinToString(" / ")
        else FilesExplorer.detail(e)
    }
    /** Something is picked: the bar of Move, Copy, Share and Delete is shown in place of the folder's buttons. */
    val selecting: Boolean get() = selected.isNotEmpty()
    /** Whether a long press picks: not among a search's hits, which are in every place. */
    val selects: Boolean get() = found == null
    /** The entries picked, in the order shown. */
    val chosen: List<WorkspaceEntry> get() = shown.filter { it.path in selected }
    /** What the bar offers for what is picked. */
    val bar: FilesExplorer.Bar get() = FilesExplorer.bar(chosen.map { can(it) })
    val selectedWords: String get() = tr("{n} selected", "n" to chosen.size)
    /** How many files are kept in mind, beside that place in the menu. */
    val keptCount: Int get() = pinned.size
    /** The [i]th entry's picture in the grid, an address of botdot's; null for its icon. */
    fun thumb(i: Int): String? = FilesExplorer.thumbOf(ownerId, shownAt[i], shown[i])
    /** Whether the place menu offers New project, and each project's ⋯. */
    val makesProjects: Boolean get() = FilesExplorer.makesProjects(ownerId, computer, features)
    /** The bots of the project [name], as its ⋯ says them. */
    fun members(name: String): String = projects.firstOrNull { it.name == name }?.let { Projects.members(it, bots) }.orEmpty()
    /** The ids of the project [name]'s bots, picked when its Bots… opens. */
    fun botsOf(name: String): List<String> = projects.firstOrNull { it.name == name }?.bots.orEmpty()
    /** The bots a project can have: those that use the computer. */
    val eligible: List<Bot> get() = Projects.eligible(bots)

    /** The [i]th entry, a file, as the viewer opens it. */
    fun opening(i: Int): DocumentView.Opening = FilesExplorer.opening(ownerId, shownAt[i], shown[i], name)
}

/**
 * What the iPhone keeps for one folder of a bot's, the Chief's or a project's files (#1368): it reads the folder, what
 * is kept in mind and the places, and does what Android's Files does there through the same calls. [watch] hands the
 * screen a new [FilesState] at every change, on the main thread; [close] it when the folder leaves the screen.
 */
class FilesStore(val api: Api, val ownerId: String, val name: String, place: String, path: String) {
    private val scope = MainScope()
    private val state = MutableStateFlow(
        FilesState(ownerId, name, FilesExplorer.firstPlace(ownerId, place), path, emptyList(), null, null, null, emptyList(), "", null, FilesExplorer.Sort.NAME),
    )
    private var searching: Job? = null

    /** Calls [onChange] with the state now and after every change, until the returned job is cancelled or [close]. */
    fun watch(onChange: (FilesState) -> Unit): Job = scope.launch { state.collect { onChange(it) } }

    /** The file at [path] in the place shown, as the viewer opens it: one asked for on the way in (the board's Files tile). */
    fun openingOf(path: String): DocumentView.Opening = FilesExplorer.fileAt(ownerId, state.value.place, path, name)

    /** Reads it all once the screen shows it. */
    fun start() { scope.launch { runCatching { refresh() } } }

    /** The folder, what is kept in mind, and the places (the bot's computer, its projects), read again. */
    @Throws(Exception::class)
    suspend fun refresh() = coroutineScope {
        val s = state.value
        launch {
            val features = runCatching { api.version().features }.getOrNull()
            val bots = if (ownerId == UploadedFiles.CHIEF || UploadedFiles.folderOf(ownerId) != null) emptyList() else runCatching { api.bots() }.getOrDefault(emptyList())
            val computer = FilesExplorer.computerOf(ownerId, bots.firstOrNull { it.id == ownerId }, features)
            val projects = if (FilesExplorer.makesProjects(ownerId, computer, features)) runCatching { api.projects() }.getOrDefault(emptyList()) else emptyList()
            state.update { it.copy(features = features, places = FilesExplorer.placesOf(ownerId, computer, projects), computer = computer, projects = projects, bots = bots) }
        }
        if (UploadedFiles.folderOf(ownerId) == null) launch { runCatching { api.botFiles(ownerId) }.onSuccess { r -> state.update { it.copy(kept = r.files) } } }
        if (s.place != FilesExplorer.KEPT) {
            try {
                val listing = api.workspace(ownerId, s.place, s.path)
                state.update { if (it.place == s.place) it.copy(listing = listing, failed = null) else it }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                state.update { if (it.place == s.place) it.copy(failed = e) else it }
            }
        }
    }

    /** Another place, at its top (the place menu). */
    fun go(place: String) {
        state.update { it.copy(place = place, path = "", listing = null, failed = null, query = "", found = null, searchFailed = null, selected = emptySet()) }
        start()
    }

    /** The state now, as [watch] last handed it. */
    val now: FilesState get() = state.value

    /** A long press, or a tap while picking: [path] picked, or no longer. */
    fun toggle(path: String) = state.update { it.copy(selected = if (path in it.selected) it.selected - path else it.selected + path) }

    /** All: every entry shown picked. */
    fun selectAll() = state.update { s -> s.copy(selected = s.shown.map { it.path }.toSet()) }

    fun clearSelection() = state.update { it.copy(selected = emptySet()) }

    /** The entries as a grid ([on]) or a list. */
    fun setGrid(on: Boolean) = state.update { it.copy(grid = on) }

    fun sort(by: FilesExplorer.Sort) = state.update { it.copy(sort = by) }

    /** A search as it is typed, a moment after the last key; an empty one shows the folder again. */
    fun search(query: String) {
        val q = query.take(100)
        state.update { it.copy(query = q, found = if (q.isBlank()) null else it.found, searchFailed = if (q.isBlank()) null else it.searchFailed) }
        searching?.cancel()
        if (q.isBlank()) return
        searching = scope.launch {
            delay(250)
            val s = FilesExplorer.search(api, ownerId, q)
            state.update { if (it.query == q) it.copy(found = s.found, searchFailed = s.failed) else it }
        }
    }

    /** Try again, on a search that couldn't be made. */
    fun retrySearch() = search(state.value.query)

    /**
     * Uploads the files picked on the phone (Photos, Files) into this folder: [paths] where each is in the app's
     * storage, [names] what each is called; [unread]: the names of those the phone couldn't read or copy, each said
     * as a failed upload is ("name: why"), so none is dropped without a word. At most [WorkspaceFiles.MAX_FILES];
     * answers what went wrong, or null.
     */
    @Throws(Exception::class)
    suspend fun upload(paths: List<String>, names: List<String>, unread: List<String>): String? {
        val s = state.value
        val said = unread.map { "$it: ${tr("Couldn't read that file.")}" }.toMutableList()
        if (paths.isEmpty()) return said.joinToString("\n").ifEmpty { null }
        if (paths.size > WorkspaceFiles.MAX_FILES) said += tr("Upload at most {n} files at a time.", "n" to WorkspaceFiles.MAX_FILES)
        paths.zip(names).take(WorkspaceFiles.MAX_FILES).forEach { (p, n) ->
            try {
                api.uploadToWorkspace(outgoingFile(p, n), ownerId, s.path, FilesExplorer.rootOf(s.place))
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                said += e.message ?: tr("Couldn't upload")
            }
        }
        refresh()
        return said.joinToString("\n").ifEmpty { null }
    }

    @Throws(Exception::class)
    suspend fun makeFolder(name: String) {
        val s = state.value
        api.makeWorkspaceFolder(ownerId, s.path, name.trim(), FilesExplorer.rootOf(s.place))
        refresh()
    }

    /** Renames [e] where it is; a name with / in it is refused with the sentence Android says. */
    @Throws(Exception::class)
    suspend fun rename(e: WorkspaceEntry, name: String) {
        if (!WorkspaceFiles.nameOk(name)) throw ApiException(tr("A name can't have / in it. To put it in another folder, use Move to…."))
        val to = WorkspaceFiles.renamed(e.path, name)
        if (to == e.path) return
        api.moveInWorkspace(ownerId, e.path, to, FilesExplorer.rootOf(state.value.place))
        refresh()
    }

    /** The question before [e] is deleted: what goes with it, counted. */
    @Throws(Exception::class)
    suspend fun deleteWords(e: WorkspaceEntry): String =
        WorkspaceFiles.deleteWords(e.name, api.workspaceCount(ownerId, FilesExplorer.rootOf(state.value.place), e.path))

    /** The question before [entries] are deleted: one is counted, several are asked about together. */
    @Throws(Exception::class)
    suspend fun deleteWords(entries: List<WorkspaceEntry>): String =
        if (entries.size == 1) deleteWords(entries[0]) else FilesExplorer.deleteManyWords(entries.size)

    /** Deletes each of [entries] (the selection let go) and answers what to say: what went, or each that didn't with why. */
    @Throws(Exception::class)
    suspend fun delete(entries: List<WorkspaceEntry>): String {
        val root = FilesExplorer.rootOf(state.value.place)
        state.update { it.copy(selected = emptySet()) }
        val missed = mutableListOf<String>()
        for (x in entries) {
            try { api.deleteFromWorkspace(ownerId, root, x.path) }
            catch (e: CancellationException) { throw e } catch (e: Exception) { missed += "${x.name}: ${e.message}" }
        }
        runCatching { refresh() }
        return if (missed.isNotEmpty()) missed.joinToString("\n")
            else if (entries.size == 1) tr("Deleted {name}", "name" to entries[0].name) else trn(entries.size, "Deleted {n} item", "Deleted {n} items")
    }

    /**
     * A whole folder picked on the phone (#576), uploaded into this folder: its top made first under a free name, then
     * its files one by one ([paths] where each is in the app's storage, [names] what each is called, [dirs] the folder
     * it is in inside the picked one, "" at its top), their folders made as they come. [progress] says how far it is;
     * the answer says what went.
     */
    @Throws(Exception::class)
    suspend fun uploadFolder(name: String, paths: List<String>, names: List<String>, dirs: List<String>, progress: (String) -> Unit): String {
        if (paths.size > WorkspaceFiles.MAX_FOLDER_FILES) return FilesExplorer.folderTooManyWords(name)
        val s = state.value
        val root = FilesExplorer.rootOf(s.place)
        val top = api.makeWorkspaceFolder(ownerId, s.path, name, root, free = true)
        var missed = 0
        paths.indices.forEach { i ->
            progress(FilesExplorer.folderProgressWords(name, i + 1, paths.size))
            try { api.uploadToWorkspace(outgoingFile(paths[i], names[i]), ownerId, WorkspaceFiles.folderDir(top, dirs[i]), root, made = true) }
            catch (e: CancellationException) { throw e } catch (_: Exception) { missed++ }
        }
        runCatching { refresh() }
        return FilesExplorer.folderDoneWords(name, missed, paths.size)
    }

    /** New project in the place menu: made with this bot in it and shown; answers its bots, for the Bots… that follows. */
    @Throws(Exception::class)
    suspend fun makeProject(name: String): Project {
        val made = api.createProject(name.trim(), listOf(ownerId))
        readProjects()
        go(WorkspaceFiles.projectRoot(made.name))
        return made
    }

    /** A project's Bots…: its bots set; a bot taken out of the project shown goes back to its computer. */
    @Throws(Exception::class)
    suspend fun setBots(project: String, bots: List<String>) {
        api.setProjectBots(project, bots)
        readProjects()
        if (ownerId !in bots && state.value.place == WorkspaceFiles.projectRoot(project)) go(WorkspaceFiles.COMPUTER)
    }

    /** The question before a project is deleted: what goes with its folder, counted. */
    @Throws(Exception::class)
    suspend fun deleteProjectWords(name: String): String =
        WorkspaceFiles.deleteWords(name, api.workspaceCount(ownerId, WorkspaceFiles.projectRoot(name), ""), project = true)

    /** Deletes the project [name] with its folder and answers what to say; its place shown goes back to the computer. */
    @Throws(Exception::class)
    suspend fun deleteProject(name: String): String {
        api.deleteProject(name)
        readProjects()
        if (state.value.place == WorkspaceFiles.projectRoot(name)) go(WorkspaceFiles.COMPUTER)
        return tr("Deleted {name}", "name" to name)
    }

    private suspend fun readProjects() {
        val projects = try { api.projects() } catch (e: CancellationException) { throw e } catch (_: Exception) { return }
        state.update { it.copy(projects = projects, places = FilesExplorer.placesOf(ownerId, it.computer, projects)) }
    }

    /**
     * A grid card's picture ([src], [FilesState.thumb]) saved in [dir] on the phone: once per file as it changed ([at]),
     * so a file replaced shows its new picture. Answers where it is.
     */
    @Throws(Exception::class)
    suspend fun thumbnail(src: String, at: String?, dir: String): String {
        val dest = kotlinx.io.files.Path(dir, "t" + "$src\n${at.orEmpty()}".hashCode().toUInt().toString(16))
        if (!kotlinx.io.files.SystemFileSystem.exists(dest)) api.downloadTo(src, dest)
        return dest.toString()
    }

    /** Deletes [e] and answers what to say. */
    @Throws(Exception::class)
    suspend fun delete(e: WorkspaceEntry): String {
        api.deleteFromWorkspace(ownerId, FilesExplorer.rootOf(state.value.place), e.path)
        refresh()
        return tr("Deleted {name}", "name" to e.name)
    }

    /** Keeps a file on botdot in mind, or no longer ([on] false), and answers what to say. */
    @Throws(Exception::class)
    suspend fun keep(e: WorkspaceEntry, on: Boolean): String {
        if (on) api.keepFromWorkspace(ownerId, e.path) else api.pinBotFile(ownerId, e.path, false)
        refresh()
        return if (on) tr("Keeping {name} in mind", "name" to e.name) else tr("{name} is no longer kept in mind", "name" to e.name)
    }

    /** The owner's tap on Start the computer: the folder is read again once it answers. */
    @Throws(Exception::class)
    suspend fun startComputer() {
        if (UploadedFiles.folderOf(ownerId) == null) api.startComputer(ownerId)
        refresh()
    }

    /** Move to… or Copy to… for [e] (CarryDesk): its tree starts in the place shown; [say] for a folder it couldn't read. */
    fun carry(move: Boolean, e: WorkspaceEntry, say: (String) -> Unit): CarryDesk = carry(move, listOf(e), say)

    /** Move to… or Copy to… for several [entries], the selection's. */
    fun carry(move: Boolean, entries: List<WorkspaceEntry>, say: (String) -> Unit): CarryDesk =
        CarryDesk(scope, api, ownerId, move, state.value.place, entries, state.value.places, say)

    /** Move here or Copy here: [desk]'s items carried, the folder read again; what to say ([CarryDesk.go]). */
    @Throws(Exception::class)
    suspend fun carried(desk: CarryDesk): String { val said = desk.go(); clearSelection(); runCatching { refresh() }; return said }

    fun close() = scope.cancel()
}
