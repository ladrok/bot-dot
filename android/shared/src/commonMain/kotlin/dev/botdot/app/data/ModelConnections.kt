package dev.botdot.app.data

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/**
 * A connection bots can run their models on, as the first run's Setup and Settings → Accounts and keys list them, in
 * Android's order (ModelSetupScreen). [PROVIDERS], Claude Code's other providers, is in Accounts and keys only, never
 * in Setup's lists.
 */
enum class ModelConnection { OPENAI_KEY, CHATGPT, VIBE, MISTRAL, GOOGLE, CUSTOM, CLAUDE, PROVIDERS }

/** Both phones can return from the browser while Vibe is still checking the plan. */
suspend fun Api.followVibeSignIn(onError: (String) -> Unit, update: suspend (VibePlan) -> Boolean) {
    while (true) {
        delay(1500)
        val next = try { vibePlan() }
        catch (e: CancellationException) { throw e }
        catch (e: Exception) { onError(e.message ?: tr("Couldn't change it")); continue }
        if (!update(next) || next.login == null) return
    }
}

/** A connection this botdot can't offer, and why: [title] null for Claude Code, whose sentence names it. */
data class UnavailableConnection(val title: String?, val reason: String)

/**
 * Setup's connections (ModelSetupScreen's ModelConnections): [main] shown, [other] folded under "Other connections"
 * (only once a model is connected, and only unused ones: a failed check or a sign-in in progress keeps its controls),
 * [unavailable] under "Unavailable connections".
 */
data class SetupChoices(val main: List<ModelConnection>, val other: List<ModelConnection>, val unavailable: List<UnavailableConnection>)

/** What a connection's last tap said: an error ([warn]), or what changed. */
data class ConnectionNote(val text: String, val warn: Boolean)

/**
 * Where a ChatGPT sign-in is (Android's ChatgptControls): [WAITING] while an app of the owner's catches the redirect,
 * [PASTE] while the owner pastes back the address the browser was left on, [ELSEWHERE] while the sign-in link is to be
 * opened on the computer running botdot. The iPhone never catches the redirect itself: it can't listen while Safari is
 * in front.
 */
enum class ChatgptSignInStep { WAITING, PASTE, ELSEWHERE }

/** A model of a ready ChatGPT connection, offered in Setup: [id] as Settings saves it, [chosen] once used. */
data class ChatgptSetupModel(val id: String, val label: String, val chosen: Boolean)

/** How Accounts and keys offers other providers (Android's ProviderSettings, ADR 255, ADR 267). */
enum class ProviderMode {
    /** Several at once (ADR 267): each saved one with Remove, and Connect a provider. */
    SEVERAL,
    /** An older server, running on the saved one: Change provider and Remove the provider. */
    ON_ONE,
    /** An older server, not on it: Use the saved one instead, and Change provider (or Use another provider). */
    OFFER,
}

/**
 * The box that connects another provider (Android's ProviderSetupForm): the [preset] picked, then its models once
 * loaded ([catalog]) with the [main] and [helper] picked. The key and the address are typed in the app's own fields
 * and given to each question here.
 */
data class ProviderForm(
    val presets: List<ProviderPreset>,
    val preset: ProviderPreset,
    internal val saved: List<ClaudeProvider>,
    internal val hasCatalog: Boolean,
    internal val catalog: ProviderModelCatalog? = null,
    val main: String = "",
    val helper: String = "",
    val error: String = "",
    val loading: Boolean = false,
    val saving: Boolean = false,
) {
    val busy: Boolean get() = loading || saving
    fun presetLabel(of: ProviderPreset): String = if (of.custom) tr("Other") else of.name
    val asksAddress: Boolean get() = preset.askUrl
    val addressPlaceholder: String get() = preset.url.ifBlank { "https://…" }
    val asksKey: Boolean get() = !preset.keyless

    internal fun savedOf(id: String): ClaudeProvider? = saved.firstOrNull { it.preset == id }
    internal fun url(address: String): String? = address.trim().takeIf { preset.askUrl }
    /** The saved key's last four, reused when no key is typed: only for the same address, and only where botdot reads models. */
    internal fun savedKey(address: String): String? = savedOf(preset.id)?.let { s ->
        s.key?.takeIf { hasCatalog && (!preset.askUrl || url(address)?.trimEnd('/') == s.url) }
    }
    internal fun reuseKey(key: String, address: String): Boolean = key.isBlank() && savedKey(address) != null

    /** The key field's placeholder: the saved key it would reuse. */
    fun keyPlaceholder(address: String): String? = savedKey(address)?.let { tr("Saved key {key}", "key" to it) }

    private val models: List<ProviderModel> get() = catalog?.models.orEmpty()
    /** Load models, or Use it once they are loaded and the main one picked. */
    fun canGo(key: String, address: String): Boolean = !busy && (preset.keyless || key.isNotBlank() || reuseKey(key, address)) &&
        (!preset.askUrl || !url(address).isNullOrBlank()) && (models.isEmpty() || main.isNotEmpty())
    val goLabel: String get() = when {
        loading -> tr("Loading models…")
        saving -> tr("Checking…")
        models.isNotEmpty() -> if (preset.custom) tr("Use this provider") else tr("Use {name}", "name" to preset.name)
        else -> tr("Load models")
    }

    val mainOptions: List<Option> get() = models.map { Option(it.id, it.label, it.group) }
    /** The helper's choices: Same as main model first. */
    val helperOptions: List<Option> get() = if (models.isEmpty()) emptyList() else listOf(Option("", tr("Same as main model"))) + mainOptions
    val mainLabel: String get() = models.firstOrNull { it.id == main }?.label ?: tr("Choose a model")
    val helperLabel: String get() = models.firstOrNull { it.id == helper }?.label ?: tr("Same as main model")
}

