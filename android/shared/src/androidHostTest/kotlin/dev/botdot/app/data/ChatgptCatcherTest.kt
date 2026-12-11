package dev.botdot.app.data

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.net.ConnectException
import java.net.InetAddress
import java.net.Socket

/** The phone catches the redirect of a ChatGPT sign-in on a server that is not here (#2200, ADR 346). */
class ChatgptCatcherTest {
    private val words = ChatgptCatcher.Words("not done", "not the answer", "Back to botdot")

    private fun signedIn(@Suppress("UNUSED_PARAMETER") address: String) = ChatgptCatcher.Reply(true, "Signed in. You can close this tab.")

    private suspend fun connect(port: Int): Socket = withContext(Dispatchers.IO) { Socket(InetAddress.getByAddress(byteArrayOf(127, 0, 0, 1)), port) }

    // What the browser got for [request], read to the end.
    private suspend fun ask(port: Int, request: String): String = withContext(Dispatchers.IO) {
        connect(port).use {
            it.getOutputStream().apply { write(request.toByteArray()); flush() }
            it.getInputStream().readBytes().toString(Charsets.UTF_8)
        }
    }

    private fun get(target: String, port: Int, host: String = "127.0.0.1:$port") = "GET $target HTTP/1.1\r\nHost: $host\r\nConnection: close\r\n\r\n"

    @Test fun onlyOpenAisSignInWithThePastedBackRedirectStartsListening() {
        val ok = "https://auth.openai.com/api/accounts/authorize?client_id=c&redirect_uri=http%3A%2F%2F127.0.0.1%3A41735%2Fauth%2Fcallback&state=s"
        assertTrue(ChatgptCatcher.isSignIn(ok))
        for (other in listOf(
            "https://auth.openai.com/api/accounts/authorize?client_id=c&redirect_uri=http%3A%2F%2F127.0.0.1%3A4700%2Fauth%2Fcallback&state=s",
            "https://auth.openai.com/api/accounts/authorize?client_id=c&redirect_uri=http%3A%2F%2Flocalhost%3A41735%2Fauth%2Fcallback&state=s",
            "https://auth.openai.com/api/accounts/authorize?redirect_uri=http%3A%2F%2F127.0.0.1%3A41735%2Fauth%2Fcallback",
            "https://example.com/api/accounts/authorize?redirect_uri=http%3A%2F%2F127.0.0.1%3A41735%2Fauth%2Fcallback&state=s",
            "http://auth.openai.com/api/accounts/authorize?redirect_uri=http%3A%2F%2F127.0.0.1%3A41735%2Fauth%2Fcallback&state=s",
            "https://chatgpt.com/", "not an address",
        )) assertFalse(other, ChatgptCatcher.isSignIn(other))
    }

    @Test fun theListenerIsOnThePhonesLoopbackAddressAloneAndABusyPortIsNoListener() {
        val first = ChatgptCatcher.bind(0)
        assertNotNull(first)
        first!!.use {
            assertTrue(it.inetAddress.isLoopbackAddress)
            assertEquals("127.0.0.1", it.inetAddress.hostAddress)
            assertNull("the port is taken: the owner pastes the address instead", ChatgptCatcher.bind(it.localPort))
        }
    }

    @Test fun theCallbackIsSentOnWholeAndThePageSaysWhatTheServerSaid(): Unit = runBlocking {
        val server = ChatgptCatcher.bind(0)!!
        val sent = CompletableDeferred<String>()
        val ended = async { ChatgptCatcher.run(server, 10_000, words) { sent.complete(it); signedIn(it) } }
        val answer = ask(server.localPort, get("/auth/callback?code=c&state=s&client_id=oaiapp_x", server.localPort))
        assertEquals(ChatgptCatcher.Ended.ANSWERED, ended.await())
        assertEquals("http://127.0.0.1:41735/auth/callback?code=c&state=s&client_id=oaiapp_x", sent.await())
        assertTrue(answer, answer.startsWith("HTTP/1.1 200 OK"))
        assertTrue(answer.contains("Signed in. You can close this tab."))
        assertTrue("the page brings the app back", answer.contains("href=\"botdot://chatgpt\">Back to botdot<"))
        assertTrue(answer.lowercase().contains("cache-control: no-store"))
        assertTrue(answer.lowercase().contains("referrer-policy: no-referrer"))
    }

