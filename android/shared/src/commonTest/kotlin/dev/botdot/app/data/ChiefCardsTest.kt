package dev.botdot.app.data

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * The cards under the Chief's messages as both phones draw them (#2341): a mail card the server keeps, a prepared card
 * handed out as data, the "Remember these" card, steered messages, quick answers and the cards a message names.
 */
class ChiefCardsTest {
    private fun msg(json: String) = Api.JSON.decodeFromString(ChiefMessage.serializer(), json)
    private val prepared = listOf(MailCard.PREPARED)

    @Test fun aMailCardTheServerKeepsSaysHowItsSendEnded() {
        val m = msg("""{"role":"chief","text":"Drafted","draft":{"to":"ann@example.test","subject":"Dinner","text":"Friday?"},
            "prepared":{"id":"p1","kind":"mail","state":"failed","error":"Gmail said no","from":"me@example.test"}}""")
        val mail = chiefLine(m, 2, "", prepared).mail!!
        assertTrue(mail.prepared, "its buttons tap the server's route")
        assertEquals("me@example.test", mail.from)
        assertEquals("Gmail said no", mail.error)
        assertEquals(listOf("Send now", "Not now"), mail.actions, "a failed send has its buttons again")
        val sending = chiefLine(m.copy(prepared = m.prepared!!.copy(state = "sending")), 2, "", prepared).mail!!
        assertEquals("Sending…", sending.state)
        assertTrue(sending.actions.isEmpty())
        val unknown = chiefLine(m.copy(prepared = m.prepared!!.copy(state = "unknown", error = "Look in Sent mail")), 2, "", prepared).mail!!
        assertEquals("Maybe sent", unknown.state)
        assertEquals("Look in Sent mail", unknown.error)
        assertTrue(unknown.actions.isEmpty())
        val declined = chiefLine(m.copy(prepared = m.prepared!!.copy(state = "declined")), 2, "", prepared).mail!!
        assertEquals("Not sent", declined.state)
        assertTrue(declined.folded, "put away: its text folds")
        val older = chiefLine(m, 2, "", emptyList()).mail!!
        assertFalse(older.prepared, "a botdot without prepared-actions: the buttons are the owner's words")
        assertNull(older.from)
        assertNull(older.error)
    }

    @Test fun aSentMailFoldsItsText() {
        val m = msg("""{"role":"chief","text":"Sent","draft":{"to":"a@example.test","state":"sent","text":"Hi"}}""")
        assertTrue(chiefLine(m, 0, "", emptyList()).mail!!.folded)
        assertFalse(chiefLine(m.copy(draft = m.draft!!.copy(state = "draft")), 0, "", emptyList()).mail!!.folded)
    }

    @Test fun aPreparedCardAsDataIsTheServersWords() {
        val m = msg("""{"role":"chief","text":"An invitation",
            "prepared":{"id":"p2","kind":"invite","state":"ready","lines":["Dinner on Friday","From Ann"],
            "card":{"title":"Invitation","status":"Waiting for you","buttons":[{"answer":"accept","label":"Accept","primary":true},{"answer":"no","label":"Not now"}]}}}""")
        val features = listOf(MailCard.PREPARED, MailCard.PREPARED_CARDS)
        val card = chiefLine(m, 1, "", features).prepared!!
        assertEquals("Invitation", card.title)
        assertEquals(listOf("Dinner on Friday", "From Ann"), card.lines)
        assertEquals("Waiting for you", card.status)
        assertFalse(card.done)
        assertEquals(listOf("Accept", "Not now"), card.buttons.map { it.label })
        assertTrue(card.buttons.first().primary)
        assertNull(chiefLine(m, 1, "", listOf(MailCard.PREPARED)).prepared, "a botdot without prepared-cards")
        val folded = msg("""{"role":"chief","text":"x","prepared":{"kind":"invite","state":"declined","lines":["Dinner","From Ann"],
            "card":{"title":"Invitation","status":"Declined","folded":true}}}""")
        assertEquals(listOf("Dinner"), chiefLine(folded, 1, "", features).prepared!!.lines, "put away: its first line")
        val failed = msg("""{"role":"chief","text":"x","prepared":{"kind":"invite","state":"failed","error":"Calendar refused","lines":["Dinner"],
            "card":{"title":"Invitation","status":"Not answered"}}}""")
        assertEquals("Calendar refused", chiefLine(failed, 1, "", features).prepared!!.error)
        val sent = msg("""{"role":"chief","text":"x","prepared":{"kind":"invite","state":"sent","lines":["Dinner"],"card":{"title":"Invitation","status":"Accepted"}}}""")
        assertTrue(chiefLine(sent, 1, "", features).prepared!!.done)
    }

    @Test fun theRememberTheseCardStandsUnderTheChiefsMessage() {
        val m = msg("""{"role":"chief","text":"From your mail","facts":{"lines":["You live in Gdańsk","You have a dog"]}}""")
        assertEquals(listOf("You live in Gdańsk", "You have a dog"), chiefLine(m, 0, "", listOf(FACTS_CARD)).facts!!.lines)
        assertNull(chiefLine(m, 0, "", emptyList()).facts, "a botdot without facts-card")
        assertNull(chiefLine(m.copy(facts = m.facts!!.copy(state = "dismissed")), 0, "", listOf(FACTS_CARD)).facts, "put away")
    }

    @Test fun whatTheOwnerSteeredIntoAReplyStandsBeforeIt() {
        val m = msg("""{"role":"chief","text":"Done","steered":[{"id":"s1","text":"Faster","at":"2026-11-14T09:00:00Z"},{"id":"s2","text":"And cheaper"}]}""")
        val steered = chiefLine(m, 0, "", emptyList()).steered
        assertEquals(listOf("Faster", "And cheaper"), steered.map { it.text })
        assertTrue(steered[0].foot.startsWith("Steered · "), steered[0].foot)
        assertEquals("Steered", steered[1].foot)
        assertTrue(chiefLine(m.copy(role = "report"), 0, "", emptyList()).steered.isEmpty(), "only a Chief reply is steered")
    }

    @Test fun aCardNamedBySeveralMessagesStandsUnderTheNewest() {
        val named = NamedCards.newest(listOf("0" to listOf("a1b2c3d4", "nothex!!"), "1" to null, "2" to listOf("a1b2c3d4", "0000ffff")))
        assertEquals(listOf("a1b2c3d4", "0000ffff"), named["2"])
        assertEquals(emptyList(), named["0"])
        assertEquals(setOf("a1b2c3d4"), NamedCards.all(listOf(listOf("a1b2c3d4", "x"), null)))
    }

    @Test fun aNamedCardIsItsAskOrItsRequestInNeedsYou() {
        fun card(key: String) = NeedsCard(key, null, key, null, emptyList(), emptyList())
        val cards = listOf(card("a:a1b2c3d4"), card("r:0000ffff"), card("a:11112222"), card("j:b1:j1"))
        assertEquals(listOf("a:a1b2c3d4", "r:0000ffff"), NamedCards.of(cards, listOf("0000ffff", "a1b2c3d4")).map { it.key })
    }
}
