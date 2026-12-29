package dev.botdot.app.data

import kotlinx.coroutines.Job
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch

/**
 * A bot's settings on the iPhone (#1370), for the botdot of [home]: its [BotSettingsDesk] on Home's Store. [watch] hands
 * the screen a new [BotSettingsState] after every change, on the main thread. [close] it when the screen goes.
 */
class BotSettingsStore(home: HomeStore, private val botId: String) {
    private val api = home.api
    private val scope = MainScope()
    private val desk = BotSettingsDesk(home.api, botId, home.store, scope)

    /** Calls [onChange] with the settings now and after every change, until the returned job is cancelled or [close]. */
    fun watch(onChange: (BotSettingsState) -> Unit): Job = scope.launch { desk.state.collect { onChange(it) } }

    @Throws(Exception::class)
    suspend fun load() = desk.load()

    /** What the owner changed: saved by itself a moment after the last change. */
    fun edit(change: (BotDraft) -> BotDraft) = desk.edit(change)

    /** Delete, once the owner said yes. A refusal throws its sentence. */
    @Throws(Exception::class)
    suspend fun delete() = desk.delete()

    /** Undo last change (#596): null once done, else why not. */
    @Throws(Exception::class)
    suspend fun undo(): String? = desk.undo()

    fun deleteText(): String = desk.deleteText()

    /** Try again a copy of its files that failed (#556): null once started, else why not. */
    @Throws(Exception::class)
    suspend fun retryMove(): String? = desk.retryMove()

    /** Revoke in Always approved or Rules you lifted: what to say. */
    @Throws(Exception::class) suspend fun revokeJob(jobId: String): String = desk.revokeJob(jobId)
    @Throws(Exception::class) suspend fun revokeGrant(action: String): String = desk.revokeGrant(action)
    @Throws(Exception::class) suspend fun revokeOverride(id: String): String = desk.revokeOverride(id)

    /** Duplicate (#227): what the copy gets, its name, the copy made. */
    fun duplicate(name: String): DuplicateDesk = DuplicateDesk(api, botId, name, scope)

    fun close() = scope.cancel()
}

/** The app's Settings on the iPhone (#1370): its [AppSettingsDesk] on Home's Store. */
class AppSettingsStore(home: HomeStore) {
    private val api = home.api
    private val scope = MainScope()
    private val desk = AppSettingsDesk(home.api, home.store)

    fun watch(onChange: (AppSettingsState) -> Unit): Job = scope.launch { desk.state.collect { onChange(it) } }

    @Throws(Exception::class)
    suspend fun load() = desk.load()

    @Throws(Exception::class)
    suspend fun setModel(id: String) = desk.setModel(id)

    @Throws(Exception::class)
    suspend fun setEffort(id: String) = desk.setEffort(id)

    @Throws(Exception::class)
    suspend fun setBackgroundModel(id: String) = desk.setBackgroundModel(id)

    @Throws(Exception::class)
    suspend fun openModels() = desk.openModels()

    @Throws(Exception::class)
    suspend fun refreshModels() = desk.refreshModels()

    @Throws(Exception::class)
    suspend fun readBots() = desk.bots()

    @Throws(Exception::class)
    suspend fun setAdvanced(on: Boolean) = desk.setAdvanced(on)

    @Throws(Exception::class)
    suspend fun setLanguage(to: String) = desk.setLanguage(to)

    @Throws(Exception::class)
    suspend fun setAutoUpdate(on: Boolean) = desk.setAutoUpdate(on)

    @Throws(Exception::class)
    suspend fun pickUsage(preset: Usage.Preset) = desk.pickUsage(preset)

    /** Usage's Custom days (#2333). */
    @Throws(Exception::class)
    suspend fun showUsage(from: String, to: String, changed: String) = desk.showUsage(from, to, changed)

    /** Updates (#2333): When, Update now, and the section following a move. */
    @Throws(Exception::class)
    suspend fun setUpdateWhen(updateWhen: String) = desk.setUpdateWhen(updateWhen)

    @Throws(Exception::class)
    suspend fun updateNow() = desk.updateNow()

    @Throws(Exception::class)
    suspend fun followUpdate() = desk.followUpdate(10_000)

    @Throws(Exception::class)
    suspend fun setFeedbackToDevelopers(on: Boolean) = desk.setFeedbackToDevelopers(on)

