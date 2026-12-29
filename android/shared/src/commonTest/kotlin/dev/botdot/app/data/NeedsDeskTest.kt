package dev.botdot.app.data

import io.ktor.client.engine.mock.MockEngine
import io.ktor.client.engine.mock.respond
import io.ktor.http.ContentType
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpStatusCode
import io.ktor.http.content.TextContent
import io.ktor.http.headersOf
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.joinAll
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.datetime.TimeZone
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlin.time.Instant

/**
 * Needs you as the iPhone draws it (NeedsDesk, #1363): the Android app's cards, words and buttons, from the shared Store.
 *
 * What a tap sends and what the card says after it go to a fake botdot ([FakeBotdot]): Ktor's MockEngine under the
 * shared Api (its internal engine constructor), so these run on Android's host and in the iOS simulator alike, with no
 * server and no socket.
 */
class NeedsDeskTest {
    // No botdot is reached: the Store has no Api, and the parts are set as the server would send them.
    private val api = unreachableApi("https://botdot.invalid") // no real socket (#2385)

    /** One request the fake botdot took: its method, its path under /api, and its JSON body. */
    private data class Sent(val method: String, val path: String, val body: String)

    /** A fake botdot: [answer] says what it answers each request with (a status and a body); [sent] holds what came. */
    private class FakeBotdot(answer: suspend (Sent) -> Pair<Int, String>) {
        private val lock = Mutex()
        private val took = mutableListOf<Sent>()
        val api = Api("https://botdot.test", MockEngine { req ->
            val sent = Sent(req.method.value, req.url.encodedPath.removePrefix("/api"), (req.body as? TextContent)?.text.orEmpty())
            lock.withLock { took += sent }
            val (status, body) = answer(sent)
            respond(body, HttpStatusCode.fromValue(status), headersOf(HttpHeaders.ContentType, ContentType.Application.Json.toString()))
        })
        suspend fun sent(): List<Sent> = lock.withLock { took.toList() }
        suspend fun posts(): List<Sent> = sent().filter { it.method == "POST" }
    }

    private fun TestScope.desk(on: Api = api, chat: String? = null, secrets: NeedsSecrets = NeedsSecrets(), openApps: ((String) -> Unit)? = null): Pair<Store, NeedsDesk> {
        val store = Store(backgroundScope, MutableStateFlow(null))
        val desk = NeedsDesk(store, on, backgroundScope, chat, secrets, openApps) { "13:52" }
        store.version.set(VersionInfo(features = listOf(VaultTypes.FEATURE)))
        store.chief.set(ChiefOverview())
        store.dashboard.set(Dashboard())
        return store to desk
    }

    private fun bot(json: String): Bot = Api.JSON.decodeFromString(Bot.serializer(), json)
    private fun ask(json: String): Ask = Api.JSON.decodeFromString(Ask.serializer(), json)

    @Test fun groupQuestionAppearsOnceUntilAnsweredOrCoveredByACard() = runTest {
        val (store, desk) = desk()
        store.bots.set(emptyList())
        store.needs.set(Needs())
        val group = Group.list("""[{"id":"dev","name":"Dev","asks":{"botId":"b","botName":"Coder","text":"Which day?","runId":"r1"}}]""").single()
        store.groups.set(listOf(group))
        runCurrent()
        val card = desk.state.value.cards.single()
        assertEquals("Which day?", card.title)
        assertEquals("dev", card.replyTo?.group?.id)
        assertEquals("r1", card.replyTo?.runId)
        assertEquals("Reply", card.buttons.single().label)
        assertNull(desk.state.value.allDone)
        store.needs.set(Needs(asks = listOf(ask("""{"id":"a","kind":"permission","permission":"web","groupId":"dev","groupName":"Dev"}"""))))
        runCurrent()
        assertEquals("a:a", desk.state.value.cards.single().key)
        store.needs.set(Needs())
        store.groups.set(listOf(Group("dev")))
        runCurrent()
        assertEquals("All done.", desk.state.value.allDone)
    }

    @Test fun nothingWaitingIsAllDone() = runTest {
        val (store, desk) = desk()
        store.bots.set(emptyList())
        store.needs.set(Needs())
        runCurrent()
        assertEquals("All done.", desk.state.value.allDone)
        assertTrue(desk.state.value.cards.isEmpty())
    }

    @Test fun aJobBeforeItsFirstOkHasDeclineAlwaysAndApprove() = runTest {
        val (store, desk) = desk()
        store.bots.set(listOf(bot("""{"id":"ops","name":"Ops","color":"#336699","jobs":[{"id":"j1","name":"Disk check","kind":"script","cron":"0 9 * * *","approved":false,"script":"df -h"}]}""")))
        store.needs.set(Needs())
        runCurrent()
        val card = desk.state.value.cards.single()
        assertEquals("j:ops:j1", card.key)
        assertEquals("Disk check", card.title)
        assertEquals("Ops", card.who?.name)
        assertEquals(NeedsBlock(NeedsLook.CODE, "df -h"), card.blocks.first())
        assertEquals(listOf("Decline", "Always approve", "Approve"), card.buttons.map { it.label })
        // A script is approved for good only after the warning.
        assertEquals("Always approve \"Disk check\"?", card.buttons[1].ask?.title)
        assertNull(desk.state.value.allDone)
    }

    @Test fun approveAllApprovesOnlyWhatACardShowsInWords() = runTest {
        val (store, desk) = desk()
        store.bots.set(listOf(bot("""{"id":"b","name":"B","jobs":[
            {"id":"1","name":"Digest","approved":false,"prompt":"Sum up the news"},
            {"id":"2","name":"Summary","approved":false,"prompt":"Sum up the mail"},
            {"id":"3","name":"Disk check","kind":"script","approved":false,"script":"df -h"}]}""")))
        store.needs.set(Needs())
        runCurrent()
        assertEquals("Approve 2", desk.state.value.approveAll)
        assertEquals("Disk check runs a script: approve it on its card.", desk.state.value.approveAllLine)
    }

    @Test fun aBotWhoseProxyDoesNotAnswerAsksOnAChangedBotsCardInTheServersWords() = runTest {
        // ADR 367: the card of a changed bot with asked "proxy", drawn as every changed bot's card is, from the server's words.
        val (store, desk) = desk()
        store.bots.set(emptyList())
        store.needs.set(Needs(asks = listOf(ask("""{"id":"p1","kind":"bot-change","asked":"proxy","by":"bot","name":"Bel1","bot":{"id":"wh","name":"Web Hunter"},
            "title":"Bel1 doesn't answer. Let Web Hunter go on without a proxy?","reason":"Bel1 refuses connections, so the shop page did not open.",
            "parts":[{"label":"Proxy","now":"None, until you set one for it again: its browser and commands go out from its computer's own address"}],
            "yes":"Allow","yesOn":"card","changes":{"proxy":"none"},"before":{"proxy":""}}"""))))
        runCurrent()
        val card = desk.state.value.cards.single()
        assertEquals("Bel1 doesn't answer. Let Web Hunter go on without a proxy?", card.title)
        assertEquals(listOf("Decline", "Allow"), card.buttons.map { it.label })
    }

