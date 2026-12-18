package dev.botdot.app.widget

import dev.botdot.app.data.Bot
import dev.botdot.app.data.ChiefChat
import dev.botdot.app.data.ChiefMessage
import dev.botdot.app.data.ChiefOverview
import dev.botdot.app.data.Dashboard
import dev.botdot.app.data.FeedEvent
import dev.botdot.app.data.MailDraft
import dev.botdot.app.data.Needs
import dev.botdot.app.data.Waiting
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlin.time.Instant

/**
 * The home-screen widget (ADR 301): the heads of the bots that wait for the owner, and the Chief's latest unasked line.
 * What it keeps and what it shows is plain data here; the views and the provider only draw it.
 */
class WidgetModelTest {
    private fun waits(vararg bots: String) = bots.map { Waiting("#378add", "$it: a job waits for your OK", bot = it) }
    private val server = "https://botdot.example"

    // ---------- the heads ----------

    @Test fun eachBotThatWaitsIsOneHeadHoweverManyThingsWait() {
        val w = waits("news", "news", "mail", "news")
        val (heads, more) = WidgetModel.heads(w)
        assertEquals(listOf("news", "mail"), heads.map { it.bot })
        assertFalse(more)
    }

    @Test fun fiveBotsAreFiveHeads() {
        val (heads, more) = WidgetModel.heads(waits("a", "b", "c", "d", "e"))
        assertEquals(5, heads.size)
        assertFalse(more)
    }

    @Test fun sixBotsAreFourHeadsAndAMarkForMore() {
        val (heads, more) = WidgetModel.heads(waits("a", "b", "c", "d", "e", "f"))
        assertEquals(listOf("a", "b", "c", "d"), heads.map { it.bot })
        assertTrue(more)
        // The places of the row: four heads, then the mark; never a digit.
        val places = WidgetModel.places(WidgetState(server, heads, more))
        assertEquals(5, places.size)
        assertTrue(places.last() is WidgetPlace.More)
        assertFalse(WidgetModel.moreSays().any { it.isDigit() })
    }

    @Test fun somethingThatWaitsOnTheChiefIsTheChiefsHead() {
        val (heads, _) = WidgetModel.heads(listOf(Waiting(null, "The Chief: a plan waits"), Waiting(null, "Another")))
        assertEquals(listOf(null), heads.map { it.bot })
        assertEquals("chief:", WidgetModel.opens(WidgetModel.places(WidgetState(server, heads, false)).first()))
    }

    @Test fun aHeadKeepsItsColourAndItsHat() {
        val hat = JsonPrimitive("cap")
        val (heads, _) = WidgetModel.heads(listOf(Waiting("#1d9e75", "x", outfit = hat, bot = "news")))
        assertEquals("#1d9e75", heads.single().color)
        assertEquals(hat, heads.single().outfit)
    }

    // ---------- what is shown, and where a tap goes ----------

    @Test fun nothingWaitingAndNoLineIsTheChiefsHeadAndName() {
        val places = WidgetModel.places(WidgetState(server, chief = "Alfred"))
        assertEquals(listOf<WidgetPlace>(WidgetPlace.Chief("Alfred")), places)
        assertEquals("chief:", WidgetModel.opens(places.single()))
    }

    @Test fun withoutTheChiefsNameItIsTheRole() {
        assertEquals(WidgetPlace.Chief(null), WidgetModel.places(WidgetState(server)).single())
    }

    @Test fun aLineWithNothingWaitingAlsoShowsTheChiefsHead() {
        val s = WidgetState(server, line = WidgetLine("Your brief", "chief:c1", 5), chief = "Alfred")
        assertEquals(WidgetPlace.Chief("Alfred"), WidgetModel.places(s).single())
    }

    @Test fun aTapOnAHeadOpensThatBotsChatAndOnTheLineTheChiefChatItIsIn() {
        val s = WidgetState(server, heads = listOf(WidgetHead("news"), WidgetHead("mail")), line = WidgetLine("Your brief", "chief:c7", 5))
        assertEquals(listOf("bot:news", "bot:mail"), WidgetModel.places(s).map { WidgetModel.opens(it) })
        assertEquals("chief:c7", s.line!!.chat)
    }

    // ---------- the line ----------

    @Test fun theLineIsTheFirstLineOfTheMessageInPlainWords() {
        assertEquals("Your brief for Tuesday", WidgetModel.firstLine("## Your brief for Tuesday\n\n- one\n- two"))
        assertEquals("Hello there", WidgetModel.firstLine("**Hello** there\nand more"))
        assertNull(WidgetModel.firstLine("  \n \n"))
        assertNull(WidgetModel.firstLine(""))
    }