    /** Backups → Download (#2333): where to fetch the file once, or null (the state says why). */
    @Throws(Exception::class)
    suspend fun downloadBackup(passphrase: String, again: String): BackupDownloadAsked? = desk.downloadBackup(passphrase, again)

    /** The download's address, and the session's cookie the front door lets it in with. */
    fun backupUrl(asked: BackupDownloadAsked): String = api.backupUrl(asked)
    fun cookie(): String? = api.sessionCookie()

    fun close() = scope.cancel()
}

/** Settings → Proxy on the iPhone (#2333): its [ProxiesDesk]. */
class ProxiesStore(home: HomeStore) {
    private val scope = MainScope()
    private val desk = ProxiesDesk(home.api)

    fun watch(onChange: (ProxiesState) -> Unit): Job = scope.launch { desk.state.collect { onChange(it) } }

    @Throws(Exception::class) suspend fun load() = desk.load()
    @Throws(Exception::class) suspend fun setDefault(id: String) = desk.setDefault(id)
    @Throws(Exception::class) suspend fun test(id: String) = desk.test(id)
    @Throws(Exception::class) suspend fun testForm(form: ProxyForm, id: String?): ProxyTest = desk.testForm(form, id)
    @Throws(Exception::class) suspend fun save(form: ProxyForm, id: String?): Boolean = desk.save(form, id)
    @Throws(Exception::class) suspend fun remove(id: String): Boolean = desk.remove(id)

    fun close() = scope.cancel()
}

/** Apps on the iPhone (#1370): its [AppsDesk] on Home's Store. [opened]: the card whose Open Apps opened it. */
class AppsStore(home: HomeStore, opened: String?) {
    private val scope = MainScope()
    private val desk = AppsDesk(home.api, home.store, opened)

    fun watch(onChange: (AppsState) -> Unit): Job = scope.launch { desk.state.collect { onChange(it) } }

    /** The MCP server the Chief proposed that waits, now and after every change, for the form ([ServerForm.offered]). */
    fun watchProposal(onChange: (ServerProposal?) -> Unit): Job = scope.launch { desk.proposals.collect { onChange(it) } }
    val proposal: ServerProposal? get() = desk.proposal

    @Throws(Exception::class)
    suspend fun load() = desk.load()

    @Throws(Exception::class)
    suspend fun search(query: String) = desk.search(query)

    /** The sign-in page to open in Safari; null when it connected at once, or could not. */
    @Throws(Exception::class)
    suspend fun connect(slug: String, another: Boolean): String? = desk.connect(slug, another)

    @Throws(Exception::class)
    suspend fun remove(id: String) = desk.remove(id)

    @Throws(Exception::class)
    suspend fun forget(slug: String) = desk.forget(slug)

    @Throws(Exception::class)
    suspend fun revoke(action: String) = desk.revoke(action)

    @Throws(Exception::class)
    suspend fun saveKey(key: String): Boolean = desk.saveKey(key)

    @Throws(Exception::class)
    suspend fun removeKey() = desk.removeKey()

    /** One of the owner's MCP servers added: whether botdot kept it. */
    @Throws(Exception::class)
    suspend fun addServer(form: ServerForm): Boolean = desk.addServer(form)

    @Throws(Exception::class)
    suspend fun removeServer(id: String) = desk.removeServer(id)

    @Throws(Exception::class)
    suspend fun setServerBots(id: String, bots: List<String>) = desk.setServerBots(id, bots)

    fun close() = scope.cancel()
}

/**
 * The first run's model setup and Settings → Accounts and keys on the iPhone (#2329, #2330): a [ModelConnectionsDesk] on [api].
 * [zone] is the phone's time zone, for a botdot with none of its own; null where it is not given (Settings).
 */
class ModelConnectionsStore(api: Api, zone: String?) {
    private val scope = MainScope()
    private val desk = ModelConnectionsDesk(api, zone)

    fun watch(onChange: (ModelConnectionsState) -> Unit): Job = scope.launch { desk.state.collect { onChange(it) } }

    @Throws(Exception::class) suspend fun load() = desk.load()
    @Throws(Exception::class) suspend fun open() = desk.open()
    @Throws(Exception::class) suspend fun finish(name: String): Boolean = desk.finish(name)