    @Test fun aCardWithdrawnByItsBotGoes() = runTest {
        val (store, desk) = desk()
        store.bots.set(emptyList())
        store.needs.set(Needs(asks = listOf(ask("""{"id":"a1","kind":"permission","permission":"web","bot":{"id":"b","name":"B"},"what":{"label":"search the web","hint":"it reads pages"}}"""))))
        runCurrent()
        val card = desk.state.value.cards.single()
        assertEquals("Let it search the web?", card.title)
        assertEquals(listOf("Decline", "Allow"), card.buttons.map { it.label })
        store.needs.set(Needs())
        runCurrent()
        assertTrue(desk.state.value.cards.isEmpty())
        assertEquals("All done.", desk.state.value.allDone)
    }

    @Test fun aPaymentAndALoginAreAnsweredOnTheirCards() = runTest {
        val (store, desk) = desk()
        store.bots.set(emptyList())
        store.needs.set(Needs(requests = listOf(
            Api.JSON.decodeFromString(LoginRequest.serializer(), """{"id":"r1","kind":"card","site":"shop.example","amount":"12 EUR","bot":{"id":"b","name":"B"}}"""),
            Api.JSON.decodeFromString(LoginRequest.serializer(), """{"id":"r2","type":"api-token","site":"api.example","bot":{"id":"b","name":"B"},"existing":[{"id":"l1","name":"Work","username":"me"}]}"""),
        )))
        runCurrent()
        val (pay, login) = desk.state.value.cards
        // A login's password is typed on its card: it is kept out of the app switcher's preview (#2462); a payment's is not.
        assertFalse(pay.secret)
        assertTrue(login.secret)
        assertEquals("Pay on shop.example", pay.title)
        assertEquals(listOf("Decline", "Allow"), pay.buttons.map { it.label })
        assertEquals("A login for api.example", login.title)
        assertEquals(listOf("Use Work (me)"), login.buttons.map { it.label })
        val form = assertNotNull(login.login)
        assertEquals("api-token", form.type)
        assertEquals("Token", form.secret)
        assertEquals("Token ID (optional)", form.username)
        assertNull(form.master)
        // Another type: its fields.
        desk.choose(login.key, "other")
        runCurrent()
        val other = assertNotNull(desk.state.value.cards[1].login)
        assertNull(other.username)
        assertTrue(other.multiline)
    }

    @Test fun aLockedBitwardensCardAndAShownSecretAreSecret() = runTest {
        val (store, desk) = desk()
        store.bots.set(emptyList())
        store.needs.set(Needs(bitwarden = BitwardenStatus(configured = true, unlocked = false)))
        runCurrent()
        val bw = desk.state.value.cards.single()
        assertEquals("Bitwarden is locked", bw.title)
        assertTrue(bw.secret, "the master password is typed on it (#2462)")
        val shown = NeedsCard("v", null, "Save a secret", null, listOf(NeedsBlock(NeedsLook.SECRET, "••••••••", label = "Token")), emptyList())
        assertTrue(shown.secret)
        assertFalse(shown.copy(blocks = listOf(NeedsBlock(NeedsLook.MUTED, "Nothing secret"))).secret)
        val unlocking = NeedsCard("bw", null, "Bitwarden is locked", null, emptyList(), emptyList(), busy = "Unlocking…", keepsSecret = true)
        assertTrue(unlocking.secret, "still secret while it unlocks, as Android keeps Secure while Bitwarden is locked")
    }

    @Test fun whatOneRunWaitsOnIsOneCardWithEachAskUnderIt() = runTest {
        val (store, desk) = desk()
        store.bots.set(emptyList())
        store.needs.set(Needs(asks = listOf(
            ask("""{"id":"a1","kind":"permission","permission":"web","bot":{"id":"b","name":"B"},"batch":{"id":"run1","title":"B waits for 2 things"}}"""),
            ask("""{"id":"a2","kind":"permission","permission":"mail","bot":{"id":"b","name":"B"},"batch":{"id":"run1","title":"B waits for 2 things"}}"""),
        )))
        runCurrent()
        val cards = desk.state.value.cards
        assertEquals(listOf("b:run1", "a:a1", "a:a2"), cards.map { it.key })
        assertEquals(listOf("Decline all", "Allow all"), cards[0].buttons.map { it.label })
        assertEquals(listOf(false, true, true), cards.map { it.inner })
    }

    @Test fun aConnectCardHasNotNowAndConnect() = runTest {
        val (store, desk) = desk()
        store.version.set(VersionInfo(features = listOf(CONNECT_CARDS)))
        store.bots.set(emptyList())
        store.needs.set(Needs(asks = listOf(ask("""{"id":"c1","kind":"connect-app","title":"Connect Gmail","app":"gmail","name":"Gmail","mode":"connect","act":{"verb":"connect"},"bot":{"id":"b","name":"B"}}"""))))
        runCurrent()
        val card = desk.state.value.cards.single()
        assertEquals("Connect Gmail", card.title)
        assertEquals(listOf("Not now", "Connect"), card.buttons.map { it.label })
    }

    @Test fun aBotsQuestionIsOneCardWhereItIsAnswered() = runTest {
        val (store, desk) = desk()
        store.bots.set(listOf(bot("""{"id":"b","name":"Mail Sorter","asks":{"text":"Archive the old mail?","runId":"r9","at":"2026-11-14T10:00:00Z","open":[{"text":"Archive the old mail?","runId":"r9"}]}}""")))
        store.needs.set(Needs())
        runCurrent()
        val card = desk.state.value.cards.single()
        assertEquals("q:b:r9", card.key)
        assertEquals("Archive the old mail?", card.title)
        // Its run's answer buttons are not read (no botdot here): a box for the answer.
        assertEquals(true, card.answer?.reply)
    }

