package dev.botdot.app.ui

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/** What Material draws by itself takes botdot's look (#1191), in two weights (#1192). */
class ThemeTest {
    private val sources = generateSequence(File("").absoluteFile) { it.parentFile }
        .map { File(it, "src/main/java") }.first { it.exists() }

    private fun scan(re: Regex, skip: Set<String> = emptySet()) = sources.walkTopDown()
        .filter { it.extension == "kt" && it.name !in skip }
        .flatMap { f -> f.readLines().withIndex().filter { re.containsMatchIn(it.value) }.map { "${f.name}:${it.index + 1}" } }.toList()

    @Test fun noRoleIsLeftAtMaterialsPurple() {
        val p = DarkPaper
        val s = botDotColors(p)
        assertEquals(p.ink, s.inverseSurface)
        assertEquals(p.inkText, s.inverseOnSurface)
        assertEquals(Color.Transparent, s.surfaceTint)
        assertEquals(p.fill, s.primaryContainer)
        assertEquals(p.raise2, s.surfaceContainerLow)
        assertEquals(p.raise2, s.surfaceContainer)
        assertEquals(p.raise2, s.surfaceContainerHigh)
        assertEquals(p.fill, s.surfaceContainerHighest)
        assertEquals(p.mention, s.tertiary)
        assertEquals(p.inkText, s.onError)
    }

    @Test fun theLightPaperIsTheSoftGreyAndMaterialFollowsIt() {
        val p = LightPaper
        val s = botDotColors(p)
        assertEquals(false, p.dark)
        assertEquals(true, DarkPaper.dark)
        assertEquals(Color(0xFFCDCDCF), p.bg)
        assertEquals(Color(0xFFD5D5D7), p.panel)
        assertEquals(Color(0xFFE2E2E4), p.raise2)
        assertEquals(Color(0xFFB4B4B6), p.canvas)
        assertEquals(p.ink, s.inverseSurface)
        assertEquals(p.bg, s.background)
        assertEquals(p.raise2, s.surfaceContainer)
        assertEquals(p.inkText, s.onError)
        assertEquals(p.err, s.error)
    }

    @Test fun bothPapersHaveTheShadowScale() {
        assertEquals(Shadow(8.dp, 20.dp, 0.10f), LightPaper.sh.md)
        assertEquals(Shadow(30.dp, 80.dp, 0.7f), DarkPaper.sh.lg)
        assertEquals(Shadow(0.dp, 0.dp, 0f), DarkPaper.sh.sm)
    }

    @Test fun theRailIsADarkBlockInBothThemesAndTheSunkenEdgeFollowsTheTheme() {
        for (p in listOf(LightPaper, DarkPaper)) {
            assertTrue(p.rail.luminance() < 0.05f)
            assertTrue(p.railText.luminance() > 0.5f)
            assertTrue(p.rail2.luminance() > p.rail.luminance()) // the space on screen stands out of the rail
        }
        assertEquals(Color(0xFF262628), LightPaper.rail)
        assertEquals(Color(0xFF000000), DarkPaper.rail)
        assertEquals(0.10f, LightPaper.sink)
        assertEquals(0.6f, DarkPaper.sink)
    }

    @Test fun whatTheRailDrawsReadsOnIt() {
        for (p in listOf(LightPaper, DarkPaper)) {
            val rail = p.onRail()
            assertEquals(p.railText, rail.text)
            assertEquals(p.rail, rail.bg)
            assertEquals(p.rail2, rail.sunk)
            assertEquals(p.inkText, rail.inkText) // a count's chip keeps its own words
            assertTrue(rail.dark)
        }
    }

    @Test fun noScreenPicksTheDarkPaperByName() {
        assertEquals(emptyList<String>(), scan(Regex("""(?<!val )(?<!Paper\()\bDarkPaper\b"""), setOf("Theme.kt")))
    }

    @Test fun materialsCornersAreBotdots() {
        assertEquals(Radius.small, BotDotShapes.extraSmall)
        assertEquals(Radius.card, BotDotShapes.extraLarge)
    }

    @Test fun everyNoteGoesThroughBotSnackbarHost() {
        assertEquals(emptyList<String>(), scan(Regex("""(?<!Bot)SnackbarHost\((?!State)"""), setOf("Snackbars.kt")))
    }

    @Test fun textHasTwoWeights() {
        assertEquals(emptyList<String>(), scan(Regex("""FontWeight\.(Medium|Bold|W\d00|Thin|Light|Black|ExtraBold|ExtraLight)\b""")))
        assertEquals(listOf(FontWeight.Normal, FontWeight.SemiBold), weights)
        assertEquals(FontWeight.Normal, BotDotType.labelLarge.fontWeight)
        assertEquals(FontWeight.SemiBold, BotDotType.titleSmall.fontWeight)
        assertEquals(FontWeight.SemiBold, BotDotType.headlineSmall.fontWeight)
    }
}
