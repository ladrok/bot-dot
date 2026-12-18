package dev.botdot.app.markdown

import dev.botdot.app.data.BotNames
import dev.botdot.app.data.Mentions
import dev.botdot.app.data.fixture
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.double
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** What a reply adds to its Markdown in a chat, read alike on both phones (#2409): Android's ui/Markdown.kt and the iOS app's MarkdownView. */
class ReplyExtrasTest {
    private val products = Json.parseToJsonElement(fixture("productsCases")).jsonObject
    private fun JsonObject.s(k: String) = getValue(k).jsonPrimitive.content
    private fun product(o: JsonObject) = Product(
        o.s("name"), o.s("url"), o.s("image"), o.s("price"), o.s("was"), o.getValue("off").jsonPrimitive.int, o.s("store"),
        o.getValue("rating").let { if (it is JsonNull) null else it.jsonPrimitive.double },
        o.getValue("reviews").let { if (it is JsonNull) null else it.jsonPrimitive.int },
        o.s("arrives"), o.s("why"),
    )

    @Test fun everyProductsCaseOfTheSharedFixtureIsReadIntoItsProductsOrStaysCode() {
        val cases = products.getValue("cases").jsonArray.map { it.jsonObject }
        assertTrue(cases.size >= 10)
        for (c in cases) {
            val want = c.getValue("products").let { if (it is JsonNull) null else it.jsonArray.map { p -> product(p.jsonObject) } }
            assertEquals(want, Products.parse(c.s("source")), c.s("name"))
        }
    }

    @Test fun aPriceIsReadIntoItsNumberWhateverItsSeparators() {
        for (a in products.getValue("amounts").jsonArray) {
            val (text, n) = a.jsonArray
            val got = Products.amount(text.jsonPrimitive.content)
            if (n is JsonNull) assertTrue(got.isNaN(), text.toString()) else assertEquals(n.jsonPrimitive.double, got, 0.0, text.toString())
        }
    }

    @Test fun onlyAProductsFenceThatCanBeReadIsCards() {
        val blocks = parseBlocks("Four fit.\n\n```products\n[{\"name\":\"A\",\"rating\":4.56,\"reviews\":2140,\"store\":\"amazon.de\"}]\n```\n\n```products\n[]\n```")
        val cards = Products.of(blocks[1])!!
        assertEquals("A", cards.single().name)
        assertNull(Products.of(blocks[2]))
        assertNull(Products.of(blocks[0]))
        assertEquals("4.6", Products.ratingText(cards.single().rating!!))
        assertEquals("5.0", Products.ratingText(5.0))
        assertEquals(listOf("2140 reviews", "amazon.de"), Products.facts(cards.single(), arrives = true))
    }

    @Test fun everySiteOfTheSharedFixture() {
        val hosts = Json.parseToJsonElement(fixture("siteHosts")).jsonObject.getValue("cases").jsonArray.map { it.jsonArray }
        for ((url, host) in hosts) assertEquals(host.jsonPrimitive.contentOrNull, siteHostOf(url.jsonPrimitive.content), url.jsonPrimitive.content)
    }

    @Test fun onlyAWebLinkHasASiteIconBeforeIt() {
        val runs = inlineRuns("See news.example.com/a, [a box](https://127.0.0.1/x), ~/notes.md and Mail.", bold = false, italic = false, strike = false, paths = true, bots = listOf(BotNames.Bot("m", "Mail")))
        assertEquals(listOf("news.example.com", ""), runs.mapNotNull { siteOf(it) })
        assertEquals("~/notes.md", runs.mapNotNull { it.link?.let(::filePathOf) }.single())
        val code = inlineRuns("Open `~/notes.md`, not `x = 1`", bold = false, italic = false, strike = false, paths = true, bots = emptyList())
        assertEquals(listOf("~/notes.md"), code.mapNotNull { it.link?.let(::filePathOf) })
        assertTrue(code.first { it.link != null }.code)
    }

    @Test fun aBotsNameIsALinkToItsChatOutsideCodeAndAddresses() {
        val bots = listOf(BotNames.Bot("qa", "QA Tester"), BotNames.Bot(Mentions.CHIEF, "Alfred"))
        val runs = inlineRuns("Ask **QA Tester** or Alfred, not `QA Tester`", bold = false, italic = false, strike = false, paths = false, bots = bots)
        assertEquals(listOf("qa", Mentions.CHIEF), runs.mapNotNull { it.link?.let(::botOf) })
        assertTrue(runs.first { it.link == BOT_LINK + "qa" }.bold)
        assertEquals(emptyList(), inlineRuns("Ask QA Tester", bold = false, italic = false, strike = false, paths = false, bots = emptyList()).mapNotNull { it.link })
        assertNull(botOf("https://qa.example"))
    }

    @Test fun aColumnOfNumbersLinesUpOnTheRight() {
        val rows = listOf(listOf("Name", "Price", "Note"), listOf("A", "1 299,50", "x"), listOf("B", "", "12"), listOf("C", "−3%", ""))
        assertEquals(listOf(false, true, false), numericColumns(rows).toList())
        assertEquals(listOf(false), numericColumns(listOf(listOf("Only"))).toList())
    }

    @Test fun aDiagramHasItsWebLinkAndEveryCodeBlockItsCopy() {
        val (diagram, code, para) = parseBlocks("```mermaid\ngraph LR\n```\n\n```\nx\n```\n\nText")
        val web = chatOnWeb("https://box.example/", "group", "g3")
        assertEquals("https://box.example/#group/g3", web)
        assertEquals(web, webLinkUnder(diagram, web))
        assertNull(webLinkUnder(code, web))
        assertNull(webLinkUnder(diagram, null))
        assertEquals(listOf("graph LR", "x", null), listOf(copyTextOf(diagram), copyTextOf(code), copyTextOf(para)))
    }

    @Test fun theSearchedWordsAreMarkedWhereAWordStartsWithThem() {
        assertEquals(emptyList(), SearchWords.of("a"))
        val terms = SearchWords.of("Inv, inv  Ładny")
        assertEquals(listOf("inv", "ładny"), terms)
        val text = "Invoices: reinvent ŁADNY"
        assertEquals(listOf("Invoices", "ŁADNY"), SearchWords.find(text, terms).map { text.substring(it.start, it.end) })
        assertEquals(emptyList(), SearchWords.find(text, emptyList()))
    }
}
