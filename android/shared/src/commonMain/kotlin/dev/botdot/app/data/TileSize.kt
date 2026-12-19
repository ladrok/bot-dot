package dev.botdot.app.data

import kotlinx.coroutines.CancellationException

/**
 * A tile's size, set from the phone (#2053, ADR 323): the four sizes of the web page's change pop (public/tile-size.js),
 * in its words, as a choice in the tile's change sheet. The server holds one per tile, so every page and app draws the
 * same: PUT /api/dashboard/tiles/:id/size, with `tile-size` in `features`. A botdot from before it offers no choice.
 */
object TileSize {
    const val FEATURE = "tile-size"
    val SIZES = listOf("small", "wide", "big", "row")
    val LABEL: String get() = tr("Size")

    fun shows(features: Collection<String>?): Boolean = FEATURE in features.orEmpty()

    /** The size the tile is drawn at: a tile from before sizes says only whether it is wide; one it doesn't know is small. */
    fun of(t: Tile): String = when {
        t.size == "small" && t.wide -> "wide"
        t.size in SIZES -> t.size
        else -> "small"
    }

    fun words(size: String): String = when (size) {
        "wide" -> tr("Wide")
        "big" -> tr("Big")
        "row" -> tr("Full width")
        else -> tr("Small")
    }

    /**
     * Sets the tile [id] to [size] in the [store] every screen draws from, at once, and saves it; botdot's tile after.
     * Refused, it is drawn back as it was, unless another size was picked meanwhile: null when it took (or had that size
     * already), else what went wrong.
     */
    suspend fun set(api: Api, store: Store, id: String, size: String): String? {
        val t = store.dashboard.value.value?.tiles?.firstOrNull { it.id == id } ?: return null
        if (of(t) == size) return null
        TileSend.replace(store, t.copy(size = size, wide = size != "small"))
        return try {
            TileSend.replace(store, api.setTileSize(id, size))
            null
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            // The Board may have been read again meanwhile: the tile as it is now, at its old size.
            store.dashboard.value.value?.tiles?.firstOrNull { it.id == id }?.takeIf { it.size == size }?.let { TileSend.replace(store, it.copy(size = t.size, wide = t.wide)) }
            e.message ?: tr("That didn't work")
        }
    }
}
