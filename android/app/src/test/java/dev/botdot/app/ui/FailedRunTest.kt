package dev.botdot.app.ui

import dev.botdot.app.data.Api
import dev.botdot.app.data.Ended
import dev.botdot.app.data.Run
import dev.botdot.app.data.endedWords
import dev.botdot.app.data.offersRetry
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * A run that did not finish says in plain words what stopped it (`failure.text`) and offers Try again only when the server
 * says it may be tried (`failure.retry`) and has `run-retry`. The raw text stays in `error`, for Details (`docs/api.md`).
 */
class FailedRunTest {
    private fun run(json: String) = Api.JSON.decodeFromString(Run.serializer(), json)
    private val features = listOf("run-retry")

    @Test fun theFailureSentenceIsDrawnInsteadOfWhatClaudeSaid() {
        val r = run("""{"id":"r1","botId":"b","status":"error","error":"df: /mnt/photos: Transport endpoint is not connected","problem":"It said: df: /mnt/photos: Transport endpoint is not connected","failure":{"text":"Your photos folder is not connected.","retry":true}}""")
        assertEquals(Ended.Problem("Your photos folder is not connected."), endedWords(r, features, plain = true))
        // Where no Details stands under it (a group's turn, an older reply), the problem with what was said stays.
        assertEquals(Ended.Problem("It said: df: /mnt/photos: Transport endpoint is not connected"), endedWords(r, features))
        assertEquals("df: /mnt/photos: Transport endpoint is not connected", r.error)
    }

    @Test fun aServerWithoutTheFailureFieldDrawsTheProblemAsBefore() {
        val r = run("""{"id":"r1","botId":"b","status":"error","problem":"It said: no space left"}""")
        assertEquals(Ended.Problem("It said: no space left"), endedWords(r, null))
        assertFalse(offersRetry(r, features))
    }

    @Test fun tryAgainNeedsTheRunToAllowItAndTheFeature() {
        val may = run("""{"id":"r1","botId":"b","status":"error","failure":{"text":"It stopped.","retry":true}}""")
        val mayNot = run("""{"id":"r2","botId":"b","status":"error","failure":{"text":"It stopped.","retry":false}}""")
        assertTrue(offersRetry(may, features))
        assertFalse(offersRetry(may, emptyList()))
        assertFalse(offersRetry(may, null))
        assertFalse(offersRetry(mayNot, features))
    }
}
