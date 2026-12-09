package dev.botdot.app.data

import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class CustomResponsesTest {
    @Test fun connectionDiscoveryAndChangesKeepTheKeyWriteOnly(): Unit = runBlocking {
        val server = MockWebServer()
        server.start()
        try {
            val api = Api(server.url("/").toString().trimEnd('/'))
            val endpoint = "/api/setup/custom-responses"
            val id = "custom-responses-0123456789abcdef"
            val url = "https://models.example.org/team/v1"
            val model = "team/model:latest"
            val settingsId = "codex:$id:$model"
            val entry = """{"id":"$id","name":"Team","baseUrl":"$url","model":"$model","hasKey":true}"""
            fun next(body: String) = server.enqueue(MockResponse.Builder().addHeader("Content-Type", "application/json").body(body).build())
            fun request(method: String, target: String) = server.takeRequest().also {
                assertEquals(method to target, it.method to it.target)
            }
            next("""{"done":false,"modelReady":true,"customResponses":[$entry]}""")
            val setup = api.setup()
            assertTrue(setup.opensModelSetup)
            assertTrue(setup.customResponses!!.single().hasKey)
            assertEquals("responses", setup.customResponses.single().protocol)
            request("GET", "/api/setup?fresh")
            assertFalse(Api.JSON.decodeFromString<SetupInfo>("{}").opensModelSetup)

            next("""{"models":["$model"]}""")
            assertEquals(listOf(model), api.discoverResponsesModels(id, url, null))
            val discovery = Api.JSON.parseToJsonElement(request("POST", "$endpoint/models").body!!.utf8()).jsonObject
            assertEquals(id, discovery["id"]?.jsonPrimitive?.content)
            assertNull(discovery["key"])

            val chatEntry = entry.dropLast(1) + ""","protocol":"chat-completions","capabilities":{"streamingText":true,"functionTools":true}}"""
            next("""{"connections":[$chatEntry]}""")
            val saved = api.saveCustomResponses(id, "Team", url, model, "", "chat-completions").single()
            assertEquals(model, saved.model)
            assertEquals("chat-completions", saved.protocol)
            assertEquals(CustomModelCapabilities(streamingText = true, functionTools = true), saved.capabilities)
            val edit = Api.JSON.parseToJsonElement(request("PUT", "$endpoint/$id").body!!.utf8()).jsonObject
            assertEquals("", edit["key"]?.jsonPrimitive?.content)
            assertEquals(model, edit["model"]?.jsonPrimitive?.content)
            assertEquals("chat-completions", edit["protocol"]?.jsonPrimitive?.content)

            next("""{"connections":[]}""")
            assertTrue(api.removeCustomResponses(id).isEmpty())
            request("DELETE", "$endpoint/$id")
            assertFalse(SettingsInfo().canThink(settingsId))
            assertEquals(model, SettingsInfo().modelLabel(settingsId))
        } finally { server.close() }
    }
}
