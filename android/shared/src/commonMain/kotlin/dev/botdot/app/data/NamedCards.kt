package dev.botdot.app.data

/**
 * The cards of Needs you a chat message names (`cards`, ADR 252), drawn right under it while they wait: decided once for
 * Android and iOS. A card is an ask or a login request, named by its 8-character id.
 */
object NamedCards {
    private val ID = Regex("^[0-9a-fA-F]{8}$")

    /**
     * Which cards each message of a chat shows, by its key: a card named by several messages stands under the newest
     * alone, as on the web page. [named]: each message's key and `cards`, oldest first.
     */
    fun newest(named: List<Pair<String, List<String>?>>): Map<String, List<String>> {
        val seen = mutableSetOf<String>()
        return named.asReversed().associate { (k, ids) -> k to ids.orEmpty().filter { ID.matches(it) && seen.add(it) } }
    }

    /** The ids of the cards that the messages of a chat name: at its end these cards are left out, as they stand under their message. */
    fun all(lists: List<List<String>?>): Set<String> = lists.flatMap { it.orEmpty() }.filter { ID.matches(it) }.toSet()

    /**
     * The cards of Needs you ([cards], in their order) that [ids] name: the ask or the request of each, and one answered
     * here as its faded line (`d:`), as Android keeps it under the message.
     */
    fun of(cards: List<NeedsCard>, ids: List<String>): List<NeedsCard> {
        val keys = ids.flatMap { listOf("a:$it", "r:$it") }.flatMap { listOf(it, "d:$it") }.toSet()
        return cards.filter { it.key in keys }
    }

    /**
     * Which cards each reply of a bot's or a group's chat shows, by its run's id ([newest]): only a reply that ended well
     * names cards, as on Android. [runs]: the chat's runs, in any order.
     */
    fun ofRuns(runs: List<Run>): Map<String, List<String>> =
        newest(runs.sortedBy { it.startedAt }.map { it.id to it.cards.takeIf { _ -> it.status == "success" } })
}
