package dev.botdot.app.data

import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * The first run's model setup and Settings → Accounts and keys as the iPhone draws them (#2329), with the Android app's
 * rules (ModelSetupScreen, SettingsScreen's Claude, Mistral and Google): which connections show, what each says, and
 * what each tap sends, against a fake botdot.
 */
class ModelConnectionsDeskTest {
    private fun setup(json: String): SetupInfo = Api.JSON.decodeFromString(SetupInfo.serializer(), json)

    private fun state(json: String, features: List<String> = emptyList()) = ModelConnectionsState(setup = setup(json), features = features)

    @Test fun vibeSignInStaysVisibleWhileWaitingAndShowsThePlanWhenConnected() {
        val pending = state("""{"modelReady":true,"vibePlan":{"status":"disconnected","login":{"code":"ABCD"}}}""")
        assertTrue(ModelConnection.VIBE in pending.setupChoices!!.main)
        val ready = state("""{"modelReady":true,"vibePlan":{"status":"ready"}}""")
        assertEquals(tr("Connected"), ready.value(ModelConnection.VIBE))
        val unused = state("""{"modelReady":true,"vibePlan":{"status":"disconnected"}}""")
        assertTrue(ModelConnection.VIBE in unused.setupChoices!!.other)
    }

    @Test fun setupListsWhatCanBeConnectedAndWhatCannot() {
        val s = state("""{"done":false,"claude":{"installed":true,"loggedIn":false},"modelReady":false,
            "mistralApiKey":{"status":"disconnected"},"agyGoogle":{"status":"unavailable","reason":"Not on this machine."}}""")
        assertEquals(tr("Choose one model connection"), s.setupTitle)
        assertFalse(s.connected)
        assertFalse(s.canFinish)
        val choices = s.setupChoices!!
        assertEquals(listOf(ModelConnection.MISTRAL, ModelConnection.CLAUDE), choices.main)
        assertTrue(choices.other.isEmpty())
        assertEquals(listOf(UnavailableConnection("Google", "Not on this machine.")), choices.unavailable)
    }

    @Test fun chatgptAloneIsTheOneConnectionToMake() {
        val choices = state("""{"done":false,"claude":{"installed":false},"modelReady":false,"chatgpt":{}}""").setupChoices!!
        assertEquals(listOf(ModelConnection.CHATGPT), choices.main)
    }

    @Test fun onceConnectedTheUnusedOnesFoldAway() {
        val s = state("""{"done":false,"claude":{"installed":false},"modelReady":true,
            "mistralApiKey":{"status":"ready","key":"…abcd"},"agyGoogle":{"status":"disconnected"}}""")
        assertEquals(tr("Model connected"), s.setupTitle)
        assertTrue(s.canFinish)
        val choices = s.setupChoices!!
        assertEquals(listOf(ModelConnection.MISTRAL), choices.main)
        assertEquals(listOf(ModelConnection.GOOGLE), choices.other)
        assertEquals(listOf(UnavailableConnection(null, tr("Claude Code isn't installed on this machine."))), choices.unavailable)
        // A connection in use says how it is; an unused one doesn't.
        assertEquals(tr("Connected ({key})", "key" to "…abcd"), s.hint(ModelConnection.MISTRAL))
        assertNull(s.hint(ModelConnection.GOOGLE))
    }

    @Test fun aGoogleSignInInProgressStaysInTheMainList() {
        val s = state("""{"done":false,"claude":{"installed":true,"loggedIn":true},"modelReady":true,
            "agyGoogle":{"status":"disconnected","signIn":{"link":"https://accounts.google.com/x"}}}""")
        assertEquals(listOf(ModelConnection.GOOGLE, ModelConnection.CLAUDE), s.setupChoices!!.main)
        assertEquals("https://accounts.google.com/x", s.googleLink)
        assertNull(s.hint(ModelConnection.GOOGLE)) // not signed in yet: the steps say it
    }

    @Test fun theChiefsNameIsAskedOnlyOnTheFirstRun() {
        assertTrue(state("""{"done":false,"chiefNameAsked":false}""").asksName)
        assertFalse(state("""{"done":true,"chiefNameAsked":false}""").asksName)
        assertEquals(tr("Meet your Chief of Staff"), state("""{"done":false}""").finishLabel)
        assertEquals(tr("Back to your bots"), state("""{"done":true}""").finishLabel)
    }

    @Test fun openReadsTheSetupAndGivesBotdotThePhonesTimeZone() = runTest {
        val server = FakeServer { t ->
            when (t.path) {
                "/api/setup" -> 200 to (if (t.method == "GET") """{"done":false,"modelReady":false}""" else "{}")
                "/api/version" -> 200 to """{"features":["claude-api-key"]}"""
                else -> 404 to "{}"
            }
        }
        val desk = ModelConnectionsDesk(server.api, zone = "Europe/Warsaw")
        desk.open()
        assertFalse(desk.state.value.setup!!.done)
        assertEquals(listOf("claude-api-key"), desk.state.value.features)
        val put = server.posts().single()
        assertEquals("PUT" to "/api/setup", put.method to put.path)
        assertTrue(put.body.contains("\"deviceTimezone\":\"Europe/Warsaw\""))
    }

    @Test fun finishingSendsTheNameAndSaysWhyItCouldNot() = runTest {
        var fail = false
        val server = FakeServer { t ->
            when {
                t.path == "/api/setup" && t.method == "GET" -> 200 to """{"done":false,"chiefNameAsked":false,"savedTimezone":"UTC","modelReady":true}"""
                t.path == "/api/setup" -> if (fail) 500 to """{"error":"Disk full"}""" else 200 to "{}"
                else -> 404 to "{}"
            }
        }
        val desk = ModelConnectionsDesk(server.api, zone = "UTC")
        desk.open()
        assertTrue(server.posts().isEmpty()) // botdot has its own time zone already
        assertTrue(desk.finish("Ada"))
        assertTrue(server.posts().single().body.contains("\"chiefName\":\"Ada\""))
        fail = true
        assertFalse(desk.finish(""))
        assertEquals("Disk full", desk.state.value.error)
        assertFalse(desk.state.value.finishing)
    }

    @Test fun claudeSignsInWithThePastedCode() = runTest {
        var signedIn = false
        val server = FakeServer { t ->
            when (t.method to t.path) {
                "GET" to "/api/setup" -> 200 to """{"claude":{"installed":true,"loggedIn":$signedIn,"using":"subscription","subscription":$signedIn}}"""
                "GET" to "/api/version" -> 200 to """{"features":[]}"""
                "POST" to "/api/setup/claude/login" -> 200 to """{"url":"https://claude.ai/oauth"}"""
                "POST" to "/api/setup/claude/code" -> { signedIn = true; 200 to """{"claude":{"installed":true,"loggedIn":true}}""" }
                else -> 404 to "{}"
            }
        }
        val desk = ModelConnectionsDesk(server.api, zone = null)
        desk.load()
        assertEquals(ClaudeSignIn.SIGN_IN, desk.state.value.claudeSignIn)
        assertEquals(tr("Not connected"), desk.state.value.claudeSubscription)
        desk.claudeSignIn()
        assertEquals("https://claude.ai/oauth", desk.state.value.claudeLink)
        assertEquals(ClaudeSignIn.PASTE_CODE, desk.state.value.claudeSignIn)
        desk.claudeCode("abc")
        assertNull(desk.state.value.claudeLink)
        assertEquals(ConnectionNote(tr("Signed in to Claude"), warn = false), desk.state.value.note(ModelConnection.CLAUDE))
        assertEquals(ClaudeSignIn.SIGNED_IN, desk.state.value.claudeSignIn)
        assertTrue(server.sent().any { it.path == "/api/setup/claude/code" && it.body.contains("\"code\":\"abc\"") })
    }

    @Test fun claudeOnTheKeyOffersTheSubscriptionAndTheKeysRemoval() {
        val s = state("""{"claude":{"installed":true,"loggedIn":true,"using":"api-key","apiKey":"sk-…1234","subscription":true,"email":"a@b.c"}}""",
            listOf("claude-api-key"))
        assertEquals(ClaudeSignIn.SIGNED_IN, s.claudeSignIn)
        assertTrue(s.claudeOffersSubscription)
        assertFalse(s.claudeOffersSignOut)
        assertTrue(s.claudeShowsKey)
        assertEquals("sk-…1234", s.claudeKeyValue)
        assertEquals(tr("Claude runs on your Anthropic API key {key}.", "key" to "sk-…1234"), s.claudeKeyLine)
        assertEquals(tr("Bots will run on your Claude subscription."), s.claudeRemoveKeyText)
    }

    @Test fun claudeOnTheSubscriptionOffersAnotherAccountAndAKey() {
        val s = state("""{"claude":{"installed":true,"loggedIn":true,"using":"subscription","subscription":true,"email":"a@b.c"}}""",
            listOf("claude-api-key"))
        assertEquals(tr("Connected"), s.claudeSubscription)
        assertEquals(tr("Signed in with {email}.", "email" to "a@b.c"), s.claudeSignedInLine)
        assertTrue(s.claudeOffersSignOut)
        assertFalse(s.claudeOffersSubscription)
        assertNull(s.claudeKeyLine)
        assertEquals(tr("Not connected"), s.claudeKeyValue)
        assertEquals(tr("Use an API key instead"), s.claudeKeyOffer)
        // Without the server's feature, no key at all.
        assertFalse(state("""{"claude":{"installed":true,"loggedIn":true,"using":"subscription"}}""").claudeShowsKey)
    }

    @Test fun signingOutSaysWhatStops() {
        assertEquals(tr("Bots can't run until you sign in again."), ModelConnectionsState.signOutText(0))
        assertEquals(tr("Bots can't run until you sign in again.") + "\n\n" +
            trn(2, "A bot is working right now; it will be stopped.", "{n} bots are working right now; they will be stopped."),
            ModelConnectionsState.signOutText(2))
    }

    @Test fun aMistralKeyIsSavedAndARefusedOneSaysWhy() = runTest {
        var mistral = """{"status":"disconnected"}"""
        val server = FakeServer { t ->
            when (t.method to t.path) {
                "GET" to "/api/setup" -> 200 to """{"claude":{"installed":true},"mistralApiKey":$mistral}"""
                "GET" to "/api/version" -> 200 to """{"features":[]}"""
                "PUT" to "/api/setup/mistral-api-key" ->
                    if (t.body.contains("bad")) 400 to """{"error":"Mistral refused the key"}"""
                    else { mistral = """{"status":"ready","key":"…wxyz"}"""; 200 to mistral }
                else -> 404 to "{}"
            }
        }
        val desk = ModelConnectionsDesk(server.api, zone = null)
        desk.load()
        assertEquals(tr("Connect {app}", "app" to "Mistral"), desk.state.value.keyConnectLabel(ModelConnection.MISTRAL))
        assertFalse(desk.saveKey(ModelConnection.MISTRAL, "bad"))
        assertEquals(ConnectionNote("Mistral refused the key", warn = true), desk.state.value.note(ModelConnection.MISTRAL))
        assertTrue(desk.saveKey(ModelConnection.MISTRAL, "good"))
        assertNull(desk.state.value.note(ModelConnection.MISTRAL))
        assertEquals("…wxyz", desk.state.value.setup!!.mistralApiKey!!.key)
        assertEquals(tr("Replace key"), desk.state.value.keyConnectLabel(ModelConnection.MISTRAL))
        assertFalse(desk.state.value.busy(ModelConnection.MISTRAL))
    }

    @Test fun aGooglePasteThatFailsReadsTheSignInAgain() = runTest {
        var google = """{"status":"disconnected","signIn":{"link":"https://g/x"}}"""
        val server = FakeServer { t ->
            when (t.method to t.path) {
                "GET" to "/api/setup" -> 200 to """{"claude":{"installed":true},"agyGoogle":$google}"""
                "GET" to "/api/version" -> 200 to """{"features":[]}"""
                "POST" to "/api/setup/agy-google/login/paste" -> { google = """{"status":"disconnected"}"""; 400 to """{"error":"That code expired"}""" }
                "GET" to "/api/setup/agy-google" -> 200 to google
                else -> 404 to "{}"
            }
        }
        val desk = ModelConnectionsDesk(server.api, zone = null)
        desk.load()
        assertEquals("https://g/x", desk.state.value.googleLink)
        assertFalse(desk.googlePaste("4/xyz"))
        assertEquals(ConnectionNote("That code expired", warn = true), desk.state.value.note(ModelConnection.GOOGLE))
        assertNull(desk.state.value.googleLink) // the attempt ended: Sign in with Google again
        assertTrue(server.sent().any { it.method == "GET" && it.path == "/api/setup/agy-google" })
    }
}
