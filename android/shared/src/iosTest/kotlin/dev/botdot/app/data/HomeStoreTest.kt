package dev.botdot.app.data

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.test.runTest
import kotlinx.io.files.Path
import kotlinx.io.files.SystemFileSystem
import kotlinx.io.files.SystemTemporaryDirectory

/** Home on the iPhone (HomeStore, HomeState, BoardStore): the folded categories, Allow and No, Connect, a chat tile's bot. */
class HomeStoreTest {
    private fun bot(id: String, name: String, group: String = "", running: Boolean = false, pinned: Int = 0) =
        Api.JSON.decodeFromString(Bot.serializer(), """{"id":"$id","name":"$name","group":"$group","running":$running,"pinned":$pinned}""")

    private fun home(bots: List<Bot>, folded: Set<String>) =
        HomeState(bots, emptyList(), emptyList(), null, null, emptyList(), emptyMap(), null, folded = folded)

    private val bots = listOf(bot("a", "Ada", "Work", running = true), bot("b", "Bo", "Work"), bot("c", "Cy"), bot("p", "Pip", "Work", running = true, pinned = 1))

    @Test fun aFoldedCategoryShowsItsHeadingAloneOtherToo() {
        val open = home(bots, emptySet()).rows.layout
        assertTrue(listOf("a", "b", "c").all { it in open }, open.toString())
        val work = home(bots, setOf("Work")).rows.layout
        assertTrue(ListLayout.heading("Work") in work)
        assertFalse("a" in work || "b" in work, "folded: its bots are hidden: $work")
        assertTrue("c" in work)
        val other = home(bots, setOf("")).rows.layout
        assertFalse("c" in other, "Other (\"\") folds as any category: $other")
        assertTrue("a" in other)
    }

    @Test fun aFoldedCategorysDotIsForARunningUnpinnedBotOfIt() {
        assertTrue(home(bots, setOf("Work")).foldedWorks("Work"))
        assertFalse(home(bots, emptySet()).foldedWorks("Work"), "open: no dot")
        assertFalse(home(listOf(bot("b", "Bo", "Work"), bot("p", "Pip", "Work", running = true, pinned = 1)), setOf("Work")).foldedWorks("Work"),
            "only a pinned bot works: it is not in the category's rows")
        assertFalse(home(bots, setOf("")).foldedWorks(""), "Cy rests")
    }

    @Test fun theChiefsDraftsAreThisAccountsOnePerConversation() {
        var kept: String? = "first"
        val session = Session(object : Session.Keep {
            override fun read(server: String) = kept
            override fun write(server: String, token: String?) { kept = token }
        })
        val home = HomeStore(Api("https://127.0.0.1:9", session))
        home.chief("c1").leave("Half a plan")
        assertEquals("", home.chief("c2").takeUnsent(), "another conversation's box")
        assertEquals("Half a plan", home.chief("c1").takeUnsent(), "its chat opened again (#2449)")
        home.chief("c1").leave("Still mine")
        assertEquals("", HomeStore(Api("https://127.0.0.1:8", session)).chief("c1").takeUnsent(), "another botdot's Home")
        session.answered("https://127.0.0.1:9", true, "first", 200, listOf("botdot_session=second")) { "" } // signed in again, maybe someone else
        assertEquals("", home.chief("c1").takeUnsent(), "nothing of the account before")
    }

    @Test fun theFoldIsKeptOnThePhone() = runTest {
        val dir = Path(SystemTemporaryDirectory, "home-store-" + newMessageKey()).toString()
        SystemFileSystem.createDirectories(Path(dir))
        val settings = settingsIn(dir)
        val store = HomeStore(Api("https://127.0.0.1:9"))
        store.keep(settings)
        store.toggleFolded("Work")
        assertEquals(setOf("Work"), settings.foldedGroups.first())
        store.toggleFolded("Work")
        assertEquals(emptySet(), settings.foldedGroups.first())
    }

