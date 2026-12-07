package dev.botdot.app.data

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * Natural-language quick add (#1890): the Add a task field reads one trailing day or rhythm out of what is typed, as the web page does
 * (public/company-floor.js task()). Both read test/fixtures/quick-add-cases.json, with the words of every offered language, English's being in the parser.
 */
class QuickAddTest {
    private val table = Json.parseToJsonElement(fixture("quickAddCases")).jsonObject
    private val bots = table.getValue("bots").jsonArray.map { it.jsonObject }.map { Bot(id = it.getValue("id").jsonPrimitive.content, name = it.getValue("name").jsonPrimitive.content) }
    private val words = allPhrases(*WHEN_KINDS, byLanguage = PAIRED)

    private fun repeatOf(e: kotlinx.serialization.json.JsonElement?): Repeat? =
        (e as? JsonObject)?.let { r -> Repeat(every = r.getValue("every").jsonPrimitive.content, days = (r["days"] as? JsonArray)?.map { it.jsonPrimitive.int }) }

    @Test fun everyCaseOfTheSharedTableGivesItsTaskItsWordsItsDayAndItsRhythm() {
        val cases = table.getValue("cases").jsonArray.map { it.jsonObject }
        assertTrue(cases.size >= 100)
        for (c in cases) {
            val input = c.getValue("input").jsonPrimitive.content
            val label = c["name"]?.jsonPrimitive?.content ?: "${c["lang"]?.jsonPrimitive?.content}: $input"
            val picked = c["picked"] as? JsonObject
            val when_ = CompanyFloor.When(
                today = table.getValue("today").jsonPrimitive.content, words = words,
                due = picked?.get("due")?.jsonPrimitive?.content.orEmpty(), repeat = repeatOf(picked?.get("repeat")),
                skip = c["skip"]?.jsonPrimitive?.content.orEmpty(),
            )
            val got = CompanyFloor.task(input, bots, when_)
            assertEquals(c.getValue("text").jsonPrimitive.content, got.text, "$label: text")
            assertEquals((c.getValue("bot") as? kotlinx.serialization.json.JsonPrimitive)?.takeIf { it !is JsonNull }?.content, got.bot, "$label: bot")
            assertEquals(c.getValue("due").jsonPrimitive.content, got.due, "$label: due")
            assertEquals(repeatOf(c["repeat"]), got.repeat, "$label: repeat")
            val matched = (c.getValue("matched") as? kotlinx.serialization.json.JsonPrimitive)?.takeIf { it !is JsonNull }?.content
            if (matched == null) assertNull(got.match, "$label: no match")
            else {
                val m = assertNotNull(got.match, "$label: a match")
                assertEquals(matched, input.substring(m.first, m.second), "$label: the words understood")
            }
        }
    }

    @Test fun everyOfferedLanguageHasCasesInTheTable() {
        val langs = table.getValue("cases").jsonArray.mapNotNull { it.jsonObject["lang"]?.jsonPrimitive?.content }.toSet()
        for (key in FIXTURES.keys.filter { it.startsWith("phrases-") }) assertTrue(key.removePrefix("phrases-") in langs, "the table has cases in ${key.removePrefix("phrases-")}")
    }

    @Test fun withoutADayToReadFromATaskIsOnlyItsTextAndBot() {
        assertEquals(CompanyFloor.Task("Call the bank tomorrow", null), CompanyFloor.task("Call the bank tomorrow", bots))
        assertEquals(CompanyFloor.Task("invoices every Monday", "bk"), CompanyFloor.task("@Bookkeeper invoices every Monday", bots))
    }

    @Test fun anOlderServerHandsOutNoWordsAndEnglishStillWorks() {
        val en = CompanyFloor.task("Invoices tomorrow", bots, CompanyFloor.When(today = "2026-12-06", words = emptyMap()))
        assertEquals("2026-12-07", en.due)
        assertEquals("", CompanyFloor.task("Faktury jutro", bots, CompanyFloor.When(today = "2026-12-06", words = emptyMap())).due)
    }

    @Test fun theWordsComeFromTheDictionaryByDefault() {
        // The dictionary's words are global: leave the languages as they were and the words empty, for the tests after this one.
        val offered = I18n.languages
        I18n.use("en", null, offered = offered, words = words)
        try {
            assertEquals("2026-12-07", CompanyFloor.task("Faktury jutro", bots, CompanyFloor.When(today = "2026-12-06")).due)
        } finally {
            I18n.use("en", null, offered = offered, words = emptyMap())
        }
    }

    @Test fun addingTakesWhatTheOwnerPickedByHandBeforeWhatWasRead() {
        val w = CompanyFloor.When(today = "2026-12-06", words = words)
        val plain = CompanyFloor.adding("Call the bank tomorrow", bots, null, null, w)
        assertEquals(listOf("Call the bank", "2026-12-07", null, "tomorrow"), listOf(plain.task.text, plain.due, plain.repeat, plain.read))
        val day = CompanyFloor.adding("Call the bank tomorrow", bots, "2026-12-20", null, w)
        assertEquals(listOf("Call the bank tomorrow", "2026-12-20", null, ""), listOf(day.task.text, day.due, day.repeat, day.read), "a picked day wins and the words stay in the text")
        val both = CompanyFloor.adding("@Bookkeeper invoices every Monday", bots, "2026-12-20", null, w)
        assertEquals(listOf("bk", "invoices", "2026-12-20", Repeat("week", days = listOf(1)), "every Monday"), listOf(both.task.bot, both.task.text, both.due, both.repeat, both.read))
        val rhythm = CompanyFloor.adding("Invoices every Monday", bots, null, Repeat("day"), w)
        assertEquals(listOf("Invoices every Monday", Repeat("day"), ""), listOf(rhythm.task.text, rhythm.repeat, rhythm.read))
        val dropped = CompanyFloor.adding("Call the bank tomorrow", bots, null, null, w.copy(skip = "tomorrow"))
        assertEquals(listOf("Call the bank tomorrow", null, ""), listOf(dropped.task.text, dropped.due, dropped.read), "dropped words stay plain text")
        assertEquals("2026-12-20", CompanyFloor.adding("Call the bank", bots, "2026-12-20", null, w).due)
    }

    @Test fun thePreviewSaysWhatAddingDoesAnABotIsToldItsDayBeforeAdding() {
        val bk = bots.first { it.id == "bk" }
        fun words(typed: String, who: String? = null, due: String? = null, dropped: String = "") =
            ProjectTodo.preview(typed, bots, who, due, null, dropped, "2026-12-06") { "D:$it" }
        assertEquals("Send to Bookkeeper", words("@Bookkeeper pay invoices today").addWords)
        assertEquals("Add · starts Bookkeeper on D:2026-12-11", words("@Bookkeeper pay invoices Friday").addWords, "a bot starts on a day the words give")
        assertEquals("Send to Bookkeeper", words("@Bookkeeper pay invoices Friday", dropped = "Friday").addWords, "words the owner dropped do not delay it")
        assertEquals("Add · starts Bookkeeper on D:2026-12-07", words("pay invoices tomorrow", who = bk.id).addWords, "the Who pick and a day in the words")
        assertEquals("Send to Bookkeeper", words("pay invoices tomorrow", who = bk.id, due = "2026-12-06").addWords, "a picked day wins")
        assertEquals("Add", words("pay invoices Friday").addWords, "nobody to start")
        val p = words("pay invoices Friday")
        assertEquals(listOf("2026-12-11", "Friday"), listOf(p.due, p.read))
    }

    @Test fun openingWhenOverTypedWordsTakesThemOverSoNoneIsNoRhythm() {
        val typed = "@Bookkeeper invoices every Monday"
        val t = ProjectTodo.takeOver(typed, bots, null, null, "", "2026-12-06")
        assertEquals("@Bookkeeper invoices", t.typed, "the words that were read leave the text, the bot stays")
        assertEquals(Repeat("week", days = listOf(1)), t.repeat)
        var repeat: Repeat? = ProjectTodo.flipDay(t.repeat!!, 2)
        assertEquals(Repeat("week", days = listOf(1, 2)), repeat)
        assertEquals(Repeat("week", days = listOf(1, 2)), ProjectTodo.rhythmPick("week", repeat, t.due), "Weekly while weekly keeps its days")
        repeat = ProjectTodo.rhythmPick("", repeat, t.due)
        assertNull(repeat)
        val after = ProjectTodo.preview(t.typed, bots, null, t.due, repeat, "", "2026-12-06") { it }
        assertNull(after.repeat, "None is no rhythm: the words are not there to bring it back")
        assertEquals(Repeat("week", days = listOf(5)), ProjectTodo.rhythmPick("week", Repeat("day"), "2026-12-11"))
        val day = ProjectTodo.takeOver("Call the bank tomorrow", bots, null, Repeat("day"), "", "2026-12-06")
        assertEquals(listOf("Call the bank", "2026-12-07", Repeat("day")), listOf(day.typed, day.due, day.repeat))
        val hand = ProjectTodo.takeOver("Call the bank tomorrow", bots, "2026-12-20", null, "", "2026-12-06")
        assertEquals(listOf("Call the bank tomorrow", "2026-12-20"), listOf(hand.typed, hand.due), "a day picked by hand: the words stay")
    }

    // Typing while the When sheet is open (the review of #1972): the sheet shows, and acts on, what the typed words say taken over, so the date,
    // a weekday and None act on the rhythm the words gave. Android's AddTodo draws WhenSheet(takeOver(typed...)) and a change takes the words over with it.
    @Test fun typingWhileWhenIsOpenThenChangingTheDateAWeekdayAndNone() {
        var typed = ""
        var due: String? = null
        var repeat: Repeat? = null
        fun change(f: (String?, Repeat?) -> Pair<String?, Repeat?>) {
            val t = ProjectTodo.takeOver(typed, bots, due, repeat, "", "2026-12-06") // what the sheet shows
            val (d, r) = f(t.due, t.repeat)
            typed = t.typed; due = d; repeat = r
        }
        typed = "Send invoices every Monday" // typed with the sheet open: nothing took it over
        assertNull(repeat)
        change { _, r -> "2026-12-20" to r } // the date
        assertEquals("Send invoices", typed, "the words that were read left the text")
        assertEquals(listOf("2026-12-20", Repeat("week", days = listOf(1))), listOf(due, repeat), "the date changed, the rhythm the words gave is kept")
        change { d, r -> d to ProjectTodo.flipDay(r!!, 2) } // a weekday
        assertEquals(Repeat("week", days = listOf(1, 2)), repeat)
        change { d, r -> d to ProjectTodo.rhythmPick("", r, d) } // None
        assertNull(repeat, "None is no rhythm")
        assertNull(ProjectTodo.preview(typed, bots, null, due, repeat, "", "2026-12-06") { it }.repeat)
        // Weekly typed after the sheet opened keeps the day the words gave.
        typed = "Send invoices every Friday"; due = null; repeat = null
        change { d, r -> d to ProjectTodo.rhythmPick("week", r, d) }
        assertEquals(Repeat("week", days = listOf(5)), repeat)
    }

    private companion object {
        val WHEN_KINDS = arrayOf("today", "tomorrow", "daily", "monthly", "every", "on", "of", "dayWord",
            "sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday",
            "january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december")
        /** The kinds the server also hands out language by language ("every@pl": lib/i18n/phrases.js PAIRED). */
        val PAIRED = WHEN_KINDS.filter { it != "today" && it != "tomorrow" && it != "daily" && it != "monthly" && it != "of" && it != "dayWord" }
    }
}
