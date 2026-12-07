package dev.botdot.app.data

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.emptyFlow
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.withContext
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue
import kotlin.test.fail

/**
 * A chat opened again draws the newest page it last had at once, then botdot's page replaces it (#2067): a bot's chat,
 * the Chief's and a group's, each against a fake botdot whose answer waits until the test lets it through.
 */
class ChatOpensAtOnceTest {
    private suspend fun TestScope.until(what: String, done: suspend () -> Boolean) {
        repeat(400) {
            if (done()) return
            advanceTimeBy(50)
            runCurrent()
            withContext(Dispatchers.Default) { delay(5) }
        }
        fail("never: $what")
    }

    /** A moment for the chat's own reads to have been tried: its answers are held, so nothing may change. */
    private suspend fun TestScope.moment() {
        advanceTimeBy(1_000); runCurrent()
        withContext(Dispatchers.Default) { delay(100) }
        runCurrent()
    }

    private fun TestScope.store(api: Api): Pair<MutableStateFlow<Api?>, Store> {
        val flow = MutableStateFlow<Api?>(api)
        val store = Store(backgroundScope, flow)
        runCurrent() // the Store takes its botdot first, and starts from nothing: what is set here comes after
        store.version.set(VersionInfo(features = emptyList()))
        return flow to store
    }

    // A bot's chat

    private fun run(id: String, result: String) =
        """{"id":"$id","botId":"b1","status":"success","prompt":"hi","result":"$result","startedAt":"2026-11-14T09:00:00Z"}"""

    private class Botdot(base: String, private val runs: () -> String) {
        /** While set, botdot does not answer for the runs. */
        var hold: CompletableDeferred<Unit>? = null
        val server = FakeServer(base = base) { t ->
            when (t.path) {
                "/api/runs" -> { hold?.await(); 200 to runs() }
                else -> 200 to "[]"
            }
        }
    }

    @Test fun aSecondChatOfTheSameBotStartsWithTheFirstOnesRunsAndBotdotsPageReplacesThem() = runTest {
        var runs = "[${run("r1", "First answer")}]"
        val botdot = Botdot("https://a.test") { runs }
        val api = botdot.server.api
        val (_, store) = store(api)
        val first = BotChat(backgroundScope, api, store, emptyFlow(), "b1")
        first.start()
        until("the first chat is loaded") { first.state.value.loaded }
        first.stop()

        runs = "[${run("r2", "Second answer")}, ${run("r1", "First answer")}]"
        botdot.hold = CompletableDeferred()
        val second = BotChat(backgroundScope, api, store, emptyFlow(), "b1")
        assertTrue(second.state.value.loaded, "no empty state, no spinner")
        assertEquals(listOf("r1"), second.state.value.shown.map { it.id }, "the first chat's runs, before botdot has answered")
        second.start()
        moment()
        assertTrue(second.state.value.loaded)
        assertEquals(listOf("r1"), second.state.value.runs.map { it.run.id }, "still drawn while botdot is asked")

        botdot.hold?.complete(Unit)
        until("botdot's page is in place") { second.state.value.shown.map { it.id } == listOf("r2", "r1") }
        assertTrue(second.state.value.loaded)
    }

    @Test fun aChatLeftWithAMessageOfItsOwnKeepsItForTheNextOne() = runTest {
        val botdot = Botdot("https://a.test") { "[${run("r1", "First answer")}]" }
        val api = botdot.server.api
        val (_, store) = store(api)
        val first = BotChat(backgroundScope, api, store, emptyFlow(), "b1")
        first.start()
        until("loaded") { first.state.value.loaded }
        first.stop()
        // Another bot's chat is a chat of its own.
        val other = BotChat(backgroundScope, api, store, emptyFlow(), "b2")
        assertFalse(other.state.value.loaded)
    }

