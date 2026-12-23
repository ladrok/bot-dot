package dev.botdot.app.ui

import androidx.activity.ComponentActivity
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isRoot
import androidx.compose.ui.test.isToggleable
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithContentDescription
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onLast
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTextReplacement
import dev.botdot.app.BotDotApp
import dev.botdot.app.data.Api
import java.io.File
import java.util.concurrent.CopyOnWriteArrayList
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import mockwebserver3.Dispatcher
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import mockwebserver3.RecordedRequest
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * The Company screen's About and Team steps as the owner meets them (#2356): the real screen against a fake botdot, so
 * what they show and send stays the same whoever holds their rules. With SETUP_SHOTS set, each screen is drawn to that
 * folder.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], application = BotDotApp::class, qualifiers = "w411dp-h1900dp")
class CompanyStepsUiTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()
    private val app get() = rule.activity.application as BotDotApp
    private val server = MockWebServer()
    private data class Asked(val method: String, val path: String, val body: String)
    private val asked = CopyOnWriteArrayList<Asked>()
    /** Paths botdot refuses, each with its words. */
    private val refused = java.util.concurrent.ConcurrentHashMap<String, String>()
    /** The team before the Chief's change of it, which Undo gives back. */
    @Volatile private var before: JsonElement = JsonArray(emptyList())
    @Volatile private var now = json("""{"id":"p2","name":"Garden","kind":"idea","phase":"setup","start":"A garden app"}""")

    private fun json(s: String) = Api.JSON.parseToJsonElement(s).jsonObject
    /** [more] laid over the project; as botdot does, a bot of the proposal that came without a key is given one. */
    @Synchronized private fun with(more: String): String {
        val next = JsonObject(now + json(more))
        val keyed = (next["proposal"] as? JsonArray)?.mapIndexed { i, b -> b.jsonObject.let { if ("key" in it) it else JsonObject(it + ("key" to JsonPrimitive("k$i"))) } }
        now = if (keyed == null) next else JsonObject(next + ("proposal" to JsonArray(keyed)))
        return now.toString()
    }

    private val proposal = """"proposal":[
        {"key":"a","name":"Ada","description":"Plans beds","color":"#7f77dd","owns":["Beds"],"connects":["gmail","notion"],"routines":"Every morning","routinesOn":true,"asksFirst":"rules",
         "preview":"Drafted the beds","computer":true,"logins":[{"need":"Seed shop"}],"ssh":[{"need":"Shed","id":"k1","name":"shed key"}],
         "prompt":"Plan the week's beds","tools":["Read","Write"],"schedule":"Every day at 09:00"},
        {"key":"b","name":"Bo","from":"b9","color":"#1d9e75","routines":""}]"""

    @Before fun start() {
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                val path = request.url.encodedPath.removePrefix("/api")
                val body = request.body?.utf8().orEmpty()
                asked += Asked(request.method, path, body)
                refused[path]?.let { return MockResponse.Builder().code(409).addHeader("Content-Type", "application/json").body("""{"error":"$it"}""").build() }
                val answer = synchronized(this@CompanyStepsUiTest) { when {
                    path == "/version" -> """{"features":["company","project-delivery","team-reaches","project-starter","project-conversation","setup-existing-bots"]}"""
                    path == "/bots" -> """[{"id":"b9","name":"Vera","description":"Buys seeds","color":"#e24b4a","outfit":{"hat":"cap"}},{"id":"b8","name":"Otto","description":"Waters","color":"#378add","outfit":{"hat":"cap"}}]"""
                    path == "/company" && request.method == "GET" -> """{"company":$now}"""
                    path == "/company" -> with(body)
                    path == "/company/read" -> with("""{"about":[{"key":"who","question":"Who?","chips":["Gardeners","Kids"],"open":true},{"key":"today","question":"Today?","chips":["By hand"],"open":true},
                        {"key":"why","open":true},{"key":"signal","open":true},{"key":"test","open":true}]}""")
                    path == "/company/suggest" -> now.toString()
                    path == "/company/stories/suggest" -> """{"stories":["Plant seeds","Water on time"],"group":"partners"}"""
                    path == "/company/swot" -> with("""{"swot":{"strengths":["Fresh"],"weaknesses":["Slow"],"opportunities":["Spring"],"threats":["Snails"],"firstTest":"Ask ten gardeners"}}""")
                    path == "/company/proposal" -> with("{$proposal}")
                    // The project, as botdot answers every change of it: an answer that is none is a refusal to the app, and it makes
                    // no team after a change that was refused (#2595).
                    path == "/company/proposal/duplicate" -> with("""{"proposal":${JsonArray(now.getValue("proposal").jsonArray + json("""{"name":"Otto (Garden)","from":"b8","color":"#378add","routines":""}"""))}}""")
                    path == "/company/proposal/undo" -> with("""{"proposal":$before,"teamChat":[{"who":"you","text":"Add a cook"},{"who":"chief","text":"Added."}],"canUndo":false}""")
                    path == "/company/proposal/chat" -> { before = now.getValue("proposal"); with("""{"teamChat":[{"who":"you","text":"Add a cook"},{"who":"chief","text":"Added.","undo":true}],"canUndo":true}""") }
                    path == "/company/start" -> now.toString()
                    path == "/connectors" -> """{"connections":[{"id":"x","toolkit":"gmail","status":"ACTIVE"}]}"""
                    path == "/connectors/connect" -> """{"noAuth":true}"""
                    path == "/vault" -> """[{"id":"v1","name":"Seeds login","kind":"login"},{"id":"v2","name":"A key","kind":"ssh-key"}]"""
                    else -> "{}"
                } }
                return MockResponse.Builder().addHeader("Content-Type", "application/json").body(answer).build()
            }
        }
        server.start()
    }

    @After fun stop() = server.close()

    private fun show(project: String = "{}") {
        with(project)
        rule.runOnIdle { @Suppress("UNCHECKED_CAST") (app.api as MutableStateFlow<Api?>).value = Api(server.url("/").toString().trimEnd('/'), app.session) }
        rule.setContent { BotDotTheme { CompanyScreen(app, wide = false) } }
    }

    private fun there(text: String) = rule.onAllNodesWithText(text).fetchSemanticsNodes().isNotEmpty()
    private fun see(text: String) = until(text) { there(text) }
    // The app's main thread runs while this waits, as on a phone: a save's answer is taken there (the Store's scope), and
    // a wait that asks only the fake botdot would leave it lying until the time is up.
    private fun until(what: String, done: () -> Boolean) = try { rule.waitUntil(20_000) { rule.waitForIdle(); done() } } catch (e: Throwable) { throw AssertionError("never: $what; asked $asked", e) }
    private fun tap(text: String) { see(text); rule.onAllNodesWithText(text).onFirst().performClick(); rule.waitForIdle() }
    private fun sent(path: String, method: String = "POST") = asked.filter { it.path == path && it.method == method }
    private fun patched(what: String, vararg parts: String) = until(what) { sent("/company", "PATCH").any { a -> parts.all { it in a.body } } }
    private fun field(label: String) = rule.onNode(hasSetTextAction() and SemanticsMatcher("labelled $label") { n -> n.config.getOrNull(androidx.compose.ui.semantics.SemanticsProperties.ContentDescription)?.contains(label) == true })
    private fun shot(name: String) {
        val dir = System.getenv("SETUP_SHOTS") ?: return
        rule.waitForIdle()
        val bitmap = rule.onAllNodes(isRoot()).onLast().captureToImage().asAndroidBitmap()
        File(dir).mkdirs()
        File(dir, "$name.png").outputStream().use { bitmap.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, it) }
    }

    @Test fun anIdeaIsReadThenAskedAQuestionAScreenAndReviewed() {
        show()
        see("Who is it for?"); see("Gardeners")
        assertEquals("the Chief read it by itself, once", 1, sent("/company/read").size)
        rule.onNodeWithText("Next").assertExists()
        shot("about-question")
        tap("Kids")
        tap("Write your own")
        field("Write your own").performTextInput("  Schools ")
        tap("Add")
        see("Schools")
        shot("about-question-picked")
        tap("Next")
        see("How is it done today?"); see("Kids")
        patched("the picks as one answer", "\"about\"", "Kids; Schools")
        until("the next question's chips asked") { sent("/company/suggest").any { "today" in it.body } }
        shot("about-second")
        rule.onNodeWithContentDescription("Back").performClick()
        see("Who is it for?")
        tap("Next"); see("How is it done today?")
        tap("Skip"); see("Why you?")
        tap("Skip"); see("What would show it works in 90 days?")
        tap("Skip"); see("What can you test this week?")
        assertTrue("no SWOT while questions are left", sent("/company/swot").isEmpty())
        tap("Skip")
        see("Plant seeds")
        shot("about-stories")
        tap("Plant seeds")
        see("Start")
        patched("a story", "\"stories\"", "Plant seeds")
        field("I want my users to…").performTextInput("Share beds")
        tap("Add"); see("Share beds")
        rule.onAllNodesWithText("users").onFirst().performClick()
        see("partners")
        shot("about-stories-who")
        tap("partners")
        until("the partners' ideas") { sent("/company/stories/suggest").any { "partners" in it.body } }
        tap("Next")
        see("When should it be delivered?")
        until("the SWOT, meanwhile") { sent("/company/swot").size == 1 }
        tap("Indefinite")
        patched("the date", "\"deliverBy\":\"none\"")
        shot("about-delivery")
        tap("Next")
        see("Build my team"); see("Ask ten gardeners"); see("Kids; Schools"); see("Users: Plant seeds · Share beds")
        shot("about-review")
        tap("Goal")
        tap("Write your own")
        field("Write your own").performTextInput("Ten beds by May")
        tap("Add")
        patched("the goal", "\"goal\":\"Ten beds by May\"")
        shot("about-review-goal")
        tap("Goal")
        tap("Why you")
        field("Why you?").performTextInput(" I  garden ")
        tap("Save")
        patched("an answer changed on the review", "I garden")
        see("I garden")
        tap("Build my team")
        see("Ada")
        assertEquals("the Chief proposed by itself, once", 1, sent("/company/proposal").size)
    }

    @Test fun aReadThatFailedOffersTryAgain() {
        refused["/company/read"] = "The Chief is busy."
        show()
        see("Try again")
        shot("about-read-failed")
        assertEquals("not again by itself", 1, sent("/company/read").size)
        refused.clear()
        tap("Try again")
        see("Who is it for?")
    }

    @Test fun aSitesReviewShowsWhatIsStillWanted() {
        show("""{"kind":"site","start":"garden.example","about":[{"key":"about","question":"About?","answer":"Beds for towns"},{"key":"serves","question":"Whom?","chips":["Towns"],"open":true}],
            "suggestions":{"goal":["Ten towns"],"never":["Pay"]}}""")
        see("What is your project about?"); see("Beds for towns")
        rule.onAllNodesWithContentDescription("Back").assertCountEquals(0)
        tap("Who do you serve?")
        see("Towns")
        shot("about-site")
        tap("Towns")
        patched("the answer", "\"answer\":\"Towns\"")
        tap("Asks before"); tap("Pay")
        patched("the rule", "\"never\":[\"Pay\"]")
    }

    @Test fun theTeamStepsCardsAreEditedAndTheTeamMade() {
        show("""{"about":[{"key":"who","answer":"Kids"}],"never":["Pay","Post"],"facts":2,"starter":{"goals":[{"key":"g1","name":"Beds","target":10,"on":true}],"cards":[{"key":"k1","ask":"Orders","on":true}]}}""")
        see("About"); tap("Team")
        see("Connect Notion"); see("Create 2 bots")
        shot("team")
        rule.onAllNodes(isToggleable()).onFirst().performClick()
        patched("Routines off", "\"routinesOn\":false")
        tap("Asks first"); tap("Every action")
        patched("Asks first", "\"asksFirst\":\"every\"")
        tap("Login for Seed shop"); see("Seeds login")
        assertTrue("only logins for a login", !there("A key"))
        tap("Seeds login")
        patched("the gap filled", "\"id\":\"v1\"")
        tap("Connect Notion")
        until("connected at once") { !there("Connect Notion") }
        rule.onAllNodesWithContentDescription("Rename").onFirst().performClick()
        field("Name").performTextReplacement("Ada Lovelace")
        tap("Save")
        patched("renamed", "Ada Lovelace")
        tap("Orders") // its words are no switch
        rule.onAllNodes(isToggleable()).onLast().performClick()
        patched("the card unticked", "\"starter\"", "\"ask\":\"Orders\",\"on\":false")
        tap("Add existing bot"); see("Otto"); see("Added")
        shot("team-existing")
        tap("Duplicate")
        until("a copy asked for") { sent("/company/proposal/duplicate").any { "b8" in it.body } }
        see("Otto (Garden)"); see("Create 3 bots")
        tap("Add a bot"); see("Add a bot that ")
        field("Change the team…").performTextReplacement(" Add a cook ")
        tap("Send")
        until("the Chief's change") { sent("/company/proposal/chat").any { it.body == """{"text":"Add a cook"}""" } }
        see("Undo"); shot("team-changed"); tap("Undo")
        until("undone") { sent("/company/proposal/undo").size == 1 }
        refused["/company/start"] = "The proposal changed."
        tap("Create 3 bots")
        until("refused: back on the team") { sent("/company/start").size == 1 && there("Create 3 bots") }
        assertTrue("the Chief's change is undone", !there("Undo") && there("Added."))
        tap("Back"); see("Skip")
    }

    @Test fun aTeamTheChiefCouldNotProposeOffersTryAgain() {
        refused["/company/proposal"] = "The Chief couldn't propose a team."
        show("""{"about":[{"key":"who","answer":"Kids"}]}""")
        tap("Team")
        see("The Chief couldn't propose a team."); see("Try again")
        shot("team-failed")
        refused.clear()
        tap("Try again")
        see("Create 2 bots")
        assertEquals(2, sent("/company/proposal").size)
    }

    @Test fun theReviewWithTheChiefShowsTheGrantTakesTheOwnersBotsAndApprovesWhatItShows() {
        show("""{"conversation":true,"creationSent":true,"chiefChat":"c1","firstStep":"Draft the beds","creationReview":"r1","creationZone":"UTC","facts":1,$proposal}""")
        tap("Review first step")
        see("Plan the week's beds"); see("Every day at 09:00 · UTC"); see("Approve first step"); see("Draft the beds")
        see("Connect Notion")
        shot("review")
        tap("Add a bot"); see("Otto"); see("New bot")
        shot("review-picker")
        tap("Otto")
        refused["/company"] = "This proposal is approved already."
        rule.onNode(hasText("Add") and hasClickAction()).performClick()
        see("This proposal is approved already.")
        refused.clear()
        rule.onNode(hasText("Add") and hasClickAction()).performClick()
        patched("Otto joins as it is", "\"existing\":true", "\"bot\":\"b8\"")
        until("the picker is gone") { !there("New bot") }
        see("Waters")
        shot("review-joined")
        tap("Approve first step")
        until("what was shown is approved") { sent("/company/start").any { it.body == """{"review":"r1"}""" } }
    }
}
