package dev.botdot.app.ui

import dev.botdot.app.data.Panel
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/** The settings panel as Android draws it; its rules are the shared layer's (SettingsPanelTest there). */
class SettingsPanelTest {
    @Test fun thePanelSurvivesATurnOfTheScreen() {
        val saver = PanelSaver
        for (p in listOf(null, Panel("b1"), Panel("b1", jobs = true, fromSettings = true), Panel("chief"))) {
            val saved = with(saver) { androidx.compose.runtime.saveable.SaverScope { true }.save(p) }!!
            assertEquals(p, saver.restore(saved))
        }
    }

    /** Under the panel the chat is not on screen, so it reads nothing (ADR 005). */
    @Test fun aCoveredChatDoesNotSayItIsOnScreen() {
        val src = generateSequence(File("").absoluteFile) { it.parentFile }.map { File(it, "src/main/java/dev/botdot/app") }.first { it.exists() }
        assertTrue(File(src, "ui/Components.kt").readText().contains("val chat = chat.takeIf { !LocalChatCovered.current }"))
        assertTrue(File(src, "MainActivity.kt").readText().contains("LocalChatCovered provides (shown != null && !room)"))
    }

    /** The three screens are drawn by the panel alone: as destinations of their own they would take the chat's place again. */
    @Test fun theThreeScreensAreNoDestinations() {
        val main = generateSequence(File("").absoluteFile) { it.parentFile }
            .map { File(it, "src/main/java/dev/botdot/app/MainActivity.kt") }.first { it.exists() }.readText()
        for (route in listOf("botsettings", "chiefsettings", "jobs/")) assertFalse(route, main.contains("\"$route"))
    }
}