    @Test fun aChatOfAnotherAccountDoesNotSeeTheRunsOfThisOne() = runTest {
        val a = Botdot("https://a.test") { "[${run("r1", "For account A")}]" }
        val b = Botdot("https://b.test") { "[]" }
        val (flow, store) = store(a.server.api)
        val first = BotChat(backgroundScope, a.server.api, store, emptyFlow(), "b1")
        first.start()
        until("loaded") { first.state.value.loaded }
        first.stop()

        flow.value = b.server.api // another account: the app is on another botdot
        runCurrent()
        b.hold = CompletableDeferred()
        val other = BotChat(backgroundScope, b.server.api, store, emptyFlow(), "b1")
        assertFalse(other.state.value.loaded, "nothing of the other account is drawn")
        assertEquals(emptyList(), other.state.value.shown)
        assertEquals(0, store.chatPages.size)

        flow.value = a.server.api // and back: what it had was dropped, not kept for a return
        runCurrent()
        assertFalse(BotChat(backgroundScope, a.server.api, store, emptyFlow(), "b1").state.value.loaded)
    }

    @Test fun signingOutDropsWhatChatsKept() = runTest {
        val botdot = Botdot("https://a.test") { "[${run("r1", "First answer")}]" }
        val api = botdot.server.api
        val (_, store) = store(api)
        val first = BotChat(backgroundScope, api, store, emptyFlow(), "b1")
        first.start()
        until("loaded") { first.state.value.loaded }
        first.stop()
        store.chatPages.clear()
        assertFalse(BotChat(backgroundScope, api, store, emptyFlow(), "b1").state.value.loaded)
    }

    @Test fun anEventWhileTheChatIsOffScreenMarksItsPageStaleAndItIsStillDrawn() = runTest {
        val botdot = Botdot("https://a.test") { "[${run("r1", "First answer")}]" }
        val api = botdot.server.api
        val (_, store) = store(api)
        val first = BotChat(backgroundScope, api, store, emptyFlow(), "b1")
        first.start()
        until("loaded") { first.state.value.loaded }
        first.stop()
        store.handle(FeedEvent(null, "run_finished", kotlinx.serialization.json.buildJsonObject { put("botId", kotlinx.serialization.json.JsonPrimitive("b1")) }))
        assertTrue(store.chatPages.isStale(api.baseUrl, "bot:b1"))
        val second = BotChat(backgroundScope, api, store, emptyFlow(), "b1")
        assertTrue(second.state.value.loaded, "a stale page does not block drawing")
        assertEquals(listOf("r1"), second.state.value.shown.map { it.id })
    }

    // The Chief's chat

    private fun chiefChat(vararg texts: String) =
        """{"id":"c1","messages":[${texts.joinToString(",") { """{"role":"chief","text":"$it"}""" }}],"total":${texts.size}}"""

    private class ChiefBotdot(base: String, private val chat: () -> String) {
        var hold: CompletableDeferred<Unit>? = null
        val server = FakeServer(base = base) { t ->
            when (t.path) {
                "/api/chief/chats/c1" -> { hold?.await(); 200 to chat() }
                "/api/chief" -> 200 to """{"chats":[{"id":"c1","title":"Plans"}]}"""
                else -> 200 to "[]"
            }
        }
    }

    @Test fun theChiefsChatOpensWithTheMessagesItLastHadAndBotdotsPageReplacesThem() = runTest {
        var text = "Plan for today"
        val botdot = ChiefBotdot("https://a.test") { chiefChat(text) }
        val api = botdot.server.api
        val (_, store) = store(api)
        val first = ChiefDesk(backgroundScope, api, store, emptyFlow(), startChat = "c1")
        first.start()
        until("loaded") { first.state.value.loaded }
        first.stop()

        text = "A newer plan"
        botdot.hold = CompletableDeferred()
        val second = ChiefDesk(backgroundScope, api, store, emptyFlow(), startChat = "c1")
        assertTrue(second.state.value.loaded)
        assertEquals(listOf("Plan for today"), second.state.value.messages.map { it.text }, "before botdot has answered")
        assertEquals("c1", second.state.value.chatId)
        second.start()
        moment()
        assertEquals(listOf("Plan for today"), second.state.value.messages.map { it.text })
        botdot.hold?.complete(Unit)
        until("botdot's page is in place") { second.state.value.messages.map { it.text } == listOf("A newer plan") }
    }

