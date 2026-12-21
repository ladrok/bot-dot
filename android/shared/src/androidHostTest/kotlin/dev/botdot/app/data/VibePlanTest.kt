package dev.botdot.app.data

import kotlinx.coroutines.runBlocking
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import org.junit.Assert.*
import org.junit.Test

class VibePlanTest {
    @Test fun setupAndModelsFollowTheServersDeviceSignIn(): Unit = runBlocking {
        assertNull(Api.JSON.decodeFromString<SetupInfo>("{}").vibePlan)
        val setup = Api.JSON.decodeFromString<SetupInfo>("""{"vibePlan":{"status":"disconnected"},"modelReady":false}""")
        assertTrue(setup.opensModelSetup)
        assertFalse(setup.canFinishModelSetup)
        val server = MockWebServer()
        server.start()
        try {
            val api = Api(server.url("/").toString().trimEnd('/'))
            fun next(body: String) = server.enqueue(MockResponse.Builder().addHeader("Content-Type", "application/json").body(body).build())
            fun request(method: String, path: String) {
                val req = server.takeRequest()
                assertEquals(method to "/api/setup/vibe-plan$path", req.method to req.target)
            }
            next("""{"status":"disconnected","login":{"url":"https://auth.mistral.ai/activate","code":"ABCD"}}""")
            assertEquals("ABCD", api.vibeStart().login?.code)
            request("POST", "/login")
            next("""{"status":"disconnected"}""")
            assertNull(api.vibeCancel().login)
            request("DELETE", "/login")
            next("""{"status":"ready","login":{"checking":true}}""")
            assertTrue(api.vibeStart().login!!.checking)
            request("POST", "/login")
            next("""{"status":"ready"}""")
            assertEquals("Connected", api.vibePlan().label)
            request("GET", "")
            next("""{"status":"disconnected"}""")
            assertEquals("Not connected", api.vibeSignOut().label)
            request("DELETE", "")
        } finally { server.close() }
    }
}
