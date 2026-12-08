package dev.botdot.app.data

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** Where a bot's computer is and its proxy, for both phones (BotSettings): when each shows, its choices, the move's question. */
class BotComputerProxyTest {
    private fun bot(json: String) = Api.JSON.decodeFromString(Bot.serializer(), json)
    private val linux = bot("""{"id":"a","name":"A","computer":"linux","proxy":""}""")
    private val boatF = listOf("boat-computer", "computer-move")

    @Test fun theComputerShowsWithAdvancedOnABotdotWithBoatDevAndNotWhereTheAccountChooses() {
        assertEquals(listOf("none", "linux", "boat"), BotSettings.computerChoices(true, boatF, boat = true, linux)?.map { it.id })
        assertEquals(listOf("linux", "boat"), BotSettings.computerChoices(true, boatF + "everything-allowed", true, linux)?.map { it.id }, "every bot has one: no None")
        assertNull(BotSettings.computerChoices(false, boatF, true, linux), "Advanced off")
        assertNull(BotSettings.computerChoices(true, boatF + "account-computer", true, linux), "the account chooses it in Settings")
        assertNull(BotSettings.computerChoices(true, boatF, boat = false, linux), "no boat.dev key")
        assertTrue(BotSettings.computerChoices(true, boatF, boat = false, bot("""{"id":"a","name":"A","computer":"boat"}""")) != null, "already there: still shown")
    }

    @Test fun aMoveBetweenComputersAsksAboutItsFilesAndTheDraftFollows() {
        assertTrue(BotSettings.asksMove(boatF, linux, "boat"))
        assertFalse(BotSettings.asksMove(boatF, linux, "linux"), "the same")
        assertFalse(BotSettings.asksMove(boatF, linux, "none"), "to none: nothing to move")
        assertFalse(BotSettings.asksMove(listOf("boat-computer"), linux, "boat"), "no computer-move")
        assertEquals("Copy its files to the Boat PC?", BotSettings.moveQuestion("boat"))
        val d = BotDraft(computer = true, computerOn = "linux").withComputerOn("boat", move = true)
        assertEquals(Triple(true, "boat", true), Triple(d.computer, d.computerOn, d.moveFiles))
        assertEquals("none", BotSettings.computerValue(d.withComputerOn("none", false)))
    }

    private val placeF = listOf("account-computer", "computer-place-admin", "computer-move", "bot-computer-place")

    @Test fun aBotsOwnPlaceShowsWithAdvancedOnAndABoatDevKeyAndNotWithoutThem() {
        assertEquals(listOf("" to "Account's choice", "linux" to "This machine", "boat" to "Boat PC"),
            BotSettings.placeChoices(true, placeF, boat = true, linux)?.map { it.id to it.label })
        assertEquals("Account's (Boat PC)", BotSettings.placeChoices(true, placeF, true, linux, account = "boat")?.first()?.label)
        assertNull(BotSettings.placeChoices(false, placeF, true, linux), "Advanced off: the row is hidden")
        assertNull(BotSettings.placeChoices(true, placeF, boat = false, linux), "no boat.dev key: the choice is not offered")
        assertNull(BotSettings.placeChoices(true, listOf("account-computer"), true, linux), "an older server")
        assertTrue(BotSettings.placeChoices(true, placeF, boat = false, bot("""{"id":"a","name":"A","computer":"boat","computerPlace":"boat"}""")) != null, "already there: it can come back")
    }

    private val ownF = placeF + listOf("own-pc", "own-pc-copy", "bot-own-pc")

    @Test fun theOwnPcIsABotsPlaceOnlyWhileAPcIsLinkedAndForABotAlreadyThere() {
        assertEquals(listOf("" to "Account's choice", "linux" to "This machine", "own" to "Own PC"),
            BotSettings.placeChoices(true, ownF, boat = false, linux, ownPc = true)?.map { it.id to it.label }, "no boat.dev key: only the PC to add")
        assertEquals(listOf("", "linux", "boat", "own"), BotSettings.placeChoices(true, ownF, boat = true, linux, ownPc = true)?.map { it.id })
        assertEquals(listOf("", "linux", "boat"), BotSettings.placeChoices(true, ownF, boat = true, linux, ownPc = false)?.map { it.id }, "no PC linked: not offered")
        assertNull(BotSettings.placeChoices(true, ownF, boat = false, linux, ownPc = false), "nothing to choose between")
        assertNull(BotSettings.placeChoices(true, placeF, boat = false, linux, ownPc = true), "a server from before bot-own-pc")
        assertNull(BotSettings.placeChoices(false, ownF, boat = false, linux, ownPc = true), "Advanced off")
        val there = bot("""{"id":"a","name":"A","computer":"own","computerPlace":"own"}""")
        assertEquals(listOf("", "linux", "own"), BotSettings.placeChoices(true, ownF, boat = false, there, ownPc = false)?.map { it.id }, "already there: it can come back")
        assertEquals("Account's (Own PC)", BotSettings.placeChoices(true, ownF, false, linux, account = "own", ownPc = true)?.first()?.label)
        assertEquals("Account's (This machine)", BotSettings.placeChoices(true, ownF, false, linux, account = "linux", ownPc = true)?.first()?.label)
    }

