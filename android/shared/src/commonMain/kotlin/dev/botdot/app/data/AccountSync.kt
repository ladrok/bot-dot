package dev.botdot.app.data

import kotlinx.coroutines.CancellationException

/**
 * The account's language (#645) and Advanced (ADR 205) as a phone follows them on its feed: both read again on each
 * "hello" (the feed connected), the language also when another app switched it (its `language` event). Android's
 * BotDotApp and the iPhone's HomeStore follow the feed with it.
 */
object AccountSync {
    /** Whether [ev] has the language or Advanced read again. */
    fun asks(ev: FeedEvent): Boolean = ev.type == "hello" || I18n.event(ev) != null

    /** Reads what [ev] asks for ([asks]) from [api]; the language stays as it was while botdot doesn't answer. */
    suspend fun follow(api: Api, ev: FeedEvent) {
        if (!asks(ev)) return
        val features = try { api.version().features } catch (e: CancellationException) { throw e } catch (e: Exception) { null }
        I18n.sync(api, features)
        if (ev.type == "hello") Advanced.sync(api, features)
    }
}