    @Test fun aLongLineIsCutOnACharacterNotInsideOne() {
        val long = "a".repeat(WidgetModel.LONGEST_LINE - 1) + "😀" + "tail"
        val cut = WidgetModel.firstLine(long)!!
        assertTrue(cut.length <= WidgetModel.LONGEST_LINE)
        assertFalse(cut.last().isHighSurrogate(), "no lone half of a pair")
    }

    private fun event(json: String, id: String? = "boot.9") = FeedEvent(id, "chief_reply", Json.parseToJsonElement(json).jsonObject)

    @Test fun anUnaskedChiefReplyIsTheNewLine() {
        val line = WidgetModel.lineOf(event("""{"chatId":"c1","status":"success","text":"Your brief\nmore","unasked":true,"at":"2026-12-07T08:00:00Z"}"""), replay = false, now = 5L)
        assertEquals(WidgetLine("Your brief", "chief:c1", Instant.parse("2026-12-07T08:00:00Z").toEpochMilliseconds(), heard = 5L), line)
    }

    @Test fun aReplyFromAServerThatSendsNoTimeHasNoServerTimeAndNoGuessOfOne() {
        val line = WidgetModel.lineOf(event("""{"chatId":"c1","status":"success","text":"Your brief","unasked":true}"""), replay = false, now = 5L)
        assertEquals(WidgetLine("Your brief", "chief:c1", at = 0L, heard = 5L), line)
    }

    @Test fun nothingElseIsTheLine() {
        fun of(json: String, replay: Boolean = false) = WidgetModel.lineOf(event(json), replay, now = 1L)
        assertNull(of("""{"chatId":"c1","status":"success","text":"Done"}"""), "an answer the owner asked for")
        assertNull(of("""{"chatId":"c1","status":"error","text":"x","error":"no","unasked":true}"""), "a reply that failed")
        assertNull(of("""{"chatId":"c1","status":"stopped","text":"x","unasked":true}"""), "one the owner stopped")
        assertNull(of("""{"chatId":"c1","status":"success","text":"x","unasked":true,"from":{"id":"news","name":"News"}}"""), "a bot's own message in the chat")
        assertNull(of("""{"chatId":"c1","status":"success","text":"x","unasked":true,"btw":true}"""), "a side answer")
        assertNull(of("""{"chatId":"c1","status":"success","text":"x","unasked":true}""", replay = true), "one the feed replays")
        assertNull(of("""{"status":"success","text":"x","unasked":true}"""), "no chat to open")
        assertNull(of("""{"chatId":"c1","status":"success","text":" ","unasked":true}"""), "no words")
        assertNull(WidgetModel.lineOf(FeedEvent("boot.9", "run_finished", Json.parseToJsonElement("""{"chatId":"c1","unasked":true,"text":"x"}""").jsonObject), false, 1L), "another kind of event")
    }

    @Test fun theLatestUnaskedMessageOfTheChatsIsTheLine() {
        fun m(text: String, at: String, unasked: Boolean = true, role: String = "chief") = ChiefMessage(role = role, text = text, at = at, unasked = unasked)
        val chat = ChiefChat(id = "c1", messages = listOf(
            m("Old look", "2026-12-06T08:00:00Z"),
            m("Asked and answered", "2026-12-07T09:00:00Z", unasked = false),
            m("Newest look\nmore", "2026-12-07T07:00:00Z"),
            m("Mine", "2026-12-07T10:00:00Z", unasked = false, role = "user"),
        ))
        assertEquals(WidgetLine("Newest look", "chief:c1", Instant.parse("2026-12-07T07:00:00Z").toEpochMilliseconds()), WidgetModel.latest(listOf(chat)))
        assertNull(WidgetModel.latest(emptyList()))
        assertNull(WidgetModel.latest(listOf(ChiefChat(id = "c2", messages = listOf(m("Failed", "2026-12-07T07:00:00Z").copy(errorValue = JsonPrimitive("no")))))))
    }

