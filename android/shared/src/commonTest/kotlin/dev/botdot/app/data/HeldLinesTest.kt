package dev.botdot.app.data

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/** The lines above a chat's message box about what holds the bots back (HeldLines, #1090, #1668, #2407). */
class HeldLinesTest {
    private val at = "2030-01-02T03:04:00Z"

    @Test fun nothingHeldSaysNothing() {
        val h = HeldLines.of(false, null, null, emptyList())
        assertTrue(h.lines.isEmpty())
        assertFalse(h.changeProvider)
    }

    @Test fun aSignOutIsOneLineWithSignInAndWinsOverTheLimitsLine() {
        val h = HeldLines.of(true, at, null, emptyList())
        assertEquals(listOf("Claude is signed out: bots can't work."), h.lines.map { it.text })
        assertTrue(h.lines.single().signIn)
        assertFalse(h.lines.single().ofHeld)
        assertTrue(h.changeProvider, "the limit still holds: another provider can carry on")
        assertEquals(HeldLines.signedOutText, h.lines.single().text)
    }

    @Test fun theLimitSaysWhoseAndWhenItsBotsCarryOn() {
        val claude = HeldLines.of(false, at, null, emptyList())
        assertEquals("Claude's usage limit is reached: bots carry on at ${chatClock(at)}.", claude.lines.single().text)
        assertFalse(claude.lines.single().signIn)
        assertTrue(claude.changeProvider)
        val mistral = HeldLines.of(false, at, "Mistral", emptyList())
        assertEquals("Mistral's usage limit is reached: its bots carry on at ${chatClock(at)}.", mistral.lines.single().text)
    }

    @Test fun eachOtherConnectionHeldHasItsOwnLine() {
        val h = HeldLines.of(false, null, null, listOf(
            ClaudeHeld("Claude", signedOut = true, backAt = null),
            ClaudeHeld("Mistral", signedOut = false, backAt = at),
            ClaudeHeld("OpenAI", signedOut = false, backAt = null, disconnected = true),
            ClaudeHeld("OpenAI", signedOut = false, backAt = null, disconnected = true, problem = "The key was refused."),
        ))
        assertEquals(listOf(
            "Claude is signed out: bots that use it can't work.",
            "Mistral's usage limit is reached: its bots carry on at ${chatClock(at)}.",
            "Connect an OpenAI project key or choose another model.",
            "The key was refused.",
        ), h.lines.map { it.text })
        assertEquals(listOf(true, false, false, false), h.lines.map { it.signIn })
        assertTrue(h.lines.all { it.ofHeld })
        assertTrue(h.changeProvider, "Mistral's limit")
    }

    @Test fun aSignedOutOrDisconnectedConnectionOffersNoOtherProvider() {
        val h = HeldLines.of(false, null, null, listOf(
            ClaudeHeld("Claude", signedOut = true, backAt = null),
            ClaudeHeld("OpenAI", signedOut = false, backAt = null, disconnected = true),
        ))
        assertFalse(h.changeProvider)
    }
}
