package dev.botdot.app.data

import io.ktor.client.engine.mock.MockEngine
import io.ktor.client.network.sockets.ConnectTimeoutException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.withContext
import kotlin.test.fail
import kotlin.time.Duration
import kotlin.time.Duration.Companion.milliseconds
import kotlin.time.Duration.Companion.seconds
import kotlin.time.TimeSource

// What the shared tests wait for and fail on, the same on every target (#2385). On GitHub's iOS simulator a delay of
// 5 ms takes far longer than 5 ms, so a wait of a count of tries ran past runTest's minute, which then failed the test
// without saying which wait never ended, and a request to a port where nothing listens could hang instead of failing.

/** How long a wait lasts in real time before it fails, well inside runTest's minute. */
private val WAIT: Duration = 20.seconds

/** The most a wait moves the test's virtual clock: as far as the waits that counted 400 tries of 50 ms went. */
private const val VIRTUAL_MS = 20_000L

/**
 * Waits until [done], for up to [WAIT] of real time, running what is due on the test's clock before each try, and fails
 * naming [what]. [advanceBy]: the virtual clock moved that many milliseconds a try too, up to 20 s in all, for what
 * waits on the desk's own timers as well as on botdot's answer. Tries that are slow move it less far: a wait that
 * needs both a late timer and slow answers can end short of 20 s of the desk's time.
 */
internal suspend fun TestScope.waitUntil(what: String, advanceBy: Long = 0, done: suspend () -> Boolean) {
    val since = TimeSource.Monotonic.markNow()
    var advanced = 0L
    while (since.elapsedNow() < WAIT) {
        runCurrent()
        if (done()) return
        if (advanceBy > 0 && advanced < VIRTUAL_MS) { advanceTimeBy(advanceBy); advanced += advanceBy }
        withContext(Dispatchers.Default) { delay(5) }
    }
    runCurrent()
    if (!done()) fail("never: $what")
}

/** As [waitUntil] outside a test's scope: real time only, for an answer that comes on its own thread. */
internal suspend fun waitReal(what: String, done: suspend () -> Boolean) {
    val since = TimeSource.Monotonic.markNow()
    while (since.elapsedNow() < WAIT) {
        if (done()) return
        withContext(Dispatchers.Default) { delay(10) }
    }
    if (!done()) fail("never: $what")
}

/**
 * Gives what must not happen the time to happen, before a test asserts that it did not: runs what is due on the test's
 * clock for [real] time, never for a count of tries, which ran past runTest's minute on a busy Mac (#2670).
 * [advance]: the virtual clock moved that many milliseconds meanwhile, 50 a try and what is left at the end.
 */
internal suspend fun TestScope.quiet(real: Duration = 500.milliseconds, advance: Long = 0) {
    val since = TimeSource.Monotonic.markNow()
    var left = advance
    while (since.elapsedNow() < real) {
        if (left > 0) { val step = minOf(left, 50); advanceTimeBy(step); left -= step }
        runCurrent()
        withContext(Dispatchers.Default) { delay(5) }
    }
    if (left > 0) advanceTimeBy(left)
    runCurrent()
}

/**
 * A botdot nothing answers at: every request fails at once without having gone out, as one to a device's port where
 * nothing listens, which both phones' HTTP tell from one that may have reached botdot (sentOf).
 */
internal fun unreachableApi(baseUrl: String = "https://botdot.test"): Api =
    Api(baseUrl, MockEngine { throw ConnectTimeoutException("Nothing listens there", null) })