    @Test fun aKeepingRunsMessageIsAnUnaskedLineToo() {
        val kept = ChiefMessage(role = "chief", text = "Your page is fresh", at = "2026-12-07T09:00:00Z", kept = Json.parseToJsonElement("""{"slug":"news","title":"News"}"""))
        val look = ChiefMessage(role = "chief", text = "Older look", at = "2026-12-07T07:00:00Z", unasked = true)
        assertEquals(WidgetLine("Your page is fresh", "chief:c1", Instant.parse("2026-12-07T09:00:00Z").toEpochMilliseconds()), WidgetModel.latest(listOf(ChiefChat(id = "c1", messages = listOf(look, kept)))))
    }

    @Test fun aJobsMessageIsAnUnaskedLineToo() {
        val job = ChiefMessage(role = "chief", text = "Your job found two things", at = "2026-12-07T09:00:00Z", job = Json.parseToJsonElement("""{"id":"j1","name":"Morning news"}"""))
        val look = ChiefMessage(role = "chief", text = "Older look", at = "2026-12-07T07:00:00Z", unasked = true)
        assertEquals(WidgetLine("Your job found two things", "chief:c1", Instant.parse("2026-12-07T09:00:00Z").toEpochMilliseconds()), WidgetModel.latest(listOf(ChiefChat(id = "c1", messages = listOf(look, job)))))
    }

    @Test fun aKeptOrJobMessageThatFailedOrIsNotTheChiefsIsNotTheLine() {
        val kept = Json.parseToJsonElement("""{"slug":"news","title":"News"}""")
        val failed = ChiefMessage(role = "chief", text = "x", at = "2026-12-07T09:00:00Z", kept = kept, errorValue = JsonPrimitive("no"))
        val bots = ChiefMessage(role = "report", text = "x", at = "2026-12-07T09:00:00Z", kept = kept)
        assertNull(WidgetModel.latest(listOf(ChiefChat(id = "c1", messages = listOf(failed, bots)))))
    }

    @Test fun anUnaskedMessageWithOnlyAMailDraftIsTheLineByTheDraftsSubject() {
        val draft = ChiefMessage(role = "chief", text = "", at = "2026-12-07T09:00:00Z", unasked = true, draft = MailDraft(to = "a@b.c", subject = "Re: the offer"))
        assertEquals("Re: the offer", WidgetModel.latest(listOf(ChiefChat(id = "c1", messages = listOf(draft))))!!.text)
    }

    @Test fun aCheckupIsNotUnasked() {
        val checkup = ChiefMessage(role = "chief", text = "Your checkup", at = "2026-12-07T09:00:00Z")
        assertNull(WidgetModel.latest(listOf(ChiefChat(id = "c1", messages = listOf(checkup)))))
    }

    @Test fun theLatestOfSeveralChatsWinsWhateverTheirOrder() {
        val a = ChiefChat(id = "a", messages = listOf(ChiefMessage(role = "chief", text = "In a", at = "2026-12-07T07:00:00Z", unasked = true)))
        val b = ChiefChat(id = "b", messages = listOf(ChiefMessage(role = "chief", text = "In b", at = "2026-12-07T08:00:00Z", unasked = true)))
        assertEquals("chief:b", WidgetModel.latest(listOf(a, b))!!.chat)
        assertEquals("chief:b", WidgetModel.latest(listOf(b, a))!!.chat)
    }

    // ---------- keeping it ----------

    private val old = WidgetLine("Old", "chief:c1", 100)
    private val fresh = WidgetLine("Fresh", "chief:c1", 200)

    @Test fun aLineWithTheServersTimeIsOrderedByItAgainstWhatAReadFound() {
        assertEquals(fresh, WidgetModel.settle(held = fresh, found = old, chats = setOf("c1"), readBegan = 0))
        assertEquals(fresh, WidgetModel.settle(held = old, found = fresh, chats = setOf("c1"), readBegan = 0))
    }

    @Test fun aPhoneThatRunsAheadDoesNotMakeAnOlderLineWin() {
        // The held line came live and carries the server's time: what the read found is newer, whatever the phone's clock says.
        val held = WidgetLine("Old", "chief:c1", at = 100, heard = 9_000_000)
        assertEquals(fresh, WidgetModel.settle(held = held, found = fresh, chats = setOf("c1"), readBegan = 1_000))
    }

    @Test fun aLineWithoutTheServersTimeThatArrivedAfterTheReadBeganIsKept() {
        val held = WidgetLine("Live", "chief:c1", at = 0, heard = 2_000)
        assertEquals(held, WidgetModel.settle(held = held, found = fresh, chats = setOf("c1"), readBegan = 1_000))
    }

