package dev.botdot.app.data

/**
 * The Vault's list and its login editor (Settings → Passwords), as the phones draw them: what each entry reads, the
 * search above a long list, the categories with their headings that fold (ADR 213), and what a login's save sends.
 * The words and the rules of a type are [VaultTypes]'; Android's VaultScreen and the iPhone's VaultView draw this.
 */
object Vault {
    /** The mark before an entry's name, by its kind; [unknown] for a kind this app does not know. */
    fun icon(kind: String, unknown: String = "🔑"): String = when (kind) {
        "login" -> "🔑"
        "card" -> "💳"
        "identity" -> "🪪"
        VaultTypes.SSH_KEY -> "🗝️"
        VaultTypes.FILE -> "📄"
        else -> unknown
    }

    /** The lines under an entry's name: a card's brand and digits, an identity's holder, or the lines of its type. */
    fun lines(i: VaultItem, features: Collection<String>?): List<String> = when (i.kind) {
        "card" -> listOf("${i.brand ?: tr("Card")} •••• ${i.last4.orEmpty()}" + (i.expiry?.let { " · " + tr("expires {date}", "date" to it) } ?: "") + " · " + tr("you approve each payment"))
        "identity" -> listOf(listOfNotNull(i.holder, i.email).joinToString(" · "))
        VaultTypes.SSH_KEY -> VaultTypes.sshKeyRows(i)
        VaultTypes.FILE -> VaultTypes.fileRows(i)
        else -> VaultTypes.rows(i, features) // its type before its address, then the line of that type
    }

    /**
     * Which bots may use it, by name, or null for none. A login reaches a bot on the owner's one yes to its request
     * (ADR 192): no warning while none has it yet; any other kind says that no bot may use it.
     */
    fun botsLine(i: VaultItem, bots: List<Bot>): String? {
        val names = i.allowedBots.map { id -> bots.firstOrNull { it.id == id }?.name ?: id }
        if (names.isEmpty() && i.kind == "login") return null
        return if (names.isEmpty()) tr("No bot may use it yet") else tr("Can be used by {names}", "names" to names.joinToString(", "))
    }

    /** Whether the list gets a search field: once it is longer than [VaultTypes.SEARCH_AFTER]. */
    fun searches(items: List<VaultItem>): Boolean = items.size > VaultTypes.SEARCH_AFTER

    /** The entries the search shows: all of them while the list has no field. */
    fun shown(items: List<VaultItem>, query: String): List<VaultItem> =
        if (searches(items)) items.filter { VaultTypes.matches(it, query) } else items

    /** Nothing the search found: the list says "No matches". */
    fun noMatches(items: List<VaultItem>, query: String): Boolean = searches(items) && shown(items, query).isEmpty()

    /** A category of the list: its name ("" for the entries without one, drawn with no heading), whether it is open, and its entries. */
    data class Section(val category: String, val open: Boolean, val items: List<VaultItem>)

    /**
     * The list as drawn ([VaultTypes.groups]): the entries the search shows in their categories, each folded one
     * closed but while a search finds something in it.
     */
    fun sections(items: List<VaultItem>, query: String, folded: Set<String>): List<Section> {
        val searching = searches(items) && query.isNotBlank()
        return VaultTypes.groups(shown(items, query)).map { (c, inIt) -> Section(c, c !in folded || searching, inIt) }
    }

    /** A tap on a category's heading: folded, or open again. */
    fun toggled(folded: Set<String>, category: String): Set<String> = if (category in folded) folded - category else folded + category

    /** The additional exact hosts as typed, "a.example.com, b.example.com". */
    fun hosts(typed: String): List<String> = typed.split(',').map(String::trim).filter(String::isNotEmpty)

    /** What deleting an entry does: to Bitwarden's trash, or out of botdot's own vault. */
    fun deleteWords(bitwarden: Boolean): String =
        if (bitwarden) tr("It moves to Bitwarden's trash, where you can restore it for 30 days.") else tr("Bots can't use it any more.")

    /** What a refused unlock of Bitwarden says: a wrong master password, or the server's sentence. */
    fun unlockError(e: Throwable): String = unlockFailed(e) // Needs you's rule (NeedsDesk.kt)

    /** Why a secret read from a file of [bytes] can't be taken (over [VaultTypes.SECRET_FILE_MAX]), or null. */
    fun secretFileError(bytes: Long): String? = if (bytes > VaultTypes.SECRET_FILE_MAX) tr("That file is too big for Passwords (64 KB at most).") else null

    /** The line at the top of Passwords: what it holds, with Bitwarden connected or without. */
    fun intro(bitwarden: Boolean): String =
        if (bitwarden) tr("Your Bitwarden's bot-dot folder: logins, cards and identities your bots can use without ever seeing them.")
        else tr("Saved logins your bots can use without ever seeing the password.")