    @Test fun whatTheServerRefusesIsShownEscapedAndTheStateIsTheServersToCheck(): Unit = runBlocking {
        val server = ChatgptCatcher.bind(0)!!
        var calls = 0
        val ended = async { ChatgptCatcher.run(server, 10_000, words) { calls++; ChatgptCatcher.Reply(false, "Unknown <b>or</b> expired sign-in") } }
        val answer = ask(server.localPort, get("/auth/callback?code=c&state=someone-else", server.localPort))
        assertEquals(ChatgptCatcher.Ended.ANSWERED, ended.await())
        assertEquals("the app checks no OAuth value itself", 1, calls)
        assertTrue(answer, answer.startsWith("HTTP/1.1 400"))
        assertTrue(answer.contains("Unknown &lt;b&gt;or&lt;/b&gt; expired sign-in"))
        assertFalse("no way back for a sign-in that did not finish", answer.contains("botdot://chatgpt"))
    }

    @Test fun anotherPathABareCallbackOrAnotherMethodIsNotSentOnAndEndsTheListening(): Unit = runBlocking {
        for (request in listOf("GET /favicon.ico HTTP/1.1", "GET /auth/callback HTTP/1.1", "POST /auth/callback?code=c&state=s HTTP/1.1")) {
            val server = ChatgptCatcher.bind(0)!!
            var calls = 0
            val ended = async { ChatgptCatcher.run(server, 10_000, words) { calls++; signedIn(it) } }
            val answer = ask(server.localPort, "$request\r\nHost: 127.0.0.1:${server.localPort}\r\n\r\n")
            assertEquals(request, ChatgptCatcher.Ended.ANSWERED, ended.await())
            assertEquals(request, 0, calls)
            assertTrue(request, answer.startsWith("HTTP/1.1 400") && answer.contains("not the answer"))
        }
    }

    @Test fun aRequestForAnotherHostIsAPageOfAnotherSiteAndIsNotSentOn(): Unit = runBlocking {
        val server = ChatgptCatcher.bind(0)!!
        var calls = 0
        val ended = async { ChatgptCatcher.run(server, 10_000, words) { calls++; signedIn(it) } }
        val answer = ask(server.localPort, get("/auth/callback?code=c&state=s", server.localPort, host = "evil.example:41735"))
        assertEquals(ChatgptCatcher.Ended.ANSWERED, ended.await())
        assertEquals(0, calls)
        assertTrue(answer.contains("not done"))
        val local = ChatgptCatcher.bind(0)!!
        val again = async { ChatgptCatcher.run(local, 10_000, words) { calls++; signedIn(it) } }
        ask(local.localPort, get("/auth/callback?code=c&state=s", local.localPort, host = "localhost:${local.localPort}"))
        again.await()
        assertEquals("localhost is this phone too", 1, calls)
    }

    @Test fun afterOneRequestNothingListensAndASecondOneIsRefused(): Unit = runBlocking {
        val server = ChatgptCatcher.bind(0)!!
        val port = server.localPort
        val ended = async { ChatgptCatcher.run(server, 10_000, words) { signedIn(it) } }
        ask(port, get("/auth/callback?code=c&state=s", port))
        ended.await()
        var refused = false
        try { connect(port).close() } catch (_: ConnectException) { refused = true }
        assertTrue("the port is closed", refused)
    }

    @Test fun aConnectionThatSendsNothingIsNotARequestAndTheRealOneStillComes(): Unit = runBlocking {
        val server = ChatgptCatcher.bind(0)!!
        val ended = async { ChatgptCatcher.run(server, 20_000, words) { signedIn(it) } }
        connect(server.localPort).close()
        val answer = ask(server.localPort, get("/auth/callback?code=c&state=s", server.localPort))
        assertTrue(answer.contains("Signed in."))
        assertEquals(ChatgptCatcher.Ended.ANSWERED, ended.await())
    }

    @Test fun withNoRequestItStopsAtItsTimeAndWhenCancelled(): Unit = runBlocking {
        assertEquals(ChatgptCatcher.Ended.TIMED_OUT, ChatgptCatcher.run(ChatgptCatcher.bind(0)!!, 200, words) { signedIn(it) })
        val server = ChatgptCatcher.bind(0)!!
        val port = server.localPort
        val job = launch(Dispatchers.Default) { ChatgptCatcher.run(server, 60_000, words) { signedIn(it) } }
        delay(300)
        withTimeout(5_000) { job.cancelAndJoin() }
        assertTrue("the listener went with the attempt", server.isClosed)
        var refused = false
        try { connect(port).close() } catch (_: ConnectException) { refused = true }
        assertTrue(refused)
    }

