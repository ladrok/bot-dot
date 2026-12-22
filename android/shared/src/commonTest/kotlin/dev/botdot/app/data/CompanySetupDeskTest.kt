package dev.botdot.app.data

import io.ktor.client.engine.mock.MockEngine
import io.ktor.client.engine.mock.respond
import io.ktor.http.ContentType
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpStatusCode
import io.ktor.http.content.TextContent
import io.ktor.http.headersOf
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.Runnable
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.withContext
import kotlinx.io.Buffer
import kotlinx.io.writeString
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlin.coroutines.ContinuationInterceptor
import kotlin.coroutines.CoroutineContext
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotEquals
import kotlin.test.assertTrue
import kotlin.test.fail
import kotlin.time.Duration.Companion.seconds
import kotlin.time.TimeSource

/**
 * A project's setup as both phones draw it (CompanySetupDesk, #1366): the start screen, the conversation with the Chief
 * before the first step, the review of that step and its team, and Delete, against a fake botdot.
 */
class CompanySetupDeskTest {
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

    private val talks = listOf(CompanySetup.FEATURE, CompanySetupDesk.CONVERSATION, ProjectStarter.FEATURE)

    private val talking = """{"id":"p1","name":"Kitchen","phase":"setup","start":"A kitchen app","conversation":true,"creationSent":true,"chiefChat":"c1"}"""
    private val proposed = """{"id":"p1","name":"Kitchen","phase":"setup","start":"A kitchen app","conversation":true,"creationSent":true,"chiefChat":"c1",
        "firstStep":"Draft the menu","creationReview":"r1","never":["Pay","Post"],"facts":3,
        "starter":{"goals":[{"key":"g1","name":"Menu","target":10,"on":true}],"cards":[{"key":"k1","ask":"Orders","on":true}]},
        "proposal":[{"key":"a","name":"Ada","description":"Writes the menu","color":"#7f77dd"},{"key":"b","name":"Bo","description":"Checks prices"}]}"""

    /** [reads]: the Store reads botdot itself too (a refused save reads the project back). */
    private fun TestScope.desk(fake: FakeBotdot, features: List<String> = talks, c: String? = null, reads: Boolean = false, scope: CoroutineScope = backgroundScope): Pair<Store, CompanySetupDesk> {
        val store = Store(backgroundScope, MutableStateFlow(if (reads) fake.api else null))
        runCurrent() // the Store takes its botdot first, and starts from nothing: what is set here comes after
        store.version.set(VersionInfo(features = features))
        store.bots.set(emptyList())
        store.company.set(CompanyHeld(c?.let(CompanySetup::of)))
        return store to CompanySetupDesk(store, fake.api, scope)
    }

    /** Runs all as [base] does, but for the [nth] piece of work handed to it once [on]: that one waits for [letGo]. */
    private class OneLate(private val base: CoroutineDispatcher, private val nth: Int) : CoroutineDispatcher() {
        var on = false
        private var seen = 0
        private var late: Pair<CoroutineContext, Runnable>? = null
        val held get() = late != null
        override fun dispatch(context: CoroutineContext, block: Runnable) {
            if (on && seen++ == nth) late = context to block else base.dispatch(context, block)
        }
        fun letGo() { on = false; late?.let { (c, b) -> base.dispatch(c, b) } }
    }

    // A wait of real time, not of a count of tries: on a busy simulator a delay of 5 ms takes far longer, and 2000 of
    // them ran past runTest's minute, which then failed the test without saying which wait never ended.
    private suspend fun TestScope.until(what: String, done: suspend () -> Boolean) {
        val since = TimeSource.Monotonic.markNow()
        while (since.elapsedNow() < 20.seconds) {
            if (done()) return
            runCurrent()
            withContext(Dispatchers.Default) { delay(5) }
        }
        if (!done()) fail("never: $what")
    }

    private fun file(name: String, text: String) = OutgoingFile(name, text.length.toLong()) { Buffer().apply { writeString(text) } }

    @Test fun theStartScreenMakesTheProjectToTalkOverWithTheChief() = runTest {
        val fake = FakeBotdot { a -> if (a.method == "POST" && a.path == "/company") 200 to talking else 200 to "{}" }
        val (_, desk) = desk(fake)
        runCurrent()
        assertEquals(SetupPhase.START, desk.state.value.phase)
        assertFalse(desk.state.value.scratch, "with the conversation there is no Start from scratch")
        assertTrue(desk.addLink("https://kitchen.example"))
        assertTrue(desk.go("  A   kitchen app "))
        until("the conversation opens") { desk.state.value.phase == SetupPhase.CONVERSATION }
        assertTrue(desk.state.value.bar.isEmpty(), "with the Chief: no step bar")
        val body = Api.JSON.parseToJsonElement(fake.asked().single { it.method == "POST" }.body).jsonObject
        assertEquals("A kitchen app", body.getValue("start").jsonPrimitive.content)
        assertEquals("true", body.getValue("conversation").jsonPrimitive.content)
        assertTrue(body.getValue("key").jsonPrimitive.content.length >= 8)
        assertTrue(desk.state.value.sources.isEmpty(), "the sources went with it")
        assertEquals("c1", desk.chiefChat(), "its Chief chat, already made")
    }

    @Test fun aGoThatFailedIsSentAgainWithTheSameKeyAndAChangedOneWithANewOne() = runTest {
        var refuse = true
        val fake = FakeBotdot { a -> if (a.method == "POST" && a.path == "/company") { if (refuse) 502 to "" else 200 to talking } else 200 to "{}" }
        val (_, desk) = desk(fake)
        runCurrent()
        assertFalse(desk.go("A kitchen app"))
        assertFalse(desk.go("A kitchen app"))
        refuse = false
        assertTrue(desk.go("A kitchen app, fast"))
        val keys = fake.asked().filter { it.method == "POST" }.map { Api.JSON.parseToJsonElement(it.body).jsonObject.getValue("key").jsonPrimitive.content }
        assertEquals(keys[0], keys[1], "the same words again: the same key, so botdot makes one project")
        assertNotEquals(keys[1], keys[2], "other words: another key")
    }

    @Test fun aFileUploadingOrFailedHoldsGo() = runTest {
        val held = CompletableDeferred<Unit>()
        val fake = FakeBotdot { a -> if (a.path.startsWith("/uploads")) { held.await(); 500 to """{"error":"Too big."}""" } else 200 to "{}" }
        val (_, desk) = desk(fake)
        runCurrent()
        desk.addFile(file("menu.pdf", "x"))
        until("it uploads") { desk.state.value.sources.singleOrNull()?.uploading == true }
        assertFalse(desk.go("A kitchen app"))
        until("it says why") { desk.state.value.notice == "Wait for the files to finish uploading." }
        held.complete(Unit)
        until("it failed") { desk.state.value.sources.single().failed }
        assertFalse(desk.go("A kitchen app"))
        until("it says why") { desk.state.value.notice == "Remove failed files or add them again." }
        desk.removeSource(desk.state.value.sources.single().id)
        assertTrue(fake.asked().none { it.path == "/company" }, "nothing was made")
    }

    @Test fun aFilePickedThatCouldNotBeReadIsRedAndHoldsGo() = runTest {
        val fake = FakeBotdot { 200 to talking }
        val (_, desk) = desk(fake)
        runCurrent()
        desk.addFailed("plan.numbers")
        until("a red chip") { desk.state.value.sources.singleOrNull()?.let { it.failed && it.name == "plan.numbers" } == true }
        assertFalse(desk.go("A kitchen app"))
        until("it says why") { desk.state.value.notice == "Remove failed files or add them again." }
        assertTrue(fake.asked().isEmpty(), "nothing was sent")
        desk.removeSource(desk.state.value.sources.single().id)
        assertTrue(desk.go("A kitchen app"), "taken off: Go goes")
    }

    @Test fun twoGoTapsAtOnceMakeOneProject() = runTest {
        repeat(20) { round ->
            val held = CompletableDeferred<Unit>()
            val fake = FakeBotdot { a -> if (a.method == "POST" && a.path == "/company") { held.await(); 200 to talking } else 200 to "{}" }
            val (_, desk) = desk(fake)
            runCurrent()
            val taps = List(2) { async(Dispatchers.Default) { desk.go("A kitchen app") } }
            // The first project is held until the other tap has lost (it returns at once) or, were both to win, asked for a
            // second: a tap that waited out a fixed time could come after the first was made, and rightly go.
            withContext(Dispatchers.Default) {
                while (taps.none { it.isCompleted } && fake.asked().count { it.method == "POST" && it.path == "/company" } < 2) delay(1)
            }
            held.complete(Unit)
            assertEquals(1, taps.awaitAll().count { it }, "round $round: one tap goes")
            assertEquals(1, fake.asked().count { it.method == "POST" && it.path == "/company" }, "round $round: one project")
        }
    }