    @Test fun theChiefsLatestChatOpensWithItsKeptMessagesWhenItsListIsKnown() = runTest {
        val botdot = ChiefBotdot("https://a.test") { chiefChat("Plan for today") }
        val api = botdot.server.api
        val (_, store) = store(api)
        val first = ChiefDesk(backgroundScope, api, store, emptyFlow())
        first.start()
        until("loaded") { first.state.value.loaded && first.state.value.messages.isNotEmpty() }
        first.stop()
        assertTrue(store.chief.value.value != null, "its list is held")

        botdot.hold = CompletableDeferred()
        val second = ChiefDesk(backgroundScope, api, store, emptyFlow())
        assertTrue(second.state.value.loaded)
        assertEquals(listOf("Plan for today"), second.state.value.messages.map { it.text })
    }

    @Test fun aChiefChatOfAnotherAccountDoesNotSeeTheMessagesOfThisOne() = runTest {
        val a = ChiefBotdot("https://a.test") { chiefChat("Account A only") }
        val b = ChiefBotdot("https://b.test") { chiefChat() }
        val (flow, store) = store(a.server.api)
        val first = ChiefDesk(backgroundScope, a.server.api, store, emptyFlow(), startChat = "c1")
        first.start()
        until("loaded") { first.state.value.loaded }
        first.stop()
        flow.value = b.server.api
        runCurrent()
        b.hold = CompletableDeferred()
        val other = ChiefDesk(backgroundScope, b.server.api, store, emptyFlow(), startChat = "c1")
        assertFalse(other.state.value.loaded)
        assertEquals(emptyList(), other.state.value.messages)
    }

    // A group's chat

    private fun message(id: String, text: String, at: String) = """{"type":"message","id":"$id","text":"$text","at":"$at"}"""

    private fun groupPage(vararg items: String, more: Boolean = false) = """{"items":[${items.joinToString(",")}],"more":$more,"working":[],"asks":null,"limit":null}"""

    private class GroupBotdot(base: String, private val page: () -> String) {
        var hold: CompletableDeferred<Unit>? = null
        val server = FakeServer(base = base) { t ->
            when (t.path) {
                "/api/group-chats/g1/chat" -> { hold?.await(); 200 to page() }
                else -> 200 to "[]"
            }
        }
    }

    @Test fun aGroupsChatOpensWithTheItemsItLastHadAndBotdotsPageReplacesThem() = runTest {
        var page = groupPage(message("m1", "Ship it?", "2026-11-14T09:00:00Z"))
        val botdot = GroupBotdot("https://a.test") { page }
        val api = botdot.server.api
        val (_, store) = store(api)
        val first = GroupChat(backgroundScope, api, store, emptyFlow(), "g1")
        first.start()
        until("loaded") { first.state.value.loaded }
        first.stop()

        page = groupPage(message("m1", "Ship it?", "2026-11-14T09:00:00Z"), message("m2", "Yes", "2026-11-14T09:01:00Z"))
        botdot.hold = CompletableDeferred()
        val second = GroupChat(backgroundScope, api, store, emptyFlow(), "g1")
        assertTrue(second.state.value.loaded)
        assertFalse(second.state.value.showsEmpty, "no empty state while botdot is asked")
        assertEquals(listOf("m1"), second.state.value.rows.map { it.id }, "before botdot has answered")
        second.start()
        moment()
        assertEquals(listOf("m1"), second.state.value.rows.map { it.id })
        botdot.hold?.complete(Unit)
        until("botdot's page is in place") { second.state.value.rows.map { it.id } == listOf("m1", "m2") }
    }

    @Test fun aGroupChatOpenedAfterMoreThanAPageArrivedHoldsBotdotsPageAloneNotWhatItKept() = runTest {
        var page = groupPage(message("m1", "Kept, then taken back", "2026-11-14T09:00:00Z"), message("m2", "Kept", "2026-11-14T09:01:00Z"))
        val botdot = GroupBotdot("https://a.test") { page }
        val api = botdot.server.api
        val (_, store) = store(api)
        val first = GroupChat(backgroundScope, api, store, emptyFlow(), "g1")
        first.start()
        until("loaded") { first.state.value.loaded }
        first.stop()

        // A page of new items arrived while it was away, with more before them: m1 was taken back, m2 is out of reach.
        page = groupPage(message("m10", "New", "2026-11-15T09:00:00Z"), message("m11", "Newer", "2026-11-15T09:01:00Z"), more = true)
        botdot.hold = CompletableDeferred()
        val second = GroupChat(backgroundScope, api, store, emptyFlow(), "g1")
        assertEquals(listOf("m1", "m2"), second.state.value.rows.map { it.id }, "before botdot has answered")
        second.start()
        botdot.hold?.complete(Unit)
        until("botdot's page is in place") { second.state.value.rows.map { it.id } == listOf("m10", "m11") }
        second.stop()
        assertEquals(true, store.chatPages.group(api.baseUrl, "g1")?.more, "older items are left on botdot, whatever the kept page said")
    }

