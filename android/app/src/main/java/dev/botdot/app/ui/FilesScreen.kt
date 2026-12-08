package dev.botdot.app.ui

import dev.botdot.app.data.uploadToWorkspace
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.itemsIndexed
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.DriveFileMove
import androidx.compose.material.icons.automirrored.outlined.InsertDriveFile
import androidx.compose.material.icons.automirrored.outlined.ViewList
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.MoreHoriz
import androidx.compose.material.icons.outlined.ChevronRight
import androidx.compose.material.icons.outlined.ContentCopy
import androidx.compose.material.icons.outlined.CreateNewFolder
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.Description
import androidx.compose.material.icons.outlined.DesktopWindows
import androidx.compose.material.icons.outlined.Dns
import androidx.compose.material.icons.outlined.DriveFileRenameOutline
import androidx.compose.material.icons.outlined.ExpandMore
import androidx.compose.material.icons.outlined.FileDownload
import androidx.compose.material.icons.outlined.FileUpload
import androidx.compose.material.icons.outlined.Folder
import androidx.compose.material.icons.outlined.FolderOpen
import androidx.compose.material.icons.outlined.GridView
import androidx.compose.material.icons.outlined.Image
import androidx.compose.material.icons.outlined.Link
import androidx.compose.material.icons.outlined.Lock
import androidx.compose.material.icons.outlined.PushPin
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material.icons.outlined.SwapVert
import androidx.compose.material.icons.outlined.TableChart
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CheckboxDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FloatingActionButton
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import coil3.compose.AsyncImage
import dev.botdot.app.BotDotApp
import dev.botdot.app.data.Api
import dev.botdot.app.data.Bot
import dev.botdot.app.data.BotFiles
import dev.botdot.app.data.DocumentView
import dev.botdot.app.data.FilesExplorer
import dev.botdot.app.data.PickedFolder
import dev.botdot.app.data.Project
import dev.botdot.app.data.Projects
import dev.botdot.app.data.UploadedFile
import dev.botdot.app.data.UploadedFiles
import dev.botdot.app.data.WorkspaceEntry
import dev.botdot.app.data.WorkspaceFiles
import dev.botdot.app.data.WorkspaceListing
import dev.botdot.app.data.tr
import dev.botdot.app.data.trn
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** A sheet from the bottom: the places, the sort, what a "+" adds, one entry's actions, or a project's. */
private sealed interface FxSheet {
    data object Places : FxSheet
    data object Sort : FxSheet
    data object Add : FxSheet
    data class Entry(val e: WorkspaceEntry) : FxSheet
    data class Project(val name: String) : FxSheet
}

/** A dialog: a name (a new folder or project, a rename), a project's bots, or a yes to a delete. */
private data class FxAsk(val kind: String, val entries: List<WorkspaceEntry> = emptyList(), val words: String = "", val project: String = "")

/** Move to… or Copy to…: what goes, from which place, and the folder picked so far. */
private data class FxCarry(val move: Boolean, val from: String, val entries: List<WorkspaceEntry>)

/**
 * Files (#603): a bot's files, or the Chief's ([UploadedFiles.CHIEF]), full screen, as the phone mockups show them.
 * Its places in a sheet under the title; the folder's rows (or a grid with images as themselves), sorted by name,
 * date or size; a breadcrumb; a tap opens, a long press selects, with All and a bar of Move, Copy, Download and
 * Delete; each row's ⋯ opens its sheet; "+" uploads files or a folder or makes a folder. Move to… and Copy to… pick
 * a folder in a tree of every place. A computer that is off is started only by the owner's tap. Only from a server
 * with `files-explorer` ([FilesExplorer]).
 */
