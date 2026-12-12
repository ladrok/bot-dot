@file:OptIn(kotlinx.coroutines.ExperimentalCoroutinesApi::class)

package dev.botdot.app.data

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/**
 * An interactive page as an app on the Board (ADR 353, #2227): what its frame may say and is handed, as the web page's
 * app-frame.js has it (test/app-cards-web.test.js): the data kept for its page is handed when it has loaded, a save is
 * kept only once it was handed, one read at a time per page, this device's own saves are not told back to it.
 */
class AppCardsTest {
    private val frameUrl = "https://botdot.example:8443/tester/eyJiIjoieCJ9.Mh-vGYCwj8o_kg6d_uCGX8KYlH0uH0yG/index.html"
    private fun obj(k: String, v: Int): JsonElement = buildJsonObject { put(k, v) }

    /** botdot's store of one page's data, as the API has it. */
    private class Source : AppDataSource {
        var data: JsonElement = JsonNull
        var rev: String? = null
        val bases = mutableListOf<String?>()
        var n = 0
        val log = mutableListOf<String>()
        var failReads = false
        var failSave: String? = null
        override suspend fun read(botId: String, slug: String): AppDataRead {
            log += "GET $botId/$slug"
            if (failReads) throw IllegalStateException("offline")
            return AppDataRead(data.takeIf { it !is JsonNull }, rev)
        }
        override suspend fun save(botId: String, slug: String, data: JsonElement, source: String, base: String?): AppSaved {
            bases += base
            log += "PUT $botId/$slug $data $source"
            if (failSave == "conflict") throw ApiException("conflict", 409)
            failSave?.let { throw IllegalStateException(it) }
            this.data = data; rev = "rev${++n}"
            return AppSaved(rev = rev, version = "v$n")
        }
        fun saved(d: JsonElement, r: String) { data = d; rev = r }
    }

    /** A frame of the page: what it is handed, its heights, and `say` as the page posts. */
    private class Probe(val frame: AppFrame, val heard: MutableList<JsonElement>, val heights: MutableList<Int>)

    private fun TestScope.setup(source: Source = Source()): Pair<AppData, Source> = AppData(backgroundScope, source) to source

    private fun AppData.frame(slug: String = "groceries", rev: String? = null, botId: String = "b1"): Probe {
        val heard = mutableListOf<JsonElement>()
        val heights = mutableListOf<Int>()
        return Probe(hold(botId, slug, rev, post = { heard += it }, onHeight = { heights += it }), heard, heights)
    }

    // ---------- what the app is, what fits ----------

    @Test fun aTileIsAnAppOnlyWithTheServersSayTheSandboxAddressAndAnInteractivePage() {
        val on = listOf("app-tiles")
        val t = Tile(id = "t1", kind = "page", title = "Groceries", page = TilePage("b1", "groceries", kind = "interactive"), app = TileApp(frameUrl, rev = "r1"))
        assertTrue(AppCards.isApp(on, t))
        assertFalse(AppCards.isApp(emptyList(), t), "a server without app-tiles")
        assertFalse(AppCards.isApp(null, t))
        assertFalse(AppCards.isApp(on, t.copy(app = null)), "no sandbox address on that machine: as before")
        assertFalse(AppCards.isApp(on, t.copy(page = TilePage("b1", "x", kind = "markdown"))))
        assertFalse(AppCards.isApp(on, t.copy(kind = "note")))
        for (bad in listOf("javascript:alert(1)", "data:text/html,<script>1</script>", "/relative/index.html", "https://botdot.example/",
            "https://botdot.example:8443/tester/token.sig/index.html?x=1", "https://botdot.example:8443/tester/token.sig/a/b.html")) {
            assertFalse(AppCards.isApp(on, t.copy(app = TileApp(bad))), bad)
        }
    }