    @Test fun theReviewShowsTheFirstStepAndItsTeamAndApprovingStartsIt() = runTest {
        val fake = FakeBotdot { a ->
            when {
                a.method == "POST" && a.path == "/company/start" -> 200 to proposed.replace("\"phase\":\"setup\"", "\"phase\":\"running\"")
                else -> 200 to "{}"
            }
        }
        val (_, desk) = desk(fake, c = proposed)
        runCurrent()
        val s = desk.state.value
        assertEquals(SetupPhase.CONVERSATION, s.phase)
        assertTrue(s.review)
        desk.review()
        until("the review") { desk.state.value.phase == SetupPhase.REVIEW }
        val r = desk.state.value
        assertEquals(SetupPhase.REVIEW, r.phase)
        assertEquals("Draft the menu", r.firstStep)
        assertEquals(listOf("Ada", "Bo"), r.proposed.map { it.name })
        assertEquals(listOf("Menu · 10", "Orders"), r.starter.map { it.label })
        assertEquals("Approve first step", r.approve)
        assertTrue(r.approveOn)
        assertTrue(desk.approve(desk.state.value.company?.creationReview))
        assertEquals("""{"review":"r1"}""", fake.asked().single { it.path == "/company/start" }.body, "the proposal reviewed")
        until("it runs") { desk.state.value.phase == SetupPhase.RUNNING }
    }

    @Test fun theReviewsCardsShowWhatEachBotIsMadeWithAndChangeItAsTheTeamStepDoes() = runTest {
        // #2450: the review with the Chief draws Android's BotCard with CreationBotDetails, not only names.
        val detailed = proposed.replace("\"creationReview\":\"r1\",", "\"creationReview\":\"r1\",\"creationZone\":\"Europe/Warsaw\",")
            .replace("""{"key":"a","name":"Ada","description":"Writes the menu","color":"#7f77dd"}""",
                """{"key":"a","name":"Ada","description":"Writes the menu","color":"#7f77dd","prompt":"Write the week's menu","tools":["Read","WebSearch"],
                   "schedule":"Mondays at 9:00","owns":["Menu"],"connects":["gmail","notion"],"routines":"Every Monday","routinesOn":true,"asksFirst":"rules",
                   "preview":"Drafted the menu","computer":true,"logins":[{"need":"Supplier"}],"ssh":[{"need":"Kitchen server","id":"k1","name":"kitchen key"}]}""")
        var now = detailed
        val fake = FakeBotdot { a ->
            when {
                a.method == "PATCH" && a.path == "/company" -> {
                    now = JsonObject(Api.JSON.parseToJsonElement(now).jsonObject + Api.JSON.parseToJsonElement(a.body).jsonObject).toString()
                    200 to now
                }
                a.method == "GET" && a.path == "/connectors" -> 200 to """{"connections":[{"id":"x","toolkit":"gmail","status":"ACTIVE"}]}"""
                else -> 200 to "{}"
            }
        }
        val (_, desk) = desk(fake, features = talks + TeamReaches.FEATURE, c = detailed)
        runCurrent()
        assertTrue(desk.state.value.cards.isEmpty(), "no cards before the review")
        desk.review()
        until("the connected apps read, Connect offered") { desk.state.value.cards.firstOrNull()?.connect?.isNotEmpty() == true }
        val r = desk.state.value
        assertEquals(SetupPhase.REVIEW, r.phase)
        val ada = r.cards[0]
        assertEquals("Write the week's menu", ada.assignment)
        assertEquals(listOf("Read", "WebSearch"), ada.tools)
        assertEquals("Mondays at 9:00 · Europe/Warsaw", ada.schedule, "with the project's time zone")
        assertEquals(listOf("Menu"), ada.owns)
        assertEquals(listOf(SetupTag("Gmail", false), SetupTag("Notion", true)), ada.connects)
        assertEquals(listOf(SetupOption("notion", "Connect Notion")), ada.connect)
        assertTrue(ada.computer)
        assertEquals(listOf(SetupTag("Supplier", true), SetupTag("kitchen key", false)), ada.access, "a login missing, a key picked")
        assertEquals(listOf(SetupGap(TeamReaches.LOGINS, "Supplier", "Login for Supplier")), ada.gaps)
        assertEquals("Every Monday", ada.routines)
        assertEquals("rules", ada.asksFirst)
        assertEquals("Week one", ada.previewLabel)
        assertEquals("Drafted the menu", ada.preview)
        assertEquals("Checks prices", r.cards[1].assignment, "no prompt: its description")
        assertEquals(null, r.cards[1].schedule, "no schedule: no line")
        assertEquals(listOf("rules", "every", "never"), r.asks.map { it.key })
        desk.steps.routines("a", false)
        until("Routines off") { desk.state.value.cards.first().routinesOn == false }
        desk.steps.asksFirst("a", "never")
        until("Asks first: never") { desk.state.value.cards.first().asksFirst == "never" }
        desk.steps.fill("a", TeamReaches.LOGINS, "Supplier", "v1")
        until("the login picked from the Vault") { desk.state.value.cards.first().gaps.isEmpty() }
        until("saved") { desk.state.value.approveOn }
        val sent = fake.asked().last { it.method == "PATCH" }.body
        assertTrue(sent.contains("\"routinesOn\":false") && sent.contains("\"asksFirst\":\"never\"") && sent.contains("\"v1\""), sent)
    }

    @Test fun anEditOnItsWayHoldsApproveAndARefusalGoesBackToTheReview() = runTest {
        val held = CompletableDeferred<Unit>()
        val fake = FakeBotdot { a ->
            when {
                a.method == "PATCH" -> { held.await(); 200 to proposed }
                a.path == "/company/start" -> 409 to """{"error":"The proposal changed."}"""
                else -> 200 to "{}"
            }
        }
        val (store, desk) = desk(fake, c = proposed)
        runCurrent()
        desk.review()
        desk.rename("a", " Ada Lovelace ")
        until("drawn at once") { desk.state.value.proposed.first().name == "Ada Lovelace" }
        until("an edit on its way: Approve is off") { !desk.state.value.approveOn }
        assertFalse(desk.approve(desk.state.value.company?.creationReview))
        held.complete(Unit)
        until("saved") { desk.state.value.approveOn }
        assertTrue(Api.JSON.parseToJsonElement(fake.asked().single { it.method == "PATCH" }.body).toString().contains("Ada Lovelace"))
        assertFalse(desk.approve(desk.state.value.company?.creationReview))
        until("refused: back on the review, saying why") { desk.state.value.phase == SetupPhase.REVIEW && desk.state.value.notice == "The proposal changed." }
        assertEquals("p1", store.company.value.value?.company?.id)
    }

    @Test fun twoChiefTapsAtOnceOpenOneChat() = runTest {
        // A project whose first message is not sent yet: its Chief chat is opened (made) by the first tap.
        val opening = talking.replace("\"creationSent\":true", "\"creationSent\":false")
        repeat(20) { round ->
            val held = CompletableDeferred<Unit>()
            val fake = FakeBotdot { a -> if (a.method == "POST" && a.path == "/company/chief-chat") { held.await(); 200 to """{"chatId":"c1"}""" } else 200 to "{}" }
            val (_, desk) = desk(fake, c = opening)
            runCurrent()
            val taps = List(2) { async(Dispatchers.Default) { desk.chiefChat() } }
            withContext(Dispatchers.Default) { while (fake.asked().none { it.path == "/company/chief-chat" }) delay(1); delay(20) }
            held.complete(Unit)
            assertEquals(1, taps.awaitAll().count { it == "c1" }, "round $round: one tap opens it")
            assertEquals(1, fake.asked().count { it.path == "/company/chief-chat" }, "round $round: one chat is made")
        }
    }

    @Test fun startFromScratchMakesAnEmptyProjectNamedAsTyped() = runTest {
        val fake = FakeBotdot { a -> if (a.method == "POST" && a.path == "/company") 200 to talking.replace("\"conversation\":true", "\"conversation\":false") else 200 to "{}" }
        val (_, desk) = desk(fake, features = listOf(CompanySetup.FEATURE, CompanySetup.EMPTY))
        runCurrent()
        assertTrue(desk.state.value.scratch, "offered without the conversation")
        assertFalse(desk.scratch("   "), "no name: nothing made")
        assertTrue(desk.scratch("  Kitchen "))
        val body = Api.JSON.parseToJsonElement(fake.asked().single { it.method == "POST" }.body).jsonObject
        assertEquals("Kitchen", body.getValue("name").jsonPrimitive.content)
        assertEquals("true", body.getValue("empty").jsonPrimitive.content)
    }

    @Test fun changeTheTeamSendsWhatWasTypedAndUndoTakesItBack() = runTest {
        val fake = FakeBotdot { a ->
            when (a.path) {
                "/company/proposal/chat" -> 200 to proposed.replace("Checks prices", "Checks prices daily")
                "/company/proposal/undo" -> 200 to proposed
                else -> 200 to "{}"
            }
        }
        val (_, desk) = desk(fake, c = proposed)
        runCurrent()
        desk.review()
        assertFalse(desk.changeTeam("  "), "nothing typed: nothing sent")
        assertTrue(desk.changeTeam(" Bo checks prices daily "))
        assertEquals("""{"text":"Bo checks prices daily"}""", fake.asked().single { it.path == "/company/proposal/chat" }.body)
        until("the change is drawn") { desk.state.value.proposed.last().description == "Checks prices daily" }
        desk.undo()
        until("undone") { desk.state.value.proposed.last().description == "Checks prices" }
        assertEquals(1, fake.asked().count { it.path == "/company/proposal/undo" })
    }