@OptIn(ExperimentalMaterial3Api::class, ExperimentalFoundationApi::class)
@Composable
fun FilesScreen(app: BotDotApp, ownerId: String, startRoot: String = "", startPath: String = "", startFile: String = "", onBack: () -> Unit) {
    val p = LocalPaper.current
    val api by app.api.collectAsState()
    val server by app.store.version.value.collectAsState()
    val bots by app.store.bots.value.collectAsState()
    val features = server?.features
    val chief = ownerId == UploadedFiles.CHIEF
    val bot = bots?.firstOrNull { it.id == ownerId }
    val chiefName = LocalChiefName.current
    // A project's folder (#703), opened from its settings: its one place, nothing kept in mind, no search.
    val folder = UploadedFiles.folderOf(ownerId)
    val name = if (chief) chiefName else folder ?: bot?.name.orEmpty()
    val computer = FilesExplorer.computerOf(ownerId, bot)
    val viewer = DocumentView.shows(features)
    val withProjects = FilesExplorer.makesProjects(ownerId, computer, features)
    val searches = FilesExplorer.searchesFor(ownerId, features)
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    val snack = remember { SnackbarHostState() }
    fun tell(s: String) { scope.launch { snack.showSnackbar(s) } }

    var place by rememberSaveable(ownerId) { mutableStateOf(FilesExplorer.firstPlace(ownerId, startRoot)) }
    var path by rememberSaveable(ownerId) { mutableStateOf(startPath) }
    var sortName by rememberSaveable { mutableStateOf(FilesExplorer.Sort.NAME.name) }
    val sort = FilesExplorer.Sort.valueOf(sortName)
    var grid by rememberSaveable { mutableStateOf(false) }
    var listing by remember { mutableStateOf<WorkspaceListing?>(null) }
    var failed by remember { mutableStateOf<Throwable?>(null) }
    var tries by remember { mutableIntStateOf(0) }
    var kept by remember { mutableStateOf<List<UploadedFile>>(emptyList()) }
    var projects by remember { mutableStateOf<List<Project>>(emptyList()) }
    var allBots by remember { mutableStateOf<List<Bot>>(emptyList()) }
    var selected by remember(place, path) { mutableStateOf<Set<String>>(emptySet()) }
    var query by rememberSaveable { mutableStateOf("") }
    var found by remember { mutableStateOf<List<dev.botdot.app.data.FoundFile>?>(null) }
    // Why the search couldn't be made (offline, a server error): said with Try again, not as "Nothing by that name".
    var searchFailed by remember { mutableStateOf<Throwable?>(null) }
    var searchTries by remember { mutableIntStateOf(0) }
    var sheet by remember { mutableStateOf<FxSheet?>(null) }
    var ask by remember { mutableStateOf<FxAsk?>(null) }
    var answer by remember { mutableStateOf("") }
    var picked by remember { mutableStateOf<Set<String>>(emptySet()) }
    var carry by remember { mutableStateOf<FxCarry?>(null) }
    var busy by remember { mutableStateOf<String?>(null) }

    val root = FilesExplorer.rootOf(place)
    val pinned = kept.filter { it.pinned }.map { it.file }.toSet()
    fun go(to: String, at: String) { place = to; path = at; query = ""; found = null }
    // [what] is a short phrase for "Couldn't {what}"; an action whose failure reads better as a whole sentence gives it as [failed].
    fun act(what: String, failed: String? = null, block: suspend (Api) -> Unit) {
        val a = api ?: return tell(tr("Not connected to botdot"))
        scope.launch { runCatching { block(a) }.onError { tell(it.message ?: failed ?: tr("Couldn't {what}", "what" to what)) }; tries++ }
    }

    // What is kept in mind: the pins of files on botdot, and a place of its own.
    if (folder == null) LaunchedEffect(api, tries) { val a = api ?: return@LaunchedEffect; runCatching { a.botFiles(ownerId) }.onSuccess { kept = it.files } }
    LaunchedEffect(api, place, path, tries) {
        val a = api ?: return@LaunchedEffect
        if (place == FilesExplorer.KEPT) { listing = null; failed = null; return@LaunchedEffect }
        listing = null; failed = null
        runCatching { a.workspace(ownerId, place, path) }.onSuccess { listing = it }.onError { failed = it }
    }
    if (withProjects) LaunchedEffect(api, tries) {
        val a = api ?: return@LaunchedEffect
        runCatching { a.projects() }.onSuccess { projects = it }
        runCatching { a.bots() }.onSuccess { allBots = it }
    }
    // A search as it is typed, a moment after the last key.
    if (searches) LaunchedEffect(api, query, searchTries) {
        val a = api ?: return@LaunchedEffect
        if (query.isBlank()) { found = null; searchFailed = null; return@LaunchedEffect }
        delay(250)
        val s = FilesExplorer.search(a, ownerId, query)
        found = s.found; searchFailed = s.failed
    }

    val places = FilesExplorer.placesOf(ownerId, computer, projects)
    val hits = found
    val shown: List<WorkspaceEntry> = FilesExplorer.shown(hits, place, kept, listing, sort)
    // Where each shown entry is: a search finds them in every place.
    val shownAt: List<String> = FilesExplorer.shownAt(hits, shown, place)
    val writesHere = FilesExplorer.writesHere(found, place, listing)
    val selecting = selected.isNotEmpty()
    val chosen = shown.filter { it.path in selected }
    fun can(e: WorkspaceEntry) = FilesExplorer.can(place, listing, e, pinned)

    val pick = rememberLauncherForActivityResult(ActivityResultContracts.GetMultipleContents()) { uris ->
        if (uris.isEmpty()) return@rememberLauncherForActivityResult
        if (uris.size > WorkspaceFiles.MAX_FILES) tell(tr("Upload at most {n} files at a time.", "n" to WorkspaceFiles.MAX_FILES))
        val into = path
        val r = root
        act("", failed = tr("Couldn't upload")) { a ->
            for (uri in uris.take(WorkspaceFiles.MAX_FILES)) {
                runCatching { a.uploadToWorkspace(context.contentResolver, uri, ownerId, into, r) }.onError { tell(it.message ?: tr("Couldn't upload")) }
            }
        }
    }
    // A whole folder (#576): its top made first under a free name, then its files one by one, their folders made as they come.
    val pickFolder = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocumentTree()) { tree ->
        if (tree == null) return@rememberLauncherForActivityResult
        val into = path
        val r = root
        act(tr("upload the folder")) { a ->
            val folder = withContext(Dispatchers.IO) { PickedFolder.read(context.contentResolver, tree) }
            if (folder.tooMany) return@act tell(tr("{name} has more than {n} files: upload at most that many at a time.", "name" to folder.name, "n" to String.format(java.util.Locale.ROOT, "%,d", WorkspaceFiles.MAX_FOLDER_FILES)))
            val top = a.makeWorkspaceFolder(ownerId, into, folder.name, r, free = true)
            var missed = 0
            try {
                folder.files.forEachIndexed { i, f ->
                    busy = tr("Uploading {name}: {i} of {n}", "name" to folder.name, "i" to i + 1, "n" to folder.files.size)
                    runCatching { a.uploadToWorkspace(context.contentResolver, f.uri, ownerId, WorkspaceFiles.folderDir(top, f.dir), r, made = true) }.onError { missed++ }
                }
            } finally { busy = null }
            tell(if (missed > 0) tr("{name}: {failed} of {n} files didn't upload.", "name" to folder.name, "failed" to missed, "n" to folder.files.size) else tr("Uploaded {name}", "name" to folder.name))
        }
    }

    fun open(e: WorkspaceEntry, at: String = root) {
        if (e.type == "folder") return go(at, e.path)
        if (e.type != "file") return
        val o = FilesExplorer.opening(ownerId, at, e, name)
        if (viewer) DocViewer.open = DocViewer.Request(o.src, o.name, o.from, botId = o.botId)
        else act(tr("open it")) { BotFiles.openElsewhere(context, it, o.src, e.name) }
    }
    // A file asked for on the way in (the board's Files tile): opened once, over its folder.
    var fileOpened by rememberSaveable(ownerId) { mutableStateOf(startFile.isEmpty()) }
    LaunchedEffect(api, fileOpened) {
        if (fileOpened || api == null) return@LaunchedEffect
        fileOpened = true
        open(WorkspaceEntry(startFile.substringAfterLast('/'), startFile, "file"))
    }
    fun download(list: List<WorkspaceEntry>) {
        val a = api ?: return tell(tr("Not connected to botdot"))
        val files = list.filter { it.type == "file" }
        files.forEach { BotFiles.saveToDownloads(context, a, WorkspaceFiles.file(ownerId, root, it.path), it.name) }
        if (files.isNotEmpty()) tell(if (files.size == 1) tr("Saving {name} to Downloads", "name" to files[0].name) else trn(files.size, "Saving {n} file to Downloads", "Saving {n} files to Downloads"))
    }
    fun delete(list: List<WorkspaceEntry>) {
        if (list.isEmpty()) return
        if (list.size > 1) { ask = FxAsk("delete", list, FilesExplorer.deleteManyWords(list.size)); return }
        val r = root
        scope.launch {
            runCatching { (api ?: error(tr("Not connected to botdot"))).workspaceCount(ownerId, r, list[0].path) }
                .onSuccess { ask = FxAsk("delete", list, WorkspaceFiles.deleteWords(list[0].name, it)) }
                .onError { tell(it.message ?: tr("Couldn't delete")) }
        }
    }
    fun keep(e: WorkspaceEntry, on: Boolean) = act(tr("keep it in mind")) { a ->
        if (on) a.keepFromWorkspace(ownerId, e.path) else a.pinBotFile(ownerId, e.path, false)
        tell(if (on) tr("Keeping {name} in mind", "name" to e.name) else tr("{name} is no longer kept in mind", "name" to e.name))
    }
    fun startCarry(move: Boolean, list: List<WorkspaceEntry>) { if (list.isNotEmpty()) carry = FxCarry(move, place, list) }
    fun tap(e: WorkspaceEntry, at: String) {
        if (selecting) selected = if (e.path in selected) selected - e.path else selected + e.path
        else open(e, at)
    }

    BackHandler(enabled = selecting || path.isNotEmpty() || found != null) {
        when {
            selecting -> selected = emptySet()
            found != null -> { query = ""; found = null }
            else -> path = WorkspaceFiles.parentOf(path)
        }
    }

    Scaffold(
        containerColor = p.bg,
        snackbarHost = { BotSnackbarHost(snack) },
        topBar = {
            Column(Modifier.background(p.bg)) {
                Row(Modifier.fillMaxWidth().heightIn(min = 64.dp).padding(horizontal = Space.s4), verticalAlignment = Alignment.CenterVertically) {
                    if (selecting) {
                        IconButton(onClick = { selected = emptySet() }) { Icon(Icons.Filled.Close, contentDescription = tr("Clear the selection")) }
                        Text(tr("{n} selected", "n" to selected.size), color = p.text, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f).padding(start = Space.s8))
                        SecondaryButton(onClick = { selected = shown.map { it.path }.toSet() }, modifier = Modifier.padding(end = Space.s8)) { Text(tr("All"), color = p.text) }
                    } else {
                        BackButton(onBack)
                        Column(Modifier.weight(1f).padding(start = Space.s4)) {
                            Text(path.substringAfterLast('/').ifEmpty { name }, color = p.text, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            Text("${FilesExplorer.placeName(place)} ▾", color = p.muted, style = MaterialTheme.typography.bodyMedium,
                                modifier = Modifier.clip(Radius.small).clickable { sheet = FxSheet.Places }.padding(vertical = Space.s4).testTag("files-place"))
                        }
                        IconButton(onClick = { sheet = FxSheet.Sort }) { Icon(Icons.Outlined.SwapVert, contentDescription = tr("Sort"), tint = p.text) }
                        IconButton(onClick = { grid = !grid }) { Icon(if (grid) Icons.AutoMirrored.Outlined.ViewList else Icons.Outlined.GridView, contentDescription = if (grid) tr("List") else tr("Grid"), tint = p.text) }
                    }
                }
                if (searches && !selecting) Field(query, { query = it.take(100) }, singleLine = true, placeholder = { Text(tr("Search"), color = p.faint) },
                    leadingIcon = { Icon(Icons.Outlined.Search, contentDescription = null, tint = p.muted) },
                    shape = Radius.card, modifier = Modifier.fillMaxWidth().padding(horizontal = Space.s16, vertical = Space.s4))
                if (found == null && place != FilesExplorer.KEPT && path.isNotEmpty()) Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = Space.s16, vertical = Space.s8), verticalAlignment = Alignment.CenterVertically) {
                    val crumbs = FilesExplorer.crumbs(path, name)
                    crumbs.forEachIndexed { i, (n, to) ->
                        if (i == crumbs.lastIndex) Text(n, color = p.text, fontWeight = FontWeight.SemiBold, style = MaterialTheme.typography.bodyLarge)
                        else {
                            Text(n, color = p.muted, style = MaterialTheme.typography.bodyLarge, modifier = Modifier.clickable { path = to })
                            Text("  /  ", color = p.faint)
                        }
                    }
                }
            }
        },
        bottomBar = {
            if (selecting) Row(Modifier.fillMaxWidth().background(p.panel).navigationBarsPadding().padding(vertical = Space.s8), horizontalArrangement = Arrangement.SpaceEvenly) {
                val cans = chosen.map { can(it) }
                BarButton(Icons.AutoMirrored.Outlined.DriveFileMove, tr("Move"), cans.isNotEmpty() && cans.all { it.move }) { startCarry(true, chosen) }
                BarButton(Icons.Outlined.ContentCopy, tr("Copy"), cans.isNotEmpty() && cans.all { it.copy }) { startCarry(false, chosen) }
                BarButton(Icons.Outlined.FileDownload, tr("Download"), cans.any { it.download }) { download(chosen); selected = emptySet() }
                BarButton(Icons.Outlined.Delete, tr("Delete"), cans.isNotEmpty() && cans.all { it.delete }, danger = true) { delete(chosen) }
            }
        },
        floatingActionButton = {
            if (writesHere && !selecting && busy == null) FloatingActionButton(onClick = { sheet = FxSheet.Add }, containerColor = p.ink, contentColor = p.inkText, shape = Radius.card) {
                Icon(Icons.Filled.Add, contentDescription = tr("Add"))
            }
        },
    ) { pad ->
        Box(Modifier.padding(pad).fillMaxSize()) {
            val e = failed
            // What the folder's space shows is the shared layer's (FilesExplorer.pane), as on the iPhone.
            when (FilesExplorer.pane(found, place, e, listing, shown, searchFailed)) {
                FilesExplorer.Pane.SEARCH_FAILED -> Column(Modifier.fillMaxSize(), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
                    Text(FilesExplorer.searchFailedWords(searchFailed), color = p.muted, modifier = Modifier.padding(horizontal = Space.s24))
                    TextButton(onClick = { searchTries++ }) { Text(tr("Try again")) }
                }
                FilesExplorer.Pane.COMPUTER_OFF -> Column(Modifier.fillMaxSize(), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
                    Text(tr("The computer is off."), color = p.muted)
                    Button(onClick = { act(tr("start it")) { if (folder == null) it.startComputer(ownerId) } }, modifier = Modifier.padding(top = Space.s12), colors = ButtonDefaults.buttonColors(containerColor = p.ink, contentColor = p.inkText)) { Text(tr("Start the computer")) }
                }
                FilesExplorer.Pane.PC_AWAY -> Column(Modifier.fillMaxSize(), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
                    Text(tr("Your own PC is away."), color = p.muted, modifier = Modifier.padding(horizontal = Space.s24))
                }
                FilesExplorer.Pane.GONE -> Column(Modifier.fillMaxSize(), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
                    Text(tr("This folder is gone."), color = p.muted)
                    SecondaryButton(onClick = { path = "" }, modifier = Modifier.padding(top = Space.s12)) { Text(tr("Back to the top"), color = p.text) }
                }
                FilesExplorer.Pane.FAILED -> Text(e?.message ?: tr("Couldn't load it."), color = p.muted, modifier = Modifier.align(Alignment.Center).padding(Space.s24))
                FilesExplorer.Pane.LOADING -> Text(tr("Loading…"), color = p.faint, modifier = Modifier.align(Alignment.Center))
                FilesExplorer.Pane.EMPTY -> Text(FilesExplorer.emptyWords(found), color = p.faint, modifier = Modifier.align(Alignment.Center))
                FilesExplorer.Pane.ENTRIES -> if (grid) LazyVerticalGrid(GridCells.Adaptive(108.dp), Modifier.fillMaxSize(), contentPadding = PaddingValues(Space.s12, Space.s8, Space.s12, 96.dp),
                    horizontalArrangement = Arrangement.spacedBy(Space.s12), verticalArrangement = Arrangement.spacedBy(Space.s12)) {
                    itemsIndexed(shown, key = { i, x -> shownAt[i] + "\u0000" + x.path }) { i, entry ->
                        val thumb = if (FilesExplorer.thumbs(entry)) api?.url(WorkspaceFiles.thumb(ownerId, shownAt[i], entry.path)) else null
                        FileCard(entry, thumb, entry.path in selected, onTap = { tap(entry, shownAt[i]) }, onHold = { if (hits == null) selected = selected + entry.path })
                    }
                }
                else LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 96.dp)) {
                    busy?.let { b -> item { Text(b, color = p.muted, style = MaterialTheme.typography.bodySmall, modifier = Modifier.padding(horizontal = Space.s16, vertical = Space.s8)) } }
                    itemsIndexed(shown, key = { i, x -> shownAt[i] + "\u0000" + x.path }) { i, entry ->
                        val detail = if (hits != null) listOf(FilesExplorer.placeName(shownAt[i]), WorkspaceFiles.parentOf(entry.path)).filter { it.isNotEmpty() }.joinToString(" / ") else FilesExplorer.detail(entry)
                        val c = can(entry)
                        FileRow(entry, detail, selecting, entry.path in selected,
                            onTap = { tap(entry, shownAt[i]) }, onHold = { if (hits == null) selected = selected + entry.path },
                            onMore = if (hits == null && (c.open || c.download || c.delete || c.copy)) ({ sheet = FxSheet.Entry(entry) }) else null)
                    }
                }
            }
        }
    }

    // ---------- sheets ----------

    sheet?.let { s ->
        ModalBottomSheet(onDismissRequest = { sheet = null }) {
            Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(bottom = Space.s16)) {
                when (s) {
                    FxSheet.Places -> {
                        (places + listOfNotNull(FilesExplorer.KEPT.takeIf { folder == null })).forEach { pl ->
                            Row(Modifier.fillMaxWidth().heightIn(min = 56.dp).clickable { sheet = null; go(pl, "") }.padding(horizontal = Space.s16), verticalAlignment = Alignment.CenterVertically) {
                                Icon(placeIcon(pl), contentDescription = null, tint = p.text, modifier = Modifier.size(24.dp))
                                Text(FilesExplorer.placeName(pl), color = p.text, style = MaterialTheme.typography.bodyLarge, modifier = Modifier.padding(start = Space.s16))
                                if (pl == FilesExplorer.KEPT && pinned.isNotEmpty()) Text("  ${pinned.size}", color = p.faint)
                                if (pl == place) Icon(Icons.Filled.Check, contentDescription = tr("Here"), tint = p.text, modifier = Modifier.padding(start = Space.s12).size(20.dp))
                                Spacer(Modifier.weight(1f))
                                WorkspaceFiles.projectOf(pl)?.let { pr -> IconButton(onClick = { sheet = FxSheet.Project(pr) }) { Icon(Icons.Filled.MoreHoriz, contentDescription = tr("Project"), tint = p.muted) } }
                            }
                        }
                        if (withProjects) SheetRow(Icons.Outlined.CreateNewFolder, tr("New project")) { sheet = null; answer = ""; ask = FxAsk("project") }
                    }
                    FxSheet.Sort -> FilesExplorer.Sort.entries.forEach { o ->
                        Row(Modifier.fillMaxWidth().heightIn(min = 56.dp).clickable { sheet = null; sortName = o.name }.padding(horizontal = Space.s16), verticalAlignment = Alignment.CenterVertically) {
                            Text(o.label, color = p.text, style = MaterialTheme.typography.bodyLarge, modifier = Modifier.weight(1f))
                            if (o == sort) Icon(Icons.Filled.Check, contentDescription = tr("Sorted so"), tint = p.text)
                        }
                    }
                    FxSheet.Add -> {
                        SheetRow(Icons.Outlined.FileUpload, tr("Upload files")) { sheet = null; pick.launch("*/*") }
                        SheetRow(Icons.Outlined.FolderOpen, tr("Upload folder")) { sheet = null; pickFolder.launch(null) }
                        SheetRow(Icons.Outlined.CreateNewFolder, tr("New folder")) { sheet = null; answer = ""; ask = FxAsk("folder") }
                    }
                    is FxSheet.Entry -> {
                        val en = s.e
                        val c = can(en)
                        Row(Modifier.fillMaxWidth().padding(horizontal = Space.s16, vertical = Space.s8), verticalAlignment = Alignment.CenterVertically) {
                            KindIcon(en, 28.dp)
                            Column(Modifier.padding(start = Space.s16)) {
                                Text(en.name, color = p.text, fontWeight = FontWeight.SemiBold, maxLines = 2, overflow = TextOverflow.Ellipsis)
                                Text(FilesExplorer.detail(en), color = p.muted, style = MaterialTheme.typography.bodyMedium)
                            }
                        }
                        HorizontalDivider(color = p.line2, modifier = Modifier.padding(vertical = Space.s8))
                        if (c.open) SheetRow(Icons.AutoMirrored.Outlined.InsertDriveFile, tr("Open")) { sheet = null; open(en) }
                        if (c.rename) SheetRow(Icons.Outlined.DriveFileRenameOutline, tr("Rename")) { sheet = null; answer = en.name; ask = FxAsk("rename", listOf(en)) }
                        if (c.move) SheetRow(Icons.AutoMirrored.Outlined.DriveFileMove, tr("Move to…")) { sheet = null; startCarry(true, listOf(en)) }
                        if (c.copy) SheetRow(Icons.Outlined.ContentCopy, tr("Copy to…")) { sheet = null; startCarry(false, listOf(en)) }
                        if (c.download) SheetRow(Icons.Outlined.FileDownload, tr("Download")) { sheet = null; download(listOf(en)) }
                        if (c.keep) SheetRow(Icons.Outlined.PushPin, tr("Keep in mind")) { sheet = null; keep(en, true) }
                        if (c.unpin) SheetRow(Icons.Outlined.PushPin, tr("Unpin")) { sheet = null; keep(en, false) }
                        if (c.delete) SheetRow(Icons.Outlined.Delete, tr("Delete"), danger = true) { sheet = null; delete(listOf(en)) }
                    }
                    is FxSheet.Project -> {
                        val pr = projects.firstOrNull { it.name == s.name }
                        Text(s.name, color = p.text, fontWeight = FontWeight.SemiBold, modifier = Modifier.padding(horizontal = Space.s16, vertical = Space.s8))
                        if (pr != null) Text(Projects.members(pr, allBots), color = p.muted, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(horizontal = Space.s16))
                        HorizontalDivider(color = p.line2, modifier = Modifier.padding(vertical = Space.s8))
                        SheetRow(Icons.Outlined.Dns, tr("Bots…")) { sheet = null; picked = pr?.bots.orEmpty().toSet(); ask = FxAsk("members", project = s.name) }
                        SheetRow(Icons.Outlined.Delete, tr("Delete project"), danger = true) {
                            sheet = null
                            scope.launch {
                                runCatching { (api ?: error(tr("Not connected to botdot"))).workspaceCount(ownerId, WorkspaceFiles.projectRoot(s.name), "") }
                                    .onSuccess { ask = FxAsk("delete-project", words = WorkspaceFiles.deleteWords(s.name, it, project = true), project = s.name) }
                                    .onError { tell(it.message ?: tr("Couldn't delete")) }
                            }
                        }
                    }
                }
            }
        }
    }

    // ---------- dialogs ----------

    ask?.let { a ->
        val r = root
        val en = a.entries.firstOrNull()
        val danger = a.kind == "delete" || a.kind == "delete-project"
        AlertDialog(
            onDismissRequest = { ask = null },
            title = { Text(when (a.kind) { "folder" -> tr("New folder"); "project" -> tr("New project"); "members" -> tr("Bots in {name}", "name" to a.project); "rename" -> tr("Rename"); else -> tr("Delete?") }) },
            text = {
                when {
                    danger -> Text(a.words, color = p.text)
                    a.kind == "members" -> Column {
                        Projects.eligible(allBots).forEach { b ->
                            Row(Modifier.fillMaxWidth().clickable { picked = if (b.id in picked) picked - b.id else picked + b.id }, verticalAlignment = Alignment.CenterVertically) {
                                Checkbox(b.id in picked, { picked = if (it) picked + b.id else picked - b.id }, colors = CheckboxDefaults.colors(checkedColor = p.ink, checkmarkColor = p.inkText))
                                Text(b.name, color = p.text)
                            }
                        }
                    }
                    else -> Field(answer, { answer = it.take(255) }, singleLine = true, label = { Text(tr("Name")) }, modifier = Modifier.fillMaxWidth())
                }
            },
            confirmButton = {
                TextButton(enabled = danger || (a.kind == "members" && picked.isNotEmpty()) || (a.kind != "members" && answer.isNotBlank()), onClick = {
                    ask = null
                    when (a.kind) {
                        "folder" -> act(tr("make it")) { it.makeWorkspaceFolder(ownerId, path, answer.trim(), r) }
                        "project" -> act(tr("make it")) { made ->
                            val pr = made.createProject(answer.trim(), listOf(ownerId))
                            projects = made.projects(); go(WorkspaceFiles.projectRoot(pr.name), ""); picked = pr.bots.toSet(); ask = FxAsk("members", project = pr.name)
                        }
                        "members" -> { val members = picked.toList(); act(tr("change its bots")) { it.setProjectBots(a.project, members); projects = it.projects(); if (ownerId !in members && place == WorkspaceFiles.projectRoot(a.project)) go(WorkspaceFiles.COMPUTER, "") } }
                        "delete-project" -> act(tr("delete it")) { it.deleteProject(a.project); projects = it.projects(); if (place == WorkspaceFiles.projectRoot(a.project)) go(WorkspaceFiles.COMPUTER, ""); tell(tr("Deleted {name}", "name" to a.project)) }
                        "rename" -> if (!WorkspaceFiles.nameOk(answer)) tell(tr("A name can't have / in it. To put it in another folder, use Move to…."))
                            else en?.let { x -> WorkspaceFiles.renamed(x.path, answer).takeIf { it != x.path }?.let { to -> act(tr("rename it")) { it.moveInWorkspace(ownerId, x.path, to, r) } } }
                        else -> {
                            val list = a.entries
                            selected = emptySet()
                            act(tr("delete it")) { api2 ->
                                var missed = 0
                                for (x in list) runCatching { api2.deleteFromWorkspace(ownerId, r, x.path) }.onError { missed++; tell("${x.name}: ${it.message}") }
                                if (missed == 0) tell(if (list.size == 1) tr("Deleted {name}", "name" to list[0].name) else trn(list.size, "Deleted {n} item", "Deleted {n} items"))
                            }
                        }
                    }
                }) { Text(when (a.kind) { "folder", "project" -> tr("Make"); "members" -> tr("Save"); "rename" -> tr("Rename"); else -> tr("Delete") }, color = if (danger) p.err else p.text) }
            },
            dismissButton = { TextButton(onClick = { ask = null }) { Text(tr("Cancel"), color = p.text) } },
        )
    }

    carry?.let { c ->
        val a = api ?: return@let
        // The tree, the pick, New folder and the carry are the shared CarryDesk's (one copy with the iPhone's).
        val desk = remember(c) { dev.botdot.app.data.CarryDesk(scope, a, ownerId, c.move, c.from, c.entries, places, ::tell) }
        CarryDialog(desk, onDismiss = { carry = null }) {
            carry = null
            selected = emptySet()
            scope.launch { runCatching { desk.go() }.onSuccess { if (it.isNotEmpty()) tell(it) }.onError { tell(it.message ?: tr("Couldn't {what}", "what" to if (c.move) tr("move it") else tr("copy it"))) }; tries++ }
        }
    }
}

