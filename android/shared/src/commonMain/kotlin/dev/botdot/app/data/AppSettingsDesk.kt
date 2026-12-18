package dev.botdot.app.data

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonObject

/** Claude's row in a word or two: what bots run on, or that they can't. */
fun claudeValue(c: ClaudeStatus): String = if (c.mixed) {
    // Claude's own connection first, then the providers connected beside it (ADR 267); signed out while bots run on a
    // provider, only the providers: the hint under the row says Claude can be signed in too (#2107).
    if (c.claudeOutOnProvider) c.providers.orEmpty().joinToString(", ") { it.name } else (listOf(if (c.claudeOnKey) tr("API key") else if (c.claudeOut) tr("Not signed in") else c.email ?: tr("Signed in")) + c.providers.orEmpty().map { it.name }).joinToString(", ")
} else when {
    c.onApiKey -> tr("API key")
    c.onProvider -> c.provider!!.name
    !c.loggedIn -> tr("Not signed in")
    else -> c.email ?: tr("Signed in")
}

/** The rules of the app's Settings (#636), drawn by Android's SettingsScreen and the iPhone's SettingsView. */
object AppSettingsRules {
    /** A bot can override just the reasoning level, or keep the account's level if its own model offers it. */
    fun botModelSummary(info: SettingsInfo, model: String?, effort: String?): String {
        val selected = info.shownModel(model.orEmpty()).ifEmpty { info.settings.defaultModel }
        val level = info.shownEffort(effort.orEmpty(), selected).ifEmpty { info.settings.defaultEffort }
        return info.summary(selected, level)
    }

    /** The account's default Model: Claude Code's own first. */
    fun models(info: SettingsInfo): List<Option> = listOf(Option("", info.defaultModelLabel())) + info.models.map { Option(it.id, it.label.ifBlank { it.id }, it.group) }

    /** The account's default Reasoning: Claude Code's own first. */
    fun efforts(info: SettingsInfo, model: String = info.settings.defaultModel): List<Option> =
        listOf(Option("", if (info.provider == null && !info.mixed) tr("Claude Code's default") else tr("Default"))) + info.availableEfforts(model).map { Option(it.id, it.label) }

    /** The background model's row (ADR 357), from a server that has it. */
    const val BACKGROUND_MODEL = "background-model"
    fun showsBackgroundModel(features: List<String>?): Boolean = features?.contains(BACKGROUND_MODEL) == true

    /**
     * The background model's choices (ADR 357): Automatic choice, then every model the pickers offer but Google's (a short
     * background call never runs on the Antigravity CLI).
     */
    fun backgroundModels(info: SettingsInfo): List<Option> = listOf(Option("", tr("Automatic choice"))) +
        info.models.filter { it.provider != "agy-google" && !it.id.startsWith("agy:") }.map { Option(it.id, it.label.ifBlank { it.id }, it.group) }

    /** A removed provider falls back to Automatic for background calls (ADR 357). */
    fun backgroundModelLabel(info: SettingsInfo): String = info.shownModel(info.settings.backgroundModel.orEmpty())
        .let { if (it.isEmpty()) tr("Automatic choice") else info.modelLabel(it) }

    /** The model pickers search from a dozen models on. */
    fun searchesModels(count: Int): Boolean = count >= 12

    // A version such as 5.4 stays one word, so it never matches 4.5.
    private val modelSearchBoundary = Regex("""[\s_:/-]+""")

    /** The models whose name, id or provider hold every word of [query]: all of them for a blank one. */
    fun searchModels(options: List<Option>, query: String): List<Option> {
        val words = query.lowercase().split(modelSearchBoundary).filter { it.isNotEmpty() }
        return options.filter { o -> "${o.label} ${o.id} ${o.group.orEmpty()}".lowercase().let { text -> words.all { it in text } } }
    }

    /** botdot's address as its row says it: without the scheme and the last slash. */
    fun address(baseUrl: String): String = baseUrl.removePrefix("https://").removePrefix("http://").trimEnd('/')
}

/** A bot with its own model or level, as Settings → Models lists it: the line says what it runs on now. */
class BotModel(val id: String, val name: String, val summary: String)

/** Settings → Usage at one moment: the timeframe picked, and botdot's answer for it, or why there is none. */
class UsageState(val preset: Usage.Preset = Usage.Preset.WEEK, val answer: Usage.Answer? = null, val error: String? = null)

