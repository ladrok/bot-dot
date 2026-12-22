package dev.botdot.app.data

import kotlinx.coroutines.runBlocking
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import kotlin.time.Instant

/**
 * The cards made by Claude on a project's board on Android (#776), against a stand-in botdot: the routes and bodies of
 * docs/api.md "Cards made by Claude", the cards as the project carries them, and the row's rules (two to a line, a
 * table, a list, the ask field and the questions over two, New card gone at twelve).
 */
class ProjectCardsTest {
    private lateinit var server: MockWebServer
    private lateinit var api: Api

    @Before fun start() {
        server = MockWebServer()
        server.start()
        api = Api(server.url("/").toString().trimEnd('/'))
    }

    @After fun stop() = server.close()

    private fun json(body: String) = MockResponse.Builder().code(200).addHeader("Content-Type", "application/json").body(body).build()

    private val project = """{"id":"c1","name":"Botdot","phase":"running","cards":[
        {"id":"k1","ask":"GitHub issues","title":"Open issues","state":"ready","at":"2026-10-29T10:00:00Z","answers":[],"apps":["github"],
         "body":{"show":"list","value":"23","sub":"+4 today","tone":"ok","list":[{"text":"Login loops","ref":"#412","tag":"bug","level":"err","url":"https://github.com/x/y/issues/412"}]},"how":"never sent"},
        {"id":"k2","ask":"Customer calls","title":"Customer calls","state":"building","answers":[],"apps":[],"step":{"kind":"search","what":"calls this week"},"steps":2},
        {"id":"k3","ask":"Tracker for GitHub issues","title":"GitHub issues","state":"asking","answers":[{"q":"Which repository?","a":"acme/web"}],"apps":[],
         "questions":[{"q":"Which repository?","choices":["acme/web"]},{"q":"Which issues?","choices":["Open","Open bugs"]},{"q":"How many?","choices":[]}]},
        {"id":"k4","ask":"Prices","state":"failed","answers":[],"apps":[],"error":"nothing to show","shiny":true}
    ]}"""

    @Test fun theProjectCarriesItsCards() {
        val c = CompanySetup.of(project)
        assertEquals(listOf("k1", "k2", "k3", "k4"), c.cards.map { it.id })
        val k1 = c.cards[0]
        assertEquals("Open issues", k1.name)
        assertEquals("list", k1.body?.show)
        assertEquals("#412", k1.body?.list?.single()?.ref)
        assertEquals("err", k1.body?.list?.single()?.level)
        assertTrue(c.cards[1].building)
        assertEquals("Which issues?", c.cards[2].next?.q)
        assertEquals("Prices", c.cards[3].name)
        assertTrue(c.cards[3].failed)
        assertNull(c.cards[3].body)
        // An older botdot sends none.
        assertEquals(emptyList<ProjectCard>(), CompanySetup.of("""{"id":"c1"}""").cards)
    }

    @Test fun onlyOnABotdotWithTheFeatureAndARunningProject() {
        val c = CompanySetup.of(project)
        assertTrue(ProjectCards.shows(listOf("company", "project-cards"), c))
        assertFalse(ProjectCards.shows(listOf("company"), c))
        assertFalse(ProjectCards.shows(listOf("project-cards"), c.copy(phase = "setup")))
        assertFalse(ProjectCards.shows(null, c))
    }

    @Test fun theRoutesAndBodiesAreTheWebPagesForTheProjectShown() = runBlocking {
        repeat(6) { server.enqueue(json(project)) }
        api.project = "c1"
        api.addCard("  Tracker for GitHub issues ")
        api.answerCard("k3", "Open bugs")
        api.changeCard("k1", "Open bugs only")
        api.cancelCard("k3")
        api.refreshCard("k1")
        val after = api.removeCard("k4")
        val sent = (1..6).map { server.takeRequest().let { r -> Triple(r.method, r.target, r.body?.utf8().orEmpty()) } }
        val base = ManyProjects.at("/company/cards", "c1").let { "/api$it" }
        assertEquals("POST" to base, sent[0].first to sent[0].second)
        assertEquals("""{"ask":"Tracker for GitHub issues"}""", sent[0].third)
        assertEquals("POST" to ManyProjects.at("/company/cards/k3/answer", "c1").let { "/api$it" }, sent[1].first to sent[1].second)
        assertEquals("""{"text":"Open bugs"}""", sent[1].third)
        assertEquals("PUT" to ManyProjects.at("/company/cards/k1", "c1").let { "/api$it" }, sent[2].first to sent[2].second)
        assertEquals("""{"ask":"Open bugs only"}""", sent[2].third)
        assertEquals("POST" to ManyProjects.at("/company/cards/k3/cancel", "c1").let { "/api$it" }, sent[3].first to sent[3].second)
        assertEquals("POST" to ManyProjects.at("/company/cards/k1/refresh", "c1").let { "/api$it" }, sent[4].first to sent[4].second)
        assertEquals("DELETE" to ManyProjects.at("/company/cards/k4", "c1").let { "/api$it" }, sent[5].first to sent[5].second)
        assertEquals(4, after.cards.size)
    }