/**
 * Move to… and Copy to…: every place of the bot as a tree, each folder opened as it is tapped. The folder the items
 * are in, and the items themselves with what they hold, are not offered. New folder makes one in the folder picked.
 */
@Composable
private fun CarryDialog(desk: dev.botdot.app.data.CarryDesk, onDismiss: () -> Unit, onGo: () -> Unit) {
    val p = LocalPaper.current
    val scope = rememberCoroutineScope()
    val c by desk.state.collectAsState()
    var naming by remember { mutableStateOf(false) }
    var newName by remember { mutableStateOf("") }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(c.title, maxLines = 2, overflow = TextOverflow.Ellipsis) },
        text = {
            Column {
                Column(Modifier.fillMaxWidth().heightIn(max = 380.dp).verticalScroll(rememberScrollState())) {
                    c.nodes.forEach { n -> key("${n.root}\u0000${n.path}") {
                        Row(Modifier.fillMaxWidth().clip(Radius.small).background(if (n.picked) p.sunk else Color.Transparent)
                            .clickable(enabled = n.takes) { desk.pick(n.root, n.path) }.heightIn(min = 44.dp).padding(start = (n.depth * 18).dp), verticalAlignment = Alignment.CenterVertically) {
                            IconButton(onClick = { desk.toggle(n.root, n.path) }, modifier = Modifier.size(36.dp)) {
                                Icon(if (n.open) Icons.Outlined.ExpandMore else Icons.Outlined.ChevronRight, contentDescription = tr("Open"), tint = p.muted)
                            }
                            Icon(if (n.depth == 0) placeIcon(n.root) else Icons.Outlined.Folder, contentDescription = null, tint = if (n.takes) p.text else p.faint, modifier = Modifier.size(20.dp))
                            Text(n.name, color = if (n.takes) p.text else p.faint, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(start = Space.s12))
                        }
                    } }
                }
                if (naming) Field(newName, { newName = it.take(255) }, singleLine = true, label = { Text(tr("Name")) }, modifier = Modifier.fillMaxWidth().padding(top = Space.s8))
            }
        },
        confirmButton = {
            Row {
                val to = c.to
                if (naming) TextButton(enabled = to != null && newName.isNotBlank(), onClick = {
                    scope.launch { if (desk.makeFolder(newName)) { naming = false; newName = "" } }
                }) { Text(tr("Make"), color = p.text) }
                else TextButton(enabled = to != null, onClick = { naming = true }) { Text(tr("New folder"), color = p.text) }
                TextButton(enabled = to != null && !naming, onClick = onGo) { Text(c.goWords, color = p.text) }
            }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text(tr("Cancel"), color = p.text) } },
    )
}