/**
 * The app's Settings at one moment, as the iPhone draws them (#1370): what botdot said of the account, and which rows
 * show. null parts are not read yet, or not there on this server.
 */
class AppSettingsState(
    val info: SettingsInfo = SettingsInfo(),
    val version: VersionInfo? = null,
    val setup: SetupInfo? = null,
    val session: JsonObject? = null,
    val update: OwnUpdate? = null,
    /** What a waiting version brings (#303). */
    val notes: List<WhatsNew.Entry> = emptyList(),
    val usage: UsageState = UsageState(),
    val address: String = "",
    val savedAt: Int = 0,
    val error: String? = null,
    /** Every bot, as the Store last had them: Models lists those with their own model or level. */
    val bots: List<Bot> = emptyList(),
    /** The model list is being read again, and what that said (an error, or the catalog's), shown under Selected models. */
    val refreshing: Boolean = false,
    val modelStatus: String = "",
    /** Settings → Backups (ADR 158): botdot's answer; null from a server without them, or not read yet. */
    val backups: BackupInfo? = null,
    /** A download of the account being prepared (ADR 158). */
    val preparing: Boolean = false,
) {
    private val features: List<String>? get() = version?.features
    /** Advanced (ADR 205): without it, the models are left out and Usage shows no tokens. */
    val advanced: Boolean get() = Advanced.shows(features, info.settings)
    val models: List<Option> get() = AppSettingsRules.models(info)
    val efforts: List<Option> get() = AppSettingsRules.efforts(info)
    val showsEffort: Boolean get() = advanced && info.canThink(info.settings.defaultModel)
    /** The Models row's value: the default model and its level, with Advanced on (#2309). */
    val modelsValue: String? get() = if (advanced) info.summary(info.settings.defaultModel, info.settings.defaultEffort) else null
    /** The Default model's choice as its picker marks it, and its name. */
    val defaultModel: String get() = info.shownModel(info.settings.defaultModel)
    val defaultModelLabel: String get() = info.modelLabel(defaultModel)
    /** The Reasoning level the picker marks: "" where the model has no such level. */
    val effort: String get() = info.shownEffort(info.settings.defaultEffort, info.settings.defaultModel)
    /** The Background model (ADR 357), from a server that has it, with Advanced on. */
    val showsBackgroundModel: Boolean get() = advanced && AppSettingsRules.showsBackgroundModel(features)
    val backgroundModel: String get() = info.shownModel(info.settings.backgroundModel.orEmpty()).let { id -> if (backgroundModels.any { it.id == id }) id else "" }
    val backgroundModels: List<Option> get() = AppSettingsRules.backgroundModels(info)
    val backgroundModelLabel: String get() = AppSettingsRules.backgroundModelLabel(info)
    /** The server lists every provider's models (provider-model-catalog): Refresh reads the list, else only the levels. */
    internal val discovers: Boolean get() = features?.contains(PROVIDER_MODEL_CATALOG) == true
    /** The refresh button beside Selected models; null: nothing to refresh. */
    val refreshLabel: String? get() = when {
        !(discovers || info.provider?.refreshable == true || info.providers?.any { it.refreshable } == true) -> null
        discovers -> tr("Refresh model list")
        else -> tr("Refresh reasoning levels")
    }
    /** Bots with their own model or level, each with what it runs on. */
    val ownModelBots: List<BotModel> get() = bots.filter { !it.model.isNullOrEmpty() || !it.effort.isNullOrEmpty() }
        .map { BotModel(it.id, it.name, AppSettingsRules.botModelSummary(info, it.model, it.effort)) }
    /** The interface's language (#645), from a server that keeps it. */
    val showsLanguage: Boolean get() = features?.contains(I18n.FEATURE) == true
    val languages: List<Option> get() = I18n.choices.map { Option(it.first, it.second) }
    val language: String get() = I18n.language
    /** Claude's row: what bots run on; null until the setup is read. */
    val claude: String? get() = setup?.claude?.let(::claudeValue)
    /** "Subscription" (ADR 234): a managed machine's billing page, opened in the browser; null: no row. */
    val subscription: String? get() = Subscription.page(features, session)
    /** The Advanced switch, from a server that has it. */
    val showsAdvanced: Boolean get() = features?.contains(Advanced.FEATURE) == true
    /** Usage (#301), from a server that counts it. */
    val showsUsage: Boolean get() = Usage.shows(features)
    /** The timeframes, as Android's: Today, 7 days, 30 days and Custom days. */
    val presets: List<Usage.Preset> get() = Usage.Preset.entries
    val usageRows: List<Usage.Row> get() = usage.answer?.let { Usage.rows(it, advanced) }.orEmpty()
    val usageRange: String? get() = usage.answer?.let(Usage::range)
    val usageNone: String? get() = usage.answer?.takeIf { it.bots.isEmpty() }?.let { Usage.none(advanced) }
    /** The timeframe's totals, only with Advanced on (ADR 205): no tokens without it. */
    val usageTotals: List<Usage.Cell> get() = if (advanced) usage.answer?.totals?.let(Usage::cells).orEmpty() else emptyList()
    /** A bar a day, from two days on, and the first and last day under them. */
    val usageBars: List<Float> get() = usage.answer?.days?.takeIf { it.size > 1 }?.let(Usage::bars).orEmpty()
    val usageFirstDay: String get() = usage.answer?.days?.firstOrNull()?.day?.let(Usage::dayLabel).orEmpty()
    val usageLastDay: String get() = usage.answer?.days?.lastOrNull()?.day?.let(Usage::dayLabel).orEmpty()
    /** The days the answer covers, as Custom's From and To start. */
    val usageFrom: String get() = usage.answer?.from.orEmpty()
    val usageTo: String get() = usage.answer?.to.orEmpty()
    /** Updates (ADR 053): its value, and its words while a version waits or moves. */
    val updateValue: String? get() = update?.value
    val updateText: String? get() = update?.text()?.takeIf { it.isNotEmpty() }
    /** What's new in the version that waits, under Updates. */
    val updateNotes: List<WhatsNew.Entry> get() = if (update?.ready == true) notes else emptyList()
    /** "When" (ADR 271): its three choices, drawn only when the front door's answer has `when`; else the switch. */
    val updateWhens: List<Option> get() = OwnUpdate.WHENS.map { Option(it.first, it.second, null) }
    /** What "Update now" asks before it moves: work stops only for an account the front door says is busy. */
    val updateNowWarning: String get() = if (update?.warnsOnUpdateNow != false) tr("Your account moves to the new version: your bots restart, and work still running stops.")
        else tr("Your account moves to the new version.")
    /** Backups (ADR 158): the row's value, when the last good one was while it fails, and whether it downloads. */
    val backupValue: String? get() = backups?.let { Backups.value(it, preparing) }
    val backupLastGood: String? get() = backups?.let(Backups::lastGood)
    val showsBackupDownload: Boolean get() = backups != null && Backups.downloads(features)
    fun canDownloadBackup(passphrase: String): Boolean = backups?.let { Backups.canDownload(it, passphrase, preparing) } == true
    /** "Feedback to the developers" (#1571, ADR 259): the switch, on a managed machine that asks; null: no switch. */
    val feedbackToDevelopers: Boolean? get() = Feedback.answer(features, session)
    /** Proxy (ADR 171): with Advanced on, from a server that has proxies. */
    val showsProxy: Boolean get() = advanced && Proxies.shows(features)
    /** Backups (ADR 158): once botdot answered about them. */
    val showsBackups: Boolean get() = backups != null
    /** Sign-ins (ADR 028): behind a front door, sign out of this device or everywhere. */
    val showsSignIns: Boolean get() = features?.contains("accounts") == true
    /** Version (#1610): the app's own and the server's, only while Advanced is on; null: no row. */
    fun versionLine(appVersion: String): String? = if (advanced) AppVersionLine.of(appVersion, version) else null

    internal fun copy(
        info: SettingsInfo = this.info, version: VersionInfo? = this.version, setup: SetupInfo? = this.setup, session: JsonObject? = this.session,
        update: OwnUpdate? = this.update, notes: List<WhatsNew.Entry> = this.notes, usage: UsageState = this.usage, savedAt: Int = this.savedAt,
        error: String? = this.error, bots: List<Bot> = this.bots, refreshing: Boolean = this.refreshing, modelStatus: String = this.modelStatus,
        backups: BackupInfo? = this.backups, preparing: Boolean = this.preparing,
    ) = AppSettingsState(info, version, setup, session, update, notes, usage, address, savedAt, error, bots, refreshing, modelStatus, backups, preparing)

    internal companion object {
        const val PROVIDER_MODEL_CATALOG = "provider-model-catalog"
    }
}

