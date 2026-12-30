package dev.botdot.app.data

import io.ktor.client.engine.mock.MockEngine
import io.ktor.client.engine.mock.respond
import io.ktor.http.ContentType
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpStatusCode
import io.ktor.http.content.TextContent
import io.ktor.http.headersOf
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.withContext
import kotlinx.io.Buffer
import kotlinx.io.writeString
import kotlinx.serialization.json.jsonObject
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * A project's page as both phones draw it (ProjectDesk, #1366): the Android app's Company rules, from the shared Store,
 * and what each tap sends to a fake botdot (Ktor's MockEngine, as NeedsDeskTest), on Android's host and in the iOS
 * simulator alike.
 */
class ProjectDeskTest {
    private data class Asked(val method: String, val path: String, val query: String, val body: String)

    private class FakeBotdot(answer: suspend (Asked) -> Pair<Int, String>) {
        private val lock = Mutex()
        private val took = mutableListOf<Asked>()
        val api = Api("https://botdot.test", MockEngine { req ->
            val asked = Asked(req.method.value, req.url.encodedPath.removePrefix("/api"), req.url.encodedQuery, (req.body as? TextContent)?.text.orEmpty())
            lock.withLock { took += asked }
            val (status, body) = answer(asked)
            respond(body, HttpStatusCode.fromValue(status), headersOf(HttpHeaders.ContentType, ContentType.Application.Json.toString()))
        })
        suspend fun asked(): List<Asked> = lock.withLock { took.toList() }
    }

    private val all = listOf(CompanySetup.FEATURE, ManyProjects.SETTINGS, ManyProjects.TIDY, ManyProjects.CHIEF, ManyProjects.MANAGER_BOT,
        ProjectBots.FEATURE, ProjectCards.FEATURE, ProjectFiles.FEATURE, Groups.TEAM_CHATS)

    private fun bot(json: String): Bot = Api.JSON.decodeFromString(Bot.serializer(), json)
    private fun company(json: String): Company = CompanySetup.of(json)

    private val kitchen = """{"id":"p1","name":"Kitchen","phase":"running","day":12,"color":"#34c759","folder":{"name":"kitchen","path":"/home/projects/kitchen"},
        "teams":[{"id":"t1","name":"Crew","bots":["b1","b2"],"lead":"b2"}],"bots":["b3"],"cards":[{"id":"k1","ask":"Quotes","state":"ready"}]}"""

    /** [reads]: the Store reads from [fake] too, so a project read again reaches it. */
    private fun TestScope.desk(fake: FakeBotdot, features: List<String> = all, c: String = kitchen, reads: Boolean = false, wait: suspend (Long) -> Unit = { delay(it) }): Pair<Store, ProjectDesk> {
        val store = Store(backgroundScope, MutableStateFlow(if (reads) fake.api else null))
        runCurrent() // the Store takes its botdot first, and starts from nothing: what is set here comes after (#2402)
        store.version.set(VersionInfo(features = features))
        store.bots.set(listOf(
            bot("""{"id":"b1","name":"Ada","description":"Plans"}"""),
            bot("""{"id":"b2","name":"Bo","running":true}"""),
            bot("""{"id":"b3","name":"Cy","asks":{"text":"Which tiles?"}}"""),
            bot("""{"id":"b4","name":"Di"}"""),
        ))
        store.groups.set(listOf(Api.JSON.decodeFromString(Group.serializer(), """{"id":"g1","name":"Crew","team":"t1"}""")))
        store.chief.set(ChiefOverview())
        store.needs.set(Needs())
        store.dashboard.set(Dashboard())
        store.company.set(CompanyHeld(company(c)))
        return store to ProjectDesk(store, fake.api, backgroundScope, wait = wait)
    }

    private suspend fun TestScope.until(what: String, done: suspend () -> Boolean) = waitUntil(what, advanceBy = 50, done = done)

    /** Like [until] without moving the virtual clock: for what must be seen while an Undo still stands, waiting on botdot's answer in real time. */
    private suspend fun TestScope.untilAnswered(what: String, done: suspend () -> Boolean) = waitUntil(what, done = done)

    @Test fun theProjectIsOneSpaceWithWhatWaitsInIt() = runTest {
        val (_, desk) = desk(FakeBotdot { 200 to "{}" })
        runCurrent()
        val s = desk.state.value
        assertTrue(s.shows)
        assertEquals(listOf("Kitchen"), s.spaces.map { it.name })
        assertEquals(1, s.spaces.single().asks) // Cy's question
        assertEquals("Kitchen", s.name)
        assertEquals(12, s.day)
    }

    @Test fun theToDoAddsTicksAndFiltersItsItems() = runTest {
        val fake = FakeBotdot { a -> if (a.method == "GET") 200 to "{}" else 200 to kitchen }
        val (_, desk) = desk(fake, all + ProjectTodo.FEATURE)
        until("the To-do") { desk.state.value.todo != null }
        assertEquals("To-do", desk.state.value.todo!!.title)
        assertTrue(desk.addTodo("@Ada plan the menu", null, "2026-12-01", Repeat("week", days = listOf(1))))
        val added = fake.asked().last { it.path == "/company/todos" }
        assertEquals("POST", added.method)
        assertTrue(added.body.contains("\"text\":\"plan the menu\"") && added.body.contains("\"bot\":\"b1\""), added.body)
        assertTrue(added.body.contains("\"due\":\"2026-12-01\"") && added.body.contains("\"every\":\"week\""), added.body)
        assertFalse(desk.addTodo("   ", null, null, null), "nothing typed: nothing sent")
        desk.tickTodo("k9", true)
        assertEquals("PUT", fake.asked().last { it.path == "/company/todos/k9" }.method)
        desk.todoFilter("bots")
        until("the filter") { desk.state.value.todo?.filter == "bots" }
        desk.todoFilter("nonsense")
        runCurrent()
        assertEquals("bots", desk.state.value.todo?.filter, "only the four filters")
    }

    @Test fun aTypedDayAndRhythmAreSentAsTheDueAndRepeatTheOwnersPickWins() = runTest {
        val fake = FakeBotdot { a -> if (a.method == "GET") 200 to "{}" else 200 to kitchen }
        val (_, desk) = desk(fake, all + ProjectTodo.FEATURE)
        until("the To-do") { desk.state.value.todo != null }
        assertTrue(desk.addTyped("@Ada plan the menu every Monday", null, null, null))
        val added = fake.asked().last { it.path == "/company/todos" }
        assertTrue(added.body.contains("\"text\":\"plan the menu\"") && added.body.contains("\"bot\":\"b1\""), added.body)
        assertTrue(added.body.contains("\"every\":\"week\"") && added.body.contains("\"days\":[1]"), added.body)
        assertTrue(desk.addTyped("send the deck tomorrow", null, "2030-01-02", null))
        val picked = fake.asked().last { it.path == "/company/todos" }
        assertTrue(picked.body.contains("\"due\":\"2030-01-02\""), picked.body)
        assertTrue(desk.addTyped("send the deck tomorrow", null, null, null, "tomorrow"))
        val dropped = fake.asked().last { it.path == "/company/todos" }
        assertTrue(dropped.body.contains("\"text\":\"send the deck tomorrow\"") && !dropped.body.contains("\"due\""), dropped.body)
        assertTrue(desk.addTodo("send the deck tomorrow", null, null, null), "the plain add reads no words: the iOS row sends what it is told")
        assertTrue(fake.asked().last { it.path == "/company/todos" }.body.contains("\"text\":\"send the deck tomorrow\""))
    }

    @Test fun aBoardTheOwnerArrangedReadsInItsCanvasOrderOnAPhone() = runTest {
        // Files under the days line, the card at the top: a phone's column reads them from the top (ADR 147).
        val arranged = kitchen.dropLast(1) + ""","layout":{"card:k1":[0,0,392,220],"days":[0,236,1200,140],"files":[0,392,392,260]}}"""
        val (store, desk) = desk(FakeBotdot { 200 to "{}" }, all + BoardCanvas.FEATURE + ProjectFiles.FEATURE, arranged)
        until("the project") { desk.state.value.project != null }
        val order = desk.state.value.order!!
        assertEquals(listOf("card:k1", "days", "files"), order.filter { it in setOf("card:k1", "days", "files") })
        assertTrue("new-card" in order, "a tile with no place takes a free spot: " + order)
        store.version.set(VersionInfo(features = all + ProjectFiles.FEATURE))
        until("without project-layout, the usual flow") { desk.state.value.order == null }
        store.company.set(CompanyHeld(company(kitchen)))
        store.version.set(VersionInfo(features = all + BoardCanvas.FEATURE))
        until("never arranged: the usual flow") { desk.state.value.project != null && desk.state.value.order == null }
    }

    @Test fun theChiefsSuggestedBotAndNewTeamAreTheTeamsPiece() = runTest {
        val suggesting = kitchen.dropLast(1) + ""","suggestion":{"name":"Cook","why":"For the menus","team":"t1"},"teams":[{"id":"t1","name":"Crew","color":"#ff9500","bots":["b1","b2"],"lead":"b2"}]}"""
        val fake = FakeBotdot { a -> if (a.method == "GET") 200 to "{}" else 200 to kitchen }
        val (_, desk) = desk(fake, all, suggesting)
        until("the project") { desk.state.value.suggested != null }
        with(desk.state.value) {
            assertEquals("Cook", suggested?.name)
            assertEquals("#ff9500", ManyProjects.suggestedColor(project!!, suggested!!), "the colour of the team it would join")
            assertTrue(addsTeam)
            assertEquals(listOf("b3", "b4", "b1", "b2"), teamCandidates.map { it.id }, "the bots in no team first")
        }
        assertTrue(desk.answerSuggested(add = true))
        assertEquals("POST", fake.asked().last { it.path == "/company/suggestion/add" }.method)
        assertTrue(desk.answerSuggested(add = false))
        assertEquals("DELETE", fake.asked().last { it.path == "/company/suggestion" }.method)
    }

    @Test fun thePlanIsApprovedOrChangedAndADecisionAddedOrRemoved() = runTest {
        val fake = FakeBotdot { a -> if (a.method == "GET") 200 to "{}" else 200 to kitchen }
        val (_, desk) = desk(fake)
        until("the project") { desk.state.value.project != null }
        assertTrue(desk.approvePlan())
        assertEquals("POST", fake.asked().last { it.path == "/company/plan/approve" }.method)
        assertFalse(desk.changePlan("  "), "nothing typed, nothing sent")
        assertTrue(desk.changePlan("Less on docs"))
        assertEquals("""{"text":"Less on docs"}""", fake.asked().last { it.path == "/company/plan/change" }.body)
        assertTrue(desk.addDecision("Launch in Polish first because most users are Polish"))
        assertEquals("""{"text":"Launch in Polish first","why":"most users are Polish"}""", fake.asked().last { it.path == "/company/decisions" }.body)
        assertTrue(desk.deleteDecision("d1"))
        assertEquals("DELETE", fake.asked().last { it.path == "/company/decisions/d1" }.method)
    }

    @Test fun itsOverviewShowsOnceTheFeaturesSaySo() = runTest {
        val (store, desk) = desk(FakeBotdot { 200 to "{}" })
        until("the project") { desk.state.value.project != null }
        assertFalse(desk.state.value.overview, "a botdot without project-overview")
        store.version.set(VersionInfo(features = all + ProjectOverview.FEATURE))
        until("drawn again with the features") { desk.state.value.overview }
    }

    @Test fun aTeamsLeadComesFirstWithTheCrownAndItsChat() = runTest {
        val (_, desk) = desk(FakeBotdot { 200 to "{}" })
        runCurrent()
        val t = desk.state.value.teams.single()
        assertEquals(listOf("Bo", "Ada"), t.keys.map { it.bot.name })
        assertEquals(listOf(true, false), t.keys.map { it.lead })
        assertEquals(listOf(true, false), t.keys.map { it.crown })
        assertEquals("g1", t.chat)
        assertEquals("1 working", t.word)
        assertEquals("Plans", t.keys[1].line)
    }

    @Test fun withNoLeadSetTheFirstMemberLeadsWithoutTheCrownWhenAlone() = runTest {
        val (_, desk) = desk(FakeBotdot { 200 to "{}" }, c = kitchen.replace(",\"lead\":\"b2\"", "").replace("[\"b1\",\"b2\"]", "[\"b1\"]"))
        runCurrent()
        val k = desk.state.value.teams.single().keys.single()
        assertTrue(k.lead)
        assertFalse(k.crown)
    }

    @Test fun aSecondTapWhileTheChiefChatIsMadeAsksNothing() = runTest {
        val gate = CompletableDeferred<Unit>()
        val fake = FakeBotdot { a -> if (a.path == "/company/chief-chat") { gate.await(); 200 to """{"chatId":"c7"}""" } else 200 to "{}" }
        val (_, desk) = desk(fake)
        runCurrent()
        val first = async(Dispatchers.Default) { desk.chiefChat() }
        until("the first is asked") { fake.asked().any { it.path == "/company/chief-chat" } }
        assertEquals("", desk.chiefChat())
        gate.complete(Unit)
        assertEquals("c7", first.await())
        assertEquals(1, fake.asked().count { it.path == "/company/chief-chat" })
    }

    @Test fun theProjectsOwnBotsAreKeysAndAddBotOffersTheOthers() = runTest {
        val (_, desk) = desk(FakeBotdot { 200 to "{}" })
        runCurrent()
        val s = desk.state.value
        assertEquals(listOf("Cy"), s.own.map { it.bot.name })
        assertTrue(s.own.single().asks)
        assertEquals("Which tiles?", s.own.single().line)
        assertEquals(listOf("Di"), s.addable.map { it.name })
    }

    @Test fun withoutTheirFeaturesThereIsNoGearNoTidyNoCardsAndNoFilesTile() = runTest {
        val (_, desk) = desk(FakeBotdot { 200 to "{}" }, features = listOf(CompanySetup.FEATURE))
        runCurrent()
        val s = desk.state.value
        assertFalse(s.settings)
        assertFalse(s.tidy)
        assertNull(s.cards)
        assertFalse(s.filesTile)
        assertFalse(s.ownBots)
        assertNull(s.teams.single().chat)
    }

    @Test fun theProjectManagerIsTheDefaultChat() = runTest {
        val (_, desk) = desk(FakeBotdot { 200 to "{}" }, c = kitchen.replace("\"day\":12", "\"day\":12,\"lead\":\"b1\""))
        runCurrent()
        val chat = assertNotNull(desk.state.value.chat)
        assertEquals("bot/b1", chat.route)
        assertEquals("Ada", chat.bot?.name)
        assertEquals("Ada", desk.state.value.manager?.name)
    }

    @Test fun withoutAManagerTheDefaultChatIsTheProjectsChiefChat() = runTest {
        val (store, desk) = desk(FakeBotdot { 200 to "{}" }, c = kitchen.replace("\"day\":12", "\"day\":12,\"chiefChat\":\"c9\""))
        store.chief.set(ChiefOverview(chats = listOf(ChiefChatSummary("c9", unread = 2))))
        runCurrent()
        val chat = assertNotNull(desk.state.value.chat)
        assertEquals("chief/c9", chat.route)
        assertNull(chat.bot)
        assertEquals(2, chat.waiting)
        assertEquals(2, desk.state.value.chiefWaiting)
    }

    @Test fun theProjectsChiefChatIsMadeOnTheFirstTap() = runTest {
        val fake = FakeBotdot { a -> if (a.path == "/company/chief-chat") 200 to """{"chatId":"c7"}""" else 200 to "{}" }
        val (_, desk) = desk(fake)
        runCurrent()
        assertEquals("c7", desk.chiefChat())
        assertEquals(1, fake.asked().count { it.path == "/company/chief-chat" && it.method == "POST" })
    }

    @Test fun oneChangeOfTheOwnBotsAtATime() = runTest {
        val gate = CompletableDeferred<Unit>()
        val fake = FakeBotdot { a ->
            if (a.path == "/company/bots") { gate.await(); 200 to kitchen.replace("\"bots\":[\"b3\"]", "\"bots\":[\"b3\",\"b4\"]") } else 200 to "{}"
        }
        val (store, desk) = desk(fake)
        runCurrent()
        val first = async(Dispatchers.Default) { desk.addOwn(listOf("b4")) }
        until("the first is on its way") { desk.state.value.ownSaving }
        assertFalse(desk.removeOwn("b3")) // the second waits for nothing: it is not sent
        gate.complete(Unit)
        assertTrue(first.await())
        until("the answer is taken") { store.company.value.value?.company?.bots == listOf("b3", "b4") }
        val sent = fake.asked().filter { it.path == "/company/bots" }
        assertEquals(1, sent.size)
        assertEquals("""{"bots":["b3","b4"]}""", sent.single().body)
        until("the next change is let in") { !desk.state.value.ownSaving }
    }

    @Test fun aRefusedNewCardOpensAgainWithItsWordsAndSaysWhy() = runTest {
        val fake = FakeBotdot { a -> if (a.path == "/company/cards") 400 to """{"error":"Too many cards"}""" else 200 to "{\"company\":null}" }
        val (_, desk) = desk(fake)
        runCurrent()
        desk.openCard(ProjectCards.NEW)
        runCurrent()
        assertTrue(desk.state.value.cards!!.last() is ProjectCards.Slot.Ask)
        desk.ask("Open quotes")
        runCurrent()
        val s = desk.state.value
        assertEquals("Open quotes", s.refused)
        assertTrue(s.cards!!.last() is ProjectCards.Slot.Ask)
        assertEquals("Too many cards", s.notice)
        assertEquals(1, s.noticeCount)
    }

    @Test fun aRemovedCardStandsAsRemovedUndoThenLeavesTheRowWhenItsDeleteIsSent() = runTest {
        val gate = CompletableDeferred<Unit>()
        val fake = FakeBotdot { a -> if (a.method == "DELETE") { gate.await(); 200 to kitchen.replace(""","cards":[{"id":"k1","ask":"Quotes","state":"ready"}]""", "") } else 200 to "{}" }
        val (_, desk) = desk(fake)
        runCurrent()
        assertEquals(2, desk.state.value.cards!!.size) // the card and New card
        desk.removeCard("k1")
        runCurrent()
        assertTrue(desk.state.value.cards!!.first() is ProjectCards.Slot.Removed, "Removed · Undo where the card was")
        advanceTimeBy(ProjectDesk.UNDO_MS - 1)
        runCurrent()
        assertTrue(fake.asked().none { it.method == "DELETE" }, "nothing is sent while Undo stands")
        advanceTimeBy(1)
        runCurrent()
        until("the DELETE is sent") { fake.asked().any { it.method == "DELETE" && it.path == "/company/cards/k1" } }
        until("off the row once sent") { desk.state.value.cards!!.size == 1 }
        assertFalse(desk.undoRemoveCard("k1"), "too late: it was sent")
        gate.complete(Unit)
        until("New card alone") { desk.state.value.cards == listOf(ProjectCards.Slot.New) }
    }

    @Test fun undoOfARemoveBringsTheCardBackAndSendsNothing() = runTest {
        val fake = FakeBotdot { 200 to "{}" }
        val (_, desk) = desk(fake)
        runCurrent()
        desk.removeCard("k1")
        runCurrent()
        assertTrue(desk.undoRemoveCard("k1"))
        runCurrent()
        assertTrue(desk.state.value.cards!!.first() is ProjectCards.Slot.Card, "the card as it was")
        advanceTimeBy(ProjectDesk.UNDO_MS * 3)
        runCurrent()
        assertTrue(fake.asked().none { it.method == "DELETE" }, "Undo sent nothing")
        assertFalse(desk.undoRemoveCard("k1"), "nothing to take back a second time")
    }

    @Test fun aRemoveBotdotRefusesPutsTheCardBack() = runTest {
        val fake = FakeBotdot { a -> if (a.method == "DELETE") 400 to """{"error":"Not yours."}""" else 200 to "{}" }
        val (_, desk) = desk(fake)
        runCurrent()
        desk.removeCard("k1")
        advanceTimeBy(ProjectDesk.UNDO_MS)
        runCurrent()
        until("the refusal is said") { desk.state.value.notice == "Not yours." }
        until("the card is back") { desk.state.value.cards!!.first() is ProjectCards.Slot.Card }
    }

    @Test fun leavingThePageSendsTheDeleteThatWaitsForUndo() = runTest {
        val fake = FakeBotdot { 200 to "{}" }
        val (_, desk) = desk(fake)
        runCurrent()
        desk.removeCard("k1")
        runCurrent()
        assertTrue(fake.asked().none { it.method == "DELETE" })
        desk.close()
        until("the DELETE went at once") { fake.asked().any { it.method == "DELETE" && it.path == "/company/cards/k1" } }
    }

    private val withItems = kitchen.dropLast(1) + ""","todos":[
        {"id":"t1","text":"Send the nubmers","done":false,"by":"you"},
        {"id":"t2","text":"Call Mia","done":false,"by":"you","bot":"b1","due":"2099-01-01"}]}"""

    @Test fun aDeletedItemIsALineWhileUndoStandsAndItsDeleteIsSentAfterTheTime() = runTest {
        val fake = FakeBotdot { a -> if (a.method == "GET") 200 to "{}" else 200 to withItems.replace("""{"id":"t1","text":"Send the nubmers","done":false,"by":"you"},""", "") }
        val (_, desk) = desk(fake, all + ProjectTodo.FEATURE, withItems)
        until("the To-do") { desk.state.value.todo != null }
        desk.deleteTodo("t1")
        runCurrent()
        val rows = desk.state.value.todo!!.rows
        assertEquals(listOf("t2" to ProjectTodo.Hold.NONE, "t1" to ProjectTodo.Hold.DELETED), rows.map { it.todo.id to it.hold })
        assertEquals(1, desk.state.value.todo!!.count, "a deleted item is not counted")
        advanceTimeBy(ProjectDesk.UNDO_MS - 1)
        runCurrent()
        assertTrue(fake.asked().none { it.method == "DELETE" }, "nothing is sent while Undo stands")
        advanceTimeBy(1)
        runCurrent()
        until("the DELETE") { fake.asked().any { it.method == "DELETE" && it.path == "/company/todos/t1" } }
        until("gone") { desk.state.value.todo!!.rows.map { it.todo.id } == listOf("t2") }
        assertFalse(desk.undoDeleteTodo("t1"), "too late")
    }

    @Test fun undoOfADeleteSendsNothingAndTheItemKeepsItsId() = runTest {
        val fake = FakeBotdot { 200 to "{}" }
        val (_, desk) = desk(fake, all + ProjectTodo.FEATURE, withItems)
        until("the To-do") { desk.state.value.todo != null }
        desk.deleteTodo("t2")
        runCurrent()
        assertTrue(desk.undoDeleteTodo("t2"))
        runCurrent()
        assertEquals(listOf("t2" to ProjectTodo.Hold.NONE, "t1" to ProjectTodo.Hold.NONE), desk.state.value.todo!!.rows.map { it.todo.id to it.hold })
        advanceTimeBy(ProjectDesk.UNDO_MS * 3)
        runCurrent()
        assertTrue(fake.asked().none { it.method == "DELETE" || it.method == "POST" }, "nothing sent, nothing added again: no new id, no second start of its bot")
    }

    @Test fun aDeleteBotdotRefusesBringsTheItemBack() = runTest {
        val fake = FakeBotdot { a -> if (a.method == "DELETE") 403 to """{"error":"Only you delete."}""" else 200 to "{}" }
        val (_, desk) = desk(fake, all + ProjectTodo.FEATURE, withItems)
        until("the To-do") { desk.state.value.todo != null }
        desk.deleteTodo("t1")
        advanceTimeBy(ProjectDesk.UNDO_MS)
        runCurrent()
        until("said") { desk.state.value.notice == "Only you delete." }
        until("back") { desk.state.value.todo!!.rows.map { it.todo.id to it.hold }.contains("t1" to ProjectTodo.Hold.NONE) }
    }

    @Test fun leavingThePageSendsTheTodoDeleteThatWaits() = runTest {
        val fake = FakeBotdot { 200 to "{}" }
        val (_, desk) = desk(fake, all + ProjectTodo.FEATURE, withItems)
        until("the To-do") { desk.state.value.todo != null }
        desk.deleteTodo("t1")
        runCurrent()
        desk.close()
        until("the DELETE went at once") { fake.asked().any { it.method == "DELETE" && it.path == "/company/todos/t1" } }
    }

    @Test fun aTickedItemStaysDoneUndoAndUndoTicksItOffAgain() = runTest {
        val ticked = withItems.replace("""{"id":"t1","text":"Send the nubmers","done":false,"by":"you"}""", """{"id":"t1","text":"Send the nubmers","done":true,"doneAt":"2026-12-09T09:00:00Z","by":"you"}""")
        val fake = FakeBotdot { a -> if (a.method == "PUT" && a.body.contains("\"done\":true")) 200 to ticked else if (a.method == "PUT") 200 to withItems else 200 to "{}" }
        val over = CompletableDeferred<Unit>() // the Undo time, ended by the test: waiting on botdot's answer in real time must not run the virtual clock out
        val (_, desk) = desk(fake, all + ProjectTodo.FEATURE, withItems) { over.await() }
        until("the To-do") { desk.state.value.todo != null }
        backgroundScope.launch { desk.tickTodo("t1", true) }
        untilAnswered("drawn as Done · Undo") { desk.state.value.todo!!.rows.any { it.todo.id == "t1" && it.hold == ProjectTodo.Hold.DONE } }
        assertEquals(1, desk.state.value.todo!!.count, "a kept one is not an open item")
        assertTrue(desk.untickTodo("t1"))
        until("open again") { desk.state.value.todo!!.rows.any { it.todo.id == "t1" && !it.todo.done && it.hold == ProjectTodo.Hold.NONE } }
        val puts = fake.asked().filter { it.method == "PUT" && it.path == "/company/todos/t1" }.map { it.body }
        assertEquals(listOf("""{"done":true}""", """{"done":false}"""), puts)
        assertFalse(desk.untickTodo("t1"), "nothing to take back a second time")
    }

    @Test fun aTickedItemGoesWhenTheTimeIsOver() = runTest {
        val ticked = withItems.replace("""{"id":"t1","text":"Send the nubmers","done":false,"by":"you"}""", """{"id":"t1","text":"Send the nubmers","done":true,"doneAt":"2026-12-09T09:00:00Z","by":"you"}""")
        val fake = FakeBotdot { a -> if (a.method == "PUT") 200 to ticked else 200 to "{}" }
        val over = CompletableDeferred<Unit>()
        val (_, desk) = desk(fake, all + ProjectTodo.FEATURE, withItems) { over.await() }
        until("the To-do") { desk.state.value.todo != null }
        backgroundScope.launch { desk.tickTodo("t1", true) }
        untilAnswered("kept as Done · Undo") { desk.state.value.todo!!.rows.any { it.todo.id == "t1" && it.hold == ProjectTodo.Hold.DONE } }
        over.complete(Unit)
        until("gone") { desk.state.value.todo!!.rows.none { it.todo.id == "t1" } }
        assertFalse(desk.untickTodo("t1"), "too late")
    }

    @Test fun anEditSendsOnlyWhatChangedAndNeverBy() = runTest {
        val fake = FakeBotdot { a -> if (a.method == "PUT") 200 to withItems.replace("nubmers", "numbers") else 200 to "{}" }
        val (_, desk) = desk(fake, all + ProjectTodo.FEATURE, withItems)
        until("the To-do") { desk.state.value.todo != null }
        assertTrue(desk.editTodo("t1", ProjectTodo.Edit(text = " Send the numbers ")))
        val put = fake.asked().last { it.method == "PUT" && it.path == "/company/todos/t1" }
        assertEquals("""{"text":"Send the numbers"}""", put.body, "the text alone, trimmed, no by")
        assertTrue(desk.editTodo("t2", ProjectTodo.Edit(text = "Call Mia", bot = "b1", due = "2099-01-01")), "nothing differs")
        assertEquals(1, fake.asked().count { it.method == "PUT" }, "and nothing is sent for it")
        assertFalse(desk.editTodo("nope", ProjectTodo.Edit(text = "x")), "an item that is gone")
    }

    @Test fun anEditThatMovesAnOwnersItemForABotToAnEarlyDaySaysTheBotStarts() = runTest {
        val today = ProjectTodo.today()
        // botdot's answer: t2 is due today now.
        val moved = withItems.replace(""""bot":"b1","due":"2099-01-01"""", """"bot":"b1","due":"$today"""")
        val fake = FakeBotdot { a -> if (a.method == "PUT") 200 to moved else 200 to "{}" }
        val (_, desk) = desk(fake, all + ProjectTodo.FEATURE, withItems)
        until("the To-do") { desk.state.value.todo != null }
        backgroundScope.launch { desk.editTodo("t2", ProjectTodo.Edit(due = today)) } // beside the test, so the notice is read before the clock moves on
        untilAnswered("the bot's start is said") { desk.state.value.notice == "Ada starts on it today" }
        assertEquals("""{"due":"$today"}""", fake.asked().last { it.method == "PUT" }.body)
        val said = desk.state.value.noticeCount
        backgroundScope.launch { desk.editTodo("t1", ProjectTodo.Edit(text = "Send the numbers")) }
        untilAnswered("sent") { fake.asked().count { it.method == "PUT" } == 2 }
        runCurrent()
        assertEquals(said, desk.state.value.noticeCount, "a text change says nothing new")
    }

    @Test fun aRepeatGivenToAnUndatedItemForABotSaysItStartsTodayWhereBotdotSettledItsDay() = runTest {
        val today = ProjectTodo.today()
        // t1 is the owner's item with no day; for a bot, with a Daily repeat, botdot makes it due today.
        val before = withItems.replace(""""text":"Send the nubmers","done":false,"by":"you"""", """"text":"Send the nubmers","done":false,"by":"you","bot":"b1"""")
        val settled = before.replace(""""text":"Send the nubmers","done":false,"by":"you","bot":"b1"""", """"text":"Send the nubmers","done":false,"by":"you","bot":"b1","due":"$today","repeat":{"every":"day"}""")
        val fake = FakeBotdot { a -> if (a.method == "PUT") 200 to settled else 200 to "{}" }
        val (_, desk) = desk(fake, all + ProjectTodo.FEATURE, before)
        until("the To-do") { desk.state.value.todo != null }
        backgroundScope.launch { desk.editTodo("t1", ProjectTodo.Edit(repeat = Repeat("day"))) }
        untilAnswered("the bot's start is said") { desk.state.value.notice == "Ada starts on it today" }
        assertEquals("""{"repeat":{"every":"day"}}""", fake.asked().last { it.method == "PUT" }.body, "the repeat alone is sent: botdot gives it its day")
    }

    @Test fun anEditBotdotRefusesSaysWhyAndIsNotTaken() = runTest {
        val fake = FakeBotdot { a -> if (a.method == "PUT") 400 to """{"error":"That bot is gone."}""" else 200 to "{}" }
        val (_, desk) = desk(fake, all + ProjectTodo.FEATURE, withItems)
        until("the To-do") { desk.state.value.todo != null }
        assertFalse(desk.editTodo("t1", ProjectTodo.Edit(bot = "b9")))
        until("said") { desk.state.value.notice == "That bot is gone." }
    }

    @Test fun aCardsAnswerSaysWhetherBotdotTookItSoTheButtonsWorkAgain() = runTest {
        var refuse = true
        val fake = FakeBotdot { a ->
            if (a.method == "POST" && a.path.endsWith("/cards/k1/answer")) { if (refuse) 500 to """{"error":"The Chief is busy."}""" else 200 to kitchen } else 200 to "{}"
        }
        val (_, desk) = desk(fake)
        runCurrent()
        assertFalse(desk.answer("k1", "Weekly"), "refused: the card's choices and Send work again")
        until("the refusal is said") { desk.state.value.notice == "The Chief is busy." }
        refuse = false
        assertTrue(desk.answer("k1", " Weekly "))
        assertFalse(desk.answer("k1", "  "), "nothing typed: nothing sent")
        assertEquals(2, fake.asked().count { it.path.endsWith("/cards/k1/answer") })
    }

    @Test fun aCardsTextSizeIsSentAloneAndSaysWhetherBotdotTookIt() = runTest {
        var refuse = false
        val fake = FakeBotdot { a ->
            if (a.method == "PUT" && a.path.endsWith("/cards/k1")) { if (refuse) 400 to """{"error":"No such size"}""" else 200 to kitchen } else 200 to "{}"
        }
        val (_, desk) = desk(fake, features = all + ProjectCards.TEXT_SIZE)
        runCurrent()
        assertTrue(desk.state.value.sizes, "card-text-size: the menu's small and large A")
        assertTrue(desk.sizeCard("k1", 1.25))
        assertEquals("""{"textSize":1.25}""", fake.asked().single { it.method == "PUT" }.body)
        refuse = true
        assertFalse(desk.sizeCard("k1", 1.5), "refused: the phone draws the card's size as botdot has it")
        until("the refusal is said") { desk.state.value.notice == "No such size" }
    }

    @Test fun aCardsTextSizeIsDrawnAtOnceAndOnlyTheLastStepsRefusalPutsItBack() = runTest {
        val gates = mapOf("1.25" to CompletableDeferred<Unit>(), "1.5" to CompletableDeferred<Unit>())
        val fake = FakeBotdot { a ->
            if (a.method == "PUT" && a.path.endsWith("/cards/k1")) {
                val to = a.body.substringAfter(":").trimEnd('}')
                gates.getValue(to).await()
                if (to == "1.25") 400 to """{"error":"No such size"}""" else 200 to kitchen.replace(""""state":"ready"}""", """"state":"ready","textSize":1.5}""")
            } else 200 to "{}"
        }
        val (_, desk) = desk(fake, features = all + ProjectCards.TEXT_SIZE)
        runCurrent()
        fun size() = desk.state.value.textSize(desk.state.value.project!!.cards.single())
        assertEquals(1.0, size())
        val first = async(Dispatchers.Default) { desk.sizeCard("k1", 1.25) }
        until("drawn at once, before botdot answers") { size() == 1.25 }
        val second = async(Dispatchers.Default) { desk.sizeCard("k1", 1.5) }
        until("the next step drawn at once") { size() == 1.5 }
        gates.getValue("1.25").complete(Unit)
        assertFalse(first.await())
        assertEquals(1.5, size(), "an earlier step's refusal is overtaken by the later one")
        gates.getValue("1.5").complete(Unit)
        assertTrue(second.await())
        until("botdot's size") { size() == 1.5 && desk.state.value.project!!.cards.single().textSize == 1.5 }
    }

    @Test fun aRefusedTextSizeIsDrawnAsBotdotHasIt() = runTest {
        val fake = FakeBotdot { a -> if (a.method == "PUT") 400 to """{"error":"No such size"}""" else 200 to kitchen }
        val (_, desk) = desk(fake, features = all + ProjectCards.TEXT_SIZE)
        runCurrent()
        assertFalse(desk.sizeCard("k1", 1.25))
        runCurrent()
        assertEquals(1.0, desk.state.value.textSize(desk.state.value.project!!.cards.single()))
    }

    @Test fun aFailedCardOffersAddLoginOnlyForAHostNoLoginReaches() = runTest {
        val failing = kitchen.replace(""""state":"ready"}""", """"state":"failed","needsLogin":"shop.test"}""")
        val (_, desk) = desk(FakeBotdot { 200 to "{}" }, features = all + ProjectLogins.FEATURE, c = failing)
        runCurrent()
        val k = desk.state.value.project!!.cards.single()
        assertTrue(desk.state.value.addsLogin(k))
        assertFalse(desk.state.value.addsLogin(k.copy(state = "ready")), "a card that built needs no login")
        assertFalse(desk.state.value.addsLogin(k.copy(needsLogin = null)), "failed for another reason")
        val (_, without) = desk(FakeBotdot { 200 to "{}" }, c = failing)
        runCurrent()
        assertFalse(without.state.value.addsLogin(k), "no project logins on this botdot: nothing to add")
    }

    @Test fun anOpenAskOutlivesTheScreenAndClosesForAnotherProject() = runTest {
        val (store, desk) = desk(FakeBotdot { 200 to "{}" })
        runCurrent()
        desk.restoreCard("p1", "k1", "Open quotes")
        runCurrent()
        assertEquals("k1", desk.state.value.asking)
        assertEquals("Open quotes", desk.state.value.refused)
        assertEquals(ProjectCards.Slot.Ask(desk.state.value.project!!.cards.single()), desk.state.value.cards!!.first())
        store.company.set(CompanyHeld(company(kitchen.replace(""""id":"p1"""", """"id":"p2""""))))
        runCurrent()
        assertNull(desk.state.value.asking, "another project: its ask is closed")
        assertNull(desk.state.value.refused)
    }

    @Test fun anAskRefusedAfterASwitchDoesNotOpenInTheOtherProject() = runTest {
        val gate = CompletableDeferred<Unit>()
        val fake = FakeBotdot { a -> if (a.path == "/company/cards") { gate.await(); 400 to """{"error":"Too many cards"}""" } else 200 to "{\"company\":null}" }
        val (store, desk) = desk(fake)
        runCurrent()
        desk.openCard(ProjectCards.NEW)
        runCurrent()
        var took: Boolean? = null
        backgroundScope.launch { took = desk.ask("Open quotes") }
        runCurrent()
        store.company.set(CompanyHeld(company(kitchen.replace(""""id":"p1"""", """"id":"p2""""))))
        runCurrent()
        gate.complete(Unit)
        until("the refusal is in") { took != null }
        assertEquals(false, took)
        assertNull(desk.state.value.asking, "not in the project on screen now")
        assertNull(desk.state.value.refused)
    }

    @Test fun anAskKeptForAnotherProjectStaysClosed() = runTest {
        val store = Store(backgroundScope, MutableStateFlow(null))
        store.version.set(VersionInfo(features = all))
        store.bots.set(emptyList()); store.groups.set(emptyList()); store.chief.set(ChiefOverview()); store.needs.set(Needs())
        val desk = ProjectDesk(store, FakeBotdot { 200 to "{}" }.api, backgroundScope)
        desk.restoreCard("p9", ProjectCards.NEW, "Open quotes")
        store.company.set(CompanyHeld(company(kitchen)))
        runCurrent()
        assertNull(desk.state.value.asking, "kept in another project (or account): not opened in this one")
        val (_, same) = desk(FakeBotdot { 200 to "{}" })
        same.restoreCard("p1", ProjectCards.NEW, null)
        runCurrent()
        assertEquals(ProjectCards.NEW, same.state.value.asking)
    }

    @Test fun aSizePickedAgainIsNotTakenForTheFirstPickOfIt() = runTest {
        val gates = mutableListOf<CompletableDeferred<Unit>>()
        val lock = Mutex()
        suspend fun sent() = lock.withLock { gates.toList() }
        val fake = FakeBotdot { a ->
            if (a.method == "PUT") { val g = CompletableDeferred<Unit>(); lock.withLock { gates += g }; g.await(); 200 to kitchen } else 200 to "{}"
        }
        val (_, desk) = desk(fake, features = all + ProjectCards.TEXT_SIZE)
        runCurrent()
        fun size() = desk.state.value.textSize(desk.state.value.project!!.cards.single())
        val first = async(Dispatchers.Default) { desk.sizeCard("k1", 1.25) }
        until("first sent") { sent().size == 1 }
        val second = async(Dispatchers.Default) { desk.sizeCard("k1", 1.5) }
        until("second sent") { sent().size == 2 }
        val third = async(Dispatchers.Default) { desk.sizeCard("k1", 1.25) }
        until("third sent") { sent().size == 3 }
        sent()[0].complete(Unit)
        first.await()
        runCurrent()
        assertEquals(1.25, size(), "the third pick is still on its way: drawn as picked")
        sent().forEach { it.complete(Unit) }
        second.await(); third.await()
    }

    @Test fun xOnACardsQuestionsTakesItOffTheRowBeforeBotdotAnswers() = runTest {
        val gate = CompletableDeferred<Unit>()
        val asking = kitchen.replace(""""state":"ready"}""", """"state":"asking","questions":[{"q":"Which period?"}]}""")
        val fake = FakeBotdot { a -> if (a.method != "GET") { gate.await(); 200 to kitchen.replace(""","cards":[{"id":"k1","ask":"Quotes","state":"ready"}]""", "") } else 200 to "{}" }
        val (_, desk) = desk(fake, c = asking)
        runCurrent()
        assertTrue(desk.state.value.cards!!.first() is ProjectCards.Slot.Questions)
        val closing = async(Dispatchers.Default) { desk.closeQuestions("k1") }
        until("off the row") { desk.state.value.cards == listOf(ProjectCards.Slot.New) }
        gate.complete(Unit)
        closing.await()
        assertTrue(fake.asked().any { it.method != "GET" && it.path.contains("/cards/k1") })
    }

    @Test fun theMenusTextSizeRowIsOnlyOnABotdotThatHasIt() = runTest {
        val (_, desk) = desk(FakeBotdot { 200 to "{}" })
        runCurrent()
        assertFalse(desk.state.value.sizes)
    }

    @Test fun aBotTheInfoSaysIsWorkingCountsAlsoWhileNotRunning() {
        val idle = bot("""{"id":"a","name":"Ada"}""")
        val running = bot("""{"id":"b","name":"Bo","running":true}""")
        val info = CompanyFloor.Info(asks = { 0 }, working = { it == "a" })
        assertTrue(ProjectRules.working(info, idle), "the page knows it works (a turn at work) though running is false")
        assertTrue(ProjectRules.working(info, running))
        assertEquals(2, ProjectRules.workingCount(info, listOf(idle, running)))
        assertEquals(1, ProjectRules.workingCount(CompanyFloor.Info(asks = { 0 }, working = { false }), listOf(idle, running)))
    }

    /**
     * Two taps at once, on two threads, [rounds] times: [tap] answers whether it went, and botdot is asked [path] once a
     * round, held until both taps are in.
     */
    private fun twoTapsAtOnce(path: String, answer: String, tap: suspend (ProjectDesk) -> Boolean) = runTest {
        repeat(20) { round ->
            val held = CompletableDeferred<Unit>()
            val fake = FakeBotdot { a -> if (a.method != "GET" && a.path.endsWith(path)) { held.await(); 200 to answer } else 200 to "{}" }
            val (_, desk) = desk(fake)
            runCurrent()
            val taps = List(2) { async(Dispatchers.Default) { tap(desk) } }
            withContext(Dispatchers.Default) { while (fake.asked().none { it.path.endsWith(path) }) delay(1) }
            withContext(Dispatchers.Default) { delay(20) } // the other tap has had its go
            held.complete(Unit)
            assertEquals(1, taps.awaitAll().count { it }, "round $round: one tap goes")
            assertEquals(1, fake.asked().count { it.method != "GET" && it.path.endsWith(path) }, "round $round: botdot is asked once")
        }
    }

    @Test fun twoTidyTapsAtOnceAskOnce() = twoTapsAtOnce("/company/layout/tidy", """{"chatId":"c1"}""") { it.tidy().isNotEmpty() }

    /** What the Tidy up tap sent botdot, as the body of its POST. */
    private suspend fun FakeBotdot.tidied(): String = asked().single { it.method == "POST" && it.path.endsWith("/company/layout/tidy") }.body

    @Test fun tidySendsTheBoardAsShownOnlyWhereItWasNeverArranged() = runTest {
        // Never arranged: the tiles shown go with it, so the Chief reads every one (docs/api.md, "Tidy up").
        val never = FakeBotdot { a -> if (a.method == "POST") 200 to """{"chatId":"c1"}""" else 200 to kitchen }
        val (_, desk) = desk(never, all + BoardCanvas.FEATURE + ProjectFiles.FEATURE)
        until("the project") { desk.state.value.project != null }
        assertEquals("c1", desk.tidy())
        val sent = Api.JSON.parseToJsonElement(never.tidied()).jsonObject["layout"]?.jsonObject
        assertNotNull(sent, never.tidied())
        assertTrue(sent.keys.containsAll(listOf("card:k1", "new-card", "days", "files")), sent.keys.toString())
        // Arranged: its own layout stands, nothing of the phone's goes.
        val arranged = FakeBotdot { a -> if (a.method == "POST") 200 to """{"chatId":"c1"}""" else 200 to "{}" }
        val (_, again) = desk(arranged, all + BoardCanvas.FEATURE, kitchen.dropLast(1) + ""","layout":{"card:k1":[0,0,392,220]}}""")
        until("the project") { again.state.value.project != null }
        assertEquals("c1", again.tidy())
        assertEquals("{}", arranged.tidied())
    }

    @Test fun aFailedTidyIsSaidAndAProjectNotReadAgainStillOpensTheChat() = runTest {
        var answer = 500 to """{"error":"The Chief is busy."}"""
        var reads = 0
        val fake = FakeBotdot { a ->
            when {
                a.method == "POST" -> answer
                a.method == "GET" && a.path.startsWith("/company") -> { reads++; 500 to """{"error":"Can't read it."}""" }
                else -> 200 to "{}"
            }
        }
        val (_, desk) = desk(fake, all + BoardCanvas.FEATURE, reads = true)
        runCurrent()
        val before = reads
        assertEquals("", desk.tidy(), "refused: no chat to open")
        runCurrent()
        assertEquals("The Chief is busy.", desk.state.value.notice)
        assertFalse(desk.state.value.tidying, "the button works again")
        answer = 200 to """{"chatId":""}"""
        assertEquals("", desk.tidy(), "no chat made: nothing to open")
        assertEquals(before, reads, "nothing changed: nothing read")
        answer = 200 to """{"chatId":"c1"}"""
        assertEquals("c1", desk.tidy(), "the project read again fails: its chat still opens")
        assertEquals(before + 1, reads)
        runCurrent()
        assertEquals(1, desk.state.value.noticeCount, "only the refusal was said")
    }

    @Test fun anArrangedBoardIsSavedWholeAndARefusalReadsTheProjectAgain() = runTest {
        var refuse = false
        var reads = 0
        val fake = FakeBotdot { a ->
            when {
                a.method == "PUT" && a.path.endsWith("/company/layout") -> if (refuse) 400 to """{"error":"Too big"}""" else 200 to kitchen
                a.method == "GET" && a.path.startsWith("/company") -> { reads++; 200 to kitchen }
                else -> 200 to "{}"
            }
        }
        val (_, desk) = desk(fake, all + BoardCanvas.FEATURE, reads = true)
        runCurrent()
        val layout = mapOf("card:k1" to BoardCanvas.R(0, 0, 392, 220), "days" to BoardCanvas.R(0, 236, 1200, 140))
        assertTrue(desk.arrange(layout))
        assertEquals("""{"layout":{"card:k1":[0,0,392,220],"days":[0,236,1200,140]}}""", fake.asked().single { it.method == "PUT" }.body)
        refuse = true
        val before = reads
        assertFalse(desk.arrange(layout))
        until("read again after the refusal") { reads == before + 1 }
        runCurrent()
        assertEquals("Too big", desk.state.value.notice)
    }

    // The screen keeps a dragged tile's places until the board it was drawn from changes; a refused save changes nothing it
    // can see, so it counts the refusal and the screen starts from the board botdot has (web: public/board-canvas-view.js save).
    @Test fun aRefusedArrangeIsCountedSoTheScreenGoesBackToBotdotsBoard() = runTest {
        var refuse = false
        val fake = FakeBotdot { a ->
            when {
                a.method == "PUT" && a.path.endsWith("/company/layout") -> if (refuse) 400 to """{"error":"Too big"}""" else 200 to kitchen
                else -> 200 to kitchen
            }
        }
        val (_, desk) = desk(fake, all + BoardCanvas.FEATURE, reads = true)
        runCurrent()
        val layout = mapOf("card:k1" to BoardCanvas.R(0, 0, 392, 220), "days" to BoardCanvas.R(0, 236, 1200, 140))
        assertEquals(0, desk.state.value.arrangeRefused)
        assertTrue(desk.arrange(layout))
        assertEquals(0, desk.state.value.arrangeRefused, "a saved board is not a refusal")
        refuse = true
        assertFalse(desk.arrange(layout))
        runCurrent()
        assertEquals(1, desk.state.value.arrangeRefused)
        assertFalse(desk.arrange(layout))
        runCurrent()
        assertEquals(2, desk.state.value.arrangeRefused, "each refusal counts, so the same drag refused twice resets twice")
    }

    @Test fun twoCheckinTapsAtOnceAnswerOnce() = twoTapsAtOnce("/company/checkins", """{"company":$kitchen,"paused":0}""") { it.answerCheckin(30, "keep").went }

    @Test fun twoChiefChatTapsAtOnceMakeOneChat() = twoTapsAtOnce("/company/chief-chat", """{"chatId":"c1"}""") { it.chiefChat().isNotEmpty() }

    @Test fun twoOwnBotsChangesAtOnceSendOneList() = twoTapsAtOnce("/company/bots", kitchen) { it.setOwnBots(listOf("b3", "b4")) }

    /** What the settings and the team panel sent, as botdot got it: method, path, body. */
    private suspend fun FakeBotdot.changes(): List<Triple<String, String, String>> = asked().filter { it.method != "GET" }.map { Triple(it.method, it.path, it.body) }

    @Test fun theSettingsSendNothingThatChangesNothing() = runTest {
        val fake = FakeBotdot { 200 to kitchen }
        val (_, desk) = desk(fake)
        runCurrent()
        assertFalse(desk.rename(" Kitchen "), "the same name")
        assertFalse(desk.rename("   "), "no name")
        assertFalse(desk.setColor("#34C759"), "the same colour, in capitals")
        assertFalse(desk.setLead(null), "the Chief is the Project Manager already")
        assertTrue(fake.changes().isEmpty())
        assertTrue(desk.rename("  Big kitchen "))
        assertTrue(desk.setColor("#ff9500"))
        assertEquals(listOf(
            Triple("PATCH", "/company", """{"name":"Big kitchen"}"""),
            Triple("PATCH", "/company", """{"color":"#ff9500"}"""),
        ), fake.changes())
    }

    @Test fun theProjectManagerGoesBackToTheChiefAsJsonNull() = runTest {
        val fake = FakeBotdot { 200 to kitchen }
        val (_, desk) = desk(fake, c = kitchen.replace("\"color\":\"#34c759\"", "\"color\":\"#34c759\",\"lead\":\"b3\""))
        runCurrent()
        assertTrue(desk.setLead(null))
        assertEquals(Triple("PATCH", "/company", """{"lead":null}"""), fake.changes().single())
    }

    @Test fun aTeamsPlusSendsItsBotsAndOnlyTheNewOnes() = runTest {
        val fake = FakeBotdot { 200 to kitchen }
        val (_, desk) = desk(fake)
        runCurrent()
        assertTrue(desk.addToTeam("t1", listOf("b2", "b4")))
        assertEquals(Triple("PUT", "/company/teams/t1", """{"bots":["b1","b2","b4"]}"""), fake.changes().single())
        assertFalse(desk.addToTeam("gone", listOf("b4")), "a team that isn't there: nothing sent")
        assertEquals(1, fake.changes().size)
    }

    @Test fun makeLeadArchiveAndABoardPieceSendWhatTheySay() = runTest {
        val fake = FakeBotdot { 200 to kitchen }
        val (_, desk) = desk(fake)
        runCurrent()
        assertTrue(desk.makeLead("t1", "b1"))
        assertTrue(desk.setArchived(true))
        desk.putPiece("calendar") // on the board: tapped, it goes
        val c = fake.changes()
        assertEquals(Triple("PUT", "/company/teams/t1", """{"lead":"b1"}"""), c[0])
        assertEquals(Triple("PATCH", "/company", """{"archived":true}"""), c[1])
        assertEquals(Triple("PATCH", "/company", """{"board":["days","goals","teams","todo","files"]}"""), c[2])
    }

    @Test fun aTeamsChatIsOnlyOnABotdotWithTeamChats() {
        val groups = listOf(Api.JSON.decodeFromString(Group.serializer(), """{"id":"g1","name":"Crew","team":"t1"}"""))
        assertEquals("g1", ProjectRules.teamChat(listOf(Groups.TEAM_CHATS), groups, "t1"))
        assertNull(ProjectRules.teamChat(listOf("groups"), groups, "t1"), "without team-chats its name opens its panel")
        assertNull(ProjectRules.teamChat(null, groups, "t1"))
        assertNull(ProjectRules.teamChat(listOf(Groups.TEAM_CHATS), groups, "t2"))
    }

    @Test fun theFilesTileAsksForTheNewestFilesWhileFollowed() = runTest {
        val fake = FakeBotdot { a -> if (a.path == "/company/files") 200 to """{"state":"on","files":[{"name":"plan.md","path":"plan.md","at":1}]}""" else 200 to "{}" }
        val (_, desk) = desk(fake)
        runCurrent()
        assertTrue(desk.state.value.filesTile)
        desk.follow(true)
        until("the files") { desk.state.value.files?.files?.map { it.name } == listOf("plan.md") }
        assertEquals("project=p1", fake.asked().first { it.path == "/company/files" }.query)
        assertNull(desk.state.value.filesLine, "files to show: no line in their place")
        desk.follow(false)
    }

    @Test fun theFilesTileKeepsWhatBotdotSaidOfTheFilesAndWhyItCouldNotBeRead() = runTest {
        var answer: Pair<Int, String> = 200 to """{"state":"off","files":[]}"""
        val fake = FakeBotdot { a -> if (a.path == "/company/files") answer else 200 to "{}" }
        val (_, desk) = desk(fake)
        runCurrent()
        assertEquals("Loading…", desk.state.value.filesLine, "before the first answer")
        desk.follow(true)
        until("the off answer") { desk.state.value.files?.state == "off" }
        assertEquals("Files are unavailable while the computer is off.", desk.state.value.filesLine)
        assertNull(desk.state.value.filesProblem)
        answer = 200 to """{"state":"on","files":[]}"""
        advanceTimeBy(ProjectFiles.AGAIN_MS); runCurrent()
        until("the empty answer") { desk.state.value.files?.state == "on" }
        assertEquals("No files yet.", desk.state.value.filesLine)
        answer = 200 to """{"state":"on","files":[{"name":"plan.md","path":"plan.md","at":1}]}"""
        advanceTimeBy(ProjectFiles.AGAIN_MS); runCurrent()
        until("the file") { desk.state.value.files?.files?.size == 1 }
        answer = 503 to """{"error":"botdot is restarting"}"""
        advanceTimeBy(ProjectFiles.AGAIN_MS); runCurrent()
        until("the failed read") { desk.state.value.filesError != null }
        assertEquals(listOf("plan.md"), desk.state.value.files?.files?.map { it.name }, "the saved files stay")
        assertNull(desk.state.value.filesLine, "saved files are shown")
        assertEquals("Couldn't load files: botdot is restarting · Showing saved information", desk.state.value.filesProblem)
        answer = 200 to """{"state":"on","files":[{"name":"plan.md","path":"plan.md","at":1}]}"""
        advanceTimeBy(ProjectFiles.AGAIN_MS); runCurrent()
        until("the error gone") { desk.state.value.filesError == null }
        desk.follow(false)
    }

    @Test fun aFailedFirstReadOfTheFilesSaysSoInsteadOfShowingABlankTile() = runTest {
        val fake = FakeBotdot { a -> if (a.path == "/company/files") 503 to """{"error":"no answer"}""" else 200 to "{}" }
        val (_, desk) = desk(fake)
        runCurrent()
        desk.follow(true)
        until("the error") { desk.state.value.filesError != null }
        assertNull(desk.state.value.files)
        assertEquals("Information unavailable", desk.state.value.filesLine)
        assertEquals("Couldn't load files: no answer", desk.state.value.filesProblem)
        desk.follow(false)
    }

    // ---------- the arranged board, the check-in, the goals' menu, the pencil and the team chips (#1877) ----------

    @Test fun aBoardNeverArrangedStartsTheCanvasWithEveryTileSavedAtOnce() = runTest {
        val fake = FakeBotdot { a -> if (a.method == "PUT") 200 to kitchen.dropLast(1) + ""","layout":{"card:k1":[0,0,392,220]}}""" else 200 to "{}" }
        val (_, desk) = desk(fake, all + BoardCanvas.FEATURE + ProjectFiles.FEATURE)
        until("the project") { desk.state.value.project != null }
        assertTrue(desk.state.value.arrangeable, "never arranged, with project-layout")
        assertNull(desk.state.value.canvas)
        assertTrue(desk.arrangeFirst())
        val saved = Api.JSON.parseToJsonElement(fake.asked().single { it.method == "PUT" && it.path == "/company/layout" }.body).jsonObject["layout"]!!.jsonObject
        assertTrue(saved.keys.containsAll(listOf("card:k1", "new-card", "days", "files")), saved.keys.toString())
        until("the canvas") { desk.state.value.canvas != null && !desk.state.value.arrangeable }
    }

    @Test fun theCanvasIsNotStartedWithoutProjectLayoutOrOnABoardAlreadyArranged() = runTest {
        val without = FakeBotdot { 200 to "{}" }
        val (_, plain) = desk(without)
        until("the project") { plain.state.value.project != null }
        assertFalse(plain.state.value.arrangeable)
        assertFalse(plain.arrangeFirst())
        val arranged = FakeBotdot { 200 to "{}" }
        val (_, done) = desk(arranged, all + BoardCanvas.FEATURE, kitchen.dropLast(1) + ""","layout":{"card:k1":[0,0,392,220]}}""")
        until("the project") { done.state.value.project != null }
        assertFalse(done.state.value.arrangeable)
        assertFalse(done.arrangeFirst())
        assertTrue(without.asked().none { it.method != "GET" } && arranged.asked().none { it.method != "GET" }, "nothing is saved")
    }

    @Test fun aCheckinThatWaitsIsAnsweredAndChangeDirectionHandsBackTheChiefsWords() = runTest {
        val due = kitchen.dropLast(1) + ""","checkin":{"day":30,"objectives":[]}}"""
        val fake = FakeBotdot { a -> if (a.method == "POST") 200 to """{"company":$kitchen,"paused":2}""" else 200 to "{}" }
        val (_, desk) = desk(fake, c = due)
        until("the check-in") { desk.state.value.checkin?.day == 30 }
        assertFalse(desk.state.value.monthly, "the 90 days: under the days line")
        val kept = desk.answerCheckin(30, "keep")
        assertTrue(kept.went)
        assertEquals("", kept.words)
        val stopped = desk.answerCheckin(30, "stop")
        assertTrue(stopped.went)
        until("it says how many jobs it switched off") { desk.state.value.notice == "Switched off 2 jobs of the project's bots." }
        val changed = desk.answerCheckin(30, "change")
        assertEquals("Day 30 check-in of Kitchen: I want to change direction. ", changed.words)
        val bodies = fake.asked().filter { it.path == "/company/checkins" }.map { it.body }
        assertEquals(3, bodies.size)
        assertTrue(bodies[0].contains("\"day\":30") && bodies[0].contains("\"decision\":\"keep\""), bodies[0])
    }

    @Test fun aRefusedCheckinSaysWhyAndHandsBackNothing() = runTest {
        val due = kitchen.dropLast(1) + ""","checkin":{"day":30,"objectives":[]}}"""
        val (_, desk) = desk(FakeBotdot { a -> if (a.method == "POST") 409 to """{"error":"Already answered"}""" else 200 to "{}" }, c = due)
        until("the check-in") { desk.state.value.checkin != null }
        val r = desk.answerCheckin(30, "change")
        assertFalse(r.went)
        assertEquals("", r.words)
        until("it says why") { desk.state.value.notice == "Already answered" }
    }

    @Test fun anOngoingProjectsMonthlyReviewIsItsCheckinWithTheDaysLineOff() = runTest {
        val ongoing = """{"id":"p1","name":"Home","phase":"running","ongoing":true,"checkin":{"day":0,"objectives":[]}}"""
        val (_, desk) = desk(FakeBotdot { 200 to "{}" }, c = ongoing)
        until("the review") { desk.state.value.checkin != null }
        assertTrue(desk.state.value.monthly)
        assertNull(desk.state.value.day)
        assertEquals("Monthly review of Home: I want to change direction. ", ProjectRules.checkinWords(desk.state.value.project!!, 0, true))
    }

    @Test fun aGoalIsRemovedAtOnceAndComesBackWhenBotdotRefuses() = runTest {
        val goals = kitchen.dropLast(1) + ""","objectives":[{"id":"o1","name":"Quotes","target":3,"current":1}]}"""
        val gate = CompletableDeferred<Unit>()
        val fake = FakeBotdot { a -> if (a.method == "DELETE") { gate.await(); 400 to """{"error":"Not now"}""" } else 200 to "{}" }
        val (_, desk) = desk(fake, all + GoalAsk.FEATURE + GoalAsk.REMOVE, goals)
        until("the goal") { desk.state.value.goals.size == 1 }
        assertTrue(desk.state.value.goalChange && desk.state.value.goalRemove)
        val removed = async { desk.removeGoal("o1") }
        until("it leaves the board at once") { desk.state.value.goals.isEmpty() }
        gate.complete(Unit)
        assertFalse(removed.await())
        until("it is back") { desk.state.value.goals.size == 1 }
        assertEquals("Not now", desk.state.value.notice)
        assertEquals("/company/objectives/o1", fake.asked().single { it.method == "DELETE" }.path)
    }

    @Test fun aGoalsChangeStartsAChiefChatAndSendsNothingEmpty() = runTest {
        val fake = FakeBotdot { a -> if (a.method == "POST") 200 to """{"chatId":"c9"}""" else 200 to "{}" }
        val (_, desk) = desk(fake, all)
        until("the project") { desk.state.value.project != null }
        assertFalse(desk.state.value.goalChange || desk.state.value.goalRemove, "the menu's rows follow botdot's features")
        assertEquals("", desk.askGoalChange("o1", "  "))
        assertEquals("c9", desk.askGoalChange("o1", " raise it "))
        val sent = fake.asked().single { it.path == "/company/objectives/o1/change" }
        assertTrue(sent.body.contains("\"text\":\"raise it\""), sent.body)
    }

    @Test fun theDispatchPlanCardSaysEachStepAndSendsOneApproveAtATime() = runTest {
        val plan = kitchen.dropLast(1) + ""","dispatch":{"id":"r1","manager":"b2","steps":[
            {"bot":"b1","team":"t1","task":"Call the tilers","tools":["web"],"approvals":["send mail"],"status":"queued","available":{"tools":["web"],"connections":[],"computer":true}},
            {"bot":"b9","task":"Sum up","status":"odd"}]}}"""
        val gate = CompletableDeferred<Unit>()
        val approved = plan.replace("\"manager\":\"b2\"", "\"manager\":\"b2\",\"approved\":true")
        val fake = FakeBotdot { a -> if (a.method == "POST") { gate.await(); 200 to approved } else 200 to "{}" }
        val (_, off) = desk(fake, all, plan)
        until("the project") { off.state.value.project != null }
        assertNull(off.state.value.dispatch, "only from a botdot with project-dispatch")
        val (_, desk) = desk(fake, all + ProjectFaces.DISPATCH, plan)
        until("the plan") { desk.state.value.dispatch != null }
        val d = desk.state.value.dispatch!!
        assertEquals("Bo", d.manager)
        assertEquals(listOf("Crew · Ada", "b9"), d.rows.map { it.recipient })
        assertEquals("Tools it uses: web", d.rows[0].tools)
        assertEquals("Needs you: send mail", d.rows[0].approvals)
        assertEquals(listOf("Allowed tools: web", "Connected apps: None", "Computer: Yes"), d.rows[0].available)
        assertEquals(listOf("Planned", null), d.rows.map { it.status })
        assertTrue(d.approve && !d.stop, "not approved yet: Approve, no Stop")
        val first = async { desk.answerDispatch("r1", true) }
        until("its buttons wait") { desk.state.value.dispatching }
        assertFalse(desk.answerDispatch("r1", false), "a second tap meanwhile sends nothing")
        gate.complete(Unit)
        assertTrue(first.await())
        until("approved") { desk.state.value.dispatch?.approve == false }
        assertTrue(desk.state.value.dispatch!!.stop, "approved with a step to go: Stop")
        assertFalse(desk.state.value.dispatching)
        val sent = fake.asked().single { it.method == "POST" }
        assertEquals("/company/dispatch/approve" to """{"review":"r1"}""", sent.path to sent.body)
    }

    @Test fun aGoalsShowAsAndTicksSendWhatChanged() = runTest {
        val goals = kitchen.dropLast(1) + ""","objectives":[{"id":"o1","name":"Quotes","target":3,"current":1},
            {"id":"o2","name":"Launch","steps":[{"text":"Site"},{"text":"Ads","done":true}]},{"id":"o3","name":"Sign"}]}"""
        val fake = FakeBotdot { a -> if (a.method == "PUT") 200 to goals else 200 to "{}" }
        val (_, desk) = desk(fake, all, goals)
        until("the goals") { desk.state.value.goals.size == 3 }
        assertFalse(desk.setGoalDisplay("o1", "pace"), "the one it shows already sends nothing")
        assertFalse(desk.setGoalDisplay("o1", "pie"))
        assertTrue(desk.setGoalDisplay("o1", "bar"))
        assertTrue(desk.tickGoal("o2", 0, true))
        assertTrue(desk.tickGoal("o3", null, true))
        assertFalse(desk.tickGoal("o2", 5, true))
        assertFalse(desk.tickGoal("o3", 0, true), "a goal without steps has no step to tick")
        assertFalse(desk.tickGoal("o2", null, true), "a goal with steps has no single Done")
        assertFalse(desk.tickGoal("gone", null, true))
        val puts = fake.asked().filter { it.method == "PUT" }.map { it.path to it.body }
        assertEquals(listOf(
            "/company/objectives/o1" to """{"display":"bar"}""",
            "/company/objectives/o2" to """{"steps":[{"text":"Site","done":true},{"text":"Ads","done":true}]}""",
            "/company/objectives/o3" to """{"done":true}""",
        ), puts)
    }

    @Test fun aGoalsCardDrawsWhatAndroidsDoes() {
        val c = company("""{"id":"p1","name":"K","phase":"running","day":40,"startedAt":"2026-01-01T12:00:00Z",
            "checkins":[{"day":30,"decision":"keep"}],"checkin":{"day":60,"objectives":[]},
            "objectives":[{"id":"a","target":10,"current":1},{"id":"b","target":10,"current":9,"display":"bar"},{"id":"c","target":10,"display":"status"},
            {"id":"d","steps":[{"text":"x","done":true},{"text":"y"}]}]}""")
        val (a, b, k, d) = c.objectives
        assertEquals(listOf(ProjectFaces.GoalBody.CHART, ProjectFaces.GoalBody.BAR, ProjectFaces.GoalBody.STATUS, ProjectFaces.GoalBody.STEPS), c.objectives.map { ProjectFaces.bodyOf(c, it) })
        assertEquals(ProjectFaces.GoalBody.START, ProjectFaces.bodyOf(c.copy(day = 1), a), "day 1: where it starts")
        assertEquals("Behind", ProjectFaces.paceWords(CompanyFloor.pace(a, 40)!!))
        assertEquals("Ahead", ProjectFaces.paceWords(CompanyFloor.pace(b, 40)!!))
        assertEquals(CompanyFloor.Pace.ON, ProjectFaces.statusPace(c.copy(day = null), k))
        assertEquals("1/2", ProjectFaces.stepsLine(d))
        assertNull(ProjectFaces.stepsLine(k))
        assertNull(ProjectFaces.sourceLine(a))
        assertEquals(listOf("Pace chart", "Bar", "Status"), CompanyFloor.DISPLAYS.map(ProjectFaces::displayName))
        val facts = ProjectFaces.startFacts(c.copy(day = 1))
        assertEquals("Day 1 of 90", facts[0])
        assertTrue(facts[1].startsWith("Check-in ") && facts[1].contains("30"), facts[1])
        assertEquals(listOf(ProjectFaces.Tone.OK, ProjectFaces.Tone.WARN, ProjectFaces.Tone.AHEAD), ProjectFaces.dayMarks(c, 40).map { it.tone })
        assertEquals(listOf(false, true, false), ProjectFaces.dayMarks(c, 40).map { it.due })
        assertEquals(2, ProjectFaces.updateNotes(c).size, "no rhythm picked: existing times stay combined")
        assertNull(ProjectFaces.updateFailed(c))
    }

    @Test fun theBoardsPencilOpensTheManagersChatElseTheProjectsChiefChat() = runTest {
        val running = kitchen.dropLast(1) + ""","chiefChat":"cc1"}"""
        val (store, desk) = desk(FakeBotdot { 200 to "{}" }, all + ManyProjects.CARD_EDIT, running)
        until("the project") { desk.state.value.project != null }
        assertEquals(ProjectChats.Open(ProjectChats.CHIEF, "cc1"), desk.state.value.editChat, "no manager: the project's own Chief chat")
        store.company.set(CompanyHeld(company(running.dropLast(1) + ""","lead":"b1"}""")))
        until("the manager") { desk.state.value.editChat?.kind == ProjectChats.BOT }
        assertEquals(ProjectChats.Open(ProjectChats.BOT, "b1"), desk.state.value.editChat)
        store.version.set(VersionInfo(features = all))
        until("without card-edit") { desk.state.value.editChat == null }
    }

    @Test fun aMessageThatPointedAtATileNamesItSmallAboveIt() {
        assertEquals("Latest replies", CardEdit.about(TileRef("replies", "Replies")), "a piece is named by its id in the owner's language")
        assertEquals("Budget", CardEdit.about(TileRef("card:k1", "Budget")))
        assertNull(CardEdit.about(TileRef("card:k1", "")))
        assertNull(CardEdit.about(null))
    }

    @Test fun theTeamChipsAreOnlyOnABoardWithTheOverviewAsItsTiles() = runTest {
        val (store, desk) = desk(FakeBotdot { 200 to "{}" })
        until("the project") { desk.state.value.project != null }
        assertTrue(desk.state.value.chips.isEmpty(), "teams are on the page itself without overview-board")
        store.version.set(VersionInfo(features = all + ProjectOverview.BOARD))
        until("the chips") { desk.state.value.chips.isNotEmpty() }
        assertEquals(listOf("t1"), desk.state.value.chips.map { it.team.id })
        assertEquals("g1", desk.state.value.chips.single().chat)
    }

    @Test fun everyTeamWithAChatHasAChipThatOpensIt() {
        val bots = listOf(bot("""{"id":"b1","name":"Ada"}"""), bot("""{"id":"b2","name":"Bo"}"""))
        val c = company("""{"id":"p1","name":"Kitchen","phase":"running","teams":[{"id":"t1","name":"Crew","bots":["b1","b2"],"lead":"b2"},{"id":"t2","name":"Solo","bots":["b1"]},{"id":"t3","name":"Gone","bots":["x"]},{"id":"t4","name":"Quiet","bots":["b2"]}]}""")
        val groups = listOf("t1", "t2", "t3").map { Api.JSON.decodeFromString(Group.serializer(), """{"id":"g-$it","name":"Chat","team":"$it"}""") }
        val chips = ProjectRules.teamChips(c, bots, listOf(Groups.TEAM_CHATS), groups, mapOf("t2" to Spaces.TeamWait(chat = 1)))
        assertEquals(listOf("t1", "t2"), chips.map { it.team.id }, "no chip for a team with no bot left or no chat yet")
        assertEquals(listOf("b2", "b1"), chips[0].bots.map { it.id }, "the lead first")
        assertEquals(listOf("g-t1", "g-t2"), chips.map { it.chat })
        assertEquals(listOf(false, true), chips.map { it.asks })
        assertTrue(ProjectRules.teamChips(c, bots, listOf("groups"), groups, emptyMap()).isEmpty(), "without team-chats there is no chat to open")
    }

    @Test fun aTeamsWordNamesWhoWaitsThenHowManyWork() {
        val bots = listOf(bot("""{"id":"a","name":"Ada"}"""), bot("""{"id":"b","name":"Bo"}"""), bot("""{"id":"c","name":"Cy"}"""))
        assertEquals(ProjectRules.TeamWord("Needs you: Ada, Bo +2", true), ProjectRules.teamWord(Spaces.TeamWait(listOf("a", "b", "c"), chat = 1), bots, 0))
        assertEquals(ProjectRules.TeamWord("Needs you: Team chat", true), ProjectRules.teamWord(Spaces.TeamWait(chat = 1), bots, 2))
        assertEquals(ProjectRules.TeamWord("2 working", false), ProjectRules.teamWord(Spaces.TeamWait(), bots, 2))
        assertEquals(ProjectRules.TeamWord("", false), ProjectRules.teamWord(Spaces.TeamWait(), bots, 0))
    }

    @Test fun aNewBotsWordsNameTheProjectAndTheTeam() {
        val c = company(kitchen)
        assertEquals("A new bot for Kitchen: ", ProjectRules.newBotWords(c))
        assertEquals("A new bot for the Crew team in Kitchen: ", ProjectRules.newBotWords(c, c.teams.single()))
    }

    @Test fun aBotInAnotherTeamIsOfferedLastSayingWhichTeam() {
        val c = company("""{"id":"p","teams":[{"id":"t1","name":"Crew","bots":["a"]},{"id":"t2","name":"Shop","bots":["b"]}]}""")
        val bots = listOf(bot("""{"id":"a","name":"Ada"}"""), bot("""{"id":"b","name":"Bo"}"""), bot("""{"id":"c","name":"Cy","description":"Free"}"""))
        assertEquals(listOf("Cy" to "Free", "Bo" to "In Shop"), ProjectRules.offered(c, c.teams[0], bots).map { it.name to it.description })
    }
    @Test fun theReportsRowsFollowTheFeatures() = runTest {
        val (_, a) = desk(FakeBotdot { 200 to kitchen }, all + listOf(ProjectUpdates.FEATURE, CompanyFloor.LEADS, ProjectStandup.FEATURE))
        runCurrent()
        with(a.state.value) { assertTrue(updates); assertFalse(rhythms, "project updates replace each lead's rhythm"); assertFalse(standup) }
        val (_, b) = desk(FakeBotdot { 200 to kitchen }, all + listOf(CompanyFloor.LEADS, ProjectStandup.FEATURE))
        runCurrent()
        with(b.state.value) { assertFalse(updates); assertTrue(rhythms); assertTrue(standup) }
    }

    @Test fun theGeneralAndRulesSettingsSendWhatTheySayAndNothingEmpty() = runTest {
        val fake = FakeBotdot { 200 to kitchen }
        val (_, desk) = desk(fake)
        runCurrent()
        assertFalse(desk.setStart("   "), "no site or idea")
        assertFalse(desk.addNever("  "), "no rule")
        assertFalse(desk.removeNever(3), "no rule there")
        assertFalse(desk.setTime(""), "the same time")
        assertFalse(desk.setStandupTime("9:00"), "not HH:MM")
        assertFalse(desk.addLink("  "), "no link")
        assertTrue(fake.changes().isEmpty())
        assertTrue(desk.setStart(" A cafe "))
        assertTrue(desk.addNever(" Spend money "))
        assertTrue(desk.setTime("2 hours a week"))
        assertTrue(desk.setStandupTime("09:30"))
        assertTrue(desk.setStandupOn(false))
        assertTrue(desk.setUpdates("weekly"))
        assertTrue(desk.setReportRhythm("t1", "daily"))
        assertEquals(listOf(
            Triple("PATCH", "/company", """{"start":"A cafe"}"""),
            Triple("PATCH", "/company", """{"never":["Spend money"]}"""),
            Triple("PATCH", "/company", """{"time":"2 hours a week"}"""),
            Triple("PUT", "/company/standup", """{"time":"09:30"}"""),
            Triple("PUT", "/company/standup", """{"on":false}"""),
            Triple("PUT", "/company/updates", """{"every":"weekly"}"""),
            Triple("PUT", "/company/teams/t1", """{"report":"daily"}"""),
        ), fake.changes())
    }

    @Test fun aLinkIsAddedToTheSourcesKeptAndOneIsTakenOff() = runTest {
        val sourced = kitchen.replace("\"bots\":[\"b3\"]", "\"bots\":[\"b3\"],\"sources\":[{\"id\":\"s1\",\"kind\":\"link\",\"url\":\"https://a.test\",\"name\":\"a.test\"}]")
        val fake = FakeBotdot { a -> 200 to if (a.method == "GET") """{"company":$sourced}""" else kitchen }
        val (_, desk) = desk(fake, c = sourced)
        runCurrent()
        assertTrue(desk.addLink("menu.test/today"))
        assertTrue(desk.removeSource("s1"), "from the list as botdot has it")
        val (added, gone) = fake.changes().map { it.third }
        assertTrue("\"id\":\"s1\"" in added && "menu.test/today" in added, added)
        assertEquals("""{"sources":[]}""", gone)
    }

    @Test fun deleteForgetsTheProjectAndARefusalSaysWhy() = runTest {
        var status = 500
        val fake = FakeBotdot { status to """{"error":"Busy"}""" }
        val (store, desk) = desk(fake)
        runCurrent()
        assertFalse(desk.delete(dropFolder = true))
        runCurrent()
        assertEquals("Busy", desk.state.value.notice)
        assertNotNull(store.company.value.value?.company, "a refused delete keeps the project")
        status = 200
        assertTrue(desk.delete(dropFolder = false))
        assertEquals(listOf("DELETE" to "/company", "DELETE" to "/company"), fake.changes().map { it.first to it.second })
        assertEquals("folder=delete&project=p1", fake.asked().first { it.method == "DELETE" }.query, "this project, with its folder")
        assertNull(store.company.value.value?.company, "one project's botdot: no project left")
    }

    @Test fun theSettingsWordsAreAndroids() {
        assertEquals(listOf("Off", "Daily", "Twice a week", "Weekly"), ProjectSettingWords.rhythms.map { it.label })
        assertTrue(ProjectSettingWords.isTime("23:59"))
        assertFalse(ProjectSettingWords.isTime("24:00"))
        assertEquals("Delete the project Kitchen? Its bots stay.", ProjectSettingWords.deleteQuestion(company(kitchen)))
    }

    @Test fun withOverviewBoardTheOverviewIsTheBoardsTilesReadWhileFollowed() = runTest {
        val snapshot = """{"projectId":"p1","at":"2026-11-15T09:00:00Z","work":[{"id":"w1","botId":"b1","name":"Ada","state":"working"}],
            "blockers":[{"id":"q1","botId":"b1","name":"Ada","state":"asks","text":"Which tiles?"}],"replies":[]}"""
        val fake = FakeBotdot { a -> if (a.path == "/company/overview") 200 to snapshot else 200 to "{}" }
        val (_, desk) = desk(fake, all + listOf(ProjectOverview.FEATURE, ProjectOverview.BOARD))
        runCurrent()
        with(desk.state.value) {
            assertTrue(board)
            assertFalse(overview, "no Overview page: the board is it")
            assertFalse(teamsOnBoard, "the teams are under Team")
            assertTrue(teamEntry, "and Team opens them")
            assertEquals(listOf("work", "blockers"), overviewTop)
            assertTrue(replies)
            assertNull(needsYou, "nothing read yet, nothing waits")
        }
        desk.follow(true)
        until("the recorded work") { desk.state.value.recorded.snapshot?.work?.size == 1 }
        assertEquals(listOf("q1"), desk.state.value.needsYou?.questions?.map { it.id }, "the question stands in Needs you")
        desk.follow(false)
        val (_, page) = desk(FakeBotdot { 200 to "{}" }, all + ProjectOverview.FEATURE)
        runCurrent()
        with(page.state.value) { assertTrue(overview); assertFalse(board); assertTrue(teamsOnBoard); assertFalse(teamEntry); assertTrue(overviewTop.isEmpty()); assertFalse(replies) }
    }

    @Test fun aTeamIsSavedNewOrAsItIsAndDeletedAndNothingWithoutANameOrABot() = runTest {
        val fake = FakeBotdot { 200 to kitchen }
        val (_, desk) = desk(fake)
        runCurrent()
        assertFalse(desk.saveTeam(null, "  ", listOf("b1"), null), "no name")
        assertFalse(desk.saveTeam("t1", "Crew", emptyList(), null), "no bot")
        assertFalse(ManyProjects.canSaveTeam(" ", listOf("b1")) || ManyProjects.canSaveTeam("Crew", emptyList()), "Save waits for both")
        assertTrue(fake.changes().isEmpty())
        assertTrue(desk.saveTeam(null, "  New   crew ", listOf("b1", "b4"), "b4"))
        assertTrue(desk.saveTeam("t1", "Crew", listOf("b1"), "b2"))
        assertTrue(desk.deleteTeam("t1"))
        assertEquals(listOf(
            Triple("POST", "/company/teams", """{"name":"New crew","bots":["b1","b4"],"lead":"b4"}"""),
            Triple("PUT", "/company/teams/t1", """{"name":"Crew","bots":["b1"],"lead":"b1"}"""),
            Triple("DELETE", "/company/teams/t1", "{}"),
        ), fake.changes())
        assertEquals("Delete the team Crew? Its bots stay.", ProjectSettingWords.deleteTeamQuestion(company(kitchen).teams[0]))
    }

    @Test fun theVaultsLoginsAreOfferedOnceAndAnUnreadVaultSaysWhy() = runTest {
        var vault = 200
        val fake = FakeBotdot { a ->
            if (a.path == "/vault") vault to (if (vault == 200) """[{"id":"v1","name":"Shop","kind":"login"},{"id":"v2","name":"Card","kind":"card"},{"id":"v3","name":"Mail","kind":"login"}]""" else """{"error":"Locked"}""")
            else 200 to kitchen
        }
        val (_, desk) = desk(fake, all + ProjectLogins.FEATURE, kitchen.replace("\"bots\":[\"b3\"]", "\"bots\":[\"b3\"],\"logins\":[{\"id\":\"v3\",\"name\":\"Mail\"}]"))
        runCurrent()
        assertTrue(desk.state.value.logins)
        assertEquals(listOf("v1"), desk.addableLogins()?.map { it.id }, "a login not the project's yet")
        assertFalse(desk.addLogin("v3"), "already the project's")
        assertTrue(desk.addLogin("v1"))
        assertTrue(desk.removeLogin("v3"))
        assertEquals(listOf("""{"logins":["v3","v1"]}""", """{"logins":[]}"""), fake.changes().map { it.third })
        vault = 500
        assertNull(desk.addableLogins())
        runCurrent()
        assertEquals("Locked", desk.state.value.notice)
        val (_, without) = desk(FakeBotdot { 200 to kitchen })
        runCurrent()
        assertFalse(without.state.value.logins)
    }

    @Test fun filesAreUploadedAsSourcesAndOneUnreadIsSaid() = runTest {
        val fake = FakeBotdot { a -> if (a.path == "/uploads") 200 to """{"name":"menu.pdf","file":"u1","size":4}""" else 200 to if (a.method == "GET") """{"company":$kitchen}""" else kitchen }
        val (_, desk) = desk(fake)
        runCurrent()
        val menu = OutgoingFile("menu.pdf", 4) { Buffer().apply { writeString("menu") } }
        // A big file is no reason to leave it out: botdot takes what fits on its disk.
        val big = OutgoingFile("big.mov", 100L * 1024 * 1024) { Buffer().apply { writeString("movie") } }
        assertTrue(desk.addFiles("p1", listOf(big, menu), listOf("lost.txt")))
        runCurrent()
        assertEquals("lost.txt: Couldn't read that file.", desk.state.value.notice)
        val sent = fake.asked().filter { it.method != "GET" }
        assertEquals(listOf("/uploads", "/uploads", "/company"), sent.map { it.path }, "two uploads, then the sources")
        assertEquals("to=chief", sent[0].query.substringBefore('&'))
        assertTrue("\"kind\":\"file\"" in sent[2].body && "\"file\":\"u1\"" in sent[2].body, sent[2].body)
        assertFalse(desk.addFiles("p1", emptyList(), emptyList()), "nothing picked: nothing sent")
    }

    /** #2624: another project is opened while the files go up; they join the newest sources of the one they were picked for. */
    @Test fun filesGoToTheProjectTheyWerePickedFor() = runTest {
        val started = CompletableDeferred<Unit>()
        val held = CompletableDeferred<Unit>()
        val link = """{"id":"s1","kind":"link","name":"site","url":"https://a.test"}"""
        val newest = kitchen.replace("\"cards\"", "\"sources\":[$link],\"cards\"")
        val fake = FakeBotdot { a ->
            if (a.path == "/uploads") { started.complete(Unit); held.await(); 200 to """{"name":"menu.pdf","file":"u1","size":4}""" }
            else 200 to if (a.method == "GET") """{"company":$newest}""" else newest
        }
        val (store, desk) = desk(fake, all + CompanySetup.MANY)
        runCurrent()
        val menu = OutgoingFile("menu.pdf", 4) { Buffer().apply { writeString("menu") } }
        val done = async { desk.addFiles("p1", listOf(menu), emptyList()) }
        until("it uploads") { started.isCompleted }
        until("the page says so") { desk.state.value.uploading == "Uploading 1 of 1" }
        store.company.set(CompanyHeld(company("""{"id":"p2","name":"Taxes","phase":"running"}""")))
        until("the other project is shown") { desk.state.value.name == "Taxes" }
        assertNull(desk.state.value.uploading, "not said of the other project")
        held.complete(Unit)
        assertTrue(done.await())
        val sent = fake.asked().filter { it.method == "PATCH" }.single()
        assertEquals("project=p1", sent.query)
        assertTrue("\"id\":\"s1\"" in sent.body && "\"file\":\"u1\"" in sent.body, sent.body)
        assertEquals("p2", store.company.value.value?.company?.id)
        assertEquals(emptyList(), store.company.value.value?.company?.sources)
    }
}
