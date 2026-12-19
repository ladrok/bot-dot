package dev.botdot.app.data

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlin.test.assertEquals
import kotlin.test.Test
import kotlin.test.assertTrue
import kotlinx.coroutines.test.runTest

/** Quote's rules, from the table every app is checked against (test/fixtures/quote-cases.json; see its "about"). */
class QuoteTest {
    @Serializable
    data class Block(val name: String, val selected: String, val quote: String)

    @Serializable
    data class Passage(val source: String, val text: String)

    @Serializable
    data class Message(val text: String, val refs: List<Passage>, val sent: String)

    @Serializable
    data class Table(val messages: List<Message>, val blocks: List<Block>, val about: JsonElement? = null)

    private val table: Table = Json { ignoreUnknownKeys = true }.decodeFromString(
        Table.serializer(),
        fixture("quoteCases"),
    )

    @Test fun blocks() {
        assertTrue(table.blocks.isNotEmpty())
        table.blocks.forEach { c -> assertEquals(c.quote, Quote.block(c.selected), c.name) }
    }

    @Test fun referencesSurviveADraftAndARetry() {
        table.messages.forEach { m ->
            val refs = m.refs.map { Quote.Ref(it.source, it.text) }
            assertEquals(m.sent, Quote.message(m.text, refs))
            assertEquals(Quote.Parts(m.text, refs), Quote.split(m.sent))
        }
        val draft = Quote.split(table.messages.first().sent)
        assertEquals("/check now\n\n> ↩ You\n> > 114", Quote.message(draft.text, draft.refs.drop(1)))
        assertTrue(Mentions.findFiles("Why?\n\n> ↩ Ops\n> @[botdot:a.md]").isEmpty())
        assertTrue(Quote.split("Why?\n\n> old text").refs.isEmpty())
    }

    @Test fun anUnchangedRetryKeepsItsKeyButChangingTheReplyDoesNot() = runTest {
        val box = Outbox()
        val keys = mutableListOf<String>()
        val sent = Quote.message("Why?", listOf(Quote.Ref("Ops", "Restart")))
        suspend fun fail(target: String) {
            box.send(sent, emptyList(), box = true, replyTo = target) { keys.add(it); error("Offline") }
            val back = Quote.split(box.take()!!.text)
            assertEquals("Why?", back.text)
            assertEquals("Restart", back.refs.single().text)
        }
        fail("r1")
        fail("r1")
        fail("r2")
        assertEquals(keys[0], keys[1])
        assertTrue(keys[1] != keys[2])
    }

    @Test fun aWaitingReplyKeepsItsTargetWhileTheChatIsRefreshed() {
        val q = Queued.list(Json.parseToJsonElement("""[{"id":"q","replyTo":"r"}]""")).single()
        val runs = listOf(Run(id = "r", botId = "ops", botName = "Ops", status = "running", prompt = "Check backup"))
        assertEquals(Quote.Ref("Ops", "Check backup"), Quote.reply(q.replyTo, runs))
        assertEquals(q, Queued.list(withWaiting(null, q)).single())
    }
}