    @Test fun aHeightIsANumberKeptWithinLimitsAndASaveIsCountedInBytes() {
        assertEquals(400, AppCards.clamp(400.4))
        assertEquals(AppCards.HEIGHT_MIN, AppCards.clamp(5.0))
        assertEquals(AppCards.HEIGHT_MAX, AppCards.clamp(99999.0))
        assertEquals(AppCards.HEIGHT_MIN, AppCards.clamp(-3.0))
        assertEquals(120, AppCards.HEIGHT_MIN); assertEquals(720, AppCards.HEIGHT_MAX); assertEquals(280, AppCards.HEIGHT_FIRST)
        assertTrue(AppCards.fits(JsonPrimitive("x".repeat(AppCards.SAVE_MAX - 2))), "just under the limit")
        assertFalse(AppCards.fits(JsonPrimitive("x".repeat(AppCards.SAVE_MAX - 1))))
        assertFalse(AppCards.fits(JsonPrimitive("字".repeat(100_000))), "300 KB as UTF-8, 100,000 characters")
    }

    @Test fun theDataIsHandedAsParsedJsonSoAKeyNamedProtoStaysAKey() {
        val data = Api.JSON.parseToJsonElement("""{"__proto__":{"x":1},"s":"</script>  \" '"}""")
        val script = AppCards.dataScript(data)
        assertTrue(script.startsWith("window.postMessage({\"botdot\":\"data\",\"data\":JSON.parse(\""), script)
        assertTrue(script.endsWith("\")},'*');"), script)
        assertEquals("window.postMessage({\"botdot\":\"data\",\"data\":JSON.parse(\"null\")},'*');", AppCards.dataScript(JsonNull))
    }

    @Test fun whatTheFrameSaysComesAsANavigationTheWebViewNeverLoads() {
        val frame = frameUrl
        val saved = "botdot-save:" + Api.enc("""{"items":["milk","bread"],"n":1}""")
        assertEquals(InteractivePages.Go.Save(Api.JSON.parseToJsonElement("""{"items":["milk","bread"],"n":1}""")), InteractivePages.go(frame, saved))
        assertEquals(InteractivePages.Go.Height(412.0), InteractivePages.go(frame, "botdot-height:412"))
        assertEquals(InteractivePages.Go.Block, InteractivePages.go(frame, "botdot-height:abc"))
        assertEquals(InteractivePages.Go.Block, InteractivePages.go(frame, "botdot-height:NaN"))
        assertEquals(InteractivePages.Go.Block, InteractivePages.go(frame, "botdot-save:" + Api.enc("{not json")))
        assertEquals(InteractivePages.Go.Block, InteractivePages.go(frame, "botdot-save:%E0%A4%A"), "a broken escape")
        assertEquals(InteractivePages.Go.Block, InteractivePages.go(frame, "botdot-save:" + "x".repeat(AppCards.SAVE_MAX * 4)), "far too long to be a save")
        assertTrue("'botdot-save:'" in InteractivePages.APP_LISTENER && "'botdot-height:'" in InteractivePages.APP_LISTENER && "'botdot-open:'" in InteractivePages.APP_LISTENER)
        assertTrue("botdot-framed" in InteractivePages.APP_LISTENER, "the card is as high as its content, not the card")
        assertFalse("botdot-save" in InteractivePages.LISTENER, "a page that is no app keeps nothing and says nothing but its link out")
    }

    // ---------- handed on load ----------

    @Test fun aFrameThatHasLoadedIsHandedTheDataKeptForItsPageAndOneWithNothingKeptIsHandedNull() = runTest {
        val (data, source) = setup(Source().also { it.saved(obj("items", 1), "rev0") })
        val f = data.frame()
        f.frame.loaded(); runCurrent()
        assertEquals(listOf(obj("items", 1)), f.heard)
        assertEquals(listOf("GET b1/groceries"), source.log)
        val (fresh, freshSource) = setup()
        val none = fresh.frame(rev = null)
        none.frame.loaded(); runCurrent()
        assertEquals(listOf<JsonElement>(JsonNull), none.heard)
        assertEquals(1, freshSource.log.size, "a Board read that said nothing is saved may be stale: botdot is asked")
    }