    @Test fun aChangeOnItsWayHoldsApprove() = runTest {
        val held = CompletableDeferred<Unit>()
        val fake = FakeBotdot { a -> if (a.path == "/company/proposal/chat") { held.await(); 200 to proposed } else 200 to proposed }
        val (_, desk) = desk(fake, c = proposed)
        runCurrent()
        desk.review()
        val change = async(Dispatchers.Default) { desk.changeTeam("Add a cook") }
        until("the change is on its way") { desk.state.value.sending }
        assertFalse(desk.state.value.approveOn)
        assertFalse(desk.approve(desk.state.value.company?.creationReview), "not while the Chief changes the team")
        assertTrue(fake.asked().none { it.path == "/company/start" })
        held.complete(Unit)
        assertTrue(change.await())
        until("Approve is on again") { desk.state.value.approveOn }
    }

    @Test fun aStarterTickAndANeverRemovedAreSavedAndARefusalPutsTheProjectBack() = runTest {
        var refuse = false
        var now = proposed // botdot's project, as its saves change it
        val fake = FakeBotdot { a ->
            when {
                a.method == "PATCH" && refuse -> 409 to """{"error":"The setup moved on."}"""
                a.method == "PATCH" -> {
                    if ("starter" in a.body) now = now.replace(""""ask":"Orders","on":true""", """"ask":"Orders","on":false""")
                    if ("never" in a.body) now = now.replace(""""never":["Pay","Post"]""", """"never":["Post"]""")
                    200 to now
                }
                a.method == "GET" && a.path == "/company" -> 200 to """{"company":$now}"""
                a.method == "GET" && a.path == "/version" -> 200 to """{"features":${talks.joinToString(",", "[", "]") { "\"$it\"" }}}"""
                else -> 200 to "{}"
            }
        }
        val (_, desk) = desk(fake, c = proposed, reads = true)
        runCurrent()
        desk.review()
        desk.tick("k1", false)
        until("unticked at once") { desk.state.value.starter.firstOrNull { it.key == "k1" }?.on == false }
        until("saved") { fake.asked().any { it.method == "PATCH" } }
        assertTrue(fake.asked().first { it.method == "PATCH" }.body.contains("\"starter\""))
        desk.removeNever(0)
        until("gone at once") { desk.state.value.never == listOf("Post") }
        until("saved") { fake.asked().count { it.method == "PATCH" } == 2 }
        assertEquals("""{"never":["Post"]}""", fake.asked().last { it.method == "PATCH" }.body)

        refuse = true
        desk.removeNever(0)
        until("refused: botdot's project is back") { desk.state.value.never == listOf("Post") && desk.state.value.notice == "The setup moved on." }
        until("and what was saved before stays") { desk.state.value.starter.firstOrNull { it.key == "k1" }?.on == false }
    }

    @Test fun everySetupOpensOnThePhoneAndOnlyARunningProjectOpensItsPage() = runTest {
        val talkingC = CompanySetup.of(talking)
        assertTrue(CompanySetupDesk.opensSetup(talkingC))
        assertTrue(CompanySetupDesk.opensSetup(CompanySetup.of(talking.replace("\"conversation\":true", "\"conversation\":false"))), "About and Team steps: its setup too, as Android's")
        assertFalse(CompanySetupDesk.opensSetup(CompanySetup.of(proposed.replace("\"phase\":\"setup\"", "\"phase\":\"running\""))), "running: its page")
        assertFalse(CompanySetupDesk.opensSetup(null))

        val (_, old) = desk(FakeBotdot { 200 to "{}" }, features = listOf(CompanySetup.FEATURE, CompanySetup.EMPTY))
        runCurrent()
        assertTrue(old.state.value.scratch, "without the conversation: Start from scratch beside Go, as Android's")
        val (_, talkingDesk) = desk(FakeBotdot { 200 to "{}" })
        runCurrent()
        assertFalse(talkingDesk.state.value.scratch)
    }

    @Test fun aNewProjectLeftWithNoneMadeGivesBackTheProjectShownBefore() = runTest {
        val many = talks + CompanySetup.MANY
        val list = """[$talking,${talking.replace("\"p1\"", "\"p2\"").replace("Kitchen", "Garden")}]"""
        val fake = FakeBotdot { a -> if (a.method == "GET" && a.path == "/company/list") 200 to """{"projects":$list}""" else 200 to "{}" }
        val (store, desk) = desk(fake, features = many, reads = true)
        desk.start() // as the screen opens: botdot's projects are read
        until("the projects are read") { store.projectList.value.size == 2 }
        store.showProject("p2")
        until("Garden shows") { desk.state.value.company?.id == "p2" }
        store.newProject()
        until("the start screen") { desk.state.value.phase == SetupPhase.START }
        desk.leave() // Back, nothing made
        until("Garden again") { desk.state.value.company?.id == "p2" }
        assertFalse(store.addingProject.value, "no longer adding one")
        desk.leave()
        assertEquals("p2", desk.state.value.company?.id, "with a project shown, leaving changes nothing")
    }

    @Test fun deleteAsksWhetherTheFolderGoesAndTheStartScreenFollows() = runTest {
        val fake = FakeBotdot { 200 to "{}" }
        val (_, desk) = desk(fake, c = talking.replace("\"chiefChat\":\"c1\"", "\"chiefChat\":\"c1\",\"folder\":{\"name\":\"kitchen\",\"path\":\"/home/p/kitchen\"}"))
        runCurrent()
        assertTrue(desk.state.value.folder)
        assertTrue(desk.delete(dropFolder = true))
        val d = fake.asked().single { it.method == "DELETE" }
        assertTrue(d.path.startsWith("/company"))
        until("the start screen") { desk.state.value.phase == SetupPhase.START }
    }

    // ---------- the About and Team steps of a setup without the conversation ----------

    private val steps = listOf(CompanySetup.FEATURE, CompanySetup.DELIVERY, TeamReaches.FEATURE)

    /** A botdot that keeps one project: a PATCH lays its fields over it, and each step's call answers it as botdot would. */
    private class Garden {
        companion object { const val SWOT = """{"swot":{"strengths":["Fresh"],"firstTest":"Ask ten gardeners"}}""" }
        /** What botdot answers an ask for chips with: [now], unless a test answers with an older project. */
        var suggested: (suspend () -> JsonObject)? = null
        /** What botdot answers the SWOT with: [now] and the SWOT, unless a test holds it. */
        var swotted: (suspend () -> JsonObject)? = null
        /** What botdot adds to its answer to a save, for a test to see that answer taken. */
        var patchedToo = "{}"
        var now = Api.JSON.parseToJsonElement("""{"id":"p2","name":"Garden","kind":"idea","phase":"setup","start":"A garden app"}""").jsonObject
        private fun with(more: String) = JsonObject(now + Api.JSON.parseToJsonElement(more).jsonObject).also { now = it }
        val fake = FakeBotdot { a ->
            when {
                a.method == "POST" && a.path == "/company" -> 200 to now.toString()
                a.method == "POST" && a.path == "/company/read" -> 200 to with("""{"about":[
                    {"key":"who","question":"Who?","chips":["Gardeners","Kids"],"open":true},
                    {"key":"today","question":"Today?","chips":["By hand"],"open":true},
                    {"key":"why","question":"Why?","open":true},{"key":"signal","question":"90?","open":true},{"key":"test","question":"Test?","open":true}]}""").toString()
                a.method == "PATCH" && a.path == "/company" -> 200 to JsonObject(with(a.body) + Api.JSON.parseToJsonElement(patchedToo).jsonObject).toString()
                a.method == "POST" && a.path == "/company/suggest" -> 200 to (suggested?.invoke() ?: now).toString()
                a.method == "POST" && a.path == "/company/swot" -> 200 to (swotted?.invoke() ?: with(SWOT)).toString()
                a.method == "POST" && a.path == "/company/stories/suggest" -> 200 to """{"stories":["Plant seeds","Water on time"],"group":"partners"}"""
                a.method == "POST" && a.path == "/company/proposal" -> 200 to with("""{"proposal":[
                    {"key":"a","name":"Ada","description":"Plans beds","connects":["gmail","notion"],"routines":"Every morning","routinesOn":true,"asksFirst":"rules","preview":"Drafted the beds","logins":[{"need":"Seed shop"}]},
                    {"key":"b","name":"Bo","from":"bot9","routines":""}]}""").toString()
                a.method == "GET" && a.path == "/connectors" -> 200 to """{"connections":[{"id":"x","toolkit":"gmail","status":"ACTIVE"}]}"""
                a.method == "POST" && a.path == "/connectors/connect" -> 200 to """{"redirectUrl":"https://auth.example/notion"}"""
                a.method == "POST" && a.path == "/company/start" -> 200 to with("""{"phase":"running"}""").toString()
                else -> 200 to "{}"
            }
        }
    }

