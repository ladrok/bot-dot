package dev.botdot.app.data

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/** Home's Needs you rows (#636, #2436), the same on Android and the iPhone. */
class NeedsRowsTest {
    private fun w(n: Int) = Waiting(null, "Row $n")

    @Test fun threeRowsThenHowManyMore() {
        val five = (1..5).map(::w)
        assertEquals(listOf("Row 1", "Row 2", "Row 3"), NeedsRows.shown(five).map { it.text })
        assertEquals("2 more", NeedsRows.more(five))
        assertNull(NeedsRows.more(five.take(3)))
    }

    @Test fun aRowAnsweredOnHomeOpensItsGroupElseItsBotElseNeedsYou() {
        assertEquals(NeedsRows.Opens.Group("g"), NeedsRows.opens(Waiting(null, "x", bot = "b", permission = "p", group = "g")))
        assertEquals(NeedsRows.Opens.Bot("b"), NeedsRows.opens(Waiting(null, "x", bot = "b", permission = "p")))
        assertEquals(NeedsRows.Opens.Needs, NeedsRows.opens(Waiting(null, "x", permission = "p")))
        assertEquals(true, NeedsRows.opensChat(Waiting(null, "x", act = "a")))
        assertEquals(false, NeedsRows.opensChat(Waiting(null, "x", bot = "b")))
    }

    @Test fun aMissingAppsButtonSaysWhereItsConnectStands() {
        val row = Waiting(null, "Gmail is signed out", act = "a1", actLabel = "Connect")
        val asks = listOf(Ask("a1", kind = "connect-app"))
        assertNull(NeedsRows.act(w(1), asks, emptyMap()))
        assertEquals(NeedsRows.Act("a1", "Connect", true), NeedsRows.act(row, asks, emptyMap()))
        assertEquals(NeedsRows.Act("a1", "Opening…", false), NeedsRows.act(row, asks, mapOf("a1" to Connects.At(NeedsRows.Step.OPENING))))
        assertEquals(NeedsRows.Act("a1", "Connect", true), NeedsRows.act(row, asks, mapOf("a1" to Connects.At(NeedsRows.Step.WAITING))))
        assertEquals(NeedsRows.Act("a1", "Try again", true), NeedsRows.act(row, asks, mapOf("a1" to Connects.At(NeedsRows.Step.FAILED))))
        // Its card not read yet: the button shows, and does nothing.
        assertEquals(NeedsRows.Act("a1", "Connect", false), NeedsRows.act(row, null, emptyMap()))
    }

    @Test fun openAppsOrAnOlderBotdotOpensTheAppsScreen() {
        val connect = Ask("a", actValue = buildJsonObject { put("verb", AskAct.CONNECT) })
        val open = Ask("a", actValue = buildJsonObject { put("verb", AskAct.OPEN); put("screen", AskAct.CONNECTORS) })
        assertEquals(false, NeedsRows.opensApps(connect, listOf(CONNECT_CARDS)))
        assertEquals(true, NeedsRows.opensApps(connect, emptyList()))
        assertEquals(true, NeedsRows.opensApps(open, listOf(CONNECT_CARDS)))
    }

    @Test fun aLeadsLatestReportShowsOnABotdotWithLeads() {
        val lead = Bot("b1", "Scout")
        val team = CompanyTeam("t", "Sales", lastReport = TeamReport("Three calls booked.", "2026-12-18T09:30:00Z", "b1"))
        val r = LatestReport.of(team, listOf(lead), listOf(CompanyFloor.LEADS))!!
        assertEquals("Three calls booked.", r.text)
        assertEquals(lead, r.bot)
        assertEquals(chatClock("2026-12-18T09:30:00Z"), r.time)
        assertNull(LatestReport.of(team, listOf(lead), emptyList()))
        assertNull(LatestReport.of(team.copy(lastReport = TeamReport("  ")), listOf(lead), listOf(CompanyFloor.LEADS)))
    }
}