    @Test fun aChangedConnectedAppActionAsksBeforeAlwaysAllow() = runTest {
        val (store, desk) = desk()
        store.bots.set(emptyList())
        store.needs.set(Needs(asks = listOf(ask("""{"id":"x","kind":"connector-action","title":"Send an email","bot":{"id":"b","name":"Mail Writer"},"rows":[{"label":"To","value":"a@b.c"}],"held":true}"""))))
        runCurrent()
        val card = desk.state.value.cards.single()
        assertEquals("Mail Writer waits for your answer", card.meta)
        assertEquals(NeedsLook.FACTS, card.blocks.first().look)
        assertEquals(listOf("Always allow", "Decline", "Allow once"), card.buttons.map { it.label })
        assertEquals(ALWAYS_ALLOW_QUESTION, card.buttons[0].ask?.text)
    }

    @Test fun severalQuestionsAreOneMessage() =
        assertEquals("Which day?\n→ Monday\n\nWhat time?\n→ –", questionsAnswer(listOf("Which day?", "What time?"), listOf(" Monday ", "")))

    @Test fun aQuestionCardKeepsWhatWasTypedUntilItIsSent() {
        val drafts = CardDrafts()
        val qs = listOf("Which day?", "What time?")
        val key = drafts.key("r1", qs)
        assertEquals(listOf("", ""), drafts.of(key, 2), "a card nobody typed on starts empty")
        drafts.put(key, listOf("Monday", ""))
        assertEquals(listOf("Monday", ""), drafts.of(drafts.key("r1", qs), 2), "the card drawn again has what was typed")
        assertEquals(listOf("", ""), drafts.of(drafts.key("r2", qs), 2), "another reply's card is its own")
        drafts.put(key, listOf("", ""))
        assertEquals(listOf("", ""), drafts.of(key, 2), "emptied boxes keep nothing")
        drafts.put(key, listOf("Monday", "9"))
        drafts.drop(key)
        assertEquals(listOf("", ""), drafts.of(key, 2), "sent: gone")
        val few = CardDrafts(most = 2)
        listOf("a", "b", "c").forEach { few.put(few.key(it, qs), listOf("x", "")) }
        assertEquals(listOf("", ""), few.of(few.key("a", qs), 2), "the oldest goes first")
        assertEquals(listOf("x", ""), few.of(few.key("c", qs), 2))
    }

    @Test fun aMomentIsTheClockTodayAndTheDayBefore() {
        val now = Instant.parse("2026-10-05T15:00:00Z")
        assertEquals("13:52", shortClock("2026-10-05T13:52:00Z", TimeZone.UTC, now))
        assertEquals("4 Oct, 13:52", shortClock("2026-10-04T13:52:00Z", TimeZone.UTC, now))
        assertEquals("", shortClock("ten minutes ago", TimeZone.UTC, now))
    }

    @Test fun aCardAskedInAGroupNamesItsBotAndTheGroup() {
        assertEquals("Coder in Dev", nameInGroup("Coder", "Dev"))
        assertEquals("Coder", nameInGroup("Coder", null))
    }

    @Test fun aBotThatAsksOpensNeedsYouFromHome() {
        val asks = bot("""{"id":"b","name":"B","asks":{"text":"Archive?","runId":"r9"}}""")
        assertTrue(needsYouOpens(emptyList(), listOf(asks)))
        assertTrue(!needsYouOpens(emptyList(), listOf(bot("""{"id":"c","name":"C"}"""))))
        assertTrue(needsYouOpens(listOf(Waiting(null, "Bitwarden is locked")), null))
    }

    @Test fun aMessageKeyIsNewEachTime() {
        val a = newMessageKey()
        assertEquals(32, a.length)
        assertTrue(a != newMessageKey())
    }

    // ---------- what a tap sends, to a fake botdot ----------

    private val permission = """{"id":"a1","kind":"permission","permission":"web","bot":{"id":"b","name":"B"},"what":{"label":"search the web","hint":"it reads pages"}}"""

    @Test fun anAnswerSentAgainAfterAFailedSendKeepsItsKey() = runTest {
        var tries = 0
        val botdot = FakeBotdot { r ->
            when {
                r.path == "/bots/b/run" -> if (++tries == 1) 500 to """{"error":"botdot is busy"}""" else 200 to """{"id":"run2"}"""
                else -> 404 to "{}"
            }
        }
        val (store, desk) = desk(botdot.api)
        store.bots.set(listOf(bot("""{"id":"b","name":"Mail Sorter","asks":{"text":"Archive the old mail?","runId":"r9"}}""")))
        store.needs.set(Needs())
        runCurrent()
        desk.answer("q:b:r9", listOf("Yes, all of it"))
        runCurrent()
        assertEquals("botdot is busy", desk.state.value.cards.single().failed)
        desk.answer("q:b:r9", listOf("Yes, all of it"))
        runCurrent()
        val sends = botdot.posts().filter { it.path == "/bots/b/run" }
        assertEquals(2, sends.size)
        val keys = sends.map { Api.JSON.parseToJsonElement(it.body).jsonObject["key"]?.jsonPrimitive?.content }
        assertNotNull(keys[0])
        assertEquals(keys[0], keys[1], "the second send is the same message, not a second one")
        assertEquals("r9", Api.JSON.parseToJsonElement(sends[1].body).jsonObject["answers"]?.jsonPrimitive?.content)
        assertTrue(desk.state.value.cards.single().done)
    }

    @Test fun aPressThatFailsSaysWhyOnItsCard() = runTest {
        val botdot = FakeBotdot { 409 to """{"error":"That bot is gone."}""" }
        val (store, desk) = desk(botdot.api)
        store.bots.set(emptyList())
        store.needs.set(Needs(asks = listOf(ask(permission))))
        runCurrent()
        assertNull(desk.press("a:a1", NeedsDesk.YES))
        runCurrent()
        assertEquals(listOf(Sent("POST", "/asks/a1", """{"yes":true,"always":false}""")), botdot.posts())
        val card = desk.state.value.cards.single()
        assertEquals("That bot is gone.", card.failed)
        assertFalse(card.done)
        assertTrue(card.buttons.all { it.enabled }, "its buttons take a tap again")
    }

    @Test fun approveAllSendsOnlyTheCardsShownInWords() = runTest {
        val botdot = FakeBotdot { 200 to "{}" }
        val (store, desk) = desk(botdot.api)
        store.bots.set(listOf(bot("""{"id":"b","name":"B","jobs":[
            {"id":"1","name":"Digest","approved":false,"prompt":"Sum up the news"},
            {"id":"2","name":"Summary","approved":false,"prompt":"Sum up the mail"},
            {"id":"3","name":"Disk check","kind":"script","approved":false,"script":"df -h"}]}""")))
        store.needs.set(Needs())
        runCurrent()
        desk.approveAll()
        runCurrent()
        assertEquals(setOf("/bots/b/jobs/1/approve", "/bots/b/jobs/2/approve"), botdot.posts().map { it.path }.toSet())
        assertEquals(2, botdot.posts().size)
        val open = desk.state.value.cards.filter { !it.done }
        assertEquals(listOf("j:b:3"), open.map { it.key }, "the script waits on its own card")
    }

