package dev.botdot.app.ui

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.EnterTransition
import androidx.compose.animation.ExitTransition
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.Easing
import androidx.compose.animation.core.tween
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.animation.slideInHorizontally
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.LocalTextStyle
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.drawOutline
import androidx.compose.ui.graphics.addOutline
import androidx.compose.ui.graphics.drawscope.clipPath
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.material3.MaterialTheme
import androidx.compose.ui.Modifier
import androidx.compose.material3.Shapes
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.composed
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalContext
import dev.botdot.app.BotDotApp
import dev.botdot.app.data.Appearance
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

/** botdot's "Mono" look, the same colors as the web page (public/style.css), light or dark as the system says (#1854) or as the owner chose (#1867). */
@Immutable
data class Paper(
    val bg: Color, val panel: Color, val sunk: Color, val line: Color, val line2: Color,
    val text: Color, val muted: Color, val faint: Color,
    val ink: Color, val inkText: Color,
    /** `ok` and `warn` colour dots, fills and switches; words take `okText` and `warnText`, which pass 4.5:1. */
    val ok: Color, val okSoft: Color, val err: Color, val errSoft: Color, val warn: Color, val warnSoft: Color,
    val okText: Color, val warnText: Color,
    /** The logo's dot, the blue of jobs and skills mentioned in your bubbles, and the border of a warning on a card: one value each. */
    val dot: Color, val mention: Color, val warnLine: Color,
    /** Depth (#723): higher is lighter. A pane takes [raise], a card, a menu or the composer [raise2] with [hi] along its top edge ([raised]); a secondary button is [fill]. */
    val raise: Color, val raise2: Color, val fill: Color, val hi: Color,
    /** The soft shell (#1854), from the web page's tokens: the outermost surface the window floats on, a count's chip, the words in the dot's colour and in the mention blue, a step under [text], and the marks that are no words. */
    val canvas: Color, val chip: Color, val dotText: Color, val mentionText: Color, val text2: Color, val dim: Color,
    /** The rail's dark blocks (the web page's `--rail*`): dark in both themes; [rail2] is what is on in it, [railText] its icons and letters. */
    val rail: Color, val rail2: Color, val railText: Color,
    /** How dark a sunken thing's top edge is, as the web page's `--sink` (a count's chip, a field). */
    val sink: Float,
    /** The shadow scale (--sh-sm, --sh-md, --sh-lg): `sm` for rows and buttons, `md` for raised rows, tiles and the message box, `lg` for the window, the rail, a menu and a dialog. */
    val sh: ShadowScale,
    /** Whether this is the dark paper: what a bot's deep tone, the system bars and Material's colour scheme follow. */
    val dark: Boolean,
)

/** One level of the shadow scale: how far below the surface it falls, how soft it is, and its black's opacity. */
@Immutable
data class Shadow(val y: Dp, val blur: Dp, val alpha: Float)

/** The three levels (`sm`, `md`, `lg`), as the web page's `--sh-*`: dark falls deeper, as black on black needs. */
@Immutable
data class ShadowScale(val sm: Shadow, val md: Shadow, val lg: Shadow)

val LightPaper = Paper(
    bg = Color(0xFFCDCDCF), panel = Color(0xFFD5D5D7), sunk = Color(0xFFC4C4C6), line = Color(0xFFC8C8CA), line2 = Color(0xFFBDBDC0),
    text = Color(0xFF1C1C1E), muted = Color(0xFF424245), faint = Color(0xFF4A4A4E),
    ink = Color(0xFF1C1C1E), inkText = Color(0xFFF4F4F5),
    ok = Color(0xFF2F9E6E), okSoft = Color(0xFFC3DCCF), err = Color(0xFF98190F), errSoft = Color(0xFFE8C8C5), warn = Color(0xFFC98A1C), warnSoft = Color(0xFFE3D4A9),
    okText = Color(0xFF0A5A36), warnText = Color(0xFF6B4300),
    dot = Color(0xFFD85A30), mention = Color(0xFF378ADD), warnLine = Color(0xFFEF9F27),
    raise = Color(0xFFCDCDCF), raise2 = Color(0xFFE2E2E4), fill = Color(0xFFC2C2C4), hi = Color(0xA6FFFFFF),
    canvas = Color(0xFFB4B4B6), chip = Color(0xFFC9C9CB), dotText = Color(0xFF8A3616), mentionText = Color(0xFF15508A), text2 = Color(0xFF2A2A2D), dim = Color(0xFF6E6E72),
    rail = Color(0xFF262628), rail2 = Color(0xFF454548), railText = Color(0xFFECECEE), sink = 0.10f,
    sh = ShadowScale(Shadow(1.dp, 2.dp, 0.08f), Shadow(8.dp, 20.dp, 0.10f), Shadow(30.dp, 80.dp, 0.22f)),
    dark = false,
)