/**
 * The app's Settings on the iPhone (#1370), with Android's rules: everything read at once, each pick saved as it is
 * made (one that does not save goes back to what was, and says why), and "Saved" a moment after each.
 */
class AppSettingsDesk(private val api: Api, private val store: Store) {
    private val _state = MutableStateFlow(AppSettingsState(address = AppSettingsRules.address(api.baseUrl)))
    val state: StateFlow<AppSettingsState> = _state.asStateFlow()

    private fun said(e: Exception, otherwise: String) { _state.value = _state.value.copy(error = e.message ?: otherwise) }
    private fun saved() { _state.value = _state.value.copy(savedAt = _state.value.savedAt + 1, error = null) }

    /** Everything Settings shows, at once: over Tailscale one after another would take a round trip each. */
    suspend fun load() {
        coroutineScope {
            launch {
                try {
                    val info = api.settings()
                    _state.value = _state.value.copy(info = info)
                    Advanced.take(_state.value.version?.features, info.settings)
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Exception) {
                    said(e, tr("Couldn't load"))
                }
            }
            launch { runCatching { api.setup() }.onSuccess { _state.value = _state.value.copy(setup = it) } }
            launch { runCatching { api.backups() }.onSuccess { _state.value = _state.value.copy(backups = it) }.onFailure { if (it is CancellationException) throw it } }
            launch {
                val version = runCatching { api.version() }.getOrNull()
                if (version != null) {
                    store.version.set(version)
                    _state.value = _state.value.copy(version = version)
                    Advanced.take(version.features, _state.value.info.settings)
                }
                // Updates and the Subscription: only where the front door says so (ADR 053, ADR 234).
                val session = runCatching { api.frontDoorSession() }.getOrNull()
                val update = if (OwnUpdate.on(version?.features, session)) runCatching { api.ownUpdate() }.getOrNull() else null
                // An older front door has no such route: no notes.
                val notes = if (update?.ready == true) runCatching { api.updateNotes() }.getOrDefault(emptyList()) else emptyList()
                _state.value = _state.value.copy(session = session, update = update, notes = notes)
                if (Usage.shows(version?.features)) firstUsage()
            }
        }
    }

