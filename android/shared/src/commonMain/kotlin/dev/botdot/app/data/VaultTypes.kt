package dev.botdot.app.data

import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/**
 * The type of a login-kind item of the Vault: a login, an API token, any other secret or a GitHub App (docs/api.md
 * "The Vault's items"). The type is a label and the fields its form asks for; a GitHub App is also used by its token
 * alone, which the server makes from its key (#155). This says how an item reads in the
 * list, what the editor and the login request's card ask for, and what a save sends; the screens draw what it
 * says. `VAULT_TYPES` in `public/app.js` is the web page's side, with the same words.
 */
object VaultTypes {
    const val FEATURE = "vault-types"
    const val LOGIN = "login"
    const val API_TOKEN = "api-token"
    const val OTHER = "other"
    const val GITHUB_APP = "github-app"

    /** A GitHub App (#155) is offered only by a server that keeps one: an older one refuses the type. */
    const val GITHUB_APP_FEATURE = "vault-github-app"

    /** The label of the control that picks the type. */
    val CONTROL: String get() = tr("Type")

    /**
     * What a type is called and asks for. [username]: the label of its first field, null where the form has the
     * secret alone. [none]: what the list shows for an item without a username. [multiline]: its secret is a masked
     * box of several lines, which can be read from a file (a private key keeps its line breaks). [feature]: what the
     * server must say before the type is offered. [site]: the address a new one starts with.
     */
    data class Type(val id: String, val label: String, val username: String?, val optional: Boolean, val secret: String, val icon: String, val none: String, val saved: String,
        val multiline: Boolean = false, val feature: String? = null, val site: String? = null)

    val ALL: List<Type> get() = listOf(
        Type(LOGIN, tr("Login"), tr("Username or email"), false, tr("Password"), "👤", tr("(no username)"), tr("secret saved")),
        Type(API_TOKEN, tr("API token"), tr("Token ID"), true, tr("Token"), "🆔", tr("(no token ID)"), tr("token saved")),
        Type(OTHER, tr("Other"), null, false, tr("Secret"), "", "", tr("secret saved"), multiline = true),
        Type(GITHUB_APP, "GitHub App", tr("App ID"), false, tr("Private key (.pem)"), "🐙", tr("(no App ID)"), tr("key saved"), multiline = true, feature = GITHUB_APP_FEATURE, site = "api.github.com"),
    )

    /** Under a GitHub App's App ID: the installation, when it is installed on several accounts. */
    val GITHUB_APP_HINT: String get() = tr("Add /installation ID if it is installed on several accounts.")

    /** A secret read from a file: at most this many bytes (a private key is a few KB). */
    const val SECRET_FILE_MAX = 64 * 1024

    /**
     * The types as the Type control offers them: id to label. A type the server must announce is offered only when it
     * does, or when it is the type of the item already ([current]).
     */
    fun options(features: Collection<String>?, current: String? = null): List<Pair<String, String>> =
        ALL.filter { it.feature == null || features?.contains(it.feature) == true || it.id == current }.map { it.id to it.label }

    /** The type of an item or a request: a login where it has none, or one this app does not know. */
    fun of(type: String?): Type = ALL.firstOrNull { it.id == type } ?: ALL.first()

    /** Whether the server keeps types: only then is there a Type control, and a type to send. */
    fun shows(features: Collection<String>?): Boolean = features != null && FEATURE in features

    /**
     * A login-kind item in the Vault's list, under its name: its type before its address, then the line of that
     * type. From a server before the types it is the one line the list always had.
     */
    fun rows(i: VaultItem, features: Collection<String>?): List<String> {
        val extras = if (i.hasTotp) " · " + tr("two-step code") else ""
        if (!shows(features)) return listOf("${i.site} · ${i.username.ifBlank { tr("(no username)") }}$extras")
        val t = of(i.type)
        val who = if (t.username == null) "" else "${t.icon} ${i.username.ifBlank { t.none }} · "
        return listOf("${t.label} · ${i.site}", "$who🔒 ${t.saved}$extras")
    }

    /** An SSH key of Bitwarden (kind `ssh-key`, docs/api.md): "SSH key", then its fingerprint and that a bot never sees it. */
    const val SSH_KEY = "ssh-key"
    fun sshKeyRows(i: VaultItem): List<String> =
        listOf(tr("SSH key"), (i.fingerprint?.takeIf { it.isNotBlank() }?.let { "$it · " } ?: "") + "🔒 " + tr("for SSH on a bot's computer, never shown to it"))

    /** The owner adds an SSH key from the app (`vault-ssh-key-add`, #160): only with a server that takes one. */
    const val SSH_KEY_ADD_FEATURE = "vault-ssh-key-add"
    fun addsSshKeys(features: Collection<String>?): Boolean = features != null && SSH_KEY_ADD_FEATURE in features

    /** A file of Bitwarden (kind `file`, #157): "File", then its file name, its size and that a bot never sees it. */
    const val FILE = "file"
    fun fileRows(i: VaultItem): List<String> =
        listOf(tr("File"), "${i.fileName.orEmpty()} · ${fileSize(i.size ?: 0)} · 🔒 " + tr("for one command on a bot's computer, never shown to it"))
    fun fileSize(bytes: Long): String = if (bytes < 1024) "$bytes B" else formatIn("", "%.1f KB", bytes / 1024.0)

    /** The owner adds a file from the app (`vault-files`, #157): only with a server that takes one, and at most 64 KB. */
    const val FILES_FEATURE = "vault-files"
    const val FILE_MAX_BYTES = 64 * 1024
    fun addsFiles(features: Collection<String>?): Boolean = features != null && FILES_FEATURE in features
    /** What sharing a file means: it is in the computer for one command, where every bot could read it meanwhile. */
    val FILE_SHARE_NOTE: String get() = tr("Bots that may use this file in a command on the account's computer. botdot puts it there for that one command and removes it afterwards, but every bot on that computer could read it meanwhile.")