    @Test fun goWithoutTheConversationOpensTheAboutStepWhereTheChiefReadsTheIdea() = runTest {
        val g = Garden()
        val (_, desk) = desk(g.fake, features = steps)
        runCurrent()
        assertTrue(desk.go("A garden app"), "Go makes a setup the phone goes on with")
        until("the first question") { desk.state.value.steps?.about?.screen == "question" }
        assertEquals(SetupPhase.STEPS, desk.state.value.phase)
        assertTrue(g.fake.asked().any { it.path == "/company/read" }, "the Chief read the idea by itself")
        val a = desk.state.value.steps!!.about!!
        assertEquals("Who is it for?", a.title, "botdot's own question in the app's words")
        until("its chips, once the Chief's ask for them is answered") { desk.state.value.steps?.about?.chips?.map { it.text } == listOf("Gardeners", "Kids") }
        assertEquals(0, a.tick)
        assertEquals(8, a.ticks, "five questions, the stories, the delivery date and the review")
        assertFalse(a.nextOn, "nothing picked")
        assertFalse(a.back, "the first question")
        desk.steps.pick("Kids")
        desk.steps.write("  Schools  ")
        until("both picked") { desk.state.value.steps?.about?.chips?.filter { it.on }?.map { it.text } == listOf("Kids", "Schools") }
        desk.steps.next()
        until("the next question") { desk.state.value.steps?.about?.title == "How is it done today?" }
        val saved = Api.JSON.parseToJsonElement(g.fake.asked().last { it.method == "PATCH" }.body).jsonObject
        assertTrue(saved.toString().contains("Kids; Schools"), "the picks saved as one answer")
        until("the answer before, over the question") { desk.state.value.steps?.about?.previous == "Kids" }
        until("the Chief's chips for the next question asked") { g.fake.asked().any { it.path == "/company/suggest" && it.body.contains("today") } }
        assertTrue(g.fake.asked().none { it.path == "/company/swot" }, "no SWOT while questions are left: its answer, from before the save, would put back the project without it (#2383)")
        val asked = g.fake.asked()
        assertTrue(asked.indexOfFirst { it.method == "PATCH" } < asked.indexOfFirst { it.path == "/company/suggest" && it.body.contains("today") },
            "the answer saved before the next question's chips are asked, so their answer can't put back the project without it")
        until("its chips taken") { desk.state.value.steps?.about?.chips?.map { it.text } == listOf("By hand") && "suggest:today" !in desk.steps.held.value.asking }
        assertEquals("Kids", desk.state.value.steps?.about?.previous, "and the answer stays")
        assertTrue(desk.state.value.steps!!.about!!.back)
        desk.steps.back()
        until("back to the first") { desk.state.value.steps?.about?.title == "Who is it for?" }
    }

    @Test fun chipsAnsweredFromBeforeASaveKeepTheSavedAnswerAndTakeTheChiefsCards() = runTest {
        val g = Garden()
        g.now = JsonObject(g.now + Api.JSON.parseToJsonElement("""{"about":[{"key":"who","question":"Who?","answer":"Kids"},
            {"key":"today","question":"Today?","open":true},{"key":"why","question":"Why?","open":true},{"key":"test","question":"Test?","open":true}]}""").jsonObject)
        g.suggested = { JsonObject(g.now + Api.JSON.parseToJsonElement("""{"about":[{"key":"who","question":"Who?","open":true},
            {"key":"today","question":"Today?","chips":["From seed"],"basis":"b1","open":true},{"key":"why","question":"Why?","open":true}]}""").jsonObject) }
        val (_, desk) = desk(g.fake, features = steps, c = g.now.toString())
        runCurrent()
        until("the second question") { desk.state.value.steps?.about?.title == "How is it done today?" }
        until("the Chief's chips") { desk.state.value.steps?.about?.chips?.map { it.text } == listOf("From seed") }
        val shown = desk.state.value.company!!
        assertEquals("Kids", shown.card("who")?.answer, "the answer saved before stays over the Chief's older project")
        assertEquals(listOf("who", "today", "why"), shown.about.map { it.key }, "the question the Chief dropped stays dropped")
    }

    @Test fun anAnswerChangedWhileTheChipsAreAskedForGetsChipsOfItsOwnWhenTheAskEnds() = runTest {
        val g = Garden()
        g.now = JsonObject(g.now + Api.JSON.parseToJsonElement("""{"about":[{"key":"who","question":"Who?","answer":"Kids"},
            {"key":"today","question":"Today?","open":true},{"key":"why","question":"Why?","open":true},{"key":"test","question":"Test?","open":true}]}""").jsonObject)
        val failing = CompletableDeferred<Unit>()
        g.suggested = { failing.await(); error("botdot is down") }
        val (store, desk) = desk(g.fake, features = steps, c = g.now.toString())
        runCurrent()
        until("the second question") { desk.state.value.steps?.about?.title == "How is it done today?" }
        until("its chips asked") { "suggest:today" in desk.steps.held.value.asking }
        // The other half of #2397, react reading the project from the store rather than from a state that lags it,
        // shows only when the state is late, which a test can't make happen on purpose.
        // The project read again while the ask is out: the answer before has changed, and so have the chips it wants.
        val changed = CompanySetup.of(g.now.toString().replace("\"Kids\"", "\"Kids; Schools\""))
        store.company.set(CompanyHeld(changed))
        runCurrent()
        g.suggested = null
        failing.complete(Unit)
        until("the chips asked again, for the changed answer (#2397)") { g.fake.asked().count { it.path == "/company/suggest" && it.body.contains("today") } == 2 }
    }

    @Test fun theStoriesTheDeliveryDateAndTheReviewFollowTheQuestions() = runTest {
        val g = Garden()
        g.now = JsonObject(g.now + Api.JSON.parseToJsonElement("""{"about":[{"key":"who","answer":"Kids"},{"key":"today","answer":"By hand"},
            {"key":"why","answer":"I garden"},{"key":"signal","answer":"Ten beds"},{"key":"test","answer":"Ask","open":false}]}""").jsonObject)
        val (_, desk) = desk(g.fake, features = steps, c = g.now.toString())
        runCurrent()
        until("the stories, after the questions answered") { desk.state.value.steps?.about?.screen == "stories" }
        until("the Chief's ideas") { desk.state.value.steps?.about?.ideas == listOf("Plant seeds", "Water on time") }
        assertEquals("users", desk.state.value.steps!!.about!!.who)
        desk.steps.addStory("Plant seeds")
        until("the story is in its group") { desk.state.value.steps?.about?.stories?.singleOrNull()?.items?.map { it.text } == listOf("Plant seeds") }
        assertEquals(listOf("Water on time"), desk.state.value.steps!!.about!!.ideas, "an idea written goes from the ideas")
        desk.steps.chooseWho()
        until("the chooser, the group the Chief finds missing first") { desk.state.value.steps?.about?.whoChips?.firstOrNull()?.text == "partners" }
        desk.steps.pickWho("partners")
        until("the partners' stories") { desk.state.value.steps?.about?.whoLabel == "partners" }
        desk.steps.storiesDone()
        until("the delivery date") { desk.state.value.steps?.about?.screen == "delivery" }
        until("the SWOT, started meanwhile") { g.fake.asked().any { it.path == "/company/swot" } }
        assertFalse(desk.state.value.steps!!.about!!.nextOn, "no date yet")
        assertEquals(listOf("month", "quarter", "year", ProjectDelivery.PICK, ProjectDelivery.NONE), desk.state.value.steps!!.about!!.delivery.map { it.key })
        desk.steps.deliver(ProjectDelivery.NONE)
        until("Indefinite") { desk.state.value.steps?.about?.delivery?.firstOrNull { it.on }?.key == ProjectDelivery.NONE }
        desk.steps.deliverOn("2027-03-04")
        until("a day of its own, on Pick a date") { desk.state.value.steps?.about?.delivery?.firstOrNull { it.on }?.day == "2027-03-04" }
        desk.steps.deliveryDone()
        until("the review") { desk.state.value.steps?.about?.screen == "review" }
        val rows = desk.state.value.steps!!.about!!.rows
        assertEquals(listOf("about:who", "about:today", "about:why", "about:signal", "about:test", "stories", "goal", "never", "time", "deliverBy"), rows.map { it.key })
        assertEquals("Who", rows[0].label)
        assertEquals("2027-03-04", rows.last().day, "the day, for the phone to write")
        assertTrue(desk.state.value.steps!!.about!!.swotShown)
        until("the Chief's chips for the review asked") { g.fake.asked().count { it.path == "/company/suggest" } == 3 }
        desk.steps.openRow("goal")
        until("its editor") { desk.state.value.steps?.about?.rows?.single { it.key == "goal" }?.open == true }
        desk.steps.rowWrite("goal", "Ten beds by May")
        until("saved") { desk.state.value.steps?.about?.rows?.single { it.key == "goal" }?.value == "Ten beds by May" }
        desk.steps.answerRow("about:why", "  I   love it ")
        until("an answer changed on the review") { desk.state.value.steps?.about?.rows?.single { it.key == "about:why" }?.value == "I love it" }
        desk.steps.buildTeam()
        until("the Team step") { desk.state.value.steps?.at == "team" }
    }

