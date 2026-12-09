package dev.botdot.app.data

import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue
import kotlin.time.Instant

/** The account's own PC in Settings → Computer (ADR 330, #2127), for both phones: when it shows, its words, the line's countdown, the choices and the calls to botdot. */
class OwnPcTest {
    private fun pc(json: String) = Api.JSON.decodeFromString(OwnPc.serializer(), json)
    private val features = listOf("account-computer", "own-pc", "boat-own-key")
    private val gb8 = 8L * 1024 * 1024 * 1024

    @Test fun theRowShowsOnlyWithAdvancedOnAndAServerThatAnnouncesIt() {
        assertTrue(OwnPcRules.shows(features, advanced = true))
        assertFalse(OwnPcRules.shows(features, advanced = false))
        assertFalse(OwnPcRules.shows(listOf("account-computer"), advanced = true), "an older server")
        assertFalse(OwnPcRules.shows(null, advanced = true))
    }

    @Test fun aPcThatIsConnectedAwayOrWaitingIsSaidInWords() {
        val on = pc("""{"linked":true,"connected":true,"since":"2026-12-08T10:00:00.000Z","name":"homelab","cpus":4,"memory":$gb8,"system":"Ubuntu 24.04.5 LTS","version":"1","reachable":true}""")
        assertEquals("Connected", OwnPcRules.state(on))
        assertFalse(OwnPcRules.away(on))
        assertEquals("homelab · 4 CPUs · 8 GB", OwnPcRules.facts(on))
        val away = pc("""{"linked":true,"connected":false,"awaySince":"2026-12-08T10:00:00.000Z","name":"homelab","cpus":2,"memory":${512L * 1024 * 1024},"reachable":true}""")
        assertTrue(OwnPcRules.state(away).startsWith("Away since "))
        assertTrue(OwnPcRules.away(away))
        assertEquals("homelab · 2 CPUs · 1 GB", OwnPcRules.facts(away), "memory is never said as 0 GB")
        val first = pc("""{"linked":true,"connected":false,"reachable":true}""")
        assertEquals("Waiting for your PC…", OwnPcRules.state(first))
        assertFalse(OwnPcRules.away(first))
        assertEquals("", OwnPcRules.facts(first), "before the connector said anything")
        assertEquals("", OwnPcRules.state(pc("""{"linked":false,"connected":false,"reachable":true}""")))
    }

    @Test fun theScreenSetupIsSaidUnderConnectedAndFailedIsTheErrorKind() {
        val installing = pc("""{"linked":true,"connected":true,"reachable":true,"screens":{"state":"installing","text":"Setting up the screens and browsers for your bots. This takes a few minutes, once."}}""")
        assertEquals("Setting up the screens and browsers for your bots. This takes a few minutes, once.", OwnPcRules.screens(installing))
        assertFalse(OwnPcRules.screensFailed(installing))
        val failed = pc("""{"linked":true,"connected":true,"reachable":true,"screens":{"state":"failed","step":"Camoufox (exit 1)","text":"The screen setup failed at “Camoufox (exit 1)”."}}""")
        assertEquals("The screen setup failed at “Camoufox (exit 1)”.", OwnPcRules.screens(failed))
        assertTrue(OwnPcRules.screensFailed(failed))
        assertEquals(null, OwnPcRules.screens(pc("""{"linked":true,"connected":true,"reachable":true,"screens":{"state":"ready"}}""")), "ready says nothing")
        assertEquals(null, OwnPcRules.screens(pc("""{"linked":true,"connected":true,"reachable":true}""")), "an older server, or a PC not asked for screens yet")
        assertEquals(null, OwnPcRules.screens(pc("""{"linked":true,"connected":false,"reachable":true,"screens":{"state":"failed","text":"x"}}""")), "an away PC shows no setup")
        assertFalse(OwnPcRules.screensFailed(pc("""{"linked":true,"connected":false,"reachable":true,"screens":{"state":"failed","text":"x"}}""")))
    }

    @Test fun theModelHasNoKeyAndAnUnreachableBotdotHasNoLine() {
        assertFalse("key" in Api.JSON.encodeToString(OwnPc.serializer(), pc("""{"linked":true,"connected":true,"key":"x","reachable":true}""")).lowercase())
        assertFalse(pc("""{"linked":false,"connected":false,"reachable":false}""").reachable)
    }

