package dev.botdot.app.data

import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.booleanPreferencesKey
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.emptyPreferences
import androidx.datastore.preferences.core.intPreferencesKey
import io.ktor.client.engine.mock.MockEngine
import io.ktor.client.engine.mock.respond
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertIs
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlinx.coroutines.async
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.test.runTest

/** The notice before the first message (AiNotice, #1374): shown until it is accepted, then not again until the notice itself changes. */
class AiNoticeTest {
    /** Preferences kept in memory, as a phone keeps them in its file. */
    private class Memory : DataStore<Preferences> {
        private val now = MutableStateFlow(emptyPreferences())
        override val data = now
        override suspend fun updateData(transform: suspend (t: Preferences) -> Preferences): Preferences = transform(now.value).also { now.value = it }
    }

    @Test fun theNoticeIsAskedUntilItIsAcceptedThenNeverAgain() = runTest {
        val settings = Settings(Memory())
        assertTrue(AiNotice.asks(settings), "a new device: the notice comes before the first message")
        settings.setAiNoticeSeen()
        assertFalse(AiNotice.asks(settings))
        assertFalse(AiNotice.asks(settings), "and stays accepted")
        assertEquals("Your bots send your messages, files and what they read for you to the provider of the AI model they use: Anthropic for Claude, OpenAI for ChatGPT, Mistral, Google, or another provider you connect to botdot. Background work, such as deciding who answers in a group or reviewing a bot's memory, can go to the provider of another model of your account. If Jev is on for your server, some of it also goes to OpenRouter and TypeSafe. What a bot reads or does in an app you connect through Composio goes through Composio, also in scheduled jobs and when your server checks the app by itself. In a voice conversation, what you say and the replies also go to ElevenLabs.", AiNotice.text)
        assertEquals("Continue", AiNotice.go)
    }

    @Test fun anAcceptanceOfTheVersionBeforeIsAskedAgain() = runTest {
        val store = Memory()
        store.edit { it[intPreferencesKey("ai_notice_version")] = AiNotice.VERSION - 1 }
        assertTrue(AiNotice.asks(Settings(store)))
    }

    @Test fun whoAcceptedTheNoticeThatNamedOnlyAnthropicIsAskedOnceMore() = runTest {
        val store = Memory()
        store.edit { it[booleanPreferencesKey("ai_notice")] = true } // as the first version kept it
        val settings = Settings(store)
        assertTrue(AiNotice.asks(settings), "that acceptance did not cover the other providers")
        settings.setAiNoticeSeen()
        assertFalse(AiNotice.asks(settings))
    }

    // ---------- before a request goes (AiConsent, Android) ----------

    private class Phone(front: Boolean = true) {
        val settings = Settings(Memory())
        val consent = AiConsent(settings, MutableStateFlow(front))
        val asked = mutableListOf<String>()
        val api = Api("https://botdot.example", MockEngine { req -> asked += "${req.method.value} ${req.url.encodedPath}"; respond("{}") }).also { it.consent = consent::ask }
        suspend fun shown() = consent.asking.first { it != null }
    }

    @Test fun aMessageWaitsForTheNoticeAndGoesAfterContinue() = runTest {
        val p = Phone()
        val sent = async { p.api.stopHere("g"); runCatching { p.api.goOn("g") } }
        p.shown()
        assertEquals(listOf("POST /api/group-chats/g/stop-here"), p.asked, "a stop goes at once, the rest waits")
        p.consent.accept()
        sent.await()
        assertEquals("POST /api/group-chats/g/go-on", p.asked.last())
        assertNull(p.consent.asking.value)
        p.consent.start()
        assertNull(p.consent.asking.value, "accepted once")
        assertTrue(p.settings.aiNoticeSeenNow())
    }

    @Test fun notNowRefusesWithASentenceAndTheNextMessageAsksAgain() = runTest {
        val p = Phone()
        p.consent.start()
        p.consent.later()
        repeat(2) {
            val sent = async { runCatching { p.api.goOn("g") } }
            p.shown()
            p.consent.later()
            val e = assertIs<ApiException>(sent.await().exceptionOrNull())
            assertTrue(AiNotice.isRefusal(e))
            assertEquals("Not sent: Tap Continue on the notice in botdot first. Your message is still here.", sendNote(e), "the line above the message box")
        }
        assertEquals(emptyList(), p.asked)
        p.consent.start()
        assertNull(p.consent.asking.value, "the phone turned: \"Not now\" holds until something is sent")
        assertFalse(p.settings.aiNoticeSeenNow())
    }

    @Test fun withNoScreenToShowItOnTheRequestIsRefusedAtOnce() = runTest {
        val p = Phone(front = false)
        assertFailsWith<ApiException> { p.api.goOn("g") }
        assertFailsWith<ApiException> { p.consent.mustBeAccepted() }
        assertNull(p.consent.asking.value)
        p.consent.accept()
        p.consent.mustBeAccepted()
        runCatching { p.api.goOn("g") }
        assertEquals(1, p.asked.size)
    }

    @Test fun whatGoesToABotWaitsAndReadingAndSettingsDoNot() {
        for (path in listOf("/bots/b/run", "/chief/chats/c/messages", "/uploads?to=b", "/asks/a", "/vault/requests/r", "/voice/token", "/settings", "/company/decisions?project=p", "/vault", "/bots/b/skills/board", "/bots/b/workspace/data"))
            assertTrue(AiNotice.sends("POST", "/api$path"), path)
        for (path in listOf("/presence", "/read", "/settings/computer", "/vault/bitwarden/unlock", "/bots/b/pages/p/data", "/chief/chats/c/messages/3/rating", "/dashboard/refresh", "/runs/r/stop", "/company/chief-chat?project=p", "/bots/b/computer"))
            assertFalse(AiNotice.sends("POST", "/api$path"), path)
        assertFalse(AiNotice.sends("GET", "/api/bots/b/run"))
        assertFalse(AiNotice.sends("DELETE", "/api/group-chats/g/messages/m"))
        assertTrue(AiNotice.sends("POST", "/front-door/rooms/r/messages"))
        assertFalse(AiNotice.sends("POST", "/front-door/rooms/r/read"))
    }
}
