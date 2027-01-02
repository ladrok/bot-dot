package dev.botdot.app.data

import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Before
import org.junit.Test

/**
 * Feedback beside Settings (#216, ADR 048), against a stand-in front door: shown only when the front door says it goes
 * to an admin page, sent to the front door's own route with the kind and the text, and a refusal or a failed send
 * says why in words the form shows while it keeps the text.
 */
class FeedbackTest {
    private lateinit var door: MockWebServer
    private lateinit var api: Api

    @Before fun start() {
        door = MockWebServer()
        door.start()
        api = Api(door.url("/").toString().trimEnd('/'))
    }

    @After fun stop() = door.close()

    private fun json(body: String, code: Int = 200) =
        MockResponse.Builder().code(code).addHeader("Content-Type", "application/json").body(body).build()

    @Test fun showsOnlyWhenTheFrontDoorSaysFeedbackGoesToAnAdminPage() = runBlocking {
        door.enqueue(json("""{"admin":false,"feedback":true}"""))
        val session = api.frontDoorSession()
        val r = door.takeRequest()
        assertEquals("GET" to "/front-door/session", r.method to r.target)
        assertTrue(Feedback.on(listOf("accounts"), session))
        assertFalse("no front door", Feedback.on(emptyList(), session))
        assertFalse("an older front door", Feedback.on(listOf("accounts"), Api.JSON.parseToJsonElement("""{"admin":true}""").jsonObject))
        assertFalse("a machine of one account", Feedback.on(listOf("accounts"), Api.JSON.parseToJsonElement("""{"feedback":false}""").jsonObject))
        assertFalse("not a boolean", Feedback.on(listOf("accounts"), Api.JSON.parseToJsonElement("""{"feedback":"true"}""").jsonObject))
        assertFalse("no answer", Feedback.on(listOf("accounts"), null))
    }

    @Test fun theFormSaysTheDevelopersReadItWhenTheFrontDoorSendsFeedbackThere() {
        fun session(json: String) = Api.JSON.parseToJsonElement(json).jsonObject
        assertTrue(Feedback.toDevelopers(session("""{"feedback":true,"feedbackTo":"developers"}""")))
        assertFalse("an admin page", Feedback.toDevelopers(session("""{"feedback":true,"feedbackTo":"admin"}""")))
        assertFalse("an older front door", Feedback.toDevelopers(session("""{"feedback":true}""")))
        assertFalse("no answer", Feedback.toDevelopers(null))
        val said = Feedback.intro(shotsOn = true, developers = true)
        assertTrue(said, said.startsWith("botdot's developers read it."))
        assertTrue(said, "published without personal details" in said && "screenshots never are" in said)
        assertEquals(said, Feedback.intro(shotsOn = false, developers = true))
        assertTrue(said, said.endsWith("Also sent: which app you use, botdot's version and a random id. A self-hosted machine adds its own random token, a managed one your account's name and the time."))
        val admin = "Also sent: your account's name, the time, which app you use and botdot's version."
        assertEquals("The admin of this machine reads it. $admin", Feedback.intro(shotsOn = false))
        assertEquals("The admin of this machine reads it and sees each screenshot whole, as it is. $admin", Feedback.intro(shotsOn = true))
    }

    @Test fun sendsTheKindAndTheTextToTheFrontDoor() = runBlocking {
        for ((kind, text) in listOf(Feedback.Kind.BUG to "Approve button does nothing on my phone", Feedback.Kind.FEATURE to "Add a dark theme")) {
            door.enqueue(json("""{"ok":true,"id":"${"a".repeat(32)}"}""", 201))
            api.sendFeedback(kind, text, developers = false)
            val r = door.takeRequest()
            assertEquals("POST" to "/front-door/feedback", r.method to r.target)
            assertEquals("1", r.headers["X-Bot-Dot"])
            val body = Api.JSON.parseToJsonElement(r.body!!.utf8()).jsonObject
            assertEquals(kind.wire, body["kind"]!!.jsonPrimitive.content)
            assertEquals(text, body["text"]!!.jsonPrimitive.content)
            assertEquals("only what the owner put in the form, and the reader it named", setOf("kind", "text", "feedbackTo"), body.keys)
        }
        assertEquals(listOf("Bug", "Feature request"), Feedback.Kind.entries.map { it.label })
    }

    @Test fun sendsTheReaderTheFormNamedAndHearsWhoReadsItNow() = runBlocking {
        for ((developers, named, now) in listOf(Triple(false, "admin", "developers"), Triple(true, "developers", "admin"))) {
            door.enqueue(json("""{"error":"Not sent yet.","feedbackTo":"$now"}""", 409))
            try { api.sendFeedback(Feedback.Kind.BUG, "Who reads it?", developers); fail("refused") } catch (e: ApiException) {
                assertEquals(!developers, Feedback.movedTo(e))
                assertTrue(Feedback.failed(e), Feedback.failed(e).startsWith(if (developers) "Not sent yet: Feedback now goes to the admin of this machine." else "Not sent yet: Feedback now goes to botdot's developers, and they may publish its text."))
            }
            assertEquals(named, Api.JSON.parseToJsonElement(door.takeRequest().body!!.utf8()).jsonObject["feedbackTo"]!!.jsonPrimitive.content)
        }
        for ((code, body) in listOf(409 to """{"error":"Busy."}""", 409 to """{"error":"Odd.","feedbackTo":"someone"}""", 503 to """{"error":"Later.","feedbackTo":"admin"}""")) {
            door.enqueue(json(body, code))
            try { api.sendFeedback(Feedback.Kind.BUG, "x", developers = false); fail("refused") } catch (e: ApiException) { assertEquals(body, null, Feedback.movedTo(e)) }
        }
    }

