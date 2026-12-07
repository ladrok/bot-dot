package dev.botdot.app.data

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

/** What a tile shows on Home (home-view), the web page's rule (home.js, homeBodyHTML): its own view, else a bigger tile's face. */
class HomeViewTest {
    private fun tile(json: String): Tile = Api.JSON.decodeFromString(Tile.serializer(), json)
    private val face = """[{"type":"kpi","text":"35"},{"type":"kpi","text":"1185"},{"type":"text","text":"Traffic fell"}]"""

    @Test fun aSmallTileShowsItsFirstNumberAndABiggerOneItsWholeFace() {
        assertNull(homeBlocks(tile("""{"id":"p","kind":"custom","size":"small","look":{"face":$face}}""")))
        assertEquals(listOf("35", "1185", "Traffic fell"), homeBlocks(tile("""{"id":"p","kind":"custom","size":"wide","look":{"face":$face}}"""))?.map { it.text })
    }

    @Test fun itsOwnViewOnHomeWinsWhateverItsSize() {
        val t = tile("""{"id":"p","kind":"custom","size":"small","look":{"face":$face,"home":[{"type":"kpi","text":"3","label":"Errors"}]}}""")
        assertEquals(listOf("Errors"), homeBlocks(t)?.map { it.label })
    }

    @Test fun oneNumberAControlAGroupOrAPageStayAsBefore() {
        assertNull(homeBlocks(tile("""{"id":"d","kind":"value","size":"wide","look":{"face":[{"type":"kpi","text":"62"}]}}""")))
        assertNull(homeBlocks(tile("""{"id":"l","kind":"custom","size":"wide","look":{"face":[{"type":"row","blocks":[{"type":"slider","key":"f0.0"}]}]}}""")))
        assertNull(homeBlocks(tile("""{"id":"g","kind":"group","size":"wide","look":{"face":$face}}""")))
        assertNull(homeBlocks(tile("""{"id":"x","kind":"page","size":"big","look":{"face":$face}}""")))
    }

    @Test fun aServerWithoutHomeViewSendsNoHomeAndNothingBreaks() {
        assertNull(tile("""{"id":"p","look":{"face":[]}}""").look?.home)
    }
}
