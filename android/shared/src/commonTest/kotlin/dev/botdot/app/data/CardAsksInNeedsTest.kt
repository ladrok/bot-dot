package dev.botdot.app.data

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull

/** A board card's question stands in Needs you (card-asks-in-needs, #1885): one asks row of the project's overview, answered on the card by the owner alone. */
class CardAsksInNeedsTest {
    private val row = """{"id":"card:k1","cardId":"k1","name":"Open PRs","state":"asks","text":"Which repository?","choices":["acme/api","acme/web"],"at":"2026-12-01T11:00:00.000Z"}"""
    private fun snapshot(vararg rows: String) = Api.JSON.decodeFromString(ProjectOverview.serializer(), """{"projectId":"p1","at":"x","blockers":[${rows.joinToString(",")}]}""")
    private fun project(cards: String) = CompanySetup.of("""{"id":"p1","cards":[$cards]}""")
    private val asking = """{"id":"k1","ask":"Open PRs","title":"Open PRs","state":"asking","questions":[{"q":"Which repository?","choices":["acme/api","acme/web"]}],"answers":[]}"""

    @Test fun theRowIsReadWithItsCardAndChoicesAndIsAQuestion() {
        val d = snapshot(row)
        val e = d.questions().single()
        assertEquals("k1", e.cardId)
        assertEquals(listOf("acme/api", "acme/web"), e.choices)
        assertEquals(emptyList(), d.failures(), "a question stands in Needs you, not under Blockers")
        assertEquals(null, OverviewEntry(id = "r", state = "asks").cardId, "an older server's rows have none")
    }

    @Test fun theRowIsTheChiefsAndOpensNoChat() {
        val e = snapshot(row).questions().single()
        assertEquals(Overviews.Head.Chief, Overviews.head(e, null))
        assertNull(e.jump(), "it stands for no message")
        assertNull(e.destination(project(asking), null, null), "a tap is no chat to open: the owner answers on the row or the card")
    }

    @Test fun needsYouShowsItAndHoldsItWithTheOtherQuestions() {
        val c = project(asking)
        val other = OverviewEntry(id = "r1", botId = "b1", name = "Coder", state = "asks", text = "Go ahead?")
        val n = Overviews.needsYou(c, emptyList(), null, listOf(other) + snapshot(row).questions())
        assertNotNull(n)
        assertEquals(listOf("r1", "card:k1"), n.questions.map { it.id })
    }

    @Test fun theRowFollowsTheCardThatIsAnsweredOrGone() {
        val e = snapshot(row).questions()
        // The owner answered the first question: the card now asks the next, and the row says that without a new read.
        val two = project("""{"id":"k1","ask":"Open PRs","title":"Open PRs","state":"asking","questions":[{"q":"Which repository?","choices":["acme/api"]},{"q":"Which period?","choices":["week"]}],"answers":[{"q":"Which repository?","a":"acme/api"}]}""")
        val next = Overviews.needsYou(two, emptyList(), null, e)!!.questions.single()
        assertEquals(listOf("Which period?", listOf("week")), listOf(next.text, next.choices))
        // Every question answered, the card built, or removed: no row.
        val done = project("""{"id":"k1","ask":"Open PRs","title":"Open PRs","state":"building","answers":[]}""")
        assertNull(Overviews.needsYou(done, emptyList(), null, e))
        assertNull(Overviews.needsYou(project(""), emptyList(), null, e))
    }

    @Test fun anAnswerIsTheCardsOwnerOnlyAnswerCall() {
        assertEquals("""{"text":"acme/api"}""", ProjectCards.answerBody(" acme/api ").toString())
    }
}