    @Test fun aCardsTextSizeStepsThroughBotdotsSizesAndIsSentAlone() = runBlocking {
        assertEquals(listOf(1.0, 1.25, 1.5, 2.0), ProjectCards.TEXT_SIZES)
        assertEquals(1.25, ProjectCards.stepSize(1.0, 1))
        assertNull(ProjectCards.stepSize(1.0, -1))
        assertEquals(1.5, ProjectCards.stepSize(2.0, -1))
        assertNull(ProjectCards.stepSize(2.0, 1))
        assertEquals("a size botdot does not know counts as 1", 1.25, ProjectCards.stepSize(7.0, 1))
        val k = ProjectCard(id = "k1", ask = "Stars", state = "ready", body = CardBody(value = "7"))
        assertEquals(1.0, k.textSize, 0.0)
        assertFalse(ProjectCards.Slot.Card(k).wide)
        assertTrue("larger text takes the whole line", ProjectCards.Slot.Card(k.copy(textSize = 1.5)).wide)
        server.enqueue(json(project))
        api.project = "c1"
        api.sizeCard("k1", 1.5)
        val r = server.takeRequest()
        assertEquals("PUT" to ManyProjects.at("/company/cards/k1", "c1").let { "/api$it" }, r.method to r.target)
        assertEquals("""{"textSize":1.5}""", r.body?.utf8())
    }

    @Test fun aToneIsOneOfTheThreeBotdotSendsAndNoneIsMuted() {
        // lib/project-cards.js TONES: the run is told "ok when the change is good", so a phone never checks for "good".
        assertEquals("ok", ProjectCards.tone("ok"))
        assertEquals("bad", ProjectCards.tone("bad"))
        assertEquals("muted", ProjectCards.tone("muted"))
        assertEquals("muted", ProjectCards.tone(null))
        assertEquals("muted", ProjectCards.tone("good"))
    }

    @Test fun theRowIsTwoToALineAndTheWideOnesTakeALineOfTheirOwn() {
        val c = CompanySetup.of(project)
        val slots = ProjectCards.slots(c.cards, open = null)
        // The list card (wide on a phone), the building card, the questions, the failed card, New card.
        assertEquals(listOf("Card", "Card", "Questions", "Card", "New"), slots.map { it::class.simpleName })
        val lines = ProjectCards.lines(slots)
        assertEquals(listOf(1, 1, 1, 2), lines.map { it.size })
        assertEquals(ProjectCards.Slot.New, lines.last().last())
    }

    @Test fun newCardTurnsIntoTheAskFieldAndChangeOpensItInTheCardsPlace() {
        val c = CompanySetup.of(project)
        assertEquals(ProjectCards.Slot.Ask(null), ProjectCards.slots(c.cards, ProjectCards.NEW).last())
        val changing = ProjectCards.slots(c.cards, "k2")
        assertEquals(ProjectCards.Slot.Ask(c.cards[1]), changing[1])
        assertEquals(ProjectCards.Slot.New, changing.last())
    }

    @Test fun aClosedOrRemovedCardLeavesTheRowBeforeTheServerAnswers() {
        val c = CompanySetup.of(project)
        val asking = c.cards.first { it.asking }
        assertFalse("a new card closed goes at once", ProjectCards.slots(c.cards, null, closing = setOf(asking.id)).any { it is ProjectCards.Slot.Questions })
        val changed = c.cards.map { if (it.id == asking.id) it.copy(changing = true, body = CardBody(value = "7")) else it }
        val back = ProjectCards.slots(changed, null, closing = setOf(asking.id))[2]
        assertEquals("a closed Change is the card it was", ProjectCards.Slot.Card(changed[2].copy(state = "ready")), back)
        assertEquals(c.cards.size - 1, ProjectCards.slots(c.cards, null, removing = setOf("k1")).count { it !is ProjectCards.Slot.New })
    }