    @Test fun aGroupChatOfAnotherAccountDoesNotSeeTheItemsOfThisOne() = runTest {
        val a = GroupBotdot("https://a.test") { groupPage(message("m1", "Account A only", "2026-11-14T09:00:00Z")) }
        val b = GroupBotdot("https://b.test") { groupPage() }
        val (flow, store) = store(a.server.api)
        val first = GroupChat(backgroundScope, a.server.api, store, emptyFlow(), "g1")
        first.start()
        until("loaded") { first.state.value.loaded }
        first.stop()
        flow.value = b.server.api
        runCurrent()
        b.hold = CompletableDeferred()
        val other = GroupChat(backgroundScope, b.server.api, store, emptyFlow(), "g1")
        assertFalse(other.state.value.loaded)
        assertEquals(emptyList(), other.state.value.rows.map { it.id })
    }

    // Signing out while a chat is open (#2067): the chat is closed after the pages were cleared, and its page is the old
    // account's. Botdot's address is the same for whoever signs in next, so the page must not be kept.

    @Test fun aBotsChatClosedAfterSigningOutKeepsNothingForTheNextAccount() = runTest {
        val botdot = Botdot("https://a.test") { "[${run("r1", "The first person's answer")}]" }
        val api = botdot.server.api
        val (_, store) = store(api)
        val first = BotChat(backgroundScope, api, store, emptyFlow(), "b1")
        first.start()
        until("loaded") { first.state.value.loaded }
        store.chatPages.clear() // signing out
        first.stop() // the screen is gone, and the chat with it
        assertEquals(0, store.chatPages.size)
        assertFalse(BotChat(backgroundScope, api, store, emptyFlow(), "b1").state.value.loaded, "the next account is shown nothing")
    }

    @Test fun theChiefsChatClosedAfterSigningOutKeepsNothingForTheNextAccount() = runTest {
        val botdot = ChiefBotdot("https://a.test") { chiefChat("The first person's plan") }
        val api = botdot.server.api
        val (_, store) = store(api)
        val first = ChiefDesk(backgroundScope, api, store, emptyFlow(), startChat = "c1")
        first.start()
        until("loaded") { first.state.value.loaded }
        store.chatPages.clear()
        first.stop()
        assertEquals(0, store.chatPages.size)
        val next = ChiefDesk(backgroundScope, api, store, emptyFlow(), startChat = "c1")
        assertFalse(next.state.value.loaded)
        assertEquals(emptyList(), next.state.value.messages)
    }

    @Test fun aGroupsChatClosedAfterSigningOutKeepsNothingForTheNextAccount() = runTest {
        val botdot = GroupBotdot("https://a.test") { groupPage(message("m1", "The first person's message", "2026-11-14T09:00:00Z")) }
        val api = botdot.server.api
        val (_, store) = store(api)
        val first = GroupChat(backgroundScope, api, store, emptyFlow(), "g1")
        first.start()
        until("loaded") { first.state.value.loaded }
        store.chatPages.clear()
        first.stop()
        assertEquals(0, store.chatPages.size)
        val next = GroupChat(backgroundScope, api, store, emptyFlow(), "g1")
        assertFalse(next.state.value.loaded)
        assertEquals(emptyList(), next.state.value.rows.map { it.id })
    }

    @Test fun aChatOpenedAfterSigningInAgainKeepsItsPage() = runTest {
        val botdot = Botdot("https://a.test") { "[${run("r1", "The second person's answer")}]" }
        val api = botdot.server.api
        val (_, store) = store(api)
        store.chatPages.clear()
        val chat = BotChat(backgroundScope, api, store, emptyFlow(), "b1")
        chat.start()
        until("loaded") { chat.state.value.loaded }
        chat.stop()
        assertTrue(BotChat(backgroundScope, api, store, emptyFlow(), "b1").state.value.loaded)
    }
}
