package dev.botdot.app.data

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * Home's Needs you rows (Home and the list of bots, #2558): a rule a bot asks to lift says its whole action, its line and its
 * answers in the server's words, and a run that could not finish is a row of its own that no wait counts.
 */
class HomeNeedsRowsTest {
    private val scout = Bot(id = "scout", name = "Pricing Scout")
    private fun ask(extra: String = "") = Api.JSON.decodeFromString(
        Ask.serializer(),
        """{"id":"o1","kind":"override","bot":{"id":"scout","name":"Pricing Scout"},"title":"Let Pricing Scout do this?","headline":"Create a free account at pricewatch.example?","lead":"Its rule: Never sign up. Price history needs sign-in.","answers":{"yes":{"label":"Allow once","line":"Does this once."},"always":{"label":"Always allow","line":"Every run."},"no":{"label":"Decline","line":"It won't."}}$extra}""",
    )
    private fun waiting(a: Ask) = waitingOf(listOf(scout), null, Needs(asks = listOf(a)), null)
    private fun run(id: String, status: String, extra: String = "") = Api.JSON.decodeFromString(
        Run.serializer(), """{"id":"$id","botId":"scout","status":"$status","startedAt":"2026-12-22T10:0${id.last()}:00.000Z"$extra}""",
    )

    @Test fun aRuleToLiftIsARowThatSaysItsActionAndIsAnsweredOnTheRow() {
        val a = ask()
        assertTrue(a.rowSaysAll)
        val w = waiting(a).single()
        assertEquals("Create a free account at pricewatch.example?", w.text, "the action, not the bot's name before the title")
        assertNull(w.permission, "the row itself is as before: the iOS app's rows stay as they are")
        val says = NeedsRows.says(w, listOf(a))
        assertNotNull(says)
        assertEquals(NeedsRows.Says("o1", "Its rule: Never sign up. Price history needs sign-in.", "Allow once", "Always allow", "Decline"), says)
        assertNull(NeedsRows.says(w.copy(bot = "other"), listOf(a)), "another bot's row is not this card's")
    }

    @Test fun aRowThatCannotSayItAllKeepsItsCardAndAnswersNothing() {
        // Too long to show, rows cut, or a server without the answers: opened from its row.
        for (extra in listOf(""","more":true""", ""","rows":[{"label":"a","value":"b","more":true}]""")) {
            val a = ask(extra)
            assertFalse(a.rowSaysAll, extra)
            assertNull(waiting(a).single().permission, extra)
            assertNull(NeedsRows.says(waiting(a).single(), listOf(a)), extra)
        }
        val older = Api.JSON.decodeFromString(Ask.serializer(), """{"id":"o2","kind":"override","bot":{"id":"scout","name":"Pricing Scout"},"title":"Let Pricing Scout do this?"}""")
        assertFalse(older.rowSaysAll)
        assertEquals("Pricing Scout: Let Pricing Scout do this?", waiting(older).single().text, "as before")
    }

    @Test fun aCardWithAHeadlineSaysItFirst() {
        val a = ask(""","more":true""")
        assertEquals("Create a free account at pricewatch.example?", waiting(a).single().text)
    }

    @Test fun aPermissionIsStillNoAndAllow() {
        val a = Api.JSON.decodeFromString(Ask.serializer(), """{"id":"p1","kind":"permission","permission":"web","bot":{"id":"scout","name":"Pricing Scout"},"what":{"label":"browse the web"}}""")
        val w = waiting(a).single()
        assertEquals("p1", w.permission)
        assertNull(NeedsRows.says(w, listOf(a)))
    }

    @Test fun aBotWhoseLastRunCouldNotFinishIsARowWithItsWordsAndTryAgain() {
        val failed = run("r1", "error", ""","failure":{"text":"The site said no","retry":true}""")
        val row = FailedRows.of(listOf(scout), listOf(failed), listOf(RUN_RETRY)).single()
        assertEquals("The site said no", row.text)
        assertTrue(row.retry)
        assertFalse(FailedRows.of(listOf(scout), listOf(failed), emptyList()).single().retry, "a botdot without run-retry: no Try again")
        assertFalse(FailedRows.of(listOf(scout), listOf(run("r2", "error", ""","failure":{"text":"x","retry":false}""")), listOf(RUN_RETRY)).single().retry, "the server says it can't be tried again")
        assertEquals("Out of credit", FailedRows.of(listOf(scout), listOf(run("r3", "error", ",\"problem\":\"Out of credit\"")), null).single().text, "else its problem")
        assertEquals("Couldn't finish", FailedRows.of(listOf(scout), listOf(run("r4", "error")), null).single().text, "else the plain words")
    }

    @Test fun onlyTheNewestRunCountsAndABotAtWorkIsOnItsWay() {
        // `recent` is newest first: a run since that went well clears it; a quiet run is not what the bot did.
        assertTrue(FailedRows.of(listOf(scout), listOf(run("r2", "success"), run("r1", "error")), null).isEmpty())
        assertTrue(FailedRows.of(listOf(scout), listOf(run("r1", "error", ""","quiet":true"""), run("r2", "error")), null).isNotEmpty())
        assertTrue(FailedRows.of(listOf(scout.copy(running = true)), listOf(run("r1", "error")), null).isEmpty())
    }

    @Test fun aRunThatCouldNotFinishIsNoWait() {
        // Failed rows are not in what waits: "Waiting on me" counts asks, cards and unread.
        val waits = waitingOf(listOf(scout), null, Needs(), null)
        assertTrue(waits.isEmpty())
        assertEquals(1, FailedRows.of(listOf(scout), listOf(run("r1", "error")), null).size)
    }

    @Test fun aStateIsQuietWhenThereIsNothingToTell() {
        assertTrue(Keypad.quiet(Keypad.StatusKind.IDLE))
        assertTrue(Keypad.quiet(Keypad.StatusKind.DONE))
        for (k in listOf(Keypad.StatusKind.WORKING, Keypad.StatusKind.NEEDS, Keypad.StatusKind.UNREAD, Keypad.StatusKind.FAILED)) assertFalse(Keypad.quiet(k), k.name)
    }
}
