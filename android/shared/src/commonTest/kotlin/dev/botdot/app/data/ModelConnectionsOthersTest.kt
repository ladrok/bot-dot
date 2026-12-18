package dev.botdot.app.data

import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * ChatGPT, the OpenAI project key, other providers and custom connections as the iPhone draws them in Setup and in
 * Settings → Accounts and keys (#2330), with the Android app's rules (ChatgptControls, ProviderSetupForm,
 * CustomResponsesControls, SettingsScreen's ProviderSettings), against a fake botdot.
 */
class ModelConnectionsOthersTest {
    private fun setup(json: String): SetupInfo = Api.JSON.decodeFromString(SetupInfo.serializer(), json)

    private fun state(json: String, features: List<String> = emptyList()) = ModelConnectionsState(setup = setup(json), features = features)

    // ChatGPT

    @Test fun chatgptSaysEachConnectionAndWhatItOffers() {
        val s = state("""{"claude":{"installed":true},"chatgpt":{"connections":[
            {"id":"a","email":"a@b.c","status":"ready","background":false,"models":[{"id":"gpt-5","name":"GPT-5"}]},
            {"id":"b","email":"","label":"Work","status":"reconnect"},
            {"id":"c","email":"c@d.e","status":"held"}]}}""")
        assertEquals(tr("Connected"), s.chatgptSubscription)
        val (a, b, c) = s.chatgptConnections
        assertEquals("a@b.c", s.chatgptTitle(a))
        assertEquals("Work", s.chatgptTitle(b))
        assertEquals(tr("Connected"), s.chatgptStatus(a))
        assertEquals(tr("Sign in again"), s.chatgptStatus(b))
        assertEquals(tr("ChatGPT has paused requests. Check the connection to try again."), s.chatgptStatus(c))
        // A ready one is checked and signed out; one to sign in again only signs in.
        assertFalse(s.chatgptOffersSignIn(a)); assertTrue(s.chatgptOffersCheck(a)); assertTrue(s.chatgptOffersSignOut(a))
        assertTrue(s.chatgptOffersSignIn(b)); assertFalse(s.chatgptOffersCheck(b)); assertFalse(s.chatgptOffersSignOut(b))
        assertTrue(s.chatgptHeld(c))
        // Background work is a choice in Settings, not in Setup.
        assertTrue(s.chatgptOffersBackground(a, inSetup = false))
        assertFalse(s.chatgptOffersBackground(a, inSetup = true))
        assertFalse(s.chatgptOffersBackground(b, inSetup = false))
        // In Setup a ready connection's models are offered to use.
        val models = s.chatgptSetupModels(a)
        assertEquals(listOf(ChatgptSetupModel("chatgpt:a:gpt-5", tr("Use {name}", "name" to "GPT-5"), chosen = false)), models)
        assertTrue(s.chatgptSetupModels(b).isEmpty())
        assertNull(s.chatgptSignInStep)
        // None yet: Not connected.
        assertEquals(tr("Not connected"), state("""{"chatgpt":{}}""").chatgptSubscription)
    }

    @Test fun chatgptSignsInByThePastedAddressAndWaitsForTheBrowser() = runTest {
        var plan = """{"connections":[],"signingIn":false}"""
        val server = FakeServer { t ->
            when (t.method to t.path) {
                "GET" to "/api/setup" -> 200 to """{"claude":{"installed":true},"chatgpt":$plan}"""
                "GET" to "/api/version" -> 200 to """{"features":[]}"""
                "GET" to "/api/setup/chatgpt" -> 200 to plan
                "POST" to "/api/setup/chatgpt/login" -> {
                    plan = """{"connections":[],"signingIn":true,"pasteBack":true}"""
                    200 to """{"url":"https://auth.openai.com/x","paste":true}"""
                }
                "POST" to "/api/setup/chatgpt/login/paste" -> {
                    plan = """{"connections":[{"id":"a","email":"a@b.c","status":"ready"}],"signingIn":false,"signInResult":"ready"}"""
                    200 to plan
                }
                else -> 404 to "{}"
            }
        }
        val desk = ModelConnectionsDesk(server.api, zone = null)
        desk.load()
        assertTrue(desk.chatgptSignIn(null, consent = false))
        val login = server.sent().single { it.path == "/api/setup/chatgpt/login" }
        // The iPhone doesn't listen for the redirect: the address is pasted back.
        assertFalse(login.body.contains("catching"))
        assertEquals("https://auth.openai.com/x", desk.state.value.chatgptLink)
        assertEquals(ChatgptSignInStep.PASTE, desk.state.value.chatgptSignInStep)
        assertTrue(desk.chatgptPaste(" http://127.0.0.1:41735/auth/callback?code=1&state=2 "))
        assertTrue(server.sent().any { it.path == "/api/setup/chatgpt/login/paste" && it.body.contains("\"address\":\"http://127.0.0.1:41735/auth/callback?code=1&state=2\"") })
        assertNull(desk.state.value.chatgptLink)
        assertNull(desk.state.value.chatgptSignInStep)
        assertEquals(tr("Connected"), desk.state.value.chatgptSubscription)
    }

    @Test fun chatgptWaitingEndsWhenTheSignInFinishesElsewhere() = runTest {
        var polls = 0
        val server = FakeServer { t ->
            when (t.method to t.path) {
                "GET" to "/api/setup" -> 200 to """{"claude":{"installed":true},"chatgpt":{"signingIn":${polls < 2},"catching":true,"pasteBack":true}}"""
                "GET" to "/api/version" -> 200 to """{"features":[]}"""
                "GET" to "/api/setup/chatgpt" -> { polls++; 200 to """{"signingIn":${polls < 2},"catching":true,"pasteBack":true}""" }
                else -> 404 to "{}"
            }
        }
        val desk = ModelConnectionsDesk(server.api, zone = null)
        desk.load()
        // Another app of the owner's catches the redirect: waiting, with the paste field only as a way out.
        assertEquals(ChatgptSignInStep.WAITING, desk.state.value.chatgptSignInStep)
        desk.chatgptPasteInstead()
        assertEquals(ChatgptSignInStep.PASTE, desk.state.value.chatgptSignInStep)
        desk.chatgptWait()
        assertEquals(2, polls)
        assertNull(desk.state.value.chatgptSignInStep)
    }

    @Test fun chatgptSignOutThatCouldNotRevokeSaysWhereToFinish() = runTest {
        val server = FakeServer { t ->
            when (t.method to t.path) {
                "GET" to "/api/setup" -> 200 to """{"claude":{"installed":true},"chatgpt":{"connections":[{"id":"a","status":"ready"}]}}"""
                "GET" to "/api/version" -> 200 to """{"features":[]}"""
                "DELETE" to "/api/setup/chatgpt/a" -> 200 to """{"revoked":false}"""
                "GET" to "/api/setup/chatgpt" -> 200 to """{"connections":[{"id":"a","status":"signed_out"}]}"""
                "PUT" to "/api/setup" -> 200 to "{}"
                else -> 404 to "{}"
            }
        }
        val desk = ModelConnectionsDesk(server.api, zone = null)
        desk.load()
        assertTrue(desk.chatgptSignOut("a"))
        assertEquals(ConnectionNote(tr("Disconnect botdot in ChatGPT Settings to finish signing out."), warn = true), desk.state.value.note(ModelConnection.CHATGPT))
        // In Setup, a model chosen is said as chosen.
        assertTrue(desk.chatgptUse("chatgpt:a:gpt-5"))
        assertTrue(server.sent().any { it.method == "PUT" && it.path == "/api/setup" && it.body.contains("\"chatgptModel\":\"chatgpt:a:gpt-5\"") })
    }

    @Test fun aFailedChatgptSignInIsSaid() {
        val s = state("""{"chatgpt":{"signInResult":"denied"}}""")
        assertEquals(tr("ChatGPT sign-in did not finish."), s.chatgptResultLine)
        assertNull(state("""{"chatgpt":{"signInResult":"ready"}}""").chatgptResultLine)
    }

    // The OpenAI project key sits under ChatGPT, as on Android.

    @Test fun theOpenAIProjectKeyIsConnectedLikeMistrals() {
        val s = state("""{"done":false,"claude":{"installed":false},"modelReady":false,"openaiProjectKey":{"status":"disconnected"},"chatgpt":{}}""")
        assertEquals(listOf(ModelConnection.OPENAI_KEY, ModelConnection.CHATGPT), s.setupChoices!!.main)
        assertEquals(tr("Connect OpenAI"), s.keyConnectLabel(ModelConnection.OPENAI_KEY))
    }

    // Other providers (ADR 255, ADR 267)

    private val presets = """"providers":[{"id":"deepseek","name":"DeepSeek","big":"deepseek-v4"},
        {"id":"ollama","name":"Ollama","url":"http://localhost:11434","keyless":true,"askUrl":true},
        {"id":"other","name":"Other","custom":true,"askUrl":true}]"""

    @Test fun providersShowOnlyWhereBotdotTakesThem() {
        val mixed = state("""{"claude":{"installed":true,"using":"subscription","providers":[{"preset":"deepseek","name":"DeepSeek","key":"…abcd"}]},$presets}""",
            listOf("llm-provider"))
        assertTrue(mixed.providersShown)
        assertEquals("DeepSeek", mixed.providersValue)
        assertEquals(ProviderMode.SEVERAL, mixed.providerMode)
        assertEquals(tr("Connect another provider"), mixed.providerConnectLabel)
        assertEquals(tr("Remove {name}", "name" to "DeepSeek"), mixed.removeProviderTitle("deepseek"))
        assertEquals(tr("Bots on its models will run on the default model instead."), mixed.removeProviderText("deepseek"))
        // Without the feature, or without keys, none.
        assertFalse(state("""{"claude":{"installed":true,"using":"subscription"},$presets}""").providersShown)
        assertFalse(state("""{"claude":{"installed":true},$presets}""", listOf("llm-provider")).providersShown)
        // Not while Claude's sign-in waits for its code.
        assertFalse(mixed.copy(claudeLink = "https://claude.ai/oauth").providersShown)
        // An older server runs on one at a time.
        val one = state("""{"claude":{"installed":true,"using":"provider","provider":{"preset":"deepseek","name":"DeepSeek"},"subscription":true},$presets}""",
            listOf("llm-provider"))
        assertEquals(ProviderMode.ON_ONE, one.providerMode)
        assertEquals(tr("Remove the provider?"), one.removeProviderTitle(""))
        assertEquals(tr("Bots will run on your Claude subscription."), one.removeProviderText(""))
        val offer = state("""{"claude":{"installed":true,"using":"subscription","provider":{"preset":"deepseek","name":"DeepSeek"}},$presets}""",
            listOf("llm-provider"))
        assertEquals(ProviderMode.OFFER, offer.providerMode)
        assertEquals(tr("Use {name} instead", "name" to "DeepSeek"), offer.providerUseLabel)
        assertEquals(tr("Change provider"), offer.providerChangeLabel)
    }

    @Test fun aProviderIsLoadedThenSaved() = runTest {
        var saved = "[]"
        val server = FakeServer { t ->
            when (t.method to t.path) {
                "GET" to "/api/setup" -> 200 to """{"claude":{"installed":true,"using":"subscription","providers":$saved},$presets}"""
                "GET" to "/api/version" -> 200 to """{"features":["llm-provider","provider-model-catalog"]}"""
                "POST" to "/api/setup/claude/provider/models" -> 200 to """{"models":[{"id":"v4","label":"V4"},{"id":"v4-flash","label":"V4 Flash"}],"main":"","helper":"v4-flash"}"""
                "PUT" to "/api/setup/claude/provider" -> {
                    saved = """[{"preset":"deepseek","name":"DeepSeek","key":"…abcd"}]"""
                    200 to """{"claude":{"installed":true,"using":"subscription","providers":$saved}}"""
                }
                else -> 404 to "{}"
            }
        }
        val desk = ModelConnectionsDesk(server.api, zone = null)
        desk.load()
        assertEquals("", desk.providerOpen())
        val form = desk.state.value.providerForm!!
        assertEquals("deepseek", form.preset.id) // the first one not connected yet
        assertEquals(listOf("DeepSeek", "Ollama", tr("Other")), form.presets.map { form.presetLabel(it) })
        assertFalse(form.canGo(key = "", address = ""))
        assertTrue(form.canGo(key = "sk-1", address = ""))
        assertEquals(tr("Load models"), form.goLabel)
        assertFalse(desk.providerGo("sk-1", ""))
        val loaded = desk.state.value.providerForm!!
        assertEquals(listOf(Option("v4", "V4"), Option("v4-flash", "V4 Flash")), loaded.mainOptions)
        assertEquals(tr("Choose a model"), loaded.mainLabel)
        assertFalse(loaded.canGo("sk-1", ""))
        desk.providerMain("v4")
        assertEquals(tr("Use {name}", "name" to "DeepSeek"), desk.state.value.providerForm!!.goLabel)
        assertEquals("V4 Flash", desk.state.value.providerForm!!.helperLabel)
        assertTrue(desk.providerGo("sk-1", ""))
        val put = server.sent().single { it.method == "PUT" && it.path == "/api/setup/claude/provider" }
        assertTrue(put.body.contains("\"big\":\"v4\"") && put.body.contains("\"small\":\"v4-flash\"") && put.body.contains("\"key\":\"sk-1\""))
        assertNull(desk.state.value.providerForm)
        assertEquals(ConnectionNote(tr("Connected. Its models are in the Model list."), warn = false), desk.state.value.note(ModelConnection.PROVIDERS))
        assertEquals("DeepSeek", desk.state.value.providersValue)
    }

    @Test fun aProviderWithAnAddressAsksForItAndAChangeForgetsTheModels() = runTest {
        val server = FakeServer { t ->
            when (t.method to t.path) {
                "GET" to "/api/setup" -> 200 to """{"claude":{"installed":true,"using":"subscription","providers":[{"preset":"deepseek","name":"DeepSeek","key":"…abcd"}]},$presets}"""
                "GET" to "/api/version" -> 200 to """{"features":["llm-provider","provider-model-catalog"]}"""
                "POST" to "/api/setup/claude/provider/models" -> 200 to """{"models":[{"id":"llama","label":"Llama"}],"main":"llama","helper":""}"""
                else -> 404 to "{}"
            }
        }
        val desk = ModelConnectionsDesk(server.api, zone = null)
        desk.load()
        desk.providerOpen()
        assertEquals("ollama", desk.state.value.providerForm!!.preset.id)
        val ollama = desk.state.value.providerForm!!
        assertTrue(ollama.asksAddress)
        assertFalse(ollama.asksKey)
        assertEquals("http://localhost:11434", ollama.addressPlaceholder)
        assertFalse(ollama.canGo("", ""))
        desk.providerGo("", "http://box:11434")
        assertEquals("llama", desk.state.value.providerForm!!.main)
        assertTrue(server.sent().any { it.path == "/api/setup/claude/provider/models" && it.body.contains("\"url\":\"http://box:11434\"") })
        desk.providerEdited()
        assertTrue(desk.state.value.providerForm!!.mainOptions.isEmpty())
        // DeepSeek's saved key is reused when none is typed.
        desk.providerChoose("deepseek")
        val deepseek = desk.state.value.providerForm!!
        assertEquals(tr("Saved key {key}", "key" to "…abcd"), deepseek.keyPlaceholder(""))
        assertTrue(deepseek.canGo("", ""))
    }

    // Custom connections (ADR 341, ADR 343)

    @Test fun customConnectionsSayTheirModelAndState() {
        val chat = state("""{"customResponses":[
            {"id":"x","name":"Lab","baseUrl":"https://lab/v1","model":"m1","status":"invalid","protocol":"chat-completions"},
            {"id":"y","name":"Box","baseUrl":"https://box/v1","model":"m2","status":"ready","capabilities":{"streamingText":true,"functionTools":true}}]}""",
            listOf(ModelConnectionsState.CUSTOM_CHAT_COMPLETIONS))
        assertEquals(tr("Custom model connections"), chat.customTitle)
        val (x, y) = chat.customConnections
        assertEquals(listOf("m1", tr("Chat Completions"), tr("Not connected")), chat.customLines(x))
        assertEquals(listOf("m2", tr("{api} verified for streamed text and function tools", "api" to tr("Responses"))), chat.customLines(y))
        assertEquals(tr("Reconnect"), chat.customEditLabel(x))
        assertEquals(tr("Edit"), chat.customEditLabel(y))
        val plain = state("""{"customResponses":[{"id":"y","name":"Box","baseUrl":"https://box/v1","model":"m2","status":"limited"}]}""")
        assertEquals(tr("Custom Responses"), plain.customTitle)
        assertEquals(listOf("m2", tr("On hold")), plain.customLines(plain.customConnections.single()))
    }

    @Test fun aCustomConnectionLoadsItsModelsAndIsSaved() = runTest {
        var list = "[]"
        val server = FakeServer { t ->
            when (t.method to t.path) {
                "GET" to "/api/setup" -> 200 to """{"claude":{"installed":true},"customResponses":$list}"""
                "GET" to "/api/version" -> 200 to """{"features":["custom-chat-completions"]}"""
                "POST" to "/api/setup/custom-responses/models" -> 200 to """{"models":[]}"""
                "POST" to "/api/setup/custom-responses" ->
                    if (t.body.contains("bad")) 400 to """{"error":"No function call came back"}"""
                    else { list = """[{"id":"z","name":"Lab","baseUrl":"https://lab/v1","model":"m"}]"""; 201 to """{"connections":$list}""" }
                "DELETE" to "/api/setup/custom-responses/z" -> { list = "[]"; 200 to """{"connections":[]}""" }
                else -> 404 to "{}"
            }
        }
        val desk = ModelConnectionsDesk(server.api, zone = null)
        desk.load()
        desk.customOpen(null)
        val form = desk.state.value.customForm!!
        assertNull(form.id)
        assertFalse(form.hasKey)
        assertFalse(form.canSave("Lab", "https://lab/v1", ""))
        assertTrue(form.canSave("Lab", "https://lab/v1", "m"))
        desk.customLoadModels("https://lab/v1", "sk", clearKey = false, apiType = "chat-completions")
        assertTrue(desk.state.value.customForm!!.noModels)
        assertTrue(server.sent().any { it.path == "/api/setup/custom-responses/models" && it.body.contains("\"protocol\":\"chat-completions\"") && it.body.contains("\"key\":\"sk\"") })
        assertFalse(desk.customSave("Lab", "https://lab/v1", "bad", "", clearKey = false, apiType = "responses"))
        assertEquals("No function call came back", desk.state.value.customForm!!.error)
        assertTrue(desk.customSave("Lab", "https://lab/v1", "m", "", clearKey = false, apiType = "responses"))
        // No key typed: none sent, so botdot keeps the saved one.
        assertFalse(server.sent().last { it.path == "/api/setup/custom-responses" }.body.contains("\"key\""))
        assertNull(desk.state.value.customForm)
        assertEquals("Lab", desk.state.value.customConnections.single().name)
        assertTrue(desk.customRemove("z"))
        assertTrue(desk.state.value.customConnections.isEmpty())
    }

    @Test fun removingACustomConnectionsKeySendsAnEmptyOne() = runTest {
        val server = FakeServer { t ->
            when (t.method to t.path) {
                "GET" to "/api/setup" -> 200 to """{"claude":{"installed":true},"customResponses":[{"id":"z","name":"Lab","baseUrl":"https://lab/v1","model":"m","hasKey":true}]}"""
                "GET" to "/api/version" -> 200 to """{"features":[]}"""
                "PUT" to "/api/setup/custom-responses/z" -> 200 to """{"connections":[{"id":"z","name":"Lab","baseUrl":"https://lab/v1","model":"m"}]}"""
                else -> 404 to "{}"
            }
        }
        val desk = ModelConnectionsDesk(server.api, zone = null)
        desk.load()
        desk.customOpen("z")
        assertTrue(desk.state.value.customForm!!.hasKey)
        assertTrue(desk.customSave("Lab", "https://lab/v1", "m", "ignored", clearKey = true, apiType = "responses"))
        val put = server.sent().single { it.method == "PUT" }
        assertTrue(put.body.contains("\"key\":\"\""))
        // Without Chat Completions, no protocol is sent.
        assertFalse(put.body.contains("protocol"))
    }

    @Test fun setupDrawsEveryConnectionNow() {
        val s = state("""{"done":false,"claude":{"installed":true},"modelReady":false,"customResponses":[]}""")
        assertTrue(s.setupChoices!!.main.contains(ModelConnection.CUSTOM))
    }
}
