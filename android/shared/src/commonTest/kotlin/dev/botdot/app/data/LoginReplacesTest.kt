package dev.botdot.app.data

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * A login request the Chief joined stands in the Chief's chat and the bot's, and one that replaces a saved login
 * names it, starts from its username and type, and saves by its id (docs/api.md "Login requests", #1818).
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
        assertNull(LoginReplaces.line(r, VaultTypes.Sent("login", "")))
        assertNull(LoginReplaces.idSent(r, VaultTypes.Sent("login", "")))
        assertEquals("", r.askedUsername)
    }

    @Test fun theCardStartsFromTheReplacedLoginAndSaysWhichItIs() {
        val r = request("""{"id":"r1","site":"a.example","type":"login",$bot,"replaces":{"id":"e1","name":"OpenRouter Qwotz prod","username":"qwotz","type":"api-token"}}""")
        assertEquals("qwotz", r.askedUsername)
        assertEquals("api-token", r.askedType)
        assertEquals("e1", LoginReplaces.idSent(r, VaultTypes.Sent("api-token", "qwotz")))
        assertEquals("Saving replaces the secret of OpenRouter Qwotz prod, which Coder already uses. Its bots and its name stay.", LoginReplaces.line(r, VaultTypes.Sent("api-token", "qwotz")))
    }

    @Test fun aSaveNamesTheEntryByItsIdOnlyWhenItReplacesOne() {
        val sent = VaultTypes.Sent("api-token", "qwotz")
        val replacing = VaultTypes.requestSave(sent, "new", replaces = "e1")
        assertEquals("\"e1\"", replacing["replaces"].toString())
        assertFalse(replacing.containsKey("name"), "the entry keeps its own name: the card sends none")
        assertFalse(VaultTypes.requestSave(sent, "new").containsKey("replaces"), "a new login names no entry")
    }

    @Test fun aSaveThatIsNotOfTheReplacedLoginSendsNoIdSoItIsAnOrdinarySave() {
        val r = request("""{"id":"r1","site":"a.example","type":"login",$bot,"replaces":{"id":"e1","name":"OpenRouter Qwotz prod","username":"qwotz","type":"api-token"}}""")
        assertNull(LoginReplaces.idSent(r, VaultTypes.Sent("api-token", "qwotz2")), "another username")
        assertEquals("e1", LoginReplaces.idSent(r, VaultTypes.Sent("api-token", "QWOTZ")), "the username without regard to case")
        assertNull(LoginReplaces.idSent(r, VaultTypes.Sent("login", "qwotz")), "another type")
        assertNull(LoginReplaces.line(r, VaultTypes.Sent("api-token", "qwotz2")), "the card does not say it replaces what the save is no longer of")
        assertNull(LoginReplaces.line(r, VaultTypes.Sent("login", "qwotz")))
        assertEquals(LoginReplaces.line(r, VaultTypes.Sent("api-token", "qwotz")), LoginReplaces.line(r, VaultTypes.Sent("api-token", "Qwotz")))
    }

    private val tokenOfQwotz = """{"id":"r1","site":"a.example","type":"login",$bot,"replaces":{"id":"e1","name":"OpenRouter Qwotz prod","username":"qwotz","type":"api-token"}}"""
    private val bareOther = """{"id":"r1","site":"a.example","type":"other",$bot,"replaces":{"id":"e1","name":"Deploy key","username":"","type":"other"}}"""

    @Test fun aSwitchToATypeWithNoUsernameSendsNoUsernameSoItLandsOnNoEntryWithOne() {
        val r = request(tokenOfQwotz)
        // The owner switched Type to Other: the username field is gone, the typed text is not sent.
        val sent = VaultTypes.sent("other", "qwotz", listOf(VaultTypes.FEATURE))
        assertNull(sent.username)
        assertFalse(LoginReplaces.landsOn(r, sent))
        assertNull(LoginReplaces.line(r, sent), "the card does not say it replaces what the save will not update")
        assertNull(LoginReplaces.idSent(r, sent))
    }

    @Test fun aSaveWithNoUsernameLandsOnlyOnAnEntryWithNoUsernameOfItsOwnType() {
        val r = request(bareOther)
        assertTrue(LoginReplaces.landsOn(r, VaultTypes.Sent("other", null)))
        assertEquals("e1", LoginReplaces.idSent(r, VaultTypes.Sent("other", null)))
        assertNotNull(LoginReplaces.line(r, VaultTypes.Sent("other", null)))
        // Another type with no username: the server adds a new item beside it.
        assertFalse(LoginReplaces.landsOn(r, VaultTypes.Sent("login", "")))
        assertNull(LoginReplaces.idSent(r, VaultTypes.Sent("login", "")))
        // The same type but a username typed: it matches by username, and the entry has none.
        assertFalse(LoginReplaces.landsOn(r, VaultTypes.Sent("other", "someone")))
        // A server from before the types names no type: the entry of any type is the one.
        assertTrue(LoginReplaces.landsOn(r, VaultTypes.Sent(null, "")))
    }

    @Test fun aSaveWithAUsernameIsOfTheEntryOfThatUsernameAndType() {
        val r = request(tokenOfQwotz)
        assertTrue(LoginReplaces.landsOn(r, VaultTypes.Sent("api-token", "QWOTZ")))
        assertFalse(LoginReplaces.landsOn(r, VaultTypes.Sent("login", "QWOTZ")), "the type was changed away from the entry's")
        assertFalse(LoginReplaces.landsOn(r, VaultTypes.Sent("api-token", "qwotz2")))
        assertFalse(LoginReplaces.landsOn(r, VaultTypes.Sent("api-token", null)), "the entry has a username: a save with none is a new item")
    }
}