private fun placeIcon(place: String): ImageVector = when (place) {
    WorkspaceFiles.SERVER -> Icons.Outlined.Dns
    WorkspaceFiles.COMPUTER -> Icons.Outlined.DesktopWindows
    FilesExplorer.KEPT -> Icons.Outlined.PushPin
    else -> Icons.Outlined.Folder
}

/** An entry's icon, coloured by its kind as the web page's: folders amber, sheets green, images blue. */
@Composable
private fun KindIcon(e: WorkspaceEntry, size: androidx.compose.ui.unit.Dp = 26.dp) {
    val p = LocalPaper.current
    val (icon, tint) = when (FilesExplorer.kindOf(e)) {
        FilesExplorer.Kind.FOLDER -> Icons.Outlined.Folder to p.warn
        FilesExplorer.Kind.LOCK -> Icons.Outlined.Lock to p.faint
        FilesExplorer.Kind.LINK -> Icons.Outlined.Link to p.muted
        FilesExplorer.Kind.SHEET -> Icons.Outlined.TableChart to p.ok
        FilesExplorer.Kind.IMAGE -> Icons.Outlined.Image to p.mention
        FilesExplorer.Kind.DOC -> Icons.Outlined.Description to p.text
        FilesExplorer.Kind.FILE -> Icons.AutoMirrored.Outlined.InsertDriveFile to p.text
    }
    Icon(icon, contentDescription = null, tint = tint, modifier = Modifier.size(size))
}