    @Test fun aBoardReadThatSaidNothingWasSavedIsAlwaysReadAgainEvenWhenThisDeviceKnowsNothingWasSaved() = runTest {
        val (data, source) = setup()
        val first = data.frame(rev = null); first.frame.loaded(); runCurrent()
        val again = data.frame(rev = null); again.frame.loaded(); runCurrent()
        assertEquals(2, source.log.size, "null is never trusted: another device may have saved since the Board was read")
        source.saved(obj("items", 5), "rev-other")
        val third = data.frame(rev = null); third.frame.loaded(); runCurrent()
        assertEquals(obj("items", 5), third.heard.last())
    }

    @Test fun aBoardReadThatSaidNothingWasSavedDoesNotHideWhatThisDeviceSavedSince() = runTest {
        val (data, _) = setup()
        val first = data.frame(rev = null); first.frame.loaded(); runCurrent()
        first.frame.save(obj("items", 1)); advanceTimeBy(AppCards.SAVE_AFTER_MS + 1); runCurrent()
        val again = data.frame(rev = null) // the Board was drawn again with its old read
        again.frame.loaded(); runCurrent()
        assertEquals(obj("items", 1), again.heard.last())
    }

    @Test fun aFrameThatLoadsWhileASaveIsOnItsWayIsHandedThatSaveNotTheOlderData() = runTest {
        val (data, _) = setup(Source().also { it.saved(obj("n", 1), "rev0") })
        val f = data.frame(); f.frame.loaded(); runCurrent()
        f.frame.save(obj("n", 2)) // waiting its moment
        val again = data.frame(); again.frame.loaded(); runCurrent()
        assertEquals(obj("n", 2), again.heard.last())
    }

    @Test fun theBoardsRevisionOfTheDataSavesTheReadWhenThisDeviceHasItAlready() = runTest {
        val (data, source) = setup(Source().also { it.saved(obj("n", 1), "rev0") })
        data.frame().frame.loaded(); runCurrent()
        val again = data.frame(rev = "rev0"); again.frame.loaded(); runCurrent()
        assertEquals(1, source.log.size, "the second frame had the revision: no second read")
        assertEquals(listOf(obj("n", 1)), again.heard)
        val stale = data.frame(rev = "rev-newer"); stale.frame.loaded(); runCurrent()
        assertEquals(2, source.log.size, "another revision is read again")
    }

    // ---------- saving ----------

    @Test fun whatTheFrameSavesIsSentWholeAMomentAfterItsLastSaveWithThisDeviceNamedSoItIsNotToldOfIt() = runTest {
        val (data, source) = setup()
        val f = data.frame(rev = null); f.frame.loaded(); runCurrent() // handed its data: only then is a save kept
        source.log.clear()
        f.frame.save(obj("a", 1)); f.frame.save(obj("a", 2))
        runCurrent()
        assertEquals(emptyList(), source.log, "not at once")
        advanceTimeBy(AppCards.SAVE_AFTER_MS + 1); runCurrent()
        assertEquals(listOf("PUT b1/groceries {\"a\":2} ${data.me}"), source.log)
    }

    @Test fun aSaveBeforeTheFrameWasHandedItsDataIsNotKept() = runTest {
        val (data, source) = setup()
        val f = data.frame(rev = null)
        f.frame.save(obj("a", 1)) // an app that does not know what is kept
        advanceTimeBy(5000); runCurrent()
        assertEquals(emptyList(), source.log)
    }

    @Test fun aSaveThatFailsIsSaidAndTheNextOneIsTried() = runTest {
        val (data, source) = setup()
        val said = mutableListOf<String>()
        backgroundScope.launch { data.errors.collect { said += it } }
        val f = data.frame(rev = null); f.frame.loaded(); runCurrent()
        source.failSave = "The app's data is over 256 KB: at most 256 KB of JSON is kept."
        f.frame.save(obj("x", 1)); advanceTimeBy(AppCards.SAVE_AFTER_MS + 1); runCurrent()
        assertEquals(listOf("The app's data is over 256 KB: at most 256 KB of JSON is kept."), said)
        source.failSave = null
        f.frame.save(obj("x", 2)); advanceTimeBy(AppCards.SAVE_AFTER_MS + 1); runCurrent()
        assertEquals(obj("x", 2), source.data)
    }