    @Test fun addCardIsTheHeadersAndWaitsForRoomLikeNewCardDid() {
        val features = listOf("company", "project-cards")
        val c = CompanySetup.of(project)
        assertTrue(ProjectCards.canAdd(features, c))
        assertFalse(ProjectCards.canAdd(listOf("company"), c))
        assertFalse(ProjectCards.canAdd(features, c.copy(cards = (1..12).map { ProjectCard(id = "k$it", ask = "a", state = "ready", body = CardBody(value = "1")) })))
    }

    @Test fun twelveCardsHaveNoNewCard() {
        val twelve = (1..12).map { ProjectCard(id = "k$it", ask = "a", state = "ready", body = CardBody(value = "1")) }
        assertFalse(ProjectCards.slots(twelve, null).contains(ProjectCards.Slot.New))
        assertEquals(6, ProjectCards.lines(ProjectCards.slots(twelve, null)).size)
    }

    @Test fun theRowShowsAListsFirstLinesAndAnArrangedBoardAllThatFit() {
        assertEquals(5, ProjectCards.shownLines(15, ProjectCards.FLOW_LIST, fit = false))
        assertEquals(6, ProjectCards.shownLines(12, ProjectCards.FLOW_ROWS, fit = false))
        assertEquals(3, ProjectCards.shownLines(3, ProjectCards.FLOW_LIST, fit = false))
        assertEquals(15, ProjectCards.shownLines(15, ProjectCards.FLOW_LIST, fit = true))
    }

    @Test fun aHalfCardLeftAloneKeepsItsHalf() {
        val half = ProjectCards.Slot.Card(ProjectCard(id = "a", body = CardBody(show = "number", value = "1")))
        val wide = ProjectCards.Slot.Card(ProjectCard(id = "b", body = CardBody(show = "table", value = "1")))
        assertEquals(listOf(listOf(half), listOf(wide), listOf(half, ProjectCards.Slot.New)), ProjectCards.lines(listOf(half, wide, half, ProjectCards.Slot.New)))
    }

    @Test fun theBuildingLineSaysWhatTheRunDoes() {
        assertEquals("Starting", ProjectCards.stepText(null))
        assertEquals("Searching calls this week", ProjectCards.stepText(CardStep("search", "calls this week")))
        assertEquals("Searching", ProjectCards.stepText(CardStep("search")))
        assertEquals("Reading acme/web", ProjectCards.stepText(CardStep("read", "acme/web")))
        assertEquals("Reading", ProjectCards.stepText(CardStep("read", "")))
        assertEquals(0.12f, ProjectCards.progress(0), 0.001f)
        assertEquals(0.40f, ProjectCards.progress(2), 0.001f)
        assertEquals(0.92f, ProjectCards.progress(40), 0.001f)
    }

    @Test fun theDashesSayHowFarTheQuestionsAre() {
        val k3 = CompanySetup.of(project).cards[2]
        assertEquals(listOf("done", "now", "next"), ProjectCards.dashes(k3))
        assertEquals(emptyList<String>(), ProjectCards.dashes(k3.copy(questions = k3.questions!!.take(1))))
        // While the Chief is asked there is no question yet.
        assertNull(k3.copy(questions = null).next)
    }

    @Test fun barsAreToTheHighestAndAZeroStillShows() {
        assertEquals(listOf(0.5f, 1f, 0.04f), ProjectCards.barHeights(listOf(CardBar("M", 5.0), CardBar("T", 10.0), CardBar("W", 0.0))))
        assertEquals(listOf(0.04f), ProjectCards.barHeights(listOf(CardBar("M", 0.0))))
    }