    /** Above the bots of a card, an identity, an SSH key or a file: what sharing it lets a bot do. */
    fun itemBotsHint(kind: String): String = when (kind) {
        "card" -> tr("Bots that may pay with this card. You still approve every payment.")
        FILE -> FILE_SHARE_NOTE
        SSH_KEY -> tr("Bots that may use this key for SSH from the account's computer. botdot loads it into an ssh-agent there for one command: no file holds the key, but every bot on that computer could read it meanwhile.")
        else -> tr("Bots that may type these details into forms.")
    }

    /** The two fields that hold the secret of a type. [username] null: the form shows the secret alone. [multiline]: the secret is a box of several lines. */
    data class Fields(val username: String?, val secret: String, val multiline: Boolean = false)

    /** The Vault editor's fields. [isNew]: a new item needs its secret, a saved one keeps it when the field is left empty. */
    fun editorFields(type: String?, features: Collection<String>?, isNew: Boolean): Fields {
        if (!shows(features)) return Fields(tr("Username, email or token ID"), if (isNew) tr("Password, token or key") else tr("New password (empty keeps it)"))
        val t = of(type)
        return Fields(usernameLabel(t), if (isNew) t.secret else tr("New {secret} (empty keeps it)", "secret" to I18n.lower(t.secret)), t.multiline)
    }

    /** The new-login fields of a login request's card. */
    fun requestFields(type: String?, features: Collection<String>?): Fields {
        if (!shows(features)) return Fields(tr("Username or email"), tr("Password"))
        val t = of(type)
        return Fields(usernameLabel(t), t.secret, t.multiline)
    }

    private fun usernameLabel(t: Type): String? = t.username?.let { if (t.optional) tr("{label} (optional)", "label" to it) else it }

    /** What a save sends beside the secret. [type] null: none is sent. [username] null: none is sent, and the server keeps the saved one. */
    data class Sent(val type: String?, val username: String?)

    /**
     * What a save sends for the chosen type: the type, and the username where the type has one. A server from
     * before the types gets no type and the username as typed. [saved]: the type the item has on the server, for a
     * saved item; one this app does not know is drawn as a login, and stays what it is while the owner leaves
     * the Type control on Login.
     */
    fun sent(type: String?, username: String, features: Collection<String>?, saved: String? = null): Sent {
        if (!shows(features)) return Sent(null, username)
        val t = of(type)
        val unknownKept = saved != null && ALL.none { it.id == saved } && t.id == LOGIN
        return Sent(if (unknownKept) null else t.id, if (t.username == null) null else username)
    }

    /**
     * The answer that saves a new item from a login request's card (docs/api.md "Login requests"). [master]: Bitwarden's
     * master password, when it is locked. [replaces]: the id of the login the card said it replaces (`replaces` of the
     * request), so the server updates that item and keeps its name; none for any other save.
     */
    fun requestSave(sent: Sent, password: String, master: String = "", replaces: String? = null): JsonObject = buildJsonObject {
        put("action", "save")
        replaces?.let { put("replaces", it) }
        sent.type?.let { put("type", it) }
        sent.username?.let { put("username", it) }
        put("password", password)
        if (master.isNotEmpty()) put("unlockPassword", master)
    }

    /** Passwords gets a search field once its list is longer than this, like the web page (`VAULT_SEARCH`). */
    const val SEARCH_AFTER = 8

    /**
     * Whether [item] is one the words of [query] name: every word in its name, address, username, the hosts it may be
     * used on, a card's brand and last digits, an identity's holder and e-mail, a file's name, or its category. The web
     * page's `vaultItemMatches` does the same; test/fixtures/vault-search.json holds the cases both check.
     */
    fun matches(item: VaultItem, query: String): Boolean {
        val hay = (listOf(item.name, item.site, item.username) + item.allowedHosts + listOf(item.brand, item.last4, item.holder, item.email, item.fileName, item.category))
            .map { it.orEmpty().lowercase() }
        return query.lowercase().split(Regex("\\s+")).filter { it.isNotEmpty() }.all { w -> hay.any { it.contains(w) } }
    }

    /** Whether the server keeps categories (ADR 213): only then do the editors have the field. */
    const val CATEGORIES_FEATURE = "vault-categories"
    fun categories(features: Collection<String>?): Boolean = features != null && CATEGORIES_FEATURE in features

    /** A category is at most this long, as the server keeps it. */
    const val CATEGORY_MAX = 40

    /**
     * The list in its categories (ADR 213): the items without one first, then each category in alphabetical order, each
     * group's items in the order the Vault lists them. The web page's `vaultGroups` does the same; test/fixtures/vault-search.json
     * holds the cases both check.
     */
    fun groups(items: List<VaultItem>): List<Pair<String, List<VaultItem>>> {
        val by = LinkedHashMap<String, MutableList<VaultItem>>()
        items.forEach { by.getOrPut(it.category) { mutableListOf() }.add(it) }
        return by.entries.sortedWith(compareBy<Map.Entry<String, MutableList<VaultItem>>> { it.key.isNotEmpty() }.thenBy(String.CASE_INSENSITIVE_ORDER) { it.key })
            .map { it.key to it.value.toList() }
    }

    /** The categories in use, to pick from in an editor, without the one typed. */
    fun suggestions(items: List<VaultItem>, typed: String): List<String> =
        groups(items).map { it.first }.filter { it.isNotEmpty() && !it.equals(typed.trim(), ignoreCase = true) && it.contains(typed.trim(), ignoreCase = true) }
}
