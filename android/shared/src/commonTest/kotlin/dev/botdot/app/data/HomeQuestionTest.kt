package dev.botdot.app.data

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

class HomeQuestionTest {
    private val chief = Api.JSON.decodeFromString(ChiefOverview.serializer(), """
        {"chats":[{"id":"newer","unread":1},{"id":"original","unread":0,"firstQuestion":"Czym się zajmujesz?"}]}
    """.trimIndent())

    @Test fun anEmptyHomeOpensTheOriginalQuestionEvenAfterReadingIt() {
        val chat = chief.homeQuestion(Dashboard(), emptyList(), emptyList(), 0)
        assertEquals("original", chat?.id)
        assertEquals("Czym się zajmujesz?", chat?.firstQuestion)
    }

    @Test fun nothingWhileLoadingOrWhenThereIsWorkOrNoQuestion() {
        assertNull(chief.homeQuestion(null, emptyList(), emptyList(), 0))
        assertNull(chief.homeQuestion(Dashboard(), null, emptyList(), 0))
        assertNull(chief.homeQuestion(Dashboard(), listOf(Bot("b", "Bot")), emptyList(), 0))
        assertNull(chief.homeQuestion(Dashboard(), emptyList(), listOf(Group("g")), 0))
        assertNull(chief.homeQuestion(Dashboard(), emptyList(), emptyList(), 1))
        assertNull(chief.homeQuestion(Dashboard(tiles = listOf(Tile(id = "t", title = "Inbox")), home = emptyList()), emptyList(), emptyList(), 0))
        assertNull(ChiefOverview(chats = listOf(ChiefChatSummary("older"))).homeQuestion(Dashboard(), emptyList(), emptyList(), 0))
    }
}
