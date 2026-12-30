package dev.botdot.app.ui

import dev.botdot.app.data.ProjectCards
import dev.botdot.app.data.Repeat
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** What is half-typed on a project's page stays that project's (#2638). */
class ProjectDraftsTest {
    @Test fun eachProjectKeepsItsOwnWordsBotAndDay() {
        val drafts = ProjectDrafts()
        val garden = ProjectDrafts.Adding("Water the roses", who = "ada", due = "2026-12-31", repeat = Repeat(every = "week", days = listOf(1)), dropped = "today")
        drafts.keepAdding("garden", garden)
        drafts["garden", ProjectDrafts.DECIDE] = "No plastic pots"
        drafts["garden", ProjectDrafts.CHANGE] = "Less weeding"
        assertEquals("nothing of the other project", ProjectDrafts.Adding(), drafts.adding("taxes"))
        assertNull(drafts["taxes", ProjectDrafts.DECIDE])
        assertNull(drafts["taxes", ProjectDrafts.CHANGE])
        assertEquals("back in the project they were typed in", garden, drafts.adding("garden"))
        assertEquals("No plastic pots", drafts["garden", ProjectDrafts.DECIDE])
    }

    @Test fun twoTodosAndTwoCardsHoldTheirOwnWords() {
        val drafts = ProjectDrafts()
        drafts["garden", ProjectDrafts.todo("t1")] = "Buy seeds"
        drafts["garden", ProjectDrafts.card("k1")] = "Rain this week"
        assertNull(drafts["garden", ProjectDrafts.todo("t2")])
        assertNull(drafts["garden", ProjectDrafts.card("k2")])
        assertNull("a new card is no card's Change", drafts["garden", ProjectDrafts.card(null)])
        drafts["garden", ProjectDrafts.todo("t1")] = null
        assertNull(drafts["garden", ProjectDrafts.todo("t1")])
        assertEquals("Rain this week", drafts["garden", ProjectDrafts.card("k1")])
    }

    @Test fun anAskLeftHalfTypedIsFoundInItsProjectOnly() {
        val drafts = ProjectDrafts()
        drafts["garden", ProjectDrafts.card("k2")] = "Sun this week"
        assertEquals("k2", drafts.ask("garden", listOf("k1", "k2")))
        assertNull("its card is gone", drafts.ask("garden", listOf("k1")))
        assertNull(drafts.ask("taxes", listOf("k1", "k2")))
        drafts["taxes", ProjectDrafts.card(null)] = "Refunds"
        assertEquals(ProjectCards.NEW, drafts.ask("taxes", emptyList()))
    }

    @Test fun afterASignOutNothingKeptComesBack() {
        val before = ProjectDrafts()
        before["garden", ProjectDrafts.DECIDE] = "No plastic pots"
        val after = ProjectDrafts()
        after.clear()
        after.restore(before.saved())
        assertNull(after["garden", ProjectDrafts.DECIDE])
    }

    @Test fun wordsLeaveTheFieldOnceSentUnlessOthersWereTyped() {
        val drafts = ProjectDrafts()
        drafts["garden", ProjectDrafts.card(null)] = " Open quotes "
        drafts.sent("garden", ProjectDrafts.card(null), "Open quotes")
        assertNull(drafts["garden", ProjectDrafts.card(null)])
        drafts["garden", ProjectDrafts.card(null)] = "Visits"
        drafts.sent("garden", ProjectDrafts.card(null), "Open quotes")
        assertEquals("Visits", drafts["garden", ProjectDrafts.card(null)])
    }

    @Test fun theyOutliveARestartAndARunningAppKnowsBetter() {
        val before = ProjectDrafts()
        before["garden", ProjectDrafts.DECIDE] = "No plastic pots"
        val after = ProjectDrafts()
        after.restore(before.saved())
        assertEquals("No plastic pots", after["garden", ProjectDrafts.DECIDE])
        val saved = before.saved()
        before["garden", ProjectDrafts.DECIDE] = null
        before.restore(saved)
        assertNull("sent meanwhile: not back", before["garden", ProjectDrafts.DECIDE])
    }
}