    @Test fun theLineCountsDownAndSaysWhenItEnded() {
        val line = Api.JSON.decodeFromString(OwnPcLine.serializer(), """{"line":"curl -fsSL https://botdot.example/connect/a/c | sudo sh","scriptUrl":"https://botdot.example/connect/a/c","expires":"2026-12-08T10:10:00.000Z"}""")
        val start = Instant.parse("2026-12-08T10:00:00.000Z")
        assertEquals("Expires in 10:00", OwnPcRules.countdown(line, start))
        assertEquals("Expires in 10:00", OwnPcRules.countdown(line, Instant.parse("2026-12-08T10:00:00.500Z")), "a part of a second counts as the whole")
        assertEquals("Expires in 9:59", OwnPcRules.countdown(line, Instant.parse("2026-12-08T10:00:01.000Z")))
        assertEquals("Expires in 0:01", OwnPcRules.countdown(line, Instant.parse("2026-12-08T10:09:59.000Z")))
        assertEquals("This line has expired.", OwnPcRules.countdown(line, Instant.parse("2026-12-08T10:10:00.000Z")))
        assertEquals("This line has expired.", OwnPcRules.countdown(line, Instant.parse("2026-12-08T11:00:00.000Z")))
        assertEquals("This line has expired.", OwnPcRules.countdown(null, start))
        assertEquals(0, OwnPcRules.secondsLeft(OwnPcLine(expires = "not a time"), start))
    }

    @Test fun theOwnPcIsAChoiceOfWhereAndBoatDevOnlyWithTheOwnKey() {
        val linked = ComputerPlace(place = "linux", ownPc = true)
        assertEquals(listOf("linux" to "This machine", "own" to "Own PC"), OwnPcRules.places(linked))
        assertEquals(listOf("linux", "own", "boat"), OwnPcRules.places(linked.copy(ownKey = true)).map { it.first })
        assertEquals(listOf("linux", "own", "boat"), OwnPcRules.places(linked.copy(place = "boat")).map { it.first }, "it is there: it can come back")
        assertEquals("Own PC", ComputerPlace.name("own"))
        assertEquals("This machine", ComputerPlace.name("linux"))
        assertEquals(listOf("linux", "boat"), ComputerPlace.options.map { it.first }, "a bot's own place has no own PC yet")
        assertTrue(Api.JSON.decodeFromString(ComputerPlace.serializer(), """{"place":"own","boat":false,"ownKey":false,"ownPc":true}""").ownPc)
        assertFalse(Api.JSON.decodeFromString(ComputerPlace.serializer(), """{"place":"linux"}""").ownPc, "an older server")
    }

    @Test fun accountMovesOnlyOfferToCopyToOrFromThePcOnServersThatCanCopy() {
        val on = Api.JSON.decodeFromString(Bot.serializer(), """{"id":"a","name":"A","computer":"linux"}""")
        val none = Api.JSON.decodeFromString(Bot.serializer(), """{"id":"b","name":"B","computer":"none"}""")
        val source = features + "own-pc-copy"
        for ((from, to) in listOf("linux" to "own", "own" to "linux", "boat" to "own", "own" to "boat")) {
            assertTrue(OwnPcRules.canCopy(source, from, to))
            assertFalse(OwnPcRules.canCopy(features, from, to), "an older server")
        }
        assertTrue(OwnPcRules.canCopy(features, "linux", "boat"), "those two copy their files or not, as before")
        assertTrue(OwnPcRules.asksBeforeMove(listOf(on, none)))
        assertFalse(OwnPcRules.asksBeforeMove(listOf(none)), "no bot has a computer: nothing to ask")
        assertTrue(OwnPcRules.asksBeforeMove(listOf(on.copy(computer = "own"))))
        assertTrue(OwnPcRules.asksBeforeMove(null), "the bot list may still be loading")
        assertEquals("Copy the bots' files to your own PC?", OwnPcRules.copyQuestion("own"))
        assertEquals("Copy the bots' files to this machine?", OwnPcRules.copyQuestion("linux"))
        assertEquals("Copy the bots' files to the Boat PC?", OwnPcRules.copyQuestion("boat"))
        assertEquals("Your bots will work on your own PC, with empty folders. Their files stay where they are.", OwnPcRules.moveQuestion("own"))
        assertEquals("Your bots will work here, with empty folders. Their files stay on your own PC.", OwnPcRules.moveQuestion("linux"))
        assertEquals("Your bots will work on the Boat PC, with empty folders. Their files stay on your own PC.", OwnPcRules.moveQuestion("boat"))
    }

