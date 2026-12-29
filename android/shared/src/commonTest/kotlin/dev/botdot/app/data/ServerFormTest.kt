package dev.botdot.app.data

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** The form that adds an MCP server on Apps, filled in from the Chief's card (#2621), the same on Android and the iPhone. */
class ServerFormTest {
    private fun ask(id: String, name: String, mode: String = "server", url: String = "https://mcp.${name.lowercase()}.example/mcp") =
        Ask.list("""[{"id":"$id","kind":"connect-app","app":"new-mcp-1","name":"$name","mode":"$mode","serverUrl":"$url"}]""").single()
    private val linear = ServerProposal("a1", "Linear", "https://mcp.linear.example/mcp")
    private val docs = ServerProposal("a2", "Docs", "https://mcp.docs.example/mcp")

    @Test fun anAskReadsTheServersAddress() {
        assertEquals("https://mcp.linear.example/mcp", ask("a1", "Linear").serverUrl)
        assertEquals("", Ask("a").serverUrl)
        // One of a kind this app does not expect: the asks are still read.
        assertEquals("", Ask.list("""[{"id":"a","kind":"connect-app","serverUrl":{"x":1}}]""").single().serverUrl)
    }

    @Test fun theProposalIsTheFirstServerCardThatIsNotAddedYet() {
        val asks = listOf(ask("a0", "Gmail", mode = "connect"), ask("a1", "Linear"), ask("a2", "Docs"))
        assertEquals(linear, ServerProposal.waiting(asks, emptyList()))
        // The same address as botdot tells it: a slash at its end and capitals aside.
        assertEquals(docs, ServerProposal.waiting(asks, listOf(CustomServer("mcp-1", url = "https://MCP.linear.example/mcp/"))))
        assertNull(ServerProposal.waiting(asks.take(1), emptyList()), "a missing app's card is no server")
        assertNull(ServerProposal.waiting(asks, null), "the servers are not read, or this botdot has none of them")
        assertNull(ServerProposal.waiting(null, emptyList()))
        assertNull(ServerProposal.waiting(listOf(ask("a1", "Linear", url = "")), emptyList()))
    }

    @Test fun openedFromACardItsServerComesFirst() {
        val asks = listOf(ask("a1", "Linear"), ask("a2", "Docs"))
        assertEquals(docs, ServerProposal.waiting(asks, emptyList(), opened = "a2"))
        assertEquals(linear, ServerProposal.waiting(asks, emptyList(), opened = "gone"))
        assertEquals(linear, ServerProposal.waiting(asks, listOf(CustomServer("mcp-1", url = docs.url)), opened = "a2"), "added: the next one")
    }

    @Test fun aProposalOpensTheFormFilledInOnTopWithItsNote() {
        val form = ServerForm().offered(linear)
        assertEquals(listOf("Linear", linear.url, ""), listOf(form.name, form.url, form.key))
        assertTrue(form.open && form.onTop && form.suggested && form.canAdd)
        val none = ServerForm().offered(null)
        assertFalse(none.open || none.onTop || none.suggested || none.canAdd)
    }

    @Test fun whatWasTypedIsNeverOverwritten() {
        val filled = ServerForm().offered(linear)
        // A key typed for one server never ends up beside another's address.
        val keyed = filled.withKey("k")
        assertEquals(keyed, keyed.offered(docs))
        assertEquals(keyed, keyed.offered(null))
        assertTrue(keyed.suggested, "the key alone: still the Chief's server")
        val renamed = filled.withName("Mine")
        assertEquals(renamed, renamed.offered(linear))
        assertFalse(renamed.suggested)
        assertTrue(renamed.onTop, "it stays where it is typed")
        val own = ServerForm().toggled().withUrl("https://own.example/mcp")
        assertEquals(own, own.offered(linear))
        assertFalse(own.onTop)
    }

    @Test fun addedTheFormIsEmptyUnlessItHoldsSomethingNewerAlready() {
        val sent = ServerForm().offered(linear).withKey("k")
        assertEquals(ServerForm(), sent.added(sent, null))
        assertEquals("Docs", sent.added(sent, docs).name)
        assertEquals(ServerForm(), sent.toggled().added(sent, null), "folded while botdot answered: nothing new was typed")
        // The next one was filled in, and its key typed, while botdot answered.
        val next = ServerForm().offered(docs).withKey("d")
        assertEquals(next, next.added(sent, docs))
    }

    @Test fun anUntouchedFormFollowsWhatWaits() {
        val filled = ServerForm().offered(linear)
        assertEquals(ServerForm(), filled.offered(null), "added or answered elsewhere: empty and closed")
        assertEquals("Docs", filled.offered(docs).name)
        val closed = filled.toggled()
        assertEquals(closed, closed.offered(linear), "closed by the owner, a reload does not open it again")
        val opened = ServerForm().toggled()
        assertEquals(opened, opened.offered(null), "opened by the owner, a reload does not close it")
    }
}