    @Test fun todaysTabIsKeptOnThePhone() = runTest {
        val dir = Path(SystemTemporaryDirectory, "home-store-" + newMessageKey()).toString()
        SystemFileSystem.createDirectories(Path(dir))
        val settings = settingsIn(dir)
        val store = HomeStore(Api("https://127.0.0.1:9"))
        store.keep(settings)
        store.setHomeTab(HomeTab.ACTIVITY)
        assertEquals(HomeTab.ACTIVITY, HomeTab.of(settings.homeTab.first()))
        store.setHomeTab(HomeTab.NEEDS)
        assertEquals(HomeTab.NEEDS, HomeTab.of(settings.homeTab.first()))
    }

    @Test fun anAnswerThatFailsSaysBotdotsWordsAndWhatWaitsIsReadAgain() = runTest {
        val server = FakeServer { t ->
            if (t.method == "POST" && t.path == "/api/asks/ask1") 409 to """{"error":"It was answered already"}""" else 200 to "[]"
        }
        val home = HomeStore(server.api)
        assertEquals("It was answered already", home.answer("ask1", yes = true))
        val sent = server.sent()
        val post = sent.indexOfFirst { it.method == "POST" }
        assertTrue(post >= 0 && sent.drop(post + 1).any { it.method == "GET" }, "needs read again after it: ${sent.map { it.method + " " + it.path }}")
        val ok = FakeServer { 200 to """{"ok":true}""" }
        assertNull(HomeStore(ok.api).answer("ask2", yes = false))
    }

    @Test fun aChatTileNamesItsBot() {
        val home = HomeStore(Api("https://127.0.0.1:9"))
        home.store.bots.set(listOf(bot("keeper", "Keeper")))
        val board = BoardStore(home)
        assertEquals("Keeper", board.botName("keeper"))
        assertNull(board.botName("gone"))
        board.close()
    }

    private fun connectCard(verb: String = AskAct.CONNECT) = Ask("a1", kind = "connect-app",
        actValue = kotlinx.serialization.json.buildJsonObject { put("verb", kotlinx.serialization.json.JsonPrimitive(verb)); if (verb == AskAct.OPEN) put("screen", kotlinx.serialization.json.JsonPrimitive(AskAct.CONNECTORS)) })

    /** A missing app's Connect on a Needs you row (#2436), as Android's ConnectAsks: the sign-in page for the browser, then its button again. */
    @Test fun connectOnARowOpensTheSignInAndSaysWhereItStands() = runTest {
        val server = FakeServer { t ->
            if (t.method == "POST" && t.path == "/api/asks/a1/connect") 200 to """{"redirectUrl":"https://sign.in/gmail"}""" else 200 to "{}"
        }
        val home = HomeStore(server.api)
        home.store.version.set(VersionInfo(features = listOf(CONNECT_CARDS)))
        home.store.needs.set(Needs(asks = listOf(connectCard())))
        assertEquals(NeedsRows.Press.Page("https://sign.in/gmail"), home.connect("a1"))
        assertTrue(server.posts().any { it.path == "/api/asks/a1/connect" })
    }

    @Test fun aRefusedConnectReadsWhatWaitsAgainAndAnOlderBotdotOrOpenAppsOpensTheAppsScreen() = runTest {
        val refused = FakeServer { t -> if (t.method == "POST") 502 to """{"error":"Composio is down"}""" else 200 to "{}" }
        val home = HomeStore(refused.api)
        home.store.version.set(VersionInfo(features = listOf(CONNECT_CARDS)))
        home.store.needs.set(Needs(asks = listOf(connectCard())))
        assertEquals(NeedsRows.Press.Done, home.connect("a1"))
        val sent = refused.sent()
        val post = sent.indexOfFirst { it.method == "POST" }
        assertTrue(post >= 0 && sent.drop(post + 1).any { it.method == "GET" }, "needs read again after it: ${sent.map { it.method + " " + it.path }}")

        val older = HomeStore(Api("https://127.0.0.1:9"))
        older.store.needs.set(Needs(asks = listOf(connectCard())))
        assertEquals(NeedsRows.Press.Apps, older.connect("a1"), "a botdot without connect cards")
        older.store.version.set(VersionInfo(features = listOf(CONNECT_CARDS)))
        older.store.needs.set(Needs(asks = listOf(connectCard(AskAct.OPEN))))
        assertEquals(NeedsRows.Press.Apps, older.connect("a1"), "Open Apps")
        assertEquals(NeedsRows.Press.Done, older.connect("gone"), "a card no longer there")
    }