    private fun loginRequest() = Needs(requests = listOf(
        Api.JSON.decodeFromString(LoginRequest.serializer(), """{"id":"r2","site":"shop.example","bot":{"id":"b","name":"B"}}"""),
    ))

    @Test fun aSavedLoginSaysSo() = runTest {
        val botdot = FakeBotdot { 200 to "{}" }
        val (store, desk) = desk(botdot.api)
        store.bots.set(emptyList())
        store.needs.set(loginRequest())
        runCurrent()
        assertTrue(desk.saveLogin("r:r2", assertNotNull(desk.state.value.cards.single().login).type, "me", "hunter2", ""))
        runCurrent()
        assertEquals("/vault/requests/r2", botdot.posts().single().path)
        assertEquals("Saved. B will continue.", desk.state.value.notice)
    }

    @Test fun aLoginThatIsNotSavedComesBackWithWhy() = runTest {
        val botdot = FakeBotdot { 423 to """{"error":"locked"}""" }
        val (store, desk) = desk(botdot.api)
        store.bots.set(emptyList())
        store.needs.set(loginRequest())
        runCurrent()
        assertFalse(desk.saveLogin("r:r2", assertNotNull(desk.state.value.cards.single().login).type, "me", "hunter2", ""))
        runCurrent()
        val card = desk.state.value.cards.single()
        assertEquals("Bitwarden is locked: enter your master password too.", card.failed, "on its card, where its password is empty again")
        assertNull(card.busy)
        assertEquals("me", assertNotNull(card.login).typed, "the card is back as it was left")
    }

    @Test fun aCardAnsweredElsewhereGoesWhenItsAnswerIsRefused() = runTest {
        var status = 409
        val botdot = FakeBotdot { if (it.method == "POST") status to """{"error":"It was answered already"}""" else 200 to "{}" }
        val store = Store(backgroundScope, MutableStateFlow(botdot.api))
        runCurrent() // the Store takes its botdot first, and starts from nothing: what is set here comes after
        val desk = NeedsDesk(store, botdot.api, backgroundScope, "b") { "13:52" }
        store.needs.set(loginRequest())
        runCurrent()
        suspend fun reads() = botdot.sent().count { it.method == "GET" }
        val before = reads()
        desk.press("r:r2", NeedsDesk.NO)
        val after = reads()
        assertTrue(after > before, "botdot knows better: the lists are read again")
        store.needs.set(loginRequest())
        runCurrent()
        assertEquals("It was answered already", desk.state.value.cards.single().failed)
        status = 502
        desk.press("r:r2", NeedsDesk.NO)
        assertEquals(after, reads(), "not when botdot is not there")
    }

    @Test fun aBotsPlanForTheChiefOpensItsChat() = runTest {
        val (store, desk) = desk()
        store.bots.set(emptyList())
        store.chief.set(Api.JSON.decodeFromString(ChiefOverview.serializer(), """{"chats":[{"id":"c1","title":"Tidy the inbox","waiting":{"from":{"id":"b","name":"B"},"text":"- **Sort** the mail"}}]}"""))
        store.needs.set(Needs())
        runCurrent()
        val card = desk.state.value.cards.single()
        assertEquals("A plan for the Chief: Tidy the inbox", card.title)
        assertEquals("c1", card.chief, "Open chat opens the Chief's chat it waits in")
        assertEquals(listOf("Decline", "Approve"), card.buttons.map { it.label })
    }

    private fun others() = Needs(requests = listOf(Api.JSON.decodeFromString(LoginRequest.serializer(),
        """{"id":"r2","site":"shop.example","bot":{"id":"b","name":"B"},"others":[{"id":"o1","name":"Work mail","username":"me","site":"mail.example"},{"id":"o2","name":"Bank"}]}""")))

    @Test fun aLoginSavedForAnotherWebsiteIsUsedAfterTheSecondQuestion() = runTest {
        val botdot = FakeBotdot { 200 to "{}" }
        val (store, desk) = desk(botdot.api)
        store.bots.set(emptyList())
        store.needs.set(others())
        runCurrent()
        val form = assertNotNull(desk.state.value.cards.single().login)
        assertEquals(listOf("Work mail · me", "Bank"), form.others.map { it.label })
        assertEquals(listOf("mail.example", ""), form.others.map { it.site })
        val confirm = form.others.first().confirm
        assertEquals("saved for mail.example", confirm.savedFor)
        assertEquals("Use it on shop.example", confirm.yes)
        assertTrue(confirm.warning.contains("by B"))
        assertFalse(form.usingOther)
        desk.press("r:r2", form.others.first().press)
        runCurrent()
        val sent = botdot.posts().single()
        assertEquals("/vault/requests/r2", sent.path)
        assertEquals("""{"action":"allow","loginId":"o1"}""", sent.body)
        assertEquals("B can use it on shop.example now", desk.state.value.notice)
    }

    @Test fun aSaveOfTheLoginItReplacesSaysSoAndNamesIt() = runTest {
        val botdot = FakeBotdot { 200 to "{}" }
        val (store, desk) = desk(botdot.api)
        store.bots.set(emptyList())
        store.needs.set(Needs(requests = listOf(Api.JSON.decodeFromString(LoginRequest.serializer(),
            """{"id":"r2","type":"api-token","site":"api.example","bot":{"id":"b","name":"Coder"},"replaces":{"id":"e1","name":"OpenRouter prod","username":"qwotz","type":"api-token"}}"""))))
        runCurrent()
        assertEquals("Saving replaces the secret of OpenRouter prod, which Coder already uses. Its bots and its name stay.", desk.replacesLine("r:r2", "api-token", "QWOTZ"))
        assertNull(desk.replacesLine("r:r2", "api-token", "someone"), "another username saves a new login")
        assertTrue(desk.saveLogin("r:r2", "api-token", "qwotz", "sk-1", ""))
        runCurrent()
        assertEquals("e1", Api.JSON.parseToJsonElement(botdot.posts().single().body).jsonObject["replaces"]?.jsonPrimitive?.content)
    }

    private fun locked() = Needs(bitwarden = Api.JSON.decodeFromString(BitwardenStatus.serializer(), """{"configured":true,"unlocked":false}"""))

