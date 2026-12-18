package dev.botdot.app.data

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** What the iPhone draws as Android does (#2413): a bot's Scheduled jobs line and the shared rooms' hints. */
class ParityLeftoversTest {
    private fun bot(json: String) = Api.JSON.decodeFromString(Bot.serializer(), json)

    @Test fun scheduledJobsSayNoneWhatWaitsOrHowManyAndTheNextRun() {
        val none = BotSettings.jobsLine(bot("""{"id":"a","name":"A"}""")) { "x" }
        assertEquals("None", none.text)
        assertFalse(none.waits)
        val waiting = BotSettings.jobsLine(bot("""{"id":"a","name":"A","jobs":[{"id":"j1","approved":false},{"id":"j2","approved":true}]}""")) { "x" }
        assertEquals("1 waiting for your OK", waiting.text)
        assertTrue(waiting.waits)
        val next = BotSettings.jobsLine(bot("""{"id":"a","name":"A","nextRunAt":"2026-12-18T09:00:00Z","jobs":[{"id":"j1","approved":true},{"id":"j2","approved":true}]}""")) { "09:00" }
        assertEquals("2 · next 09:00", next.text)
        assertFalse(next.waits)
        assertEquals("2", BotSettings.jobsLine(bot("""{"id":"a","name":"A","jobs":[{"id":"j1","approved":true},{"id":"j2","approved":true}]}""")) { "x" }.text,
            "no next run: the count alone")
    }

    @Test fun theRoomsListSaysTheyAreOffOnlyWhileOff() {
        assertEquals(RoomWords.OFF, RoomsState(on = false).off)
        assertNull(RoomsState(on = true).off)
    }

    @Test fun aRoomsSettingsSaysNoBotMayBeInRoomsOnlyWhereTheSwitchIsPerBotAndAllAreOff() {
        val off = bot("""{"id":"a","name":"A","rooms":{"allowRooms":false}}""")
        val on = bot("""{"id":"b","name":"B","rooms":{"allowRooms":true}}""")
        assertEquals(RoomWords.NONE_ALLOWED, Rooms.noneAllowedHint(emptyList(), listOf(off), listOf("rooms")))
        assertNull(Rooms.noneAllowedHint(emptyList(), listOf(off, on), listOf("rooms")), "one may: no hint")
        assertNull(Rooms.noneAllowedHint(listOf(on), listOf(off, on), listOf("rooms")), "one can be added: no hint")
        assertNull(Rooms.noneAllowedHint(emptyList(), listOf(off), listOf("rooms-every-bot")), "every bot may (ADR 269): no switch, no hint")
    }
}