/**
 * The box that adds or edits a custom connection (Android's CustomResponsesForm): [id] null for a new one, the models
 * botdot found at the address ([choices]), what it is doing ([working]) and why it could not ([error]). The fields
 * themselves are the app's.
 */
data class CustomForm(
    val id: String?,
    /** The connection has a key saved: the form offers to remove it. */
    val hasKey: Boolean = false,
    val choices: List<String> = emptyList(),
    val noModels: Boolean = false,
    val working: String = "",
    val error: String = "",
) {
    val idle: Boolean get() = working.isEmpty()
    fun canLoad(url: String): Boolean = idle && url.isNotBlank()
    fun canSave(name: String, url: String, model: String): Boolean = idle && name.isNotBlank() && url.isNotBlank() && model.isNotBlank()
    val choiceOptions: List<Option> get() = choices.map { Option(it, it) }

    companion object {
        internal const val NAME_MAX = 60
        internal const val URL_MAX = 2000
        internal const val KEY_MAX = 4096
        internal const val MODEL_MAX = 256
        val protocols: List<String> = listOf("responses", "chat-completions")
        fun protocolLabel(of: String): String = if (of == "chat-completions") tr("Chat Completions") else tr("Responses")
    }
}

/** Where Claude's sign-in is, for Settings → Accounts and keys (Android's ClaudeSettings). */
enum class ClaudeSignIn { NOT_INSTALLED, SIGN_IN, PASTE_CODE, NEEDS_CHECK, SIGNED_IN }

/**
 * Setup and Accounts and keys as the iPhone draws them (#2329), with the Android app's rules: the setup botdot sent
 * ([setup]), its [features], and each connection's last word ([note]) and whether it is working ([busy]).
 */
