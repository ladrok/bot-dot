package dev.botdot.app.data

import kotlinx.atomicfu.locks.SynchronizedObject
import kotlinx.atomicfu.locks.synchronized

/**
 * The newest page of each chat the app opened lately, kept in memory so that a chat opened again (from a notification,
 * the list or a shortcut) draws at once and botdot's page replaces it quietly (#2067). Memory only, for one account at
 * a time, and bounded: the newest page of the last [LIMIT] chats.
 *
 * Whoever opens a chat asks with the botdot it is on ([account]: its address). Another one's account takes everything
 * away, so does [clear] (signing out), and nothing of one account is ever drawn in another's. A page is only the
 * newest of its chat; botdot's own page, read as the chat comes on screen, always wins, and "New" ([BotChatState.newFirst])
 * still comes from botdot.
 *
 * A live event for a chat that is not on screen marks its page [isStale]: it is drawn all the same, for a moment.
 * Chats keep a page as they are left and as botdot's page comes; a chat is named as its notifications name it:
 * "bot:<id>", "chief:<chatId>", "group:<id>".
 *
 * Signing out ([clear]) starts a new [generation]. A chat takes the generation as it is created and keeps its page with
 * it; a page kept with an older one is dropped. Botdot's address is the same for whoever signs in next, and a chat that
 * was open when the app signed out writes its page as it is closed, after the pages were cleared: that page is the
 * previous person's, and it must never come back (ADR 028).
 */
class ChatPages(private val limit: Int = LIMIT) : SynchronizedObject() {
    /** A bot's newest runs, newest first, and whether there is nothing older. */
    class KeptBot(val runs: List<Run>, val noOlder: Boolean)

    /** A group's newest items, oldest first, and whether older ones are left on the server. */
    class KeptGroup(val items: List<GroupItem>, val more: Boolean)

    private class Kept(val page: Any, var stale: Boolean = false)

    private var account: String? = null
    private var current = 0
    // Oldest looked at first: a chat read or kept goes to the end.
    private val kept = LinkedHashMap<String, Kept>()

    /** What a chat takes as it is created, and keeps its page with: [clear] makes it another one. */
    val generation: Int get() = synchronized(this) { current }

    /** How many chats are kept. */
    val size: Int get() = synchronized(this) { kept.size }

    fun bot(account: String, botId: String): KeptBot? = read(account, "bot:$botId") as? KeptBot

    /** [runs] as a chat holds them, newest first: the newest page of them is kept. */
    fun keepBot(account: String, botId: String, runs: List<Run>, generation: Int) =
        put(account, generation, "bot:$botId", KeptBot(runs.take(BotChat.PAGE), noOlder = runs.size < BotChat.PAGE))

    fun chief(account: String, chatId: String): ChiefChat? = read(account, "chief:$chatId") as? ChiefChat

    /** The last page of its messages, where they stand in the whole chat ([ChiefChat.offset]). */
    fun keepChief(account: String, chat: ChiefChat, generation: Int) {
        val cut = chat.messages.size - ChiefDesk.PAGE
        put(account, generation, "chief:${chat.id}", if (cut <= 0) chat else chat.copy(offset = chat.offset + cut, messages = chat.messages.drop(cut)))
    }

    fun group(account: String, groupId: String): KeptGroup? = read(account, groupKey(groupId)) as? KeptGroup

    /** [items] oldest first, as a chat holds them: the newest page of them is kept. */
    fun keepGroup(account: String, groupId: String, items: List<GroupItem>, more: Boolean, generation: Int) =
        put(account, generation, groupKey(groupId), KeptGroup(items.takeLast(GroupChat.PAGE), more || items.size > GroupChat.PAGE))

    /** Whether something happened to [chat] after its page was kept (it is drawn all the same). */
    fun isStale(account: String, chat: String): Boolean = synchronized(this) { this.account == account && kept[chat]?.stale == true }

    /** A live event: the page of the chat it is about is stale from now on. */
    fun handle(ev: FeedEvent) {
        val d = ev.data
        val chat = when {
            ev.type == "reset" -> return synchronized(this) { kept.values.forEach { it.stale = true } }
            ev.type == "bot_message" -> (d["to"] as? kotlinx.serialization.json.JsonObject)?.str("id")?.let { "bot:$it" }
            ev.type.startsWith("run_") -> d.str("botId").takeIf { it.isNotEmpty() }?.let { "bot:$it" }
            ev.type.startsWith("chief_") || ev.type == "plan_closed" || ev.type == "rating" -> d.str("chatId").takeIf { it.isNotEmpty() }?.let { "chief:$it" }
            ev.type.startsWith("group_") -> d.str("groupId").takeIf { it.isNotEmpty() }?.let { groupKey(it) }
            else -> null
        } ?: return
        synchronized(this) { kept[chat]?.stale = true }
    }

    /** Signed out, or another botdot: nothing is kept, and what a chat opened until now keeps later is dropped. */
    fun clear() = synchronized(this) { kept.clear(); account = null; current++ }

    private fun read(account: String, chat: String): Any? = synchronized(this) {
        if (!forAccount(account)) return null
        kept.remove(chat)?.also { kept[chat] = it }?.page
    }

    private fun put(account: String, generation: Int, chat: String, page: Any) {
        synchronized(this) {
            // A chat of before the last sign-out: its page is not for whoever is here now.
            if (generation != current) return
            forAccount(account)
            kept.remove(chat)
            kept[chat] = Kept(page)
            while (kept.size > limit) kept.remove(kept.keys.first())
        }
    }

    /** True when [account] is the one that is kept; for another, what was kept is dropped. */
    private fun forAccount(account: String): Boolean {
        if (this.account == account) return true
        kept.clear()
        this.account = account
        return false
    }

    companion object {
        /** The most chats kept. */
        const val LIMIT = 20
    }
}
