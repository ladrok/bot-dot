package dev.botdot.app.data

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * A value tile's alert (ADR 303, #1935): the server says it in the owner's words and whether the value is past the mark;
 * the app draws a bell and the words as they come, and a server without alerts sends none.
 */
class TileAlertTest {
    private fun tile(extra: String = "") = Api.JSON.decodeFromString(Tile.serializer(), """{"id":"t1","kind":"value","title":"Orders today"$extra}""")

    @Test fun aTileWithAnAlertKeepsItsWordsAndWhetherTheValueIsPastTheMark() {
        val t = tile(""","alert":{"op":"above","value":100,"text":"Alerts above 100","passed":true}""")
        assertEquals("Alerts above 100", t.alert?.text)
        assertTrue(t.alert?.passed == true)
    }

    @Test fun anAlertWithAWordsMarkIsReadToo() {
        val t = tile(""","alert":{"op":"changed","value":"locked","text":"Alerts when it changes from locked","passed":false}""")
        assertEquals("Alerts when it changes from locked", t.alert?.text)
        assertTrue(t.alert?.passed == false)
    }

    @Test fun aTileWithoutAnAlertOrFromAnOlderServerHasNone() {
        assertNull(tile().alert)
        assertNull(tile(""","alert":null""").alert)
    }
}
