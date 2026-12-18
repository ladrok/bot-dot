package dev.botdot.app.answerview

import dev.botdot.app.data.Api
import dev.botdot.app.data.fixture
import io.ktor.client.engine.mock.MockEngine
import io.ktor.client.engine.mock.respond
import io.ktor.http.ContentType
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpStatusCode
import io.ktor.http.content.TextContent
import io.ktor.http.headersOf
import dev.botdot.app.data.TileTicks
import kotlinx.coroutines.async
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** Live numbers in answer views (#1630): which nodes bind, what is asked, how the server's answer is read (the same rules as the web page's, public/answer-view-draw.js). */
class AnswerViewLiveTest {
    private val views = assertNotNull(AnswerViews.of(fixture("uiCatalog")))

    private fun view(root: String): ViewNode = (views.validate("""{"alt":"A","root":$root}""") as ViewResult.Drawn).root

    private val tree = view("""{"type":"stack","children":[
        {"type":"text","text":"Hi"},
        {"type":"kpi","label":"Queue","value":"5","tile":"t_q","bind":"value"},
        {"type":"card","title":"C","children":[{"type":"table","columns":[{"label":"A","item":"name"}],"rows":[["x"]],"tile":"Queue","bind":"value.runs"}]},
        {"type":"kpi","label":"Plain","value":"1"},
        {"type":"progress","label":"P","value":50,"tile":"t_q"}]}""")

    @Test fun onlyTheDataComponentsThatNameATileBind() {
        assertEquals(listOf("0.1" to "kpi", "0.2.0" to "table"), AnswerViewLive.boundIn(tree).map { it.path to it.node.type })
    }

    @Test fun theBodyHoldsTheNodesAsTheyWereWrittenAndTheBotWhoseReplyItIs() {
        val nodes = AnswerViewLive.boundIn(tree).map { it.node }
        val body = AnswerViewLive.body("shopper", nodes)
        assertEquals("shopper", body.getValue("bot").jsonPrimitive.content)
        assertEquals(listOf("kpi", "table"), body.getValue("nodes").jsonArray.map { it.jsonObject.getValue("type").jsonPrimitive.content })
        assertTrue("bot" !in AnswerViewLive.body(null, nodes))
    }

    @Test fun theAnswerIsReadAgainByTheValidatorAndANullLeavesTheWrittenValues() {
        val asked = AnswerViewLive.boundIn(tree).map { it.node }
        val answer = """{"nodes":[{"type":"kpi","label":"Queue","value":"7","tile":"t_q","bind":"value","source":"Queue"},null],"tiles":["t_q"]}"""
        val got = AnswerViewLive.filled(views, asked, answer)
        assertEquals("7", got[0]!!.text("value"))
        assertEquals("Queue", got[0]!!.text("source"))
        assertNull(got[1])
        assertEquals(setOf("t_q"), AnswerViewLive.tiles(answer))
    }

    @Test fun whatTheTileSaidIsCutToTheCatalogsLengthsAndAWrongKindOfNodeIsNone() {
        val asked = AnswerViewLive.boundIn(tree).map { it.node }
        val long = "v".repeat(500)
        val got = AnswerViewLive.filled(views, asked, """{"nodes":[{"type":"kpi","label":"Queue","value":"$long","tile":"t_q"},{"type":"kpi","label":"X","value":"1"}],"tiles":[]}""")
        assertEquals(40, got[0]!!.text("value")!!.length)
        assertNull(got[1], "the table was asked for: a kpi is not it")
    }

    @Test fun anAnswerThatCantBeReadIsNoValuesAtAll() {
        val asked = AnswerViewLive.boundIn(tree).map { it.node }
        assertEquals(listOf(null, null), AnswerViewLive.filled(views, asked, "not json"))
        assertEquals(listOf(null, null), AnswerViewLive.filled(views, asked, """{"error":"nope"}"""))
        assertEquals(emptySet(), AnswerViewLive.tiles("""{"nodes":[]}"""))
    }

    private fun api(answer: (String) -> Pair<Int, String>, asked: MutableList<String> = mutableListOf()) = Api("https://botdot.test", MockEngine { req ->
        asked += "${req.method.value} ${req.url.encodedPath} ${(req.body as? TextContent)?.text.orEmpty()}"
        val (status, body) = answer(req.url.encodedPath)
        respond(body, HttpStatusCode.fromValue(status), headersOf(HttpHeaders.ContentType, ContentType.Application.Json.toString()))
    })

    @Test fun aBoundNodeIsAskedOfBotdotWithItsBotAndTheAnswerIsKeptForTheNextDraw() = runTest {
        val kpi = AnswerViewLive.boundIn(tree).first().node
        val asked = mutableListOf<String>()
        val a = api({ 200 to """{"nodes":[{"type":"kpi","label":"Queue","value":"9","tile":"t_q","bind":"value"}],"tiles":["t_q"]}""" }, asked)
        val key = AnswerViewLive.key("shopper", kpi)
        assertNull(AnswerLiveMemory.of(key))
        val got = assertNotNull(AnswerViewLive.ask(a, views, "shopper", kpi))
        assertEquals("9", got.node!!.text("value"))
        assertEquals(setOf("t_q"), got.tiles)
        assertTrue(asked.single().startsWith("POST /api/dashboard/live") && "\"bot\":\"shopper\"" in asked.single(), asked.single())
        assertEquals("9", AnswerLiveMemory.of(key)?.node?.text("value"), "kept: a chat drawn again shows it at once")
        assertTrue(AnswerViewLive.key(null, kpi) != key, "another bot's chat is another answer")
    }

    @Test fun aBotdotThatFailsLeavesTheWrittenValues() = runTest {
        val kpi = AnswerViewLive.boundIn(tree).first().node
        assertNull(AnswerViewLive.ask(api({ 500 to """{"error":"no"}""" }), views, "other", kpi))
        assertNull(AnswerLiveMemory.of(AnswerViewLive.key("other", kpi)))
    }

    @Test fun aChangeOfTheBoardOrOfATileItReadAsksAgainAndAnotherTileDoesNot() {
        val got = AnswerLiveMemory.Got(null, setOf("t_q"))
        assertTrue(AnswerViewLive.asksAgain(null, got), "the Board itself changed")
        assertTrue(AnswerViewLive.asksAgain("t_q", got))
        assertFalse(AnswerViewLive.asksAgain("t_other", got))
        assertFalse(AnswerViewLive.asksAgain("t_q", null), "no answer yet: it read no tile")
        assertTrue(AnswerViewLive.asksAgain(null, null))
    }

    @Test fun theMemoryKeepsTheNewestAnswersUpToItsCap() {
        repeat(AnswerLiveMemory.CAP + 5) { AnswerLiveMemory.put("cap-$it", AnswerLiveMemory.Got(null, emptySet())) }
        assertNull(AnswerLiveMemory.of("cap-0"))
        assertNotNull(AnswerLiveMemory.of("cap-${AnswerLiveMemory.CAP + 4}"))
    }

    @Test fun aWaitForAChangeEndsAtTheNextTickOfATileItReadOrOfTheBoard() = runTest {
        val ticks = TileTicks()
        val got = AnswerLiveMemory.Got(null, setOf("t_q"))
        ticks.tick("t_q") // before the wait: not a change it waits for
        val since = AnswerViewLive.ticked(ticks)
        val waiting = async { AnswerViewLive.changed(ticks, since, got) }
        runCurrent()
        ticks.tick("t_other")
        runCurrent()
        assertFalse(waiting.isCompleted, "another tile changed")
        ticks.tick("t_q")
        assertEquals(since + 2, waiting.await())
        val board = async { AnswerViewLive.changed(ticks, since + 2, got) }
        runCurrent()
        ticks.tick(null)
        assertEquals(since + 3, board.await(), "the Board itself changed")
        // Two changes before the wait looks: the one in between is unknown, so it asks again.
        ticks.tick("t_q")
        ticks.tick("t_other")
        assertEquals(since + 5, AnswerViewLive.changed(ticks, since + 3, got))
    }
}