    @Test fun anythingElseAFrameDoesIsIgnored() = runTest {
        val (data, source) = setup()
        val f = data.frame(rev = null); f.frame.loaded(); runCurrent()
        source.log.clear()
        f.frame.save(JsonPrimitive("x".repeat(AppCards.SAVE_MAX + 1))) // too big
        f.frame.height(Double.NaN); f.frame.height(Double.POSITIVE_INFINITY)
        advanceTimeBy(5000); runCurrent()
        assertEquals(emptyList(), source.log)
        assertEquals(emptyList(), f.heights)
        f.frame.height(400.4); f.frame.height(5.0); f.frame.height(99999.0)
        assertEquals(listOf(400, AppCards.HEIGHT_MIN, AppCards.HEIGHT_MAX), f.heights)
        f.frame.save(JsonPrimitive("x".repeat(AppCards.SAVE_MAX - 2))); advanceTimeBy(AppCards.SAVE_AFTER_MS + 1); runCurrent()
        assertEquals(1, source.log.size, "just under the limit is kept")
    }

    @Test fun aFrameNoLongerOnThePageIsNoLongerListenedToNorHanded() = runTest {
        val (data, source) = setup()
        val f = data.frame(rev = null); f.frame.loaded(); runCurrent()
        source.log.clear()
        f.frame.release()
        f.frame.save(obj("a", 1)); f.frame.height(300.0)
        advanceTimeBy(5000); runCurrent()
        assertEquals(emptyList(), source.log)
        assertEquals(emptyList(), f.heights)
        source.saved(obj("n", 2), "rev-other")
        data.told(buildJsonObject { put("botId", "b1"); put("slug", "groceries"); put("rev", "rev-other"); put("source", "x") }); runCurrent()
        assertEquals(1, f.heard.size, "it is handed nothing more")
    }

    // ---------- a read that fails, the feed, reset ----------

    @Test fun aReadThatFailsIsTriedAgainEverLaterWhileTheFrameIsThereAndUntilThenWhatItSavesIsNotKept() = runTest {
        val (data, source) = setup(Source().also { it.saved(obj("items", 2), "rev0"); it.failReads = true })
        val f = data.frame()
        f.frame.loaded(); runCurrent()
        assertEquals(emptyList(), f.heard, "the read failed: nothing is handed, not even null")
        f.frame.save(obj("items", 0)) // an app that started empty
        advanceTimeBy(AppCards.SAVE_AFTER_MS + 1); runCurrent()
        assertTrue(source.log.none { it.startsWith("PUT") }, "what it saved before it was handed its data is not kept")
        assertEquals(obj("items", 2), source.data)
        val tries = source.log.size
        advanceTimeBy(1000); runCurrent()
        advanceTimeBy(2000); runCurrent()
        advanceTimeBy(4000); runCurrent()
        assertEquals(tries + 3, source.log.size, "1 s, 2 s, 4 s: ever later")
        source.failReads = false
        advanceTimeBy(8000); runCurrent()
        assertEquals(listOf(obj("items", 2)), f.heard, "the retry hands the data kept")
        f.frame.save(obj("items", 1)); advanceTimeBy(AppCards.SAVE_AFTER_MS + 1); runCurrent()
        assertEquals(obj("items", 1), source.data, "handed, it saves")
        val now = source.log.size
        advanceTimeBy(60_000); runCurrent()
        assertEquals(now, source.log.size, "the retries stopped once it was handed")
    }

    @Test fun theRetriesStopWhenTheFrameIsGone() = runTest {
        val (data, source) = setup(Source().also { it.failReads = true })
        val f = data.frame(); f.frame.loaded(); runCurrent()
        f.frame.release()
        val now = source.log.size
        advanceTimeBy(120_000); runCurrent()
        assertEquals(now, source.log.size)
    }

