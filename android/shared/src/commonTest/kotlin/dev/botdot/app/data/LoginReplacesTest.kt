package dev.botdot.app.data

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * A login request the Chief joined stands in the Chief's chat and the bot's, and one that replaces a saved login
 * names it, starts from its username and type, and saves under its name (docs/api.md "Login requests", #1818).
 * `test/login-chief-replace-web.test.js` holds the web page's side.
 */
class LoginReplacesTest {
    private fun request(json: String) = Api.JSON.decodeFromString(LoginRequest.serializer(), json)
    private val bot = """"bot":{"id":"coder","name":"Coder"}"""

    @Test fun aBotsRequestStandsInItsBotsChatAlone() {
        val r = request("""{"id":"r1","site":"a.example","from":"bot",$bot}""")
        assertTrue(r.standsInChat(chief = false, scope = "coder"))
        assertFalse(r.standsInChat(chief = false, scope = "mail"))
        assertFalse(r.standsInChat(chief = true, scope = "chief"))
    }

    @Test fun theChiefsOwnRequestStandsInTheChiefsChatAlone() {
        val r = request("""{"id":"r1","site":"a.example","from":"chief",$bot}""")
        assertTrue(r.standsInChat(chief = true, scope = "chief"))
        assertFalse(r.standsInChat(chief = false, scope = "coder"))
    }

    @Test fun aRequestTheChiefJoinedStandsInBothChats() {
        val r = request("""{"id":"r1","site":"a.example","from":"bot","chiefAsked":true,$bot}""")
        assertTrue(r.chiefAsked)
        assertTrue(r.standsInChat(chief = true, scope = "chief"))
        assertTrue(r.standsInChat(chief = false, scope = "coder"))
        assertFalse(r.standsInChat(chief = false, scope = "mail"))
    }

    @Test fun aServerFromBeforeSendsNeitherField() {
        val r = request("""{"id":"r1","site":"a.example",$bot}""")
        assertFalse(r.chiefAsked)
        assertNull(r.replaces)
        assertNull(LoginReplaces.line(r))
        assertNull(LoginReplaces.nameSent(r))
        assertEquals("", r.askedUsername)
    }

    @Test fun theCardStartsFromTheReplacedLoginAndSaysWhichItIs() {
        val r = request("""{"id":"r1","site":"a.example","type":"login",$bot,"replaces":{"id":"e1","name":"OpenRouter Qwotz prod","username":"qwotz","type":"api-token"}}""")
        assertEquals("qwotz", r.askedUsername)
        assertEquals("api-token", r.askedType)
        assertEquals("OpenRouter Qwotz prod", LoginReplaces.nameSent(r))
        assertEquals("Saving replaces the secret of OpenRouter Qwotz prod, which Coder already uses. Its bots and its name stay.", LoginReplaces.line(r))
    }

    @Test fun aSaveSendsTheEntrysNameOnlyWhenItReplacesOne() {
        val sent = VaultTypes.Sent("api-token", "qwotz")
        val replacing = VaultTypes.requestSave(sent, "new", name = "OpenRouter Qwotz prod")
        assertEquals("\"OpenRouter Qwotz prod\"", replacing["name"].toString())
        assertFalse(VaultTypes.requestSave(sent, "new").containsKey("name"), "a new login is named as the request says")
    }
}