    @Test fun anUnlockedBitwardenSaysSo() = runTest {
        val botdot = FakeBotdot { 200 to "{}" }
        val (store, desk) = desk(botdot.api)
        store.bots.set(emptyList())
        store.needs.set(locked())
        runCurrent()
        assertTrue(desk.unlock("right one"))
        runCurrent()
        assertEquals(Sent("POST", "/vault/bitwarden/unlock", """{"password":"right one"}"""), botdot.posts().single())
        assertEquals("Bitwarden is unlocked", desk.state.value.notice)
        assertNull(desk.state.value.cards.single().failed)
    }

    @Test fun aWrongMasterPasswordSaysSoOnTheCard() = runTest {
        val botdot = FakeBotdot { 400 to """{"error":"The master password is not right."}""" }
        val (store, desk) = desk(botdot.api)
        store.bots.set(emptyList())
        store.needs.set(locked())
        runCurrent()
        assertFalse(desk.unlock("wrong one"))
        runCurrent()
        val card = desk.state.value.cards.single()
        assertEquals("Wrong master password", card.failed)
        assertNotNull(card.unlock, "its master password can be typed again")
    }

    @Test fun connectOpensTheSignInPageAndBackSettlesIt() = runTest {
        val botdot = FakeBotdot { r ->
            when (r.method) {
                "POST" -> 200 to """{"redirectUrl":"https://auth.example/sign-in"}"""
                else -> if (r.path == "/asks/c1/connect") 200 to """{"status":"ACTIVE"}""" else 404 to "{}"
            }
        }
        val (store, desk) = desk(botdot.api)
        store.version.set(VersionInfo(features = listOf(CONNECT_CARDS)))
        store.bots.set(emptyList())
        store.needs.set(Needs(asks = listOf(ask("""{"id":"c1","kind":"connect-app","title":"Connect Gmail","app":"gmail","name":"Gmail","mode":"connect","act":{"verb":"connect"},"bot":{"id":"b","name":"B"}}"""))))
        runCurrent()
        assertEquals("https://auth.example/sign-in", desk.press("a:c1", NeedsDesk.YES))
        runCurrent()
        assertEquals("Waiting for sign-in", desk.state.value.cards.single().meta)
        desk.back()
        runCurrent()
        assertEquals(listOf("POST /asks/c1/connect", "GET /asks/c1/connect"), botdot.sent().map { "${it.method} ${it.path}" })
        assertNull(desk.state.value.cards.single().meta, "connected: it waits for no sign-in any more")
    }

    @Test fun aConnectPressedOnHomesRowWaitsOnNeedsYouToo() = runTest {
        // One Connect state for the botdot (Store.connects, #2443): Home's row and Needs you's card read the same one.
        val botdot = FakeBotdot { r ->
            when (r.method) {
                "POST" -> 200 to """{"redirectUrl":"https://auth.example/sign-in"}"""
                else -> if (r.path == "/asks/c1/connect") 200 to """{"status":"INITIATED"}""" else 404 to "{}"
            }
        }
        val (store, desk) = desk(botdot.api)
        store.version.set(VersionInfo(features = listOf(CONNECT_CARDS)))
        store.bots.set(emptyList())
        val card = ask("""{"id":"c1","kind":"connect-app","title":"Connect Gmail","app":"gmail","name":"Gmail","mode":"connect","act":{"verb":"connect","label":"Connect"},"bot":{"id":"b","name":"B"}}""")
        store.needs.set(Needs(asks = listOf(card)))
        runCurrent()
        // Pressed on Home's row (HomeStore.connect, Android's ConnectAsks).
        assertEquals(NeedsRows.Press.Page("https://auth.example/sign-in"), store.connects.press(botdot.api, card, store.version.value.value?.features))
        runCurrent()
        assertEquals("Waiting for sign-in", desk.state.value.cards.single().meta)
        val row = Waiting("#000", "B: Connect Gmail", act = "c1", actLabel = "Connect")
        assertEquals(NeedsRows.Act("c1", "Connect", true), NeedsRows.act(row, listOf(card), store.connects.at.value))
        // Back to the front, from Needs you: still waiting, so it still says so on both.
        desk.back()
        runCurrent()
        assertEquals("Waiting for sign-in", desk.state.value.cards.single().meta)
        // A failed one on Home says Try again on the card too.
        store.connects.notOpened(card)
        runCurrent()
        assertEquals("Try again", desk.state.value.cards.single().buttons.last().label)
        assertEquals("Couldn't connect Gmail.", desk.state.value.cards.single().failed)
        assertEquals(NeedsRows.Act("c1", "Try again", true), NeedsRows.act(row, listOf(card), store.connects.at.value))
    }

    @Test fun backFromTheSignInSettlesTheConnectOnceAndForEveryScreen() = runTest {
        val botdot = FakeBotdot { r ->
            when (r.method) {
                "POST" -> 200 to """{"redirectUrl":"https://auth.example/sign-in"}"""
                else -> if (r.path == "/asks/c1/connect") 200 to """{"status":"ACTIVE"}""" else 404 to "{}"
            }
        }
        val (store, desk) = desk(botdot.api)
        store.version.set(VersionInfo(features = listOf(CONNECT_CARDS)))
        store.bots.set(emptyList())
        val card = ask("""{"id":"c1","kind":"connect-app","title":"Connect Gmail","app":"gmail","name":"Gmail","mode":"connect","act":{"verb":"connect"},"bot":{"id":"b","name":"B"}}""")
        store.needs.set(Needs(asks = listOf(card)))
        runCurrent()
        store.connects.press(botdot.api, card, store.version.value.value?.features)
        // Home's check (HomeStore.checkConnects) and Needs you's (NeedsDesk.back), both as the app comes to the front.
        joinAll(launch { store.connects.check(botdot.api) }, launch { desk.back() })
        runCurrent()
        assertTrue(store.connects.at.value.isEmpty(), "connected: no screen waits for it")
        assertNull(desk.state.value.cards.single().meta)
        assertEquals(1, botdot.sent().count { it.method == "GET" && it.path == "/asks/c1/connect" })
    }

    @Test fun theScreenLeavesAMomentAfterTheLastCardIsAnswered() = runTest {
        val botdot = FakeBotdot { 200 to "{}" }
        val (store, desk) = desk(botdot.api)
        store.bots.set(emptyList())
        store.needs.set(Needs(asks = listOf(ask(permission))))
        runCurrent()
        assertEquals(1, desk.state.value.open)
        desk.press("a:a1", NeedsDesk.YES)
        runCurrent()
        assertEquals(0, desk.state.value.open)
        assertFalse(desk.state.value.leave, "the answer can be read first")
        advanceTimeBy(NeedsLeave.DELAY_MS + 1)
        runCurrent()
        assertTrue(desk.state.value.leave)
    }

