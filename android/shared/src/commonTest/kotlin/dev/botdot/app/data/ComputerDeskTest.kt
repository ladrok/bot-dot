package dev.botdot.app.data

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.withContext
import kotlin.test.AfterTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * Settings → Computer for both phones (#2331): which parts show (the account's own boat.dev key, Where, Size, the own PC),
 * what asks before a move, and the calls to botdot, as Android's SettingsScreen drew them before they moved here.
 */
class ComputerDeskTest {
    private fun place(json: String) = Api.JSON.decodeFromString(ComputerPlace.serializer(), json)
    private fun sizes(json: String) = Api.JSON.decodeFromString(BoatSizes.serializer(), json)
    private fun pc(json: String) = Api.JSON.decodeFromString(OwnPc.serializer(), json)
    private fun key(json: String) = Api.JSON.decodeFromString(BoatKey.serializer(), json)
    private fun bots(json: String) = Api.JSON.decodeFromString(kotlinx.serialization.builtins.ListSerializer(Bot.serializer()), json)

    private val sizesJson = """{"size":"large","sizes":[{"id":"default","cpus":2,"memoryGB":4},{"id":"large","cpus":8,"memoryGB":16},{"id":"huge","cpus":32,"memoryGB":64,"available":false}]}"""

    @AfterTest fun advancedAsBefore() = Advanced.take(null, null)

    @Test fun nothingShowsOnAServerWithoutAComputerToChoose() {
        val s = ComputerSection.of(emptyList(), true, null, null, null, null)
        assertEquals(ComputerSection.Kind.NONE, s.kind)
    }

    @Test fun whereAndSizeShowWhileTheOwnerMovesItAndSizeOnlyOnTheBoatPc() {
        val f = listOf("account-computer", "boat-size")
        val here = ComputerSection.of(f, true, place("""{"place":"linux","boat":true}"""), sizes(sizesJson), null, null)
        assertEquals(ComputerSection.Kind.SECTION, here.kind)
        assertEquals("This machine", here.value)
        assertEquals("linux", here.where?.place)
        assertNull(here.size, "no size off the Boat PC")
        assertFalse(here.boatKey)
        assertFalse(here.ownPc)
        val boat = ComputerSection.of(f, true, place("""{"place":"boat","boat":true}"""), sizes(sizesJson), null, null)
        assertEquals("Boat PC", boat.value)
        assertEquals(listOf("default" to "Default · 2 CPU · 4 GB", "large" to "Large · 8 CPU · 16 GB"), boat.size?.offered, "a size boat.dev doesn't make is left out")
    }

    @Test fun theAdminsChoiceIsShownWithoutASwitch() {
        val byAdmin = ComputerSection.of(listOf("account-computer", "computer-place-admin", "boat-size"), true, place("""{"place":"boat","boat":true}"""), sizes(sizesJson), null, null)
        assertEquals(ComputerSection.Kind.SECTION, byAdmin.kind)
        assertEquals("Boat PC", byAdmin.value)
        assertNull(byAdmin.where, "only the admin moves it")
        assertEquals("large", byAdmin.size?.size)
        val sizeByAdmin = ComputerSection.of(listOf("account-computer", "boat-size-admin"), true, place("""{"place":"boat","boat":true}"""), sizes(sizesJson), null, null)
        assertEquals(ComputerSection.Kind.FACT, sizeByAdmin.kind)
        assertEquals("Boat PC · Large", sizeByAdmin.value)
        val elsewhere = ComputerSection.of(listOf("account-computer", "boat-size-admin"), true, place("""{"place":"linux","boat":true}"""), sizes(sizesJson), null, null)
        assertEquals(ComputerSection.Kind.NONE, elsewhere.kind, "no size to say off the Boat PC")
    }

    @Test fun theOwnKeyShowsWithAdvancedOnAndThenTheOwnerChoosesWhereAndSize() {
        val f = listOf("account-computer", "boat-size", "boat-own-key")
        val p = place("""{"place":"boat","boat":true,"ownKey":true}""")
        val on = ComputerSection.of(f, true, p, sizes(sizesJson), null, key("""{"set":true,"check":"ok"}"""))
        assertTrue(on.boatKey)
        assertEquals("boat", on.where?.place)
        assertEquals("large", on.size?.size)
        val off = ComputerSection.of(f, false, p, sizes(sizesJson), null, key("""{"set":true,"check":"ok"}"""))
        assertFalse(off.boatKey, "Advanced off")
        assertEquals("boat", off.where?.place, "the plain Where still shows")
        val notOwner = ComputerSection.of(f, true, place("""{"place":"boat","boat":true}"""), sizes(sizesJson), null, key("""{"set":false}"""))
        assertTrue(notOwner.boatKey)
        assertNull(notOwner.where, "without its own key the admin's choice stands while the key's section shows")
        assertNull(notOwner.size)
    }

    @Test fun theOwnPcShowsWithAdvancedOnAndHasItsOwnWhere() {
        val f = listOf("account-computer", "own-pc")
        val linked = pc("""{"linked":true,"connected":true,"reachable":true}""")
        val onPc = ComputerSection.of(f, true, place("""{"place":"own","boat":true,"ownPc":true}"""), null, linked, null)
        assertEquals(ComputerSection.Kind.SECTION, onPc.kind)
        assertTrue(onPc.ownPc)
        assertEquals("Own PC", onPc.value)
        assertEquals("own", onPc.place?.place)
        assertNull(onPc.where, "the PC's own Where offers the PC")
        val hidden = ComputerSection.of(f, false, place("""{"place":"own","boat":true,"ownPc":true}"""), null, linked, null)
        assertFalse(hidden.ownPc)
        assertEquals(ComputerSection.Kind.NONE, hidden.kind, "with Advanced off the own PC is no place to show")
    }

    @Test fun aMoveAsksFirstWhenABotHasAComputer() {
        val f = listOf("own-pc-copy")
        val withComputer = bots("""[{"id":"a","name":"A","computer":"linux"}]""")
        val without = bots("""[{"id":"a","name":"A"}]""")
        assertEquals(ComputerSection.Ask.FILES, ComputerSection.ask(false, withComputer, f, "linux", "boat"))
        assertEquals(ComputerSection.Ask.NONE, ComputerSection.ask(false, without, f, "linux", "boat"))
        assertEquals(ComputerSection.Ask.NONE, ComputerSection.ask(false, null, f, "linux", "boat"), "the plain Where asks only of bots it knows")
        assertEquals(ComputerSection.Ask.FILES, ComputerSection.ask(true, null, f, "own", "linux"), "the PC's Where asks while the list loads")
        assertEquals(ComputerSection.Ask.EMPTY, ComputerSection.ask(true, withComputer, emptyList(), "own", "linux"), "an older server only starts empty")
        assertEquals(ComputerSection.Ask.NONE, ComputerSection.ask(true, without, f, "own", "linux"))
        assertTrue(ComputerSection.cancels("own", "linux"))
        assertTrue(ComputerSection.cancels("linux", "own"))
        assertFalse(ComputerSection.cancels("linux", "boat"))
    }

    @Test fun removingTheKeySaysWhatHappensToWhatItMade() {
        assertEquals("Your bots then work on this machine.", ComputerSection.removeKeyText(key("""{"set":true}""")))
        assertEquals("Your bots then go on with the admin's key on the Boat PC.", ComputerSection.removeKeyText(key("""{"set":true,"machineKey":true}""")))
        assertEquals("Your bots then work on this machine. It made 2 machines on boat.dev: delete them with their files, or keep them there.",
            ComputerSection.removeKeyText(key("""{"set":true,"machines":2}""")))
    }

    // ---------- the desk, against a fake botdot ----------

    private suspend fun TestScope.settle(until: suspend () -> Boolean) {
        repeat(200) {
            runCurrent()
            if (until()) return
            withContext(Dispatchers.Default) { delay(5) }
        }
        runCurrent()
    }

    private val features = """["account-computer","boat-size","boat-own-key","own-pc","advanced"]"""

    private fun server(onKey: (Took) -> Pair<Int, String> = { 200 to """{"set":true,"check":"ok"}""" }) = FakeServer { t ->
        when {
            t.path == "/api/version" -> 200 to """{"boat":true,"features":$features}"""
            t.path == "/api/settings" && t.method == "GET" -> 200 to """{"settings":{"advanced":true}}"""
            t.path == "/api/settings/computer" -> 200 to """{"place":"boat","boat":true,"ownKey":true}"""
            t.path == "/api/settings/boat-size" -> 200 to sizesJson
            t.path == "/api/settings/own-pc/line" -> 200 to """{"line":"curl x | sh","scriptUrl":"https://botdot.test/s","expires":"2099-01-01T00:00:00Z"}"""
            t.path == "/api/settings/own-pc" && t.method == "DELETE" -> 200 to """{"linked":false,"reachable":true}"""
            t.path == "/api/settings/own-pc" -> 200 to """{"linked":false,"reachable":true}"""
            t.path == "/api/settings/boat-key" && t.method == "GET" -> 200 to """{"set":false}"""
            t.path == "/api/settings/boat-key" -> onKey(t)
            t.path == "/api/bots" -> 200 to """[]"""
            else -> 404 to """{"error":"no"}"""
        }
    }

    private fun TestScope.store() = Store(backgroundScope, MutableStateFlow(null))

    @Test fun itReadsEverythingTheSectionShows() = runTest {
        val s = server()
        val d = ComputerDesk(s.api, store())
        d.load()
        settle { d.state.value.place != null && d.state.value.boatKey != null && d.state.value.ownPc != null }
        val st = d.state.value
        assertEquals(ComputerSection.Kind.SECTION, st.section.kind)
        assertEquals("Boat PC", st.section.value)
        assertTrue(st.section.boatKey)
        assertTrue(st.section.ownPc)
        assertEquals("large", st.section.size?.size)
        assertEquals("Not set", st.boatKey?.stateLine)
    }

    @Test fun eachChangeIsSentAndSaid() = runTest {
        val s = server()
        val d = ComputerDesk(s.api, store())
        d.load()
        settle { d.state.value.place != null }
        d.setSize("default")
        d.move("linux", true)
        assertTrue(d.setBoatKey("k-123"))
        d.removeBoatKey("keep")
        d.makeLine()
        assertEquals("curl x | sh", d.state.value.line?.line)
        assertTrue(d.state.value.countdownNow().startsWith("Expires in "))
        d.removeOwnPc()
        assertNull(d.state.value.line)
        val changes = s.posts()
        assertEquals("""{"size":"default"}""", changes.first { it.path == "/api/settings/boat-size" }.body)
        assertEquals("""{"place":"linux","moveFiles":true}""", changes.first { it.path == "/api/settings/computer" }.body)
        assertEquals("""{"key":"k-123"}""", changes.first { it.path == "/api/settings/boat-key" && it.method == "PUT" }.body)
        assertEquals("machines=keep", changes.first { it.path == "/api/settings/boat-key" && it.method == "DELETE" }.query)
        assertTrue(changes.any { it.method == "POST" && it.path == "/api/settings/own-pc/line" })
        assertTrue(changes.any { it.method == "DELETE" && it.path == "/api/settings/own-pc" })
        assertEquals("Removed", d.state.value.notice)
        assertNull(d.state.value.error)
    }

    @Test fun advancedSwitchedOffHidesTheOwnKeyAndTheOwnPcAtOnce() = runTest {
        val d = ComputerDesk(server().api, store())
        d.load()
        settle { d.state.value.ownPc != null && d.state.value.boatKey != null }
        assertTrue(d.state.value.section.boatKey)
        d.takeAdvanced(false)
        assertFalse(d.state.value.section.boatKey)
        assertFalse(d.state.value.section.ownPc)
    }

    @Test fun aFailedReadKeepsTheAppsAdvancedAndNeverChangesIt() = runTest {
        Advanced.take(listOf("advanced"), AppSettings(advanced = false))
        val s = FakeServer { t -> if (t.path == "/api/version") 200 to """{"boat":true,"features":$features}""" else 500 to """{"error":"down"}""" }
        val d = ComputerDesk(s.api, store())
        d.load()
        assertFalse(d.state.value.advanced, "the settings read failed: Advanced stays as the app holds it")
        assertFalse(Advanced.on.value)
    }

    @Test fun removingAKeyThatMadeMachinesAsksWhatHappensToThem() {
        assertTrue(ComputerSection.removeKeyAsksMachines(key("""{"set":true,"machines":1}""")))
        assertFalse(ComputerSection.removeKeyAsksMachines(key("""{"set":true}""")))
        assertFalse(ComputerSection.removeKeyAsksMachines(null))
    }

    @Test fun boatDevsRefusalIsSaidAndTheKeyIsNotTaken() = runTest {
        val s = server { 400 to """{"error":"boat.dev refuses this key"}""" }
        val d = ComputerDesk(s.api, store())
        assertFalse(d.setBoatKey("bad"))
        assertEquals("boat.dev refuses this key", d.state.value.error)
        assertTrue(s.sent().any { it.method == "GET" && it.path == "/api/settings/boat-key" }, "read again, as Android does")
    }
}
