package dev.botdot.app.ui

import android.app.Application
import android.graphics.Bitmap
import androidx.activity.ComponentActivity
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.unit.dp
import dev.botdot.app.data.Block
import dev.botdot.app.data.ChartSeries
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * The area under a chart's line (#2495), read from the pixels: as faint as the web page's (.kit-plot polygon.fill) and the
 * iPhone's, from the line down to the plot's bottom, broken where a point is missing, and only where ChartPlot.filled says.
 * The plot of a small face is the whole chart: 200 by 72 dp, no axis numbers.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], application = Application::class, qualifiers = "w400dp-h800dp-xhdpi")
class ChartFillUiTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()

    private val red = Color(0xFFE24B4A)
    private val blue = Color(0xFF378ADD)

    private fun draw(b: Block, p: Paper = LightPaper, content: @Composable () -> Unit = { KitChart(b, red, axes = false) }): Bitmap {
        rule.setContent {
            CompositionLocalProvider(LocalPaper provides p) {
                Box(Modifier.width(200.dp).background(p.bg).testTag("chart")) { content() }
            }
        }
        return rule.onNodeWithTag("chart").captureToImage().asAndroidBitmap()
    }

    /** The colour at [x], [y], fractions of the plot; clear of the gridlines at 0, a half and 1. */
    private fun Bitmap.at(x: Float, y: Float) = Color(getPixel((x * width).toInt(), (y * height).toInt()))

    private fun assertColor(what: String, want: Color, got: Color) {
        val close = listOf(want.red - got.red, want.green - got.green, want.blue - got.blue).all { kotlin.math.abs(it) <= 2f / 255 }
        assertTrue("$what: wanted $want, got $got", close)
    }

    private fun faint(c: Color, on: Color) = c.copy(alpha = 0.14f).compositeOver(on)

    @Test fun oneLineIsFilledDownToTheBottomLight() = oneLine(LightPaper)
    @Test fun oneLineIsFilledDownToTheBottomDark() = oneLine(DarkPaper)

    // From the bottom left to the top right; the scale starts at 10, so the bottom is the lowest value, not zero.
    private fun oneLine(p: Paper) {
        val chart = draw(Block(type = "chart", points = listOf(10.0, 20.0)), p)
        assertColor("under the line", faint(red, p.bg), chart.at(0.75f, 0.6f))
        assertColor("just over the bottom", faint(red, p.bg), chart.at(0.75f, 0.95f))
        assertColor("over the line", p.bg, chart.at(0.25f, 0.4f))
    }

    // Down to the lowest value, not to zero, which is in the middle here.
    @Test fun belowZeroTheAreaStillReachesTheBottom() {
        val chart = draw(Block(type = "chart", points = listOf(-10.0, 10.0)))
        assertColor("under a value below zero", faint(red, LightPaper.bg), chart.at(0.25f, 0.9f))
        assertColor("over a value below zero, under zero", LightPaper.bg, chart.at(0.25f, 0.6f))
        assertColor("under zero, below a value over it", faint(red, LightPaper.bg), chart.at(0.75f, 0.75f))
    }

    @Test fun aPointAloneBetweenGapsIsADotWithNoArea() {
        val chart = draw(Block(type = "chart", style = "area", series = listOf(ChartSeries(listOf(0.0, null, 1.0, null, 2.0)))))
        assertColor("the point", red, chart.at(0.5f, 0.5f))
        assertColor("under it", LightPaper.bg, chart.at(0.5f, 0.75f))
        // 6 dp wide (#2573), on 200 by 72 dp at two pixels each.
        assertColor("2 dp beside its middle", red, Color(chart.getPixel(200 + 4, 72)))
        assertColor("2 dp under its middle", red, Color(chart.getPixel(200, 72 + 4)))
        assertColor("4 dp under its middle", LightPaper.bg, Color(chart.getPixel(200, 72 + 8)))
    }

    @Test fun aMissingPointBreaksTheArea() {
        val chart = draw(Block(type = "chart", style = "area", series = listOf(ChartSeries(listOf(1.0, 2.0, null, 2.0, 1.0)))))
        assertColor("the first stretch", faint(red, LightPaper.bg), chart.at(0.2f, 0.8f))
        assertColor("the gap", LightPaper.bg, chart.at(0.4f, 0.8f))
        assertColor("the gap's other side", LightPaper.bg, chart.at(0.6f, 0.8f))
        assertColor("the second stretch", faint(red, LightPaper.bg), chart.at(0.8f, 0.8f))
    }

    /** Three flat lines, at the top, the middle and the bottom of the plot. */
    private fun several(style: String?) = Block(type = "chart", style = style, series = listOf(ChartSeries(listOf(4.0, 4.0)), ChartSeries(listOf(2.0, 2.0), color = "#378add"), ChartSeries(listOf(0.0, 0.0))))

    @Test fun everySeriesOfAnAreaChartIsFilledInItsOwnColour() {
        val chart = draw(several("area"))
        assertColor("under the first", faint(red, LightPaper.bg), chart.at(0.5f, 0.25f))
        assertColor("under both", faint(blue, faint(red, LightPaper.bg)), chart.at(0.5f, 0.75f))
    }

    @Test fun aLineChartOfSeveralSeriesIsNotFilled() {
        val chart = draw(several(null))
        assertColor("under the first", LightPaper.bg, chart.at(0.5f, 0.25f))
        assertColor("under both", LightPaper.bg, chart.at(0.5f, 0.75f))
    }

    @Test fun aStackedBarBelowZeroIsDrawnUnderItLight() = stackedBelowZero(LightPaper)
    @Test fun aStackedBarBelowZeroIsDrawnUnderItDark() = stackedBelowZero(DarkPaper)

    // #2572: from -3 to 6, so zero is two thirds down: 2 up and 3 down from it in the first band, 5 and 1 over it in the second.
    private fun stackedBelowZero(p: Paper) {
        val chart = draw(Block(type = "chart", style = "stacked", series = listOf(ChartSeries(listOf(2.0, 5.0)), ChartSeries(listOf(-3.0, 1.0), color = "#378add"))), p)
        assertColor("over the first bar", p.bg, chart.at(0.25f, 0.3f))
        assertColor("its value over zero", red, chart.at(0.25f, 0.6f))
        assertColor("its value below zero", blue, chart.at(0.25f, 0.8f))
        assertColor("down to the bottom", blue, chart.at(0.25f, 0.97f))
        assertColor("the second bar's top", blue, chart.at(0.75f, 0.05f))
        assertColor("under it", red, chart.at(0.75f, 0.4f))
        assertColor("nothing below zero", p.bg, chart.at(0.75f, 0.8f))
        assertColor("the line at zero, between the bars", p.faint, chart.at(0.5f, 2f / 3))
    }

    @Test fun barsAllBelowZeroHangFromTheTop() {
        val chart = draw(Block(type = "chart", style = "bar", points = listOf(-2.0, -4.0)))
        assertColor("the first", red, chart.at(0.25f, 0.25f))
        assertColor("under it", LightPaper.bg, chart.at(0.25f, 0.75f))
        assertColor("the second", red, chart.at(0.75f, 0.75f))
    }

    // #2574: as the web page and the iPhone.
    @Test fun aChartWithNoValueSaysSo() {
        draw(Block(type = "chart", style = "stacked", series = listOf(ChartSeries(listOf(null, null)), ChartSeries(listOf(null)))))
        rule.onNodeWithText("Nothing to show").assertExists()
    }

    @Test fun twoSeriesWithoutColoursAreToldApartOnAPageLight() = twoOnAPage(LightPaper)
    @Test fun twoSeriesWithoutColoursAreToldApartOnAPageDark() = twoOnAPage(DarkPaper)

    // #2581: a page's chart, the first series 3 of 4 high in its own mention blue and the second over it.
    private fun twoOnAPage(p: Paper) {
        val b = Block(type = "chart", style = "stacked", series = listOf(ChartSeries(listOf(3.0, 3.0)), ChartSeries(listOf(1.0, 1.0))))
        val chart = draw(b, p) { KitChart(b, p.mention, axes = false) }
        assertColor("the first", p.mention, chart.at(0.25f, 0.7f))
        assertColor("the second", p.ok, chart.at(0.25f, 0.12f))
    }

    @Test fun aTilesChartDoesNotTakeItsColourTwice() {
        val tile = Color(0xFF1D9E75) // a bot's green, close to ok
        val b = Block(type = "chart", style = "stacked", series = listOf(ChartSeries(listOf(2.0)), ChartSeries(listOf(2.0)), ChartSeries(listOf(4.0))))
        val controls = TileControls(act = { _, _, _ -> }, openColor = {}, openChat = null, chatName = null, chatColor = null, chatOutfit = null, imageUrl = { null })
        val chart = draw(b) { BlockView(b, tile, "face", controls) }
        assertColor("the first", tile, chart.at(0.5f, 0.9f))
        assertColor("the second", blue, chart.at(0.5f, 0.65f))
        assertColor("the third: not ok", LightPaper.warn, chart.at(0.5f, 0.2f))
    }
}
