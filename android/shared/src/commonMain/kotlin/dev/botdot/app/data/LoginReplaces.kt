package dev.botdot.app.data

/**
 * A login request that replaces a login already shared with its bot (docs/api.md "Login requests", `replaces`, #1818):
 * the card says which one and what stays, and the save sends the entry's own name, so it is updated in place. The web
 * page's side is `loginRequestReplaces` and `loginRequestAsking` in `public/login-requests.js`.
 */
object LoginReplaces {
    /**
     * Whether a save, exactly as it will be sent ([sent]: what `VaultTypes.sent` gives for the chosen type and the typed
     * username, the same value the save uses), lands on the login the request replaces. The rule is the server's upsert
     * (`lib/vault.js`): a save with a username matches the entry of that username, without regard to case, of whatever
     * type; a save with none (a type with no username field sends none) matches only an entry with no username, and of
     * the same type, unless the save names no type (a server from before the types). Anything else is a new item.
     */
    fun landsOn(r: LoginRequest, sent: VaultTypes.Sent): Boolean {
        val e = r.replaces ?: return false
        val username = sent.username.orEmpty()
        if (username.isNotEmpty()) return username.equals(e.username, ignoreCase = true)
        return e.username.isEmpty() && (sent.type == null || sent.type == e.type)
    }

    /** The line above the new-login fields; null when the save replaces none. */
    fun line(r: LoginRequest, sent: VaultTypes.Sent): String? = if (!landsOn(r, sent)) null else
        tr("Saving replaces the secret of {name}, which {bot} already uses. Its bots and its name stay.", "name" to r.replaces!!.name, "bot" to (r.bot?.name ?: tr("The bot")))

    /**
     * The name a save sends: the replaced login's own, when the save lands on it. None for a new login, and for a save that
     * makes a new item (another username, or a type with no username), which the server names as the request says (a
     * second item of the same name would leave `api_request` and the Chief unable to tell them apart).
     */
    fun nameSent(r: LoginRequest, sent: VaultTypes.Sent): String? = if (landsOn(r, sent)) r.replaces?.name else null
}