    @Test fun aSwotAnsweredLateKeepsWhatWasSavedMeanwhile() = runTest {
        val g = Garden()
        g.now = JsonObject(g.now + Api.JSON.parseToJsonElement("""{"about":[{"key":"who","answer":"Kids"},{"key":"today","answer":"By hand"},
            {"key":"why","answer":"I garden"},{"key":"signal","answer":"Ten beds"},{"key":"test","answer":"Ask","open":false}],
            "stories":[{"who":"users","items":[{"text":"Plant seeds"}]}]}""").jsonObject)
        val held = CompletableDeferred<Unit>()
        // The SWOT answered with the project as it was when asked, from before the date below was saved; botdot keeps it
        // from then on, so a save's answer after it has it too.
        g.swotted = {
            val then = g.now
            held.await()
            val swot = Api.JSON.parseToJsonElement(Garden.SWOT).jsonObject
            g.now = JsonObject(g.now + swot)
            JsonObject(then + swot)
        }
        val (_, desk) = desk(g.fake, features = steps, c = g.now.toString())
        runCurrent()
        until("the stories") { desk.state.value.steps?.about?.screen == "stories" }
        desk.steps.storiesDone()
        until("the SWOT asked, on the way to the delivery date") { g.fake.asked().any { it.path == "/company/swot" } }
        g.patchedToo = """{"name":"Garden 2"}"""
        desk.steps.deliverOn("2027-03-04")
        until("the date's save answered and taken, before the SWOT's answer") { desk.state.value.company?.name == "Garden 2" }
        held.complete(Unit)
        until("the SWOT") { desk.state.value.company?.swot != null }
        assertEquals("2027-03-04", desk.state.value.company?.deliverBy, "the date saved while the SWOT was written stays (#2383)")
    }

    @Test fun theTeamStepsCardsSwitchRoutinesSetAsksFirstAndConnectTheirApps() = runTest {
        val g = Garden()
        g.now = JsonObject(g.now + Api.JSON.parseToJsonElement("""{"about":[{"key":"who","answer":"Kids"}],"facts":2}""").jsonObject)
        val (_, desk) = desk(g.fake, features = steps, c = g.now.toString())
        runCurrent()
        desk.stepTo("team")
        until("the Chief's proposal, asked by itself") { desk.state.value.steps?.team?.cards?.size == 2 }
        until("the connected apps read") { g.fake.asked().any { it.path == "/connectors" } && desk.state.value.steps?.team?.cards?.first()?.connect?.isNotEmpty() == true }
        val t = desk.state.value.steps!!.team!!
        val ada = t.cards[0]
        assertEquals("Every morning", ada.routines)
        assertTrue(ada.routinesOn)
        assertEquals("rules", ada.asksFirst)
        assertEquals(listOf(SetupTag("Gmail", false), SetupTag("Notion", true)), ada.connects, "Notion is not connected")
        assertEquals(listOf(SetupOption("notion", "Connect Notion")), ada.connect)
        assertEquals(listOf(SetupGap(TeamReaches.LOGINS, "Seed shop", "Login for Seed shop")), ada.gaps)
        assertEquals("Week one", ada.previewLabel)
        assertEquals(null, t.cards[1].asksFirst, "a duplicate keeps its own")
        assertEquals(listOf("rules", "every", "never"), t.asks.map { it.key })
        assertEquals("2 facts", t.facts)
        assertEquals("Create 2 bots", desk.state.value.approve)
        assertEquals(listOf("About" to true, "Team" to true, "Start" to false), desk.state.value.bar.map { it.label to it.tappable }, "the bar: About and Team open their step")
        assertEquals(listOf(false, true, false), desk.state.value.bar.map { it.on })
        desk.steps.routines("a", false)
        until("Routines off") { desk.state.value.steps?.team?.cards?.first()?.routinesOn == false }
        desk.steps.asksFirst("a", "every")
        until("Asks first: every action") { desk.state.value.steps?.team?.cards?.first()?.asksFirst == "every" }
        val proposal = Api.JSON.parseToJsonElement(g.fake.asked().last { it.method == "PATCH" }.body).jsonObject.toString()
        assertTrue(proposal.contains("\"routinesOn\":false") && proposal.contains("\"asksFirst\":\"every\""), proposal)
        desk.steps.asksFirst("a", "sometimes")
        assertEquals("https://auth.example/notion", desk.steps.connect("notion"), "its sign-in, to open")
        assertTrue(desk.approve(desk.state.value.company?.creationReview), "Create 2 bots")
        assertTrue(g.fake.asked().any { it.method == "POST" && it.path == "/company/start" })
    }

    // ---------- what Android's own screens did, now for both phones (#2356) ----------

    @Test fun anOwnersBotAddedOnTheReviewJoinsAsItIsAndARefusalIsHandedToThePicker() = runTest {
        var refuse = true
        val fake = FakeBotdot { a ->
            when {
                a.method == "PATCH" && refuse -> 409 to """{"error":"This proposal is approved already."}"""
                a.method == "PATCH" -> 200 to JsonObject(Api.JSON.parseToJsonElement(proposed).jsonObject + Api.JSON.parseToJsonElement(
                    a.body.replace("\"existing\":true", "\"key\":\"c\",\"existing\":true")).jsonObject).toString()
                else -> 200 to "{}"
            }
        }
        val (store, desk) = desk(fake, features = talks + CompanySetup.EXISTING_FEATURE, c = proposed)
        val hat = Api.JSON.parseToJsonElement("""{"hat":"cap"}""")
        store.bots.set(listOf(Bot(id = "b8", name = "Otto", description = "Waters", color = "#378add", outfit = hat)))
        runCurrent()
        assertTrue(desk.state.value.joinable.isEmpty(), "not before the review")
        desk.review()
        until("the owner's bots offered") { desk.state.value.joinable.map { it.id } == listOf("b8") }
        assertEquals("This proposal is approved already.", runCatching { desk.join(listOf("b8")) }.exceptionOrNull()?.message, "for a picker that stays open")
        assertEquals(null, desk.state.value.notice, "the picker says it, not a notice too")
        assertFalse(desk.joinOrSay(listOf("b8")))
        until("said, for a picker that closed") { desk.state.value.notice == "This proposal is approved already." }
        refuse = false
        assertTrue(desk.joinOrSay(listOf("b8")))
        until("Otto is in the team") { desk.state.value.cards.lastOrNull()?.name == "Otto" }
        val otto = desk.state.value.cards.last()
        assertTrue(otto.existing)
        assertEquals("Waters", otto.description)
        assertEquals(hat, otto.outfit, "with what it wears")
        assertTrue(desk.state.value.joinable.isEmpty(), "and no longer offered")
        until("Approve is on again") { desk.state.value.approveOn }

        val (oldStore, old) = desk(fake, c = proposed)
        oldStore.bots.set(listOf(Bot(id = "b8", name = "Otto")))
        old.review()
        until("the review") { old.state.value.phase == SetupPhase.REVIEW }
        assertTrue(old.state.value.joinable.isEmpty(), "a botdot without it: Add a bot asks the Chief")
    }

    @Test fun approveSendsTheReviewTheScreenShowed() = runTest {
        val fake = FakeBotdot { a -> if (a.path == "/company/start") 409 to """{"error":"The proposal changed. Review it again."}""" else 200 to "{}" }
        val (store, desk) = desk(fake, c = proposed)
        runCurrent()
        desk.review()
        val shown = desk.state.value.company?.creationReview
        store.company.set(CompanyHeld(CompanySetup.of(proposed.replace("\"r1\"", "\"r2\""))))
        assertFalse(desk.approve(shown))
        assertEquals("""{"review":"r1"}""", fake.asked().single { it.path == "/company/start" }.body, "not the one that came under the tap")
    }

    @Test fun aRefusedCallReadsTheProjectAgain() = runTest {
        val fake = FakeBotdot { a ->
            when {
                a.path == "/company/proposal/undo" -> 409 to """{"error":"There is nothing to undo."}"""
                a.method == "GET" && a.path == "/company" -> 200 to """{"company":${proposed.replace("Checks prices", "Checks prices daily")}}"""
                a.path == "/version" -> 200 to """{"features":["${CompanySetup.FEATURE}","${CompanySetupDesk.CONVERSATION}"]}"""
                else -> 200 to "{}"
            }
        }
        val (store, desk) = desk(fake, c = proposed, reads = true)
        store.company.set(CompanyHeld(CompanySetup.of(proposed)))
        desk.undo()
        until("why") { desk.state.value.notice == "There is nothing to undo." }
        until("and what botdot has now") { desk.state.value.proposed.lastOrNull()?.description == "Checks prices daily" }
    }

    @Test fun aNameThatIsNotChangedSavesNothing() = runTest {
        val fake = FakeBotdot { 200 to proposed }
        val (_, desk) = desk(fake, c = proposed)
        runCurrent()
        desk.review()
        desk.rename("a", " Ada ")
        desk.rename("a", "  ")
        desk.rename("b", "Bob")
        until("the one changed saved") { fake.asked().any { it.method == "PATCH" } }
        assertTrue("Bob" in fake.asked().single { it.method == "PATCH" }.body, "one save, of the name that changed")
    }

