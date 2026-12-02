package dev.botdot.app.data

/**
 * A login request that replaces a login already shared with its bot (docs/api.md "Login requests", `replaces`, #1818):
 * the card says which one and what stays, and the save sends the entry's own name, so it is updated in place. The web
 * page's side is `loginRequestReplaces` and `loginRequestAsking` in `public/login-requests.js`.
 */
object LoginReplaces {
    /** Whether a save with this username updates the replaced login: the server's upsert matches on site and username, without regard to case. */
    private fun lands(r: LoginRequest, username: String?): ReplacedLogin? =
        r.replaces?.takeIf { (username ?: "").equals(it.username, ignoreCase = true) }

    /** The line above the new-login fields; null when the save replaces none, or the username typed no longer matches the one it would replace. */
    fun line(r: LoginRequest, username: String = r.askedUsername): String? = lands(r, username)?.let {
        tr("Saving replaces the secret of {name}, which {bot} already uses. Its bots and its name stay.", "name" to it.name, "bot" to (r.bot?.name ?: tr("The bot")))
    }

    /**
     * The name a save sends: the replaced login's own, when the save lands on it. None for a new login, and for an edited
     * username, which makes a new item that the server names as the request says (a second item of the same name would
     * leave `api_request` and the Chief unable to tell them apart).
     */
    fun nameSent(r: LoginRequest, sent: VaultTypes.Sent): String? = lands(r, sent.username)?.name
}
