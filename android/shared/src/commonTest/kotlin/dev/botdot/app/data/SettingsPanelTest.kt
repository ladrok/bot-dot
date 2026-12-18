package dev.botdot.app.data

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** The settings panel, on Android and the iPad (#2415): when there is room for it beside the chat, and what each tap leads to. */
class SettingsPanelTest {
    @Test fun roomIsTheChatAndThePanelSideBySide() {
        assertFalse(SettingsPanel.room(719, listShown = false))
        assertTrue(SettingsPanel.room(720, listShown = false))
        assertFalse(SettingsPanel.room(840, listShown = true)) // a tablet with the list beside the chat
        assertTrue(SettingsPanel.room(840, listShown = false))
        assertTrue(SettingsPanel.room(1021, listShown = true))
        assertFalse(SettingsPanel.room(1020, listShown = true))
        assertFalse(SettingsPanel.room(411, listShown = false)) // a phone
    }

    @Test fun theChatARouteShows() {
        assertEquals("b1", SettingsPanel.chatOf("bot/{id}?attach={attach}", "b1", wide = false))
        assertEquals("chief", SettingsPanel.chatOf("chief/{id}?attach={attach}", "latest", wide = false))
        assertEquals("chief", SettingsPanel.chatOf("home", null, wide = true))
        assertNull(SettingsPanel.chatOf("home", null, wide = false)) // a phone's list
        assertNull(SettingsPanel.chatOf("screen/{id}", "b1", wide = true))
        assertNull(SettingsPanel.chatOf("needs", null, wide = true))
        assertNull(SettingsPanel.chatOf(null, null, wide = true))
    }

    @Test fun onAProjectsPageTheChatIsTheOneInTheSheet() {
        assertEquals("group:g7", SettingsPanel.chatOf("company", null, wide = false, docked = "team:g7")) // a team's chat opens its group's panel
        assertEquals("coder", SettingsPanel.chatOf("company", null, wide = false, docked = "bot:coder"))
        assertEquals("chief", SettingsPanel.chatOf("company", null, wide = true, docked = "chief:latest"))
        assertNull(SettingsPanel.chatOf("company", null, wide = true)) // the sheet is down
    }

    @Test fun theFigureAndNameOpenAndCloseIt() {
        assertEquals(Panel("b1"), SettingsPanel.toggle(null, "b1"))
        assertNull(SettingsPanel.toggle(Panel("b1"), "b1"))
        assertNull(SettingsPanel.toggle(Panel("b1", jobs = true), "b1"))
        assertEquals(Panel("chief"), SettingsPanel.toggle(null, "chief"))
    }

    @Test fun backFromTheJobsReturnsToTheSettingsTheyWereOpenedFrom() {
        val fromSettings = SettingsPanel.jobs(Panel("b1"), "b1")
        assertEquals(Panel("b1", jobs = true, fromSettings = true), fromSettings)
        assertEquals(Panel("b1"), SettingsPanel.back(fromSettings))
        assertEquals(fromSettings, SettingsPanel.jobs(fromSettings, "b1")) // asked for again, they keep where they came from
        val fromChat = SettingsPanel.jobs(null, "b1")
        assertNull(SettingsPanel.back(fromChat)) // opened from the chat: back to the chat, as before
        assertNull(SettingsPanel.back(Panel("b1")))
        assertNull(SettingsPanel.back(null))
    }

    @Test fun besideTheChatAnotherChatKeepsItOnThatChatsSettings() {
        assertEquals(Panel("b2"), SettingsPanel.follow(Panel("b1"), "b2", room = true))
        assertEquals(Panel("b2"), SettingsPanel.follow(Panel("b1", jobs = true, fromSettings = true), "b2", room = true))
        assertEquals(Panel("chief"), SettingsPanel.follow(Panel("b1"), "chief", room = true))
        assertNull(SettingsPanel.follow(null, "b2", room = true)) // a closed panel stays closed
    }

    @Test fun coveringTheChatItMakesWayForAChosenChat() {
        assertNull(SettingsPanel.follow(Panel("b1"), "b2", room = false))
        assertNull(SettingsPanel.follow(Panel("chief"), "b2", room = false))
    }

    @Test fun coveringItsOwnChatItMakesWayWhenThatChatIsChosen() {
        assertNull(SettingsPanel.chosen(Panel("b1"), room = false)) // its row in the list, a tapped notification
        assertEquals(Panel("b1"), SettingsPanel.chosen(Panel("b1"), room = true)) // beside the chat it stays
        assertNull(SettingsPanel.chosen(null, room = true))
    }

    @Test fun aLinkInTheChatOpensTheSettingsAlsoOverTheJobs() {
        assertEquals(Panel("b1"), SettingsPanel.settings("b1"))
        assertEquals(Panel("b1", skill = "weekly-report"), SettingsPanel.settings("b1", "weekly-report")) // a skill's chip, on that skill
    }

    @Test fun roomThatComesOrGoesKeepsIt() {
        val jobs = Panel("b1", jobs = true, fromSettings = true)
        assertEquals(jobs, SettingsPanel.follow(jobs, "b1", room = false))
        assertEquals(jobs, SettingsPanel.follow(jobs, "b1", room = true))
        assertEquals(jobs, SettingsPanel.follow(jobs, null, room = false)) // its computer, Needs you: kept for the way back
    }
}
