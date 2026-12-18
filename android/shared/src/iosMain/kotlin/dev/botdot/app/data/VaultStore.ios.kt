package dev.botdot.app.data

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.async
import kotlinx.coroutines.cancel
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import platform.Foundation.NSData

/**
 * The iPhone's Vault (Settings → Passwords on Android): its entries, Bitwarden's state, the server's features and the
 * bots, read as Android's VaultScreen reads them, and the categories folded on this phone ([Settings.foldedVault]).
 * [watch] hands the screen a new [VaultState] on each change, on the main thread. [close] it when the screen goes.
 */
class VaultStore(val api: Api, private val settings: Settings) {
    private val scope = MainScope()
    private val parts = MutableStateFlow(VaultState(null, null, null, emptyList(), emptySet(), null))

    /** Calls [onChange] with the Vault's state now and after every change, until the returned job is cancelled or [close]. */
    fun watch(onChange: (VaultState) -> Unit): Job = scope.launch {
        combine(parts, settings.foldedVault) { p, f -> VaultState(p.items, p.bitwarden, p.features, p.bots, f, p.error) }.collect { onChange(it) }
    }

    private val reading = Mutex()

    /**
     * Reads it all again; what went wrong reading the entries is the state's [VaultState.error]. One read at a time, so
     * an older answer never lands after a newer one.
     */
    @Throws(Exception::class)
    suspend fun refresh() = reading.withLock { read() }

    private suspend fun read() = coroutineScope {
        val version = async { tried { api.version().features }.getOrNull() }
        val bots = async { tried { api.bots() }.getOrNull() }
        val read = tried { coroutineScope { val i = async { api.vault() }; val b = async { api.bitwarden() }; i.await() to b.await() } }
        val now = parts.value
        parts.value = VaultState(
            read.getOrNull()?.first ?: now.items, read.getOrNull()?.second ?: now.bitwarden, version.await() ?: now.features,
            bots.await() ?: now.bots, now.folded, read.exceptionOrNull()?.let { it.message ?: tr("Couldn't load") },
        )
    }

    /** A tap on a category's heading: folds it, or opens it again, on this phone. */
    @Throws(Exception::class)
    suspend fun toggle(category: String) = settings.toggleVaultFolded(category)

    /** Saves the login editor's [form] as [item] (null: a new login), then reads the list again. A refusal throws its sentence. */
    @Throws(Exception::class)
    suspend fun save(item: VaultItem?, form: VaultLogin) {
        form.save(api, item, parts.value.features ?: api.version().features)
        refresh()
    }

    /** Deletes [item] (with Bitwarden: to its trash), then reads the list again. A refusal throws its sentence. */
    @Throws(Exception::class)
    suspend fun delete(item: VaultItem) {
        api.deleteVaultItem(item.id)
        refresh()
    }

    /** Unlocks Bitwarden with its master password, then reads the list again. Null when it opened, else what to say. */
    @Throws(Exception::class)
    suspend fun unlock(master: String): String? {
        val error = tried { api.unlockBitwarden(master) }.exceptionOrNull()?.let(Vault::unlockError)
        refresh()
        return error
    }

    /**
     * Connects Bitwarden with its API key ([server]: us, eu, or custom at [url]), then reads the Vault again. Null when
     * it connected, else what to say. The secret is sent once and kept nowhere here.
     */
    @Throws(Exception::class)
    suspend fun setUp(server: String, url: String, clientId: String, clientSecret: String): String? {
        val error = tried { api.setUpBitwarden(server, url.trim(), clientId.trim(), clientSecret.trim()) }.exceptionOrNull()?.let { it.message ?: tr("Couldn't connect") }
        refresh()
        return error
    }

    /** Sync: Bitwarden reads its vault again, then the list is read. What to say: done, or what went wrong. */
    @Throws(Exception::class)
    suspend fun sync(): String = said(tr("Couldn't do it")) { api.syncBitwarden(); tr("Synced") }

    /** Lock: Bitwarden forgets its master password, then the list is read. What to say: done, or what went wrong. */
    @Throws(Exception::class)
    suspend fun lock(): String = said(tr("Couldn't do it")) { api.lockBitwarden(); tr("Locked") }

    /**
     * Adds an SSH key to Bitwarden's bot-dot folder: the private [key] pasted or read from its file, or, empty, a new one
     * botdot makes; then reads the Vault again. Returns it with its public key. A refusal throws the server's sentence.
     */
    @Throws(Exception::class)
    suspend fun addSshKey(name: String, key: String, bots: List<String>): VaultItem =
        api.addSshKey(name.trim(), key.trim().ifEmpty { null }, bots).also { refresh() }

    /**
     * Adds the file the owner picked ([data], named [fileName]) to Bitwarden's bot-dot folder, sent once, then reads the
     * Vault again. Over 64 KB it is not sent. A refusal throws the server's sentence.
     */
    @Throws(Exception::class)
    suspend fun addFile(name: String, fileName: String, data: NSData, bots: List<String>) {
        Vault.addedFileError(data.length.toLong())?.let { throw ApiException(it) }
        api.addFile(name.trim(), fileName, bytesOf(data), bots)
        refresh()
    }

    /**
     * Which bots may use a card, an identity, an SSH key or a file, and its [category] to a server that keeps them;
     * then reads the Vault again. A refusal throws the server's sentence.
     */
    @Throws(Exception::class)
    suspend fun setBots(item: VaultItem, bots: List<String>, category: String) {
        val features = parts.value.features ?: api.version().features
        api.setVaultBots(item.id, bots, if (VaultTypes.categories(features)) category.trim() else null)
        refresh()
    }

    /** "Remove the file" (#253), then reads the Vault again. What to say: removed, botdot's words when it could not, or what went wrong. */
    @Throws(Exception::class)
    suspend fun removeFile(place: SecretFilePlace): String = said(tr("Couldn't remove it")) { api.removeSecretFile(place.id) ?: tr("Removed") }

    /** Runs [block], reads the Vault again, and says what happened: [block]'s words, or what went wrong ([failed] when botdot said nothing). */
    private suspend fun said(failed: String, block: suspend () -> String): String {
        val r = tried { block() }
        refresh()
        return r.getOrElse { it.message ?: failed }
    }

    fun close() = scope.cancel()

    /** [block]'s answer or its failure; a cancellation (the screen went) is not a failure, and goes on up. */
    private inline fun <T> tried(block: () -> T): Result<T> = runCatching(block).onFailure { if (it is CancellationException) throw it }
}
