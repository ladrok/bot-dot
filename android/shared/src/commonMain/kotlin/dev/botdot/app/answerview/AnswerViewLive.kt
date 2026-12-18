package dev.botdot.app.answerview

import dev.botdot.app.data.Api
import dev.botdot.app.data.TileTicks
import kotlinx.coroutines.flow.first
import kotlinx.atomicfu.locks.SynchronizedObject
import kotlinx.atomicfu.locks.synchronized
import kotlinx.coroutines.CancellationException
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/**
 * Live numbers in answer views (#1630, ADR 264 amendment, ADR 071), for both phones: a kpi, gauge, sparkline, chart or table that
 * names a tile of the Board (`tile`, with `bind`) shows the tile's values over the ones the bot wrote. The server fills them in
 * (POST /api/dashboard/live, as a page's blocks are) and gives each node back read by the same validator; a null is a tile that is
 * gone, waits for the owner or can't be read, and the written values then stay with nothing said. This holds only what the apps
 * share: which nodes bind, what is asked and how the answer is read.
 */
object AnswerViewLive {
    const val FEATURE = "ui-live"
    val BOUND = setOf("kpi", "gauge", "sparkline", "chart", "table")

    fun isBound(n: ViewNode) = n.type in BOUND && !n.text("tile").isNullOrEmpty()

    /** A node that binds, and the path it stands at in its view (`0`, then `.i` for each child: the paths the drawing gives). */
    class At(val path: String, val node: ViewNode)

    fun boundIn(root: ViewNode, path: String = "0"): List<At> =
        (if (isBound(root)) listOf(At(path, root)) else emptyList()) + root.children.orEmpty().flatMapIndexed { i, c -> boundIn(c, "$path.$i") }

    /** What is asked: the nodes as the validator kept them, and the bot whose reply it is (of tiles of one title, that bot's first). */
    fun body(bot: String?, nodes: List<ViewNode>): JsonObject = buildJsonObject {
        if (!bot.isNullOrEmpty()) put("bot", bot)
        put("nodes", JsonArray(nodes.map { it.toJson() }))
    }

    /**
     * What the server answered, read for each node asked: the node with the tile's values, read again by [views] (the same rules
     * as a fence's), or null where there are none. An answer that can't be read is all nulls.
     */
    fun filled(views: AnswerViews, asked: List<ViewNode>, answer: String): List<ViewNode?> {
        val list = (StrictJson.parse(answer) as? JsonObject)?.get("nodes") as? JsonArray ?: return asked.map { null }
        return asked.mapIndexed { i, n ->
            val raw = list.getOrNull(i) as? JsonObject ?: return@mapIndexed null
            val fence = buildJsonObject { put("alt", "x"); put("root", raw) }.toString()
            ((views.validate(fence) as? ViewResult.Drawn)?.root)?.takeIf { it.type == n.type }
        }
    }

    /** The ids of the tiles the server read, to ask again when the live feed says one changed. */
    fun tiles(answer: String): Set<String> =
        ((StrictJson.parse(answer) as? JsonObject)?.get("tiles") as? JsonArray).orEmpty().mapNotNull { (it as? JsonPrimitive)?.takeIf { p -> p.isString }?.content }.toSet()

    /** What [AnswerLiveMemory] keeps [n]'s answer by, in [bot]'s chat (null: the Chief's or a group's). */
    fun key(bot: String?, n: ViewNode): String = "${bot.orEmpty()}\u0000${n.toJson()}"

    /**
     * [n]'s live values asked of botdot ([Api.answerLive]) for [bot]'s chat, and kept in [AnswerLiveMemory]; null where botdot
     * couldn't be asked: the written values stay, with nothing said.
     */
    @Throws(Exception::class)
    suspend fun ask(api: Api, views: AnswerViews, bot: String?, n: ViewNode): AnswerLiveMemory.Got? {
        val answer = try { api.answerLive(body(bot, listOf(n))) } catch (e: CancellationException) { throw e } catch (e: Exception) { return null }
        return AnswerLiveMemory.Got(filled(views, listOf(n), answer).firstOrNull(), tiles(answer)).also { AnswerLiveMemory.put(key(bot, n), it) }
    }

    /**
     * Whether a change the live feed tells of (`dashboard`, with the tile's id; null: the Board itself) asks [got] again: the
     * Board changed, or a tile it read.
     */
    fun asksAgain(tile: String?, got: AnswerLiveMemory.Got?): Boolean = tile == null || got?.tiles?.contains(tile) == true

    /** How many changes the live feed has told of so far ([TileTicks]): where a wait for the next one starts ([changed]). */
    fun ticked(ticks: TileTicks): Long = ticks.value.value.second

    /**
     * Waits until the live feed tells of a change after the [since]th that asks [got] again ([asksAgain]), for a screen that
     * follows [TileTicks] itself (the iOS app); its count, for the next wait. [TileTicks] keeps only the newest change: when
     * more than one came since, those in between are unknown, and it asks again.
     */
    @Throws(Exception::class)
    suspend fun changed(ticks: TileTicks, since: Long, got: AnswerLiveMemory.Got?): Long =
        ticks.value.first { (tile, n) -> n > since && (n > since + 1 || asksAgain(tile, got)) }.second
}

/**
 * What this app run knows of the live nodes: the last answer for a component, so that a chat drawn again shows it at once.
 * Locked: an answer may be kept from the thread botdot's answer came on while a screen reads it on the main one.
 */
object AnswerLiveMemory : SynchronizedObject() {
    class Got(val node: ViewNode?, val tiles: Set<String>)
    private val got = LinkedHashMap<String, Got>()
    fun of(key: String): Got? = synchronized(this) { got[key] }
    fun put(key: String, g: Got) = synchronized(this) {
        got.remove(key)
        got[key] = g
        while (got.size > CAP) got.remove(got.keys.first())
    }
    const val CAP = 300
}