    // The words a screen reader gets for a card's chart (#1888): the same as the web page's, which test/card-charts-readable-web.test.js asserts.
    @Test fun aSparkIsReadInWordsFromItsPointsAndNeedsTwo() {
        assertEquals("From 3 to 5, low 1, high 9", ProjectCards.sparkSummary(listOf(3.0, 1.0, 9.0, 5.0)))
        assertEquals("a point that is no number is left out", "From 2.46 to 0.5, low 0.5, high 10", ProjectCards.sparkSummary(listOf(2.456, Double.NaN, 10.0, 0.5)))
        assertNull("one point draws no line", ProjectCards.sparkSummary(listOf(1.0)))
        assertNull(ProjectCards.sparkSummary(emptyList()))
    }

    @Test fun aBarSaysItsLabelAndValueAndTheLastOneTakesTheCardsTone() {
        assertEquals("Mon: 3", ProjectCards.barLabel(CardBar("Mon", 3.0)))
        assertEquals("Tue: 2.5", ProjectCards.barLabel(CardBar("Tue", 2.5)))
        assertEquals(listOf("ok", "bad", "muted", "muted", "muted"), listOf("ok", "bad", "muted", null, "weird").map { ProjectCards.lastBarTone(it) })
    }

    @Test fun aCardBuiltAMomentAgoIsTheOneThatWasBuilding() {
        val building = ProjectCard(id = "a", state = "building")
        val ready = building.copy(state = "ready", body = CardBody(value = "3"))
        val other = ProjectCard(id = "b", state = "ready")
        assertEquals(setOf("a"), ProjectCards.justBuilt(listOf(building, other), listOf(ready, other)))
        assertEquals(emptySet<String>(), ProjectCards.justBuilt(listOf(ready, other), listOf(ready, other)))
        assertEquals(emptySet<String>(), ProjectCards.justBuilt(listOf(building), listOf(building.copy(state = "failed"))))
    }

    @Test fun aCardInTheLineOfBuildsSaysWhereItStands() {
        val line = CompanySetup.of("""{"id":"c1","name":"Botdot","phase":"running","cards":[
            {"id":"a","ask":"A","state":"asking","answers":[{"q":"Q","a":"x"}],"questions":[{"q":"Q","choices":[]}],"queued":0},
            {"id":"b","ask":"B","state":"ready","answers":[],"queued":3,"body":{"show":"number","value":"1"}},
            {"id":"c","ask":"C","state":"failed","answers":[],"error":"Stopped"},
            {"id":"d","ask":"D","state":"asking","answers":[]}]}""").cards
        assertEquals(0, line[0].queued)
        assertEquals("Starts next", ProjectCards.queueLine(line[0]))
        assertEquals("Waiting its turn \u00b7 3 ahead", ProjectCards.queueLine(line[1]))
        assertNull(line[2].queued)
        assertNull("an older botdot sends no place: no line", ProjectCards.queueLine(line[2]))
        assertNull("the Chief still thinks of its questions: the dots", ProjectCards.queueLine(line[3]))
        assertTrue(line[0].waiting && line[1].waiting && !line[2].waiting)
    }

    @Test fun aCardCarriesHowOftenItUpdatesAndSaysItAsTextNeverAPicker() {
        val k = CompanySetup.of("""{"id":"c1","name":"Botdot","phase":"running","cards":[
            {"id":"a","ask":"A","state":"ready","answers":[],"every":"day"},
            {"id":"b","ask":"B","state":"ready","answers":[],"every":"week"},
            {"id":"c","ask":"C","state":"ready","answers":[],"every":"month"},
            {"id":"d","ask":"D","state":"ready","answers":[],"every":"manual"},
            {"id":"e","ask":"E","state":"ready","answers":[]},
            {"id":"f","ask":"F","state":"ready","answers":[],"every":"hour"}]}""").cards
        assertEquals(listOf("day", "week", "month", "manual", null, "hour"), k.map { it.every })
        assertEquals(
            listOf("Updates daily", "Updates weekly", "Updates monthly", "Updates only when you refresh it"),
            k.take(4).map { ProjectCards.everyLine(it) },
        )
        assertNull("a botdot that sends no every: no line", ProjectCards.everyLine(k[4]))
        assertNull("one it does not know: no line", ProjectCards.everyLine(k[5]))
    }

    private val now = Instant.parse("2026-12-06T12:00:00Z")
    private fun at(hours: Int) = Instant.fromEpochMilliseconds(now.toEpochMilliseconds() - hours * 3_600_000L).toString()
    private val body = CardBody(value = "7")