    /** What an empty list says, with Bitwarden connected or without. */
    fun empty(bitwarden: Boolean): String =
        if (bitwarden) tr("Nothing in the bot-dot folder yet. Move the logins, cards and identities bots may use into that folder in Bitwarden, or add a login here.")
        else tr("No saved logins yet. Add one so a bot can sign in to a site for you.")

    /** Bitwarden open: its account, how many entries it has, and when it last synced. */
    fun bitwardenLine(b: BitwardenStatus): String =
        "🛡 ${b.email ?: b.server ?: "Bitwarden"} · " + trn(b.items ?: 0, "{n} item", "{n} items") +
            (b.lastSync?.let { " · " + tr("synced {time}", "time" to chatClock(it)) } ?: "")

    /** Bitwarden's servers to connect to: its US and EU clouds, or a self-hosted one at its own address. */
    fun bitwardenServers(): List<Pair<String, String>> = listOf("us" to "bitwarden.com", "eu" to "bitwarden.eu", "custom" to tr("Self-hosted"))

    /** How to connect Bitwarden, above its setup form. */
    val SETUP_WORDS: String get() = tr("Bots will use the logins, payment cards and identities in a folder called bot-dot in your Bitwarden, and nothing else in it. Your master password is only used to unlock and is never saved.\n\n1. In the Bitwarden web vault, open Settings → Security → Keys → View API key.\n2. Copy the client_id and client_secret here.")

    /** Connect can be tapped: the API key's two halves, and a self-hosted server's address. */
    fun canConnect(server: String, url: String, clientId: String, clientSecret: String): Boolean =
        clientId.isNotBlank() && clientSecret.isNotBlank() && (server != "custom" || url.isNotBlank())

    /** Where botdot keeps an entry in a file (#253): written there, or allowed and not written yet, for which bot and when. */
    fun placedLine(f: SecretFilePlace, bots: List<Bot>): String =
        "📍 " + (if (f.written) tr("Placed in") else tr("Allowed, not written yet:")) +
            " ${f.where} (${bots.firstOrNull { it.id == f.botId }?.name ?: f.botId}${if (f.at.isNotEmpty()) ", ${chatClock(f.at)}" else ""})"

    /** What "Remove the file" asks before it deletes it. */
    fun removeFileWords(f: SecretFilePlace): String = tr("botdot deletes {where}. The bot can't write it again without asking you on a card.", "where" to f.where)

    /** Why a file of [bytes] can't be added to Passwords (over [VaultTypes.FILE_MAX_BYTES]), or null. */
    fun addedFileError(bytes: Long): String? =
        if (bytes > VaultTypes.FILE_MAX_BYTES) tr("That file is bigger than 64 KB, the most a file in Passwords can be.") else null

    /** Why an SSH private key read from a file of [bytes] can't be taken (over 64 KB), or null. */
    fun sshKeyFileError(bytes: Long): String? = if (bytes > VaultTypes.SECRET_FILE_MAX) tr("That file is too big for an SSH private key.") else null

    /** The entries of a `GET /api/vault` answer. */
    fun read(json: String): List<VaultItem> = Api.JSON.decodeFromString(json)
}

/**
 * The login editor's fields, for a new login ([of] null) or a saved one. Its Type comes first, the fields of that type
 * follow ([fields]); the secret is write-only: empty keeps the saved one. It draws no switch: every login is usable in
 * its computer and takes a self-signed certificate (ADR 177), and no bots list: a bot gets a login on the owner's yes to
 * its request (ADR 192).
 */
data class VaultLogin(
    val name: String = "",
    val site: String = "",
    val type: String = VaultTypes.LOGIN,
    /** Kept while Other shows no field for it: a login changed to Other and back shows its username again. */
    val username: String = "",
    val secret: String = "",
    val hosts: String = "",
    val category: String = "",
) {
    /** The fields this type asks for. */
    fun fields(features: Collection<String>?, isNew: Boolean): VaultTypes.Fields = VaultTypes.editorFields(type, features, isNew)

    /** Another type picked: one with its own address (a GitHub App's api.github.com) fills an empty address. */
    fun typed(id: String): VaultLogin = copy(type = id, site = VaultTypes.of(id).site?.takeIf { site.isBlank() } ?: site)

    /** A category as typed, cut at what the server keeps ([VaultTypes.CATEGORY_MAX]). */
    fun categorized(typed: String): VaultLogin = copy(category = typed.take(VaultTypes.CATEGORY_MAX))

    /** Save can be tapped: a name and an address, and for a new login its secret. */
    fun canSave(isNew: Boolean): Boolean = name.isNotBlank() && site.isNotBlank() && (!isNew || secret.isNotEmpty())

    /**
     * Saves it as [item] (null: a new login), with what the server keeps ([features]): its type and username as
     * [VaultTypes.sent] says, its category only to a server that keeps them, and its bots left as they are. A refusal
     * throws the server's sentence, to show in the form.
     */
    @Throws(Exception::class)
    suspend fun save(api: Api, item: VaultItem?, features: Collection<String>?) {
        val sent = VaultTypes.sent(type, username, features, saved = item?.type)
        api.saveVaultLogin(item?.id, name.trim(), site.trim(), sent.username, secret, null, Vault.hosts(hosts), sent.type,
            if (VaultTypes.categories(features)) category.trim() else null)
    }

    companion object {
        /** The editor's fields as it opens on [item], or empty for a new login. */
        fun of(item: VaultItem?): VaultLogin = VaultLogin(
            name = item?.name.orEmpty(), site = item?.site.orEmpty(), type = VaultTypes.of(item?.type).id, username = item?.username.orEmpty(),
            hosts = item?.allowedHosts.orEmpty().joinToString(", "), category = item?.category.orEmpty(),
        )
    }
}

