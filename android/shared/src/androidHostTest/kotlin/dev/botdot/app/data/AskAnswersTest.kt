package dev.botdot.app.data

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * What each answer of a card does (`answers`, with `ask-answers` in `features`; docs/api.md "A rule a bot asks to lift"),
 * read as the app reads `GET /api/asks`: the three answers with their lines, and a server that sends none, or one that
 * cannot be read, leaving the card as it was.
 */
class AskAnswersTest {
    private val scout = """{"id":"scout","name":"Competitor Pricing Scout","color":"#5a8228"}"""
    private fun lift(extra: String) = """{"id":"o1","kind":"override","botId":"scout","bot":$scout,"reason":"The price history only shows after sign-in.","at":"2026-12-22T12:00:00.000Z",
        "title":"Let Competitor Pricing Scout do this, though its rules say no?","yes":"Allow once","always":"Allow always for this bot","yesOn":"card"$extra}"""
    private val answers = ""","headline":"Create a free account at pricewatch.example?","lead":"Its rule: “Never sign up for anything”. The price history only shows after sign-in.",
        "answers":{"yes":{"label":"Allow once","line":"Does this once, in this run. Its rule stays."},
        "always":{"label":"Always allow","line":"Does this in every run without asking, until you take it back in its settings."},
        "no":{"label":"Decline","line":"The report covers two shops out of three."}}"""

    @Test fun theThreeAnswersAreReadWithTheirLines() {
        val a = Ask.list("[${lift(answers)}]").single()
        assertEquals("Create a free account at pricewatch.example?", a.headline)
        assertEquals("Its rule: “Never sign up for anything”. The price history only shows after sign-in.", a.lead)
        val ans = a.answers
        assertNotNull(ans)
        assertEquals(AskAnswer("Allow once", "Does this once, in this run. Its rule stays."), ans!!.yes)
        assertEquals("Always allow", ans.always?.label)
        assertEquals(AskAnswer("Decline", "The report covers two shops out of three."), ans.no)
        // The old fields keep coming, for an app that does not read the new ones.
        assertEquals("Let Competitor Pricing Scout do this, though its rules say no?", a.title)
        assertEquals("Allow always for this bot", a.always)
    }

    @Test fun aServerThatSendsNoAnswersLeavesTheCardAsItWas() {
        val a = Ask.list("[${lift("")}]").single()
        assertNull(a.answers)
        assertNull(a.headline)
        assertNull(a.lead)
    }

    @Test fun answersThatCannotBeReadAreLeftOut() {
        // No no, no yes and no always, a label that is no text: each leaves the old card rather than one with fewer buttons.
        assertNull(AskAnswers.of(kotlinx.serialization.json.Json.parseToJsonElement("""{"yes":{"label":"Allow once","line":"x"}}""")))
        assertNull(AskAnswers.of(kotlinx.serialization.json.Json.parseToJsonElement("""{"no":{"label":"Decline","line":"x"}}""")))
        assertNull(AskAnswers.of(kotlinx.serialization.json.Json.parseToJsonElement("""{"yes":{"label":5,"line":"x"},"no":{"label":"Decline"}}""")))
        // An action too long to allow once has no yes: the card keeps always and no.
        val noYes = AskAnswers.of(kotlinx.serialization.json.Json.parseToJsonElement("""{"always":{"label":"Always allow","line":"x"},"no":{"label":"Decline","line":""}}"""))
        assertNotNull(noYes)
        assertNull(noYes!!.yes)
        assertEquals("", noYes.no.line)
    }
}
