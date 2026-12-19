package dev.botdot.app.data

import kotlinx.coroutines.Job
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import io.ktor.http.Url
import kotlinx.io.files.Path

/**
 * The Board on the iPhone, for the botdot of [home]: its [BoardDesk] on the same shared [Store] as Home, and the live
 * feed while the screen is open, so a tile's new value comes in by itself, as on Android. [watch] hands the screen a
 * new [BoardState] after every change, on the main thread. [close] it when the screen goes.
 */
class BoardStore(private val home: HomeStore) {
    private val scope = MainScope()
    private val desk = BoardDesk(home.store, home.api, scope)
    private val bots = home.store.bots
    private val tiles = home.store.dashboard
    private val api = home.api

    init {
        scope.followFeed(home.api, home.store)
    }

    /** Calls [onChange] with the Board now and after every change, until the returned job is cancelled or [close]. */
    fun watch(onChange: (BoardState) -> Unit): Job = scope.launch { desk.state.collect { onChange(it) } }

    fun width(points: Float) = desk.width(points)

    /**
     * The tile Home's page asked for (a tap on it, [HomeTileTaps.boardTile]), once: its heading shown and its group
     * opened, and its key to scroll to. Null when none was asked for, or the Board doesn't have it; until the Board is
     * read the tile is kept, for the next try.
     */
    fun reveal(): String? {
        val id = home.tileTaps.boardTile ?: return null
        if (tiles.value.value == null) return null
        home.tileTaps.takeBoardTile()
        return id.takeIf { desk.reveal(it) }
    }

    /** The name of the bot [id], for its chat's title when a chat tile opens it; null when the list doesn't know it. */
    fun botName(id: String): String? = bots.value.value?.firstOrNull { it.id == id }?.name
    /**
     * The bot a chat block of the tile [tile] opens (Android's TileControls.openChat): the tile's bot, by its id; null
     * when the tile has none or the list doesn't know it, and the block is not drawn.
     */
    fun chatBot(tile: String): Bot? {
        val id = tiles.value.value?.tiles?.firstOrNull { it.id == tile }?.bot ?: return null
        return bots.value.value?.firstOrNull { it.id == id }
    }
    /** The app in front ([on]) or in the background: the Board is read only while it is in front. */
    fun active(on: Boolean) = desk.active(on)
    fun filter(name: String) = desk.filter(name)

    /**
     * A picture block's image (a camera snapshot, [Block.src]) saved under [root], in a folder of this botdot and
     * session: its file's path. A new snapshot (its address's ?v=…) takes the old one's place.
     */
    @Throws(Exception::class)
    suspend fun picture(src: String, root: String): String {
        val server = Url(api.baseUrl).let { Session.originOf(it.protocol.name, it.host, it.port) }
        val name = ReplyPictures.place(src.substringBefore('?'), null)
        val dest = Path(root, ReplyPictures.place(server, api.session?.token(server)), name)
        api.downloadTo(src, dest)
        return dest.toString()
    }

    /** The refresh button, and a pull: every tile read again. */
    @Throws(Exception::class)
    suspend fun refresh() = desk.load(all = true)

    /** A tap on a tile; what is left for the screen to do ([BoardTap]). [asked]: its question was answered yes. */
    @Throws(Exception::class)
    suspend fun tap(key: String, asked: Boolean): BoardTap = desk.tap(key, asked)

    @Throws(Exception::class)
    suspend fun setSwitch(key: String, block: String, on: Boolean) = desk.setSwitch(key, block, on)

    @Throws(Exception::class)
    suspend fun setNumber(key: String, block: String, value: Double) = desk.setNumber(key, block, value)

    @Throws(Exception::class)
    suspend fun choose(key: String, block: String, option: Int) = desk.choose(key, block, option)

    @Throws(Exception::class)
    suspend fun press(key: String, block: String) = desk.press(key, block)

    /** The colour wheel at [hex]; [done] once it is let go (only then is the tile drawn again from botdot's answer). */
    @Throws(Exception::class)
    suspend fun setColor(key: String, block: String, hex: String, done: Boolean) = desk.setColor(key, block, hex, done)

    /** Drag to move: [from] let go where [onto] is; false when it can't go there ([BoardDesk.drop]). */
    @Throws(Exception::class)
    suspend fun drop(from: String, onto: String): Boolean = desk.drop(from, onto)

    @Throws(Exception::class)
    suspend fun remove(key: String, withTiles: Boolean) = desk.remove(key, withTiles)

    /** A Building card's ✕ (Stop or Dismiss); false when botdot refused ([BoardDesk.endBuild]). */
    @Throws(Exception::class)
    suspend fun endBuild(id: String): Boolean = desk.endBuild(id)

    /** A failed build's Try again; false when botdot refused ([BoardDesk.buildAgain]). */
    @Throws(Exception::class)
    suspend fun buildAgain(id: String): Boolean = desk.buildAgain(id)

    @Throws(Exception::class)
    suspend fun askChange(key: String, text: String): Boolean = desk.askChange(key, text)

    /** One of the four sizes from the change sheet; null when it took, else botdot's refusal ([BoardDesk.resize]). */
    @Throws(Exception::class)
    suspend fun resize(key: String, size: String): String? = desk.resize(key, size)

    @Throws(Exception::class)
    suspend fun answer(suggestion: String, add: Boolean) = desk.answer(suggestion, add)

    fun close() {
        desk.close()
        scope.cancel()
    }
}