    @Test fun removeNamesTheNumberOfBotsAndThePlaceTheyMoveTo() {
        assertEquals(0, pc("""{"linked":true}""").bots, "an older server leaves out the count")
        assertEquals("Remove this PC? Its connector stops and disables itself, and your bots can no longer reach it. Nothing else is deleted from it.",
            OwnPcRules.removeQuestion(pc("""{"linked":true,"bots":0}"""), ComputerPlace("linux")))
        val one = OwnPcRules.removeQuestion(pc("""{"linked":true,"bots":1}"""), ComputerPlace("own"))
        assertTrue(one.contains("1 bot will move to the account's computer (This machine)"), one)
        assertTrue(one.contains("starting with empty folders"), one)
        val many = OwnPcRules.removeQuestion(pc("""{"linked":true,"bots":3}"""), ComputerPlace("boat"))
        assertTrue(many.contains("3 bots will move to the account's computer (Boat PC)"), many)
        assertTrue(many.contains("their files stay on your PC"), many)
    }

    @Test fun aBotOnTheOwnPcKeepsItsComputerWhenItsSettingsAreSaved() {
        val onPc = Api.JSON.decodeFromString(Bot.serializer(), """{"id":"a","name":"A","computer":"own"}""")
        val d = BotSettings.draft(onPc, emptyList())
        assertTrue(d.computer)
        assertEquals("own", d.computerOn)
        val renamed = BotSettings.changes(onPc, d.copy(name = "B"), features, emptyList())
        assertFalse("computer" in renamed, "a rename must not switch its computer off")
        assertEquals("B", renamed["name"]?.toString()?.trim('"'))
    }

    @Test fun theCallsToBotdot() = runTest {
        val s = FakeServer { t ->
            when {
                t.path == "/api/settings/own-pc/line" && t.method == "POST" -> 201 to """{"line":"curl -fsSL https://botdot.example/connect/a/c | sudo sh","scriptUrl":"https://botdot.example/connect/a/c","expires":"2026-12-08T10:10:00.000Z"}"""
                t.path == "/api/settings/own-pc" && t.method == "DELETE" -> 200 to """{"linked":false,"connected":false,"reachable":true,"removed":true}"""
                t.path == "/api/settings/own-pc" -> 200 to """{"linked":true,"connected":true,"name":"homelab","cpus":4,"memory":8589934592,"reachable":true}"""
                t.path == "/api/settings/computer" && t.method == "PUT" -> 200 to """{"place":"own","ownPc":true}"""
                else -> 404 to "{}"
            }
        }
        val api = s.api
        assertEquals("homelab", api.ownPc().name)
        assertTrue(api.ownPcLine().line.endsWith("| sudo sh"))
        assertTrue(api.setComputerPlace("own", true).ownPc)
        assertTrue(api.setComputerPlace("linux", false).ownPc)
        assertFalse(api.removeOwnPc().linked)
        val sent = s.posts().map { it.method to it.path }
        assertEquals(listOf("POST" to "/api/settings/own-pc/line", "PUT" to "/api/settings/computer", "PUT" to "/api/settings/computer", "DELETE" to "/api/settings/own-pc"), sent)
        assertEquals("""{"place":"own","moveFiles":true}""", s.posts()[1].body.replace(" ", ""))
        assertEquals("""{"place":"linux","moveFiles":false}""", s.posts()[2].body.replace(" ", ""))
    }

    @Test fun whyBotdotRefusedALineIsSaid() = runTest {
        val s = FakeServer { 409 to """{"error":"A PC can't reach your botdot yet.","reachable":false}""" }
        val e = try { s.api.ownPcLine(); null } catch (e: ApiException) { e }
        assertEquals("A PC can't reach your botdot yet.", e?.message)
        assertEquals(409, e?.status)
    }
}
