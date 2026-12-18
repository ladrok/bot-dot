package dev.botdot.app.data

import kotlin.test.AfterTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/** The account's language and Advanced as the phones follow them on the feed (AccountSync, #2433): on "hello", and the language on its event. */
class AccountSyncTest {
    @AfterTest fun reset() {
        I18n.use("en", null)
        Advanced.take(null, null)
    }

    private fun ev(type: String, data: Map<String, String> = emptyMap()) = FeedEvent(null, type, JsonObject(data.mapValues { JsonPrimitive(it.value) }))

    private fun server(language: String = "pl", advanced: Boolean = false) = FakeServer { t ->
        when (t.path) {
            "/api/version" -> 200 to """{"features":["language","languages","advanced"]}"""
            "/api/settings" -> 200 to """{"settings":{"language":"$language","advanced":$advanced},"models":[],"efforts":[]}"""
            "/api/i18n/$language" -> 200 to """{"strings":{"Saved":"Zapisano"},"languages":[{"code":"en","name":"English"},{"code":"pl","name":"Polski"}]}"""
            else -> 404 to "{}"
        }
    }

    @Test fun helloReadsTheLanguageAndAdvanced() = runTest {
        val s = server()
        AccountSync.follow(s.api, ev("hello"))
        assertEquals("pl", I18n.language)
        assertEquals("Zapisano", tr("Saved"))
        assertFalse(Advanced.on.value, "Advanced off on the account: the technical rows go")
    }

    @Test fun aLanguageChangeFromAnotherAppReadsTheLanguageOnly() = runTest {
        I18n.use("en", null, listOf(I18n.Language("en", "English"), I18n.Language("pl", "Polski")))
        val s = server()
        AccountSync.follow(s.api, ev("language", mapOf("language" to "pl")))
        assertEquals("pl", I18n.language)
        assertTrue(Advanced.on.value, "Advanced is read on hello, not on a language change")
    }

    @Test fun aBotdotThatDoesntAnswerLeavesTheLanguage() = runTest {
        I18n.use("pl", null, listOf(I18n.Language("en", "English"), I18n.Language("pl", "Polski")))
        AccountSync.follow(FakeServer { 503 to "{}" }.api, ev("hello"))
        assertEquals("pl", I18n.language)
    }

    @Test fun anyOtherEventAsksNothing() = runTest {
        val s = server()
        assertFalse(AccountSync.asks(ev("run_finished")))
        AccountSync.follow(s.api, ev("run_finished"))
        assertTrue(s.sent().isEmpty())
        assertEquals("en", I18n.language)
    }
}