    // ---------- a new version that waits (`update`, #1690, ADR 271) ----------

    private fun update(extra: String = "", acts: String = """[{"verb":"update-now","label":"Now"},{"verb":"update-tonight","label":"Tonight"}]""", act: String = """{"verb":"update-now","label":"Now"}""") =
        ask("""{"id":"u1","kind":"update","bot":null,"title":"A new version is ready","body":"Your account moves to it when you say, or by itself on 2 December.","act":$act,"acts":$acts$extra}""")

    @Test fun aNewVersionIsOneCardWithNowAndTonightAndNoNotNow() = runTest {
        val (store, desk) = desk()
        store.bots.set(emptyList())
        store.needs.set(Needs(asks = listOf(update())))
        runCurrent()
        val card = desk.state.value.cards.single()
        assertEquals("A new version is ready", card.title)
        assertEquals("Your account moves to it when you say, or by itself on 2 December.", card.meta)
        assertEquals(listOf("Now", "Tonight"), card.buttons.map { it.label })
        assertEquals(listOf(NeedsButtonLook.PRIMARY, NeedsButtonLook.SECONDARY), card.buttons.map { it.look })
        assertEquals(listOf("update-now", "update-tonight"), card.buttons.map { it.id })
    }

    @Test fun tonightIsLeftOutWhereTheServerDoesNotOfferIt() = runTest {
        val (store, desk) = desk()
        store.bots.set(emptyList())
        store.needs.set(Needs(asks = listOf(update(acts = """[{"verb":"update-now","label":"Now"}]"""))))
        runCurrent()
        assertEquals(listOf("Now"), desk.state.value.cards.single().buttons.map { it.label })
    }

    @Test fun aMovingVersionSaysSoWithNoButton() = runTest {
        val (store, desk) = desk()
        store.bots.set(emptyList())
        store.needs.set(Needs(asks = listOf(update(acts = "[]", act = """{"verb":"update-moving"}"""))))
        runCurrent()
        val card = desk.state.value.cards.single()
        assertEquals("A new version is ready", card.title, "the server's words, whatever they are")
        assertEquals(emptyList(), card.buttons)
    }

    @Test fun nowAsksFirstOnlyWhenTheAccountIsBusy() = runTest {
        val (store, desk) = desk()
        store.bots.set(emptyList())
        store.needs.set(Needs(asks = listOf(update(extra = ""","busy":true"""))))
        runCurrent()
        val now = desk.state.value.cards.single().buttons.first()
        assertEquals("Your account moves to the new version: your bots restart, and work still running stops.", now.ask?.text)
        assertNull(desk.state.value.cards.single().buttons[1].ask, "Tonight asks nothing")
        for (extra in listOf(""","busy":false""", "")) {
            store.needs.set(Needs(asks = listOf(update(extra = extra))))
            runCurrent()
            assertNull(desk.state.value.cards.single().buttons.first().ask, "idle, or not asked: no warning of work that stops")
        }
    }

    @Test fun nowAndTonightGoToTheFrontDoorsOwnRoutes() = runTest {
        val botdot = FakeBotdot { 200 to """{"asked":true}""" }
        val (store, desk) = desk(botdot.api)
        store.bots.set(emptyList())
        store.needs.set(Needs(asks = listOf(update())))
        runCurrent()
        desk.press("a:u1", "update-tonight")
        runCurrent()
        desk.press("a:u1", "update-now")
        runCurrent()
        val sent = botdot.posts()
        assertEquals(listOf("/front-door/update", "/front-door/update/now"), sent.map { it.path })
        assertEquals("night", Api.JSON.parseToJsonElement(sent[0].body).jsonObject["plan"]!!.jsonPrimitive.content)
        assertTrue(sent.none { it.path.startsWith("/asks") }, "never the account's botdot server's answer on the card")
    }

    @Test fun aRefusedNowSaysWhyOnTheCard() = runTest {
        val botdot = FakeBotdot { 409 to """{"error":"There is no new version to switch to."}""" }
        val (store, desk) = desk(botdot.api)
        store.bots.set(emptyList())
        store.needs.set(Needs(asks = listOf(update())))
        runCurrent()
        desk.press("a:u1", "update-now")
        runCurrent()
        assertEquals("There is no new version to switch to.", desk.state.value.cards.single().failed)
    }

    @Test fun anAppThatDoesNotKnowTheVerbDrawsNoCard() {
        val list = Ask.list("""[{"id":"u1","kind":"update","title":"A new version is ready","act":{"verb":"update-sing"},"acts":[]},{"id":"u2","kind":"update","title":"A new version is ready","act":{"verb":"update-now","label":"Now"},"acts":[{"verb":"update-now","label":"Now"}],"busy":true}]""")
        assertEquals(listOf("u2"), list.map { it.id })
        assertEquals(true, list.single().busy)
        assertNull(list.single().actLabel, "its buttons are its own, not one main button")
    }

    // ---------- what Android draws of it too (ADR 377) ----------

    @Test fun questionsStandAboveTheCards() = runTest {
        val (store, desk) = desk()
        store.groups.set(Group.list("""[{"id":"dev","name":"Dev","asks":{"botId":"z","botName":"Coder","text":"Which day?","runId":"r1"}}]"""))
        store.bots.set(listOf(bot("""{"id":"b","name":"Mail Sorter","asks":{"text":"Archive the old mail?","runId":"r9"},"jobs":[{"id":"1","name":"Digest","approved":false,"prompt":"Sum up"}]}""")))
        store.needs.set(Needs())
        runCurrent()
        assertEquals(listOf("q:b:r9", "group:dev", "j:b:1"), desk.state.value.cards.map { it.key })
        assertEquals(3, desk.state.value.open, "a bot that asks waits as a card does: the list is not done")
        assertNull(desk.state.value.allDone)
        assertEquals("r9", desk.state.value.cards.first().answer?.of, "what is typed and not sent is kept by the reply that asks")
    }

    @Test fun whatTheStoreHoldsIsShownAtOnce() = runTest {
        val store = Store(backgroundScope, MutableStateFlow(null))
        store.bots.set(emptyList())
        store.needs.set(Needs(asks = listOf(ask(permission))))
        assertEquals(listOf("a:a1"), NeedsDesk(store, api, backgroundScope).state.value.cards.map { it.key }, "before anything ran: no empty screen first")
    }

