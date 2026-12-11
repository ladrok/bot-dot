package dev.botdot.app.data

import kotlinx.coroutines.runBlocking
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class OpenAIProjectKeyTest {
    @Test fun anOlderServerKeepsItsExistingSetup() {
        val setup = Api.JSON.decodeFromString<SetupInfo>("""{"done":false,"claude":{"loggedIn":false}}""")
        assertFalse(setup.opensModelSetup)
    }

    @Test fun modelSetupOpensForChatgptAndReadsReadinessFromEitherServerVersion() {
        val setup = Api.JSON.decodeFromString<SetupInfo>(
            """{"done":false,"claude":{"loggedIn":false},"chatgpt":{},"openaiProjectKey":{"status":"disconnected"},"modelReady":true}""",
        )
        assertTrue(setup.opensModelSetup)
        assertTrue(setup.canFinishModelSetup)
        assertFalse(setup.copy(modelReady = false).canFinishModelSetup)
        assertTrue(setup.copy(modelReady = null, openaiProjectKey = null, chatgptReady = true).canFinishModelSetup)
        assertFalse(setup.copy(done = true).opensModelSetup)
    }

    @Test fun theProjectKeyHasItsOwnStatusAndCanFinishSetupWithoutClaude(): Unit = runBlocking {
        val server = MockWebServer()
        server.start()
        try {
            val api = Api(server.url("/").toString().trimEnd('/'))
            val endpoint = "/api/setup/openai-project-key"
            fun next(body: String) = server.enqueue(MockResponse.Builder().addHeader("Content-Type", "application/json").body(body).build())
            fun request(method: String, target: String = endpoint) = server.takeRequest().also {
                assertEquals(method to target, it.method to it.target)
            }
            next("""{"status":"ready","key":"…1234","modelCount":2}""")
            assertEquals("Connected (…1234)", api.saveOpenAIProjectKey("sk-proj-test-initial-1234").label)
            assertEquals("""{"key":"sk-proj-test-initial-1234"}""", request("PUT").body!!.utf8())

            next("""{"done":false,"claude":{"loggedIn":false},"modelReady":true,"openaiProjectKey":{"status":"ready","key":"…1234"}}""")
            val setup = api.setup()
            assertTrue(setup.opensModelSetup)
            assertFalse(setup.claude.loggedIn)
            assertEquals(true, setup.modelReady)
            assertEquals("…1234", setup.openaiProjectKey?.key)
            request("GET", "/api/setup?fresh")
            next("""{"done":true}""")
            api.finishSetup("Mira")
            assertEquals("""{"done":true,"chiefName":"Mira"}""", request("PUT", "/api/setup").body!!.utf8())

            next("""{"status":"ready","key":"…5678"}""")
            assertEquals("…5678", api.saveOpenAIProjectKey("sk-proj-test-rotation-5678").key)
            request("PUT")
            next("""{"status":"invalid","key":"…5678"}""")
            assertEquals("Key rejected (…5678)", api.openAIProjectKey().label)
            request("GET")
            next("""{"status":"ready","key":"…5678"}""")
            assertEquals("ready", api.verifyOpenAIProjectKey().status)
            request("POST")
            next("""{"status":"disconnected"}""")
            assertEquals("disconnected", api.removeOpenAIProjectKey().status)
            request("DELETE")
        } finally { server.close() }
    }

    @Test fun mistralUsesTheSameSetupAndConnectionContract(): Unit = runBlocking {
        val server = MockWebServer()
        server.start()
        try {
            val api = Api(server.url("/").toString().trimEnd('/'))
            val connection = ModelKeyConnection.Mistral
            val endpoint = "/api/setup/mistral-api-key"
            fun next(body: String) = server.enqueue(MockResponse.Builder().addHeader("Content-Type", "application/json").body(body).build())
            fun request(method: String) = server.takeRequest().also { assertEquals(method to endpoint, it.method to it.target) }
            next("""{"done":false,"claude":{"loggedIn":false},"modelReady":true,"mistralApiKey":{"status":"ready","key":"…1234"}}""")
            val setup = api.setup()
            assertTrue(setup.opensModelSetup)
            assertTrue(setup.canFinishModelSetup)
            assertEquals("Connected (…1234)", setup.mistralApiKey?.label)
            assertEquals("/api/setup?fresh", server.takeRequest().target)
            next("""{"status":"ready","key":"…5678","modelCount":1}""")
            val testKey = "TEST-KEY"
            assertEquals(1, api.saveModelApiKey(connection, testKey).modelCount)
            val payload = Api.JSON.decodeFromString<Map<String, String>>(request("PUT").body!!.utf8())
            assertEquals(mapOf("key" to testKey), payload)
            next("""{"status":"ready","key":"…5678"}""")
            assertEquals("…5678", api.verifyModelApiKey(connection).key)
            request("POST")
            next("""{"status":"disconnected"}""")
            assertEquals("disconnected", api.removeModelApiKey(connection).status)
            request("DELETE")
        } finally { server.close() }
    }
}
