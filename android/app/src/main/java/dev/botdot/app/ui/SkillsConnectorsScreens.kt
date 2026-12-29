package dev.botdot.app.ui

import dev.botdot.app.data.without
import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CheckboxDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import dev.botdot.app.BotDotApp
import dev.botdot.app.data.AlwaysAllowed
import dev.botdot.app.data.BuiltinSkill
import dev.botdot.app.data.CatalogApp
import dev.botdot.app.data.ConnectorsInfo
import dev.botdot.app.data.CustomServer
import dev.botdot.app.data.ServerForm
import dev.botdot.app.data.ServerProposal
import dev.botdot.app.data.Skill
import dev.botdot.app.data.tr
import kotlinx.coroutines.launch

// ---------- skills ----------

/** Skills: your library (which bots use each), and the ones built into Claude Code. Pick them per bot in its settings. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SkillsScreen(app: BotDotApp, onBack: () -> Unit) {
    val p = LocalPaper.current
    val api by app.api.collectAsState()
    var library by remember { mutableStateOf<List<Skill>>(emptyList()) }
    var builtin by remember { mutableStateOf<List<BuiltinSkill>>(emptyList()) }
    val botsNow by app.store.bots.value.collectAsState()
    val botNames = remember(botsNow) { botsNow.orEmpty().associate { it.id to it.name } }
    var open by remember { mutableStateOf<Skill?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(api) {
        val a = api ?: return@LaunchedEffect
        runCatching { a.skills() }.onSuccess { library = it.library; builtin = it.builtin }.onError { error = it.message }
    }

    Scaffold(
        containerColor = p.bg,
        topBar = { TopAppBar(navigationIcon = { BackButton { if (open != null) open = null else onBack() } }, colors = TopAppBarDefaults.topAppBarColors(containerColor = p.bg),
            title = { Text(open?.name ?: "✦ " + tr("Skills"), style = MaterialTheme.typography.titleMedium) }) },
    ) { pad ->
        val o = open
        if (o != null) {
            Column(Modifier.padding(pad).fillMaxSize().verticalScroll(rememberScrollState()).padding(Space.s16), verticalArrangement = Arrangement.spacedBy(Space.s12)) {
                Hint(o.description)
                Hint(dev.botdot.app.data.SkillWords.users(o, botNames))
                dev.botdot.app.data.SkillWords.madeBy(o, botNames)?.let { Hint(it) }
                Section(tr("What it tells the bot")) { MarkdownText(o.instructions.ifBlank { tr("(empty)") }) }
            }
            return@Scaffold
        }
        LazyColumn(Modifier.padding(pad).fillMaxSize(), contentPadding = PaddingValues(Space.s16), verticalArrangement = Arrangement.spacedBy(Space.s8)) {
            if (error != null) item { Text(error!!, color = p.err) }
            item { Hint(tr("Instructions a bot loads when a task needs them. Choose which bots get which in each bot's settings, and the Chief's in its settings.")) }
            if (library.isEmpty()) item { Hint(tr("Your library is empty. Ask the Chief to make or import one.")) }
            items(library, key = { it.name }) { k ->
                Column(Modifier.fillMaxWidth().raised(Radius.card).clickable { open = k }.padding(Space.s12)) {
                    Text(k.name, color = p.text, style = MaterialTheme.typography.titleMedium)
                    Text(k.description, color = p.muted, style = MaterialTheme.typography.bodyMedium, maxLines = 3)
                    Text(dev.botdot.app.data.SkillWords.usedLine(k), color = p.faint, fontSize = Type.s12)
                }
            }
            if (builtin.isNotEmpty()) {
                item { Text(tr("Built into Claude Code"), color = p.text, style = MaterialTheme.typography.titleMedium, modifier = Modifier.padding(top = Space.s12)) }
                item { Hint(builtin.joinToString(" · ") { it.name }) }
            }
        }
    }
}

// ---------- connectors ----------

/** The Composio key field: Save checks it with Composio; Get a key opens composio.dev. */
@Composable
private fun ComposioKeyField(save: suspend (String) -> Boolean, onCancel: (() -> Unit)? = null, getKey: () -> Unit) {
    val p = LocalPaper.current
    val scope = rememberCoroutineScope()
    var key by remember { mutableStateOf("") }
    var saving by remember { mutableStateOf(false) }
    Field(key, { key = it }, placeholder = { Text(tr("Composio API key")) }, singleLine = true, visualTransformation = PasswordVisualTransformation(),
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password), modifier = Modifier.fillMaxWidth())
    Row(verticalAlignment = Alignment.CenterVertically) {
        TextButton(onClick = getKey) { Text(tr("Get a key at composio.dev"), color = p.muted) }
        Spacer(Modifier.weight(1f))
        if (onCancel != null) TextButton(onClick = onCancel) { Text(tr("Cancel"), color = p.text) }
        TextButton(enabled = key.isNotBlank() && !saving, onClick = {
            saving = true
            scope.launch { if (save(key.trim())) key = ""; saving = false }
        }) { Text(tr("Save"), color = p.okText) }
    }
}

