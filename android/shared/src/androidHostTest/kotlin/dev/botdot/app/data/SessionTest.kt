package dev.botdot.app.data

import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Before
import org.junit.Test

/**
 * The app's session with the front door (ADR 028, #468), against a stand-in front door: it signs in once (in the
 * browser, handed back as a code), every request and the feed carry the session, it is kept across a restart, a session that was ended
 * sends the app back to sign-in, and "Sign out everywhere" ends it.
 */
class SessionTest {
    private lateinit var door: MockWebServer
    private lateinit var url: String
    /** What the phone keeps: here in memory, on the phone in its private preferences. */
    private val kept = mutableMapOf<String, String>()
    private val keep = object : Session.Keep {
        override fun read(server: String) = kept[server]
        override fun write(server: String, token: String?) { if (token == null) kept.remove(server) else kept[server] = token }
    }

    @Before fun start() {
        door = MockWebServer()
        door.start()
        url = door.url("/").toString().trimEnd('/')
    }

    @After fun stop() = door.close()

    private fun json(body: String, code: Int = 200, vararg headers: Pair<String, String>) =
        MockResponse.Builder().code(code).addHeader("Content-Type", "application/json").apply { headers.forEach { addHeader(it.first, it.second) } }.body(body).build()
    private val signInFirst = """{"error":"Sign in first.","signIn":"/sign-in"}"""
    /** A sign-in in the browser handed back: the code at botdot://signed-in, and the secret this app kept. */
    private val code = "c".repeat(43)
    private val verifier = "v".repeat(43)

    private suspend fun signIn(api: Api): String {
        door.enqueue(json("""{"ok":true,"account":"ann"}""", 200, "Set-Cookie" to "botdot_session=s3cret; Path=/; HttpOnly; SameSite=Lax; Max-Age=34560000; Secure"))
        val account = api.finishSignIn(code, verifier)
        val s = door.takeRequest()
        assertEquals("POST" to "/sign-in/handoff", s.method to s.target)
        assertEquals("1", s.headers["X-Bot-Dot"])
        val body = Api.JSON.parseToJsonElement(s.body!!.utf8()).jsonObject
        assertEquals(code, body["code"]!!.jsonPrimitive.content)
        assertEquals(verifier, body["verifier"]!!.jsonPrimitive.content)
        return account
    }

    private suspend fun refused(api: Api) {
        try { api.bots(); fail("not signed in") } catch (e: ApiException) { assertEquals(401, e.status) }
    }

    @Test fun signsInOnceWithThePasskeyAndEveryRequestCarriesTheSession() = runBlocking {
        val session = Session(keep)
        val api = Api(url, session)
        // Not signed in: the front door asks for it, and the app knows to show its sign-in.
        door.enqueue(json(signInFirst, 401))
        refused(api)
        assertNull(door.takeRequest().headers["Cookie"])
        assertEquals(url, session.signInNeeded.value)

        assertEquals("ann", signIn(api))
        assertNull(session.signInNeeded.value)

        door.enqueue(json("[]"))
        api.bots()
        assertEquals("botdot_session=s3cret", door.takeRequest().headers["Cookie"])
        // The feed carries it too.
        door.enqueue(MockResponse.Builder().addHeader("Content-Type", "text/event-stream").body("id: 1\nevent: hello\ndata: {}\n\n").build())
        withTimeout(5000) { api.feed(null).first() }
        val feed = door.takeRequest()
        assertEquals("/api/events?guarded=1", feed.target)
        assertEquals("botdot_session=s3cret", feed.headers["Cookie"])
    }

    @Test fun theSessionIsKeptAcrossARestartAndGoesOnlyToItsOwnServer() = runBlocking {
        signIn(Api(url, Session(keep)))
        // The app starts again: a new session over what the phone kept.
        val again = Api(url, Session(keep))
        door.enqueue(json("[]"))
        again.bots()
        assertEquals("botdot_session=s3cret", door.takeRequest().headers["Cookie"])

        // Another server is never sent it.
        val other = MockWebServer().apply { start() }
        try {
            other.enqueue(json("[]"))
            Api(other.url("/").toString().trimEnd('/'), Session(keep)).bots()
            assertNull(other.takeRequest().headers["Cookie"])
        } finally { other.close() }
    }

    @Test fun aSessionEndedElsewhereSendsTheAppBackToSignIn() = runBlocking {
        val session = Session(keep)
        val api = Api(url, session)
        signIn(api)
        // Signed out everywhere from the web page: the front door no longer knows this session.
        door.enqueue(json(signInFirst, 401))
        refused(api)
        assertEquals("botdot_session=s3cret", door.takeRequest().headers["Cookie"])
        assertEquals(url, session.signInNeeded.value)
        assertTrue(kept.isEmpty())
        door.enqueue(json(signInFirst, 401))
        refused(api)
        assertNull("an ended session is not sent again", door.takeRequest().headers["Cookie"])

        // A 401 of botdot's own, with no sign-in in it, ends no session.
        signIn(api)
        door.enqueue(json("""{"error":"Wrong code"}""", 401))
        refused(api)
        door.takeRequest()
        assertNull(session.signInNeeded.value)
        assertFalse(kept.isEmpty())
    }