data class ModelConnectionsState(
    val setup: SetupInfo? = null,
    val features: List<String>? = null,
    /** Why the setup could not be read or finished; "" when nothing went wrong. */
    val error: String = "",
    val finishing: Boolean = false,
    /** Claude's sign-in page while the owner signs in there and pastes the code back. */
    val claudeLink: String? = null,
    internal val notes: Map<ModelConnection, ConnectionNote> = emptyMap(),
    internal val working: Set<ModelConnection> = emptySet(),
    /** ChatGPT's sign-in page while the owner signs in there. */
    val chatgptLink: String? = null,
    /** The owner chose to paste the address while an app of theirs waits for it. */
    internal val chatgptManual: Boolean = false,
    /** The ChatGPT model used in Setup. */
    internal val chatgptChosen: String = "",
    /** The box that connects another provider, while it is open. */
    val providerForm: ProviderForm? = null,
    /** The box that adds or edits a custom connection, while it is open. */
    val customForm: CustomForm? = null,
) {
    fun note(of: ModelConnection): ConnectionNote? = notes[of]
    fun busy(of: ModelConnection): Boolean = of in working

    // Setup (ModelSetupScreen)

    /** A model is connected: Setup can finish. */
    val connected: Boolean get() = setup?.canFinishModelSetup == true
    val canFinish: Boolean get() = connected && !finishing
    /** The Chief's name is asked on the first run, once. */
    val asksName: Boolean get() = setup?.let { !it.done && !it.chiefNameAsked } == true
    val setupTitle: String? get() = setup?.let { if (connected) tr("Model connected") else tr("Choose one model connection") }
    val finishLabel: String get() = if (setup?.done == true) tr("Back to your bots") else tr("Meet your Chief of Staff")
    /** Try again, under the error of a setup that never came. */
    val showsRetry: Boolean get() = error.isNotBlank() && setup == null

    val setupChoices: SetupChoices? get() {
        val info = setup ?: return null
        val main = mutableListOf<ModelConnection>()
        val other = mutableListOf<ModelConnection>()
        fun choice(account: ModelConnection, unused: Boolean) = if (info.canFinishModelSetup && unused) other.add(account) else main.add(account)
        info.openaiProjectKey?.let { choice(ModelConnection.OPENAI_KEY, it.status == "disconnected") }
        info.chatgpt?.let { plan ->
            choice(ModelConnection.CHATGPT, plan.connections.isEmpty() && !plan.signingIn && plan.signInResult !in listOf("denied", "failed"))
        }
        info.vibePlan?.let { choice(ModelConnection.VIBE, it.unused) }
        info.mistralApiKey?.let { choice(ModelConnection.MISTRAL, it.status == "disconnected") }
        val google = info.agyGoogle
        if (google != null && google.available) choice(ModelConnection.GOOGLE, google.status == "disconnected" && google.signIn == null)
        info.customResponses?.let { choice(ModelConnection.CUSTOM, it.isEmpty()) }
        val claude = info.claude
        if (claude.installed) {
            choice(ModelConnection.CLAUDE, !claude.loggedIn && claude.error.isNullOrBlank() && claude.apiKey == null && claude.savedProviders.isEmpty())
        }
        val unavailable = listOfNotNull(
            google?.takeIf { !it.available }?.let { UnavailableConnection("Google", it.reason) },
            if (!claude.installed) UnavailableConnection(null, tr("Claude Code isn't installed on this machine.")) else null,
        )
        return SetupChoices(main, other, unavailable)
    }

    /** The line under a connection's title: how a key or a sign-in in use is; null while it is not used. */
    fun hint(of: ModelConnection): String? = when (of) {
        ModelConnection.OPENAI_KEY, ModelConnection.MISTRAL -> key(of)?.takeIf { it.status != "disconnected" }?.label
        ModelConnection.GOOGLE -> setup?.agyGoogle?.takeIf { it.status != "disconnected" }?.label
        else -> null
    }

    /** A connection's value in Accounts and keys, as Android's fold shows it. */
    fun value(of: ModelConnection): String? = when (of) {
        ModelConnection.OPENAI_KEY, ModelConnection.MISTRAL -> key(of)?.label
        ModelConnection.VIBE -> setup?.vibePlan?.label
        ModelConnection.GOOGLE -> setup?.agyGoogle?.label
        ModelConnection.CLAUDE -> setup?.claude?.let(::claudeValue)
        else -> null
    }

    // An API key (Android's ModelApiKeyControls): Mistral's, and the OpenAI project key's.

    fun key(of: ModelConnection): ModelApiKey? = when (of) {
        ModelConnection.OPENAI_KEY -> setup?.openaiProjectKey
        ModelConnection.MISTRAL -> setup?.mistralApiKey
        else -> null
    }

    /** The button that opens the key's box. */
    fun keyConnectLabel(of: ModelConnection): String = when {
        key(of)?.key != null -> tr("Replace key")
        of == ModelConnection.MISTRAL -> tr("Connect {app}", "app" to "Mistral")
        else -> tr("Connect OpenAI")
    }

    /** Verify key and Remove key, once a key is saved. */
    fun keySaved(of: ModelConnection): Boolean = key(of)?.key != null

    // Google (Android's GoogleSignInControls, ADR 356, ADR 359)

    /** Google can't run here: the server's sentence, in place of the buttons. */
    val googleReason: String? get() = setup?.agyGoogle?.takeIf { !it.available }?.reason
    /** Google's sign-in page while the owner signs in there and pastes back the code or the page's address. */
    val googleLink: String? get() = setup?.agyGoogle?.signIn?.link
    val googleSignedIn: Boolean get() = setup?.agyGoogle?.let { it.status != "disconnected" } == true
    val googleSignInLabel: String get() = if (googleSignedIn) tr("Sign in again") else tr("Sign in with Google")
    val googleChecks: Boolean get() = setup?.agyGoogle?.status.let { it == "ready" || it == "limited" }

    // Claude (Android's ClaudeSettings)

    private val claude: ClaudeStatus? get() = setup?.claude
    private val claudeSignedIn: Boolean? get() = claude?.let { c -> c.subscription ?: if (c.using == "provider" || c.claudeOnKey) null else c.loggedIn }
    /** A check of the sign-in that could not tell, said under it. */
    val claudeProblem: String? get() = claudeCouldNotTell(claude)

    val claudeSignIn: ClaudeSignIn? get() {
        val c = claude ?: return null
        return when {
            claudeLink != null -> ClaudeSignIn.PASTE_CODE
            !c.installed -> ClaudeSignIn.NOT_INSTALLED
            claudeProblem != null || claudeSignedIn == false -> ClaudeSignIn.SIGN_IN
            claudeSignedIn == null -> ClaudeSignIn.NEEDS_CHECK
            else -> ClaudeSignIn.SIGNED_IN
        }
    }

    /** The Subscription row's value: "" while it can't be told. */
    val claudeSubscription: String get() {
        val c = claude ?: return ""
        val signedIn = claudeSignedIn
        return if (!c.installed || claudeProblem != null || signedIn == null) "" else if (signedIn) tr("Connected") else tr("Not connected")
    }

    /** Who is signed in, under the Subscription row. */
    val claudeSignedInLine: String? get() = claude?.let { c ->
        if (c.fromEnv) tr("Signed in with a token from the server's settings.") else c.email?.let { tr("Signed in with {email}.", "email" to it) }
    }

    /** "Use the subscription instead": bots run on the key, or on a provider of an older server. */
    val claudeOffersSubscription: Boolean get() = claude?.let { it.claudeOnKey || (!it.mixed && it.onProvider) } == true
    /** "Use another account" and "Sign out": signed in here, not by the server's settings. */
    val claudeOffersSignOut: Boolean get() = !claudeOffersSubscription && claude?.fromEnv == false

    /** The Anthropic API key (#35), from a server that takes one. */
    val claudeShowsKey: Boolean get() = claude?.let { it.knowsKeys && it.installed && features?.contains(CLAUDE_API_KEY) == true } == true
    val claudeKeyValue: String get() = claude?.apiKey ?: tr("Not connected")
    /** Bots run on the key: said, with Remove the key under it; null otherwise. */
    val claudeKeyLine: String? get() = claude?.takeIf { it.claudeOnKey }?.let { tr("Claude runs on your Anthropic API key {key}.", "key" to it.apiKey.orEmpty()) }
    /** The key as the other way to run: the saved one, or a new one. */
    val claudeKeySaved: Boolean get() = claude?.apiKey != null
    val claudeKeyOffer: String get() = if (claudeKeySaved) tr("Use the API key instead") else tr("Use an API key instead")
    val claudeRemoveKeyText: String get() =
        if (claude?.subscription == true) tr("Bots will run on your Claude subscription.") else tr("Bots can't run until you sign in to Claude or save a key again.")

    // ChatGPT (Android's ChatgptControls), with the OpenAI project key under it

    private val plan: ChatgptPlan? get() = setup?.chatgpt
    val chatgptConnections: List<ChatgptConnection> get() = plan?.connections.orEmpty()
    /** The Subscription row under ChatGPT: "" while a connection needs a look. */
    val chatgptSubscription: String get() = when {
        chatgptConnections.any { it.status == "ready" } -> tr("Connected")
        chatgptConnections.isEmpty() -> tr("Not connected")
        else -> ""
    }
    fun chatgptTitle(of: ChatgptConnection): String = of.label ?: of.email.ifBlank { "ChatGPT" }
    fun chatgptStatus(of: ChatgptConnection): String = when (of.status) {
        "ready" -> tr("Connected")
        "signed_out" -> tr("Signed out")
        "reconnect" -> tr("Sign in again")
        "held" -> tr("ChatGPT has paused requests. Check the connection to try again.")
        "ineligible" -> tr("This account or workspace cannot use a ChatGPT plan in botdot.")
        "consent_required" -> tr("ChatGPT plan access needs your consent.")
        else -> tr("Connection needs a check")
    }
    private val chatgptSigningIn: Boolean get() = plan?.signingIn == true
    /** Paused by ChatGPT: ChatGPT Settings opens. */
    fun chatgptHeld(of: ChatgptConnection): Boolean = of.status == "held"
    fun chatgptOffersSignIn(of: ChatgptConnection): Boolean = !chatgptSigningIn && of.status in listOf("signed_out", "reconnect", "consent_required")
    /** Signing in again asks to enable plan use, for a connection that needs the owner's consent. */
    fun chatgptAsksConsent(of: ChatgptConnection): Boolean = of.status == "consent_required"
    fun chatgptOffersCheck(of: ChatgptConnection): Boolean = !chatgptSigningIn && !chatgptOffersSignIn(of)
    fun chatgptOffersSignOut(of: ChatgptConnection): Boolean = of.status !in listOf("signed_out", "reconnect")
    /** Allow background work: Settings only. */
    fun chatgptOffersBackground(of: ChatgptConnection, inSetup: Boolean): Boolean = !inSetup && (of.status == "ready" || of.background)
    /** Setup offers a ready connection's models to use. */
    fun chatgptSetupModels(of: ChatgptConnection): List<ChatgptSetupModel> = if (of.status != "ready") emptyList() else of.models.map { m ->
        val id = "chatgpt:${of.id}:${m.id}"
        val chosen = id == chatgptChosen
        ChatgptSetupModel(id, if (chosen) m.name else tr("Use {name}", "name" to m.name), chosen)
    }
    val chatgptSignInStep: ChatgptSignInStep? get() {
        val p = plan?.takeIf { it.signingIn } ?: return null
        return when {
            p.pasteBack && p.catching && !chatgptManual -> ChatgptSignInStep.WAITING
            p.pasteBack -> ChatgptSignInStep.PASTE
            else -> ChatgptSignInStep.ELSEWHERE
        }
    }
    /** A sign-in that ended without one, said while no tap said anything. */
    val chatgptResultLine: String? get() =
        if (note(ModelConnection.CHATGPT) == null && plan?.signInResult in listOf("failed", "denied")) tr("ChatGPT sign-in did not finish.") else null

    // Other providers (Android's ProviderSettings, ADR 255, ADR 267)

    /** Providers, from a botdot that takes them and has presets or saved ones. */
    val providersShown: Boolean get() {
        val s = setup ?: return false
        val c = s.claude
        // Not while Claude's sign-in waits for its code, as on Android.
        return claudeLink == null && c.installed && c.knowsKeys && features?.contains(LLM_PROVIDER) == true &&
            (s.providers.isNotEmpty() || c.savedProviders.isNotEmpty())
    }
    val providersValue: String get() = claude?.savedProviders?.joinToString(", ") { it.name }.orEmpty()
    val providerMode: ProviderMode? get() {
        val c = claude ?: return null
        return when {
            c.mixed -> ProviderMode.SEVERAL
            c.onProvider -> ProviderMode.ON_ONE
            else -> ProviderMode.OFFER
        }
    }
    /** The saved ones, each with its Remove, with several at once. */
    val providerRemovals: List<ClaudeProvider> get() = if (providerMode == ProviderMode.SEVERAL) claude?.savedProviders.orEmpty() else emptyList()
    /** Connect a provider, with several at once and presets to connect. */
    val providerConnectLabel: String? get() = if (providerMode != ProviderMode.SEVERAL || setup?.providers.isNullOrEmpty()) null
        else if (claude?.savedProviders.isNullOrEmpty()) tr("Connect a provider") else tr("Connect another provider")
    /** Use the saved one instead, on an older server not on it. */
    val providerUseLabel: String? get() = claude?.provider?.takeIf { providerMode == ProviderMode.OFFER }?.let { tr("Use {name} instead", "name" to it.name) }
    val providerChangeLabel: String get() = if (providerMode == ProviderMode.OFFER && claude?.provider == null) tr("Use another provider") else tr("Change provider")
    /** The question before a provider goes: [preset] "" for the one of an older server. */
    fun removeProviderTitle(preset: String): String = if (claude?.mixed == true) tr("Remove {name}", "name" to providerName(preset)) else tr("Remove the provider?")
    fun removeProviderText(preset: String): String = when {
        claude?.mixed == true -> tr("Bots on its models will run on the default model instead.")
        claude?.subscription == true -> tr("Bots will run on your Claude subscription.")
        else -> tr("Bots can't run until you sign in to Claude or save a key again.")
    }
    private fun providerName(preset: String): String =
        claude?.savedProviders?.firstOrNull { it.preset == preset }?.name ?: claude?.provider?.name.orEmpty()

    // Custom connections (Android's CustomResponsesControls, ADR 341, ADR 343)

    val allowsCustomChat: Boolean get() = features?.contains(CUSTOM_CHAT_COMPLETIONS) == true
    val customTitle: String get() = if (allowsCustomChat) tr("Custom model connections") else tr("Custom Responses")
    val customConnections: List<CustomResponsesConnection> get() = setup?.customResponses.orEmpty()
    /** The lines under a connection's name: its model, its API with Chat Completions, and a state that needs a look. */
    fun customLines(of: CustomResponsesConnection): List<String> = buildList {
        add(of.model)
        if (allowsCustomChat && customForm?.id != of.id) {
            val protocol = CustomForm.protocolLabel(of.protocol)
            val verified = of.status != "invalid" && of.capabilities?.let { it.streamingText && it.functionTools } == true
            add(if (verified) tr("{api} verified for streamed text and function tools", "api" to protocol) else protocol)
        }
        when (of.status) {
            "invalid" -> add(tr("Not connected"))
            "limited" -> add(tr("On hold"))
        }
    }
    fun customEditLabel(of: CustomResponsesConnection): String = if (of.status == "invalid") tr("Reconnect") else tr("Edit")

    companion object {
        const val CLAUDE_API_KEY = "claude-api-key"
        const val LLM_PROVIDER = "llm-provider"
        const val PROVIDER_MODEL_CATALOG = "provider-model-catalog"
        const val CUSTOM_CHAT_COMPLETIONS = "custom-chat-completions"
        /** ChatGPT's own settings, where a paused plan is looked at. */
        const val CHATGPT_SETTINGS = "https://chatgpt.com/settings/usage"

        /** The question before Claude signs out: what stops with it ([running] bots at work now). */
        fun signOutText(running: Int): String = tr("Bots can't run until you sign in again.") +
            if (running == 0) "" else "\n\n" + trn(running, "A bot is working right now; it will be stopped.", "{n} bots are working right now; they will be stopped.")
    }
}

