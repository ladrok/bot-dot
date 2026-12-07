package dev.botdot.app.ui

import dev.botdot.app.data.Api
import dev.botdot.app.data.ChiefChat
import dev.botdot.app.data.MailCard
import dev.botdot.app.data.PreparedCards
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** A prepared action's card handed out as data (ADR 308, the answer to an invitation): what the app draws. `test/prepared-card-web.test.js` holds the web page's side. */
class PreparedCardTest {
    private fun messages(json: String) = Api.JSON.decodeFromString(ChiefChat.serializer(), """{"id":"c1","messages":[$json]}""").messages
    private val features = listOf("prepared-actions", "prepared-cards")

    private val invite = """{"role":"chief","text":"Anna invited you.","unasked":true,"prepared":{"id":"p1","kind":"invite","state":"ready","proposed":"accept",
        "lines":["Anna's workshop","Tue, Dec 8 · 14:00–15:00","Invited by Anna Kowalska","The organiser is told your answer."],
        "card":{"title":"Invitation","status":"Not answered","buttons":[{"answer":"accept","label":"Accept","primary":true},{"answer":"decline","label":"Decline"},{"answer":"no","label":"Not now"}],"future":1}}}"""

    @Test fun theCardIsTheServersLinesStateAndButtons() {
        val m = messages(invite).single()
        val p = MailCard.dataCard(m, features)!!
        assertEquals("Invitation", p.card!!.title)
        assertEquals(4, p.lines.size)
        assertEquals("Not answered", p.card!!.status)
        assertEquals(listOf("accept", "decline", "no"), p.card!!.buttons.map { it.answer })
        assertEquals(listOf("Accept", "Decline", "Not now"), p.card!!.buttons.map { it.label })
        assertEquals(listOf(true, false, false), p.card!!.buttons.map { it.primary })
    }

    @Test fun noCardWithoutTheFeatureOrTheData() {
        val m = messages(invite).single()
        assertNull(MailCard.dataCard(m, listOf("prepared-actions")))
        assertNull(MailCard.dataCard(m, null))
        val bare = messages("""{"role":"chief","text":"x","prepared":{"id":"p1","kind":"invite","state":"ready","lines":["a"]}}""").single()
        assertNull(MailCard.dataCard(bare, features))
        assertNull(MailCard.dataCard(messages("""{"role":"chief","text":"Hi"}""").single(), features))
    }

    @Test fun theCardSaysHowItEnded() {
        val (sent, failed, unknown, away) = messages("""
            {"role":"chief","text":"","prepared":{"id":"p1","kind":"invite","state":"sent","answered":"accepted","lines":["A"],"card":{"title":"Invitation","status":"Accepted","buttons":[]}}},
            {"role":"chief","text":"","prepared":{"id":"p2","kind":"invite","state":"failed","error":"Google Calendar is busy.","lines":["A"],"card":{"title":"Invitation","status":"Not answered","buttons":[{"answer":"accept","label":"Accept"}]}}},
            {"role":"chief","text":"","prepared":{"id":"p3","kind":"invite","state":"unknown","error":"Look in your calendar.","lines":["A"],"card":{"title":"Invitation","status":"Maybe answered","buttons":[]}}},
            {"role":"chief","text":"","prepared":{"id":"p4","kind":"invite","state":"declined","lines":["A","B"],"card":{"title":"Invitation","status":"Not answered","folded":true,"buttons":[]}}}""")
        assertEquals("Accepted", MailCard.dataCard(sent, features)!!.card!!.status)
        assertTrue(MailCard.dataCard(sent, features)!!.card!!.buttons.isEmpty())
        assertEquals("Google Calendar is busy.", PreparedCards.error(MailCard.dataCard(failed, features)))
        assertEquals(1, MailCard.dataCard(failed, features)!!.card!!.buttons.size)
        assertEquals("Look in your calendar.", PreparedCards.error(MailCard.dataCard(unknown, features)))
        assertNull(PreparedCards.error(MailCard.dataCard(sent, features)))
        assertTrue(MailCard.dataCard(away, features)!!.card!!.folded)
    }

    @Test fun aTimeBlocksCardIsDrawnFromItsDataWithoutKnowingTheKind() {
        val m = messages("""{"role":"chief","text":"Tomorrow is full.","unasked":true,"prepared":{"id":"p1","kind":"block","state":"ready",
            "lines":["Write the report","Wed, Dec 9 · 14:00–16:00","Nobody is invited.","Already in your calendar then: Standup (14:30–15:00)"],
            "card":{"title":"Time block","status":"Not blocked","buttons":[{"answer":"block","label":"Block it","primary":true},{"answer":"no","label":"Not now"}]}}}""").single()
        val p = MailCard.dataCard(m, features)!!
        assertEquals("Time block", p.card!!.title)
        assertEquals(4, p.lines.size)
        assertEquals(listOf("block", "no"), p.card!!.buttons.map { it.answer })
        assertEquals(listOf("Block it", "Not now"), p.card!!.buttons.map { it.label })
        assertEquals(listOf(true, false), p.card!!.buttons.map { it.primary })
    }

    @Test fun aMailsCardIsStillTheMails() {
        val mail = messages("""{"role":"chief","text":"","draft":{"to":"a@b.example","subject":"Hi","text":"x","state":"draft"},"prepared":{"id":"p1","kind":"mail","state":"ready","lines":["To: a@b.example"]}}""").single()
        assertNull("a mail has no card data: the draft card draws it", MailCard.dataCard(mail, features))
        assertEquals("p1", MailCard.prepared(mail, features)!!.id)
    }

    /** The to-do or reminder from a mail (ADR 317) is drawn from the same data: a kind the app has no code for, with a field it does not know (`via`). */
    @Test fun aToDoCardIsDrawnFromTheSameData() {
        val m = messages("""{"role":"chief","text":"Anna wants the contract.","unasked":true,"prepared":{"id":"p5","kind":"todo","state":"ready","via":"todo",
            "lines":["Send the signed contract","Due Fri, Dec 11","To-do in Fernhill","From Anna Kowalska: Contract for Friday","https://mail.google.com/mail/u/0/#all/m100"],
            "card":{"title":"To-do","status":"Not added","buttons":[{"answer":"add","label":"Add","primary":true},{"answer":"no","label":"Not now"}]}}}""").single()
        val p = MailCard.dataCard(m, features)!!
        assertEquals("To-do", p.card!!.title)
        assertEquals(5, p.lines.size)
        assertEquals(listOf("add", "no"), p.card!!.buttons.map { it.answer })
        assertEquals(listOf(true, false), p.card!!.buttons.map { it.primary })
        assertNull("a to-do is not the mail's card", MailCard.prepared(m, features))
    }
}
