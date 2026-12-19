package dev.botdot.app.data

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonPrimitive

/**
 * A tap that sends, written once for the Board's page (BoardDesk) and Home's (HomeTileTaps), as Android's TileTaps: a
 * switch shows its new value at once, the tile says "Asked …" for a moment ([flash]) when it asks its bot, and botdot's
 * answer is drawn, saying when the bot was busy. Botdot's refusal is thrown, for the screen to say.
 */
internal object TileSend {
    suspend fun send(api: Api, store: Store, t: Tile, on: Boolean?, flash: (String, String) -> Unit): TileTap {
        if (on != null) replace(store, t.copy(value = JsonPrimitive(on), look = t.look?.let { l -> l.copy(dot = l.dot?.copy(filled = on)) }))
        val bot = store.bots.value.value?.firstOrNull { it.id == t.bot }?.name
        if (t.asks) flash(t.id, tileAsked(bot, queued = false))
        val a = api.tapTile(t.id, on)
        a.tile?.let { replace(store, it) }
        // Its bot was busy: the tile says so in place of "Asked …".
        if (a.queued) flash(t.id, tileAsked(bot, queued = true))
        return a
    }

    /** The tile as botdot now says it is, in the store every screen draws from. */
    fun replace(store: Store, t: Tile) = store.dashboard.change { d -> d.copy(tiles = d.tiles.map { if (it.id == t.id) t else it }) }
}

/** What Home's tiles say after a tap: the word under a tile for a moment ([said], "Asked Home Keeper"), and a button that just worked, popping once ([popped]). */
data class TileWords(val said: Map<String, String> = emptyMap(), val popped: Set<String> = emptySet())

/**
 * A tap on a tile of Home's page (ADR 283), as Android's homeTap: a tile that waits for the owner's OK is for Needs
 * you, a switch or a button is sent here ([TileSend]), and any other tile is opened on the Board's page at that tile
 * ([boardTile], which the Board takes once it can show it). [words]: what the tiles say after a tap.
 */
class HomeTileTaps(private val scope: CoroutineScope, private val api: Api, private val store: Store) {
    private val _words = MutableStateFlow(TileWords())
    val words: StateFlow<TileWords> = _words.asStateFlow()

    /** The tile the Board's page is to show when it opens ([HomeTap.OnBoard]); the Board takes it ([takeBoardTile]). */
    var boardTile: String? = null
        private set

    /** The tile the Board is to show, once: null when none was asked for. */
    fun takeBoardTile(): String? = boardTile.also { boardTile = null }

    /**
     * A tap on the tile [id] ([HomeTap.of]); [asked]: its question was answered yes. A tap that sends is sent here, and a
     * tile for the Board is kept in [boardTile]; what is left for the screen is in what it returns: Needs you, the
     * Board, or the question first. A send botdot refuses throws, with its words, once the Board was read again.
     */
    @Throws(Exception::class)
    suspend fun tap(id: String, asked: Boolean): HomeTap {
        val d = store.dashboard.value.value ?: return HomeTap.Quiet
        val t = d.tiles.firstOrNull { it.id == id } ?: return HomeTap.Quiet
        val a = HomeTap.of(t, d.pending.any { it.id == id }, store.bots.value.value.orEmpty().map { it.id }, asked)
        when (a) {
            is HomeTap.OnBoard -> boardTile = a.id
            is HomeTap.Send -> send(t, a.on)
            else -> {}
        }
        return a
    }

    private suspend fun send(t: Tile, on: Boolean?) {
        try {
            TileSend.send(api, store, t, on, ::flash)
            if (t.look?.tap == "act" && !t.asks) pop(t.id)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            try { store.dashboard.refresh() } catch (c: CancellationException) { throw c } catch (_: Exception) {}
            throw ApiException(e.message ?: tr("That didn't work"))
        }
    }

    /** A tile's word for a moment after a tap; a later word stays its own time. */
    private fun flash(id: String, text: String) {
        _words.update { it.copy(said = it.said + (id to text)) }
        scope.launch { delay(BoardDesk.FLASH_MS); _words.update { if (it.said[id] == text) it.copy(said = it.said - id) else it } }
    }

    private fun pop(id: String) {
        _words.update { it.copy(popped = it.popped + id) }
        scope.launch { delay(POP_MS); _words.update { it.copy(popped = it.popped - id) } }
    }

    companion object {
        /** How long a button that worked stays popped, as Android's HomeTile. */
        const val POP_MS = 180L
    }
}