    @Test fun aVaultThatCouldNotBeReadOpensNoListAndAnEmptyOneAnEmptyList() = runTest {
        var refuse = true
        val fake = FakeBotdot { a -> if (a.path == "/vault") { if (refuse) 423 to """{"error":"The Vault is locked."}""" else 200 to """[{"id":"k","name":"A key","kind":"ssh-key"}]""" } else 200 to "{}" }
        val (_, desk) = desk(fake, c = proposed)
        runCurrent()
        assertEquals(null, desk.steps.pickable(TeamReaches.LOGINS))
        until("why") { desk.state.value.notice == "The Vault is locked." }
        refuse = false
        assertEquals(emptyList(), desk.steps.pickable(TeamReaches.LOGINS), "read, with no login in it")
        assertEquals(listOf("k"), desk.steps.pickable(TeamReaches.SSH)?.map { it.id })
    }

    @Test fun aProjectLeftWhileTheChiefReadsItNeitherHoldsTheNextOnesReadNorShowsItsRefusalThere() = runTest {
        val held = CompletableDeferred<Unit>()
        val g = Garden()
        var reads = 0
        val fake = FakeBotdot { a ->
            if (a.path == "/company/read" && ++reads == 1) { held.await(); 502 to """{"error":"The Chief is busy."}""" }
            else if (a.path == "/company/read") 200 to """{"id":"p3","name":"Shed","phase":"setup","about":[{"key":"who","open":true}]}"""
            else 200 to g.now.toString()
        }
        val (store, desk) = desk(fake, features = steps, c = g.now.toString())
        until("the first project read") { fake.asked().count { it.path == "/company/read" } == 1 }
        store.company.set(CompanyHeld(CompanySetup.of("""{"id":"p3","name":"Shed","phase":"setup","start":"A shed"}""")))
        until("the next one read meanwhile") { desk.state.value.company?.id == "p3" && desk.state.value.steps?.about?.screen == "question" }
        held.complete(Unit)
        until("the first one's refusal said") { desk.state.value.notice == "The Chief is busy." }
        assertFalse(desk.steps.held.value.readFailed, "and not shown as the next one's")
    }

    @Test fun aProjectLeftForARunningOneIsAskedForAgainOnComingBack() = runTest {
        var reads = 0
        val g = Garden()
        val fake = FakeBotdot { a ->
            if (a.path == "/company/read") { if (++reads == 1) 502 to """{"error":"The Chief is busy."}""" else 200 to """{"id":"p2","name":"Garden","phase":"setup","about":[{"key":"who","open":true}]}""" }
            else 200 to g.now.toString()
        }
        val unread = """{"id":"p2","name":"Garden","phase":"setup","start":"A garden app"}"""
        val (store, desk) = desk(fake, features = steps, c = unread)
        until("the refusal") { desk.state.value.steps?.about?.readFailed == true }
        store.company.set(CompanyHeld(CompanySetup.of("""{"id":"p9","name":"Shop","phase":"running"}""")))
        until("the running one") { desk.state.value.phase == SetupPhase.RUNNING }
        until("nothing kept of the one left") { !desk.steps.held.value.readFailed }
        store.company.set(CompanyHeld(CompanySetup.of(unread)))
        until("read again by itself") { desk.state.value.steps?.about?.screen == "question" }
    }

    @Test fun theFirstStateIsTheProjectAlreadyHeldNotLoading() = runTest {
        val fake = FakeBotdot { 200 to proposed }
        val (store, _) = desk(fake, c = proposed)
        val again = CompanySetupDesk(store, fake.api, backgroundScope)
        assertEquals("Kitchen", again.state.value.company?.name, "a screen drawn again has its project from the first frame")
    }

    @Test fun anotherProjectStartsAtItsOwnStep() = runTest {
        val g = Garden()
        g.now = JsonObject(g.now + Api.JSON.parseToJsonElement("""{"about":[{"key":"who","answer":"Kids"}]}""").jsonObject)
        val (_, desk) = desk(g.fake, features = steps, c = g.now.toString())
        runCurrent()
        desk.stepTo("team")
        until("Team") { desk.state.value.steps?.at == "team" }
        desk.startOver()
        until("About") { desk.state.value.steps?.at == "about" }
    }

    @Test fun anOngoingProjectsReviewGoesBackPastTheDeliveryDateItHasNot() = runTest {
        // #925: an ongoing project has no delivery date. Android's header went back to that screen all the same.
        val g = Garden()
        g.now = JsonObject(g.now + Api.JSON.parseToJsonElement("""{"ongoing":true,"swot":{"strengths":["Fresh"]},"about":[{"key":"who","answer":"Kids"}],
            "suggestions":{"goal":[],"never":[],"time":[]}}""").jsonObject)
        val (_, desk) = desk(g.fake, features = steps, c = g.now.toString())
        until("the review") { desk.state.value.steps?.about?.screen == "review" }
        assertTrue(desk.state.value.steps!!.about!!.back)
        desk.steps.back()
        until("the stories") { desk.state.value.steps?.about?.screen == "stories" }
    }

    @Test fun aProjectReadUnderItsNameSaysSoForWhatTheOwnerTypedToShowToo() = runTest {
        val fake = FakeBotdot { CompletableDeferred<Unit>().await(); 200 to "{}" }
        val (store, desk) = desk(fake, features = steps, c = """{"id":"p2","name":"Garden","phase":"setup","start":"A garden app"}""")
        until("reading") { desk.state.value.steps?.about?.screen == "reading" }
        assertTrue(desk.state.value.steps!!.about!!.named)
        store.company.set(CompanyHeld(CompanySetup.of("""{"id":"p2","phase":"setup","start":"A garden app"}""")))
        until("no name yet: what was typed is its title") { desk.state.value.steps?.about?.let { !it.named && it.title == "A garden app" } == true }
    }

    // ---------- a read or a save that comes late ----------

    /** One project in setup as botdot keeps it: what it answers a save or a read with, each held while [hold] says so. */
    private class Shed(start: String) {
        var now = Api.JSON.parseToJsonElement(start).jsonObject
        val saved = mutableListOf<JsonObject>()
        var hold: suspend (Asked) -> Unit = {}
        /** The words a request is refused with, else null. */
        var refuse: (Asked) -> String? = { null }
        fun with(more: String) = JsonObject(now + Api.JSON.parseToJsonElement(more).jsonObject).also { now = it }
        val fake = FakeBotdot { a ->
            // A read's answer is from when it was asked, however late it comes; a change is made as it is answered. A bot
            // that joins is given its key.
            val then = now
            hold(a)
            val words = refuse(a)
            when {
                words != null -> 409 to """{"error":"$words"}"""
                a.path == "/version" -> 200 to """{"features":["${CompanySetup.FEATURE}","${CompanySetup.DELIVERY}"]}"""
                a.method == "GET" && a.path == "/company" -> 200 to """{"company":$then}"""
                a.method == "PATCH" && a.path == "/company" -> { saved += Api.JSON.parseToJsonElement(a.body).jsonObject; 200 to with(if ("\"key\":\"c\"" in a.body) a.body else a.body.replace("\"existing\":true", "\"key\":\"c\",\"existing\":true")).toString() }
                a.path == "/company/read" -> 200 to with("""{"about":[{"key":"who","chips":["Kids"],"open":true}]}""").toString()
                a.path == "/company/swot" -> 200 to with(Garden.SWOT).toString()
                a.path == "/company/start" -> 200 to with("""{"phase":"running"}""").toString()
                a.path == "/company/stories/suggest" -> 200 to """{"stories":[],"group":""}"""
                a.path.startsWith("/company") -> 200 to now.toString()
                else -> 200 to "{}"
            }
        }
    }
    private val unread = """{"id":"p2","name":"Garden","kind":"idea","phase":"setup","start":"A garden app"}"""
    /** All five questions answered: it stands at the stories. */
    private val answered = """{"id":"p2","name":"Garden","kind":"idea","phase":"setup","start":"A garden app","about":[{"key":"who","answer":"Kids"},{"key":"today","answer":"By hand"},
        {"key":"why","answer":"I garden"},{"key":"signal","answer":"Ten beds"},{"key":"test","answer":"Ask"}]}"""
    private val asked = """{"id":"p2","name":"Garden","kind":"idea","phase":"setup","start":"A garden app","about":[{"key":"who","chips":["Kids"],"open":true},{"key":"today","open":true}]}"""
    private val team = """{"id":"p2","name":"Garden","kind":"idea","phase":"setup","start":"A garden app","about":[{"key":"who","answer":"Kids"}],
        "proposal":[{"key":"a","name":"Ada","routines":"Daily"},{"key":"b","name":"Bo"}]}"""
    private fun texts(c: JsonObject) = CompanySetup.of(JsonObject(Api.JSON.parseToJsonElement(unread).jsonObject + c).toString()).stories.flatMap { g -> g.items.map { it.text } }
    private fun texts(d: CompanySetupDesk) = d.state.value.steps?.about?.stories.orEmpty().flatMap { g -> g.items.map { it.text } }