    @Test fun aClosedCardKeepsTheRestForWhenItOpens() = runTest {
        val (store, desk) = desk()
        store.bots.set(listOf(bot("""{"id":"ops","name":"Ops","jobs":[{"id":"j1","name":"Disk check","kind":"script","cron":"0 9 * * *","approved":true,"script":"df -h","change":{"at":"x","by":"bot","script":"df -h /","summary":"It looks at the main disk alone."}}]}""")))
        store.needs.set(Needs())
        runCurrent()
        val card = desk.state.value.cards.single()
        assertTrue(card.folds)
        val closed = card.blocks.filter { it.shows == NeedsWhen.ALWAYS }
        assertEquals("It looks at the main disk alone.", closed.first().text)
        assertEquals(SEE_FULL_CHANGE, closed.first().more)
        assertTrue(closed.none { it.look == NeedsLook.CODE }, "the scripts wait for the card to open")
        assertEquals(listOf("df -h", "df -h /"), card.blocks.filter { it.look == NeedsLook.CODE }.map { it.text })
        assertTrue(assertNotNull(card.buttons.first { it.id == NeedsDesk.ALWAYS }.ask).grave)
        // A card that is typed into never folds.
        store.bots.set(emptyList())
        store.needs.set(loginRequest())
        runCurrent()
        assertFalse(desk.state.value.cards.single().folds)
        assertEquals("It goes straight into your vault. The bot never sees the password.", desk.state.value.cards.single().login?.lead)
    }

    @Test fun anAnswerToAQuestionSaysWhetherItWent() = runTest {
        var tries = 0
        val botdot = FakeBotdot { r -> if (r.path == "/bots/b/run" && ++tries == 1) 500 to """{"error":"botdot is busy"}""" else 200 to """{"id":"run2"}""" }
        val (store, desk) = desk(botdot.api)
        store.bots.set(listOf(bot("""{"id":"b","name":"B","asks":{"text":"Archive?","runId":"r9"}}""")))
        store.needs.set(Needs())
        runCurrent()
        assertFalse(desk.answer("q:b:r9", listOf("Yes")), "refused: the phone keeps what was typed")
        assertFalse(desk.answer("q:b:r9", listOf("  ")), "nothing to send")
        assertTrue(desk.answer("q:b:r9", listOf("Yes")))
    }

    @Test fun anUnlockGoesOnAfterItsScreenAndEveryScreenShowsIt() = runTest {
        val said = mutableListOf<String>()
        val secrets = NeedsSecrets { said += it }
        val open = Mutex(locked = true)
        val botdot = FakeBotdot { r -> if (r.path.endsWith("/unlock")) open.withLock { }; 200 to "{}" }
        val (store, first) = desk(botdot.api, secrets = secrets)
        store.bots.set(emptyList())
        store.needs.set(locked())
        runCurrent()
        val going = launch { first.unlock("right one") }
        runCurrent()
        assertEquals("Unlocking Password Manager…", first.state.value.cards.single().busy)
        first.close()
        val second = NeedsDesk(store, botdot.api, backgroundScope, secrets = secrets)
        runCurrent()
        assertEquals("Unlocking Password Manager…", second.state.value.cards.single().busy)
        open.unlock()
        going.join()
        runCurrent()
        assertEquals(listOf("Bitwarden is unlocked"), said, "said once, by the phone, whatever is on screen")
        assertNull(second.state.value.cards.single().busy)
        assertNull(second.state.value.notice)
    }

    @Test fun openAppsStandsOnlyWhereThePhoneHasThatScreen() = runTest {
        val card = ask("""{"id":"c1","kind":"connect-app","title":"Set up Composio","name":"Gmail","act":{"verb":"open","screen":"connectors","label":"Open Apps"},"bot":{"id":"b","name":"B"}}""")
        val opened = mutableListOf<String>()
        for ((openApps, labels) in listOf<Pair<((String) -> Unit)?, List<String>>>(null to listOf("Not now"), { id: String -> opened += id } to listOf("Not now", "Open Apps"))) {
            val (store, desk) = desk(openApps = openApps)
            store.version.set(VersionInfo(features = listOf(CONNECT_CARDS)))
            store.bots.set(emptyList())
            store.needs.set(Needs(asks = listOf(card)))
            runCurrent()
            assertEquals(labels, desk.state.value.cards.single().buttons.map { it.label })
            desk.press("a:c1", NeedsDesk.YES)
        }
        assertEquals(listOf("c1"), opened, "the card whose button it was")
    }

    @Test fun anAskTheRunsYesCouldNotAnswerSaysWhyOnItsOwnCard() = runTest {
        val botdot = FakeBotdot { r -> if (r.path == "/asks/batch/run1") 200 to """{"answers":[{"id":"a1","ok":true},{"id":"a2","ok":false,"error":"That app is gone."}]}""" else 404 to "{}" }
        val (store, desk) = desk(botdot.api)
        store.bots.set(emptyList())
        store.needs.set(Needs(asks = listOf("a1", "a2").map { ask("""{"id":"$it","kind":"permission","permission":"web","bot":{"id":"b","name":"B"},"batch":{"id":"run1","title":"B waits for 2 things"}}""") }))
        runCurrent()
        assertEquals(listOf(listOf("b:run1", "a:a1", "a:a2")), needsGroups(desk.state.value.cards).map { g -> g.map { it.key } }, "one card with each ask's own under it")
        desk.press("b:run1", NeedsDesk.YES)
        runCurrent()
        assertEquals("That app is gone.", desk.state.value.cards.first { it.key == "a:a2" }.failed)
    }

    // ---------- in a chat (ChatPlace) ----------

    @Test fun aLoginDeclinedInAChatStaysAsALineUnderItsMessage() = runTest {
        val botdot = FakeBotdot { 200 to "{}" }
        val (store, desk) = desk(botdot.api, chat = "b")
        store.bots.set(emptyList())
        store.needs.set(loginRequest())
        runCurrent()
        assertTrue(botdot.sent().isEmpty(), "a chat's cards are read by who keeps the store")
        desk.press("r:r2", NeedsDesk.NO)
        runCurrent()
        assertTrue(desk.state.value.cards.isEmpty())
        val line = NamedCards.of(desk.state.value.named, listOf("r2")).single()
        assertEquals("A login for shop.example" to "Declined", line.title to line.blocks.single().text)
    }

