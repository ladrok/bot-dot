package dev.botdot.app.data

import kotlin.test.Test
import kotlin.test.assertEquals

/**
 * The order the phones list a board's tiles in ([BoardCanvas.tiles]) is the order a tile with no place yet takes its free
 * spot, so it is what the web must list them in too (#1884): the same literal is in test/board-tile-order-web.test.js.
 */
class BoardTilesOrderTest {
    private val features = listOf(CompanyFloor.DISPLAY, ProjectCalendar.FEATURE, ProjectOverview.BOARD, ProjectCards.FEATURE, BoardCanvas.FEATURE)

    private fun project(extra: String = "") = CompanySetup.of(
        """{"id":"p1","name":"Kitchen","phase":"running","day":12,"objectives":[{"id":"o1","name":"One","target":10,"current":1},{"id":"o2","name":"Two","target":10,"current":1}],
        "suggestion":{"name":"Helper","prompt":"Helps."},"cards":[{"id":"k1","ask":"A","state":"ready"},{"id":"k2","ask":"B","state":"ready"}]$extra}""",
    )

    private fun order(c: Company) = BoardCanvas.tiles(features, c, true, true, ProjectCards.slots(c.cards, null), true)

    @Test fun aBoardWithEveryPieceIsListedNeedsWorkBlockersDaysGoalsCardsNewCardSuggestNewTeamCalendarTodoFilesReplies() {
        assertEquals(
            listOf("needs", "work", "blockers", "days", "goal:o1", "goal:o2", "card:k1", "card:k2", "new-card", "suggest", "new-team", "calendar", "todo", "files", "replies"),
            order(project()),
        )
    }

    @Test fun anOngoingProjectsMonthlyReviewIsTheDaysTile() {
        val c = project(""","ongoing":true,"board":["goals","teams","calendar","todo","files","work","blockers","replies"],"checkin":{"day":30}""")
        assertEquals(listOf("needs", "work", "blockers", "days"), order(c).take(4))
    }
}