    @Test fun aCardCarriesWhenItsValueWasReadAndWhenItWasTried() {
        val k = CompanySetup.of("""{"id":"c1","name":"Botdot","phase":"running","cards":[
            {"id":"a","ask":"A","state":"ready","answers":[],"body":{"show":"number","value":"1"},"readAt":"2026-12-06T09:00:00.000Z","triedAt":"2026-12-06T10:00:00.000Z"},
            {"id":"b","ask":"B","state":"ready","answers":[]}]}""").cards
        assertEquals("2026-12-06T09:00:00.000Z", k[0].readAt)
        assertEquals("2026-12-06T10:00:00.000Z", k[0].triedAt)
        assertNull(k[1].readAt)
        assertNull(k[1].triedAt)
    }

    @Test fun aCardIsStaleWhenItsLastRefreshFailedOverABodyItKeeps() {
        val k = ProjectCard(id = "a", state = "failed", body = body, readAt = at(50), triedAt = at(1))
        assertTrue(k.stale)
        assertFalse("no body: a failed card, not a stale one", k.copy(body = null).stale)
        assertFalse(k.copy(state = "ready").stale)
        assertFalse("tried when it was read", k.copy(triedAt = k.readAt).stale)
        assertFalse(k.copy(readAt = null).stale)
        assertFalse(k.copy(triedAt = null).stale)
        assertFalse(k.copy(triedAt = "not a time").stale)
    }

    @Test fun theAgeLineSaysWhenTheValueWasReadOrThatItCouldNotBeRefreshed() {
        val ready = ProjectCard(id = "a", state = "ready", body = body, readAt = at(3), triedAt = at(3))
        assertEquals("Updated 3h ago", ProjectCards.age(ready, now))
        assertEquals("Updated just now", ProjectCards.age(ready.copy(readAt = at(0)), now))
        assertEquals("Updated 2d ago", ProjectCards.age(ready.copy(readAt = at(50)), now))
        val stale = ready.copy(state = "failed", error = "Took too long", readAt = at(50), triedAt = at(1))
        assertEquals("Couldn't refresh \u00b7 from 2d ago", ProjectCards.age(stale, now))
        assertEquals("Updating\u2026", ProjectCards.age(ready.copy(state = "building", steps = 1), now))
    }

    @Test fun theAgeLineIsEmptyWhereThereIsNothingToDate() {
        val ready = ProjectCard(id = "a", state = "ready", body = body, readAt = at(3))
        assertEquals("while it asks", "", ProjectCards.age(ready.copy(state = "asking"), now))
        assertEquals("no readAt", "", ProjectCards.age(ready.copy(readAt = null), now))
        assertEquals("a time that is none", "", ProjectCards.age(ready.copy(readAt = "soon"), now))
        assertEquals("a card with nothing to show", "", ProjectCards.age(ready.copy(body = null), now))
        assertEquals("a failed card with no body", "", ProjectCards.age(ready.copy(state = "failed", body = null, error = "Stopped"), now))
        assertEquals("built the first time: its shimmer, no number to date", "", ProjectCards.age(ProjectCard(id = "b", state = "building"), now))
    }

    @Test fun theErrorOfAStaleCardIsWhatItsLineSaysOnDemand() {
        val stale = ProjectCard(id = "a", state = "failed", body = body, readAt = at(50), triedAt = at(1), error = "Took too long")
        assertEquals("Took too long", ProjectCards.staleWhy(stale))
        assertEquals("no login for it: its own words", "No login for pve.example.ts.net", ProjectCards.staleWhy(stale.copy(needsLogin = "pve.example.ts.net"), login = true))
        assertNull("a card that is not stale", ProjectCards.staleWhy(stale.copy(state = "ready")))
        assertEquals("no error sent", "Could not build it", ProjectCards.staleWhy(stale.copy(error = null)))
    }

    @Test fun theAgeLineIsOneLineAnArrangedBoardReservesRoomFor() {
        assertEquals(1, ProjectCards.AGE_LINES)
        assertEquals("a card with nothing to date reserves none", 0, ProjectCards.ageLines(ProjectCard(id = "a", state = "ready", body = body), now))
        assertEquals(1, ProjectCards.ageLines(ProjectCard(id = "a", state = "ready", body = body, readAt = at(3)), now))
    }
}