    @Test fun aLineWithoutTheServersTimeThatArrivedBeforeTheReadBeganIsTakenBackByWhatItFound() {
        val held = WidgetLine("Live", "chief:c1", at = 0, heard = 500)
        assertEquals(fresh, WidgetModel.settle(held = held, found = fresh, chats = setOf("c1"), readBegan = 1_000))
    }

    @Test fun aLineFromTheFeedReplacesOneWithoutTheServersTimeAndNotANewerOne() {
        val s = WidgetState("https://bot.example", line = fresh)
        val live = WidgetLine("Live", "chief:c1", at = 0, heard = 2_000)
        assertEquals(live, WidgetModel.withLine(s, live).line)
        assertEquals(fresh, WidgetModel.withLine(s, old).line)
        assertEquals(old.copy(at = 300), WidgetModel.withLine(s, old.copy(at = 300)).line)
        assertEquals(live, WidgetModel.withLine(s.copy(line = old.copy(at = 0, heard = 1_000)), live).line)
    }

    @Test fun aLineWhoseChatIsGoneGoes() {
        assertNull(WidgetModel.settle(held = fresh, found = null, chats = setOf("c2"), readBegan = 0))
    }

    @Test fun aReadThatFailedKeepsTheLineAsItWas() {
        assertEquals(fresh, WidgetModel.settle(held = fresh, found = null, chats = null, readBegan = 0))
    }

    @Test fun aChatThatIsStillThereKeepsItsLine() {
        assertEquals(fresh, WidgetModel.settle(held = fresh, found = null, chats = setOf("c1"), readBegan = 0))
    }

    @Test fun whatWaitsIsKnownOnlyOnceEverythingWasRead() {
        val bots = listOf(Bot(id = "news", name = "News"))
        assertNull(WidgetModel.waitingRead(null, ChiefOverview(), Needs(), Dashboard()), "bots not read")
        assertNull(WidgetModel.waitingRead(bots, null, Needs(), Dashboard()), "the Chief's chats not read")
        assertNull(WidgetModel.waitingRead(bots, ChiefOverview(), null, Dashboard()), "no cards read")
        assertNull(WidgetModel.waitingRead(bots, ChiefOverview(), Needs(), null), "the Board not read")
        assertNull(WidgetModel.waitingRead(bots, ChiefOverview(), Needs(cardsRead = false), Dashboard()), "a list of cards that failed is not a list of none")
        assertEquals(emptyList<Waiting>(), WidgetModel.waitingRead(bots, ChiefOverview(), Needs(), Dashboard()))
    }

    @Test fun whatWaitsWasNotReadKeepsTheHeadsAsTheyWere() {
        val held = WidgetState(server, heads = listOf(WidgetHead("news")), chief = "Alfred")
        val next = WidgetModel.refreshed(held, server, "Alfred", waiting = null)
        assertEquals(held, next)
    }

    @Test fun theChiefsNameIsTheOneReadNowAndNoNameIsTheRole() {
        val held = WidgetState(server, chief = "Alfred")
        assertEquals("Berta", WidgetModel.refreshed(held, server, "Berta", waiting = emptyList()).chief)
        assertNull(WidgetModel.refreshed(held, server, null, waiting = emptyList()).chief, "renamed back to the role")
    }

    @Test fun aHeadKnowsItsBotsNameForTheOneWhoListens() {
        val (heads, _) = WidgetModel.heads(waits("news"), listOf(Bot(id = "news", name = "News Watcher")))
        assertEquals("News Watcher", heads.single().name)
    }

    @Test fun anAnsweredCardTakesItsHeadAway() {
        val held = WidgetState(server, heads = listOf(WidgetHead("news"), WidgetHead("mail")))
        val next = WidgetModel.refreshed(held, server, null, waiting = waits("mail"))
        assertEquals(listOf("mail"), next.heads.map { it.bot })
    }

    @Test fun whatAnotherBotdotHeldIsNotKept() {
        val held = WidgetState("https://other.example", heads = listOf(WidgetHead("news")), line = old, chief = "Other")
        val next = WidgetModel.refreshed(held, server, null, waiting = null)
        assertEquals(WidgetState(server), next)
        assertNull(WidgetModel.forServer(held, server))
        assertEquals(held, WidgetModel.forServer(held, "https://other.example"))
    }