/** Where the owner makes a Composio API key: botdot makes no Composio account of its own. */
private const val COMPOSIO_KEYS = dev.botdot.app.data.Apps.COMPOSIO_KEYS

/**
 * The owner's own MCP servers (ADR 266): the ones added, each with the bots that have it and Remove. Nothing when this
 * botdot has none of it ([servers] null).
 */
private fun LazyListScope.serverItems(servers: List<CustomServer>?, bots: List<dev.botdot.app.data.Bot>, onBots: (CustomServer) -> Unit, onRemove: (CustomServer) -> Unit) {
    if (servers == null) return
    if (servers.isNotEmpty()) item { Text(tr("Your MCP servers"), color = LocalPaper.current.text, style = MaterialTheme.typography.titleMedium, modifier = Modifier.padding(top = Space.s12)) }
    items(servers, key = { "s:${it.id}" }) { s ->
        val p = LocalPaper.current
        Row(Modifier.fillMaxWidth().raised(Radius.card).padding(Space.s12), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text(s.name, color = p.text, style = MaterialTheme.typography.titleMedium)
                Text(s.url, color = p.muted, fontSize = Type.s12, maxLines = 2)
                Text(dev.botdot.app.data.Apps.serverLine(s, bots), color = p.muted, fontSize = Type.s12)
            }
            TextButton(onClick = { onBots(s) }) { Text(tr("Bots…"), color = p.text) }
            TextButton(onClick = { onRemove(s) }) { Text(tr("Remove"), color = p.err) }
        }
    }
}

/**
 * "Add by address": a row whose [form] opens under it, filled in with a server the Chief proposed ([ServerForm], shared with
 * the iPhone). [add] sends it, and empties it once botdot kept it.
 */
private fun LazyListScope.serverForm(form: ServerForm, adding: Boolean, onForm: (ServerForm) -> Unit, add: () -> Unit) {
    item(key = if (form.onTop) "server-form-top" else "server-form") { // two keys: the list does not follow the form to its end once it is added
        val p = LocalPaper.current
        Row(Modifier.fillMaxWidth().clickable { onForm(form.toggled()) }.padding(vertical = Space.s12, horizontal = Space.s4), verticalAlignment = Alignment.CenterVertically) {
            Text(tr("Add by address"), color = p.text, style = MaterialTheme.typography.bodyLarge, modifier = Modifier.weight(1f))
            Text(if (form.open) "−" else "+", color = p.muted, style = MaterialTheme.typography.titleMedium)
        }
        if (form.open) Column(verticalArrangement = Arrangement.spacedBy(Space.s8)) {
            if (form.suggested) Text(tr("Your Chief of Staff suggested this one. Check the address, add its key if it needs one, then press Add."), color = p.muted, style = MaterialTheme.typography.bodySmall)
            Field(form.name, { onForm(form.withName(it)) }, placeholder = { Text(tr("Name, e.g. Linear")) }, singleLine = true, modifier = Modifier.fillMaxWidth())
            Field(form.url, { onForm(form.withUrl(it)) }, placeholder = { Text("https://…/mcp") }, singleLine = true, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri), modifier = Modifier.fillMaxWidth())
            Field(form.key, { onForm(form.withKey(it)) }, placeholder = { Text(tr("Key, if it needs one")) }, singleLine = true, visualTransformation = PasswordVisualTransformation(),
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password), modifier = Modifier.fillMaxWidth())
            Row {
                Spacer(Modifier.weight(1f))
                TextButton(enabled = form.canAdd && !adding, onClick = add) { Text(tr("Add"), color = p.okText) }
            }
        }
    }
}

