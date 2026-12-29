package dev.botdot.app.data

import kotlinx.coroutines.Job
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch

/**
 * Needs you on the iPhone, for the botdot of [home]: its [NeedsDesk] on the same shared [Store] as Home, and the live
 * feed while the screen is open, so that a card answered elsewhere, or withdrawn by its bot, goes from the list as it
 * does on Android. [watch] hands the screen a new [NeedsState] after every change, on the main thread. [close] it when
 * the screen goes. With a [chat], the same for the cards that wait inside that chat.
 * [openApps] opens Apps for the card of that id, where the screen can: only there has such a card its Open Apps.
 */
class NeedsYouStore(home: HomeStore, chat: String?, openApps: ((String) -> Unit)?) {

    private val scope = MainScope()
    private val store = home.store
    private val api = home.api
    // With a chat ("chief", a bot's id, "group:<id>"): the cards at its end and those its messages name (ChatPlace).
    private val desk = NeedsDesk(store, api, scope, chat, openApps = openApps, time = { shortClock(it) })

    /** In a chat: the ids of the cards each of its messages names, which stand under them and not at its end. */
    fun namedHere(lists: List<List<String>>) = desk.namedHere(lists)

    init {
        // The live feed: a card answered elsewhere, or withdrawn by its bot, goes from the list.
        scope.followFeed(api, store)
        if (chat != null) scope.launch { desk.load() } // Needs you reads its lists itself
    }

    /** Calls [onChange] with Needs you now and after every change, until the returned job is cancelled or [close]. */
    fun watch(onChange: (NeedsState) -> Unit): Job = scope.launch { desk.state.collect { onChange(it) } }

    /** Pull to refresh. */
    @Throws(Exception::class)
    suspend fun refresh() = desk.load()

    /** A tap on a card's button ([NeedsDesk.press]): the address to open in the browser, for a Connect with a sign-in page. */
    @Throws(Exception::class)
    suspend fun press(key: String, button: String): String? = desk.press(key, button)

    /** "Approve N" above the cards. */
    @Throws(Exception::class)
    suspend fun approveAll() = desk.approveAll()

    /** The type picked on a login's card. */
    fun choose(key: String, type: String) = desk.choose(key, type)

    /** A login's new fields, saved in the Vault: whether it was saved. */
    @Throws(Exception::class)
    suspend fun saveLogin(key: String, type: String, username: String, secret: String, master: String): Boolean = desk.saveLogin(key, type, username, secret, master)

    /** The line above a login's new fields when its save replaces the login its bot already uses; null otherwise. */
    fun replacesLine(key: String, type: String, username: String): String? = desk.replacesLine(key, type, username)

    /** Bitwarden's master password: whether it unlocked. */
    @Throws(Exception::class)
    suspend fun unlock(master: String): Boolean = desk.unlock(master)

    /** The answers typed on a question's card. */
    @Throws(Exception::class)
    suspend fun answer(key: String, answers: List<String>) { desk.answer(key, answers) }

    /** Back in the app, after a sign-in page in the browser. */
    @Throws(Exception::class)
    suspend fun back() = desk.back()

    fun close() {
        desk.close()
        scope.cancel()
    }
}
