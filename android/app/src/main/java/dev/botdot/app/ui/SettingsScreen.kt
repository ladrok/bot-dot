package dev.botdot.app.ui

import dev.botdot.app.data.ModelKeyConnection
import dev.botdot.app.data.without
import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.widthIn
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material3.Icon
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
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
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.core.app.NotificationManagerCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import dev.botdot.app.BotDotApp
import dev.botdot.app.BuildConfig
import dev.botdot.app.data.AppSettings
import dev.botdot.app.data.AppSettingsRules
import dev.botdot.app.data.Bot
import dev.botdot.app.data.Option
import dev.botdot.app.data.OwnPcRules
import dev.botdot.app.data.ProviderModel
import dev.botdot.app.data.SettingsInfo
import dev.botdot.app.data.SetupInfo
import dev.botdot.app.data.claudeCouldNotTell
import dev.botdot.app.data.I18n
import dev.botdot.app.data.tr
import dev.botdot.app.data.trn
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch

/**
 * Settings: default model and reasoning, Claude's sign-in, backups, and where to go next. The Chief's model is on its own settings screen.
 * The admin installs a new version of botdot for every account (ADR 028); behind a front door that says so, the owner chooses
 * when this account switches to it (Updates, ADR 053). A newer app shows as a line on the home screen.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SettingsScreen(
    app: BotDotApp,
    onSkills: () -> Unit, onConnectors: () -> Unit, onVault: () -> Unit, onPages: () -> Unit, onStorage: () -> Unit = {},
    onChangeServer: () -> Unit, onBattery: () -> Unit, onBotSettings: (String) -> Unit, showModel: Boolean = false, onBack: () -> Unit,
) {
    val p = LocalPaper.current
    val api by app.api.collectAsState()
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    val snack = remember { SnackbarHostState() }
    fun tell(msg: String) { scope.launch { snack.showSnackbar(msg) } }

    var info by remember { mutableStateOf(SettingsInfo()) }
    var edit by remember { mutableStateOf(AppSettings()) }
    var setup by remember { mutableStateOf<SetupInfo?>(null) }
    var server by remember { mutableStateOf<dev.botdot.app.data.VersionInfo?>(null) }
    var backups by remember { mutableStateOf<dev.botdot.app.data.BackupInfo?>(null) }
    var boatSizes by remember { mutableStateOf<dev.botdot.app.data.BoatSizes?>(null) } // only while boat.dev is set up (#539)
    var computerPlace by remember { mutableStateOf<dev.botdot.app.data.ComputerPlace?>(null) } // where the account's computer is (#579)
    var askPlace by remember { mutableStateOf<String?>(null) } // the place a switch asks about first
    var ownPc by remember { mutableStateOf<dev.botdot.app.data.OwnPc?>(null) } // the account's own PC, never its key (ADR 330, #2127)
    var boatKey by remember { mutableStateOf<dev.botdot.app.data.BoatKey?>(null) } // the account's own boat.dev key, never the key (ADR 263)
    var boatKeyText by remember { mutableStateOf("") }
    var boatKeyBusy by remember { mutableStateOf(false) }
    var confirmRemoveBoatKey by remember { mutableStateOf(false) }
    val botsNow by app.store.bots.value.collectAsState()
    var preparing by remember { mutableStateOf(false) }
    var pass1 by remember { mutableStateOf("") }
    var pass2 by remember { mutableStateOf("") }
    var update by remember { mutableStateOf<dev.botdot.app.data.OwnUpdate?>(null) }
    var updateNotes by remember { mutableStateOf<List<dev.botdot.app.data.WhatsNew.Entry>>(emptyList()) } // what a waiting version brings (#303)
    var confirmUpdateNow by remember { mutableStateOf(false) }
    var updatePolls by remember { mutableStateOf(0) } // a new look each time, also when the answer is the same
    // Notifications turned off for this app (or never allowed): say so, checked again whenever you come back.
    var notifyOn by remember { mutableStateOf(NotificationManagerCompat.from(context).areNotificationsEnabled()) }
    val owner = LocalLifecycleOwner.current
    DisposableEffect(owner) {
        val obs = LifecycleEventObserver { _, e -> if (e == Lifecycle.Event.ON_RESUME) notifyOn = NotificationManagerCompat.from(context).areNotificationsEnabled() }
        owner.lifecycle.addObserver(obs)
        onDispose { owner.lifecycle.removeObserver(obs) }
    }
    var loginUrl by remember { mutableStateOf<String?>(null) }
    var code by remember { mutableStateOf("") }
    var confirmLogout by remember { mutableStateOf<Int?>(null) } // how many bots are working, while asking
    var confirmSignOut by remember { mutableStateOf(false) } // "Sign out everywhere"
    var confirmSignOutHere by remember { mutableStateOf(false) } // "Sign out of this device" (#1591)
    var session by remember { mutableStateOf<kotlinx.serialization.json.JsonObject?>(null) } // what the front door says of it
    var confirmDelete by remember { mutableStateOf(false) } // "Delete account" (#1307)
    var deleteTyped by remember { mutableStateOf("") }
    var deleting by remember { mutableStateOf(false) }
    var keyOpen by remember { mutableStateOf(false) } // the box for an Anthropic API key (#35)
    var apiKey by remember { mutableStateOf("") }
    var confirmRemoveKey by remember { mutableStateOf(false) }
    var providerOpen by remember { mutableStateOf(false) } // the box for another model provider (ADR 255)
    // The provider to take away, asked first: its preset (ADR 267), "" for the one the account default runs on (an older server), null for none.
    var confirmRemoveProvider by remember { mutableStateOf<String?>(null) }

    // The account's own PC (ADR 330) and, while one is linked, where the account's computer is: asked again while its section is open.
    suspend fun reloadOwnPc() {
        val a = api ?: return
        val features = server?.features.orEmpty()
        if (dev.botdot.app.data.OwnPcRules.FEATURE !in features) return
        val pc = runCatching { a.ownPc() }.getOrNull() ?: return
        ownPc = pc
        if ((pc.linked || computerPlace?.ownPc == true) && "account-computer" in features) runCatching { a.computerPlace() }.getOrNull()?.let { computerPlace = it }
    }

    // All at once: over Tailscale, one after another would take a round trip each.
    suspend fun load() {
        val a = api ?: return
        coroutineScope {
            launch { runCatching { a.settings() }.onSuccess { info = it; edit = it.settings }.onError { tell(it.message ?: tr("Couldn't load")) } }
            launch { runCatching { a.setup() }.onSuccess { setup = it } }
            launch {
                runCatching { a.version() }.onSuccess { server = it; app.store.version.set(it) }
                if (server?.boat == true && server?.features?.contains("boat-size") == true) boatSizes = runCatching { a.boatSizes() }.getOrNull()
                if (dev.botdot.app.data.ComputerPlace.shows(server?.features, server?.boat)) computerPlace = runCatching { a.computerPlace() }.getOrNull()
                reloadOwnPc()
                // The account's own boat.dev key and what boat.dev says of it (ADR 263); shown with Advanced on.
                boatKey = if (dev.botdot.app.data.BoatKey.FEATURE in server?.features.orEmpty()) runCatching { a.boatKey() }.getOrNull() else null
                // Updates: only where the front door says this account chooses when it switches (ADR 053).
                session = runCatching { a.frontDoorSession() }.getOrNull()
                update = if (dev.botdot.app.data.OwnUpdate.on(server?.features, session)) runCatching { a.ownUpdate() }.getOrNull() else null
                // An older front door has no such route: no notes.
                updateNotes = if (update?.ready == true) runCatching { a.updateNotes() }.getOrDefault(emptyList()) else emptyList()
            }
            launch { runCatching { a.backups() }.onSuccess { backups = it } }
        }
    }
    LaunchedEffect(api) { load() }

    // Advanced (ADR 205): without it, the models and the proxy are left out.
    val adv = dev.botdot.app.data.Advanced.shows(server?.features, info.settings)
    LaunchedEffect(server, info) { if (server != null) dev.botdot.app.data.Advanced.take(server?.features, info.settings) }
    // Saved by itself (#636): the top says "Saved" for a moment, in place of a sentence.
    var savedAt by remember { mutableStateOf(0) }
    fun saved() { savedAt++ }
    // Model and reasoning save as they are picked; one that doesn't save goes back to what was.
    fun saveModel(next: AppSettings) {
        edit = next
        scope.launch { runCatching { api!!.saveSettings(next) }.onSuccess { info = it; edit = it.settings; saved() }.onError { edit = info.settings; tell(it.message ?: tr("Couldn't save")) } }
    }

    @Composable
    fun BoatKeyControls() {
        val k = boatKey ?: return
        Fact(tr("boat.dev key"), k.stateLine)
        Field(boatKeyText, { boatKeyText = it.trim() }, label = { Text(if (k.set) tr("New boat.dev key") else tr("boat.dev key")) }, singleLine = true, visualTransformation = PasswordVisualTransformation(),
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password, autoCorrectEnabled = false), modifier = Modifier.fillMaxWidth())
        Row(horizontalArrangement = Arrangement.spacedBy(Space.s12)) {
            Button(onClick = {
                val key = boatKeyText
                boatKeyBusy = true
                scope.launch {
                    // boat.dev checks it first; why it was refused comes back in the error.
                    runCatching { api!!.setBoatKey(key) }.onSuccess { boatKeyText = ""; tell(tr("Saved")) }.onError { tell(it.message ?: tr("Couldn't save")) }
                    boatKeyBusy = false
                    load()
                    app.store.bots.refresh()
                }
            }, enabled = boatKeyText.isNotBlank() && !boatKeyBusy, colors = ButtonDefaults.buttonColors(containerColor = p.ink, contentColor = p.inkText)) { Text(tr("Save")) }
            if (k.set) TextButton(onClick = { confirmRemoveBoatKey = true }) { Text(tr("Remove"), color = p.text) }
        }
        if (!k.set) Hint(tr("With your own key boat.dev bills you directly for the Boat PC, and you choose where the account's computer is."))
    }

    @Composable
    fun ClaudeSettings() {
        val s = setup ?: return
        val connected = api ?: return
        val c = s.claude
        val keys = c.knowsKeys && server?.features?.contains("claude-api-key") == true
        val providers = c.knowsKeys && server?.features?.contains("llm-provider") == true
        val canManageProviders = c.installed && providers && (s.providers.isNotEmpty() || c.savedProviders.isNotEmpty())
        val signingIn = loginUrl != null
        val signedIn = c.subscription ?: if (c.using == "provider" || c.claudeOnKey) null else c.loggedIn
        val problem = claudeCouldNotTell(c)
        fun keyChange(said: String, call: suspend () -> dev.botdot.app.data.ClaudeStatus?) {
            scope.launch {
                runCatching { call() }.onSuccess {
                    tell(claudeCouldNotTell(it) ?: said)
                    keyOpen = false
                    apiKey = ""
                    providerOpen = false
                }.onError { tell(it.message ?: tr("Couldn't change it")) }
                load()
            }
        }
        val signIn = {
            scope.launch { runCatching { connected.claudeLogin() }.onSuccess { loginUrl = it.url }.onError { tell(it.message ?: tr("Couldn't start")) } }
            Unit
        }
        FoldSection("Claude", startOpen = showModel && !canManageProviders) {
            Column(Modifier.padding(start = Space.s16)) {
                Fact(tr("Subscription"), if (!c.installed || problem != null || signedIn == null) "" else if (signedIn) tr("Connected") else tr("Not connected"))
                if (signingIn) {
                    // Open the page, sign in and allow access, then paste the code it shows.
                    SecondaryButton(onClick = { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(loginUrl))) }) { Text(tr("Open the sign-in page"), color = p.text) }
                    Field(code, { code = it.trim() }, label = { Text(tr("Code")) }, singleLine = true,
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Ascii, autoCorrectEnabled = false), modifier = Modifier.fillMaxWidth())
                    Row(horizontalArrangement = Arrangement.spacedBy(Space.s12)) {
                        Button(onClick = {
                            scope.launch {
                                runCatching { connected.claudeCode(code) }.onSuccess { tell(claudeCouldNotTell(it) ?: tr("Signed in to Claude")) }.onError { tell(it.message ?: tr("That code didn't work")) }
                                loginUrl = null; code = ""; load()
                            }
                        }, enabled = code.isNotBlank(), colors = ButtonDefaults.buttonColors(containerColor = p.ink, contentColor = p.inkText)) { Text(tr("Sign in")) }
                        TextButton(onClick = { loginUrl = null; code = "" }) { Text(tr("Cancel"), color = p.text) }
                    }
                } else {
                    if (!c.installed) Hint(tr("Claude Code isn't installed on this machine."))
                    else if (problem != null || signedIn == false) {
                        problem?.let { Hint(it) }
                        SecondaryButton(onClick = signIn) { Text(tr("Sign in to Claude"), color = p.text) }
                    } else if (signedIn == null) Hint(tr("Connection needs a check"))
                    else {
                        if (c.fromEnv) Hint(tr("Signed in with a token from the server's settings."))
                        else c.email?.let { Hint(tr("Signed in with {email}.", "email" to it)) }
                        if (c.claudeOnKey || (!c.mixed && c.onProvider)) {
                            TextButton(onClick = { keyChange(tr("Bots now run on your Claude subscription")) { connected.claudeUse("subscription") } }) {
                                Text(tr("Use the subscription instead"), color = p.text)
                            }
                        } else if (!c.fromEnv) {
                            Row {
                                TextButton(onClick = signIn) { Text(tr("Use another account"), color = p.text) }
                                // Ask with a fresh count of what's running, since signing out stops it.
                                TextButton(onClick = { scope.launch { confirmLogout = runCatching { connected.setup().running }.getOrDefault(0) } }) {
                                    Text(tr("Sign out"), color = p.text)
                                }
                            }
                        }
                    }
                }
                if (keys && c.installed) FoldSection(tr("Anthropic API key"), c.apiKey ?: tr("Not connected")) {
                    if (keyOpen && !signingIn) {
                        Field(apiKey, { apiKey = it.trim() }, label = { Text(tr("Anthropic API key")) }, singleLine = true, visualTransformation = PasswordVisualTransformation(),
                            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password, autoCorrectEnabled = false), modifier = Modifier.fillMaxWidth())
                        Row(horizontalArrangement = Arrangement.spacedBy(Space.s12)) {
                            Button(onClick = { val key = apiKey; keyChange(tr("Saved. Bots now run on your API key")) { connected.claudeSaveKey(key) } }, enabled = apiKey.isNotBlank(),
                                colors = ButtonDefaults.buttonColors(containerColor = p.ink, contentColor = p.inkText)) { Text(tr("Save")) }
                            TextButton(onClick = { keyOpen = false; apiKey = "" }) { Text(tr("Cancel"), color = p.text) }
                        }
                    } else if (!signingIn && !providerOpen) {
                        if (c.claudeOnKey) {
                            Hint(tr("Claude runs on your Anthropic API key {key}.", "key" to c.apiKey.orEmpty()))
                            TextButton(onClick = { confirmRemoveKey = true }) { Text(tr("Remove the key"), color = p.text) }
                        } else KeyOffer(c.apiKey != null, onUse = { keyChange(tr("Bots now run on your API key")) { connected.claudeUse("api-key") } },
                            onNew = { keyOpen = true; providerOpen = false })
                    }
                }
            }
        }
    }

    @Composable
    fun ProviderSettings() {
        val s = setup ?: return
        val connected = api ?: return
        val c = s.claude
        val savedProviders = c.savedProviders
        if (!c.installed || !c.knowsKeys || server?.features?.contains("llm-provider") != true || (s.providers.isEmpty() && savedProviders.isEmpty())) return
        val openProvider = { providerOpen = true; keyOpen = false; apiKey = "" }
        FoldSection(tr("Providers"), savedProviders.joinToString(", ") { it.name }, startOpen = showModel) {
            if (loginUrl != null || keyOpen) return@FoldSection
            if (providerOpen) {
                ProviderSetupForm(
                    connected, s, server?.features?.contains("provider-model-catalog") == true,
                    onCancel = { providerOpen = false },
                    onSaved = { status ->
                        tell(claudeCouldNotTell(status) ?: if (c.mixed) tr("Connected. Its models are in the Model list.") else tr("Saved. Bots now run on it"))
                        providerOpen = false
                        scope.launch { load() }
                    },
                )
            } else if (c.mixed) {
                savedProviders.forEach { saved ->
                    TextButton(onClick = { confirmRemoveProvider = saved.preset }) { Text(tr("Remove {name}", "name" to saved.name), color = p.text) }
                }
                if (s.providers.isNotEmpty()) TextButton(onClick = openProvider) {
                    Text(if (savedProviders.isEmpty()) tr("Connect a provider") else tr("Connect another provider"), color = p.text)
                }
            } else if (c.onProvider) {
                Row {
                    TextButton(onClick = openProvider) { Text(tr("Change provider"), color = p.text) }
                    TextButton(onClick = { confirmRemoveProvider = "" }) { Text(tr("Remove the provider"), color = p.text) }
                }
            } else ProviderOffer(c.provider?.name, onUse = {
                scope.launch {
                    runCatching { connected.claudeUse("provider") }
                        .onSuccess { tell(claudeCouldNotTell(it) ?: tr("Bots now run on {name}", "name" to c.provider?.name.orEmpty())) }
                        .onError { tell(it.message ?: tr("Couldn't change it")) }
                    load()
                }
            }, onNew = openProvider)
        }
    }

    Scaffold(
        containerColor = p.bg,
        snackbarHost = { BotSnackbarHost(snack) },
        topBar = { TopAppBar(navigationIcon = { BackButton(onBack) }, colors = TopAppBarDefaults.topAppBarColors(containerColor = p.bg), title = { Text(tr("Settings"), style = MaterialTheme.typography.titleMedium) },
            actions = { SavedMark(savedAt) }) },
    ) { pad ->
        // One flat list (#636): a row per setting, its value and a chevron, and no helper text. Each row that holds
        // more opens under itself, closed whenever Settings opens.
        Column(Modifier.padding(pad).fillMaxSize().imePadding().verticalScroll(rememberScrollState()).padding(horizontal = Space.s16, vertical = Space.s8)) {
            Link(tr("Skills"), onClick = onSkills)
            if (dev.botdot.app.data.Pages.showsAll(server?.features)) Link(tr("Pages"), onClick = onPages) // every bot's pages (#361)
            Link(tr("Connectors"), onClick = onConnectors)
            Link(tr("Passwords"), onClick = onVault)
            if (dev.botdot.app.data.Storage.shows(server?.features)) Link(tr("Storage"), onClick = onStorage) // what the account's files take on the disk
            Spacer(Modifier.height(Space.s16))

            val modelValue = if (adv || showModel) info.summary(edit.defaultModel, edit.defaultEffort) else null
            FoldSection(tr("Models"), modelValue, startOpen = showModel) {
                if (adv || showModel) {
                    val modelApi = api
                    val discovers = server?.features?.contains("provider-model-catalog") == true
                    var modelStatus by remember { mutableStateOf("") }
                    var checkingModels by remember { mutableStateOf(false) }
                    suspend fun refreshModels() {
                        if (modelApi == null || checkingModels) return
                        checkingModels = true
                        modelStatus = tr("Loading models…")
                        try {
                            info = if (discovers) modelApi.discoverModels() else modelApi.refreshModels()
                            modelStatus = info.catalog?.error.orEmpty()
                        } catch (e: CancellationException) {
                            throw e
                        } catch (e: Exception) {
                            modelStatus = e.message ?: tr("Couldn't load")
                        } finally {
                            checkingModels = false
                        }
                    }
                    LaunchedEffect(modelApi, discovers, setup?.claude?.provider, setup?.claude?.providers, info.provider?.main, info.providers?.map { it.preset }, info.catalog?.source) {
                        if (discovers && (info.provider != null || info.providers?.isNotEmpty() == true || info.catalog?.source == "anthropic-key")) refreshModels()
                    }
                    ModelSelections(info.copy(settings = edit), server?.features, botsNow.orEmpty(),
                        refreshing = checkingModels, status = modelStatus,
                        onRefresh = if (modelApi != null) ({ scope.launch { refreshModels() } }) else null,
                        onSave = ::saveModel, onBotSettings = onBotSettings)
                }

                ClaudeSettings()

                val modelApi = api
                val plan = setup?.chatgpt
                val projectKey = setup?.openaiProjectKey
                if (modelApi != null && (plan != null || projectKey != null)) {
                    FoldSection("ChatGPT") {
                        Column(Modifier.padding(start = Space.s16)) {
                            if (plan != null) {
                                val status = when {
                                    plan.connections.any { it.status == "ready" } -> tr("Connected")
                                    plan.connections.isEmpty() -> tr("Not connected")
                                    else -> ""
                                }
                                Fact(tr("Subscription"), status)
                                ChatgptControls(modelApi, plan, onChanged = { scope.launch { load() } })
                            }
                            if (projectKey != null) FoldSection(tr("OpenAI project key"), projectKey.label) {
                                ModelApiKeyControls(modelApi, ModelKeyConnection.OpenAI, projectKey) { updated ->
                                    setup = setup?.copy(openaiProjectKey = updated)
                                    runCatching { modelApi.settings() }.onSuccess { info = it; edit = it.settings }
                                }
                            }
                        }
                    }
                }

                val mistralKey = setup?.mistralApiKey
                if (modelApi != null && mistralKey != null) FoldSection("Mistral", mistralKey.label) {
                    ModelApiKeyControls(modelApi, ModelKeyConnection.Mistral, mistralKey) { updated ->
                        setup = setup?.copy(mistralApiKey = updated)
                        runCatching { modelApi.settings() }.onSuccess { info = it; edit = it.settings }
                    }
                }

                val googleSignIn = setup?.agyGoogle
                if (modelApi != null && googleSignIn != null) FoldSection("Google", googleSignIn.label) {
                    GoogleSignInControls(modelApi, googleSignIn) { updated ->
                        setup = setup?.copy(agyGoogle = updated)
                        runCatching { modelApi.settings() }.onSuccess { info = it; edit = it.settings }
                    }
                }

                ProviderSettings()

                val responses = setup?.customResponses
                if (modelApi != null && responses != null) {
                    val allowsCustomChat = CUSTOM_CHAT_COMPLETIONS in server?.features.orEmpty()
                    FoldSection(customConnectionsTitle(allowsCustomChat)) {
                        CustomResponsesControls(modelApi, responses, allowsCustomChat) { updated ->
                            setup = setup?.copy(customResponses = updated)
                            runCatching { modelApi.settings() }.onSuccess { info = it; edit = it.settings }
                        }
                    }
                }

                if (modelApi != null && dev.botdot.app.data.Voice.offered(server?.features)) VoiceSection(modelApi, app.voice, ::tell, ::saved)
            }

            // The account's proxies (ADR 171): the one the bots use, each with its test.
            val proxyApi = api
            if (adv && proxyApi != null && dev.botdot.app.data.Proxies.shows(server?.features)) ProxySection(proxyApi, ::tell, ::saved)

            // The appearance of the app on this device (#1867): System, Light or Dark, kept here and not in the account, drawn at once.
            Choice(tr("Appearance"), app.appearance.current.id, listOf("system" to tr("System"), "light" to tr("Light"), "dark" to tr("Dark"))) { to ->
                app.appearance.choose(dev.botdot.app.data.Appearance.of(to))
                saved()
            }
            Rule()

            // The interface's language (#645): saved by itself, and every screen draws again in it at once.
            if (server?.features?.contains(I18n.FEATURE) == true) {
                Choice(tr("Language"), I18n.language, I18n.choices) { to ->
                    if (to == I18n.language) return@Choice
                    scope.launch { runCatching { api!!.setLanguage(to); I18n.sync(api!!, server?.features) }.onSuccess { saved() }.onError { tell(it.message ?: tr("Couldn't save")) } }
                }
                Rule()
            }

            // The account's own PC (ADR 330, #2127) is drawn with Advanced on, as the account's own boat.dev key is; "own" is a place
            // only where it is shown.
            val pcShown = dev.botdot.app.data.OwnPcRules.shows(server?.features, adv) && ownPc != null
            val shownPlace = if (pcShown) computerPlace else computerPlace?.takeUnless { it.place == "own" }
            // From the real place, not the one shown: with Advanced off an account on the own PC shows no boat.dev size.
            val sizeShown = boatSizes != null && (computerPlace == null || computerPlace?.place == "boat")
            // The account's own boat.dev key (ADR 263), with Advanced on: added, replaced or removed here, and while the account
            // pays with it the owner moves the account's computer and chooses its size, not the admin.
            if ((dev.botdot.app.data.BoatKey.shows(server?.features, adv) && boatKey != null) || pcShown) {
                val chooses = dev.botdot.app.data.ComputerPlace.byOwner(server?.features, shownPlace)
                FoldSection(tr("Computer"), shownPlace?.let { dev.botdot.app.data.ComputerPlace.name(it.place) }) {
                    if (dev.botdot.app.data.BoatKey.shows(server?.features, adv) && boatKey != null) BoatKeyControls()
                    val pcApi = api
                    if (pcShown && pcApi != null) ownPc?.let { pc ->
                        OwnPcControls(pcApi, pc, shownPlace, botsNow, server?.features, reload = { reloadOwnPc() }, tell = ::tell, saved = ::saved,
                            botsChanged = { scope.launch { app.store.bots.refresh() } }, askCopy = { to -> askPlace = to })
                    }
                    // Linked, the own PC's section has its own Where, with the PC among its choices.
                    shownPlace?.takeIf { chooses && !it.ownPc }?.let { c ->
                        Choice(tr("Where"), c.place, dev.botdot.app.data.ComputerPlace.options) { to ->
                            if (to == c.place) return@Choice
                            if (botsNow.orEmpty().any { it.computer == "linux" || it.computer == "boat" }) askPlace = to
                            else scope.launch { runCatching { api!!.setComputerPlace(to, false) }.onSuccess { computerPlace = it; saved() }.onError { tell(it.message ?: tr("Couldn't save")) } }
                        }
                    }
                    boatSizes?.takeIf { chooses && shownPlace?.place == "boat" }?.let { b ->
                        Choice(tr("Size"), b.size, b.offered) { size ->
                            scope.launch { runCatching { api!!.setBoatSize(size) }.onSuccess { boatSizes = it; saved() }.onError { tell(it.message ?: tr("Couldn't save")) } }
                        }
                    }
                }
            } else if (dev.botdot.app.data.BoatSizes.byAdmin(server?.features)) {
                if (sizeShown) Fact(tr("Computer"), listOfNotNull(tr("Boat PC"), boatSizes?.sizeName).joinToString(" · "))
            } else if (sizeShown || (shownPlace != null && !dev.botdot.app.data.ComputerPlace.byAdmin(server?.features))) FoldSection(tr("Computer"), shownPlace?.let { c -> dev.botdot.app.data.ComputerPlace.options.firstOrNull { it.first == c.place }?.second }) {
                // Only the admin moves it, on the admin page, on a server that says so (ADR 146): then it is the section's value alone.
                shownPlace?.takeUnless { dev.botdot.app.data.ComputerPlace.byAdmin(server?.features) }?.let { c ->
                    Choice(tr("Where"), c.place, dev.botdot.app.data.ComputerPlace.options) { to ->
                        if (to == c.place) return@Choice
                        // Every bot with a computer moves along: whether their files go too is asked first (#556).
                        if (botsNow.orEmpty().any { it.computer == "linux" || it.computer == "boat" }) askPlace = to
                        else scope.launch { runCatching { api!!.setComputerPlace(to, false) }.onSuccess { computerPlace = it; saved() }.onError { tell(it.message ?: tr("Couldn't save")) } }
                    }
                }
                boatSizes?.takeIf { computerPlace == null || computerPlace?.place == "boat" }?.let { b ->
                    // A new size reaches each machine when it starts next.
                    Choice(tr("Size"), b.size, b.offered) { size ->
                        scope.launch { runCatching { api!!.setBoatSize(size) }.onSuccess { boatSizes = it; saved() }.onError { tell(it.message ?: tr("Couldn't save")) } }
                    }
                }
            }

            // Usage (#301): only from a server that counts it; without Advanced (ADR 205) without tokens.
            val usageApi = api
            if (usageApi != null && dev.botdot.app.data.Usage.shows(server?.features)) UsageSection(usageApi)

            backups?.let { b ->
                FoldSection(tr("Backups"), backupValue(b, preparing)) {
                    val o = b.offsite
                    val lastGood = o?.lastSuccess
                    if (o?.state == "failed" && lastGood != null) Hint(tr("Last backup {ago}", "ago" to shortTime(lastGood)))
                    // A download of this account made now (ADR 158), with a passphrase chosen for it, to Downloads.
                    if (server?.features?.contains("backup-download") == true) {
                        Field(pass1, { pass1 = it }, placeholder = { Text(tr("Passphrase")) }, singleLine = true, visualTransformation = PasswordVisualTransformation(),
                            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password, autoCorrectEnabled = false), modifier = Modifier.fillMaxWidth())
                        Field(pass2, { pass2 = it }, placeholder = { Text(tr("Again")) }, singleLine = true, visualTransformation = PasswordVisualTransformation(),
                            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password, autoCorrectEnabled = false), modifier = Modifier.fillMaxWidth())
                        SecondaryButton(enabled = !preparing && !b.preparing && pass1.length >= b.minPassphrase, onClick = {
                            if (pass1 != pass2) { tell(tr("The two don't match")); return@SecondaryButton }
                            preparing = true
                            val phrase = pass1
                            scope.launch {
                                runCatching { api!!.backupDownload(phrase) }
                                    .onSuccess { asked ->
                                        pass1 = ""; pass2 = ""
                                        runCatching { dev.botdot.app.data.BackupDownload.start(context, api!!, asked) }
                                            .onSuccess { tell(tr("Downloading to Downloads")) }.onFailure { tell(it.message ?: tr("Couldn't download")) }
                                    }.onError { tell(it.message ?: tr("Couldn't download")) }
                                preparing = false
                            }
                        }) { Text(if (preparing || b.preparing) tr("Preparing…") else tr("Download"), color = p.text) }
                    }
                }
            }

            update?.let { u ->
                // With `when` (ADR 271): the owner's three-way choice. Without it, from an older front door: today's switch.
                FoldSection(tr("Updates"), u.value) {
                    if (u.chooses) Choice(tr("When"), u.updateWhen!!, dev.botdot.app.data.OwnUpdate.WHENS) { to ->
                        if (to == u.updateWhen) return@Choice
                        scope.launch { runCatching { api!!.setUpdateWhen(to) }.onSuccess { update = it; saved() }.onError { tell(it.message ?: tr("Couldn't change it")) } }
                    } else SwitchRow(tr("Update automatically"), checked = u.autoUpdate) { on ->
                        scope.launch { runCatching { api!!.setAutoUpdate(on) }.onSuccess { update = it; saved() }.onError { tell(it.message ?: tr("Couldn't change it")) } }
                    }
                    u.text().takeIf { it.isNotEmpty() }?.let { Hint(it) }
                    if (u.canUpdate) SecondaryButton(onClick = { confirmUpdateNow = true }) { Text(tr("Update now"), color = p.text) }
                    if (u.ready && updateNotes.isNotEmpty()) {
                        Text(dev.botdot.app.data.WhatsNew.TITLE, color = p.text, style = MaterialTheme.typography.titleSmall)
                        WhatsNewEntries(updateNotes, color = p.text)
                    }
                }
                // While it moves, the section follows it.
                if (u.moving) LaunchedEffect(u, updatePolls) { kotlinx.coroutines.delay(10_000); runCatching { api!!.ownUpdate() }.onSuccess { update = it }; updatePolls++ }
            }

            if (notifyOn) Link(tr("Notifications"), value = tr("On"), onClick = onBattery)
            else Link(tr("Notifications"), value = tr("Off")) {
                context.startActivity(Intent(android.provider.Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(android.provider.Settings.EXTRA_APP_PACKAGE, context.packageName))
            }

            // "Subscription" (ADR 234): a managed machine's billing page, which the fleet console names, in the browser.
            dev.botdot.app.data.Subscription.page(server?.features, session)?.let { page ->
                Link(tr("Subscription")) { runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(page))) } }
            }
            // "Feedback to the developers" (#1571, ADR 259): on a managed machine each owner answers for their own account.
            dev.botdot.app.data.Feedback.answer(server?.features, session)?.let { on ->
                SwitchRow(tr("Feedback to the developers"), checked = on) { now ->
                    scope.launch { runCatching { api!!.setFeedbackToDevelopers(now) }.onSuccess { session = runCatching { api!!.frontDoorSession() }.getOrNull() ?: session; saved() }.onError { tell(it.message ?: tr("Couldn't change it")) } }
                }
                Hint(tr("Your reports go to botdot's developers. Their text may be published without personal details; screenshots never are."))
            }
            // Behind a front door (ADR 028): "Sign out of this device" ends only this phone's session (#1591), and
            // "Sign out everywhere" every session of the account, this phone's too; either way the phone signs in
            // again with its passkey (the dialogs say so).
            if (server?.features?.contains("accounts") == true) {
                FoldSection(tr("Sign-ins")) {
                    Button(onClick = { confirmSignOutHere = true },
                        colors = ButtonDefaults.buttonColors(containerColor = p.ink, contentColor = p.inkText)) { Text(tr("Sign out of this device")) }
                    SecondaryButton(onClick = { confirmSignOut = true }) { Text(tr("Sign out everywhere"), color = p.text) }
                }
            }
            // "Delete account" (#1307): where the front door says this account may; the admin's own account is told why not.
            if (dev.botdot.app.data.AccountDeletion.on(server?.features, session)) {
                FoldSection(tr("Delete account")) {
                    SecondaryButton(onClick = { deleteTyped = ""; confirmDelete = true }) { Text(tr("Delete account…"), color = p.err) }
                }
            } else if (dev.botdot.app.data.AccountDeletion.page(server?.features, session) != null) {
                // A managed machine (#1312): the account is the machine, so the page of botdot.app says how.
                val deletePage = dev.botdot.app.data.AccountDeletion.page(server?.features, session)!!
                FoldSection(tr("Delete account")) {
                    Text(tr("Your account is deleted on botdot.app: the page says how."), color = p.muted)
                    SecondaryButton(onClick = { runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(deletePage))) } }) { Text(tr("Delete account…"), color = p.err) }
                }
            } else if (dev.botdot.app.data.AccountDeletion.adminNote(server?.features, session)) {
                FoldSection(tr("Delete account")) {
                    Text(tr("This is the admin's account of this machine, so it can't be deleted here. The machine is removed by its admin instead."), color = p.muted)
                }
            }
            // Advanced (ADR 205): saved by itself; every screen follows at once.
            if (server?.features?.contains(dev.botdot.app.data.Advanced.FEATURE) == true) {
                SwitchRow(tr("Advanced"), checked = adv) { on ->
                    scope.launch { runCatching { api!!.saveSettings(AppSettings(advanced = on)) }.onSuccess { info = it; edit = it.settings; saved() }.onError { tell(it.message ?: tr("Couldn't save")) } }
                }
            }
            // Version (#1610): which botdot runs, read-only, only while Advanced is on.
            versionRowLine(adv, server)?.let { VersionRow(it) }
            Link(tr("botdot's address"), value = api?.baseUrl?.let(AppSettingsRules::address), onClick = onChangeServer)
        }
    }

    confirmLogout?.let { running ->
        AlertDialog(
            onDismissRequest = { confirmLogout = null },
            title = { Text(tr("Sign out of Claude?")) },
            text = {
                Text(tr("Bots can't run until you sign in again.") + when (running) {
                    0 -> ""
                    else -> "\n\n" + trn(running, "A bot is working right now; it will be stopped.", "{n} bots are working right now; they will be stopped.")
                })
            },
            confirmButton = {
                TextButton(onClick = {
                    confirmLogout = null
                    scope.launch {
                        runCatching { api!!.claudeLogout() }.onSuccess { tell(tr("Signed out of Claude")) }.onError { tell(it.message ?: tr("Couldn't sign out")) }
                        load()
                    }
                }) { Text(tr("Sign out"), color = p.text) }
            },
            dismissButton = { TextButton(onClick = { confirmLogout = null }) { Text(tr("Cancel"), color = p.text) } },
        )
    }
    if (confirmRemoveKey) AlertDialog(
        onDismissRequest = { confirmRemoveKey = false },
        title = { Text(tr("Remove the API key?")) },
        text = { Text(if (setup?.claude?.subscription == true) tr("Bots will run on your Claude subscription.") else tr("Bots can't run until you sign in to Claude or save a key again.")) },
        confirmButton = {
            TextButton(onClick = {
                confirmRemoveKey = false
                scope.launch {
                    runCatching { api!!.claudeRemoveKey() }.onSuccess { tell(claudeCouldNotTell(it) ?: tr("API key removed")) }.onError { tell(it.message ?: tr("Couldn't remove it")) }
                    load()
                }
            }) { Text(tr("Remove"), color = p.text) }
        },
        dismissButton = { TextButton(onClick = { confirmRemoveKey = false }) { Text(tr("Cancel"), color = p.text) } },
    )
    confirmRemoveProvider?.let { preset ->
        // Several providers (ADR 267): the one named goes, and the bots on its models run on the account's default model.
        val name = setup?.claude?.savedProviders?.firstOrNull { it.preset == preset }?.name ?: setup?.claude?.provider?.name.orEmpty()
        val several = setup?.claude?.mixed == true
        AlertDialog(
            onDismissRequest = { confirmRemoveProvider = null },
            title = { Text(if (several) tr("Remove {name}", "name" to name) else tr("Remove the provider?")) },
            text = { Text(if (several) tr("Bots on its models will run on the default model instead.")
                else if (setup?.claude?.subscription == true) tr("Bots will run on your Claude subscription.") else tr("Bots can't run until you sign in to Claude or save a key again.")) },
            confirmButton = {
                TextButton(onClick = {
                    confirmRemoveProvider = null
                    scope.launch {
                        runCatching { api!!.claudeRemoveProvider(preset.ifEmpty { null }) }.onSuccess { tell(claudeCouldNotTell(it) ?: tr("Provider removed")) }.onError { tell(it.message ?: tr("Couldn't remove it")) }
                        load()
                    }
                }) { Text(tr("Remove"), color = p.text) }
            },
            dismissButton = { TextButton(onClick = { confirmRemoveProvider = null }) { Text(tr("Cancel"), color = p.text) } },
        )
    }
    // Removing the account's own boat.dev key (ADR 263): what it made at boat.dev is deleted with its files, or kept there; asked first.
    if (confirmRemoveBoatKey) {
        val made = boatKey?.machines ?: 0
        val remove = { machines: String? ->
            confirmRemoveBoatKey = false
            scope.launch {
                runCatching { api!!.removeBoatKey(machines) }.onSuccess { tell(tr("Removed")) }.onError { tell(it.message ?: tr("Couldn't remove it")) }
                load()
                app.store.bots.refresh()
            }
            Unit
        }
        AlertDialog(
            onDismissRequest = { confirmRemoveBoatKey = false },
            title = { Text(tr("Remove your boat.dev key?")) },
            text = { Text(if (boatKey?.machineKey == true) { if (made > 0) trn(made, "Your bots then go on with the admin's key on the Boat PC. It made {n} machine on boat.dev: delete it with its files, or keep it there.", "Your bots then go on with the admin's key on the Boat PC. It made {n} machines on boat.dev: delete them with their files, or keep them there.") else tr("Your bots then go on with the admin's key on the Boat PC.") } else if (made > 0) trn(made, "Your bots then work on this machine. It made {n} machine on boat.dev: delete it with its files, or keep it there.", "Your bots then work on this machine. It made {n} machines on boat.dev: delete them with their files, or keep them there.") else tr("Your bots then work on this machine.")) },
            confirmButton = {
                if (made > 0) Row {
                    TextButton(onClick = { remove("keep") }) { Text(tr("Keep them"), color = p.text) }
                    TextButton(onClick = { remove("delete") }) { Text(tr("Delete its machines on boat.dev"), color = p.text) }
                } else TextButton(onClick = { remove(null) }) { Text(tr("Remove"), color = p.text) }
            },
            dismissButton = { TextButton(onClick = { confirmRemoveBoatKey = false }) { Text(tr("Cancel"), color = p.text) } },
        )
    }
    askPlace?.let { to ->
        val move = { copy: Boolean ->
            askPlace = null
            scope.launch { runCatching { api!!.setComputerPlace(to, copy) }.onSuccess { computerPlace = it; app.store.bots.refresh(); reloadOwnPc() }.onError { tell(it.message ?: tr("Couldn't save")) } }
        }
        AlertDialog(
            onDismissRequest = { askPlace = null },
            title = { Text(OwnPcRules.copyQuestion(to)) },
            confirmButton = { TextButton(onClick = { move(true) }) { Text(tr("Copy files"), color = p.text) } },
            dismissButton = {
                Row {
                    if (to == "own" || computerPlace?.place == "own") {
                        TextButton(onClick = { askPlace = null }) { Text(tr("Cancel"), color = p.muted) }
                    }
                    TextButton(onClick = { move(false) }) { Text(tr("Start empty"), color = p.text) }
                }
            },
        )
    }

    if (confirmUpdateNow) AlertDialog(
        onDismissRequest = { confirmUpdateNow = false },
        title = { Text(tr("Update now?")) },
        // "Now" means now: the warning that work stops is for an account the front door says is busy.
        text = { Text(if (update?.warnsOnUpdateNow != false) tr("Your account moves to the new version: your bots restart, and work still running stops.") else tr("Your account moves to the new version.")) },
        confirmButton = {
            TextButton(onClick = {
                confirmUpdateNow = false
                scope.launch { runCatching { api!!.updateNow() }.onSuccess { update = it }.onError { tell(it.message ?: tr("Couldn't update")) } }
            }) { Text(tr("Update now"), color = p.text) }
        },
        dismissButton = { TextButton(onClick = { confirmUpdateNow = false }) { Text(tr("Cancel"), color = p.text) } },
    )
    if (confirmSignOutHere) AlertDialog(
        onDismissRequest = { confirmSignOutHere = false },
        title = { Text(tr("Sign out of this device?")) },
        text = { Text(tr("Your other browsers and apps stay signed in. This phone signs in again with your passkey.")) },
        confirmButton = {
            TextButton(onClick = {
                confirmSignOutHere = false
                // Done, the front door ends this session, and the phone's sign-in opens by itself, as after "Sign out everywhere".
                scope.launch { runCatching { api!!.signOut() }.onError { tell(it.message ?: tr("Couldn't sign out")) } }
            }) { Text(tr("Sign out"), color = p.text) }
        },
        dismissButton = { TextButton(onClick = { confirmSignOutHere = false }) { Text(tr("Cancel"), color = p.text) } },
    )
    if (confirmSignOut) AlertDialog(
        onDismissRequest = { confirmSignOut = false },
        title = { Text(tr("Sign out everywhere?")) },
        text = { Text(tr("Every browser and app signed in to your account, this phone too, signs in again with your passkey.")) },
        confirmButton = {
            TextButton(onClick = {
                confirmSignOut = false
                // Done, the front door asks this phone to sign in, and its screen opens by itself.
                scope.launch { runCatching { api!!.signOutEverywhere() }.onError { tell(it.message ?: tr("Couldn't sign out")) } }
            }) { Text(tr("Sign out everywhere"), color = p.text) }
        },
        dismissButton = { TextButton(onClick = { confirmSignOut = false }) { Text(tr("Cancel"), color = p.text) } },
    )
    if (confirmDelete) {
        val account = dev.botdot.app.data.AccountDeletion.account(session)
        AlertDialog(
            onDismissRequest = { if (!deleting) confirmDelete = false },
            title = { Text(tr("Delete your account?")) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text(dev.botdot.app.data.AccountDeletion.warning(session))
                    Text(dev.botdot.app.data.AccountDeletion.backups)
                    Field(deleteTyped, { deleteTyped = it }, label = { Text(dev.botdot.app.data.AccountDeletion.typeToConfirm(account)) }, singleLine = true,
                        keyboardOptions = KeyboardOptions(autoCorrectEnabled = false, keyboardType = KeyboardType.Ascii))
                }
            },
            confirmButton = {
                TextButton(enabled = !deleting && dev.botdot.app.data.AccountDeletion.matches(deleteTyped, account), onClick = {
                    deleting = true
                    // Done, the front door clears this phone's session, and the sign-in screen opens by itself, which
                    // leaves Settings and ends its scope: the app's own scope and context keep the answer to say it.
                    val a = api!!
                    app.scope.launch {
                        runCatching { a.deleteAccount(account) }
                            .onSuccess { confirmDelete = false; android.widget.Toast.makeText(app, dev.botdot.app.data.AccountDeletion.said(it), android.widget.Toast.LENGTH_LONG).show() }
                            .onError { tell(it.message ?: tr("Couldn't delete the account")) }
                        deleting = false
                    }
                }) { Text(tr("Delete account"), color = p.err) }
            },
            dismissButton = { TextButton(enabled = !deleting, onClick = { confirmDelete = false }) { Text(tr("Cancel"), color = p.text) } },
        )
    }
}

// Keep a version such as 5.4 together in the two Settings pickers, so it never matches 4.5.
private val settingsModelBoundary = Regex("""[\s_:/-]+""")

/** Inside Models with Advanced on. A search belongs to one open picker. Connections follow even in simple mode. */
@Composable
internal fun ModelSelections(
    info: SettingsInfo, features: List<String>?, bots: List<Bot>,
    refreshing: Boolean, status: String, onRefresh: (() -> Unit)?,
    onSave: (AppSettings) -> Unit, onBotSettings: (String) -> Unit,
) {
    val p = LocalPaper.current
    val edit = info.settings
    val discovers = "provider-model-catalog" in features.orEmpty()
    val canRefresh = discovers || info.provider?.refreshable == true || info.providers?.any { it.refreshable } == true
    var choosing by remember { mutableStateOf<String?>(null) }

    @Composable
    fun Heading(text: String, modifier: Modifier = Modifier) {
        Text(text, color = p.text, fontSize = Type.s14, fontWeight = FontWeight.SemiBold, modifier = modifier.semantics { heading() })
    }

    // Give each side room to wrap, even with large text or a long provider name.
    @Composable
    fun ModelRow(label: String, value: String, open: Boolean = false, onClick: () -> Unit) {
        Row(Modifier.fillMaxWidth().heightIn(min = 48.dp)
            .clickable(role = Role.Button, onClickLabel = if (open) tr("Close") else tr("Open"), onClick = onClick).padding(vertical = Space.s8),
            horizontalArrangement = Arrangement.spacedBy(Space.s12), verticalAlignment = Alignment.CenterVertically) {
            Text(label, color = p.muted, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.weight(2f))
            Text(value, color = p.text, style = MaterialTheme.typography.bodyMedium, textAlign = TextAlign.End, modifier = Modifier.weight(3f))
            Icon(Icons.Filled.KeyboardArrowDown, contentDescription = null, tint = p.faint,
                modifier = Modifier.size(Space.s16).rotate(if (open) 0f else -90f))
        }
    }

    @Composable
    fun ModelPickerRow(label: String, id: String, shown: String, options: List<Option>, save: (String) -> Unit) {
        val open = choosing == label
        ModelRow(label, shown, open) { choosing = if (open) null else label }
        if (open) ModelOptions(options.map { ProviderModel(it.id, it.label, it.group) }, id,
            searchFrom = 12, wordBoundary = settingsModelBoundary) {
            choosing = null
            save(it)
        }
    }

    Column {
        Row(Modifier.fillMaxWidth().heightIn(min = 48.dp), verticalAlignment = Alignment.CenterVertically) {
            Heading(tr("Selected models"), Modifier.weight(1f))
            if (canRefresh && onRefresh != null) {
                TextButton(enabled = !refreshing, onClick = onRefresh, modifier = Modifier.weight(1f, fill = false)) {
                    Icon(Icons.Filled.Refresh, contentDescription = null, tint = p.muted, modifier = Modifier.size(Space.s16))
                    Text(if (discovers) tr("Refresh model list") else tr("Refresh reasoning levels"),
                        color = p.muted, modifier = Modifier.padding(start = Space.s4))
                }
            }
        }
        if (status.isNotEmpty()) Text(status, color = p.muted, style = MaterialTheme.typography.bodyMedium,
            modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite })
        val shown = info.shownModel(edit.defaultModel)
        ModelPickerRow(tr("Default model"), shown, info.modelLabel(shown), AppSettingsRules.models(info)) { onSave(edit.copy(defaultModel = it)) }
        if (info.canThink(edit.defaultModel)) {
            Choice(tr("Reasoning level"), info.shownEffort(edit.defaultEffort, edit.defaultModel),
                AppSettingsRules.efforts(info).map { it.id to it.label }) { onSave(edit.copy(defaultEffort = it)) }
        }
        if (AppSettingsRules.showsBackgroundModel(features)) {
            ModelPickerRow(tr("Background model"), info.shownModel(edit.backgroundModel.orEmpty()), AppSettingsRules.backgroundModelLabel(info),
                AppSettingsRules.backgroundModels(info)) { onSave(edit.copy(backgroundModel = it)) }
        }

        Spacer(Modifier.height(Space.s12))
        Rule()
        val custom = bots.filter { !it.model.isNullOrEmpty() || !it.effort.isNullOrEmpty() }
        if (custom.isEmpty()) Fact(tr("Bots with their own model or level"), tr("None"))
        else FoldSection(tr("Bots with their own model or level"), custom.size.toString()) {
            custom.forEach { bot ->
                ModelRow(bot.name, AppSettingsRules.botModelSummary(info, bot.model, bot.effort)) { onBotSettings(bot.id) }
            }
        }
        Heading(tr("Accounts and keys"), Modifier.padding(top = Space.s16))
    }
}