/** One row, at least 60 dp tall: a tap opens it (or, selecting, picks it), a long press selects; ⋯ opens its sheet. */
@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun FileRow(e: WorkspaceEntry, detail: String, selecting: Boolean, on: Boolean, onTap: () -> Unit, onHold: () -> Unit, onMore: (() -> Unit)?) {
    val p = LocalPaper.current
    Column {
        Row(Modifier.fillMaxWidth().background(if (on) p.sunk else Color.Transparent).combinedClickable(onClick = onTap, onLongClick = onHold)
            .heightIn(min = 64.dp).padding(start = Space.s16, end = Space.s4, top = Space.s8, bottom = Space.s8).testTag("files-row"), verticalAlignment = Alignment.CenterVertically) {
            if (selecting) Checkbox(on, { onTap() }, colors = CheckboxDefaults.colors(checkedColor = p.mention, checkmarkColor = p.text), modifier = Modifier.padding(end = Space.s8))
            KindIcon(e)
            Column(Modifier.weight(1f).padding(start = Space.s16)) {
                Text(e.name, color = p.text, style = MaterialTheme.typography.bodyLarge, maxLines = 1, overflow = TextOverflow.Ellipsis)
                if (detail.isNotEmpty()) Text(detail, color = p.muted, style = MaterialTheme.typography.bodySmall, fontFamily = FontFamily.Monospace, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            if (!selecting && onMore != null) IconButton(onClick = onMore) { Icon(Icons.Filled.MoreHoriz, contentDescription = tr("More"), tint = p.faint) }
            else Spacer(Modifier.width(Space.s12))
        }
        HorizontalDivider(color = p.line)
    }
}

/** One card of the grid: an image as itself, else its icon, with its name under it. */
@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun FileCard(e: WorkspaceEntry, thumb: String?, on: Boolean, onTap: () -> Unit, onHold: () -> Unit) {
    val p = LocalPaper.current
    Column(Modifier.clip(Radius.card).background(if (on) p.sunk else p.panel).combinedClickable(onClick = onTap, onLongClick = onHold).padding(Space.s8),
        horizontalAlignment = Alignment.CenterHorizontally) {
        Box(Modifier.fillMaxWidth().aspectRatio(1.2f).clip(Radius.small).background(p.bg), contentAlignment = Alignment.Center) {
            KindIcon(e, 36.dp)
            if (thumb != null) AsyncImage(thumb, contentDescription = null, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize())
        }
        Text(e.name, color = p.text, style = MaterialTheme.typography.bodySmall, maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(top = Space.s8))
    }
}

@Composable
private fun SheetRow(icon: ImageVector, label: String, danger: Boolean = false, onClick: () -> Unit) {
    val p = LocalPaper.current
    Row(Modifier.fillMaxWidth().heightIn(min = 56.dp).clickable(onClick = onClick).padding(horizontal = Space.s16), verticalAlignment = Alignment.CenterVertically) {
        Icon(icon, contentDescription = null, tint = if (danger) p.err else p.text, modifier = Modifier.size(24.dp))
        Text(label, color = if (danger) p.err else p.text, style = MaterialTheme.typography.bodyLarge, modifier = Modifier.padding(start = Space.s16))
    }
}

@Composable
private fun BarButton(icon: ImageVector, label: String, enabled: Boolean, danger: Boolean = false, onClick: () -> Unit) {
    val p = LocalPaper.current
    val tint = when { !enabled -> p.faint; danger -> p.err; else -> p.text }
    Column(Modifier.clip(Radius.small).clickable(enabled = enabled, onClick = onClick).padding(horizontal = Space.s16, vertical = Space.s8), horizontalAlignment = Alignment.CenterHorizontally) {
        Icon(icon, contentDescription = null, tint = tint)
        Text(label, color = tint, style = MaterialTheme.typography.bodySmall)
    }
}

/** The settings' way into Files (#603), in place of the Files and Workspace sections. */
@Composable
fun FilesLink(onClick: () -> Unit) {
    val p = LocalPaper.current
    Row(Modifier.fillMaxWidth().clip(Radius.card).background(p.panel).clickable(onClick = onClick).heightIn(min = 56.dp).padding(horizontal = Space.s16).testTag("files-link"),
        verticalAlignment = Alignment.CenterVertically) {
        Icon(Icons.Outlined.Folder, contentDescription = null, tint = p.text, modifier = Modifier.size(22.dp))
        Text(tr("Files"), color = p.text, style = MaterialTheme.typography.bodyLarge, modifier = Modifier.weight(1f).padding(start = Space.s16))
        Icon(Icons.Outlined.ChevronRight, contentDescription = null, tint = p.faint)
    }
}
