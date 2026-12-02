package dev.botdot.app.data

/**
 * A login request that replaces a login already shared with its bot (docs/api.md "Login requests", `replaces`, #1818):
 * the card says which one and what stays, and the save names it by its id, so the server updates that item. The web
 * page's side is `loginRequestReplaces` and `loginRequestAsking` in `public/login-requests.js`.
 */
object LoginReplaces {
    /**
     * Whether a save, exactly as it will be sent ([sent]: what `VaultTypes.sent` gives for the chosen type and the typed
     * username, the same value the save uses), is of the login the request replaces: its username, without regard to
     * case, and its type are the entry's own (a type with no username field sends none, which is an entry with none; a
     * server from before the types names no type). With another username or type the save is an ordinary one, which the
     * server matches on site and username as it always did.
     */
    fun landsOn(r: LoginRequest, sent: VaultTypes.Sent): Boolean {
        val e = r.replaces ?: return false
        return sent.username.orEmpty().equals(e.username, ignoreCase = true) && (sent.type == null || sent.type == e.type)
    }

    /** The line above the new-login fields; null when the save replaces none. */
    fun line(r: LoginRequest, sent: VaultTypes.Sent): String? = if (!landsOn(r, sent)) null else
        tr("Saving replaces the secret of {name}, which {bot} already uses. Its bots and its name stay.", "name" to r.replaces!!.name, "bot" to (r.bot?.name ?: tr("The bot")))

    /** The id a save names (`replaces` of the save): the replaced login's, when the save is of it; none otherwise. */
    fun idSent(r: LoginRequest, sent: VaultTypes.Sent): String? = if (landsOn(r, sent)) r.replaces?.id else null
}