    @Test fun anotherDevicesSaveToldOnTheFeedIsHandedToTheFramesOfThatPageAndThisDevicesOwnIsNot() = runTest {
        val (data, source) = setup(Source().also { it.saved(obj("n", 1), "rev0") })
        val f = data.frame(); f.frame.loaded(); runCurrent()
        fun told(slug: String = "groceries", rev: String?, from: String?) = data.told(buildJsonObject {
            put("botId", "b1"); put("slug", slug); put("rev", rev?.let(::JsonPrimitive) ?: JsonNull); if (from != null) put("source", from)
        })
        source.saved(obj("n", 2), "rev-other")
        told(rev = "rev-other", from = "someone-else"); runCurrent()
        assertEquals(obj("n", 2), f.heard.last())
        val heard = f.heard.size
        told(rev = "rev-other", from = "someone-else"); runCurrent()
        assertEquals(heard, f.heard.size, "the same data is not handed twice")
        told(rev = "rev-x", from = data.me); runCurrent()
        assertEquals(heard, f.heard.size, "its own save")
        told(slug = "another-page", rev = "r", from = "x"); runCurrent()
        assertEquals(heard, f.heard.size, "another page")
        source.saved(JsonNull, "").also { source.rev = null }
        told(rev = null, from = "someone-else"); runCurrent()
        assertEquals(JsonNull, f.heard.last(), "a reset is handed as nothing kept")
    }

    @Test fun aCardDrawnFromABoardReadThatSaidNothingWasSavedIsHandedWhatAnotherDeviceSavedSince() = runTest {
        val (data, source) = setup()
        source.saved(obj("items", 3), "rev-other") // another device saved after the Board was read
        data.told(buildJsonObject { put("botId", "b1"); put("slug", "groceries"); put("rev", "rev-other"); put("source", "someone-else") }); runCurrent()
        val f = data.frame(rev = null) // the Board's old read
        f.frame.loaded(); runCurrent()
        assertEquals(obj("items", 3), f.heard.last())
    }

    @Test fun aSaveIsShownInTheOtherFrameOfTheSamePageOnThisDeviceNeverInTheOneThatMadeIt() = runTest {
        val (data, _) = setup()
        val card = data.frame(); val full = data.frame()
        card.frame.loaded(); full.frame.loaded(); runCurrent()
        val before = card.heard.size to full.heard.size
        card.frame.save(obj("done", 1)); advanceTimeBy(AppCards.SAVE_AFTER_MS + 1); runCurrent()
        assertEquals(before.first, card.heard.size)
        assertEquals(obj("done", 1), full.heard.last())
    }

    @Test fun aResetFromThisDeviceHandsNothingKeptToEveryFrameOfThePageHereAndDropsASaveStillWaiting() = runTest {
        val (data, source) = setup(Source().also { it.saved(obj("items", 1), "rev0") })
        val card = data.frame(); val full = data.frame(); val other = data.frame(slug = "another")
        card.frame.loaded(); full.frame.loaded(); other.frame.loaded(); runCurrent()
        card.frame.save(obj("items", 2)) // not sent yet
        source.saved(JsonNull, "").also { source.rev = null } // the DELETE
        data.reset("b1", "groceries")
        advanceTimeBy(5000); runCurrent()
        assertEquals(JsonNull, card.heard.last())
        assertEquals(JsonNull, full.heard.last())
        assertEquals(1, other.heard.size, "another page is not touched")
        assertTrue(source.log.none { it.startsWith("PUT") }, "the waiting save is dropped")
        val again = data.frame(rev = null); again.frame.loaded(); runCurrent()
        assertEquals(JsonNull, again.heard.last())
    }

    @Test fun aFrameThatHasNotLoadedIsNotHandedWhatAnotherFrameSavedAndIsNotTakenForHandedUntilItLoads() = runTest {
        val (data, source) = setup()
        val card = data.frame(); val full = data.frame()
        card.frame.loaded(); runCurrent() // the full-screen frame is still loading
        card.frame.save(obj("done", 1)); advanceTimeBy(AppCards.SAVE_AFTER_MS + 1); runCurrent()
        assertEquals(emptyList(), full.heard, "its document is not there to hear it")
        source.log.clear()
        full.frame.save(obj("early", 1)); advanceTimeBy(AppCards.SAVE_AFTER_MS + 1); runCurrent()
        assertEquals(emptyList(), source.log, "an app that has not been handed its data keeps nothing")
        full.frame.loaded(); runCurrent()
        assertEquals(listOf(obj("done", 1)), full.heard)
    }

