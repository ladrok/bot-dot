package dev.botdot.app.data

/** An MCP server the Chief proposed on the card [ask] (ADR 266), which the owner has not added yet. */
data class ServerProposal(val ask: String, val name: String, val url: String) {
    companion object {
        /** botdot's own rule of one address (lib/custom-servers.js sameAddress). */
        private fun same(a: String, b: String) = a.trimEnd('/').equals(b.trimEnd('/'), ignoreCase = true)

        /**
         * The proposal that waits: the card [opened] Apps was opened from, else the first. None for a server that is
         * among [servers] already, nor while they are not read (null), as on a botdot that has none of them.
         */
        fun waiting(asks: List<Ask>?, servers: List<CustomServer>?, opened: String? = null): ServerProposal? {
            if (servers == null) return null
            val all = asks.orEmpty().filter { a -> a.kind == "connect-app" && a.mode == "server" && a.serverUrl.isNotBlank() && servers.none { same(it.url, a.serverUrl) } }
            return (all.firstOrNull { it.id == opened } ?: all.firstOrNull())?.let { ServerProposal(it.id, it.appName, it.serverUrl) }
        }
    }
}

/**
 * Apps' "Add by address" as it stands on the screen, the same on Android and the iPhone: what its fields hold, whether it
 * is [open], and the proposal it was filled in [from]. The [key] is typed here only, never in a chat or on a card.
 */
data class ServerForm(val name: String = "", val url: String = "", val key: String = "", val open: Boolean = false, val from: ServerProposal? = null) {
    /** Name and address are the Chief's as they came: the form says so. */
    val suggested: Boolean get() = from != null && name == from.name && url == from.url
    /** A proposed server's form stands first on the page, in view as Apps opens. */
    val onTop: Boolean get() = from != null
    val canAdd: Boolean get() = url.isNotBlank()
    private val touched: Boolean get() = key.isNotEmpty() || if (from != null) !suggested else name.isNotEmpty() || url.isNotEmpty()

    fun withName(name: String) = copy(name = name)
    fun withUrl(url: String) = copy(url = url)
    fun withKey(key: String) = copy(key = key)
    fun toggled() = copy(open = !open)

    /** What waits now is [proposal]: the form is filled in with it, unless the owner typed in it; empty and closed once it waits no more. */
    fun offered(proposal: ServerProposal?): ServerForm = when {
        touched || proposal == from -> this
        proposal == null -> ServerForm()
        else -> ServerForm(proposal.name, proposal.url, open = true, from = proposal)
    }

    /** botdot kept the server [sent]: empty again, or filled in with the next [proposal]; what came into the form meanwhile stays. */
    fun added(sent: ServerForm, proposal: ServerProposal?): ServerForm = if (copy(open = sent.open) == sent) ServerForm().offered(proposal) else this

    /**
     * Adds the server, answering the card it was filled in from: [servers] with it, at once and before the lists are read
     * again, and the cards that wait read anew, so its card proposes it no more. Throws botdot's refusal.
     */
    @Throws(Exception::class)
    suspend fun add(api: Api, store: Store, servers: List<CustomServer>?): List<CustomServer> {
        val added = api.addCustomServer(name.trim(), url.trim(), key.trim(), from?.ask)
        store.needs.refresh()
        return servers.orEmpty().filter { it.id != added.id } + added
    }

    companion object {
        fun empty() = ServerForm()
    }
}