/**
 * The first run's model setup (#2329) and Settings → Accounts and keys on the iPhone, with the Android app's calls:
 * every tap goes to botdot, says what came of it on its connection, and reads the setup again, since one connection
 * can change what the others and the model list say. [zone] is the phone's time zone, given to a botdot with none.
 */
class ModelConnectionsDesk(private val api: Api, private val zone: String?) {
    private val _state = MutableStateFlow(ModelConnectionsState())
    val state: StateFlow<ModelConnectionsState> = _state.asStateFlow()

    /** The setup and the features, at once. */
    suspend fun load() {
        coroutineScope {
            launch { runCatching { api.version() }.onSuccess { v -> _state.update { it.copy(features = v.features) } }.onFailure { if (it is CancellationException) throw it } }
            try {
                val setup = api.setup()
                _state.update { it.copy(setup = setup, error = "") }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                _state.update { it.copy(error = e.message ?: tr("Couldn't load")) }
            }
        }
    }

    /** Setup opened: read, and the phone's time zone given to a botdot that has none of its own (#756). */
    suspend fun open() {
        load()
        val z = zone ?: return
        if (_state.value.setup?.let { it.savedTimezone == null } == true) {
            // Setup can continue with the server's time zone.
            runCatching { api.deviceTimezone(z) }.onFailure { if (it is CancellationException) throw it }
        }
    }