    @Test fun aProjectAskedForBeforeTheChiefReadItDoesNotPutTheUnreadOneBack() = runTest {
        // The setup opens: the project is read again just as the Chief starts, and that older answer comes last.
        val b = Shed(unread)
        val reading = CompletableDeferred<Unit>()
        val late = CompletableDeferred<Unit>()
        var gets = 0
        b.hold = { a -> if (a.path == "/company/read") reading.await() else if (a.method == "GET" && a.path == "/company" && ++gets == 1) late.await() }
        val (store, desk) = desk(b.fake, features = steps, c = unread, reads = true)
        until("the Chief asked to read it") { b.fake.asked().any { it.path == "/company/read" } }
        val again = async { store.company.refresh() }
        until("the project asked for too") { gets == 1 }
        reading.complete(Unit)
        until("the first question") { desk.state.value.steps?.about?.screen == "question" }
        late.complete(Unit)
        again.await()
        runCurrent()
        assertEquals("question", desk.state.value.steps?.about?.screen, "the project from before the read does not take it back")
        until("the project read again, as the late answer was dropped") { gets == 2 }
        assertEquals(1, b.fake.asked().count { it.path == "/company/read" }, "the Chief read it once")
    }

    @Test fun anUnreadProjectDrawnOverTheReadAsItEndsIsReadAgainNotLeftWaiting() = runTest {
        // The feed is a little late: the project from before the read is drawn right over its answer, so what is drawn
        // is as before the read, and only the read's end says that something is to be asked.
        val b = Shed(unread)
        val (store, desk) = desk(b.fake, features = steps, c = unread)
        var over = false
        backgroundScope.launch(Dispatchers.Unconfined) {
            store.company.value.collect { h -> if (!over && h?.company?.about?.isNotEmpty() == true) { over = true; store.company.set(CompanyHeld(CompanySetup.of(unread))) } }
        }
        until("the first question all the same") { over && desk.state.value.steps?.about?.screen == "question" }
    }

    @Test fun quickAnswersReachBotdotInTheOrderTheyWereGivenAndStayDrawn() = runTest {
        val b = Shed(answered)
        val gates = List(3) { CompletableDeferred<Unit>() }
        var patches = 0
        b.hold = { a -> if (a.method == "PATCH") gates[patches++].await() }
        val (store, desk) = desk(b.fake, features = steps, c = answered)
        until("the stories") { desk.state.value.steps?.about?.screen == "stories" }
        desk.steps.addStory("Plant")
        desk.steps.addStory("Water")
        desk.steps.addStory("Harvest")
        until("all drawn at once") { texts(desk) == listOf("Plant", "Water", "Harvest") }
        // The later ones answered first where they were sent: nothing holds them back but the first.
        gates[1].complete(Unit)
        gates[2].complete(Unit)
        until("the first one sent") { patches >= 1 }
        // The feed says what botdot has meanwhile, without them.
        store.handle(FeedEvent("1", CompanySetup.FEATURE, JsonObject(mapOf("company" to b.now))))
        runCurrent()
        assertEquals(listOf("Plant", "Water", "Harvest"), texts(desk), "the feed does not undo what is on its way")
        val shown = mutableListOf<List<String>>()
        backgroundScope.launch(Dispatchers.Unconfined) { store.company.value.collect { h -> shown += h?.company?.stories.orEmpty().flatMap { g -> g.items.map { it.text } } } }
        gates[0].complete(Unit)
        until("all saved") { b.saved.size == 3 && store.saves.counts.value.isEmpty() }
        assertEquals(listOf(listOf("Plant"), listOf("Plant", "Water"), listOf("Plant", "Water", "Harvest")), b.saved.map(::texts), "in the order they were given")
        assertEquals(listOf("Plant", "Water", "Harvest"), texts(b.now), "botdot has the last answer")
        assertTrue(shown.all { it == listOf("Plant", "Water", "Harvest") }, "no answer to an earlier one took a later one off the screen: $shown")
    }

    @Test fun aSaveAnsweredBeforeItsWordGotAroundStillBringsTheNextQuestionsChips() = runTest {
        // On a busy phone any of the coroutines woken by the tap can come last, after botdot has answered the save.
        var delayed = 0
        for (nth in 0 until 12) {
            val b = Shed(asked)
            val late = OneLate(coroutineContext[ContinuationInterceptor] as CoroutineDispatcher, nth)
            val (store, desk) = desk(b.fake, features = steps, c = asked, scope = CoroutineScope(backgroundScope.coroutineContext + late))
            until("the first question and its chips") { desk.state.value.steps?.about?.let { it.screen == "question" && !it.chipsWaiting } == true }
            runCurrent()
            late.on = true
            desk.steps.pick("Kids")
            desk.steps.next()
            late.on = false
            if (late.held) delayed++
            until("saved") { b.saved.size == 1 && store.saves.counts.value.isEmpty() || late.held }
            repeat(20) { runCurrent(); withContext(Dispatchers.Default) { delay(5) } }
            late.letGo()
            until("the next question's chips, with wake-up $nth late") { b.fake.asked().any { it.path == "/company/suggest" && "today" in it.body } }
        }
        assertTrue(delayed > 2, "some were held: $delayed")
    }

    @Test fun aBotRenamedWhileTheChiefChangesTheTeamKeepsItsName() = runTest {
        val b = Shed(team)
        val chief = CompletableDeferred<Unit>()
        b.hold = { a -> if (a.path == "/company/proposal/chat") { chief.await(); b.with("""{"proposal":[{"key":"a","name":"Ada"},{"key":"c","name":"Cy"}]}""") } }
        val (store, desk) = desk(b.fake, features = steps, c = team)
        until("the project") { desk.state.value.company?.id == "p2" }
        val change = async { desk.changeTeam("Bo out, a cook in") }
        until("the Chief asked") { b.fake.asked().any { it.path == "/company/proposal/chat" } }
        desk.rename("a", "Eve")
        until("drawn at once") { desk.state.value.company?.proposed()?.first()?.name == "Eve" }
        chief.complete(Unit)
        assertTrue(change.await())
        until("saved after it") { b.saved.size == 1 && store.saves.counts.value.isEmpty() }
        assertEquals(listOf("Eve", "Cy"), CompanySetup.of(b.now.toString()).proposed()?.map { it.name })
        assertEquals(listOf("Eve", "Cy"), desk.state.value.company?.proposed()?.map { it.name })
    }

    @Test fun aTeamAskedForIsMadeWhenItsScreenIsLeftWhileAnEditIsSaved() = runTest {
        val b = Shed(team)
        val gate = CompletableDeferred<Unit>()
        b.hold = { a -> if (a.method == "PATCH") gate.await() }
        val screen = CoroutineScope(backgroundScope.coroutineContext + Job(backgroundScope.coroutineContext[Job]))
        val (_, desk) = desk(b.fake, features = steps, c = team, scope = screen)
        until("the project") { desk.state.value.company?.id == "p2" }
        desk.rename("a", "Eve")
        screen.launch { desk.approve(null) }
        until("the edit sent") { b.fake.asked().any { it.method == "PATCH" } }
        screen.cancel()
        gate.complete(Unit)
        until("the team made all the same") { b.fake.asked().any { it.path == "/company/start" } }
    }

    @Test fun aTeamRefusedAfterAnotherProjectIsOpenedLeavesThatOnesStep() = runTest {
        val b = Shed(team)
        val gate = CompletableDeferred<Unit>()
        b.hold = { a -> if (a.path == "/company/start") gate.await() }
        b.refuse = { a -> if (a.path == "/company/start") "No room for more bots." else null }
        val (store, desk) = desk(b.fake, features = steps, c = team)
        until("the project") { desk.state.value.company?.id == "p2" }
        val made = async { desk.approve(null) }
        until("the team asked for") { b.fake.asked().any { it.path == "/company/start" } }
        store.company.set(CompanyHeld(CompanySetup.of(team.replace("p2", "p3"))))
        until("the other project") { desk.state.value.company?.id == "p3" }
        desk.stepTo("team")
        gate.complete(Unit)
        assertFalse(made.await())
        until("why, and still at its own Team") { desk.state.value.let { it.notice == "No room for more bots." && it.steps?.at == "team" } }
    }

    @Test fun aRefusedSaveSaysWhyAndTheOnesAfterItAreSaved() = runTest {
        val b = Shed(answered)
        val gate = CompletableDeferred<Unit>()
        b.hold = { a -> if (a.method == "PATCH" && "Plant" in a.body) gate.await() }
        b.refuse = { a -> if (a.method == "PATCH" && "Plant" in a.body) "That story is too long." else null }
        val (_, desk) = desk(b.fake, features = steps, c = answered, reads = true)
        until("the stories") { desk.state.value.steps?.about?.screen == "stories" }
        desk.steps.addStory("Plant")
        desk.steps.addStory("Water")
        gate.complete(Unit)
        until("why") { desk.state.value.notice == "That story is too long." }
        until("the one after it saved") { texts(b.now) == listOf("Water") }
        until("and shown, without the refused one") { texts(desk) == listOf("Water") }
    }

