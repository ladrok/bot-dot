package dev.botdot.app.data

import kotlinx.coroutines.runBlocking
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The Google sign-in of the Antigravity CLI (ADR 356, #2217): its setup field, its calls, and the names of its models. */
class GoogleSignInTest {
    @Test fun setupOffersTheSignInAndReadsReadinessFromTheServer() {
        val setup = Api.JSON.decodeFromString<SetupInfo>(
            """{"done":false,"claude":{"loggedIn":false},"modelReady":true,"agyGoogle":{"status":"ready","modelCount":3}}""",
        )
        assertTrue(setup.opensModelSetup)
        assertTrue(setup.canFinishModelSetup)
        assertEquals("Connected", setup.agyGoogle?.label)
        assertEquals("Not connected", GoogleSignIn().label)
        assertEquals("Sign in again", GoogleSignIn("invalid").label)
        assertEquals("Temporarily on hold", GoogleSignIn("limited").label)
        assertTrue(GoogleSignIn().available)
        // A server without the connection sends no field: Setup stays as it was.
        assertFalse(Api.JSON.decodeFromString<SetupInfo>("""{"done":false,"claude":{"loggedIn":false}}""").opensModelSetup)
    }

    @Test fun theSignInWaitsForTheCodeWithGooglesLinkAndEachCallGoesToItsEndpoint(): Unit = runBlocking {
        val server = MockWebServer()
        server.start()
        try {
            val api = Api(server.url("/").toString().trimEnd('/'))
            fun next(body: String) = server.enqueue(MockResponse.Builder().addHeader("Content-Type", "application/json").body(body).build())
            fun request(method: String, endpoint: String) = server.takeRequest().also { assertEquals(method to "/api$endpoint", it.method to it.target) }
            next("""{"status":"disconnected","signIn":{"link":"https://accounts.google.com/o/oauth2/v2/auth?state=s","expiresAt":"2030-01-01T00:00:00.000Z"}}""")
            val started = api.googleStart()
            assertEquals("https://accounts.google.com/o/oauth2/v2/auth?state=s", started.signIn?.link)
            request("POST", "/setup/agy-google/login")
            next("""{"status":"ready","modelCount":2}""")
            assertEquals("ready", api.googlePaste("4/0Abc-code").status)
            val payload = Api.JSON.decodeFromString<Map<String, String>>(request("POST", "/setup/agy-google/login/paste").body!!.utf8())
            assertEquals(mapOf("code" to "4/0Abc-code"), payload)
            next("""{"status":"ready","modelCount":2}""")
            assertEquals(2, api.googleCheck().modelCount)
            request("POST", "/setup/agy-google")
            next("""{"status":"disconnected"}""")
            assertNull(api.googleCancel().signIn)
            request("DELETE", "/setup/agy-google/login")
            next("""{"status":"disconnected"}""")
            assertEquals("disconnected", api.googleSignOut().status)
            request("DELETE", "/setup/agy-google")
        } finally { server.close() }
    }

    @Test fun aServerWhereGoogleCantRunSaysWhyAndDoesNotOpenModelSetupForIt() {
        val setup = Api.JSON.decodeFromString<SetupInfo>(
            """{"done":false,"claude":{"loggedIn":false},"agyGoogle":{"status":"unavailable","reason":"botdot is getting Google sign-in ready."}}""",
        )
        val google = setup.agyGoogle!!
        assertFalse(google.available)
        assertEquals("Not available", google.label)
        assertEquals("botdot is getting Google sign-in ready.", google.reason)
        assertFalse(setup.opensModelSetup)
    }
}