/** On the subscription, the API key as the other way to run (#35): the saved one ([saved]), or a new one. */
@Composable
private fun KeyOffer(saved: Boolean, onUse: () -> Unit, onNew: () -> Unit) {
    val p = LocalPaper.current
    TextButton(onClick = if (saved) onUse else onNew) { Text(if (saved) tr("Use the API key instead") else tr("Use an API key instead"), color = p.text) }
}

/** Another model provider as the other way to run (ADR 255): the saved one by name, or a new one. */
@Composable
private fun ProviderOffer(saved: String?, onUse: () -> Unit, onNew: () -> Unit) {
    val p = LocalPaper.current
    if (saved != null) TextButton(onClick = onUse) { Text(tr("Use {name} instead", "name" to saved), color = p.text) }
    TextButton(onClick = onNew) { Text(if (saved != null) tr("Change provider") else tr("Use another provider"), color = p.text) }
}

/** A row that opens another screen (#636): its name, its [value] and a chevron, and a thin line under it. */
@Composable
private fun Link(text: String, value: String? = null, onClick: () -> Unit) {
    val p = LocalPaper.current
    Column {
        Row(Modifier.fillMaxWidth().heightIn(min = 52.dp).clickable(onClick = onClick).padding(vertical = Space.s12), verticalAlignment = Alignment.CenterVertically) {
            Text(text, color = p.text, style = MaterialTheme.typography.bodyLarge, modifier = Modifier.weight(1f))
            if (!value.isNullOrBlank()) Text(value, color = p.muted, style = MaterialTheme.typography.bodyMedium, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(start = Space.s12).widthIn(max = 220.dp))
            Text("›", color = p.faint, fontSize = Type.s16, modifier = Modifier.padding(start = Space.s12))
        }
        Rule()
    }
}

