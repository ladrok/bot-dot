package dev.botdot.app.ui

import dev.botdot.app.data.Api
import dev.botdot.app.data.ChiefChat
import dev.botdot.app.data.FactsCard
import dev.botdot.app.data.hasFactsCard
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The "Remember these" card under the message of a get-to-know-me look (ADR 290): what the app draws, which lines it
 * sends, and when it draws none. `test/facts-card-web.test.js` holds the web page's side.
 */
class FactsCardTest {
    private val features = listOf("chief", "facts-card")
    private fun messages(json: String) = Api.JSON.decodeFromString(ChiefChat.serializer(), """{"id":"c1","messages":[$json]}""").messages

    private val meet = """{"role":"chief","text":"What I read.","unasked":true,"choices":["Do 1","Do 2","Do 3","Not now"],
        "facts":{"lines":["Works with Anna on Qwotz","Pays rent on the 5th","Flies to Lisbon monthly","Reports to Marek","Coaches football"],"state":"open","future":1}}"""

    @Test fun aMessageWithFactsShowsTheCardAndKeepsItsAnswerButtons() {
        val (m) = messages(meet)
        val card = FactsCard.card(m, features)!!
        assertEquals(5, card.lines.size)
        assertEquals("Works with Anna on Qwotz", card.lines[0])
        assertTrue(FactsCard.open(card))
        assertEquals(listOf("Do 1", "Do 2", "Do 3", "Not now"), m.choices) // the proposals' buttons stay, under the card
    }

    @Test fun strikingTwoOfFiveLinesSendsTheOtherThree() {
        val card = FactsCard.card(messages(meet).first(), features)!!
        assertEquals(listOf(0, 1, 2, 3, 4), FactsCard.keep(card, emptySet()))
        assertEquals(listOf(0, 2, 4), FactsCard.keep(card, setOf(1, 3)))
        assertEquals(emptyList<Int>(), FactsCard.keep(card, setOf(0, 1, 2, 3, 4)))
    }

    @Test fun aSavedCardSaysHowManyWereSaved() {
        val (one, many, already) = messages("""
            {"role":"chief","text":"x","facts":{"lines":["a","b"],"state":"saved","kept":[0],"saved":1,"already":0}},
            {"role":"chief","text":"x","facts":{"lines":["a","b","c"],"state":"saved","kept":[0,1,2],"saved":3,"already":0}},
            {"role":"chief","text":"x","facts":{"lines":["a","b"],"state":"saved","kept":[0,1],"saved":0,"already":2}}""")
        assertEquals("Remembered 1 note", FactsCard.saved(FactsCard.card(one, features)!!))
        assertEquals("Remembered 3 notes", FactsCard.saved(FactsCard.card(many, features)!!))
        assertEquals("These were notes already", FactsCard.saved(FactsCard.card(already, features)!!))
        assertFalse(FactsCard.open(FactsCard.card(one, features)!!))
    }

    @Test fun noCardForACardPutAwayAMessageWithoutOrAServerThatDoesNotKnowIt() {
        val (away, plain, empty, pending) = messages("""
            {"role":"chief","text":"x","facts":{"lines":["a"],"state":"dismissed"}},
            {"role":"chief","text":"Hi"},
            {"role":"chief","text":"x","facts":{"lines":[],"state":"open"}},
            {"role":"chief","text":"x","pending":true,"facts":{"lines":["a"],"state":"open"}}""")
        assertNull(FactsCard.card(away, features)) // Not now: gone in every app
        assertNull(FactsCard.card(plain, features))
        assertNull(FactsCard.card(empty, features))
        assertNull(FactsCard.card(pending, features))
        assertNull(FactsCard.card(messages(meet).first(), listOf("chief"))) // a server that does not announce it
        assertNull(FactsCard.card(messages(meet).first(), null)) // its features not known yet
        assertTrue(hasFactsCard(features))
        assertFalse(hasFactsCard(null))
    }
}