/** Connectors: your apps through Composio. Connecting opens the app's sign-in in the phone's browser. [opened]: the card whose Open Apps opened it. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ConnectorsScreen(app: BotDotApp, opened: String? = null, onBack: () -> Unit) {
    val p = LocalPaper.current
    val api by app.api.collectAsState()
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    val snack = remember { SnackbarHostState() }
    fun tell(msg: String) { scope.launch { snack.showSnackbar(msg) } }
    var info by remember { mutableStateOf<ConnectorsInfo?>(null) }
    // Every bot has every connected app unless the owner took it away (ADR 231): "all bots" when none is without it.
    val botsNow by app.store.bots.value.collectAsState()
    var query by remember { mutableStateOf("") }
    var found by remember { mutableStateOf<List<CatalogApp>>(emptyList()) }
    var askRemove by remember { mutableStateOf<String?>(null) }
    var askRemoveKey by remember { mutableStateOf(false) }
    var replacing by remember { mutableStateOf(false) }

    // What every bot may do without asking ("Always allow" for all bots on a card, ADR 201), each with Revoke.
    var everyBot by remember { mutableStateOf<List<AlwaysAllowed>>(emptyList()) }
    // The owner's own MCP servers (ADR 266), drawn also without a Composio key; null on a botdot that has none of it.
    var servers by remember { mutableStateOf<List<CustomServer>?>(null) }
    var askRemoveServer by remember { mutableStateOf<CustomServer?>(null) }
    var serverBots by remember { mutableStateOf<CustomServer?>(null) }
    suspend fun load() {
        runCatching { api?.connectors() }.onSuccess { info = it }.onError { tell(it.message ?: tr("Couldn't load")) }
        // A list that can't be read is told, as the sections above tell theirs, and the servers drawn before stay.
        if (dev.botdot.app.data.Apps.CUSTOM_SERVERS in app.store.version.value.value?.features.orEmpty()) runCatching { api?.customServers() }.onSuccess { servers = it }.onError { tell(it.message ?: tr("Couldn't load")) }
        else servers = null
        if ("every-bot-always" in app.store.version.value.value?.features.orEmpty()) runCatching { api?.everyBotGrants() }.onSuccess { everyBot = it.orEmpty() }
    }
    // The form that adds one, filled in with the server the Chief proposed on a card; what the owner typed stays.
    val needs by app.store.needs.value.collectAsState()
    var form by remember { mutableStateOf(ServerForm()) }
    var adding by remember { mutableStateOf(false) }
    val proposal = ServerProposal.waiting(needs?.asks, servers, opened)
    LaunchedEffect(proposal) { form = form.offered(proposal) }
    fun addServer() {
        adding = true
        val sent = form
        scope.launch {
            runCatching { sent.add(api!!, app.store, servers) }.onSuccess {
                servers = it
                form = form.added(sent, ServerProposal.waiting(app.store.needs.value.value?.asks, it, opened))
                tell(tr("Added"))
                load()
            }.onError { tell(it.message ?: tr("Couldn't add")) }
            adding = false
        }
    }
    suspend fun saveKey(key: String): Boolean = runCatching { api!!.setComposioKey(key) }
        .onSuccess { replacing = false; found = emptyList(); tell(tr("Saved")); load() }.onError { tell(it.message ?: tr("Couldn't save")) }.isSuccess
    LaunchedEffect(api) { load() }
    // Back from signing in to an app in the browser: show the new connection.
    val owner = LocalLifecycleOwner.current
    DisposableEffect(owner) {
        val obs = LifecycleEventObserver { _, e -> if (e == Lifecycle.Event.ON_RESUME) scope.launch { load() } }
        owner.lifecycle.addObserver(obs)
        onDispose { owner.lifecycle.removeObserver(obs) }
    }
    fun search() = scope.launch { runCatching { api!!.catalog(query) }.onSuccess { found = it.items.take(dev.botdot.app.data.Apps.FOUND) }.onError { tell(it.message ?: tr("Couldn't search")) } }
    fun connect(slug: String, another: Boolean = false) = scope.launch {
        runCatching { api!!.connectApp(slug, another) }.onSuccess { link ->
            if (link.noAuth) { tell(tr("Connected")); load() }
            else link.redirectUrl?.let { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(it))) }
        }.onError { tell(it.message ?: tr("Couldn't connect")) }
    }

    Scaffold(
        containerColor = p.bg,
        snackbarHost = { BotSnackbarHost(snack) },
        topBar = { TopAppBar(navigationIcon = { BackButton(onBack) }, colors = TopAppBarDefaults.topAppBarColors(containerColor = p.bg), title = { Text("🔌 " + tr("Connectors"), style = MaterialTheme.typography.titleMedium) }) },
    ) { pad ->
        val i = info ?: return@Scaffold
        LazyColumn(Modifier.padding(pad).fillMaxSize(), contentPadding = PaddingValues(Space.s16), verticalArrangement = Arrangement.spacedBy(Space.s8)) {
            if (servers != null && form.onTop) serverForm(form, adding, { form = it }, ::addServer)
            val title = dev.botdot.app.data.Apps.keyTitle(i)
            if (title != null) {
                // No key yet, or Composio refuses it (#409): botdot makes no Composio account, so the owner pastes one.
                item { Section(title) { ComposioKeyField({ saveKey(it) }) { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(COMPOSIO_KEYS))) } } }
                serverItems(servers, botsNow.orEmpty(), { serverBots = it }, { askRemoveServer = it })
                if (servers != null && !form.onTop) serverForm(form, adding, { form = it }, ::addServer)
                return@LazyColumn
            }
            item {
                Field(query, { query = it }, placeholder = { Text(tr("Find an app: Gmail, Notion, Slack…")) }, singleLine = true,
                    leadingIcon = { Icon(Icons.Filled.Search, contentDescription = null) },
                    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search), keyboardActions = KeyboardActions(onSearch = { search() }),
                    modifier = Modifier.fillMaxWidth().padding(top = Space.s12))
            }
            items(found, key = { "f:${it.slug}" }) { a ->
                Row(Modifier.fillMaxWidth().clickable { connect(a.slug) }.padding(vertical = Space.s12, horizontal = Space.s4), verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text(a.name.ifBlank { a.slug }, color = p.text, style = MaterialTheme.typography.bodyLarge)
                        if (!a.description.isNullOrBlank()) Text(a.description!!, color = p.muted, style = MaterialTheme.typography.bodySmall, maxLines = 2)
                    }
                    Text(tr("Connect"), color = p.okText, style = MaterialTheme.typography.labelMedium)
                }
            }
            // The key, always at the top: replaced or removed here (#440).
            item {
                // The machine's key (ADR 206): set for every account here; changed only with Advanced on.
                val adv by dev.botdot.app.data.Advanced.on.collectAsState()
                if (replacing) Section(null) { ComposioKeyField({ saveKey(it) }, onCancel = { replacing = false }) { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(COMPOSIO_KEYS))) } }
                else Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(dev.botdot.app.data.Apps.keyLine(i), color = p.text, modifier = Modifier.weight(1f))
                    if (dev.botdot.app.data.Apps.keyChanges(i, adv)) {
                        TextButton(onClick = { replacing = true }) { Text(tr("Replace"), color = p.text) }
                        TextButton(onClick = { askRemoveKey = true }) { Text(tr("Remove"), color = p.err) }
                    }
                }
            }
            if (!i.error.isNullOrBlank()) item { Text(i.error!!, color = p.err) }
            if (i.connections.isNotEmpty() || i.reconnect.isNotEmpty()) item { Text(tr("Connected"), color = p.text, style = MaterialTheme.typography.titleMedium) }
            items(i.reconnect, key = { "r:${it.slug}" }) { a ->
                Row(Modifier.fillMaxWidth().raised(Radius.card).padding(Space.s12), verticalAlignment = Alignment.CenterVertically) {
                    Text(a.name.ifBlank { a.slug }, color = p.text, style = MaterialTheme.typography.titleMedium, modifier = Modifier.weight(1f))
                    TextButton(onClick = { connect(a.slug) }) { Text(tr("Connect again"), color = p.okText) }
                    TextButton(onClick = { scope.launch { runCatching { api!!.forgetReconnect(a.slug) }.onError { tell(it.message ?: tr("Couldn't remove")) }; load() } }) { Text(tr("Remove"), color = p.muted) }
                }
            }
            items(i.connections, key = { it.id }) { c ->
                Row(Modifier.fillMaxWidth().raised(Radius.card).padding(Space.s12), verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text(c.app?.name ?: c.toolkit, color = p.text, style = MaterialTheme.typography.titleMedium)
                        // Which account it is (ADR 174).
                        c.label?.let { Text(it, color = p.text, style = MaterialTheme.typography.bodyMedium) }
                        Text(dev.botdot.app.data.Apps.line(c, botsNow.orEmpty()),
                            color = if (dev.botdot.app.data.Apps.warns(c)) p.warnText else p.muted, fontSize = Type.s12)
                    }
                    // The app's newest working account adds another.
                    if (dev.botdot.app.data.Apps.addsAccount(c, i.connections)) {
                        TextButton(onClick = { connect(c.toolkit, another = true) }) { Text(tr("Add account"), color = p.okText) }
                    }
                    TextButton(onClick = { askRemove = c.id }) { Text(tr("Remove"), color = p.err) }
                }
            }
            if (everyBot.isNotEmpty()) {
                item { Text(tr("Always allowed for all bots"), color = p.text, style = MaterialTheme.typography.titleMedium, modifier = Modifier.padding(top = Space.s12)) }
                items(everyBot, key = { "e:${it.action}" }) { g ->
                    Row(Modifier.fillMaxWidth().raised(Radius.card).padding(Space.s12), verticalAlignment = Alignment.CenterVertically) {
                        Text(g.label.ifBlank { g.action }, color = p.text, modifier = Modifier.weight(1f))
                        TextButton(onClick = { scope.launch { runCatching { api!!.revokeEveryBotGrant(g.action) }.onSuccess { everyBot = it; tell(tr("Revoked")) }.onError { tell(it.message ?: tr("Couldn't revoke")) } } }) { Text(tr("Revoke"), color = p.text) }
                    }
                }
            }
            serverItems(servers, botsNow.orEmpty(), { serverBots = it }, { askRemoveServer = it })
            if (servers != null && !form.onTop) serverForm(form, adding, { form = it }, ::addServer)
        }
    }

    askRemoveServer?.let { s ->
        AlertDialog(
            onDismissRequest = { askRemoveServer = null },
            title = { Text(tr("Remove {name}?", "name" to s.name)) },
            text = { Text(tr("Bots and your Chief of Staff lose its tools.")) },
            confirmButton = { TextButton(onClick = { askRemoveServer = null; scope.launch { runCatching { api!!.removeCustomServer(s.id) }.onSuccess { tell(tr("Removed")) }.onError { tell(it.message ?: tr("Couldn't remove")) }; load() } }) { Text(tr("Remove"), color = p.err) } },
            dismissButton = { TextButton(onClick = { askRemoveServer = null }) { Text(tr("Keep"), color = p.text) } },
        )
    }
    serverBots?.let { s ->
        var picked by remember(s.id) { mutableStateOf(s.usedBy.toSet()) }
        AlertDialog(
            onDismissRequest = { serverBots = null },
            title = { Text(tr("Bots that have {name}", "name" to s.name)) },
            text = {
                Column {
                    botsNow.orEmpty().forEach { b ->
                        Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth().clickable { picked = if (b.id in picked) picked - b.id else picked + b.id }) {
                            Checkbox(b.id in picked, { picked = if (it) picked + b.id else picked - b.id }, colors = CheckboxDefaults.colors(checkedColor = p.ink, checkmarkColor = p.inkText))
                            Text(b.name, color = p.text)
                        }
                    }
                }
            },
            confirmButton = { TextButton(onClick = { serverBots = null; scope.launch { runCatching { api!!.setCustomServerBots(s.id, picked.toList()) }.onSuccess { tell(tr("Saved")) }.onError { tell(it.message ?: tr("Couldn't save")) }; load() } }) { Text(tr("Save"), color = p.okText) } },
            dismissButton = { TextButton(onClick = { serverBots = null }) { Text(tr("Cancel"), color = p.text) } },
        )
    }
    if (askRemoveKey) AlertDialog(
        onDismissRequest = { askRemoveKey = false },
        title = { Text(tr("Remove your Composio key?")) },
        text = { Text(tr("Apps stop working until you add another.")) },
        confirmButton = { TextButton(onClick = { askRemoveKey = false; scope.launch { runCatching { api!!.removeComposioKey() }.onSuccess { found = emptyList(); tell(tr("Removed")) }.onError { tell(it.message ?: tr("Couldn't remove")) }; load() } }) { Text(tr("Remove"), color = p.err) } },
        dismissButton = { TextButton(onClick = { askRemoveKey = false }) { Text(tr("Keep"), color = p.text) } },
    )
    askRemove?.let { id ->
        AlertDialog(
            onDismissRequest = { askRemove = null },
            title = { Text(tr("Remove this app?")) },
            text = { Text(tr("Bots lose access to it, unless you connect it again.")) },
            confirmButton = { TextButton(onClick = { askRemove = null; scope.launch { runCatching { api!!.disconnect(id) }.onSuccess { tell(it ?: tr("Removed")) }.onError { tell(it.message ?: tr("Couldn't remove")) }; load() } }) { Text(tr("Remove"), color = p.err) } },
            dismissButton = { TextButton(onClick = { askRemove = null }) { Text(tr("Keep"), color = p.text) } },
        )
    }
}