    /** Meet your Chief of Staff (or Back to your bots): true once Home can show, else the error says why. */
    suspend fun finish(name: String): Boolean {
        val s = _state.value
        if (s.setup?.done == true) return true
        if (!s.canFinish) return false
        _state.update { it.copy(finishing = true, error = "") }
        return try {
            api.finishSetup(name.trim().take(ChiefName.MAX).takeIf { s.asksName })
            true
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            _state.update { it.copy(error = e.message ?: tr("Couldn't save")) }
            false
        } finally {
            _state.update { it.copy(finishing = false) }
        }
    }

    private fun say(of: ModelConnection, note: ConnectionNote?) = _state.update { it.copy(notes = if (note == null) it.notes - of else it.notes + (of to note)) }

    /** The setup read again, quietly: what it said before stays when it can't be read. */
    private suspend fun reread() {
        runCatching { api.setup() }.onSuccess { s -> _state.update { it.copy(setup = s) } }.onFailure { if (it is CancellationException) throw it }
    }

    /** One tap on [of]: [action]'s note on success, the error's (or [otherwise]) on failure, then [after] either way. */
    private suspend fun change(of: ModelConnection, otherwise: String, after: suspend (Boolean) -> Unit = { reread() }, action: suspend () -> ConnectionNote?): Boolean {
        _state.update { it.copy(working = it.working + of) }
        say(of, null)
        try {
            val ok = try {
                say(of, action())
                true
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                say(of, ConnectionNote(e.message ?: otherwise, warn = true))
                false
            }
            after(ok)
            return ok
        } finally {
            _state.update { it.copy(working = it.working - of) }
        }
    }

    private fun claudeSaid(status: ClaudeStatus?, said: String) = claudeCouldNotTell(status)?.let { ConnectionNote(it, warn = true) } ?: ConnectionNote(said, warn = false)

    // Claude

