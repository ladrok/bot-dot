package dev.botdot.app.data

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/**
 * A reply as speech (ADR 328, #2092): what a voice conversation reads aloud and in which pieces, from the table the web
 * page's public/speech-text.js is checked against too (test/fixtures/speech-text-cases.json).
 */
class SpeechTextTest {
    private val table: JsonObject = Json.parseToJsonElement(fixture("speechTextCases")).jsonObject

    private fun cases(key: String): List<JsonObject> = table.getValue(key).jsonArray.map { it.jsonObject }
    private fun JsonObject.text(key: String): String? = (get(key) as? JsonPrimitive)?.takeIf { it !is JsonNull }?.contentOrNull
    private fun JsonObject.strings(key: String): List<String> = getValue(key).jsonArray.map { it.jsonPrimitive.content }

    @Test fun theLimitsOfAPieceAreTheTables() {
        assertEquals(table.getValue("limits").jsonObject.getValue("first").jsonPrimitive.int, SpeechText.FIRST_MAX)
        assertEquals(table.getValue("limits").jsonObject.getValue("later").jsonPrimitive.int, SpeechText.LATER_MAX)
    }

    @Test fun whatIsSaidOfAReply() {
        assertTrue(cases("speakable").size > 10)
        for (c in cases("speakable")) assertEquals(c.text("said"), SpeechText.speakable(c.text("text")), c.text("name"))
    }

    @Test fun whereASpeakableTextIsCut() {
        assertTrue(cases("pieces").size > 10)
        for (c in cases("pieces")) {
            val options = c.getValue("options").jsonObject
            val lead = options["lead"]?.jsonPrimitive?.boolean == true
            val got = SpeechText.pieces(c.text("text"), lead = lead, final = options["final"]?.jsonPrimitive?.boolean == true)
            assertEquals(c.strings("pieces"), got.pieces, c.text("name"))
            assertEquals(c.text("rest"), got.rest, c.text("name"))
            got.pieces.forEachIndexed { i, p -> assertTrue(p.length <= (if (i == 0 && lead) SpeechText.FIRST_MAX else SpeechText.LATER_MAX) + 1, "${c.text("name")}: piece $i is ${p.length} long") }
        }
    }

    @Test fun draftsAndEndsInOrderEachPieceOnceAndWhatWasSpokenOverNotAtAll() {
        assertTrue(cases("planner").size > 8)
        for (c in cases("planner")) {
            val p = SpeechText.Planner()
            c.getValue("steps").jsonArray.forEachIndexed { i, step ->
                val st = step.jsonObject
                val at = "${c.text("name")}, step $i"
                when {
                    st["drop"] != null -> p.drop()
                    st["draft"] != null -> assertEquals(st.strings("say"), p.draft(st.text("draft").orEmpty()), at)
                    else -> assertEquals(st.strings("say"), p.end(st.text("end").orEmpty()), at)
                }
                st["held"]?.let { assertEquals(it.jsonPrimitive.content, p.held(), "$at: held") }
            }
        }
    }

    @Test fun threeLettersOfWordsTheVoiceIsNotSayingAreTheOwner() {
        assertTrue(cases("interruption").size > 10)
        for (c in cases("interruption")) assertEquals(c.getValue("owner").jsonPrimitive.boolean, SpeechText.isInterruption(c.text("heard"), c.text("saying")), c.text("name"))
    }

    @Test fun pictographsAreDroppedWholeAlsoWhenTheyAreAPairOfCharacters() {
        assertEquals("Hi there", SpeechText.speakable("Hi 😀 there 👍"))
        assertEquals("Mixed ok", SpeechText.speakable("Mixed ✅ ok"))
    }
}