    @Test fun aNewDocumentInTheFrameIsHandedItsDataAgainAndOneChainOfRetriesRunsForIt() = runTest {
        val (data, source) = setup(Source().also { it.saved(obj("n", 1), "rev0") })
        val f = data.frame(); f.frame.loaded(); runCurrent()
        f.frame.started() // the page went to another file of its own
        f.frame.save(obj("n", 9)); advanceTimeBy(AppCards.SAVE_AFTER_MS + 1); runCurrent()
        assertTrue(source.log.none { it.startsWith("PUT") }, "not handed again yet")
        f.frame.loaded(); runCurrent()
        assertEquals(2, f.heard.size)
        source.failReads = true; source.log.clear()
        f.frame.started(); f.frame.loaded(); f.frame.loaded(); runCurrent() // a load that fires twice
        advanceTimeBy(1001); runCurrent()
        assertEquals(3, source.log.size, "two reads at the load, one retry: not two chains")
    }

    @Test fun theHeightAFrameSaidIsKeptWhileTheBoardIsDrawnAgain() = runTest {
        val (data, _) = setup()
        assertEquals(AppCards.HEIGHT_FIRST, data.heightOf("b1", "groceries"))
        data.frame().frame.height(400.0)
        assertEquals(400, data.heightOf("b1", "groceries"))
        assertEquals(AppCards.HEIGHT_FIRST, data.heightOf("b1", "another"))
    }

    @Test fun anAccountThatChangesForgetsWhatWasKnown() = runTest {
        val (data, source) = setup(Source().also { it.saved(obj("n", 1), "rev0") })
        data.frame().frame.loaded(); runCurrent()
        data.clear()
        source.saved(obj("n", 9), "rev0") // the same revision on another botdot is not the same data
        val f = data.frame(rev = "rev0"); f.frame.loaded(); runCurrent()
        assertEquals(obj("n", 9), f.heard.last())
    }

    @Test fun theSourceIsShortAndMadeAnewWithEachApp() {
        val a = AppData(CoroutineScope(kotlinx.coroutines.Dispatchers.Unconfined), Source())
        val b = AppData(CoroutineScope(kotlinx.coroutines.Dispatchers.Unconfined), Source())
        assertTrue(a.me.length in 1..40, "botdot keeps at most 40 characters of it")
        assertTrue(a.me != b.me)
    }

    // ---------- botdot's routes, the Board's tile, the feed ----------

    @Test fun anAppsDataIsReadSavedAndResetThroughThePagesOwnRoutes() = runTest {
        val server = FakeServer { t ->
            when (t.method) {
                "GET" -> 200 to """{"data":{"items":["milk"]},"rev":"abc123def456","at":"2026-12-11T09:00:00Z"}"""
                "PUT" -> 200 to """{"at":"2026-12-11T09:01:00Z","rev":"rev2"}"""
                else -> 200 to """{"ok":true,"reset":true}"""
            }
        }
        val read = server.api.appData("ops", "to do/list")
        assertEquals("abc123def456", read.rev)
        assertEquals(buildJsonObject { put("items", kotlinx.serialization.json.JsonArray(listOf(JsonPrimitive("milk")))) }, read.data)
        assertEquals("rev2", server.api.saveAppData("ops", "groceries", obj("n", 1), "src1").rev)
        server.api.resetAppData("ops", "groceries", "src 1")
        val sent = server.sent()
        assertEquals("GET", sent[0].method)
        assertTrue(sent[0].path.endsWith("/bots/ops/pages/to%20do%2Flist/data"), sent[0].path)
        assertEquals("""{"data":{"n":1},"source":"src1"}""", sent[1].body)
        assertEquals("PUT", sent[1].method)
        assertEquals("DELETE", sent[2].method)
        assertTrue(sent[2].path.endsWith("/bots/ops/pages/groceries/data"), sent[2].path)
        assertEquals("source=src%201", sent[2].query)
        val none = FakeServer { 200 to """{"data":null,"rev":null,"at":null}""" }.api.appData("ops", "groceries")
        assertNull(none.data); assertNull(none.rev)
    }