/**
 * Everything the iPhone's Vault draws, at one moment. [items] null: not read yet. [features]: the server's, null
 * before it answered. [folded]: the categories folded on this phone. [error]: what went wrong reading it.
 */
class VaultState(
    val items: List<VaultItem>?,
    val bitwarden: BitwardenStatus?,
    val features: List<String>?,
    val bots: List<Bot>,
    val folded: Set<String>,
    val error: String?,
) {
    /** Bitwarden is connected and locked: the list is empty until its master password unlocks it. */
    val locked: Boolean get() = bitwarden?.let { it.configured && !it.unlocked } == true
    /** Bitwarden holds the entries: a save says so, and a deletion moves to its trash. */
    val inBitwarden: Boolean get() = bitwarden?.configured == true
    val searches: Boolean get() = Vault.searches(items.orEmpty())
    /** The search field shows: over a list longer than eight, while Bitwarden is not locked. */
    val showsSearch: Boolean get() = searches && !locked
    fun sections(query: String): List<Vault.Section> = Vault.sections(items.orEmpty(), query, folded)
    fun noMatches(query: String): Boolean = Vault.noMatches(items.orEmpty(), query)
    fun lines(i: VaultItem): List<String> = Vault.lines(i, features)
    fun botsLine(i: VaultItem): String? = Vault.botsLine(i, bots)
    /** A login-kind entry opens its editor; any other kind opens who may use it ([picksBots]). */
    fun edits(i: VaultItem): Boolean = i.kind == "login"
    /** A card, an identity, an SSH key or a file: a tap opens which bots may use it, and its category. */
    fun picksBots(i: VaultItem): Boolean = !edits(i)
    /** Above those bots: what sharing it lets a bot do, and that its details change in Bitwarden. */
    fun botsHint(i: VaultItem): String = VaultTypes.itemBotsHint(i.kind) + " " + tr("Change the details themselves in Bitwarden.")
    /** Where botdot keeps [i] in a file, a line each ([Vault.placedLine]); each has its "Remove the file". */
    fun placed(i: VaultItem): List<String> = i.placedIn.map { Vault.placedLine(it, bots) }
    /** Bitwarden's command-line tool is not on botdot's computer: the list says to install it. */
    val needsInstall: Boolean get() = bitwarden?.let { !it.configured && !it.installed } == true
    /** Bitwarden can be connected: its setup form. */
    val needsSetup: Boolean get() = bitwarden?.let { !it.configured && it.installed } == true
    /** Bitwarden connected and unlocked: its line with Sync and Lock, and a file or an SSH key can be added. */
    val unlocked: Boolean get() = bitwarden?.let { it.configured && it.unlocked } == true
    val bitwardenLine: String? get() = bitwarden?.takeIf { unlocked }?.let(Vault::bitwardenLine)
    /** What Bitwarden says went wrong, for one that is set up. */
    val bitwardenError: String? get() = bitwarden?.takeIf { it.configured }?.error?.takeIf { it.isNotBlank() }
    val intro: String get() = Vault.intro(inBitwarden)
    /** What the list says while it has nothing, or null. */
    val empty: String? get() = if (items?.isEmpty() == true) Vault.empty(inBitwarden) else null
    val addsFiles: Boolean get() = unlocked && VaultTypes.addsFiles(features)
    val addsSshKeys: Boolean get() = unlocked && VaultTypes.addsSshKeys(features)
    /** The Type control: only for a server that keeps types, with its options for [current] ([VaultTypes.options]). */
    val showsType: Boolean get() = VaultTypes.shows(features)
    fun typeIds(current: String?): List<String> = VaultTypes.options(features, current).map { it.first }
    fun typeLabel(id: String): String = VaultTypes.of(id).label
    /** The fields the login editor asks for with [form]'s type, for a new login or a saved one. */
    fun fields(form: VaultLogin, isNew: Boolean): VaultTypes.Fields = form.fields(features, isNew)
    /** The Category field: only for a server that keeps categories, with the ones in use that hold what is typed. */
    val categories: Boolean get() = VaultTypes.categories(features)
    fun suggestions(typed: String): List<String> = VaultTypes.suggestions(items.orEmpty(), typed)
}