    @Test fun aBotsChatHasItsOwnCardsUnnamedWithItsSuggestionAndNoApproveAll() = runTest {
        val (store, desk) = desk(chat = "coder")
        store.bots.set(listOf(
            bot("""{"id":"coder","name":"Coder","jobs":[{"id":"1","name":"Digest","approved":false,"prompt":"Sum up the news"},{"id":"2","name":"Summary","approved":false,"prompt":"Sum up the mail"}]}"""),
            bot("""{"id":"mail","name":"Mail","jobs":[{"id":"3","name":"Sort","approved":false,"prompt":"Sort the mail"}]}"""),
        ))
        store.dashboard.set(Dashboard(
            pending = listOf(Tile("t1", title = "Disk", bot = "coder", approved = false, changedBy = "bot")),
            suggestions = listOf(TileSuggestion("s1", bot = "coder", reason = "You check it daily", tile = SuggestedTile(title = "Weather")), TileSuggestion("s2", bot = "mail")),
        ))
        store.chief.set(ChiefOverview(chats = listOf(Api.JSON.decodeFromString(ChiefChatSummary.serializer(), """{"id":"c1","title":"Plan","waiting":{"text":"Do it","from":{"id":"coder","name":"Coder"}}}"""))))
        store.needs.set(Needs())
        runCurrent()
        val s = desk.state.value
        // Its jobs, then its suggestion, then the tile it asked for; another bot's job and the plan are not here.
        assertEquals(listOf("j:coder:1", "j:coder:2", "s:s1", "t:t1"), s.cards.map { it.key })
        assertTrue(s.cards.all { it.who == null }, "in a bot's chat a card needs no name")
        val suggestion = s.cards[2]
        assertEquals("Put “Weather” on your Board?", suggestion.title)
        assertEquals("You check it daily", suggestion.meta)
        assertEquals(listOf("No", "Add"), suggestion.buttons.map { it.label })
        assertNull(s.approveAll)
        assertNull(s.allDone)
    }

    @Test fun theChiefsChatNamesTheBotAndLeavesWhatAMessageNamesToThatMessage() = runTest {
        val (store, desk) = desk(chat = "chief")
        store.bots.set(listOf(bot("""{"id":"coder","name":"Coder","jobs":[{"id":"1","name":"Digest","approved":false,"prompt":"Sum up","changedBy":"chief"}]}""")))
        store.needs.set(Needs(
            asks = listOf(ask("""{"id":"a1","kind":"chief-action","title":"Send it"}"""), ask("""{"id":"a2","kind":"permission","permission":"web","bot":{"id":"coder","name":"Coder"}}""")),
            requests = listOf(LoginRequest("r1", site = "github.com", from = "chief")),
        ))
        desk.namedHere(listOf(listOf("a1", "a2")))
        runCurrent()
        val s = desk.state.value
        assertEquals(listOf("r:r1", "j:coder:1"), s.cards.map { it.key })
        assertEquals("Coder", s.cards[1].who?.name)
        // Under the message that names them: a1, the Chief's own, and a2 too, though it stands in Coder's chat.
        assertEquals(listOf("a:a1", "a:a2"), NamedCards.of(s.named, listOf("a1", "a2")).map { it.key })
        assertNull(s.named.first { it.key == "a:a1" }.who, "the Chief's own card names no one in its chat, as on Android")
    }

    @Test fun aCardAnsweredInAChatLeavesItsEndAndStaysFadedUnderItsMessage() = runTest {
        val botdot = FakeBotdot { 200 to "{}" }
        val (store, desk) = desk(botdot.api, chat = "b")
        store.bots.set(emptyList())
        store.needs.set(Needs(asks = listOf(ask(permission))))
        runCurrent()
        assertEquals(listOf("a:a1"), desk.state.value.cards.map { it.key })
        desk.press("a:a1", NeedsDesk.YES)
        runCurrent()
        assertTrue(desk.state.value.cards.isEmpty(), "at the end of the chat it just leaves (#2099)")
        val faded = NamedCards.of(desk.state.value.named, listOf("a1")).single()
        assertEquals("d:a:a1", faded.key)
        assertTrue(faded.done)
    }

    @Test fun severalAsksOfOneRunThatAMessageNamesAreItsOneCardUnderThatMessage() = runTest {
        val botdot = FakeBotdot { r -> if (r.path == "/asks/batch/run1") 200 to """{"answers":[{"id":"a1","ok":true},{"id":"a2","ok":true}]}""" else 404 to "{}" }
        val (store, desk) = desk(botdot.api, chat = "b")
        store.bots.set(listOf(bot("""{"id":"b","name":"B"}""")))
        val batch = ""","batch":{"id":"run1","title":"B waits for 4 things"}}"""
        store.needs.set(Needs(asks = listOf("a1" to "web", "a2" to "mail", "a3" to "files", "a4" to "calendar").map { (id, what) ->
            ask("""{"id":"$id","kind":"permission","permission":"$what","bot":{"id":"b","name":"B"}""" + batch)
        } + ask("""{"id":"a5","kind":"permission","permission":"shell","bot":{"id":"b","name":"B"}}""")))
        // One reply names a1 and a2, another a5; a3 and a4 of the same run stand at the chat's end.
        desk.namedHere(listOf(listOf("a1", "a2"), listOf("a5")))
        runCurrent()
        val s = desk.state.value
        assertEquals(listOf("b:run1", "a:a3", "a:a4"), s.cards.map { it.key }, "at the end: the run's other asks under their own card")
        val under = NamedCards.of(s.named, listOf("a1", "a2"))
        assertEquals(listOf("b:run1:a1", "a:a1", "a:a2"), under.map { it.key }, "under the reply: one card for what it names, each ask's own under it (Android's AskBatchCard)")
        assertEquals("B waits for 4 things", under[0].title)
        assertEquals(listOf("Decline all", "Allow all"), under[0].buttons.map { it.label })
        assertTrue(under.drop(1).all { it.inner })
        assertEquals(listOf("a:a5"), NamedCards.of(s.named, listOf("a5")).map { it.key }, "another reply's ask alone")
        assertEquals(listOf(listOf("a1", "a2"), listOf("a5")), NamedCards.lists(mapOf("r2" to listOf("a5"), "r1" to listOf("a1", "a2"), "r3" to emptyList())))

        desk.press("b:run1:a1", NeedsDesk.YES)
        runCurrent()
        val sent = botdot.posts().single { it.path == "/asks/batch/run1" }
        assertEquals(listOf("a1", "a2"), Api.JSON.parseToJsonElement(sent.body).jsonObject["ids"]!!.jsonArray.map { it.jsonPrimitive.content }, "Allow all answers only what the reply shows")
        val after = desk.state.value
        assertEquals(listOf("d:a:a1", "d:a:a2"), NamedCards.of(after.named, listOf("a1", "a2")).map { it.key }, "answered: faded lines under the reply")
        assertEquals(listOf("b:run1", "a:a3", "a:a4"), after.cards.map { it.key }, "the end's card is untouched")
    }
}
