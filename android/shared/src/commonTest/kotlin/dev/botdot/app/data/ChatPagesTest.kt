package dev.botdot.app.data

import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** What a chat keeps of its newest page in memory, so that opening it again draws at once (#2067). */
class ChatPagesTest {
    private fun run(id: String, botId: String = "b1") =
        Api.JSON.decodeFromString(Run.serializer(), """{"id":"$id","botId":"$botId","status":"success","prompt":"hi","result":"ok","startedAt":"2026-11-14T09:00:00Z"}""")

    private fun runs(n: Int, botId: String = "b1") = (1..n).map { run("r$it", botId) }

    private fun event(type: String, vararg data: Pair<String, String>) = FeedEvent(null, type, buildJsonObject { data.forEach { (k, v) -> put(k, v) } })

    @Test fun aBotsChatKeepsOnlyItsNewestPage() {
        val pages = ChatPages()
        pages.keepBot("https://a.test", "b1", runs(BotChat.PAGE + 20), pages.generation)
        val kept = assertNotNull(pages.bot("https://a.test", "b1"))
        assertEquals(BotChat.PAGE, kept.runs.size, "one page, the newest")
        assertEquals("r1", kept.runs.first().id)
        assertFalse(kept.noOlder, "older runs are left on the server")
    }

    @Test fun aShortPageSaysThereIsNothingOlder() {
        val pages = ChatPages()
        pages.keepBot("https://a.test", "b1", runs(3), pages.generation)
        assertTrue(assertNotNull(pages.bot("https://a.test", "b1")).noOlder)
    }

    @Test fun theChiefsChatKeepsItsLastMessagesWhereTheyStand() {
        val pages = ChatPages()
        val messages = (1..ChiefDesk.PAGE + 10).map { ChiefMessage(role = "chief", text = "m$it") }
        pages.keepChief("https://a.test", ChiefChat(id = "c1", messages = messages, offset = 5, total = 5 + messages.size), pages.generation)
        val kept = assertNotNull(pages.chief("https://a.test", "c1"))
        assertEquals(ChiefDesk.PAGE, kept.messages.size)
        assertEquals("m${11}", kept.messages.first().text, "the oldest of the last page")
        assertEquals(15, kept.offset, "it still says where in the whole chat its messages start")
        assertNull(pages.chief("https://a.test", "c2"))
    }

    @Test fun aGroupsChatKeepsItsNewestItemsAndSaysWhetherMoreIsLeft() {
        val pages = ChatPages()
        val items = (1..GroupChat.PAGE + 5).map { GroupItem.Message(GroupMessage(id = "m$it", text = "t", at = "2026-11-14T09:00:${(it % 60).toString().padStart(2, '0')}Z")) }
        pages.keepGroup("https://a.test", "g1", items, more = false, pages.generation)
        val kept = assertNotNull(pages.group("https://a.test", "g1"))
        assertEquals(GroupChat.PAGE, kept.items.size)
        assertEquals("m${items.size}", kept.items.last().id, "the newest are kept")
        assertTrue(kept.more, "what was cut off is older and left on the server")
    }

    @Test fun onlyTheLastTwentyChatsAreKeptAndAChatLookedAtIsKeptLonger() {
        val pages = ChatPages()
        for (i in 1..ChatPages.LIMIT) pages.keepBot("https://a.test", "b$i", runs(2, "b$i"), pages.generation)
        assertEquals(ChatPages.LIMIT, pages.size)
        assertNotNull(pages.bot("https://a.test", "b1"), "the first one is read again: it is the newest now")
        pages.keepBot("https://a.test", "b21", runs(2, "b21"), pages.generation)
        assertEquals(ChatPages.LIMIT, pages.size, "a bounded number of chats")
        assertNotNull(pages.bot("https://a.test", "b1"))
        assertNull(pages.bot("https://a.test", "b2"), "the one nobody opened for longest is dropped")
        assertNotNull(pages.bot("https://a.test", "b21"))
    }

    @Test fun anotherAccountSeesNothingAndTakesTheOldOnesAway() {
        val pages = ChatPages()
        pages.keepBot("https://a.test", "b1", runs(2), pages.generation)
        assertNull(pages.bot("https://b.test", "b1"), "another botdot, another account")
        assertEquals(0, pages.size)
        assertNull(pages.bot("https://a.test", "b1"), "and what the first had is gone, not kept for a return")
    }

    @Test fun signingOutDropsEverything() {
        val pages = ChatPages()
        pages.keepBot("https://a.test", "b1", runs(2), pages.generation)
        pages.keepGroup("https://a.test", "g1", emptyList(), more = false, pages.generation)
        pages.clear()
        assertEquals(0, pages.size)
        assertNull(pages.bot("https://a.test", "b1"))
    }

    @Test fun aLiveEventForAChatThatIsNotOnScreenMarksItsPageStaleButKeepsIt() {
        val pages = ChatPages()
        val a = "https://a.test"
        pages.keepBot(a, "b1", runs(2), pages.generation)
        pages.keepBot(a, "b2", runs(2, "b2"), pages.generation)
        pages.keepChief(a, ChiefChat(id = "c1"), pages.generation)
        pages.keepGroup(a, "g1", emptyList(), more = false, pages.generation)
        assertFalse(pages.isStale(a, "bot:b1"))
        pages.handle(event("run_finished", "botId" to "b1"))
        pages.handle(event("chief_reply", "chatId" to "c1"))
        pages.handle(event("group_message_gone", "groupId" to "g1"))
        assertTrue(pages.isStale(a, "bot:b1"))
        assertFalse(pages.isStale(a, "bot:b2"), "an event of another bot")
        assertTrue(pages.isStale(a, "chief:c1"))
        assertTrue(pages.isStale(a, "group:g1"))
        assertNotNull(pages.bot(a, "b1"), "a stale page is still drawn")
        pages.keepBot(a, "b1", runs(3), pages.generation)
        assertFalse(pages.isStale(a, "bot:b1"), "the server's page is not stale")
    }

    @Test fun aBotsMessageToAnotherBotMarksTheReceiversPageStale() {
        val pages = ChatPages()
        pages.keepBot("https://a.test", "b2", runs(2, "b2"), pages.generation)
        pages.handle(FeedEvent(null, "bot_message", buildJsonObject { put("to", buildJsonObject { put("id", "b2") }) }))
        assertTrue(pages.isStale("https://a.test", "bot:b2"))
    }

    @Test fun aResetMarksEveryPageStale() {
        val pages = ChatPages()
        pages.keepBot("https://a.test", "b1", runs(2), pages.generation)
        pages.keepGroup("https://a.test", "g1", emptyList(), more = false, pages.generation)
        pages.handle(event("reset"))
        assertTrue(pages.isStale("https://a.test", "bot:b1"))
        assertTrue(pages.isStale("https://a.test", "group:g1"))
    }

    // A chat that was open when the app signed out writes its page as it is closed (#2067): that page is the old
    // account's, and botdot's address is the same for whoever signs in next.

    @Test fun aBotsPageKeptByAChatOpenedBeforeSigningOutIsNotKept() {
        val pages = ChatPages()
        val opened = pages.generation
        pages.clear()
        pages.keepBot("https://a.test", "b1", runs(2), opened)
        assertEquals(0, pages.size)
        assertNull(pages.bot("https://a.test", "b1"), "the next account is shown nothing of it")
    }

    @Test fun theChiefsPageKeptByAChatOpenedBeforeSigningOutIsNotKept() {
        val pages = ChatPages()
        val opened = pages.generation
        pages.clear()
        pages.keepChief("https://a.test", ChiefChat(id = "c1", messages = listOf(ChiefMessage(role = "chief", text = "private"))), opened)
        assertEquals(0, pages.size)
        assertNull(pages.chief("https://a.test", "c1"))
    }

    @Test fun aGroupsPageKeptByAChatOpenedBeforeSigningOutIsNotKept() {
        val pages = ChatPages()
        val opened = pages.generation
        pages.clear()
        pages.keepGroup("https://a.test", "g1", emptyList(), more = false, generation = opened)
        assertEquals(0, pages.size)
        assertNull(pages.group("https://a.test", "g1"))
    }

    @Test fun aChatOpenedAfterSigningOutKeepsItsPageAsBefore() {
        val pages = ChatPages()
        pages.clear()
        pages.keepBot("https://a.test", "b1", runs(2), pages.generation)
        assertNotNull(pages.bot("https://a.test", "b1"))
    }

    @Test fun aChatOpenedBeforeEveryLaterSigningOutIsIgnoredNotOnlyTheFirst() {
        val pages = ChatPages()
        val opened = pages.generation
        pages.clear()
        pages.clear()
        pages.keepBot("https://a.test", "b1", runs(2), opened)
        assertEquals(0, pages.size)
    }
}