val DarkPaper = Paper(
    bg = Color(0xFF000000), panel = Color(0xFF0D0D0D), sunk = Color(0xFF1A1A1A), line = Color(0xFF1F1F1F), line2 = Color(0xFF2B2B2B),
    text = Color(0xFFFFFFFF), muted = Color(0xFFA3A3A3), faint = Color(0xFF838383),
    ink = Color(0xFFFFFFFF), inkText = Color(0xFF000000),
    ok = Color(0xFF45C78E), okSoft = Color(0xFF16281F), err = Color(0xFFEF6A6A), errSoft = Color(0xFF2D1717), warn = Color(0xFFE2A846), warnSoft = Color(0xFF2C2413),
    okText = Color(0xFF45C78E), warnText = Color(0xFFE2A846),
    dot = Color(0xFFD85A30), mention = Color(0xFF378ADD), warnLine = Color(0xFFEF9F27),
    raise = Color(0xFF0F0F0F), raise2 = Color(0xFF171717), fill = Color(0xFF232323), hi = Color(0x0FFFFFFF),
    canvas = Color(0xFF050505), chip = Color(0xFF29292B), dotText = Color(0xFFEC7A52), mentionText = Color(0xFF7CC0FF), text2 = Color(0xFFD0D0D0), dim = Color(0xFF5F5F5F),
    rail = Color(0xFF000000), rail2 = Color(0xFF2A2A2C), railText = Color(0xFFECECEE), sink = 0.6f,
    sh = ShadowScale(Shadow(0.dp, 0.dp, 0f), Shadow(8.dp, 24.dp, 0.5f), Shadow(30.dp, 80.dp, 0.7f)),
    dark = true,
)

/** The paper that is shown dark or light: what the window behind the first frame takes too (MainActivity). */
fun paperOf(dark: Boolean): Paper = if (dark) DarkPaper else LightPaper

val LocalPaper = staticCompositionLocalOf { DarkPaper }

/**
 * Material's colours, every role set from [p] (#1191): nothing is left at Material's purple, so a snackbar, a dialog,
 * a sheet, a menu or a switch Material draws by itself looks like the rest. Containers are the web page's raised greys;
 * no tint is laid over a surface by its elevation.
 */
internal fun botDotColors(p: Paper) = (if (p.dark) darkColorScheme() else lightColorScheme()).copy(
    primary = p.ink, onPrimary = p.inkText, primaryContainer = p.fill, onPrimaryContainer = p.text, inversePrimary = p.inkText,
    secondary = p.muted, onSecondary = p.inkText, secondaryContainer = p.sunk, onSecondaryContainer = p.text,
    tertiary = p.mention, onTertiary = p.inkText, tertiaryContainer = p.fill, onTertiaryContainer = p.text,
    background = p.bg, onBackground = p.text,
    surface = p.bg, onSurface = p.text, surfaceVariant = p.sunk, onSurfaceVariant = p.muted, surfaceTint = Color.Transparent,
    inverseSurface = p.ink, inverseOnSurface = p.inkText,
    surfaceBright = p.fill, surfaceDim = p.bg,
    surfaceContainerLowest = p.bg, surfaceContainerLow = p.raise2, surfaceContainer = p.raise2,
    surfaceContainerHigh = p.raise2, surfaceContainerHighest = p.fill,
    outline = p.line2, outlineVariant = p.line,
    error = p.err, onError = p.inkText, errorContainer = p.errSoft, onErrorContainer = p.err,
)

