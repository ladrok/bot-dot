package dev.botdot.app.data

import io.ktor.client.engine.mock.MockEngine
import io.ktor.client.engine.mock.respond
import io.ktor.http.ContentType
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpStatusCode
import io.ktor.http.headersOf
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.currentTime
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Test
import java.util.concurrent.atomic.AtomicInteger

/**
 * With the app behind, only the background notification looks at the bot list (#1115): a burst of run events does not
 * read it again at once, but once in the quiet time, or as soon as the app comes to front. A change said while a read
 * is under way is not in that read, so the list is read again (#2545).
 *
 * The store waits on the test's clock, so how busy the machine is changes nothing, and the fake botdot answers its
 * n-th read with a bot "b<n>", so the list says which read it is from.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class StoreBackgroundTest {
    private class Botdot(test: TestScope, quietMs: Long, holdFirst: Boolean = false, firstFails: Boolean = false) {
        val reads = AtomicInteger()
        /** The first read is answered once this is complete. */
        val answer = CompletableDeferred<Unit>().apply { if (!holdFirst) complete(Unit) }
        val front = MutableStateFlow(false)
        private val api = Api("https://botdot.test", MockEngine {
            val n = reads.incrementAndGet()
            if (n == 1) answer.await()
            if (n == 1 && firstFails) respond("{}", HttpStatusCode.InternalServerError)
            else respond("""[{"id":"b$n","name":"Bot"}]""", HttpStatusCode.OK, headersOf(HttpHeaders.ContentType, ContentType.Application.Json.toString()))
        })
        val store = Store(test.backgroundScope, MutableStateFlow(api), front = front, quietMs = quietMs, now = { 10_000 + test.currentTime })
        val shown get() = store.bots.value.value?.singleOrNull()?.id
    }

    /** The notification's line looks at the list. */
    private fun TestScope.look(b: Botdot) = backgroundScope.launch { b.store.bots.value.collect {} }

    private suspend fun TestScope.shows(b: Botdot, read: Int) = waitUntil("the list from read $read") { b.shown == "b$read" }

    private suspend fun TestScope.firstReadUnderWay(b: Botdot) = waitUntil("the first read under way") { b.reads.get() == 1 }

    /**
     * Nothing is left that would read it again, however long the app stays as it is. A read of the test's own ends the
     * count: it starts after any that was sent, so one still on its way is counted too.
     */
    private suspend fun TestScope.noMoreThan(b: Botdot, reads: Int) {
        advanceTimeBy(120_000)
        runCurrent()
        b.store.bots.refresh()
        assertEquals("$reads reads, and the test's own", reads + 1, b.reads.get())
    }

    @Test fun behindAChangeWaitsUntilTheAppComesToFront() = runTest {
        val b = Botdot(this, quietMs = 60_000)
        look(b)
        shows(b, 1)
        val start = currentTime
        repeat(3) { b.store.bots.changed() }
        advanceTimeBy(800) // well past the 250 ms burst a screen gets
        b.front.value = true
        shows(b, 2)
        assertEquals("read when the app came to front, not before and not after the quiet time", 800, currentTime - start)
        noMoreThan(b, reads = 2) // one read for the three changes
    }

    @Test fun behindAChangeIsReadOnceTheQuietTimeHasPassed() = runTest {
        val b = Botdot(this, quietMs = 400)
        look(b)
        shows(b, 1)
        val start = currentTime
        b.store.bots.changed()
        shows(b, 2)
        assertEquals("read after the quiet time, not at once", 400, currentTime - start)
        noMoreThan(b, reads = 2)
    }

    @Test fun inFrontAChangeIsReadAfterTheBurst() = runTest {
        val b = Botdot(this, quietMs = 60_000)
        b.front.value = true
        look(b)
        shows(b, 1)
        val start = currentTime
        b.store.bots.changed()
        shows(b, 2)
        assertEquals(250, currentTime - start)
    }

    @Test fun aChangeDuringAReadIsReadAgain() = runTest {
        val b = Botdot(this, quietMs = 400, holdFirst = true)
        look(b)
        firstReadUnderWay(b)
        b.store.bots.changed() // botdot made its answer before this
        b.answer.complete(Unit)
        shows(b, 2)
        noMoreThan(b, reads = 2)
    }

    @Test fun aChangeDuringAReadNobodyLooksAtIsReadWhenSomeoneDoes() = runTest {
        val b = Botdot(this, quietMs = 400, holdFirst = true)
        val read = launch { b.store.bots.refresh() }
        firstReadUnderWay(b)
        b.store.bots.changed()
        b.answer.complete(Unit)
        read.join()
        assertEquals("b1", b.shown)
        look(b)
        shows(b, 2)
        noMoreThan(b, reads = 2)
    }

    @Test fun aChangeDuringAScreensOwnReadIsReadAgain() = runTest {
        val b = Botdot(this, quietMs = 400)
        look(b)
        shows(b, 1)
        b.store.bots.load { // the Board's poll
            b.store.bots.changed()
            emptyList()
        }
        shows(b, 2)
        noMoreThan(b, reads = 2)
    }

    @Test fun anOlderReadThatLandsLastIsReadAgain() = runTest {
        val b = Botdot(this, quietMs = 400, holdFirst = true)
        backgroundScope.launch { b.store.bots.refresh() }
        firstReadUnderWay(b)
        look(b)
        runCurrent()
        b.store.bots.changed()
        b.store.bots.load { emptyList() } // sent after the change, and lands before the first read
        advanceTimeBy(120_000) // the change's own wait ended with nothing left to read
        b.answer.complete(Unit)
        shows(b, 2)
        noMoreThan(b, reads = 2)
    }

    @Test fun aChangeLeftToAReadThatIsCancelledIsReadAgain() = runTest {
        val b = Botdot(this, quietMs = 400, holdFirst = true)
        runCurrent() // the store starts on this botdot, which clears what it holds
        b.store.bots.set(emptyList()) // up to date, so looking reads nothing
        look(b)
        runCurrent()
        b.store.bots.changed()
        val read = launch { b.store.bots.refresh() } // a screen's own read, sent after the change
        firstReadUnderWay(b)
        advanceTimeBy(500) // the change's wait is over: that read covers it
        read.cancelAndJoin() // the screen closed
        shows(b, 2)
        noMoreThan(b, reads = 2)
    }

    @Test fun theFeedsHelloDuringTheFirstReadReadsNothingTwice() = runTest {
        val b = Botdot(this, quietMs = 400, holdFirst = true)
        look(b)
        firstReadUnderWay(b)
        b.store.bots.changedIfOld()
        b.answer.complete(Unit)
        shows(b, 1)
        noMoreThan(b, reads = 1)
    }

    @Test fun theFeedsHelloDuringAReadThatFailsReadsItAgain() = runTest {
        val b = Botdot(this, quietMs = 400, holdFirst = true, firstFails = true)
        look(b)
        firstReadUnderWay(b)
        b.store.bots.changedIfOld()
        b.answer.complete(Unit)
        shows(b, 2)
    }

    @Test fun theFeedsHelloDuringAnOldReadReadsItAgain() = runTest {
        val b = Botdot(this, quietMs = 400, holdFirst = true)
        look(b)
        firstReadUnderWay(b)
        advanceTimeBy(5_000) // the phone was away meanwhile
        b.store.bots.changedIfOld()
        b.answer.complete(Unit)
        shows(b, 2)
        noMoreThan(b, reads = 2)
    }
}
