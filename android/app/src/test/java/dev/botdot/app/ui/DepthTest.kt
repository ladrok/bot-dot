package dev.botdot.app.ui

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.luminance
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/** Depth by lightness (#723): higher is lighter, and a secondary button or a field has a surface, not a ring. */
class DepthTest {
    private val sources = generateSequence(File("").absoluteFile) { it.parentFile }
        .map { File(it, "src/main/java") }.first { it.exists() }

    /** Theme.kt draws them; the Projects screens moved over too (#1192). */
    private val allowed = setOf("Theme.kt")

    private val ringed = Regex("""\b(OutlinedButton|OutlinedTextField)\(""")

    @Test fun noScreenDrawsARingedButtonOrField() {
        val found = sources.walkTopDown().filter { it.extension == "kt" && it.name !in allowed }
            .flatMap { f -> f.readLines().withIndex().filter { ringed.containsMatchIn(it.value) }.map { "${f.name}:${it.index + 1}" } }.toList()
        assertEquals(emptyList<String>(), found)
    }

    /** A Projects card is raised, not framed (#1192): no 1 dp line around a box. A state's own outline (a card that asks) is another colour. */
    @Test fun noProjectsScreenFramesABox() {
        val frame = Regex("""\.border\(1\.dp, p\.line2?,""")
        val found = sources.walkTopDown().filter { it.extension == "kt" && (it.name.startsWith("Company") || it.name.startsWith("Project")) }
            .flatMap { f -> f.readLines().withIndex().filter { frame.containsMatchIn(it.value) }.map { "${f.name}:${it.index + 1}" } }.toList()
        assertEquals(emptyList<String>(), found)
    }

    @Test fun theSurfacesAreTheWebPagesValues() {
        assertEquals(Color(0xFF0F0F0F), DarkPaper.raise)
        assertEquals(Color(0xFF171717), DarkPaper.raise2)
        assertEquals(Color(0xFF232323), DarkPaper.fill)
        assertEquals(Color(0x0FFFFFFF), DarkPaper.hi)
    }

    @Test fun theLightSurfacesAreTheMockupsAndHigherIsLighter() {
        assertEquals(Color(0xFFCDCDCF), LightPaper.raise)
        assertEquals(Color(0xFFE2E2E4), LightPaper.raise2)
        assertEquals(Color(0xFFC2C2C4), LightPaper.fill)
        assertEquals(Color(0xA6FFFFFF), LightPaper.hi)
        assertTrue(LightPaper.raise2.luminance() > LightPaper.raise.luminance())
        assertTrue(DarkPaper.raise2.luminance() > DarkPaper.raise.luminance())
    }
}
