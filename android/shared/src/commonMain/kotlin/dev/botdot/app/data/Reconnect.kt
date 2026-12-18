package dev.botdot.app.data

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.decodeFromJsonElement

/**
 * A Reconnect card under the reply of a job's run (#431, docs/api.md "A Reconnect card"): a connected app the run found
 * signed out, at most once a day per app. Its button connects the app as the Connectors screen does. As the web
 * page draws it (public/connectors.js).
 */
@Serializable
data class ReconnectCard(val app: String = "", val name: String = "") {
    /** What the card names: the app's name, or its slug when the server gave none. */
    val label: String get() = name.ifBlank { app }

    companion object {
        /** The cards of a run, as it lists them; an entry that cannot be read, or has no app, is left out. */
        fun list(v: JsonElement?): List<ReconnectCard> = (v as? JsonArray).orEmpty()
            .mapNotNull { e -> (e as? JsonObject)?.let { runCatching { Api.JSON.decodeFromJsonElement<ReconnectCard>(it) }.getOrNull() } }
            .filter { it.app.isNotBlank() }
    }
}

/** Where a Reconnect card's button is (#464): it says so, and is never stuck. An error stays in the card under it. */
enum class ReconnectStep { Ready, Opening, Failed; val button: String get() = when (this) { Ready -> tr("Reconnect"); Opening -> tr("Opening…"); Failed -> tr("Try again") } }

/** A run's Reconnect cards as both phones draw them (#431). */
object Reconnects {
    /** The cards drawn: one whose app has a missing app's card of the bot ([botId], or the Chief's) waiting in Needs you ([asks]) is connected from that card. */
    fun shown(cards: List<ReconnectCard>, asks: List<Ask>, botId: String?): List<ReconnectCard> = cards.filter { !hasConnectCard(asks, botId, it.app) }

    /** The button's tap: connects the app as the Apps screen does; the sign-in address to open, or null when it needs none. Throws with botdot's words. */
    @Throws(Exception::class)
    suspend fun connect(api: Api, card: ReconnectCard): String? = api.connectApp(card.app, another = false).let { link -> link.redirectUrl?.takeIf { !link.noAuth } }

    /** What the card says under its button when the connect failed: botdot's words, else ours. */
    fun failed(card: ReconnectCard, message: String?): String = message?.takeIf { it.isNotBlank() } ?: tr("Couldn't connect {name}.", "name" to card.label)
}
