package dev.botdot.app.data

import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.booleanPreferencesKey
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.emptyPreferences
import androidx.datastore.preferences.core.intPreferencesKey
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue
import kotlinx.coroutines.flow.MutableStateFlow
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
        assertEquals("Your bots send your messages, files and what they read for you to the provider of the AI model they use: Anthropic for Claude, OpenAI for ChatGPT, Mistral, Google, or another provider you connect to botdot. If Jev is on for your server, some of it also goes to OpenRouter and TypeSafe. In a voice conversation, what you say and the replies also go to ElevenLabs.", AiNotice.text)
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
}
