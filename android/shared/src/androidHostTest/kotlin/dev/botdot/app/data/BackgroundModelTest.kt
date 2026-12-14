package dev.botdot.app.data

import kotlinx.coroutines.runBlocking
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The background model (ADR 357, `background-model`; docs/api.md, Settings): the model of botdot's short background calls,
 * chosen from every connected provider's models but Google's, Automatic first. `test/background-model.test.js` holds the
 * server's side and the web page's.
 */
class BackgroundModelTest {
    private val plan = "chatgpt:chatgpt-plan-0123456789abcdef:gpt-5.5-mini"
    private fun info(helper: String?) = Api.JSON.decodeFromString<SettingsInfo>("""{
        "settings":{"defaultModel":"agy:google:gemini-3","defaultEffort":"","chiefModel":"","chiefEffort":""${helper?.let { ",\"backgroundModel\":\"$it\"" } ?: ""}},
        "models":[
            {"id":"haiku","label":"Haiku (latest)","group":"Always the newest","effort":false},
            {"id":"$plan","label":"GPT-5.5 mini","group":"ChatGPT","provider":"chatgpt:chatgpt-plan-0123456789abcdef","effort":true,"efforts":["low"]},
            {"id":"agy:google:gemini-3","label":"Gemini 3","group":"Google","provider":"agy-google","effort":false,"efforts":[]},
            {"id":"agy:gemini-pilot","label":"Gemini pilot","group":"Google","effort":false,"efforts":[]}],
        "efforts":[{"id":"low","label":"Low"}],
        "providers":[]
    }""")

    @Test fun everyModelButGooglesIsOfferedAutomaticFirst() {
        val options = AppSettingsRules.backgroundModels(info(""))
        assertEquals(listOf("", "haiku", plan), options.map { it.id })
        assertEquals("Automatic choice", options.first().label)
        assertEquals("ChatGPT", options.last().group)
    }

    @Test fun theRowSaysAutomaticOrTheChosenModel() {
        assertEquals("Automatic choice", AppSettingsRules.backgroundModelLabel(info("")))
        assertEquals("a server without it", "Automatic choice", AppSettingsRules.backgroundModelLabel(info(null)))
        assertTrue(AppSettingsRules.backgroundModelLabel(info(plan)).contains("GPT-5.5 mini"))
        assertEquals("Automatic choice", AppSettingsRules.backgroundModelLabel(info("provider:removed:small")))
        assertTrue(AppSettingsRules.showsBackgroundModel(listOf("background-model")))
        assertFalse(AppSettingsRules.showsBackgroundModel(listOf("chatgpt-plan")))
        assertFalse(AppSettingsRules.showsBackgroundModel(null))
    }

    @Test fun itIsSentOnlyWhenSetAndAnOlderServerGetsNone() = runBlocking {
        val server = MockWebServer()
        server.start()
        try {
            val api = Api(server.url("/").toString().trimEnd('/'))
            val answer = MockResponse.Builder().addHeader("Content-Type", "application/json")
                .body("""{"settings":{"defaultModel":"","backgroundModel":"$plan"},"models":[]}""")
            server.enqueue(answer.build())
            assertEquals(plan, api.saveSettings(AppSettings(backgroundModel = plan)).settings.backgroundModel)
            assertTrue(server.takeRequest().body!!.utf8().contains("\"backgroundModel\":\"$plan\""))
            server.enqueue(answer.build())
            api.saveSettings(AppSettings(defaultModel = "opus"))
            assertFalse(server.takeRequest().body!!.utf8().contains("backgroundModel"))
        } finally { server.close() }
    }
}