    @Test fun aRequestThatCarriedNoSessionEndsNoneThePhoneCouldNotRead() = runBlocking {
        // An iPhone that is locked: the session is there, and can't be read (#2635).
        var locked = true
        var writes = 0
        val session = Session(object : Session.Keep {
            override fun read(server: String) = if (locked) null else kept[server]
            override fun write(server: String, token: String?) { writes++; keep.write(server, token) }
        })
        kept[url] = "s3cret"
        val api = Api(url, session)
        door.enqueue(json(signInFirst, 401))
        refused(api)
        assertNull(door.takeRequest().headers["Cookie"])
        assertEquals("nothing is written", 0, writes)
        assertEquals("the app still knows it needs a sign-in", url, session.signInNeeded.value)
        // Unlocked, the session is there and goes with the next request.
        locked = false
        door.enqueue(json("[]"))
        api.bots()
        assertEquals("botdot_session=s3cret", door.takeRequest().headers["Cookie"])
    }

    @Test fun signOutEverywhereEndsTheSession() = runBlocking {
        val session = Session(keep)
        val api = Api(url, session)
        signIn(api)
        door.enqueue(json("""{"ok":true,"ended":3}""", 200, "Set-Cookie" to "botdot_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0"))
        api.signOutEverywhere()
        val r = door.takeRequest()
        assertEquals("POST" to "/sign-out-everywhere", r.method to r.target)
        assertEquals("1", r.headers["X-Bot-Dot"])
        assertEquals("botdot_session=s3cret", r.headers["Cookie"])
        assertTrue(kept.isEmpty())
        assertEquals(url, session.signInNeeded.value)
    }

    @Test fun aPausedAccountShowsItsScreenAndSigningOutLeavesItForTheSignIn() = runBlocking {
        val session = Session(keep)
        val api = Api(url, session)
        signIn(api)
        val paused = """{"error":"Your account is paused by the admin.","paused":true}"""
        door.enqueue(json(paused, 503))
        try { api.bots(); fail("paused") } catch (e: ApiException) { assertEquals(503, e.status) }
        door.takeRequest()
        assertEquals(url, session.paused.value)
        // The front door's own routes answer a paused account too: still paused.
        door.enqueue(json("""{"account":"ann","admin":false}"""))
        api.frontDoorSession()
        door.takeRequest()
        assertEquals(url, session.paused.value)
        // A 503 that is not the paused answer (a gateway) says nothing of it.
        door.enqueue(json("""{"error":"Your account is starting.","starting":true}""", 503))
        try { api.bots(); fail("starting") } catch (e: ApiException) { assertEquals(503, e.status) }
        door.takeRequest()
        assertNull(session.paused.value)
        door.enqueue(json(paused, 503))
        runCatching { api.bots() }
        door.takeRequest()
        assertEquals(url, session.paused.value)
        // "Use another account": this phone signs out, and the sign-in takes the paused screen's place.
        door.enqueue(json("""{"ok":true}""", 200, "Set-Cookie" to "botdot_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0"))
        api.signOut()
        val r = door.takeRequest()
        assertEquals("POST" to "/sign-out", r.method to r.target)
        assertEquals("1", r.headers["X-Bot-Dot"])
        assertEquals("botdot_session=s3cret", r.headers["Cookie"])
        assertTrue(kept.isEmpty())
        assertNull(session.paused.value)
        assertEquals(url, session.signInNeeded.value)
    }

    @Test fun aResumedAccountLeavesThePausedScreen() = runBlocking {
        val session = Session(keep)
        val api = Api(url, session)
        signIn(api)
        door.enqueue(json("""{"error":"Your account is paused by the admin.","paused":true}""", 503))
        runCatching { api.bots() }
        door.takeRequest()
        assertEquals(url, session.paused.value)
        door.enqueue(json("[]"))
        api.bots()
        door.takeRequest()
        assertNull(session.paused.value)
    }

    @Test fun aCodeTheFrontDoorDidNotTakeSaysWhy() = runBlocking {
        val api = Api(url, Session(keep))
        door.enqueue(json("""{"error":"That sign-in didn't come from this app. Sign in again."}""", 401))
        try { api.finishSignIn(code, verifier); fail("refused") } catch (e: ApiException) {
            assertEquals("That sign-in didn't come from this app. Sign in again.", e.message)
        }
        assertTrue(kept.isEmpty())
    }
}
