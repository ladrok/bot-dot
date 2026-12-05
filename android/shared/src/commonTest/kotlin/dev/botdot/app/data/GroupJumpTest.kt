package dev.botdot.app.data

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

/**
 * A team chat's message the owner is taken to (a question in Needs you, a tapped group notification, a search hit):
 * the same [ChatHit] a bot's run is, with the group (`state.jump.group` of the web page).
 */
class GroupJumpTest {
    @Test
    fun aSearchHitInAGroupNamesItsGroupAndOpensIt() {
        val hit = Api.JSON.decodeFromString(ChatHit.serializer(), """{"runId":"r1","bot":{"id":"w","name":"Web","color":"#fff"},"group":{"id":"g1","name":"Dev"},"at":"2026-12-01T10:00:00Z","snippet":"the «web» page"}""")
        assertEquals(GroupRef("g1", "Dev"), hit.group)
        assertEquals("Web · Dev", HomeSearch.who(hit, "Alfred"), "whose reply, and in which group")
        assertEquals(HomeSearch.Opens.Group("g1", "Dev"), HomeSearch.opens(hit), "the group, not its member's own chat")
        val own = Api.JSON.decodeFromString(ChatHit.serializer(), """{"runId":"r1","bot":{"id":"w","name":"Web"},"at":"2026-12-01T10:00:00Z","snippet":"x"}""")
        assertNull(own.group)
        assertEquals(HomeSearch.Opens.Bot("w", "Web"), HomeSearch.opens(own))
    }

    @Test
    fun theSearchAsksForTheGroupsRepliesOnlyOfAServerThatHasGroups() {
        assertEquals("/search?q=web", Api.searchPath("web", groups = false))
        assertEquals("/search?q=web&groups=1", Api.searchPath("web", groups = true))
    }

    @Test
    fun aTeamChatsQuestionNamesItsRunAndItsGroup() {
        val q = OverviewEntry(id = "r1", botId = "b1", groupId = "g1", name = "Coder", state = "asks")
        assertEquals(ChatHit(runId = "r1", group = GroupRef("g1", "")), q.jump())
        assertNull(q.copy(id = "").jump(), "no run to go to: the chat only opens")
        assertNull(q.copy(state = "failed").jump(), "only a question stands for one message")
    }

    @Test
    fun aGroupNotificationNamesTheRunThatAsks() {
        assertEquals("group:g1/r1", GroupJump.target("g1", "r1"))
        assertEquals("group:g1", GroupJump.target("g1", ""), "a turn without an id opens the group only")
        assertEquals(GroupJump.At("g1", "r1"), GroupJump.parse("group:g1/r1"))
        assertEquals(GroupJump.At("g1", null), GroupJump.parse("group:g1"))
        assertNull(GroupJump.parse("bot:g1"))
        assertNull(GroupJump.parse("group:"))
        assertEquals(ChatHit(runId = "r1", group = GroupRef("g1", "")), GroupJump.parse("group:g1/r1")?.hit())
        assertNull(GroupJump.parse("group:g1")?.hit())
    }
}
