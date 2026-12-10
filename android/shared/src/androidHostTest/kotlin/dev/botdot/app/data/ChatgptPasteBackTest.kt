package dev.botdot.app.data

import kotlinx.coroutines.runBlocking
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** Sign-in with a ChatGPT plan on a server the phone's browser is not on: the owner pastes the address back (#2195). */
class ChatgptPasteBackTest {
    @Test fun anAttemptWaitingForAPastedAddressSaysSoAndAnOlderServerDoesNot() {
        val waiting = Api.JSON.decodeFromString<ChatgptPlan>("""{"connections":[],"signingIn":true,"pasteBack":true,"signInResult":null}""")
        assertTrue(waiting.signingIn)
        assertTrue(waiting.pasteBack)
        assertFalse(Api.JSON.decodeFromString<ChatgptPlan>("""{"connections":[],"signingIn":true,"signInResult":null}""").pasteBack)
        assertTrue(Api.JSON.decodeFromString<LoginLink>("""{"url":"https://auth.openai.com/api/accounts/authorize?x=1","paste":true}""").paste)
        assertFalse(Api.JSON.decodeFromString<LoginLink>("""{"url":"http://127.0.0.1:4700/auth/chatgpt?start=k"}""").paste)
    }

    @Test fun thePastedAddressIsSentToTheServerAndItsAnswerIsThePlan(): Unit = runBlocking {
        val server = MockWebServer()
        server.start()
        try {
            val api = Api(server.url("/").toString().trimEnd('/'))
            server.enqueue(
                MockResponse.Builder().addHeader("Content-Type", "application/json")
                    .body("""{"connections":[],"signingIn":false,"signInResult":"ready"}""").build(),
            )
            val address = "http://127.0.0.1:41735/auth/callback?code=c&state=s"
            val plan = api.chatgptPaste(address)
            assertEquals("ready", plan.signInResult)
            assertFalse(plan.signingIn)
            val sent = server.takeRequest()
            assertEquals("POST" to "/api/setup/chatgpt/login/paste", sent.method to sent.target)
            assertEquals("""{"address":"$address"}""", sent.body!!.utf8())
        } finally {
            server.close()
        }
    }
}