/** Material's corners, botdot's three (#1191): 8 for a menu or a chip, 14 for a dialog, a sheet or a card. */
internal val BotDotShapes = Shapes(
    extraSmall = Radius.small, small = Radius.small, medium = Radius.card, large = Radius.card, extraLarge = Radius.card,
)

/** Two weights (#1192): 400 for words, buttons and labels, 600 for names and titles. */
internal val BotDotType = Typography(
    headlineSmall = TextStyle(fontSize = Type.s16, lineHeight = Type.line24, fontWeight = FontWeight.SemiBold),
    titleLarge = TextStyle(fontSize = Type.s20, fontWeight = FontWeight.SemiBold, letterSpacing = (-0.2).sp),
    titleMedium = TextStyle(fontSize = Type.s16, fontWeight = FontWeight.SemiBold),
    titleSmall = TextStyle(fontSize = Type.s14, lineHeight = Type.line20, fontWeight = FontWeight.SemiBold),
    bodyLarge = TextStyle(fontSize = Type.s16, lineHeight = Type.line24),
    bodyMedium = TextStyle(fontSize = Type.s14, lineHeight = Type.line20),
    bodySmall = TextStyle(fontSize = Type.s12, lineHeight = Type.line16),
    labelLarge = TextStyle(fontSize = Type.s14, lineHeight = Type.line20, fontWeight = FontWeight.Normal),
    labelMedium = TextStyle(fontSize = Type.s12, lineHeight = Type.line16, fontWeight = FontWeight.Normal),
    labelSmall = TextStyle(fontSize = Type.s12, lineHeight = Type.line16, fontWeight = FontWeight.Normal),
).inGeist()

@Composable
fun BotDotTheme(content: @Composable () -> Unit) {
    val app = LocalContext.current.applicationContext as? BotDotApp
    // The appearance chosen in Settings (#1867), or the device's own while it is System.
    val p = if ((app?.appearance?.current ?: Appearance.System).dark(isSystemInDarkTheme())) DarkPaper else LightPaper
    val figure = app?.figure?.collectAsState()?.value
    CompositionLocalProvider(LocalPaper provides p, LocalFigure provides figure) {
        val language = dev.botdot.app.data.I18n.language // the words' locale: the language's own CJK forms (ADR 280)
        val type = remember(language) { if (language == "en") BotDotType else BotDotType.inLocale(language) }
        ProvideFigureClock { MaterialTheme(colorScheme = botDotColors(p), shapes = BotDotShapes, typography = type, content = content) }
    }
}

/**
 * botdot's scales (#720), the same steps as the web page's: six text sizes, eight spaces and three corners. A size or a
 * space between two steps takes the nearer one; text is no other size anywhere (TokenScaleTest keeps it so).
 */
object Type {
    val s12 = 12.sp
    val s14 = 14.sp
    val s16 = 16.sp
    val s20 = 20.sp
    val s24 = 24.sp
    val s32 = 32.sp
    val line16 = 16.sp
    val line20 = 20.sp
    val line24 = 24.sp
    val line28 = 28.sp
    val line32 = 32.sp
    val line40 = 40.sp
    /** The spacing of an eyebrow's capitals. */
    val wide = 1.5.sp
}

object Space {
    val s4 = 4.dp
    val s8 = 8.dp
    val s12 = 12.dp
    val s16 = 16.dp
    val s24 = 24.dp
    val s32 = 32.dp
    val s48 = 48.dp
    val s64 = 64.dp
    /** The widest an answer's lines run: about 62 characters of body text, so they read on a tablet or in landscape. */
    val answer = 640.dp
}