    @Test fun aRefusalSaysTheFrontDoorsSentenceAndAFailedSendSaysTheTextStays() = runBlocking {
        door.enqueue(json("""{"error":"You sent 10 reports in the last hour. Try again later."}""", 429))
        try { api.sendFeedback(Feedback.Kind.BUG, "Again", developers = false); fail("refused") } catch (e: ApiException) {
            assertEquals("You sent 10 reports in the last hour. Try again later.", Feedback.failed(e))
        }
        door.close()
        try { api.sendFeedback(Feedback.Kind.BUG, "Server down", developers = false); fail("no server") } catch (e: ApiException) {
            val said = Feedback.failed(e)
            assertTrue(said, said.startsWith("Couldn't send: Can't reach botdot"))
            assertTrue(said, said.endsWith("Your text is still here."))
        }
    }

    @Test fun myReportsAreOfferedOnlyWhenTheFrontDoorListsThemAndAreAskedAtItsOwnRoute() = runBlocking {
        fun session(json: String) = Api.JSON.parseToJsonElement(json).jsonObject
        assertTrue(Feedback.reportsOn(session("""{"feedback":true,"feedbackReports":true}""")))
        assertFalse("an older front door", Feedback.reportsOn(session("""{"feedback":true}""")))
        assertFalse("a managed machine, or no reports to list", Feedback.reportsOn(session("""{"feedbackReports":false}""")))
        assertFalse("no answer", Feedback.reportsOn(null))
        door.enqueue(json("""{"reports":[{"id":"a","created":"2026-11-03T10:00:00.000Z","kind":"bug","text":"Approve does nothing","status":"seen"}]}"""))
        val reports = api.feedbackReports()
        val r = door.takeRequest()
        assertEquals("GET" to "/front-door/feedback", r.method to r.target)
        assertEquals(listOf("Seen"), reports.map { it.status.label })
        assertEquals(listOf("Sent", "Seen", "Fixed", "Won't fix"), Feedback.Status.entries.map { it.label })
        door.enqueue(json("""{"error":"Not found"}""", 404))
        try { api.feedbackReports(); fail("404") } catch (e: ApiException) { assertEquals("Not found", e.message) }
    }

    private val png = byteArrayOf(0x89.toByte(), 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2)
    private val jpeg = byteArrayOf(0xff.toByte(), 0xd8.toByte(), 0xff.toByte(), 0xe0.toByte(), 3)
    private val webp = "RIFF\u0000\u0000\u0000\u0000WEBPVP8 ".toByteArray(Charsets.ISO_8859_1)

    @Test fun offersScreenshotsOnlyWhenTheFrontDoorSaysItTakesThem() {
        assertTrue(Feedback.shotsOn(Api.JSON.parseToJsonElement("""{"feedback":true,"feedbackScreenshots":true}""").jsonObject))
        assertFalse("an older front door", Feedback.shotsOn(Api.JSON.parseToJsonElement("""{"feedback":true}""").jsonObject))
        assertFalse("no answer", Feedback.shotsOn(null))
    }

    @Test fun aScreenshotIsAPngJpegOrWebpByItsBytesAtMost5Mb() {
        assertEquals("image/png", Feedback.pictureType(png))
        assertEquals("image/jpeg", Feedback.pictureType(jpeg))
        assertEquals("image/webp", Feedback.pictureType(webp))
        assertEquals(null, Feedback.pictureType("GIF89a".toByteArray()))
        assertEquals(null, Feedback.pictureType("<svg xmlns=\"http://www.w3.org/2000/svg\"/>".toByteArray()))
        assertEquals(null, Feedback.refusal("a.png", png))
        assertEquals("notes.png isn't a PNG, JPEG or WebP picture.", Feedback.refusal("notes.png", "just text".toByteArray()))
        assertEquals("big.png is 6.0 MB: each screenshot can be at most 5 MB.", Feedback.refusal("big.png", png + ByteArray(6 * 1024 * 1024 - png.size)))
        assertEquals("Couldn't read gone.png.", Feedback.refusal("gone.png", null))
        assertEquals(3, Feedback.SHOTS_MAX)
    }

    @Test fun sendsTheScreenshotsAsBase64WithTheTextAndSaysTheyStayWhenItFails() = runBlocking {
        door.enqueue(json("""{"ok":true,"id":"${"b".repeat(32)}"}""", 201))
        api.sendFeedback(Feedback.Kind.BUG, "Approve button does nothing", developers = false, shots = listOf(png, jpeg))
        val body = Api.JSON.parseToJsonElement(door.takeRequest().body!!.utf8()).jsonObject
        val shots = body["screenshots"]!!.jsonArray.map { java.util.Base64.getDecoder().decode(it.jsonObject["data"]!!.jsonPrimitive.content) }
        assertTrue(shots[0].contentEquals(png))
        assertTrue(shots[1].contentEquals(jpeg))
        assertFalse("none: the body is as before", Feedback.body(Feedback.Kind.BUG, "x", developers = false).containsKey("screenshots"))
        door.close()
        try { api.sendFeedback(Feedback.Kind.BUG, "Down", developers = false, shots = listOf(png)); fail("no server") } catch (e: ApiException) {
            assertTrue(Feedback.failed(e, shots = 1).endsWith("Your text and screenshots are still here."))
        }
    }
}