    /** Sign in to Claude: its page, to open in the browser, then the code it shows is pasted here. */
    suspend fun claudeSignIn(): Boolean = change(ModelConnection.CLAUDE, tr("Couldn't start"), after = {}) {
        val link = api.claudeLogin().url
        _state.update { it.copy(claudeLink = link) }
        null
    }

    fun claudeCancel() = _state.update { it.copy(claudeLink = null) }

    suspend fun claudeCode(code: String): Boolean = change(ModelConnection.CLAUDE, tr("That code didn't work"), after = { _state.update { it.copy(claudeLink = null) }; reread() }) {
        claudeSaid(api.claudeCode(code.trim()), tr("Signed in to Claude"))
    }

    suspend fun claudeUseSubscription(): Boolean = change(ModelConnection.CLAUDE, tr("Couldn't change it")) {
        claudeSaid(api.claudeUse("subscription"), tr("Bots now run on your Claude subscription"))
    }

    suspend fun claudeUseKey(): Boolean = change(ModelConnection.CLAUDE, tr("Couldn't change it")) {
        claudeSaid(api.claudeUse("api-key"), tr("Bots now run on your API key"))
    }

    suspend fun claudeSaveKey(key: String): Boolean = change(ModelConnection.CLAUDE, tr("Couldn't change it")) {
        claudeSaid(api.claudeSaveKey(key.trim()), tr("Saved. Bots now run on your API key"))
    }

    suspend fun claudeRemoveKey(): Boolean = change(ModelConnection.CLAUDE, tr("Couldn't remove it")) {
        claudeSaid(api.claudeRemoveKey(), tr("API key removed"))
    }

    /** How many bots are at work now, asked fresh before Sign out, since signing out stops them. */
    suspend fun claudeRunning(): Int = try {
        api.setup().running
    } catch (e: CancellationException) {
        throw e
    } catch (_: Exception) {
        0
    }

    suspend fun claudeSignOut(): Boolean = change(ModelConnection.CLAUDE, tr("Couldn't sign out")) {
        api.claudeLogout()
        ConnectionNote(tr("Signed out of Claude"), warn = false)
    }

    // An API key: Mistral's, or the OpenAI project key's

    private fun keyOf(of: ModelConnection): ModelKeyConnection = when (of) {
        ModelConnection.OPENAI_KEY -> ModelKeyConnection.OpenAI
        ModelConnection.MISTRAL -> ModelKeyConnection.Mistral
        else -> throw IllegalArgumentException("$of has no API key")
    }

    private fun keep(of: ModelConnection, key: ModelApiKey) = _state.update { s ->
        s.copy(setup = s.setup?.let { if (of == ModelConnection.MISTRAL) it.copy(mistralApiKey = key) else it.copy(openaiProjectKey = key) })
    }

    /** Verify and save: true once botdot took it (the box closes), else the note says why. */
    suspend fun saveKey(of: ModelConnection, key: String): Boolean = change(of, tr("Couldn't change it")) {
        keep(of, api.saveModelApiKey(keyOf(of), key.trim()))
        null
    }

    /** Verify key: a refusal reads the key's state again, since botdot may have marked it. */
    suspend fun verifyKey(of: ModelConnection): Boolean = change(of, tr("Couldn't change it"), after = { ok ->
        if (!ok) runCatching { api.modelApiKey(keyOf(of)) }.onSuccess { keep(of, it) }.onFailure { if (it is CancellationException) throw it }
        reread()
    }) {
        keep(of, api.verifyModelApiKey(keyOf(of)))
        null
    }

    suspend fun removeKey(of: ModelConnection): Boolean = change(of, tr("Couldn't change it")) {
        keep(of, api.removeModelApiKey(keyOf(of)))
        null
    }

    private suspend fun vibe(action: suspend () -> VibePlan) = change(ModelConnection.VIBE, tr("Couldn't change it")) {
        val plan = action()
        _state.update { it.copy(setup = it.setup?.copy(vibePlan = plan)) }
        null
    }

    suspend fun vibeStart(): Boolean = vibe { api.vibeStart() }
    suspend fun vibeCancel(): Boolean = vibe { api.vibeCancel() }
    suspend fun vibeSignOut(): Boolean = vibe { api.vibeSignOut() }
    suspend fun waitForVibe() {
        api.followVibeSignIn({ say(ModelConnection.VIBE, ConnectionNote(it, warn = true)) }) { plan ->
            if (_state.value.setup?.vibePlan?.login == null) return@followVibeSignIn false
            if (!_state.value.busy(ModelConnection.VIBE)) {
                say(ModelConnection.VIBE, null)
                _state.update { it.copy(setup = it.setup?.copy(vibePlan = plan)) }
                if (plan.login == null) reread()
            }
            true
        }
    }

    // Google

    private fun keep(google: GoogleSignIn) = _state.update { s -> s.copy(setup = s.setup?.copy(agyGoogle = google)) }

    /** A failed step while signing in (or a failed check) reads the sign-in again: the attempt may have ended. */
    private suspend fun google(refreshOnError: Boolean = false, action: suspend () -> GoogleSignIn): Boolean {
        val signingIn = _state.value.googleLink != null
        return change(ModelConnection.GOOGLE, tr("Couldn't change it"), after = { ok ->
            if (!ok && (refreshOnError || signingIn)) runCatching { api.googleSignIn() }.onSuccess { keep(it) }.onFailure { if (it is CancellationException) throw it }
            reread()
        }) {
            keep(action())
            null
        }
    }