    @Test fun aSaveMadeIsSentWhenItsScreenAndItsProjectAreLeft() = runTest {
        val b = Shed(answered)
        val gate = CompletableDeferred<Unit>()
        b.hold = { a -> if (a.method == "PATCH") gate.await() }
        val (store, _) = desk(b.fake, features = steps + CompanySetup.MANY)
        store.tookProject(CompanySetup.of(answered))
        store.tookProject(CompanySetup.of("""{"id":"p3","name":"Shed","phase":"running"}"""))
        store.showProject("p2")
        val screen = CoroutineScope(backgroundScope.coroutineContext + Job())
        val desk = CompanySetupDesk(store, b.fake.api, screen)
        until("the stories") { desk.state.value.steps?.about?.screen == "stories" }
        desk.steps.addStory("Plant")
        desk.steps.addStory("Water")
        store.showProject("p3")
        screen.cancel()
        gate.complete(Unit)
        until("both saved") { texts(b.now) == listOf("Plant", "Water") }
        assertEquals(listOf("project=p2", "project=p2"), b.fake.asked().filter { it.method == "PATCH" }.map { it.query }, "of the project they were made in")
        assertEquals("p3", store.company.value.value?.company?.id, "and the one shown stays")
        until("kept in the list of projects") { store.projectList.value.single { it.id == "p2" }.stories.flatMap { it.items }.size == 2 }
    }

    @Test fun anEditMadeWhileABotJoinsKeepsTheBot() = runTest {
        val b = Shed(proposed)
        val gate = CompletableDeferred<Unit>()
        b.hold = { a -> if (a.method == "PATCH" && "Bobby" !in a.body) gate.await() }
        val (store, desk) = desk(b.fake, features = talks + CompanySetup.EXISTING_FEATURE, c = proposed)
        store.bots.set(listOf(Bot(id = "b8", name = "Otto")))
        desk.review()
        until("the review") { desk.state.value.joinable.size == 1 }
        val join = async { runCatching { desk.join(listOf("b8")) } }
        until("the join sent") { b.fake.asked().any { it.method == "PATCH" } }
        desk.rename("b", "Bobby")
        gate.complete(Unit)
        until("both saved") { b.saved.size == 2 }
        join.await()
        assertTrue("b8" in b.now.toString() && "Bobby" in b.now.toString(), b.now.toString())
    }

    @Test fun theTeamIsMadeOnceItsEditsAreSavedAndNotWhenOneWasRefused() = runTest {
        val b = Shed(team)
        val gate = CompletableDeferred<Unit>()
        b.hold = { a -> if (a.method == "PATCH") gate.await() }
        b.refuse = { a -> if (a.method == "PATCH") "botdot is updating." else null }
        val (_, desk) = desk(b.fake, features = steps, c = team)
        desk.stepTo("team")
        until("Team") { desk.state.value.steps?.team?.cards?.size == 2 }
        desk.steps.asksFirst("a", "every")
        val made = async { desk.approve(null) }
        until("the edit sent") { b.fake.asked().any { it.method == "PATCH" } }
        gate.complete(Unit)
        assertFalse(made.await(), "not made without what the card showed")
        until("why, back on the team") { desk.state.value.notice == "botdot is updating." && desk.state.value.steps?.at == "team" }
        assertTrue(b.fake.asked().none { it.path == "/company/start" })
        b.refuse = { null }
        desk.steps.asksFirst("a", "every")
        assertTrue(desk.approve(null))
        val asked = b.fake.asked()
        assertTrue(asked.indexOfLast { it.method == "PATCH" } < asked.indexOfFirst { it.path == "/company/start" }, "the edit saved first")
        assertTrue("every" in b.now.toString())
    }

    @Test fun theSwotIsWrittenFromTheLastAnswerToo() = runTest {
        // Without stories the last answer itself starts the SWOT, which is written once.
        val one = answered.replace(""""answer":"Ask"}""", """"open":true}""").dropLast(1) + ""","screens":[{"screen":"question","key":"test"},{"screen":"review","swot":true}]}"""
        val b = Shed(one)
        val gate = CompletableDeferred<Unit>()
        var answeredThen = false
        b.hold = { a -> if (a.method == "PATCH") gate.await(); if (a.path == "/company/swot") answeredThen = "Ten people" in b.now.toString() }
        val (_, desk) = desk(b.fake, features = steps, c = one)
        until("the question") { desk.state.value.steps?.about?.screen == "question" }
        desk.steps.write("Ten people")
        desk.steps.next()
        until("the answer sent") { b.fake.asked().any { it.method == "PATCH" } }
        gate.complete(Unit)
        until("the SWOT") { desk.state.value.company?.swot != null }
        assertTrue(answeredThen, "botdot had the last answer when the SWOT was asked for")
    }

    // ---------- an ongoing project, Skip on the date, another project (#2579) ----------

    @Test fun anOngoingProjectNeverOpensOnTheDeliveryDateAndItsReviewIsTheLastTick() = runTest {
        val ongoing = answered.dropLast(1) + ""","ongoing":true,"screens":[{"screen":"question","key":"who"},{"screen":"review","swot":true}]}"""
        val b = Shed(ongoing)
        val (_, desk) = desk(b.fake, features = steps, c = ongoing)
        until("a screen") { desk.state.value.steps?.about != null }
        val a = desk.state.value.steps!!.about!!
        assertEquals("review", a.screen, "not the delivery date it does not have (#925)")
        assertEquals(2, a.ticks)
        assertEquals(1, a.tick, "the review's tick is lit")
    }

    @Test fun skipOnTheDeliveryDateClearsTheOnePickedAndNextKeepsIt() = runTest {
        val b = Shed(answered)
        val (_, desk) = desk(b.fake, features = steps, c = answered)
        until("the stories") { desk.state.value.steps?.about?.screen == "stories" }
        desk.steps.storiesDone()
        desk.steps.deliverOn("2027-03-04")
        desk.steps.deliveryDone()
        until("the review, with the date") { desk.state.value.steps?.about?.rows?.lastOrNull()?.day == "2027-03-04" }
        desk.steps.back()
        until("the date again") { desk.state.value.steps?.about?.screen == "delivery" }
        desk.steps.skipDelivery()
        until("the review, without it") { desk.state.value.steps?.about?.let { it.screen == "review" && it.rows.last().day == null } == true }
        until("saved") { "\"deliverBy\":\"\"" in b.now.toString() }
        val saves = b.saved.size
        desk.steps.back()
        desk.steps.skipDelivery()
        until("the review") { desk.state.value.steps?.about?.screen == "review" }
        assertEquals(saves, b.saved.size, "none set: nothing to clear")
    }

    @Test fun anotherProjectShownOpensAtItsOwnStepAndIsAskedNothingForTheLastOnes() = runTest {
        val b = Shed(team)
        val (store, desk) = desk(b.fake, features = steps, c = team)
        desk.stepTo("team")
        until("Team") { desk.state.value.steps?.at == "team" }
        store.company.set(CompanyHeld(CompanySetup.of(answered.replace("p2", "p3"))))
        until("the other one, at About") { desk.state.value.company?.id == "p3" && desk.state.value.steps?.at == "about" }
        store.company.set(CompanyHeld(CompanySetup.of(team)))
        until("the first again, where it stands") { desk.state.value.company?.id == "p2" && desk.state.value.steps?.at == "about" }
        assertTrue(b.fake.asked().none { it.path == "/company/proposal" }, "no team proposed for a project at About")
    }

    @Test fun theDeliveryPresetsAreDaysFromToday() {
        val today = kotlinx.datetime.LocalDate(2026, 10, 30)
        assertEquals(kotlinx.datetime.LocalDate(2026, 11, 30), ProjectDelivery.presetDay("month", today))
        assertEquals(kotlinx.datetime.LocalDate(2027, 1, 30), ProjectDelivery.presetDay("quarter", today))
        assertEquals(kotlinx.datetime.LocalDate(2026, 12, 31), ProjectDelivery.presetDay("year", today))
        assertEquals(kotlinx.datetime.LocalDate(2026, 2, 28), ProjectDelivery.presetDay("month", kotlinx.datetime.LocalDate(2026, 1, 31)))
        assertEquals("month", ProjectDelivery.presetOf("2026-11-30", today))
        assertEquals("year", ProjectDelivery.presetOf("2026-12-31", today))
        assertEquals(null, ProjectDelivery.presetOf("2026-12-01", today))
        assertEquals(null, ProjectDelivery.presetOf(ProjectDelivery.NONE, today))
        assertEquals(null, ProjectDelivery.presetOf("", today))
        assertEquals("2026-11-30", ProjectDelivery.tapped("", "month", today))
        assertEquals("", ProjectDelivery.tapped("2026-11-30", "month", today), "the chip on, tapped off")
        assertEquals(ProjectDelivery.NONE, ProjectDelivery.tapped("2026-11-30", ProjectDelivery.NONE, today))
        assertEquals("", ProjectDelivery.tapped(ProjectDelivery.NONE, ProjectDelivery.NONE, today))
        val other = ProjectDelivery.chips("2026-12-01", today)
        assertEquals("2026-12-01", other.single { it.on }.day, "another day shows on Pick a date")
        fun opens(deliverBy: String) = ProjectDelivery.chips(deliverBy, today).single { it.key == ProjectDelivery.PICK }.opens
        assertEquals("2026-12-01", opens("2026-12-01"), "the calendar opens on the day set")
        assertEquals("2026-11-30", opens("2026-11-30"), "a preset's day too")
        assertEquals(null, opens(ProjectDelivery.NONE), "none set: today")
    }
}