    private suspend fun save(next: AppSettings) {
        try {
            val info = api.saveSettings(next)
            _state.value = _state.value.copy(info = info)
            Advanced.take(_state.value.version?.features, info.settings)
            saved()
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            said(e, tr("Couldn't save"))
        }
    }

    /**
     * Settings → Models opened (#2309): the bots read again, and a connected provider's model list fetched, as Android
     * does each time Models opens, from a server with the catalog.
     */
    suspend fun openModels() {
        coroutineScope {
            launch { bots() }
            val s = _state.value
            val connected = s.info.provider != null || s.info.providers?.isNotEmpty() == true || s.info.catalog?.source == "anthropic-key"
            if (s.discovers && connected) refreshModels()
        }
    }

    /** The bots read again, for Models when it shows again: a bot's own settings may have changed its model. */
    suspend fun bots() {
        store.bots.value.value?.let { _state.value = _state.value.copy(bots = it) }
        runCatching { store.bots.refresh() }.onFailure { if (it is CancellationException) throw it }
        store.bots.value.value?.let { _state.value = _state.value.copy(bots = it) }
    }

    /** Refresh model list (or, from an older server, the reasoning levels): the answer is the new list, or why not. */
    suspend fun refreshModels() {
        if (_state.value.refreshing) return
        _state.value = _state.value.copy(refreshing = true, modelStatus = tr("Loading models…"))
        try {
            val info = if (_state.value.discovers) api.discoverModels() else api.refreshModels()
            // Only the lists: a pick saved while the list was read stays.
            _state.value = _state.value.copy(info = info.copy(settings = _state.value.info.settings), refreshing = false, modelStatus = info.catalog?.error.orEmpty())
        } catch (e: CancellationException) {
            _state.value = _state.value.copy(refreshing = false, modelStatus = "")
            throw e
        } catch (e: Exception) {
            _state.value = _state.value.copy(refreshing = false, modelStatus = e.message ?: tr("Couldn't load"))
        }
    }

    /** The account's default model, saved as it is picked. */
    suspend fun setModel(id: String) = save(_state.value.info.settings.copy(defaultModel = id))

    /** The background model (ADR 357), saved as it is picked; "" is Automatic. */
    suspend fun setBackgroundModel(id: String) = save(_state.value.info.settings.copy(backgroundModel = id))

    /** The account's default reasoning, saved as it is picked. */
    suspend fun setEffort(id: String) = save(_state.value.info.settings.copy(defaultEffort = id))

