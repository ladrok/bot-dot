package dev.botdot.app.ui

import dev.botdot.app.data.MailCard
import dev.botdot.app.data.Api
import dev.botdot.app.data.ChiefChat
import dev.botdot.app.data.ChiefMessage
import dev.botdot.app.data.PreparedAction
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** A mail draft on a Chief reply (#415): what its card shows. `test/mail-draft-web.test.js` holds the web page's side. */
class MailDraftTest {
    private fun messages(json: String) = Api.JSON.decodeFromString(ChiefChat.serializer(), """{"id":"c1","messages":[$json]}""").messages

    @Test fun theCardsStateButtonsAndFooter() {
        val (waits, kept, earlier, sent, plain) = messages("""
            {"role":"chief","text":"Send it before 9:00.","choices":["Send now","Not now"],"actions":[{"kind":"run","text":"Started E-mail Assistant","botId":"mail","runId":"r1"},{"kind":"run","text":"Started Coder","botId":"code"}],
             "draft":{"to":"Stefan <stefan@clinic.example>","subject":"Online?","text":"Hello","state":"draft","botId":"mail","runId":"r1","bot":"E-mail Assistant","future":1}},
            {"role":"chief","text":"","draft":{"to":"a@b.example","subject":"Hi","text":"x","state":"kept"}},
            {"role":"chief","text":"","draft":{"to":"a@b.example","subject":"Hi","text":"x","state":"draft","earlier":true}},
            {"role":"chief","text":"Sent.","draft":{"to":"a@b.example","subject":"Hi","text":"x","state":"sent","sentAt":"2026-10-23T07:31:00Z"}},
            {"role":"chief","text":"Hi"}""")
        val d = waits.draft!!
        assertEquals(listOf("Stefan <stefan@clinic.example>", "Online?", "E-mail Assistant"), listOf(d.to, d.subject, d.bot))
        assertEquals("In Drafts · not sent", MailCard.state(d))
        assertEquals(listOf("Send now", "Not now"), MailCard.actions(d))
        // The run that wrote it is in the card's footer; another bot's chip stays.
        assertEquals(listOf("Started Coder"), waits.actions!!.filterNot { MailCard.takesChip(d, it) }.map { it.text })

        assertEquals("Kept in Drafts · not sent", MailCard.state(kept.draft!!))
        assertEquals(listOf("Send now"), MailCard.actions(kept.draft!!))
        assertTrue(earlier.draft!!.earlier)
        assertEquals(emptyList<String>(), MailCard.actions(earlier.draft!!))
        assertEquals("Sent", MailCard.state(sent.draft!!))
        assertEquals(emptyList<String>(), MailCard.actions(sent.draft!!))
        assertFalse(MailCard.takesChip(kept.draft, waits.actions!![0]))
        assertNull(plain.draft)
    }

    @Test fun aLooksDraftIsInNoMailbox() {
        val (waits, kept) = messages("""
            {"role":"chief","text":"Anna waits 3 days.","unasked":true,"choices":["Send now","Not now"],"draft":{"to":"Anna <anna@example.com>","subject":"Re: Plans","text":"Hi Anna","state":"draft","unsaved":true}},
            {"role":"chief","text":"","unasked":true,"draft":{"to":"Anna <anna@example.com>","subject":"Re: Plans","text":"Hi Anna","state":"kept","unsaved":true}}""")
        assertEquals("Not sent", MailCard.state(waits.draft!!))
        assertEquals(listOf("Send now", "Not now"), MailCard.actions(waits.draft!!))
        assertEquals("Not sent", MailCard.state(kept.draft!!))
        assertEquals(listOf("Send now"), MailCard.actions(kept.draft!!))
    }

    @Test fun theFilesTheMailCarries() {
        val (card, plain) = messages("""
            {"role":"chief","text":"","draft":{"to":"a@b.example","subject":"CRS","text":"Beste,","state":"draft","attachments":[{"name":"Scan.pdf","file":"uploads/123-ab-Scan.pdf","size":5800000},{"name":"chart.png","file":"r9/chart.png"},{"name":"made-by-bot.pdf"}]}},
            {"role":"chief","text":"","draft":{"to":"a@b.example","subject":"Hi","text":"x","state":"draft"}}""")
        val files = card.draft!!.attachments
        assertEquals(listOf("Scan.pdf", "chart.png", "made-by-bot.pdf"), files.map { it.name })
        assertEquals(listOf(MailCard.Opens.OWN, MailCard.Opens.RUN, MailCard.Opens.NONE), files.map { MailCard.opens(it) })
        assertEquals(5800000L, files[0].size)
        assertTrue(plain.draft!!.attachments.isEmpty())
    }

    /** A card whose action the server keeps (ADR 291, #1922): its own tap, and how it ended. `test/mail-draft-web.test.js` holds the web page's side. */
    @Test fun aCardTheServerSendsTapsItsOwnRouteAndSaysHowItEnded() {
        val all = messages("""
            {"role":"chief","text":"","unasked":true,"draft":{"to":"a@b.example","subject":"Hi","text":"x","state":"draft","unsaved":true},"prepared":{"id":"p1","kind":"mail","state":"ready","lines":["To: a@b.example","Subject: Hi"],"future":1}},
            {"role":"chief","text":"","draft":{"to":"a@b.example","subject":"Hi","text":"x","state":"draft"},"prepared":{"id":"p1","kind":"mail","state":"sending"}},
            {"role":"chief","text":"","draft":{"to":"a@b.example","subject":"Hi","text":"x","state":"draft"},"prepared":{"id":"p1","kind":"mail","state":"failed","error":"Gmail is busy. Try again in a minute."}},
            {"role":"chief","text":"","draft":{"to":"a@b.example","subject":"Hi","text":"x","state":"sent","sentAt":"2026-12-06T07:31:00Z"},"prepared":{"id":"p1","kind":"mail","state":"sent"}},
            {"role":"chief","text":"","draft":{"to":"a@b.example","subject":"Hi","text":"x","state":"kept"},"prepared":{"id":"p1","kind":"mail","state":"declined"}},
            {"role":"chief","text":"","draft":{"to":"a@b.example","subject":"Hi","text":"x","state":"draft"},"prepared":{"id":"p1","kind":"mail","state":"handed"}},
            {"role":"chief","text":"","draft":{"to":"a@b.example","subject":"Hi","text":"x","state":"draft"},"prepared":{"id":"p2","kind":"payment","state":"ready"}}""")
        val (ready, sending, failed, sent) = all
        val (away, handed, payment) = all.drop(4)
        val features = listOf("chief", MailCard.PREPARED)
        // The page's card taps the server's route only on a botdot that keeps the action, and for a kind it draws.
        assertEquals("ready", MailCard.prepared(ready, features)!!.state)
        assertEquals(listOf("To: a@b.example", "Subject: Hi"), ready.prepared!!.lines)
        assertNull(MailCard.prepared(ready, listOf("chief")))
        assertNull(MailCard.prepared(ready, null))
        assertNull("a kind the app does not draw is the card as it was", MailCard.prepared(payment, features))
        assertNull(MailCard.prepared(messages("""{"role":"chief","text":"","draft":{"to":"a@b.example","subject":"Hi","text":"x"}}""")[0], features))

        val p = { m: ChiefMessage -> MailCard.prepared(m, features) }
        val d = { m: ChiefMessage -> m.draft!! }
        assertEquals(listOf("Send now", "Not now"), MailCard.actions(d(ready), p(ready)))
        assertEquals("Not sent", MailCard.state(d(ready), p(ready)))
        assertEquals(emptyList<String>(), MailCard.actions(d(sending), p(sending)))
        assertEquals("Sending…", MailCard.state(d(sending), p(sending)))
        assertEquals("a failed one can be tapped again", listOf("Send now", "Not now"), MailCard.actions(d(failed), p(failed)))
        assertEquals("In Drafts · not sent", MailCard.state(d(failed), p(failed)))
        assertEquals("Gmail is busy. Try again in a minute.", failed.prepared!!.error)
        assertEquals(emptyList<String>(), MailCard.actions(d(sent), p(sent)))
        assertEquals("Sent", MailCard.state(d(sent), p(sent)))
        assertTrue(MailCard.folded(d(sent), p(sent)))
        assertEquals("put away: no buttons", emptyList<String>(), MailCard.actions(d(away), p(away)))
        assertEquals("Not sent", MailCard.state(d(away), p(away)))
        assertTrue(MailCard.folded(d(away), p(away)))
        assertFalse(MailCard.folded(d(ready), p(ready)))
        assertEquals("the Chief does it: no second tap", emptyList<String>(), MailCard.actions(d(handed), p(handed)))
        // Without the server's route the card is as it was: its buttons are the Chief's words, whatever the message holds.
        assertEquals(listOf("Send now", "Not now"), MailCard.actions(d(handed)))
        assertEquals("In Drafts · not sent", MailCard.state(d(sending)))
    }
    /** A send whose result is not known (`unknown`): the mail may have gone, so no tap sends it again and the card does not say it was not sent. */
    @Test fun aSendThatMayHaveGoneSaysMaybeSentWithItsWordsAndHasNoButtons() {
        val features = listOf("chief", MailCard.PREPARED)
        val words = "botdot did not get a clear answer from Gmail, so the mail may or may not have been sent. Look in your Sent mail."
        val (look, chief, failed) = messages("""
            {"role":"chief","text":"","unasked":true,"draft":{"to":"a@b.example","subject":"Hi","text":"x","state":"draft","unsaved":true},"prepared":{"id":"p1","kind":"mail","state":"unknown","error":"$words"}},
            {"role":"chief","text":"","draft":{"to":"a@b.example","subject":"Hi","text":"x","state":"draft"},"prepared":{"id":"p1","kind":"mail","state":"unknown","error":"$words"}},
            {"role":"chief","text":"","draft":{"to":"a@b.example","subject":"Hi","text":"x","state":"draft"},"prepared":{"id":"p1","kind":"mail","state":"failed","error":"Gmail is busy."}}""")
        for (m in listOf(look, chief)) {
            val p = MailCard.prepared(m, features)
            assertEquals("Maybe sent", MailCard.state(m.draft!!, p))
            assertEquals("no tap that could send it twice", emptyList<String>(), MailCard.actions(m.draft!!, p))
            assertEquals(words, MailCard.error(p))
            assertFalse("it stays open: the owner checks Sent mail", MailCard.folded(m.draft!!, p))
        }
        assertEquals("Gmail is busy.", MailCard.error(MailCard.prepared(failed, features)))
        assertNull(MailCard.error(null))
        assertNull(MailCard.error(PreparedAction(kind = "mail", state = "ready", error = "old")))
        assertNull(MailCard.error(PreparedAction(kind = "mail", state = "unknown", error = " ")))
    }
    /** With two or more Gmail accounts the server says which one sends the mail (`from`): the card shows it above To; with one, nothing. */
    @Test fun aCardNamesTheGmailAccountThatSendsItWhenTheServerSaysSo() {
        val features = listOf("chief", MailCard.PREPARED)
        val (named, plain, blank) = messages("""
            {"role":"chief","text":"","draft":{"to":"a@b.example","subject":"Hi","text":"x","state":"draft"},"prepared":{"id":"p1","kind":"mail","state":"ready","from":"home@example.com"}},
            {"role":"chief","text":"","draft":{"to":"a@b.example","subject":"Hi","text":"x","state":"draft"},"prepared":{"id":"p1","kind":"mail","state":"ready"}},
            {"role":"chief","text":"","draft":{"to":"a@b.example","subject":"Hi","text":"x","state":"draft"},"prepared":{"id":"p1","kind":"mail","state":"ready","from":"  "}}""")
        assertEquals("home@example.com", MailCard.from(MailCard.prepared(named, features)))
        assertNull(MailCard.from(MailCard.prepared(plain, features)))
        assertNull(MailCard.from(MailCard.prepared(blank, features)))
        assertNull(MailCard.from(null))
    }
}