/** Corners: 8 for small things, 14 for cards, the pill, and CircleShape for round ones. A chat bubble keeps its small corner by its sender. */
object Radius {
    val r8 = 8.dp
    val r14 = 14.dp
    val small = RoundedCornerShape(r8)
    val card = RoundedCornerShape(r14)
    val pill = RoundedCornerShape(50)
    val mine = RoundedCornerShape(r14, r14, 6.dp, r14)
    val theirs = RoundedCornerShape(r14, r14, r14, 6.dp)
}

/** A raised surface (#723): [color] in [shape], a line of light along its top edge, and no border. */
fun Modifier.raised(shape: Shape, color: Color? = null): Modifier = composed {
    val p = LocalPaper.current
    val fill = color ?: p.raise2
    clip(shape).drawBehind {
        val outline = shape.createOutline(size, layoutDirection, this)
        drawOutline(outline, fill)
        clipPath(Path().apply { addOutline(outline) }) { drawRect(p.hi, size = Size(size.width, 1.dp.toPx())) }
    }
}

/**
 * A level of the shadow scale ([Paper.sh]) under [shape] (#1858). Android has no blur radius to set: the shadow is the
 * platform's own, its depth taken from the level's blur (a quarter of it, so `sm` is a hairline, `md` lifts a row and
 * `lg` a window) and its black from the level's opacity. A level with no opacity (dark's `sm`) draws nothing.
 */
fun Modifier.shadowed(level: Shadow, shape: Shape): Modifier =
    if (level.alpha <= 0f) this
    else shadow(level.blur / 4, shape, clip = false, ambientColor = Color.Black.copy(alpha = level.alpha), spotColor = Color.Black.copy(alpha = level.alpha))

/** The selected row (#1858): a [raised] surface under the `md` shadow, as the web page's `[aria-current]` row. */
fun Modifier.lifted(shape: Shape, color: Color? = null): Modifier = composed { shadowed(LocalPaper.current.sh.md, shape).raised(shape, color) }

/**
 * A sunken surface (#1858), as the web page's `--sink`: [color] (a count's chip, a field's sunk grey) in [shape], with a
 * soft dark line along its top edge, as if lit from above. A field or a count that is typed into or read, not pressed.
 */
fun Modifier.sunken(shape: Shape, color: Color? = null): Modifier = composed {
    val p = LocalPaper.current
    val fill = color ?: p.sunk
    clip(shape).drawBehind {
        val outline = shape.createOutline(size, layoutDirection, this)
        drawOutline(outline, fill)
        val depth = 3.dp.toPx()
        clipPath(Path().apply { addOutline(outline) }) {
            drawRect(Brush.verticalGradient(listOf(Color.Black.copy(alpha = p.sink), Color.Transparent), endY = depth), size = Size(size.width, depth))
        }
    }
}

/**
 * The paper of the rail (#1858), a dark block in both themes: its words and icons are [Paper.railText], the space on
 * screen stands on [Paper.rail2], and a count's chip keeps its own colours. Whatever the rail
 * draws with [LocalPaper] (the logo, an icon) reads on it.
 */
fun Paper.onRail(): Paper = copy(
    text = railText, muted = railText, faint = railText,
    sunk = rail2, line = rail2, line2 = rail2, raise = rail, raise2 = rail2, fill = rail2, bg = rail, panel = rail, hi = railText.copy(alpha = 0.08f), dark = true,
)

/**
 * The surface the list stands on when the window is one rounded surface (#1858): the window's own, [Paper.panel]. Null
 * where the list stands on the page's [Paper.bg] (a phone, which has no window around it).
 */
val LocalGround = staticCompositionLocalOf<Color?> { null }

/** The ground a pane stands on: the window's [LocalGround] on a wide screen, the page's [Paper.bg] on a phone (#1858). */
@Composable fun paneGround(p: Paper = LocalPaper.current): Color = LocalGround.current ?: p.bg