    /** Advanced (ADR 205): saved by itself; every screen follows at once. */
    suspend fun setAdvanced(on: Boolean) = save(AppSettings(advanced = on))

    /** The interface's language (#645): saved, and every word drawn again in it. */
    suspend fun setLanguage(to: String) {
        if (to == I18n.language) return
        try {
            api.setLanguage(to)
            I18n.sync(api, _state.value.version?.features)
            saved()
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            said(e, tr("Couldn't save"))
        }
    }

    /** "Update automatically" (ADR 053). */
    suspend fun setAutoUpdate(on: Boolean) {
        try {
            _state.value = _state.value.copy(update = api.setAutoUpdate(on))
            saved()
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            said(e, tr("Couldn't change it"))
        }
    }

    /** "When" (ADR 271): `ready`, `night` or `manual`. */
    suspend fun setUpdateWhen(updateWhen: String) {
        try {
            _state.value = _state.value.copy(update = api.setUpdateWhen(updateWhen))
            saved()
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            said(e, tr("Couldn't change it"))
        }
    }

    /** "Update now": the account moves to the version that waits. */
    suspend fun updateNow() {
        try {
            _state.value = _state.value.copy(update = api.updateNow(), error = null)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            said(e, tr("Couldn't update"))
        }
    }

    /** While the account moves to a new version, Updates follows it: read again every [every] ms until it stops moving. */
    suspend fun followUpdate(every: Long) {
        while (_state.value.update?.moving == true) {
            delay(every)
            val next = runCatching { api.ownUpdate() }.onFailure { if (it is CancellationException) throw it }.getOrNull() ?: continue
            _state.value = _state.value.copy(update = next)
        }
    }

    /** "Feedback to the developers" (#1571): sent, then the front door's session read again for the switch. */
    suspend fun setFeedbackToDevelopers(on: Boolean) {
        try {
            api.setFeedbackToDevelopers(on)
            val session = runCatching { api.frontDoorSession() }.onFailure { if (it is CancellationException) throw it }.getOrNull()
            _state.value = _state.value.copy(session = session ?: _state.value.session)
            saved()
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            said(e, tr("Couldn't change it"))
        }
    }

    /**
     * Backups → Download (ADR 158): the account made into one file now, encrypted with [passphrase] typed twice. Where to
     * fetch it once, or null when the two differ or botdot refused (the state says why).
     */
    suspend fun downloadBackup(passphrase: String, again: String): BackupDownloadAsked? {
        Backups.refusal(passphrase, again)?.let { _state.value = _state.value.copy(error = it); return null }
        _state.value = _state.value.copy(preparing = true, error = null)
        return try {
            api.backupDownload(passphrase)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            said(e, tr("Couldn't download"))
            null
        } finally {
            _state.value = _state.value.copy(preparing = false)
        }
    }

    /** Custom days of Usage: the range From and To make, or nothing while they make none. */
    suspend fun showUsage(from: String, to: String, changed: String) {
        val r = Usage.custom(from, to, changed) ?: return
        usage(Usage.Preset.CUSTOM, r)
    }

    // The first answer says the account's today; the 7 days are counted from it.
    private suspend fun firstUsage() {
        try {
            val first = api.usage()
            val r = Usage.rangeOf(Usage.Preset.WEEK, first.today)
            if (r == null) _state.value = _state.value.copy(usage = UsageState(Usage.Preset.WEEK, first)) else usage(Usage.Preset.WEEK, r)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            _state.value = _state.value.copy(usage = UsageState(error = e.message ?: tr("Couldn't load the usage")))
        }
    }

    private suspend fun usage(preset: Usage.Preset, range: Pair<String, String>) {
        try {
            val a = api.usage(range.first, range.second)
            _state.value = _state.value.copy(usage = UsageState(preset, a))
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            _state.value = _state.value.copy(usage = UsageState(preset, _state.value.usage.answer, e.message ?: tr("Couldn't load the usage")))
        }
    }

    /** Another timeframe of Usage: its days counted from the account's today; Custom waits for its days. */
    suspend fun pickUsage(preset: Usage.Preset) {
        if (preset == Usage.Preset.CUSTOM) {
            _state.value = _state.value.copy(usage = UsageState(preset, _state.value.usage.answer, _state.value.usage.error))
            return
        }
        val today = _state.value.usage.answer?.today ?: return
        val r = Usage.rangeOf(preset, today) ?: return
        usage(preset, r)
    }
}