    @Test fun aPageTileOfAnInteractivePageCarriesItsAppAndAServerWithoutOneSendsNone() {
        val board = Api.JSON.decodeFromString(Dashboard.serializer(), """{"tiles":[
            {"id":"t1","kind":"page","title":"Groceries","page":{"bot":"b1","slug":"groceries","kind":"interactive","version":3},"app":{"frame":"$frameUrl","expires":"2026-12-11T10:00:00Z","rev":null}},
            {"id":"t2","kind":"page","title":"Notes","page":{"bot":"b1","slug":"notes","kind":"markdown"}}]}""")
        val (app, plain) = board.tiles
        assertEquals(TileApp(frameUrl, "2026-12-11T10:00:00Z", null), app.app)
        assertEquals(3, app.page?.version)
        assertNull(plain.app)
        assertTrue(AppCards.isApp(listOf(AppCards.FEATURE), app))
        assertFalse(AppCards.isApp(listOf(AppCards.FEATURE), plain))
    }

    @Test fun theFeedsPageDataHandsAnotherDevicesSaveToTheFrameOnScreen() = runTest {
        var kept = """{"data":{"n":1},"rev":"rev0","at":"then"}"""
        val server = FakeServer { t -> if (t.method == "GET") 200 to kept else 200 to "{}" }
        val store = Store(backgroundScope, kotlinx.coroutines.flow.MutableStateFlow(server.api))
        runCurrent()
        val heard = mutableListOf<JsonElement>()
        val f = store.appData.hold("b1", "groceries", "rev0", post = { heard += it })
        f.release()
        val live = store.appData.hold("b1", "groceries", "rev0", post = { heard += it })
        // The fake botdot answers on its own thread: wait for what it says, in real time.
        suspend fun settle(until: () -> Boolean) { repeat(200) { runCurrent(); if (until()) return; kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.Default) { kotlinx.coroutines.delay(10) } } }
        live.loaded(); settle { heard.isNotEmpty() }
        assertEquals(listOf(obj("n", 1)), heard)
        heard.clear()
        kept = """{"data":{"n":2},"rev":"rev-other","at":"now"}""" // another device saved
        store.handle(FeedEvent("1.1", "page-data", buildJsonObject { put("botId", "b1"); put("slug", "groceries"); put("rev", "rev-other"); put("source", "someone-else") }))
        settle { heard.isNotEmpty() }
        assertEquals(listOf(obj("n", 2)), heard)
        store.handle(FeedEvent("1.2", "page-data", buildJsonObject { put("botId", "b1"); put("slug", "groceries"); put("rev", "rev-x"); put("source", store.appData.me) }))
        settle { false }
        assertEquals(1, heard.size, "this device's own save is not told back")
    }

    @Test fun savesFollowTheLastAcceptedVersionAndReset() = runTest {
        val (data, source) = setup(Source())
        val f = data.frame()
        f.frame.loaded()
        runCurrent()
        for (i in 1..3) {
            if (i == 3) data.reset("b1", "groceries", "after-reset")
            f.frame.save(obj("items", i))
            advanceTimeBy(AppCards.SAVE_AFTER_MS + 1)
            runCurrent()
        }
        assertEquals(listOf(null, "v1", "after-reset"), source.bases)
    }

    @Test fun conflictingEditStaysUntilTheLastFrameCloses() = runTest {
        val (data, source) = setup(Source())
        val f = data.frame()
        f.frame.loaded()
        runCurrent()
        source.failSave = "conflict"
        source.saved(obj("items", 2), "other")
        f.frame.save(obj("items", 1))
        advanceTimeBy(AppCards.SAVE_AFTER_MS + 1)
        runCurrent()
        val second = data.frame()
        second.frame.loaded()
        runCurrent()
        assertEquals(obj("items", 1), second.heard.single())
        second.frame.release()
        f.frame.release()
        val reopened = data.frame()
        reopened.frame.loaded()
        runCurrent()
        assertEquals(obj("items", 2), reopened.heard.single())
    }
}
