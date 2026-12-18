package dev.botdot.app.data

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/**
 * A connection bots can run their models on, as the first run's Setup and Settings → Accounts and keys list them, in
 * Android's order (ModelSetupScreen). An app draws the ones it has controls for and skips the rest.
 */
enum class ModelConnection { OPENAI_KEY, CHATGPT, MISTRAL, GOOGLE, CUSTOM, CLAUDE }

/** A connection this botdot can't offer, and why: [title] null for Claude Code, whose sentence names it. */
data class UnavailableConnection(val title: String?, val reason: String)

/**
 * Setup's connections (ModelSetupScreen's ModelConnections): [main] shown, [other] folded under "Other connections"
 * (only once a model is connected, and only unused ones: a failed check or a sign-in in progress keeps its controls),
 * [unavailable] under "Unavailable connections".
 */
data class SetupChoices(val main: List<ModelConnection>, val other: List<ModelConnection>, val unavailable: List<UnavailableConnection>) {
    /** Whether an app that has controls only for [drawn] can offer anything here: one that can't sends the owner to Home. */
    fun offersAny(drawn: List<ModelConnection>): Boolean = (main + other).any { it in drawn }
}

/** What a connection's last tap said: an error ([warn]), or what changed. */
data class ConnectionNote(val text: String, val warn: Boolean)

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

    companion object {
        const val CLAUDE_API_KEY = "claude-api-key"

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
}