    @Throws(Exception::class) suspend fun claudeSignIn(): Boolean = desk.claudeSignIn()
    fun claudeCancel() = desk.claudeCancel()
    @Throws(Exception::class) suspend fun claudeCode(code: String): Boolean = desk.claudeCode(code)
    @Throws(Exception::class) suspend fun claudeUseSubscription(): Boolean = desk.claudeUseSubscription()
    @Throws(Exception::class) suspend fun claudeUseKey(): Boolean = desk.claudeUseKey()
    @Throws(Exception::class) suspend fun claudeSaveKey(key: String): Boolean = desk.claudeSaveKey(key)
    @Throws(Exception::class) suspend fun claudeRemoveKey(): Boolean = desk.claudeRemoveKey()
    @Throws(Exception::class) suspend fun claudeRunning(): Int = desk.claudeRunning()
    @Throws(Exception::class) suspend fun claudeSignOut(): Boolean = desk.claudeSignOut()

    @Throws(Exception::class) suspend fun saveKey(of: ModelConnection, key: String): Boolean = desk.saveKey(of, key)
    @Throws(Exception::class) suspend fun verifyKey(of: ModelConnection): Boolean = desk.verifyKey(of)
    @Throws(Exception::class) suspend fun removeKey(of: ModelConnection): Boolean = desk.removeKey(of)

    @Throws(Exception::class) suspend fun vibeStart(): Boolean = desk.vibeStart()
    @Throws(Exception::class) suspend fun vibeCancel(): Boolean = desk.vibeCancel()
    @Throws(Exception::class) suspend fun vibeSignOut(): Boolean = desk.vibeSignOut()
    @Throws(Exception::class) suspend fun waitForVibe() = desk.waitForVibe()

    @Throws(Exception::class) suspend fun googleStart(): Boolean = desk.googleStart()
    @Throws(Exception::class) suspend fun googlePaste(code: String): Boolean = desk.googlePaste(code)
    @Throws(Exception::class) suspend fun googleCancel(): Boolean = desk.googleCancel()
    @Throws(Exception::class) suspend fun googleCheck(): Boolean = desk.googleCheck()
    @Throws(Exception::class) suspend fun googleSignOut(): Boolean = desk.googleSignOut()

    @Throws(Exception::class) suspend fun chatgptSignIn(id: String?, consent: Boolean): Boolean = desk.chatgptSignIn(id, consent)
    @Throws(Exception::class) suspend fun chatgptPaste(address: String): Boolean = desk.chatgptPaste(address)
    fun chatgptPasteInstead() = desk.chatgptPasteInstead()
    @Throws(Exception::class) suspend fun chatgptCancel(): Boolean = desk.chatgptCancel()
    @Throws(Exception::class) suspend fun chatgptCheck(id: String): Boolean = desk.chatgptCheck(id)
    @Throws(Exception::class) suspend fun chatgptSignOut(id: String): Boolean = desk.chatgptSignOut(id)
    @Throws(Exception::class) suspend fun chatgptBackground(id: String, allowed: Boolean): Boolean = desk.chatgptBackground(id, allowed)
    @Throws(Exception::class) suspend fun chatgptUse(model: String): Boolean = desk.chatgptUse(model)
    @Throws(Exception::class) suspend fun chatgptWait() = desk.chatgptWait()

    fun providerOpen(): String = desk.providerOpen()
    fun providerClose() = desk.providerClose()
    fun providerChoose(id: String): String = desk.providerChoose(id)
    fun providerEdited() = desk.providerEdited()
    fun providerMain(id: String) = desk.providerMain(id)
    fun providerHelper(id: String) = desk.providerHelper(id)
    @Throws(Exception::class) suspend fun providerGo(key: String, address: String): Boolean = desk.providerGo(key, address)
    @Throws(Exception::class) suspend fun providerUse(): Boolean = desk.providerUse()
    @Throws(Exception::class) suspend fun providerRemove(preset: String): Boolean = desk.providerRemove(preset)

    fun customOpen(id: String?) = desk.customOpen(id)
    fun customCancel() = desk.customCancel()
    fun customEdited() = desk.customEdited()
    @Throws(Exception::class) suspend fun customLoadModels(url: String, key: String, clearKey: Boolean, apiType: String) =
        desk.customLoadModels(url, key, clearKey, apiType)
    @Throws(Exception::class) suspend fun customSave(name: String, url: String, model: String, key: String, clearKey: Boolean, apiType: String): Boolean =
        desk.customSave(name, url, model, key, clearKey, apiType)
    @Throws(Exception::class) suspend fun customRemove(id: String): Boolean = desk.customRemove(id)

    fun close() = scope.cancel()
}
