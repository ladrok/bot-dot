package dev.botdot.app.data

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** What a bot's chat folds and draws beside a run, said once for both phones (ChatParts). */
class ChatPartsTest {
    private val bots = listOf(
        Bot(id = "b2", name = "Fleet Doctor", color = "#ff0000"),
        Bot(id = "b3", name = "Coder", color = "#00ff00"),
    )

    private fun run(id: String = "r1", prompt: String = "", result: String? = "Done it", extra: Run.() -> Run = { this }) =
        Run(id = id, botId = "b1", prompt = prompt, status = "success", result = result, startedAt = "2026-12-18T09:00:00Z", endedAt = "2026-12-18T09:00:18Z", customPrompt = true).extra()

    @Test fun aPeekIsTheTextAsOnePlainLine() {
        assertEquals("Look at this and that", ChatParts.peek("**Look** at\n\nthis   and that"))
        assertEquals(160, ChatParts.peek("a ".repeat(200)).length)
        assertEquals("", ChatParts.peek(null))
    }

    @Test fun aMessageFromAnotherBotFoldsUnderTheNameItHadInTheColourItHasNow() {
        val r = run(prompt = "Check the **fleet**") { copy(fromBot = BotRef("b2", "Old name", color = "#000000")) }
        val fold = assertNotNull(ChatParts.from(r, bots, "Chief of Staff"))
        assertEquals("Message from", fold.lead)
        assertEquals(listOf("Old name"), fold.who.map { it.name }, "as the web page: renamed since, its message keeps the name it was sent under")
        assertEquals("#ff0000", fold.who.single().color)
        assertEquals("Check the fleet", fold.peek)
        assertEquals("Check the **fleet**", fold.text)
    }

    @Test fun aChiefTaskIsAMessageFromTheChief() {
        val fold = assertNotNull(ChatParts.from(run(prompt = "Do it") { copy(startedBy = "chief") }, bots, "Ada"))
        assertEquals(listOf("Ada"), fold.who.map { it.name })
        assertTrue(fold.who.single().chief)
    }

    @Test fun theOwnersOwnMessageIsNoFold() {
        assertNull(ChatParts.from(run(prompt = "Mine"), bots, "Ada"))
    }

    @Test fun aReplyToAnotherBotFoldsAsRepliedTo() {
        val r = run(result = "All **fine**") { copy(fromBot = BotRef("b2", "Fleet Doctor"), trigger = "bot", sentTo = SentTo("b2", "Fleet Doctor")) }
        val fold = assertNotNull(ChatParts.exchange(r, bots, "Ada"))
        assertEquals("Replied to", fold.lead)
        assertEquals(listOf("Fleet Doctor"), fold.who.map { it.name })
        assertEquals("All fine", fold.peek)
    }

    @Test fun aReplyThatMessagedOthersSaysWhomWithWhatItSent() {
        val r = run { copy(fromBot = BotRef("b2", "Fleet Doctor"), trigger = "bot", sentToAll = listOf(SentTo("b3", "Coder", text = "Fix it"), SentTo("b2", "Fleet Doctor"))) }
        val fold = assertNotNull(ChatParts.exchange(r, bots, "Ada"))
        assertEquals("Messaged", fold.lead)
        assertEquals(listOf("Coder", "Fleet Doctor"), fold.who.map { it.name })
        assertEquals(listOf("Coder" to "Fix it"), fold.messages.map { it.to.name to it.text })
    }

    @Test fun aReplyThatSentNothingBackIsReplied() {
        val fold = assertNotNull(ChatParts.exchange(run { copy(fromBot = BotRef("b2", "Fleet Doctor"), trigger = "bot") }, bots, "Ada"))
        assertEquals("Replied", fold.lead)
        assertEquals(emptyList(), fold.who)
    }

    @Test fun aReplyToTheChiefWithNoMessagesIsRepliedToTheChief() {
        val fold = assertNotNull(ChatParts.exchange(run { copy(startedBy = "chief") }, bots, "Ada"))
        assertEquals("Replied to", fold.lead)
        assertTrue(fold.who.single().chief)
    }

    @Test fun aReplyForTheOwnerOrOneThatFailedIsNotFolded() {
        assertNull(ChatParts.exchange(run { copy(startedBy = "chief", notificationAudience = "owner") }, bots, "Ada"))
        assertNull(ChatParts.exchange(run { copy(startedBy = "chief", status = "error") }, bots, "Ada"))
        assertNull(ChatParts.exchange(run(), bots, "Ada"))
    }