/** A secondary button (#723): filled, not ringed. The same parameters as Material's OutlinedButton, whose place it takes. */
@Composable
fun SecondaryButton(
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    shape: Shape = ButtonDefaults.outlinedShape,
    contentPadding: PaddingValues = ButtonDefaults.ContentPadding,
    content: @Composable RowScope.() -> Unit,
) {
    val p = LocalPaper.current
    Button(
        onClick, modifier, enabled, shape,
        colors = ButtonDefaults.buttonColors(containerColor = p.fill, contentColor = p.text, disabledContainerColor = p.fill.copy(alpha = 0.5f), disabledContentColor = p.faint),
        elevation = null, contentPadding = contentPadding, content = content,
    )
}

/**
 * A text field (#723): a surface of its own with no border at rest; the line shows only while it has the focus. On a board
 * moved by a long press it keeps its own long press (select, paste): the tile is not picked up there ([keepsLongPress]).
 */
@Composable
fun Field(
    value: String,
    onValueChange: (String) -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    readOnly: Boolean = false,
    textStyle: TextStyle = LocalTextStyle.current,
    label: @Composable (() -> Unit)? = null,
    placeholder: @Composable (() -> Unit)? = null,
    leadingIcon: @Composable (() -> Unit)? = null,
    trailingIcon: @Composable (() -> Unit)? = null,
    supportingText: @Composable (() -> Unit)? = null,
    isError: Boolean = false,
    visualTransformation: VisualTransformation = VisualTransformation.None,
    keyboardOptions: KeyboardOptions = KeyboardOptions.Default,
    keyboardActions: KeyboardActions = KeyboardActions.Default,
    singleLine: Boolean = false,
    maxLines: Int = if (singleLine) 1 else Int.MAX_VALUE,
    minLines: Int = 1,
    shape: Shape = Radius.card,
) {
    val p = LocalPaper.current
    OutlinedTextField(
        value, onValueChange, modifier.keepsLongPress(), enabled, readOnly, textStyle, label, placeholder, leadingIcon, trailingIcon,
        supportingText = supportingText, isError = isError, visualTransformation = visualTransformation,
        keyboardOptions = keyboardOptions, keyboardActions = keyboardActions, singleLine = singleLine,
        maxLines = maxLines, minLines = minLines, shape = shape,
        colors = OutlinedTextFieldDefaults.colors(
            focusedContainerColor = p.raise2, unfocusedContainerColor = p.raise2, disabledContainerColor = p.raise2, errorContainerColor = p.raise2,
            focusedBorderColor = p.muted, unfocusedBorderColor = Color.Transparent, disabledBorderColor = Color.Transparent,
        ),
    )
}

/**
 * botdot's motion (#496), the same values as the web page's --t1/--t2/--t3/--out/--in: three durations and two curves.
 * An enter takes [Out]; an exit takes [In] and is one step shorter. Only place and alpha move, nothing waits for a
 * movement before it takes a tap, and with the system's "Remove animations" Compose skips them all.
 */
object Motion {
    const val FAST = 120
    const val BASE = 200
    const val SLOW = 260
    val Out: Easing = CubicBezierEasing(0.2f, 0.8f, 0.2f, 1f)
    val In: Easing = CubicBezierEasing(0.4f, 0f, 1f, 1f)

    fun <T> enter(ms: Int = BASE) = tween<T>(ms, easing = Out)
    fun <T> exit(ms: Int = FAST) = tween<T>(ms, easing = In)

    /** A fold opening: its height and then its words. */
    val unfold: EnterTransition = expandVertically(enter()) + fadeIn(enter())
    val fold: ExitTransition = shrinkVertically(exit(BASE)) + fadeOut(exit())

    /** A panel from the right (the settings panel, the viewer): an eighth of its width, and in. */
    val panelIn: EnterTransition = slideInHorizontally(enter()) { it / 8 } + fadeIn(enter())
    val panelOut: ExitTransition = fadeOut(exit())
}

/** [content] shown while [open], opening and closing as a fold does ([Motion.unfold]). */
@Composable
fun Unfold(open: Boolean, modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    AnimatedVisibility(open, modifier, enter = Motion.unfold, exit = Motion.fold) { content() }
}
