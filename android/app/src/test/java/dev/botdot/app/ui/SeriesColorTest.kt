package dev.botdot.app.ui

import android.app.Application
import androidx.activity.ComponentActivity
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.io.File

/**
 * The six colours of an answer's series and slices (#2592) are the web page's, by name (test/fixtures/chart-cases.json,
 * `answerColors`): each the Paper's token of that name, whose value tests/theme-parity.test.js holds to the web page's. How far
 * apart they look is measured in test/chart-plot.test.js.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], application = Application::class)
class SeriesColorTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()

    @Test fun lightTakesTheTokensOfTheSharedNames() = takesTheTokens(LightPaper)
    @Test fun darkTakesTheTokensOfTheSharedNames() = takesTheTokens(DarkPaper)

    private fun takesTheTokens(p: Paper) {
        val table = Json.parseToJsonElement(File(System.getProperty("chartCases") ?: "../../test/fixtures/chart-cases.json").readText())
        val tokens = mapOf("mention" to p.mention, "ok" to p.ok, "warn" to p.warn, "mention-text" to p.mentionText, "muted" to p.muted, "text" to p.text)
        val want = table.jsonObject.getValue("answerColors").jsonArray.map { tokens.getValue(it.jsonPrimitive.content) }
        var got = emptyList<Color>()
        rule.setContent { CompositionLocalProvider(LocalPaper provides p) { got = (0..11).map { seriesColor(it) } } }
        rule.waitForIdle()
        assertEquals(want + want.map { it.copy(alpha = 0.6f) }, got)
    }
}