    suspend fun googleStart(): Boolean = google { api.googleStart() }
    suspend fun googlePaste(code: String): Boolean = google { api.googlePaste(code.trim()) }
    suspend fun googleCancel(): Boolean = google { api.googleCancel() }
    suspend fun googleCheck(): Boolean = google(refreshOnError = true) { api.googleCheck() }
    suspend fun googleSignOut(): Boolean = google { api.googleSignOut() }

    // ChatGPT (Android's ChatgptControls)

    private fun keepPlan(plan: ChatgptPlan) = _state.update { s -> s.copy(setup = s.setup?.copy(chatgpt = plan)) }

    /** The plan as botdot says it now; once no sign-in waits, the link goes and the setup is read again. */
    private suspend fun planRead(plan: ChatgptPlan) {
        keepPlan(plan)
        if (!plan.signingIn) {
            _state.update { it.copy(chatgptLink = null, chatgptManual = false) }
            reread()
        }
    }

    /** One tap on ChatGPT, and the plan read again after it. */
    private suspend fun chatgpt(action: suspend () -> ConnectionNote?): Boolean = change(ModelConnection.CHATGPT, tr("Connection needs a check"), after = {}) {
        val said = action()
        planRead(api.chatgptPlan())
        said
    }

    /** Continue with ChatGPT: a new account ([id] null) or one to sign in again, its page to open in the browser. */
    suspend fun chatgptSignIn(id: String?, consent: Boolean): Boolean = chatgpt {
        val started = api.chatgptLogin(id, consent, catching = false)
        _state.update { it.copy(chatgptLink = started.url, chatgptManual = false) }
        null
    }

    /** The address the browser was left on, pasted back. */
    suspend fun chatgptPaste(address: String): Boolean = chatgpt { api.chatgptPaste(address.trim()); null }

    fun chatgptPasteInstead() = _state.update { it.copy(chatgptManual = true) }

    suspend fun chatgptCancel(): Boolean = chatgpt { api.chatgptCancel(); null }
    suspend fun chatgptCheck(id: String): Boolean = chatgpt { api.chatgptCheck(id); null }
    suspend fun chatgptSignOut(id: String): Boolean = chatgpt {
        if (api.chatgptSignOut(id).revoked) null else ConnectionNote(tr("Disconnect botdot in ChatGPT Settings to finish signing out."), warn = true)
    }
    suspend fun chatgptBackground(id: String, allowed: Boolean): Boolean = chatgpt { api.chatgptBackground(id, allowed); null }

    /** Setup's Use: the model becomes the default and the Chief's. */
    suspend fun chatgptUse(model: String): Boolean = chatgpt {
        api.chatgptForSetup(model)
        _state.update { it.copy(chatgptChosen = model) }
        null
    }

    /**
     * While a sign-in waits, the plan is read every 1.5 s, since the browser finishes it; ends once none waits. A read
     * that answers while a tap on ChatGPT is at work is dropped: the tap reads the plan after itself.
     */
    suspend fun chatgptWait() {
        while (_state.value.setup?.chatgpt?.signingIn == true) {
            delay(1500)
            try {
                val plan = api.chatgptPlan()
                if (!_state.value.busy(ModelConnection.CHATGPT)) planRead(plan)
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                // Keep waiting: the browser can still finish.
            }
        }
    }

    // Other providers (Android's ProviderSettings and ProviderSetupForm)

    private fun updateForm(change: (ProviderForm) -> ProviderForm) = _state.update { s -> s.copy(providerForm = s.providerForm?.let(change)) }

    /** Opens the box on the first preset not connected yet (with an older server's one provider, the saved one); returns its saved address. */
    fun providerOpen(): String {
        val s = _state.value
        val setup = s.setup ?: return ""
        val presets = setup.providers
        if (presets.isEmpty()) return ""
        val saved = setup.claude.savedProviders
        val first = (if (setup.claude.mixed) presets.firstOrNull { p -> saved.none { it.preset == p.id } } else presets.firstOrNull { p -> saved.any { it.preset == p.id } })
            ?: presets.first()
        val form = ProviderForm(presets, first, saved, s.features?.contains(ModelConnectionsState.PROVIDER_MODEL_CATALOG) == true)
        _state.update { it.copy(providerForm = form) }
        return form.savedOf(first.id)?.url.orEmpty()
    }

    fun providerClose() = _state.update { it.copy(providerForm = null) }

    /** Another preset: the models forgotten; returns its saved address. */
    fun providerChoose(id: String): String {
        val form = _state.value.providerForm ?: return ""
        if (form.busy || id == form.preset.id) return form.savedOf(form.preset.id)?.url.orEmpty()
        val preset = form.presets.firstOrNull { it.id == id } ?: return ""
        updateForm { it.copy(preset = preset, catalog = null, main = "", helper = "", error = "") }
        return form.savedOf(id)?.url.orEmpty()
    }

    /** The key or the address changed: the models loaded for the old ones are forgotten. */
    fun providerEdited() = updateForm { it.copy(catalog = null, error = "") }
    fun providerMain(id: String) = updateForm { it.copy(main = id) }
    fun providerHelper(id: String) = updateForm { it.copy(helper = id) }