    @Test fun theLoginSaysThePhoneCatchesAndTheServersAnswerIsThePlanWithThePagesWords(): Unit = runBlocking {
        val server = MockWebServer()
        server.start()
        try {
            val api = Api(server.url("/").toString().trimEnd('/'))
            val json = { body: String -> MockResponse.Builder().addHeader("Content-Type", "application/json").body(body).build() }
            server.enqueue(json("""{"url":"https://auth.openai.com/api/accounts/authorize?x=1","paste":true,"catching":true}"""))
            val link = api.chatgptLogin(null, false, catching = true)
            assertTrue(link.paste && link.catching)
            assertEquals("""{"catching":true}""", server.takeRequest().body!!.utf8())
            server.enqueue(json("""{"url":"http://127.0.0.1:4700/auth/chatgpt?start=k"}"""))
            assertFalse(api.chatgptLogin(null, false).catching)
            assertEquals("{}", server.takeRequest().body!!.utf8())
            server.enqueue(json("{}"))
            api.chatgptCatching(false)
            val put = server.takeRequest()
            assertEquals("PUT" to "/api/setup/chatgpt/login/catch", put.method to put.target)
            assertEquals("""{"catching":false}""", put.body!!.utf8())
            server.enqueue(json("""{"connections":[],"signingIn":false,"signInResult":"ready","message":"Signed in. Close this tab."}"""))
            assertEquals("Signed in. Close this tab.", api.chatgptPaste("http://127.0.0.1:41735/auth/callback?code=c&state=s").message)
            val waiting = Api.JSON.decodeFromString<ChatgptPlan>("""{"connections":[],"signingIn":true,"pasteBack":true,"catching":true,"signInResult":null}""")
            assertTrue(waiting.catching)
            assertFalse(Api.JSON.decodeFromString<ChatgptPlan>("""{"connections":[],"signingIn":true,"pasteBack":true,"signInResult":null}""").catching)
        } finally {
            server.close()
        }
    }
    private fun plan(json: String) = Api.JSON.decodeFromString<ChatgptPlan>(json)

    @Test fun theListenerIsWantedOnlyWhileAPastedBackSignInWaits() {
        assertTrue(ChatgptCatcher.pending(plan("""{"signingIn":true,"pasteBack":true,"catching":true}""")))
        // Pasted by hand, cancelled, expired or finished on the web page: the server waits for nothing.
        assertFalse(ChatgptCatcher.pending(plan("""{"signingIn":false,"signInResult":"ready"}""")))
        assertFalse(ChatgptCatcher.pending(plan("""{"signingIn":false,"signInResult":"failed"}""")))
        // A sign-in the browser finishes on the server's own computer has nothing to paste back.
        assertFalse(ChatgptCatcher.pending(plan("""{"signingIn":true,"pasteBack":false}""")))
    }

    @Test fun aCancelledListenerGivesItsPortBackAtOnce() = runBlocking {
        val server = ChatgptCatcher.bind(0)!!
        val port = server.localPort
        val job = launch { ChatgptCatcher.run(server, 60_000, words) { signedIn(it) } }
        delay(200)
        withTimeout(5_000) { job.cancelAndJoin() }
        ChatgptCatcher.bind(port)!!.close()
    }

    @Test fun theBrowserIsToldItWorkedOnlyWhereTheSignInDid() {
        fun said(json: String) = ChatgptCatcher.reply(plan(json), "signed in", "not done")
        val ready = said("""{"signingIn":false,"signInResult":"ready","message":"Signed in. Close this tab."}""")
        assertTrue(ready.done)
        assertEquals("Signed in. Close this tab.", ready.message)
        assertEquals("signed in", said("""{"signingIn":false,"signInResult":"ready"}""").message)
        // The paste call answers 200 for a sign-in that ended without a connection too.
        for (result in listOf("denied", "failed", "consent_required", "ineligible")) {
            val reply = said("""{"signingIn":false,"signInResult":"$result","message":"ChatGPT sign-in did not finish."}""")
            assertFalse(result, reply.done)
            assertEquals("ChatGPT sign-in did not finish.", reply.message)
        }
        assertEquals("not done", said("""{"signingIn":false,"signInResult":"denied"}""").message)
        assertFalse(said("""{"signingIn":true,"signInResult":null}""").done)
    }
}
