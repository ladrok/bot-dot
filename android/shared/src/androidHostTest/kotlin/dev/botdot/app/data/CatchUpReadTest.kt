package dev.botdot.app.data

import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.emptyPreferences
import io.ktor.client.engine.mock.MockEngine
import io.ktor.client.engine.mock.respond
import io.ktor.http.ContentType
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpStatusCode
import io.ktor.http.headersOf
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The first read of the Chief after coming back settles the catch-up line (CatchUp.settleOnRead, ADR 299). [Store.Part.refresh] does not throw when the
 * read fails: it keeps the old value and says why in `error`. A read that failed says nothing about what waits, so it settles nothing.
 */
class CatchUpReadTest {
    private class Memory : DataStore<Preferences> {
        private val now = MutableStateFlow(emptyPreferences())
        override val data = now
        override suspend fun updateData(transform: suspend (t: Preferences) -> Preferences): Preferences = transform(now.value).also { now.value = it }
    }

    private val h = 3_600_000L
    private val none = """{"chief":{},"chats":[],"busy":false,"unread":0}"""
    private val some = """{"chief":{},"chats":[],"busy":false,"unread":0,"catchUp":{"key":"k","text":"Coder waits for your OK","target":{"kind":"needs"}}}"""

    private fun json(body: String) = headersOf(HttpHeaders.ContentType, ContentType.Application.Json.toString())

    /** An app away for 5 hours (the line on), a botdot that answers [answers] one after another, and the Chief's part reading it. */
    private fun withBotdot(vararg answers: Pair<HttpStatusCode, String>, then: suspend (Store.Part<ChiefOverview>, Settings) -> Unit) = runBlocking {
        var n = 0
        val api = Api("https://botdot.test", MockEngine { val (status, body) = answers[minOf(n++, answers.size - 1)]; respond(body, status, json(body)) })
        val bg = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        try {
            val settings = Settings(Memory())
            settings.changeCatchUp { CatchUp.came(it, 0) }
            settings.changeCatchUp { CatchUp.came(it, 5 * h) }
            then(Store(bg, MutableStateFlow(api)).chief, settings)
        } finally {
            bg.cancel()
        }
    }

    @Test fun aReadThatFailedSettlesNothingAndTheLineStaysOnForTheNextRead() = withBotdot(HttpStatusCode.InternalServerError to "{}", HttpStatusCode.OK to none) { chief, settings ->
        assertFalse("the read failed", CatchUp.settleOnRead(chief, settings))
        assertTrue("on: a line written later still has its turn", settings.catchUp.first().on)
        assertTrue("the next read that works says nothing waited, and settles it", CatchUp.settleOnRead(chief, settings))
        assertFalse(settings.catchUp.first().on)
    }

    @Test fun aReadThatWorksWithALineLeavesItOn() = withBotdot(HttpStatusCode.OK to some) { chief, settings ->
        assertTrue(CatchUp.settleOnRead(chief, settings))
        assertTrue(settings.catchUp.first().on)
    }

    @Test fun aFailedReadBehindACachedValueIsStillAFailedRead() = withBotdot(HttpStatusCode.OK to some, HttpStatusCode.BadGateway to "{}", HttpStatusCode.OK to none) { chief, settings ->
        assertTrue(CatchUp.settleOnRead(chief, settings)) // a line was read, and is cached
        assertFalse("the cached value is not this read's answer", CatchUp.settleOnRead(chief, settings))
        assertTrue(settings.catchUp.first().on)
        assertTrue(CatchUp.settleOnRead(chief, settings))
        assertFalse(settings.catchUp.first().on)
        assertEquals(null, chief.value.value?.catchUp)
    }
}
