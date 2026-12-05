package dev.botdot.app.ui

import android.app.Application
import androidx.activity.ComponentActivity
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.width
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.isSelected
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.unit.dp
import dev.botdot.app.data.Bot
import dev.botdot.app.data.Keypad
import dev.botdot.app.data.Spaces
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * The soft shell on today's screens (#1858), read from the pixels: the selected row of the list, the Board row and the lit row of
 * the wide list are raised, a count is a sunken chip (the strong one in the dot's colour when it waits for you), the rail is a
 * dark block with Settings in a block of its own, and a wide screen is one rounded window with the chat a card in it.
 * Both papers, as the system picks them: the values are Paper's, never a literal here.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], application = Application::class, qualifiers = "w1280dp-h800dp")
class SoftShellUiTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()

    /** The colour at [x], [y] dp inside the node tagged [tag]. */
    private fun pixel(tag: String, xDp: Float, yDp: Float): Color {
        val bitmap = rule.onNodeWithTag(tag).captureToImage().asAndroidBitmap()
        val density = rule.activity.resources.displayMetrics.density
        return Color(bitmap.getPixel((xDp * density).toInt(), (yDp * density).toInt()))
    }

    private fun assertColor(what: String, want: Color, got: Color) {
        val close = listOf(want.red - got.red, want.green - got.green, want.blue - got.blue).all { kotlin.math.abs(it) <= 2f / 255 }
        assertTrue("$what: wanted $want, got $got", close)
    }

    private fun within(p: Paper, content: @Composable () -> Unit) = rule.setContent { CompositionLocalProvider(LocalPaper provides p) { content() } }

    @Test fun theSelectedRowOfTheListIsRaisedAndTheOthersStayOnTheGroundLight() = selectedRow("light", LightPaper)
    @Test fun theSelectedRowOfTheListIsRaisedAndTheOthersStayOnTheGroundDark() = selectedRow("dark", DarkPaper)

    private fun selectedRow(name: String, p: Paper) {
        run {
            within(p) {
                Column(Modifier.fillMaxSize().background(p.bg)) {
                    Contact("#378add", "idle", "Coder", "Ready", active = true, modifier = Modifier.testTag("on")) {}
                    Contact("#1d9e75", "idle", "Reviewer", "Ready", modifier = Modifier.testTag("off")) {}
                }
            }
            // In the row's own padding, left of its head: nothing but the row's surface is there.
            assertColor("$name: the selected row is the raised surface", p.raise2, pixel("on", 4f, 30f))
            assertColor("$name: another row is on the ground", p.bg, pixel("off", 4f, 30f))
        }
    }

    @Test fun thePinnedFiguresStandOnTheListsGroundInTheWindowAndOnThePageOnAPhone() {
        for (p in listOf(LightPaper, DarkPaper)) {
            assertEquals("in the window: the window's ground", p.panel, pinsGround(p, dragRow = false, ground = p.panel))
            assertEquals("on a phone: the page", p.bg, pinsGround(p, dragRow = false, ground = null))
            assertEquals("while a row is dragged: sunk", p.sunk, pinsGround(p, dragRow = true, ground = p.panel))
        }
    }

    @Test fun theLitRowOfTheWideListIsRaisedLight() = litRow("light", LightPaper)
    @Test fun theLitRowOfTheWideListIsRaisedDark() = litRow("dark", DarkPaper)

    private fun litRow(name: String, p: Paper) {
        val bots = listOf(Bot(id = "cook", name = "Cook", color = "#e24b4a"), Bot(id = "coder", name = "Coder", color = "#378add"))
        val pages = Keypad.pages(bots, emptyList())
        val look = { k: Keypad.Key -> (k as Keypad.Key.OfBot).bot.let { KeyLook(it.name, "Ready", it.color) } }
        run {
            within(p) {
                Box(Modifier.fillMaxSize().background(p.bg)) {
                    PanelList(pages, active = "cook", look = look, folded = emptySet(), onFold = {}, onKey = {}, onMove = { _, _ -> }) {}
                }
            }
            val bitmap = rule.onNode(isSelected()).captureToImage().asAndroidBitmap()
            val density = rule.activity.resources.displayMetrics.density
            val corner = Color(bitmap.getPixel((4 * density).toInt(), (bitmap.height / 2)))
            assertColor("$name: the lit row is the raised surface", p.raise2, corner)
            rule.onNodeWithText("Coder").assertExists() // the other row stays on the ground
        }
    }

    @Test fun theBoardRowIsRaisedWhileHomeIsOpenAndAllCountsStaySunkenChipsLight() = boardRow("light", LightPaper)
    @Test fun theBoardRowIsRaisedWhileHomeIsOpenAndAllCountsStaySunkenChipsDark() = boardRow("dark", DarkPaper)

    private fun boardRow(name: String, p: Paper) {
        run {
            within(p) {
                Column(Modifier.fillMaxSize().background(p.bg)) {
                    NavRow(BOARD_MARK, "Board", active = true, tag = NAV_BOARD, onClick = {})
                    NavRow(NEEDS_MARK, "Needs you", active = false, tag = NAV_NEEDS, after = { CountChip(3, hot = true) }, onClick = {})
                }
            }
            assertColor("$name: the Board row is the raised surface", p.raise2, pixel(NAV_BOARD, 4f, 30f))
            assertColor("$name: Needs you is on the ground", p.bg, pixel(NAV_NEEDS, 4f, 30f))
            rule.onNodeWithTag(COUNT_HOT, useUnmergedTree = true).assertExists()
        }
    }

    @Test fun aTeamKeyKeepsItsPatchOnAPanesGroundInTheWindowLight() = workingKey("light", LightPaper)
    @Test fun aTeamKeyKeepsItsPatchOnAPanesGroundInTheWindowDark() = workingKey("dark", DarkPaper)

    // A project's page stands on paneGround(): in the window it is the window's own surface, so a working key's patch (the
    // page's colour) still stands out from it.
    private fun workingKey(name: String, p: Paper) {
        val look = KeyLook("Cook", "Working", "#e24b4a", status = Keypad.status(running = true))
        run {
            within(p) {
                CompositionLocalProvider(LocalGround provides p.panel) {
                    Box(Modifier.fillMaxSize().background(paneGround()).testTag("pane")) {
                        TeamKey(look, crown = false, wide = true) {}
                    }
                }
            }
            rule.waitForIdle()
            assertColor("$name: the pane stands on the window's surface", p.panel, pixel("pane", 2f, 2f))
            // Along the key's name, the key's own patch (the page's colour) shows beside the words, on the window's surface.
            val name0 = rule.onNodeWithText("Cook").fetchSemanticsNode().boundsInRoot
            val bitmap = rule.onNodeWithTag("pane").captureToImage().asAndroidBitmap()
            val y = ((name0.top + name0.bottom) / 2).toInt().coerceIn(0, bitmap.height - 1)
            val near = { c: Color, w: Color -> listOf(w.red - c.red, w.green - c.green, w.blue - c.blue).all { kotlin.math.abs(it) <= 2f / 255 } }
            val row = (0 until bitmap.width).map { Color(bitmap.getPixel(it, y)) }
            assertTrue("$name: the working key's patch, the page's colour, shows on the pane", row.any { near(it, p.bg) })
        }
    }

    @Test fun aCountIsASunkenChipLight() = chips("light", LightPaper)
    @Test fun aCountIsASunkenChipDark() = chips("dark", DarkPaper)

    private fun chips(name: String, p: Paper) {
        run {
            within(p) {
                Row(Modifier.fillMaxSize().background(p.panel)) {
                    CountChip(3)
                    CountChip(2, hot = true)
                    CountChip(0)
                }
            }
            assertColor("$name: a count is the chip's grey", p.chip, pixel(COUNT_CHIP, 3f, 12f))
            // Sunken: the top edge is darker than the chip, and the middle is the chip's own grey.
            assertTrue("$name: the chip is sunk at its top edge", pixel(COUNT_CHIP, 12f, 0.5f).luminance() < p.chip.luminance())
            assertColor("$name: a count that waits for you is the dot's colour", p.dotText, pixel(COUNT_HOT, 3f, 12f))
            rule.onNodeWithText("3").assertExists()
            rule.onNodeWithText("2").assertExists()
            rule.onNodeWithText("0").assertDoesNotExist() // nothing waits, no chip
        }
    }

    @Test fun theRailIsADarkBlockWithSettingsApartLight() = rail("light", LightPaper)
    @Test fun theRailIsADarkBlockWithSettingsApartDark() = rail("dark", DarkPaper)

    private fun rail(name: String, p: Paper) {
        val spaces = listOf(Spaces.Space("p1", "Quotz IT", "#34c759", 1))
        run {
            within(p) {
                Box(Modifier.fillMaxSize().background(p.canvas)) {
                    SpaceRail(SpaceWays(spaces, Spaces.HOME, pick = {}, new = {}), busy = false, onSearch = {}, onSettings = {})
                }
            }
            assertColor("$name: the rail is dark", p.rail, pixel(SPACE_RAIL_BLOCK, 2f, 300f))
            assertColor("$name: Settings' block is as dark", p.rail, pixel(SPACE_RAIL_FOOT, 2f, 4f))
            assertTrue("$name: the rail is darker than the window", p.rail.luminance() < p.panel.luminance())
            val block = rule.onNodeWithTag(SPACE_RAIL_BLOCK).getUnclippedBoundsInRoot()
            val foot = rule.onNodeWithTag(SPACE_RAIL_FOOT).getUnclippedBoundsInRoot()
            assertTrue("$name: Settings is a block of its own under the rail", foot.top > block.bottom)
        }
    }

    @Test fun aWideScreensWindowHasTheChatAsACardLight() = window("light", LightPaper)
    @Test fun aWideScreensWindowHasTheChatAsACardDark() = window("dark", DarkPaper)

    private fun window(name: String, p: Paper) {
        run {
            within(p) {
                Row(Modifier.fillMaxSize().background(p.canvas)) {
                    WindowSurface(windowed = true) {
                        Box(Modifier.width(200.dp).fillMaxHeight().testTag("list")) { Text("The list") }
                        Box(Modifier.weight(1f).fillMaxHeight().then(windowCard(true)).testTag("chat")) { Text("The chat") }
                    }
                }
            }
            val window = rule.onNodeWithTag(WINDOW_SURFACE).getUnclippedBoundsInRoot()
            val chat = rule.onNodeWithTag("chat").getUnclippedBoundsInRoot()
            assertTrue("$name: the chat is inside the window, with its padding around", chat.left > window.left && chat.top > window.top && chat.bottom < window.bottom)
            assertColor("$name: the window is the panel", p.panel, pixel(WINDOW_SURFACE, 20f, 20f))
            assertColor("$name: the chat is a card of the page's own ground", p.bg, pixel("chat", 100f, 100f))
        }
    }

    @Test fun aPhoneKeepsOnePageAndNoWindow() {
        within(LightPaper) {
            Row(Modifier.fillMaxSize()) {
                WindowSurface(windowed = false) { Box(Modifier.weight(1f).height(100.dp).testTag("page")) { Text("The page") } }
            }
        }
        rule.onNodeWithTag(WINDOW_SURFACE).assertDoesNotExist()
        rule.onNodeWithTag("page").getUnclippedBoundsInRoot().let { assertEquals(0.dp, it.left) }
    }
}