    @Test fun nothingIsKeptForAnAccountThatIsSignedOutPausedOrNotThere() {
        val held = WidgetState(server, heads = listOf(WidgetHead("news")), line = old)
        assertEquals(held, WidgetModel.forAccount(held, server, blocked = false))
        assertNull(WidgetModel.forAccount(held, server, blocked = true), "sign-in needed or paused")
        assertNull(WidgetModel.forAccount(held, "https://other.example", blocked = false), "another botdot")
        assertNull(WidgetModel.forAccount(held, null, blocked = false), "no botdot")
    }

    @Test fun aNewLineFromTheFeedReplacesTheOldOneUnlessItIsOlder() {
        val s = WidgetState(server, line = fresh)
        assertEquals(fresh, WidgetModel.withLine(s, old).line)
        assertEquals(WidgetLine("Newer", "chief:c2", 300), WidgetModel.withLine(s, WidgetLine("Newer", "chief:c2", 300)).line)
    }

    @Test fun whatIsKeptReadsBackAndAnUnreadableCopyIsNone() {
        val s = WidgetState(server, heads = listOf(WidgetHead("news", "#378add", JsonPrimitive("cap"))), more = true, line = fresh, chief = "Alfred")
        assertEquals(s, WidgetModel.decode(WidgetModel.encode(s)))
        assertNull(WidgetModel.decode("not json"))
        assertNull(WidgetModel.decode(null))
    }

    @Test fun theKeepChangesAtomicallyAndSaysWhetherItChanged() {
        var text: String? = null
        val keep = WidgetKeep(object : WidgetKeep.Disk { override fun read() = text; override fun write(value: String?) { text = value } })
        assertTrue(keep.change { WidgetState(server, chief = "A") })
        assertFalse(keep.change { WidgetState(server, chief = "A") }, "the same again changes nothing")
        assertEquals("A", keep.read()?.chief)
        assertTrue(keep.change { null })
        assertNull(text)
        assertNull(keep.read())
    }

    @Test fun aChangeReadsWhatAnotherProcessWroteSinceTheLastOne() {
        // The iPhone's widget writes from its own process: the app's next step starts from that, not an older copy.
        var text: String? = null
        val keep = WidgetKeep(object : WidgetKeep.Disk { override fun read() = text; override fun write(value: String?) { text = value } })
        keep.change { WidgetState(server, chief = "A") }
        text = WidgetModel.encode(WidgetState(server, chief = "A", line = fresh))
        keep.change { it!!.copy(more = true) }
        assertEquals(fresh, keep.read()?.line)
        assertTrue(keep.read()!!.more)
    }

    // ---------- the words, and a tap on the iPhone ----------

    @Test fun eachPlaceSaysItsNameOrTheWordsKept() {
        val w = WidgetWords(chief = "Szef sztabu", more = "Czekają kolejne boty", bot = "Bot")
        assertEquals("News", WidgetModel.says(WidgetPlace.Head(WidgetHead("news", name = "News")), w))
        assertEquals("Bot", WidgetModel.says(WidgetPlace.Head(WidgetHead("news")), w))
        assertEquals("Szef sztabu", WidgetModel.says(WidgetPlace.Head(WidgetHead(null)), w))
        assertEquals("Czekają kolejne boty", WidgetModel.says(WidgetPlace.More, w))
        assertEquals("Alfred", WidgetModel.says(WidgetPlace.Chief("Alfred"), w))
        assertEquals("Szef sztabu", WidgetModel.chiefName(WidgetPlace.Chief(null), w))
    }

    @Test fun theWordsKeptReadBackAndNoneAreTheReadersOwn() {
        val w = WidgetWords("Szef sztabu", "Czekają kolejne boty", "Bot")
        assertEquals(w, WidgetModel.decodeWords(WidgetModel.encodeWords(w)))
        assertEquals(WidgetModel.words(), WidgetModel.decodeWords(null))
        assertEquals(WidgetModel.words(), WidgetModel.decodeWords("not json"))
        assertFalse(WidgetModel.words().more.any { it.isDigit() })
    }

    @Test fun aTapsLinkCarriesWhatItOpens() {
        for (target in listOf("bot:news", "chief:", "chief:c 7/ą&x=1", "needs")) {
            val link = WidgetModel.link(target)
            assertTrue(link.startsWith("botdot://widget?"), link)
            assertEquals(target, WidgetModel.opened(link))
        }
        assertEquals("", WidgetModel.opened(WidgetModel.link(null)), "the app as it is")
        assertNull(WidgetModel.opened("botdot://signed-in?code=1"), "the sign-in's link is not the widget's")
        assertNull(WidgetModel.opened("botdot://widgetx?open=bot:a"))
    }
}
