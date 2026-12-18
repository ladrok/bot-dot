package dev.botdot.app.data

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.withContext
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull

/**
 * An app's card on the iPhone's Board and its page in full screen (ADR 353, #2347): what Android's AppCard does around
 * its frame, on the shared Store's AppData, with botdot a fake ([FakeServer]).
 */
class AppDeskTest {
    private val frameUrl = "https://botdot.example:8443/tester/eyJiIjoieCJ9.Mh-vGYCwj8o_kg6d_uCGX8KYlH0uH0yG/index.html"
    private val app = Tile(id = "t1", kind = "page", title = "Weather Todo", size = "small", page = TilePage("keeper", "weather-todo", kind = "interactive"), app = TileApp(frameUrl, rev = "r1"))

    private fun TestScope.desk(features: List<String> = listOf(AppCards.FEATURE), server: FakeServer = FakeServer { 200 to "{}" }): Triple<Store, AppDesk, FakeServer> {
        val store = Store(backgroundScope, MutableStateFlow(server.api))
        runCurrent() // the Store takes its botdot (and clears what it knew of another) before it is told anything
        store.bots.set(listOf(Api.JSON.decodeFromString(Bot.serializer(), """{"id":"keeper","name":"Home Keeper","color":"#336699"}""")))
        store.version.set(VersionInfo(features = features))
        return Triple(store, AppDesk(store, server.api), server)
    }

    @Test fun anAppsPageInFullScreenIsTheSameAppButNotAnOlderVersionNorTheChiefsPage() = runTest {
        val (_, desk, _) = desk()
        val site = InteractiveView(current = 3, shown = 3, frame = frameUrl)
        assertTrue(desk.holds("keeper", site))
        assertFalse(desk.holds("keeper", site.copy(shown = 2)), "an older version shown keeps nothing")
        assertFalse(desk.holds(Pages.CHIEF, site))
        assertFalse(desk.holds(null, site), "a file that is no bot's page")
        val (_, before, _) = desk(features = emptyList())
        assertFalse(before.holds("keeper", site), "a botdot before app-tiles")
    }

    @Test fun changeItStartsTheChiefsBoxWithThePageNamedUnderItsBot() = runTest {
        val (_, desk, _) = desk()
        assertEquals("@HomeKeeper/WeatherTodo ", desk.changeWords(app))
        assertEquals("@WeatherTodo ", desk.changeWords(app.copy(page = TilePage("gone", "weather-todo", kind = "interactive"))), "a bot the list doesn't know")
    }

    @Test fun aVersionShownOpensThePageAtThatVersionAsAndroidDoes() = runTest {
        val (_, desk, _) = desk()
        assertEquals(DocumentView.Opening("/bots/keeper/pages/weather-todo", "Weather Todo", "Home Keeper", "keeper", null, "weather-todo"), desk.opening(app, null))
        assertEquals("/bots/keeper/pages/weather-todo?version=2", desk.opening(app, 2)?.src)
        assertNull(desk.opening(app.copy(page = null), null))
    }

    @Test fun aCardAndThePageInFullScreenShareOneAppData() = runTest {
        val (store, desk, _) = desk()
        val heard = mutableListOf<JsonElement>()
        val f = desk.hold("keeper", "weather-todo", null, post = { heard += it }, onHeight = {})
        f.height(400.0)
        assertEquals(400, store.appData.heightOf("keeper", "weather-todo"))
        assertEquals(400, desk.heightOf("keeper", "weather-todo"))
        f.release()
    }

    @Test fun resetErasesOnBotdotAndHandsNothingKeptToTheFramesHere() = runTest {
        val (_, desk, server) = desk(server = FakeServer { t ->
            if (t.method == "GET") 200 to """{"data":{"n":1},"rev":"r1"}""" else 200 to """{"rev":null,"version":"v9"}"""
        })
        val heard = mutableListOf<JsonElement>()
        val f = desk.hold("keeper", "weather-todo", null, post = { heard += it }, onHeight = {})
        f.loaded()
        repeat(400) { if (heard.isNotEmpty()) return@repeat; runCurrent(); withContext(Dispatchers.Default) { delay(5) } } // botdot answers on its own thread
        assertEquals(listOf<JsonElement>(Api.JSON.parseToJsonElement("""{"n":1}""")), heard)
        assertEquals("The data of the app was reset", desk.reset("keeper", "weather-todo"))
        val sent = server.posts().single()
        assertEquals("DELETE", sent.method)
        assertEquals("/api/bots/keeper/pages/weather-todo/data", sent.path)
        assertEquals("source=${desk.data.me}", sent.query)
        assertEquals(JsonNull, heard.last())
    }

    @Test fun aRefusalIsSaidInBotdotsWords() = runTest {
        val (_, desk, _) = desk(server = FakeServer { 409 to """{"error":"Not now"}""" })
        assertEquals("Not now", desk.reset("keeper", "weather-todo"))
        assertEquals("Not now", desk.setVersion("keeper", "weather-todo", 2))
        assertEquals("Not now", desk.remove("keeper", "weather-todo"))
        val read = desk.versions("keeper", "weather-todo")
        assertNull(read.site)
        assertEquals("Not now", read.failed)
    }

    @Test fun versionsGoBackToOneAndRemoveFromBoardAreBotdotsCalls() = runTest {
        val (_, desk, server) = desk(server = FakeServer { t ->
            when {
                t.method == "GET" -> 200 to """{"kind":"html","interactive":{"current":3,"shown":3,"versions":[{"n":3},{"n":2}]}}"""
                else -> 200 to """{"page":{"slug":"weather-todo"}}"""
            }
        })
        val read = desk.versions("keeper", "weather-todo")
        assertEquals(listOf(3, 2), read.site?.versions?.map { it.n })
        assertNull(read.failed)
        assertEquals("The page shows version 2 again", desk.setVersion("keeper", "weather-todo", 2))
        assertNull(desk.remove("keeper", "weather-todo"), "nothing to say: the Board is read again")
        val posts = server.posts()
        assertEquals("POST /api/bots/keeper/pages/weather-todo/versions/2", posts[0].let { "${it.method} ${it.path}" })
        assertEquals("PUT /api/bots/keeper/pages/weather-todo/board", posts[1].let { "${it.method} ${it.path}" })
        assertEquals("""{"on":false}""", posts[1].body)
    }

    @Test fun anAppTileOnTheBoardIsAnAppCellAtLeastTwoColumnsWide() = runTest {
        val board = Dashboard(tiles = listOf(app, Tile(id = "t2", kind = "value", title = "Temp")))
        val store = Store(backgroundScope, MutableStateFlow(null))
        store.version.set(VersionInfo(features = listOf(AppCards.FEATURE)))
        store.dashboard.set(board)
        val desk = BoardDesk(store, FakeServer { 200 to Api.JSON.encodeToString(Dashboard.serializer(), board) }.api, backgroundScope) // the Board read again is the same
        desk.width(1000f); runCurrent() // four columns: an app takes two, as on Android
        val cells = desk.state.value.rows.flatten().associateBy { it.key }
        assertTrue(cells.getValue("t1").app)
        assertEquals(2, cells.getValue("t1").span)
        assertFalse(cells.getValue("t2").app)
        store.version.set(VersionInfo(features = emptyList())); runCurrent()
        assertFalse(desk.state.value.rows.flatten().first { it.key == "t1" }.app, "a botdot before app-tiles: a page tile as before")
    }
}