    /** Load models, then Use it: true once the provider is saved (the box closes), else the box says why. */
    suspend fun providerGo(key: String, address: String): Boolean {
        val form = _state.value.providerForm ?: return false
        if (!form.canGo(key, address)) return false
        val url = form.url(address)
        val reuse = form.reuseKey(key, address)
        if (form.catalog?.models.isNullOrEmpty()) {
            updateForm { it.copy(loading = true, error = "") }
            try {
                val result = if (form.hasCatalog) api.claudeProviderModels(form.preset.id, key, url, reuse) else {
                    val previous = form.savedOf(form.preset.id)?.takeIf { it.url == null || it.url == url?.trimEnd('/') }
                    val known = listOfNotNull(previous?.big, previous?.small, form.preset.big, form.preset.small).filter { it.isNotBlank() }.distinct()
                    ProviderModelCatalog(known.map { ProviderModel(it, it) }, previous?.big ?: form.preset.big, previous?.small ?: form.preset.small)
                }
                val error = when {
                    result.models.isEmpty() -> tr("No models available from this provider.")
                    result.limited -> tr("Model list unavailable. Showing known models.")
                    else -> ""
                }
                updateForm { it.copy(catalog = result, main = result.main, helper = result.helper, error = error) }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                updateForm { it.copy(error = e.message ?: tr("Couldn't load")) }
            } finally {
                updateForm { it.copy(loading = false) }
            }
            return false
        }
        updateForm { it.copy(saving = true, error = "") }
        try {
            val status = api.claudeSaveProvider(form.preset.id, key, url, form.main, form.helper.ifEmpty { form.main }, reuse)
            val mixed = _state.value.setup?.claude?.mixed == true
            say(ModelConnection.PROVIDERS, claudeCouldNotTell(status)?.let { ConnectionNote(it, warn = true) }
                ?: ConnectionNote(if (mixed) tr("Connected. Its models are in the Model list.") else tr("Saved. Bots now run on it"), warn = false))
            _state.update { it.copy(providerForm = null) }
            reread()
            return true
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            updateForm { it.copy(error = e.message ?: tr("Couldn't change it")) }
            return false
        } finally {
            updateForm { it.copy(saving = false) }
        }
    }

    /** An older server's saved provider, used again. */
    suspend fun providerUse(): Boolean = change(ModelConnection.PROVIDERS, tr("Couldn't change it")) {
        val name = _state.value.setup?.claude?.provider?.name.orEmpty()
        claudeSaid(api.claudeUse("provider"), tr("Bots now run on {name}", "name" to name))
    }

    /** Takes [preset] away; "" the one of an older server. */
    suspend fun providerRemove(preset: String): Boolean = change(ModelConnection.PROVIDERS, tr("Couldn't remove it")) {
        claudeSaid(api.claudeRemoveProvider(preset.ifEmpty { null }), tr("Provider removed"))
    }

    // Custom connections (Android's CustomResponsesControls)

    private fun updateCustom(change: (CustomForm) -> CustomForm) = _state.update { s -> s.copy(customForm = s.customForm?.let(change)) }

    private fun keepCustom(connections: List<CustomResponsesConnection>) = _state.update { s -> s.copy(setup = s.setup?.copy(customResponses = connections)) }

    /** Add connection ([id] null), or Edit one. */
    fun customOpen(id: String?) {
        val entry = id?.let { i -> _state.value.customConnections.firstOrNull { it.id == i } }
        say(ModelConnection.CUSTOM, null)
        _state.update { it.copy(customForm = CustomForm(entry?.id, hasKey = entry?.hasKey == true)) }
    }

    fun customCancel() = _state.update { it.copy(customForm = null) }

    /** The address or the key changed, or a model was picked: the models found are forgotten, as Android's resetModels. */
    fun customEdited() = updateCustom { it.copy(choices = emptyList(), noModels = false) }

    private fun customKey(key: String, clearKey: Boolean): String? = if (clearKey) "" else key.take(CustomForm.KEY_MAX).takeIf { it.isNotEmpty() }
    private fun customProtocol(protocol: String): String? = protocol.takeIf { _state.value.allowsCustomChat }

    /** Load models: what botdot finds at the address, or that it found none. */
    suspend fun customLoadModels(url: String, key: String, clearKey: Boolean, apiType: String) {
        val form = _state.value.customForm ?: return
        if (!form.canLoad(url)) return
        updateCustom { it.copy(choices = emptyList(), noModels = false, working = tr("Loading models…"), error = "") }
        try {
            val found = api.discoverResponsesModels(form.id, url.take(CustomForm.URL_MAX), customKey(key, clearKey), customProtocol(apiType))
            updateCustom { it.copy(choices = found, noModels = found.isEmpty()) }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            updateCustom { it.copy(error = e.message ?: tr("Couldn't change it")) }
        } finally {
            updateCustom { it.copy(working = "") }
        }
    }

    /** Verify and save: true once botdot took it (the box closes), else the box says why. */
    suspend fun customSave(name: String, url: String, model: String, key: String, clearKey: Boolean, apiType: String): Boolean {
        val form = _state.value.customForm ?: return false
        if (!form.canSave(name, url, model)) return false
        updateCustom { it.copy(working = tr("Checking…"), error = "") }
        try {
            val saved = api.saveCustomResponses(form.id, name.take(CustomForm.NAME_MAX), url.take(CustomForm.URL_MAX), model.take(CustomForm.MODEL_MAX),
                customKey(key, clearKey), customProtocol(apiType))
            keepCustom(saved)
            _state.update { it.copy(customForm = null) }
            reread()
            return true
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            updateCustom { it.copy(error = e.message ?: tr("Couldn't change it")) }
            return false
        } finally {
            updateCustom { it.copy(working = "") }
        }
    }

    suspend fun customRemove(id: String): Boolean = change(ModelConnection.CUSTOM, tr("Couldn't change it")) {
        keepCustom(api.removeCustomResponses(id))
        null
    }
}