/** The Version row's line (#1610): the app's own versionName and the server's version and short revision; null without Advanced, or when the server names no version. */
internal fun versionRowLine(advanced: Boolean, server: dev.botdot.app.data.VersionInfo?): String? =
    if (advanced) dev.botdot.app.data.AppVersionLine.of(BuildConfig.VERSION_NAME, server) else null

/** Settings → Version: read-only text the owner can select and copy, a thin line under it. */
@Composable
private fun VersionRow(line: String) {
    val p = LocalPaper.current
    Column {
        Row(Modifier.fillMaxWidth().heightIn(min = 52.dp).padding(vertical = Space.s12), verticalAlignment = Alignment.CenterVertically) {
            Text(tr("Version"), color = p.text, style = MaterialTheme.typography.bodyLarge)
            androidx.compose.foundation.text.selection.SelectionContainer(Modifier.weight(1f)) {
                Text(line, color = p.muted, style = MaterialTheme.typography.bodyMedium, textAlign = androidx.compose.ui.text.style.TextAlign.End, modifier = Modifier.fillMaxWidth().padding(start = Space.s12))
            }
        }
        Rule()
    }
}

/** A row that only says something: its name and its [value] (in the warning's colour when [warn]), and a thin line under it. */
@Composable
internal fun Fact(text: String, value: String, warn: Boolean = false) {
    val p = LocalPaper.current
    Column {
        Row(Modifier.fillMaxWidth().heightIn(min = 52.dp).padding(vertical = Space.s12), verticalAlignment = Alignment.CenterVertically) {
            Text(text, color = p.text, style = MaterialTheme.typography.bodyLarge, modifier = Modifier.weight(1f))
            Text(value, color = if (warn) p.warnText else p.muted, style = MaterialTheme.typography.bodyMedium, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(start = Space.s12).widthIn(max = 220.dp))
        }
        Rule()
    }
}

/** The Backups row's value: the off-site backup's state, or when the account's data last went off-site (ADR 158). */
internal fun backupValue(b: dev.botdot.app.data.BackupInfo, preparing: Boolean): String {
    val o = b.offsite
    return when {
        preparing || b.preparing -> tr("Preparing…")
        o == null || o.state == "off" -> tr("Off")
        o.state == "backing-up" -> tr("Backing up…")
        o.state == "failed" -> tr("Failed")
        else -> o.lastSuccess?.let { shortTime(it) } ?: tr("No backup yet")
    }
}