    @Test fun aMoveToOrFromTheOwnPcAsksAboutItsFilesAndSendsTheChoice() {
        val onOwn = bot("""{"id":"a","name":"A","computer":"own","computerPlace":"own"}""")
        assertTrue(BotSettings.asksMove(ownF, linux, "own"))
        assertTrue(BotSettings.asksMove(ownF, onOwn, "linux"))
        assertTrue(BotSettings.asksMove(ownF, onOwn, "boat"))
        assertFalse(BotSettings.asksMove(ownF, onOwn, "own"), "the same place")
        assertFalse(BotSettings.asksMove(ownF - "own-pc-copy", linux, "own"), "a server that does not copy to the PC: it starts empty, nothing to ask")
        assertTrue(BotSettings.asksMove(ownF - "own-pc-copy", linux, "boat"), "the other places are asked as before")
        assertEquals("Copy its files to your own PC?", BotSettings.moveQuestion("own"))
        assertEquals("Copy its files to this machine?", BotSettings.moveQuestion("linux"))
        val b = bot("""{"id":"a","name":"A","computer":"linux","computerPlace":""}""")
        val d = BotSettings.draft(b, emptyList())
        val copy = BotSettings.changes(b, d.withComputerPlace("own", move = true), ownF, emptyList())
        assertEquals("own", copy["computerPlace"]?.toString()?.trim('"'))
        assertEquals("true", copy["moveFiles"]?.toString())
        assertFalse("moveFiles" in BotSettings.changes(b, d.withComputerPlace("own", move = false), ownF, emptyList()), "Start empty")
        val back = BotSettings.changes(onOwn, BotSettings.draft(onOwn, emptyList()).withComputerPlace("", move = true), ownF, emptyList())
        assertEquals("", back["computerPlace"]?.toString()?.trim('"'))
        assertEquals("true", back["moveFiles"]?.toString())
    }

    @Test fun theAccountsOwnPcAnswerTellsWhetherAPcIsLinked() {
        assertTrue(Api.JSON.decodeFromString(ComputerPlace.serializer(), """{"place":"linux","ownPc":true}""").ownPc)
        assertFalse(Api.JSON.decodeFromString(ComputerPlace.serializer(), """{"place":"linux"}""").ownPc)
        assertTrue(ComputerPlace.asksOwnPc(ownF), "the bot's own place reads it")
        assertFalse(ComputerPlace.asksOwnPc(placeF))
    }

    @Test fun aChangeOfItsOwnPlaceIsSentAloneWithItsFilesWhenAsked() {
        val b = bot("""{"id":"a","name":"A","computer":"linux","computerPlace":""}""")
        assertEquals("", b.computerPlace)
        val d = BotSettings.draft(b, emptyList())
        assertEquals("", d.computerPlace)
        assertFalse("computerPlace" in BotSettings.changes(b, d, placeF, emptyList()), "nothing changed, nothing sent")
        val boat = BotSettings.changes(b, d.withComputerPlace("boat", move = true), placeF, emptyList())
        assertEquals("boat", boat["computerPlace"]?.toString()?.trim('"'))
        assertEquals("true", boat["moveFiles"]?.toString())
        assertFalse("computer" in boat, "the server decides where it works")
        val empty = BotSettings.changes(b, d.withComputerPlace("boat", move = false), placeF, emptyList())
        assertFalse("moveFiles" in empty)
        assertTrue(BotSettings.asksMove(placeF, b, "boat"), "from this machine to boat.dev its files are asked about")
        assertFalse(BotSettings.asksMove(placeF, b, "linux"), "the same place: nothing to move")
    }

    @Test fun theProxyIsOnThisMachineOnlyWithTheAccountsChoices() {
        val list = ProxyList(listOf(Proxy(id = "p1", name = "Home")), default = "p1")
        assertEquals(listOf("" to "Account's (Home)", "none" to "No proxy", "p1" to "Home"), BotSettings.proxyChoices(true, listOf(Proxies.FEATURE), linux, list)?.map { it.id to it.label })
        assertNull(BotSettings.proxyChoices(true, listOf(Proxies.FEATURE), bot("""{"id":"a","name":"A","computer":"boat"}"""), list), "boat.dev's browser uses the account's")
        assertNull(BotSettings.proxyChoices(false, listOf(Proxies.FEATURE), linux, list), "Advanced off")
        assertNull(BotSettings.proxyChoices(true, listOf(Proxies.FEATURE), linux, ProxyList()), "no proxies and none set: no row")
    }
}
