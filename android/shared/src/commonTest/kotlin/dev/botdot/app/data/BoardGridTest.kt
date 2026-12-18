package dev.botdot.app.data

import kotlin.test.Test
import kotlin.test.assertEquals

/** The Board's numbers over the keys as one grid (#636, #1505), on Android and on the iPhone: a note's text takes the whole row on a phone. */
class BoardGridTest {
    private fun tile(face: String) = Api.JSON.decodeFromString(Tile.serializer(), """{"id":"t","title":"Notes","look":{"face":[$face]}}""")

    @Test fun aNoteTakesTheWholeRowOnAPhoneAndANumberOneColumn() {
        val note = tile("""{"type":"text","markdown":true,"text":"Buy milk\nCall Ann"}""")
        val kpi = tile("""{"type":"kpi","text":"14"}""")
        val cols = BoardGrid.columns(390f)
        assertEquals(3, cols)
        assertEquals(3, BoardGrid.spanOf(note, cols, 390f))
        assertEquals(1, BoardGrid.spanOf(kpi, cols, 390f))
        assertEquals(2, BoardGrid.spanOf(note, 4, 800f), "wide: two columns")
        assertEquals(listOf(listOf(0), listOf(1)), BoardGrid.rows(listOf(1, 3), cols), "the note starts its own row")
    }
}