    @Test fun notesSayWhoLeftThemOnceEachAndAJobsCallHasNoHead() {
        val notes = listOf(
            InboxNote(fromId = "b2", from = "Fleet Doctor", text = "One", at = "2026-12-18T09:00:00Z"),
            InboxNote(fromId = "b2", from = "Fleet Doctor", text = "Two", later = true),
            InboxNote(from = "Motion", text = "Called", call = true),
        )
        val fold = ChatParts.notes(notes, "Read notes from", bots)
        assertEquals(listOf("Fleet Doctor", "⏰ Motion"), fold.who.map { it.name })
        assertNull(fold.who[1].color)
        assertFalse(fold.who[1].head)
        assertTrue(fold.who[0].head)
        assertEquals(listOf("One", "Two", "Called"), fold.notes.map { it.text })
        assertEquals(listOf(false, true, false), fold.notes.map { it.later })
        assertTrue(fold.later)
        assertEquals("", fold.notes[1].time)
    }

    @Test fun aRunsNotesAreHeadedByHowManyThereAre() {
        assertEquals("Read a note from", ChatParts.readHeading(1))
        assertEquals("Read notes from", ChatParts.readHeading(2))
    }

    @Test fun aSteeredMessageSaysSteeredAndATeammatesSaysWhoFrom() {
        val r = run { copy(steeredValue = Api.JSON.parseToJsonElement("""[{"id":"s1","text":"Faster"},{"id":"s2","text":"Look **here**","fromBot":{"id":"b3","name":"Coder"}}]""")) }
        val s = ChatParts.steered(r, bots)
        assertEquals(listOf("Faster", "Look **here**"), s.map { it.text })
        assertEquals("Steered", s[0].foot)
        assertNull(s[0].from)
        assertEquals("Coder", s[1].from?.name)
        assertEquals("Look here", s[1].peek)
    }

    @Test fun aSteeredMessageSaysWhenWhereItsTimeCanBeRead() {
        val at = "2026-12-18T09:00:05Z"
        assertEquals("Steered · ${chatClock(at)}", ChatParts.steeredFoot(at))
        assertEquals("Steered", ChatParts.steeredFoot(null))
        assertEquals("Steered", ChatParts.steeredFoot("soon"))
    }

    @Test fun aFailedRunOffersTheChiefAndTryAgainWhereBotdotTakesIt() {
        val failed = Api.JSON.decodeFromString(Run.serializer(), """{"id":"r1","botId":"b1","status":"error","prompt":"Copy  my\nphotos","error":"df: /mnt","failure":{"text":"Not connected.","retry":true}}""")
        val offer = assertNotNull(ChatParts.failOffer(failed, "Ops", listOf(RUN_RETRY)))
        assertTrue(offer.retry)
        assertEquals("Ops couldn't finish “Copy my photos”. What stopped it, and can you fix it?", offer.ask)
        assertEquals("df: /mnt", offer.detail)
        assertFalse(assertNotNull(ChatParts.failOffer(failed, "Ops", emptyList())).retry)
        assertTrue("“${"a".repeat(119)}…”" in assertNotNull(ChatParts.failOffer(failed.copy(prompt = "a".repeat(121)), "Ops", null)).ask)
        assertNull(ChatParts.failOffer(failed.copy(status = "stopped"), "Ops", listOf(RUN_RETRY)))
        assertNull(ChatParts.failOffer(run(), "Ops", listOf(RUN_RETRY)))
    }

    @Test fun aWatchsRunHasItsChip() {
        val r = run { copy(trigger = "watch", watchName = "Price", customPrompt = false) }
        assertEquals("Price · ${chatClock(r.startedAt)}", ChatParts.chip(r))
    }

    @Test fun aRepliesFooterIsItsTimeAndHowLongItTookUnlessItsStepLineSaysIt() {
        val r = run()
        assertEquals("${chatClock(r.endedAt)} · 18s", ChatParts.footer(r, timed = false))
        assertEquals("", ChatParts.footer(r, timed = true))
    }

    @Test fun aLongReplyFoldsToItsFirstParagraphUnlessItAsks() {
        val long = "First.\n\n" + "More words. ".repeat(60)
        assertEquals("First.", ChatParts.folded(run(result = long), answerable = false))
        assertNull(ChatParts.folded(run(result = long) { copy(choices = listOf("Yes", "No")) }, answerable = true))
        assertNull(ChatParts.folded(run(result = "Short"), answerable = false))
    }
}
