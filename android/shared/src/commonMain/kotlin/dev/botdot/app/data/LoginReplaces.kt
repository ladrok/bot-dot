package dev.botdot.app.data

/**
 * A login request that replaces a login already shared with its bot (docs/api.md "Login requests", `replaces`, #1818):
 * the card says which one and what stays, and the save sends the entry's own name, so it is updated in place. The web
 * page's side is `loginRequestReplaces` and `loginRequestAsking` in `public/login-requests.js`.
 */
object LoginReplaces {
    /** The line above the new-login fields; null when the save replaces none. */
    fun line(r: LoginRequest): String? = r.replaces?.let {
        tr("Saving replaces the secret of {name}, which {bot} already uses. Its bots and its name stay.", "name" to it.name, "bot" to (r.bot?.name ?: tr("The bot")))
    }

    /** The name a save sends: the replaced login's own, none for a new login (the server names it as the request says). */
    fun nameSent(r: LoginRequest): String? = r.replaces?.name
}