    /** Open Apps stands on the card itself too, in the Chief's chat, and opens Apps at that card's server (#2621). */
    @Test fun openAppsOnAProposedServersCardOpensAppsForThatCard() = runTest {
        val home = HomeStore(Api("https://127.0.0.1:9"))
        home.store.version.set(VersionInfo(features = listOf(CONNECT_CARDS)))
        home.store.bots.set(emptyList())
        home.store.needs.set(Needs(asks = Ask.list("""[{"id":"a1","kind":"connect-app","mode":"server","name":"Linear","title":"Add the MCP server Linear?","serverUrl":"https://mcp.linear.example/mcp","act":{"verb":"open","screen":"connectors","label":"Open Apps"}}]""")))
        val opened = mutableListOf<String>()
        val cards = NeedsYouStore(home, "chief") { opened += it }
        cards.press("a:a1", NeedsDesk.YES)
        assertEquals(listOf("a1"), opened)
        cards.close()
    }

    @Test fun aChatBlockOpensItsTilesBot() {
        val home = HomeStore(Api("https://127.0.0.1:9"))
        home.store.bots.set(listOf(bot("keeper", "Keeper")))
        home.store.dashboard.set(Dashboard(tiles = listOf(Tile(id = "t1", bot = "keeper"), Tile(id = "t2"))))
        val board = BoardStore(home)
        assertEquals("Keeper", board.chatBot("t1")?.name)
        assertNull(board.chatBot("t2"))
        assertNull(board.chatBot("gone"))
        board.close()
    }

    @Test fun anEmptyHomeShowsTheChiefsFirstQuestionAsAndroidsDoes() {
        val chief = Api.JSON.decodeFromString(ChiefOverview.serializer(), """{"chats":[{"id":"newer","unread":1},{"id":"c1","firstQuestion":"What do you do?"}]}""")
        fun empty(bots: List<Bot>? = emptyList(), groups: List<Group>? = emptyList(), dash: Dashboard? = Dashboard(), waiting: List<Waiting> = emptyList()) =
            HomeState(bots, groups, emptyList(), dash, null, waiting, emptyMap(), null).also { it.chief = chief }
        assertEquals("c1", empty().homeQuestion?.id, "the chat it asked in, not the newer one")
        assertEquals("What do you do?", empty().homeQuestion?.firstQuestion)
        assertEquals("c1", empty(groups = null).homeQuestion?.id, "groups not read: none, as Android's orEmpty")
        assertNull(empty(bots = listOf(bot("a", "Ada"))).homeQuestion, "a bot")
        assertNull(empty(groups = listOf(Group("g"))).homeQuestion, "a group")
        assertNull(empty(dash = Dashboard(tiles = listOf(Tile(id = "t", title = "Inbox")))).homeQuestion, "a tile")
        assertNull(empty(waiting = listOf(Waiting(null, "Allow?"))).homeQuestion, "something waits")
        assertNull(empty(bots = null).homeQuestion, "the bots not read yet")
        assertNull(HomeState(emptyList(), emptyList(), emptyList(), Dashboard(), null, emptyList(), emptyMap(), null).homeQuestion, "the Chief not read yet")
    }
}
