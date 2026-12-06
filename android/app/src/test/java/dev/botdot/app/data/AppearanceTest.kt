package dev.botdot.app.data

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The look of the app on this device (#1867): System, Light or Dark, kept on the device. */
class AppearanceTest {
    private class Kept(var value: String? = null, var writes: Int = 0) : AppearanceStore.Keep {
        override fun read() = value
        override fun write(value: String?) { this.value = value; writes++ }
    }

    @Test fun systemFollowsTheDeviceAndTheOtherTwoDoNot() {
        for (device in listOf(true, false)) {
            assertEquals(device, Appearance.System.dark(device))
            assertFalse(Appearance.Light.dark(device))
            assertTrue(Appearance.Dark.dark(device))
        }
    }

    @Test fun nothingSavedAnUnknownIdOrANewerAppsIdIsSystem() {
        assertEquals(Appearance.System, Appearance.of(null))
        assertEquals(Appearance.System, Appearance.of(""))
        assertEquals(Appearance.System, Appearance.of("sepia"))
        assertEquals(Appearance.System, Appearance.of("Dark"))
        assertEquals(Appearance.Light, Appearance.of("light"))
        assertEquals(Appearance.Dark, Appearance.of("dark"))
    }

    @Test fun theSavedChoiceIsReadWhenTheAppStartsSoTheFirstFrameIsDrawnInIt() {
        assertEquals(Appearance.Dark, AppearanceStore(Kept("dark")).current)
        assertEquals(Appearance.System, AppearanceStore(Kept()).current)
    }

    @Test fun aChoiceIsShownAtOnceAndKeptSystemBeingNoSavedValue() {
        val kept = Kept()
        val store = AppearanceStore(kept)
        store.choose(Appearance.Light)
        assertEquals(Appearance.Light, store.current)
        assertEquals("light", kept.value)
        store.choose(Appearance.Dark)
        assertEquals("dark", kept.value)
        store.choose(Appearance.System)
        assertEquals(Appearance.System, store.current)
        assertNull(kept.value)
        // The same choice again writes nothing.
        val writes = kept.writes
        store.choose(Appearance.System)
        assertEquals(writes, kept.writes)
    }

    @Test fun theIdsAreTheStoredWordsSoARenameWouldLoseEveryonesChoice() {
        assertEquals(listOf("system", "light", "dark"), Appearance.entries.map { it.id })
    }
}
