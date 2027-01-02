package dev.botdot.app.ui

import dev.botdot.app.data.AiNotice
import dev.botdot.app.data.ClaudeHeld
import dev.botdot.app.data.HeldLines
import dev.botdot.app.data.without
import dev.botdot.app.data.chatClock
import dev.botdot.app.data.withFailed
import dev.botdot.app.data.waitsUntil
import dev.botdot.app.data.messageKey
import dev.botdot.app.data.boxStops
import dev.botdot.app.data.SentMessage
import dev.botdot.app.data.STEERING
import dev.botdot.app.data.STILL_UPLOADING
import dev.botdot.app.data.Outbox
import dev.botdot.app.data.upload
import dev.botdot.app.data.describe
import dev.botdot.app.data.locale
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import android.content.Context
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.HorizontalDivider
import androidx.compose.foundation.layout.Arrangement
import dev.botdot.app.answerview.copyText
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.wrapContentHeight
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.outlined.Reply
import androidx.compose.material.icons.filled.ArrowUpward
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Stop
import androidx.compose.material.icons.filled.Mic
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.foundation.Canvas
import dev.botdot.app.data.OpeningLine
import kotlin.math.PI
import kotlin.math.cos
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.botdot.app.data.Api
import dev.botdot.app.data.Attachment
import dev.botdot.app.data.FileMentions
import dev.botdot.app.data.Mentions
import dev.botdot.app.data.Quote
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import dev.botdot.app.data.Unread
import dev.botdot.app.BotDotApp
import androidx.activity.compose.LocalActivity
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.rememberUpdatedState
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import kotlinx.coroutines.ensureActive
import androidx.compose.foundation.gestures.scrollBy
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.runtime.snapshotFlow
import dev.botdot.app.data.I18n
import dev.botdot.app.data.tr
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.Dispatchers
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import kotlinx.serialization.json.JsonElement

// ---------- small things ----------

fun parseColor(hex: String?, fallback: Color): Color =
    runCatching { Color(android.graphics.Color.parseColor(hex)) }.getOrDefault(fallback)

@Composable
fun BackButton(onClick: () -> Unit) {
    IconButton(onClick = onClick) { Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = tr("Back")) }
}

/** A round icon button: the icon alone, no fill and no ring, as on the web page (#1192); [dot]: something there waits for you. */
@Composable
fun RoundButton(label: String, modifier: Modifier = Modifier, size: Dp = 40.dp, dot: Boolean = false, onClick: () -> Unit, content: @Composable () -> Unit) {
    val p = LocalPaper.current
    Box(
        modifier.size(size).clip(CircleShape)
            .clickable(onClickLabel = label, role = Role.Button, onClick = onClick).semantics { contentDescription = label },
        contentAlignment = Alignment.Center,
    ) {
        content()
        if (dot) Box(Modifier.align(Alignment.TopEnd).padding(Space.s8).size(7.dp).clip(CircleShape).background(p.warn))
    }
}

@Composable
fun RoundButton(icon: ImageVector, label: String, modifier: Modifier = Modifier, size: Dp = 40.dp, dot: Boolean = false, onClick: () -> Unit) =
    RoundButton(label, modifier, size, dot, onClick) { Icon(icon, contentDescription = null, tint = LocalPaper.current.text, modifier = Modifier.size(20.dp)) }

/**
 * A count beside a row (#1858): a small sunken chip, as the web page's `.count`, in [Paper.chip] with [Paper.muted] digits.
 * [hot]: something waits for the owner, so the chip is the strong dot colour ([Paper.dotText], whose words pass 4.5:1)
 * and is not sunken. Nothing for a count of 0.
 */
@Composable
fun CountChip(n: Int, modifier: Modifier = Modifier, hot: Boolean = false) {
    val p = LocalPaper.current
    if (n <= 0) return
    Box(
        modifier.defaultMinSize(minWidth = 24.dp, minHeight = 24.dp).testTag(if (hot) COUNT_HOT else COUNT_CHIP)
            .then(if (hot) Modifier.clip(Radius.pill).background(p.dotText) else Modifier.sunken(Radius.pill, p.chip))
            .padding(horizontal = Space.s8),
        contentAlignment = Alignment.Center,
    ) {
        Text(if (n > 99) "99+" else n.toString(), color = if (hot) p.inkText else p.muted, fontSize = Type.s12, fontWeight = if (hot) FontWeight.SemiBold else FontWeight.Normal, maxLines = 1)
    }
}

/** The tags of a count's chip and of the strong one (the tests of the counts). */
const val COUNT_CHIP = "count-chip"
const val COUNT_HOT = "count-hot"

/** On a wide screen, where the list stands beside the chat: hides or shows the list. On a phone: null (there's Back). */
val LocalListToggle = compositionLocalOf<(() -> Unit)?> { null }

/**
 * The top of a chat, floating over its messages: the list's button (Back on a phone), whose chat it is (a tap opens
 * its settings), and its own buttons. [picture]: what stands in the head's place (a group's members). [nameLabel]:
 * what a screen reader says the name opens. [beside]: what stands right of the name and is no part of it (the small
 * plus of a bot's chat): a long name is cut, and it stays.
 */
@Composable
fun ChatBar(color: String?, state: String, name: String, onName: () -> Unit, onBack: () -> Unit, outfit: JsonElement? = null, nameLabel: String = tr("Its settings"), picture: (@Composable () -> Unit)? = null, beside: (@Composable () -> Unit)? = null, actions: @Composable () -> Unit = {}) {
    val p = LocalPaper.current
    val toggle = LocalListToggle.current
    Row(
        Modifier.fillMaxWidth().background(Brush.verticalGradient(listOf(p.bg, p.bg.copy(alpha = 0.85f), p.bg.copy(alpha = 0f))))
            .statusBarsPadding().padding(start = Space.s12, end = Space.s12, top = Space.s8, bottom = Space.s12),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Space.s8),
    ) {
        if (toggle == null) RoundButton(Icons.AutoMirrored.Filled.ArrowBack, tr("Back"), onClick = onBack)
        else RoundButton(tr("Show or hide the list"), onClick = toggle) {
            // A window with its left side filled: the list.
            androidx.compose.foundation.Canvas(Modifier.size(width = 18.dp, height = 15.dp)) {
                val line = 1.6.dp.toPx()
                val corner = androidx.compose.ui.geometry.CornerRadius(3.dp.toPx())
                drawRoundRect(p.text, cornerRadius = corner, style = androidx.compose.ui.graphics.drawscope.Stroke(line))
                val gap = line + 1.5.dp.toPx()
                drawRoundRect(p.text, androidx.compose.ui.geometry.Offset(gap, gap), androidx.compose.ui.geometry.Size(this.size.width * 0.3f, this.size.height - 2 * gap), androidx.compose.ui.geometry.CornerRadius(1.dp.toPx()))
            }
        }
        Row(Modifier.weight(1f), verticalAlignment = Alignment.CenterVertically) {
            Row(
                Modifier.weight(1f, fill = false).heightIn(min = 48.dp).clip(Radius.pill)
                    .clickable(onClick = onName).semantics { contentDescription = nameLabel }.padding(start = Space.s4, end = Space.s12),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                if (picture != null) picture() else BotFigure(color, state, 32, outfit)
                Spacer(Modifier.size(6.dp))
                Text(name, color = p.text, fontSize = Type.s16, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            beside?.invoke()
        }
        actions()
    }
}

private val TIME = DateTimeFormatter.ofPattern("HH:mm")
private val DAY get() = DateTimeFormatter.ofPattern(I18n.shortDay, I18n.locale) // the language's own (ADR 280)

/** A time as a message shows it: "13:52" today, "5 Oct, 13:52" another day; "" for none. The same function iOS draws with ([chatClock]). */
fun shortTime(iso: String?): String = chatClock(iso)

/** When a chat last had something, as short as the list needs it: the time today, then the day, then the date. */
fun listTime(iso: String?): String {
    if (iso.isNullOrBlank()) return ""
    return runCatching {
        val t = Instant.parse(iso).atZone(ZoneId.systemDefault())
        val days = java.time.temporal.ChronoUnit.DAYS.between(t.toLocalDate(), java.time.LocalDate.now())
        when {
            days <= 0L -> t.format(TIME)
            days == 1L -> tr("Yesterday")
            days < 7L -> t.dayOfWeek.getDisplayName(java.time.format.TextStyle.FULL, I18n.locale)
            else -> t.format(DAY)
        }
    }.getOrDefault("")
}

fun fileIcon(name: String) = when (name.substringAfterLast('.', "").lowercase()) {
    "xlsx", "xls", "xlsm", "csv", "ods", "tsv" -> "📊"
    "pdf" -> "📕"
    "docx", "doc", "odt", "md", "txt" -> "📝"
    "pptx", "odp" -> "📽"
    "png", "jpg", "jpeg", "gif", "webp", "heic" -> "🖼"
    "json" -> "🧾"
    else -> "📄"
}

fun fmtSize(n: Long): String = when {
    n >= 1_048_576 -> "%.1f MB".format(n / 1_048_576.0)
    n >= 1024 -> "${n / 1024} KB"
    else -> "$n B"
}

@Composable
fun FileChip(name: String, note: String? = null, onDark: Boolean = false, onCard: Boolean = false, onRemove: (() -> Unit)? = null) {
    val p = LocalPaper.current
    val fg = if (onDark) p.inkText else p.text
    Row(
        Modifier.clip(Radius.pill)
            .background(if (onDark) p.inkText.copy(alpha = 0.14f) else if (onCard) p.fill else p.raise2)
            .padding(start = Space.s12, end = if (onRemove != null) Space.s4 else Space.s12, top = Space.s4, bottom = Space.s4),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text("${fileIcon(name)} ", fontSize = Type.s14)
        Text(name, color = fg, fontSize = Type.s12, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.widthIn(max = 180.dp))
        if (note != null) Text("  $note", color = p.faint, fontSize = Type.s12)
        if (onRemove != null) IconButton(onClick = onRemove, modifier = Modifier.size(26.dp)) {
            Icon(Icons.Filled.Close, contentDescription = tr("Remove"), modifier = Modifier.size(14.dp), tint = p.faint)
        }
    }
}

/**
 * Where a file the owner sent in a Chief chat or a group opens (#268): its address in the viewer, null for one botdot
 * doesn't serve or from a server without `chat-attachments` ([DocumentView.ownChiefFile], [DocumentView.ownGroupFile]).
 * Those chats give it to their bubbles.
 */
val LocalOwnFiles = compositionLocalOf<((Attachment) -> String?)?> { null }

/**
 * Files you attached to a message. A tap opens one in the viewer: in a bot's chat from its folder (#251,
 * [LocalPathActions]), in a Chief chat or a group from botdot's copy (#268, [LocalOwnFiles]).
 */
@Composable
fun FilesRow(files: List<Attachment>, onDark: Boolean) {
    val paths = LocalPathActions.current
    val own = LocalOwnFiles.current
    Row(Modifier.horizontalScroll(rememberScrollState()).padding(top = Space.s8), horizontalArrangement = Arrangement.spacedBy(Space.s4)) {
        files.forEach { f ->
            val src = if (paths == null && f.file.isNotBlank()) own?.invoke(f) else null
            when {
                paths != null && f.file.isNotBlank() -> Box(Modifier.clip(Radius.pill).clickable { paths.open(f.file, f.name) }) { FileChip(f.name, onDark = onDark) }
                src != null -> Box(Modifier.clip(Radius.pill).clickable { DocViewer.open = DocViewer.Request(src, f.name) }) { FileChip(f.name, onDark = onDark) }
                else -> FileChip(f.name, onDark = onDark)
            }
        }
    }
}

/** Opens a bot's file (a run's, "<runId>/<name>"): [open] it, [opening] the one on its way to the phone's own app. */
class RunFileOpener(val open: (Attachment) -> Unit, val opening: String?)

/** From a server with the viewer (#251), a tap opens the file in it; else in the phone's own app, as before. */
@Composable
fun rememberRunFileOpener(): RunFileOpener {
    val context = LocalContext.current
    val app = dev.botdot.app.BotDotApp.of(context)
    val scope = rememberCoroutineScope()
    var opening by remember { mutableStateOf<String?>(null) }
    val server by app.store.version.value.collectAsState()
    val viewer = dev.botdot.app.data.DocumentView.shows(server?.features)
    val from = LocalPathActions.current?.from.orEmpty()
    val open = { f: Attachment ->
        if (viewer) DocViewer.open = DocViewer.Request(dev.botdot.app.data.DocumentView.runFile(f.file), f.name, from)
        else app.api.value?.let { api ->
            opening = f.file
            scope.launch {
                runCatching { dev.botdot.app.data.BotFiles.open(context, api, f.file, f.name) }
                    .onFailure { android.widget.Toast.makeText(context, it.message ?: tr("Couldn't open {name}", "name" to f.name), android.widget.Toast.LENGTH_LONG).show() }
                opening = null
            }
        }
        Unit
    }
    return RunFileOpener(open, opening)
}

/** Files a bot attached to its reply: a tap opens one in the phone's own app for it. Pictures show as themselves. */
@Composable
fun BotFilesRow(files: List<Attachment>?, top: androidx.compose.ui.unit.Dp = 8.dp) {
    if (files.isNullOrEmpty()) return
    val opener = rememberRunFileOpener()
    val (open, opening) = opener.open to opener.opening
    val (images, others) = files.partition { isImage(it.name) }
    Column(Modifier.padding(top = top), verticalArrangement = Arrangement.spacedBy(Space.s8)) {
        images.forEach { f -> BotImage(f, onClick = { if (opening == null) open(f) }) }
        if (others.isNotEmpty()) androidx.compose.foundation.layout.FlowRow(horizontalArrangement = Arrangement.spacedBy(Space.s4), verticalArrangement = Arrangement.spacedBy(Space.s4)) {
            others.forEach { f ->
                Box(Modifier.clip(Radius.pill).clickable(enabled = opening == null) { open(f) }) {
                    FileChip(f.name, note = if (opening == f.file) tr("opening…") else null)
                }
            }
        }
    }
}

/** The pages a run saved (#346): a chip each under its reply, which opens the page in the viewer. Only from a server with `pages`; the Chief's (#384) only with `chief-pages`. [name]: whose page, when the chat does not say it. */
@Composable
fun PageChips(botId: String, pages: List<dev.botdot.app.data.PageRef>, name: String? = null) {
    if (pages.isEmpty()) return
    val p = LocalPaper.current
    val app = dev.botdot.app.BotDotApp.of(LocalContext.current)
    val server by app.store.version.value.collectAsState()
    val shown = dev.botdot.app.data.Pages.chips(botId, pages, server?.features)
    if (shown.isEmpty()) return
    val from = name ?: LocalPathActions.current?.from.orEmpty()
    Column(Modifier.padding(top = Space.s8), verticalArrangement = Arrangement.spacedBy(Space.s8)) {
        shown.forEach { page ->
            Row(Modifier.widthIn(max = 320.dp).raised(Radius.card)
                .clickable { DocViewer.open = DocViewer.page(botId, page, from) }.padding(horizontal = Space.s12, vertical = Space.s8),
                verticalAlignment = Alignment.CenterVertically) {
                Text("📄", fontSize = Type.s16)
                Column(Modifier.padding(start = Space.s12)) {
                    Text(page.title, color = p.text, fontWeight = androidx.compose.ui.text.font.FontWeight.SemiBold, fontSize = Type.s14, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Text(tr("Page"), color = p.faint, fontSize = Type.s12)
                }
            }
        }
    }
}

/**
 * The Reconnect cards under the reply of a job's run (#431): an app it found signed out, and a button that connects it
 * as the Connectors screen does. An app that has a missing app's card of the bot ([botId]) waiting is connected from
 * that card, so the run draws no second one.
 */
@Composable
fun ReconnectCards(all: List<dev.botdot.app.data.ReconnectCard>, botId: String? = null) {
    if (all.isEmpty()) return
    val p = LocalPaper.current
    val context = LocalContext.current
    val app = BotDotApp.of(context)
    val needs by app.store.needs.value.collectAsState()
    val cards = all.filter { !dev.botdot.app.data.hasConnectCard(needs?.asks.orEmpty(), botId, it.app) }
    if (cards.isEmpty()) return
    val api by app.api.collectAsState()
    val scope = rememberCoroutineScope()
    Column(Modifier.padding(top = Space.s8), verticalArrangement = Arrangement.spacedBy(Space.s8)) {
        cards.forEach { card ->
            var step by remember(card.app) { mutableStateOf(dev.botdot.app.data.ReconnectStep.Ready) }
            var problem by remember(card.app) { mutableStateOf<String?>(null) }
            Column(Modifier.widthIn(max = 320.dp).raised(Radius.card)
                .padding(start = Space.s12, end = Space.s4, top = Space.s4, bottom = Space.s4)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(androidx.compose.ui.text.buildAnnotatedString {
                        withStyle(SpanStyle(fontWeight = FontWeight.SemiBold)) { append(card.label) }
                        append(" " + tr("is signed out"))
                    }, color = p.text, fontSize = Type.s14, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
                    androidx.compose.material3.TextButton(enabled = step != dev.botdot.app.data.ReconnectStep.Opening, onClick = {
                        step = dev.botdot.app.data.ReconnectStep.Opening
                        problem = null
                        scope.launch {
                            runCatching { (api ?: error(tr("Not connected to botdot"))).connectApp(card.app) }.onSuccess { link ->
                                step = dev.botdot.app.data.ReconnectStep.Ready
                                link.redirectUrl?.takeIf { !link.noAuth }?.let { context.startActivity(android.content.Intent(android.content.Intent.ACTION_VIEW, Uri.parse(it))) }
                            }.onFailure {
                                step = dev.botdot.app.data.ReconnectStep.Failed
                                problem = it.message ?: tr("Couldn't connect {name}.", "name" to card.label)
                            }
                        }
                    }) { Text(step.button, color = p.okText) }
                }
                problem?.let { Text(it, color = p.err, fontSize = Type.s14, modifier = Modifier.padding(end = Space.s8, bottom = Space.s8)) }
            }
        }
    }
}

private fun isImage(name: String) = name.substringAfterLast('.', "").lowercase() in setOf("png", "jpg", "jpeg", "gif", "webp")

/** A picture a bot sent (a QR code to scan…), shown in the chat; a tap opens it full size. */
@Composable
private fun BotImage(f: Attachment, onClick: () -> Unit) {
    val p = LocalPaper.current
    val app = dev.botdot.app.BotDotApp.of(LocalContext.current)
    val api by app.api.collectAsState()
    val url = api?.url("/files/" + f.file.split('/').joinToString("/") { Api.enc(it) }) ?: return FileChip(f.name, note = tr("loading…"))
    var shown by remember(url) { mutableStateOf(false) }
    val shape = Radius.small
    Box {
        // Decoded at the size it's shown (not the photo's own), and kept in memory and on disk (see BotDotApp).
        coil3.compose.AsyncImage(
            model = url, contentDescription = f.name,
            onState = { shown = it is coil3.compose.AsyncImagePainter.State.Success },
            modifier = Modifier.widthIn(max = 300.dp).heightIn(max = 360.dp).clip(shape)
                .then(if (shown) Modifier.background(Color.White).clickable(onClick = onClick) else Modifier),
            contentScale = androidx.compose.ui.layout.ContentScale.Fit,
        )
        if (!shown) FileChip(f.name, note = tr("loading…"))
    }
}

// ---------- new replies ----------

/** A bot's new replies in the list: one dot each, at most three, in its colour. Nothing when nothing is new; never a number. */
@Composable
fun UnreadDots(unread: Int, color: String?, modifier: Modifier = Modifier) {
    val shown = Unread.dots(unread)
    if (shown == 0) return
    val c = parseColor(color, LocalPaper.current.faint)
    Row(modifier.semantics(mergeDescendants = true) { contentDescription = if (shown == 1) tr("New reply") else tr("New replies") }, horizontalArrangement = Arrangement.spacedBy(Space.s4)) {
        repeat(shown) { Box(Modifier.size(7.dp).clip(CircleShape).background(c)) }
    }
}

/** The line at the first new reply of a chat: thin, in the bot's colour, with "New" in the middle. */
@Composable
fun NewLine(color: String?) {
    val c = parseColor(color, LocalPaper.current.faint)
    Row(Modifier.fillMaxWidth().padding(vertical = Space.s4), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Space.s12)) {
        Box(Modifier.weight(1f).height(1.dp).background(c.copy(alpha = 0.45f)))
        Text(tr("New|messages"), color = c, fontSize = Type.s12, fontWeight = FontWeight.SemiBold)
        Box(Modifier.weight(1f).height(1.dp).background(c.copy(alpha = 0.45f)))
    }
}

/**
 * A working bot's opening line under its chat: a dot in the bot's colour that pulses (it holds still with animations
 * off), what it said it is about to do, and the app's ellipsis. It is never a message. [working]: a bot's chat while
 * the bot works, where this line is all there is of the run and says "Working…" until the bot says its own.
 * Nothing without a line otherwise. [waiting]: its run waits for the owner's OK: the line says so in the opening
 * line's place, and the dot holds still, since nothing moves until the owner answers.
 */
@Composable
fun StatusLine(line: String?, color: String?, working: Boolean = false, waiting: Boolean = false) =
    StatusLine(OpeningLine.status(line, working, waiting), color, still = waiting)

/**
 * The working line with its words already chosen ([OpeningLine.botLine], [OpeningLine.chiefLine]); nothing when
 * they are empty. [still]: the dot holds still. [onStop]: the word Stop at the end of the line, which ends what the
 * line is about. It is a button of its own, 48 dp high to the touch, beside the line's words and not one of them:
 * TalkBack reads the line as it changes, and Stop when the owner goes to it. [stopWord]: what that button reads
 * ("Stop all" under a group's last working line). [room]: the line is as high without Stop as with it: Stop comes
 * to it in a moment (a message is on its way), and nothing above it moves then.
 */
@Composable
fun StatusLine(text: String, color: String?, still: Boolean = false, onStop: (() -> Unit)? = null, stopWord: String = tr("Stop"), room: Boolean = false, onStopOne: (() -> Unit)? = null, stopOneLabel: String = "") {
    if (text.isEmpty()) return
    val p = LocalPaper.current
    val c = parseColor(color, p.faint)
    val clock = movingClock(!still)
    // With Stop the row is as high as its touch target, which then stands for the line's own space above and below.
    Row(Modifier.fillMaxWidth().padding(start = Space.s4).then(if (onStop != null || onStopOne != null) Modifier else if (room) Modifier.heightIn(min = 48.dp) else Modifier.padding(top = Space.s8, bottom = Space.s4)), verticalAlignment = Alignment.CenterVertically) {
        Row(Modifier.weight(1f, fill = false).semantics(mergeDescendants = true) { liveRegion = LiveRegionMode.Polite },
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Space.s8)) {
            Canvas(Modifier.size(7.dp)) {
                // As the web page's: down to a quarter and back, every 1.2 seconds.
                val a = clock?.let { 0.625f + 0.375f * cos(2 * PI * (it.ms.longValue % 1200L) / 1200.0).toFloat() } ?: 1f
                drawCircle(c.copy(alpha = a))
            }
            Text(text, color = p.muted, fontSize = Type.s14, lineHeight = Type.line20)
        }
        if (onStopOne != null) {
            // Stop for this line's run alone (a group with several members at work): a small square, 48 dp to the touch.
            Box(Modifier.size(48.dp).clip(Radius.small).clickable(role = Role.Button, onClickLabel = stopOneLabel, onClick = onStopOne), contentAlignment = Alignment.Center) {
                Icon(Icons.Filled.Stop, contentDescription = null, tint = p.faint, modifier = Modifier.size(16.dp))
            }
        }
        if (onStop != null) WordButton(stopWord, p.faint, onStop)
    }
}

/** A small word that is a button ("Stop", "Take back"): 48 dp high and at least as wide to the touch, read out as a button. */
@Composable
fun WordButton(word: String, color: Color, onClick: () -> Unit) {
    Box(Modifier.heightIn(min = 48.dp).widthIn(min = 48.dp).clip(Radius.small).clickable(role = Role.Button, onClick = onClick).padding(horizontal = Space.s12),
        contentAlignment = Alignment.Center) {
        Text(word, color = color, fontSize = Type.s12)
    }
}

internal val LocalReplyRuns = androidx.compose.runtime.compositionLocalOf<List<dev.botdot.app.data.Run>> { emptyList() }

/**
 * A message of the owner that waits its turn, at the end of its chat: their bubble at half strength, and under it
 * what it waits for and "Take back", which puts it in the message box again. [who]: the bot's name, or "the Chief".
 */
@Composable
fun WaitingMessage(q: dev.botdot.app.data.Queued, who: String, onSteer: (() -> Unit)? = null, onTakeBack: () -> Unit) {
    // Steered (ADR 040): "Steering…" until the run read it, and Take back alone; else "Steer" beside Take back, where the server has it.
    val steering = onSteer != null && q.steering
    WaitingMessage(q.text, q.attachments, if (steering) STEERING else waitsUntil(who), onSteer.takeUnless { steering }, about = q.card, reply = Quote.reply(q.replyTo, LocalReplyRuns.current), onTakeBack = onTakeBack)
}

/**
 * The owner's message from Send until the botdot server answered ([SentMessage]): their bubble at half strength, as
 * one that waits, with its files, and nothing under it. [above]: it stands above the working line, where its run
 * will draw it, and keeps a chat row's distance from that line. [modifier]: its arrival on Send ([arrives]).
 */
@Composable
fun SentBubble(m: SentMessage, above: Boolean, modifier: Modifier = Modifier) {
    Box(modifier.fillMaxWidth().padding(top = if (above) 0.dp else Space.s8, bottom = if (above) Space.s12 else 0.dp).alpha(0.5f)) { MyBubble(m.text, m.attachments, about = m.card, reply = Quote.reply(m.replyTo, LocalReplyRuns.current)) }
}

/** A waiting message with its words given: [waits] says what it waits for (in a group: for which members). */
@Composable
fun WaitingMessage(text: String, attachments: List<Attachment>, waits: String, onSteer: (() -> Unit)? = null, about: dev.botdot.app.data.TileRef? = null, reply: Quote.Ref? = null, onTakeBack: () -> Unit) {
    val p = LocalPaper.current
    Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.End) {
        Box(Modifier.alpha(0.5f)) { MyBubble(text, attachments, about = about, reply = reply) }
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(waits, color = p.faint, fontSize = Type.s12)
            if (onSteer != null) WordButton(tr("Steer"), p.muted, onSteer)
            WordButton(tr("Take back"), p.muted, onTakeBack)
        }
    }
}

/** The owner's messages that wait in a chat, oldest first, under its working line. [onSteer]: "Steer" under each (ADR 040), or none. */
@Composable
fun WaitingMessages(queued: List<dev.botdot.app.data.Queued>, who: String, onSteer: ((dev.botdot.app.data.Queued) -> Unit)? = null, onTakeBack: (dev.botdot.app.data.Queued) -> Unit) {
    if (queued.isEmpty()) return
    Column(Modifier.fillMaxWidth().padding(top = Space.s8), verticalArrangement = Arrangement.spacedBy(Space.s4)) {
        queued.forEach { q -> androidx.compose.runtime.key(q.id) { WaitingMessage(q, who, onSteer?.let { steer -> { steer(q) } }) { onTakeBack(q) } } }
    }
}

/**
 * A message of the owner that a run read while it worked (ADR 040): their bubble, after the run's request, and under
 * it [foot], "Steered" with when it was sent. No buttons: it is part of that run.
 */
@Composable
fun SteeredMessage(text: String, attachments: List<dev.botdot.app.data.Attachment>, foot: String) {
    val p = LocalPaper.current
    Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.End) {
        MyBubble(text, attachments)
        Text(foot, color = p.faint, fontSize = Type.s12, modifier = Modifier.padding(top = Space.s4, end = Space.s8))
    }
}

/** The standing line above the message box while Claude is signed out; its end leads to where the owner signs in. */
val SIGNED_OUT: String get() = HeldLines.signedOutText

/**
 * What a chat's screen does about new replies (ADR 005). Each time the screen is in front (its lifecycle resumed,
 * asked of the lifecycle itself, not of a redraw), [arrive] places the "New" line from what the server says is new,
 * then the chat is reported as on screen, which reads it everywhere, then [toNew] scrolls to a line that was placed.
 * When the screen goes, the report stops and [leave] takes the line away, unless the phone only turned.
 * [chat]: "bot:<id>", "chief:<chatId>", or null while there is no chat yet. [unread]: its new replies as the app
 * knows them: a list fetched before the report can put them back on the chat being read, and then it is said again.
 * Nothing happens against a botdot server that keeps no read positions.
 */
@Composable
fun NewReplies(app: BotDotApp, chat: String?, unread: Int, arrive: suspend () -> Boolean, leave: () -> Unit, toNew: suspend () -> Unit) {
    // Under the settings panel the chat is not on screen: as when the settings were a screen of their own.
    @Suppress("NAME_SHADOWING") val chat = chat.takeIf { !LocalChatCovered.current }
    val on by app.reading.on.collectAsState()
    val owner = LocalLifecycleOwner.current
    val host = LocalActivity.current
    val doArrive by rememberUpdatedState(arrive)
    val doLeave by rememberUpdatedState(leave)
    val doToNew by rememberUpdatedState(toNew)
    LaunchedEffect(chat, on, owner) {
        if (chat == null || !on) return@LaunchedEffect
        owner.lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) {
            val placed = doArrive()
            ensureActive() // left or paused while botdot was asked: not on screen any more
            app.reading.show(chat)
            if (placed) doToNew()
        }
    }
    LaunchedEffect(chat, unread) { if (chat != null && unread > 0) app.reading.again(chat) }
    DisposableEffect(chat) {
        onDispose {
            if (chat != null) app.reading.hide(chat)
            if (host?.isChangingConfigurations != true) doLeave() // the phone only turned: the chat is still open
        }
    }
}

/**
 * Scrolls a chat (newest at the bottom) so that an item starts at the top of what is visible: the exchange that
 * holds the "New" line, however long its reply is. Near the end of the chat it goes as far as the chat does.
 * [index]: where the item is, or null while the list has not laid out what the chat now holds (a reply that just
 * came in); it is asked until it says, for a moment at most.
 */
suspend fun LazyListState.showFromTop(index: () -> Int?) {
    val at = withTimeoutOrNull(2_000) { snapshotFlow(index).filterNotNull().first() } ?: return
    scrollToItem(at) // its end at the bottom
    val info = layoutInfo
    val item = info.visibleItemsInfo.firstOrNull { it.index == at } ?: return
    val room = info.viewportSize.height - info.beforeContentPadding - info.afterContentPadding
    scrollBy((item.size - room).toFloat())
}

// ---------- bubbles ----------

@Composable
fun MyBubble(text: String, files: List<Attachment>? = null, quote: String? = null, onQuote: (() -> Unit)? = null, about: dev.botdot.app.data.TileRef? = null, reply: Quote.Ref? = null) {
    val p = LocalPaper.current
    Column(Modifier.fillMaxWidth().padding(start = Space.s48), horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(Space.s4)) {
    val parts = remember(text) { Quote.split(text) }
    // The question this answers (AnswerQuote): one quiet line over the bubble, a tap goes to the reply that asked.
    if (reply != null) ReferenceRow(reply.source, reply.text, jump = onQuote)
    else if (quote != null) AnswerQuoteLine(quote, onQuote)
    // The board tile it was about (ADR 276), small above it.
    CardAbout(about)
    parts.refs.forEach { ReferenceRow(it.source, it.text) }
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
        Column(
            Modifier.clip(Radius.mine).holdToCopy(text).background(p.ink).padding(horizontal = Space.s16, vertical = Space.s12),
        ) {
            val mentions = LocalMentions.current
            val shown = remember(parts.text, mentions, p.mention) { withMentions(parts.text, mentions, p.mention) }
            // Selectable, with Quote in its menu (QuoteUi.kt), as a bot's reply is.
            if (parts.text.isNotBlank()) QuotableSelection(source = tr("You")) {
                Text(SearchMarks.mark(linkedChatText(shown, p.inkText)), color = p.inkText, style = MaterialTheme.typography.bodyLarge, inlineContent = figureInlines(shown) + fileInlines(shown))
            }
            if (!files.isNullOrEmpty()) FilesRow(files, onDark = true)
        }
    }
    }
}

/** One passage, reply or project reference. Only optional draft references have a remove button. */
@Composable
internal fun ReferenceRow(source: String, text: String, removeLabel: String? = null, jump: (() -> Unit)? = null, remove: (() -> Unit)? = null) {
    val p = LocalPaper.current
    var expanded by remember(source, text) { mutableStateOf(false) }
    Row(verticalAlignment = Alignment.Top) {
        Row(Modifier.weight(1f, fill = remove != null).clip(Radius.small).clickable(role = Role.Button, onClickLabel = if (jump != null) null else if (expanded) tr("Show less") else tr("Show more")) { if (jump != null) jump() else expanded = !expanded }
            .padding(vertical = Space.s8), horizontalArrangement = Arrangement.spacedBy(Space.s8)) {
            Icon(Icons.AutoMirrored.Outlined.Reply, null, tint = p.muted, modifier = Modifier.size(16.dp))
            Column {
                Text(source, color = p.text, fontSize = Type.s12, lineHeight = Type.line16, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(text, color = p.muted, fontSize = if (remove == null) Type.s12 else Type.s14, maxLines = if (expanded) Int.MAX_VALUE else 2, overflow = TextOverflow.Ellipsis)
            }
        }
        if (remove != null) Box(Modifier.size(48.dp).clip(CircleShape).clickable(role = Role.Button, onClick = remove), contentAlignment = Alignment.Center) {
            Icon(Icons.Filled.Close, removeLabel ?: tr("Remove {name} from this message", "name" to source), tint = p.muted, modifier = Modifier.size(16.dp))
        }
    }
}

/** A reply arrow and the question an owner's answer answers, two lines at most, muted; [onClick] goes to its reply. */
@Composable
private fun AnswerQuoteLine(text: String, onClick: (() -> Unit)?) {
    val p = LocalPaper.current
    Row(
        Modifier.clip(Radius.small).then(if (onClick != null) Modifier.clickable(onClickLabel = tr("Show the question"), onClick = onClick) else Modifier),
        horizontalArrangement = Arrangement.spacedBy(Space.s4), verticalAlignment = Alignment.Top,
    ) {
        Icon(Icons.AutoMirrored.Outlined.Reply, contentDescription = null, tint = p.muted, modifier = Modifier.padding(top = 2.dp).size(14.dp))
        Text(text, color = p.muted, fontSize = Type.s12, maxLines = 2, overflow = TextOverflow.Ellipsis)
    }
}

@Composable
fun Chip(text: String) {
    val p = LocalPaper.current
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
        Text(text, color = p.muted, fontSize = Type.s12,
            modifier = Modifier.clip(Radius.pill).background(p.sunk).padding(horizontal = Space.s12, vertical = Space.s4))
    }
}

/**
 * A reply: in a bubble, or [plain] as text on the page with no bubble (a bot's run, #636: its block's long press copies
 * it). A problem is always in its red bubble, so a failed reply looks failed.
 */
@Composable
fun TheirBubble(footer: String? = null, error: Boolean = false, copyText: String? = null, chips: List<Pair<CharSequence, (() -> Unit)?>> = emptyList(), footerEnd: (@Composable () -> Unit)? = null, wholeChips: Boolean = false, plain: Boolean = false, content: @Composable () -> Unit) {
    val p = LocalPaper.current
    Column(Modifier.fillMaxWidth().padding(end = if (plain && !error) 0.dp else Space.s32)) {
        if (plain && !error) Box(Modifier.padding(horizontal = Space.s4)) { content() }
        else Box(
            Modifier.then(if (error) Modifier.clip(Radius.theirs).background(p.errSoft) else Modifier.raised(Radius.theirs))
                .holdToCopy(copyText)
                .padding(horizontal = Space.s16, vertical = Space.s12),
        ) { content() }
        if (chips.isNotEmpty()) ActionChips(chips, wholeChips)
        // [footerEnd]: what sits on the time's line after it (👍 and 👎 under an unasked Chief message).
        if (footerEnd != null) Row(verticalAlignment = Alignment.CenterVertically) {
            if (!footer.isNullOrBlank()) Text(footer, color = p.faint, fontSize = Type.s12, modifier = Modifier.padding(start = Space.s8))
            footerEnd()
        } else if (!footer.isNullOrBlank()) Text(footer, color = p.faint, fontSize = Type.s12, modifier = Modifier.padding(start = Space.s8, top = Space.s4))
    }
}

/**
 * Small grey lines under a reply for what was done or learned ("🧠 Remembered: …"); a tap opens where it lives, and a
 * chip with nothing to open is no button. Words given with their own colours (what still waits for the owner's OK,
 * [chipText]) keep them. [whole]: each line is printed whole, on as many lines as it needs: what a run learned is
 * the botdot server's line, and the app cuts nothing of it. Otherwise a chip is one line of [CHIP_CHARS] at most.
 */
@OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class)
@Composable
fun ActionChips(chips: List<Pair<CharSequence, (() -> Unit)?>>, whole: Boolean = false) {
    val p = LocalPaper.current
    val shape = if (whole) Radius.card else Radius.pill
    androidx.compose.foundation.layout.FlowRow(Modifier.padding(top = Space.s8), horizontalArrangement = Arrangement.spacedBy(Space.s8), verticalArrangement = Arrangement.spacedBy(Space.s8)) {
        for ((text, onClick) in chips) {
            Text(chipShown(text, whole), color = p.muted, fontSize = Type.s12, maxLines = if (whole) Int.MAX_VALUE else 1, overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis,
                modifier = Modifier.clip(shape).background(p.sunk).then(if (onClick != null) Modifier.clickable(onClick = onClick) else Modifier)
                    .padding(horizontal = Space.s12, vertical = Space.s4))
        }
    }
}

/**
 * What a run that did not finish offers under what stopped it (web: failActionsHTML): Try again when the server says it may be
 * tried ([onRetry]), the Chief, who looks into what stopped it ([onFix]), and Details, where what Claude Code said stands
 * ([error]) and, when the run took steps, its steps open ([onSteps]).
 */
@OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class)
@Composable
fun FailActions(error: String?, onRetry: (() -> Unit)?, onFix: () -> Unit, onSteps: (() -> Unit)? = null) {
    val p = LocalPaper.current
    var details by remember { mutableStateOf(false) }
    Column(Modifier.padding(horizontal = Space.s4)) {
        androidx.compose.foundation.layout.FlowRow(Modifier.padding(top = Space.s8), horizontalArrangement = Arrangement.spacedBy(Space.s8), verticalArrangement = Arrangement.spacedBy(Space.s8)) {
            if (onRetry != null) Text(tr("Try again"), color = p.inkText, fontSize = Type.s14, modifier = Modifier.clip(Radius.pill).background(p.ink).clickable(onClick = onRetry).padding(horizontal = Space.s16, vertical = Space.s12))
            Text(tr("Ask the Chief to fix it"), color = p.text, fontSize = Type.s14, modifier = Modifier.clip(Radius.pill).background(p.fill).clickable(onClick = onFix).padding(horizontal = Space.s16, vertical = Space.s12))
            Text(tr("Details"), color = p.muted, fontSize = Type.s14, modifier = Modifier.clip(Radius.pill).clickable { details = !details; if (details) onSteps?.invoke() }.padding(horizontal = Space.s8, vertical = Space.s12))
        }
        if (details && !error.isNullOrBlank()) androidx.compose.foundation.text.selection.SelectionContainer {
            Text(error, color = p.muted, fontSize = Type.s12, fontFamily = androidx.compose.ui.text.font.FontFamily.Monospace, modifier = Modifier.padding(top = Space.s8))
        }
    }
}

/** The most a chip that is cut shows. */
internal const val CHIP_CHARS = dev.botdot.app.data.LearnedChips.CHARS

/** What a chip draws of its [text]: all of it when [whole], else its first [CHIP_CHARS], the last of them "…". */
internal fun chipShown(text: CharSequence, whole: Boolean): AnnotatedString =
    if (!whole && text.length > CHIP_CHARS) AnnotatedString.Builder().apply { append(text.subSequence(0, CHIP_CHARS - 1)); append("…") }.toAnnotatedString()
    else text as? AnnotatedString ?: AnnotatedString(text.toString())

/** What a chip says of something the Chief did, and after " · " what of it still waits for the owner's OK, the server's words. */
data class ChipWords(val text: String, val waits: String? = null, val after: String = "")

/** A Chief action's chip: its label, what still waits (`waits`), and "View live screen" where a tap opens the bot's screen. */
fun chipWords(a: dev.botdot.app.data.ChiefAction, screen: Boolean) = ChipWords(a.label, a.waits, if (screen) " · " + tr("View live screen") else "")

/** The chip's words as they are drawn: what waits in the warning colour [warn], the rest in the chip's own. */
fun chipText(w: ChipWords, warn: Color): AnnotatedString = AnnotatedString.Builder().apply {
    append(w.text)
    if (w.waits != null) {
        append(" · ")
        pushStyle(SpanStyle(color = warn)); append(w.waits); pop()
    }
    append(w.after)
}.toAnnotatedString()

/** Hold a message to copy all of it (its text as written). Taps still reach links inside it. */
@Composable
fun Modifier.holdToCopy(text: String?): Modifier {
    if (text.isNullOrBlank()) return this
    // A reply with an answer view is copied as its text: the view's `alt`, its tables as Markdown tables (ADR 264).
    val views = LocalAnswerViews.current
    val copied = if (views != null && text.contains("```ui")) views.copyText(text) else text
    val context = androidx.compose.ui.platform.LocalContext.current
    val haptics = androidx.compose.ui.platform.LocalHapticFeedback.current
    return this.pointerInput(copied) {
        detectTapGestures(onLongPress = {
            haptics.performHapticFeedback(androidx.compose.ui.hapticfeedback.HapticFeedbackType.LongPress)
            copyToClipboard(context, copied)
        })
    }
}

/** [text] to the system clipboard, with a "Copied" note where Android shows none of its own (before 13). */
fun copyToClipboard(context: android.content.Context, text: String) {
    context.getSystemService(android.content.ClipboardManager::class.java).setPrimaryClip(android.content.ClipData.newPlainText("botdot", text))
    if (android.os.Build.VERSION.SDK_INT < 33) android.widget.Toast.makeText(context, tr("Copied"), android.widget.Toast.LENGTH_SHORT).show()
}

/** The Chief's reply while it is written, against a botdot from before `message-waits`: there the working line says it ([StatusLine]). */
@Composable
fun Working(label: String, steps: List<String>) {
    val p = LocalPaper.current
    TheirBubble {
        Column(verticalArrangement = Arrangement.spacedBy(Space.s4)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                CircularProgressIndicator(Modifier.size(14.dp), strokeWidth = 2.dp, color = p.muted)
                Spacer(Modifier.size(8.dp))
                Text(label, color = p.muted, style = MaterialTheme.typography.bodyMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            steps.takeLast(4).dropLast(if (steps.isNotEmpty()) 1 else 0).forEach {
                Text("✓ $it", color = p.faint, fontSize = Type.s12, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
    }
}

// ---------- attachments in the message box ----------

/** Files attached in a message box: uploaded right away, sent with the message. */
class PendingFiles(private val scope: CoroutineScope, private val context: Context, val api: () -> Api?, private val target: () -> String, private val onFailed: (String) -> Unit) {
    data class Item(val key: Int, val name: String, val size: Long?, val status: String, val attachment: Attachment? = null, val error: String? = null, val waits: Uri? = null)

    val items = mutableStateListOf<Item>()
    private var nextKey = 0

    fun add(uris: List<Uri>) {
        val a = api() ?: return
        // Each file's name and size are a query of the app that has it (a cloud's, perhaps): off the main thread, in order.
        scope.launch { for (uri in uris.take(10 - items.size)) {
            val (name, size) = withContext(Dispatchers.IO) { a.describe(context.contentResolver, uri) }
            if (api() !== a) return@launch // the account changed while the provider described the file
            val item = Item(nextKey++, name, size, "uploading")
            items += item
            launch { upload(a, item, uri) }
        } }
    }

    /** Whether it went. One the AI notice held back keeps its address ([Item.waits]), for [again]. */
    private suspend fun upload(a: Api, item: Item, uri: Uri): Boolean {
        val done = runCatching { a.upload(context.contentResolver, uri, target()) }
        val e = done.exceptionOrNull()
        val idx = items.indexOfFirst { it.key == item.key } // it may have been removed meanwhile
        if (idx >= 0) items[idx] = item.copy(
            status = if (done.isSuccess) "ready" else "failed",
            attachment = done.getOrNull(),
            error = e?.message,
            waits = uri.takeIf { AiNotice.isRefusal(e) },
        )
        if (e != null) onFailed(if (e is SecurityException) tr("botdot can't open {name}: the app that shared it didn't allow it.", "name" to item.name) else "${item.name}: " + (e.message ?: tr("couldn't upload")))
        return done.isSuccess
    }

    /** Files the AI notice held back: the message does not go without them. */
    val waiting get() = items.any { it.waits != null }
    /** Uploads those now, which shows the notice again until it is accepted; [then] once all of them went. */
    fun again(then: () -> Unit) {
        val a = api() ?: return
        val going = items.filter { it.waits != null }
        for (item in going) items[items.indexOf(item)] = item.copy(status = "uploading", error = null, waits = null)
        scope.launch {
            if (going.map { async { upload(a, it.copy(error = null, waits = null), it.waits!!) } }.awaitAll().all { it }) then()
        }
    }

    fun remove(key: Int) { items.removeAll { it.key == key } }
    val uploading get() = items.any { it.status == "uploading" }
    /** The files the message sends. One that failed, or is still on its way, stays in the box (#1074): never dropped unseen. */
    fun take(): List<Attachment> = sendable(items)
    /** The files of a message that could not be sent, back in front of those attached since: uploaded already, ready to send. */
    fun put(attachments: List<Attachment>) { items.addAll(0, attachments.map { Item(nextKey++, it.name, it.size, "ready", it) }) }

    companion object {
        /** Takes the uploaded files out of [items] and answers them; the others stay where they are. */
        internal fun sendable(items: MutableList<Item>): List<Attachment> {
            val sent = items.filter { it.attachment != null }
            items.removeAll { it.attachment != null }
            return sent.mapNotNull { it.attachment }
        }
    }
}

/**
 * The message box. [busy]: it shows Stop in Send's place and sends nothing: only against a botdot from before
 * `message-waits` ([boxStops]). With that feature Send stays while something works, and Stop is on the working line.
 */
@Composable
fun Composer(
    placeholder: String,
    files: PendingFiles?, // null: a chat that takes no files (a shared room), and no "Attach files"
    busy: Boolean,
    outbox: Outbox,
    onSend: (String, List<Attachment>) -> Unit,
    onStop: () -> Unit,
    onError: (String) -> Unit,
    initialText: String = "",
    draft: MutableState<TextFieldValue>? = null,
    onSignIn: (() -> Unit)? = null,
    backAt: String? = null, // over Claude's usage limit (#1090): when the bots carry on
    backAtName: String? = null, // whose limit it is when not Claude's: the account default is a provider that reached its own
    held: List<ClaudeHeld> = emptyList(), // the other connections botdot holds (#1668): a line each
    onSignInHeld: (() -> Unit)? = null, // the way to sign in to Claude, for a held line that says it is signed out
    onChangeProvider: (() -> Unit)? = null,
    reference: (@Composable () -> Unit)? = null,
    focusOn: Any? = null, // a board tile's pencil was pressed (ADR 276): the box takes the focus when this changes to something
    voice: dev.botdot.app.voice.VoiceControl? = null, // the voice conversation (ADR 328): null while botdot offers none or no key is saved
) {
    val p = LocalPaper.current
    // Kept when the phone turns. With the cursor: a mention is what's typed before it.
    var text by draft ?: rememberSaveable(stateSaver = TextFieldValue.Saver) { mutableStateOf(TextFieldValue(initialText, TextRange(initialText.length))) }
    var picked by remember { mutableIntStateOf(-1) } // where a bot just picked (and its new space) ends; -1: none
    val mentions = LocalMentions.current
    val rows = remember(text, mentions) {
        if (mentions == null || !text.selection.collapsed) emptyList() else Mentions.suggest(text.text.substring(0, text.selection.start), mentions)
    }
    // Files for "@" in a bot's own chat (#604, FileMentionsUi.kt): looked for while the text before the cursor asks.
    val fileMentions = LocalFileMentions.current
    var fileView by remember { mutableStateOf(FileMentions.View()) }
    LaunchedEffect(text.text, text.selection, fileMentions) {
        fileView = if (fileMentions == null || !text.selection.collapsed) FileMentions.View() else fileMentions.look(text.text.substring(0, text.selection.start))
    }
    fun moved(to: Pair<String, Int>?) { to?.let { (t, c) -> text = TextFieldValue(t, TextRange(c)); picked = -1; outbox.edited() } }
    val pick = rememberLauncherForActivityResult(ActivityResultContracts.GetMultipleContents()) { uris -> files?.add(uris) }
    // A message that could not be sent comes back: its text in front of what was typed since, its files in front of
    // those attached since. Also one whose chat was left while it was sent.
    val back = outbox.back
    LaunchedEffect(back) {
        val failed = outbox.take() ?: return@LaunchedEffect
        val parts = Quote.split(failed.text)
        outbox.references = parts.refs + outbox.references
        val now = withFailed(parts.text, text.text)
        text = TextFieldValue(now, TextRange(now.length))
        picked = -1
        files?.put(failed.attachments)
    }
    // What was typed and not sent when the chat was left (#1068) comes back once, in front of what is in the box. Taken
    // after this box is drawn, so also from a box of the same chat that was just replaced (an empty chat's first run).
    // A box the phone turned has its own text back already: what it left is not taken again.
    if (draft == null) { // A conversation with its own field already keeps the text as it changes.
        val typed by rememberUpdatedState(text.text)
        var tookUnsent by rememberSaveable { mutableStateOf(false) }
        LaunchedEffect(outbox) {
            val unsent = outbox.takeUnsent()
            if (tookUnsent || unsent.isEmpty()) { tookUnsent = true; return@LaunchedEffect }
            tookUnsent = true
            val now = withFailed(unsent, text.text)
            text = TextFieldValue(now, TextRange(now.length))
            picked = -1
        }
        DisposableEffect(outbox) { onDispose { outbox.leave(typed) } }
    }
    var here by remember { mutableStateOf(true) } // false once the chat was left: its text waits for the next box then
    DisposableEffect(Unit) { onDispose { here = false } }
    // The selection belongs to this draft. Leave the text and cursor alone.
    val quotes = LocalQuote.current
    val focus = remember { FocusRequester() }
    val quoted = quotes?.pending
    LaunchedEffect(quoted) {
        val added = quotes?.take() ?: return@LaunchedEffect
        outbox.references = outbox.references + added
        outbox.edited()
        runCatching { focus.requestFocus() }
    }
    LaunchedEffect(focusOn) { if (focusOn != null) runCatching { focus.requestFocus() } }
    // "Reply" on a project update's row that points to this chat (ProjectUpdateCardUi.kt): the box takes the focus.
    val asked = LocalChatHere.current?.asked ?: 0
    LaunchedEffect(asked) { if (asked > 0) runCatching { focus.requestFocus() } }
    // It floats over the messages, which fade out behind it.
    Column(Modifier.fillMaxWidth().background(Brush.verticalGradient(listOf(p.bg.copy(alpha = 0f), p.bg.copy(alpha = 0.85f), p.bg)))
        .navigationBarsPadding().imePadding().padding(start = Space.s12, end = Space.s12, top = Space.s12, bottom = Space.s8)) {
        if (files != null && files.items.isNotEmpty()) {
            Row(Modifier.horizontalScroll(rememberScrollState()).padding(bottom = Space.s8), horizontalArrangement = Arrangement.spacedBy(Space.s8)) {
                files.items.forEach { f ->
                    FileChip(f.name, note = when (f.status) { "uploading" -> tr("uploading…"); "failed" -> tr("failed"); else -> null }, onRemove = { files.remove(f.key) })
                }
            }
        }
        if (fileMentions != null && !fileView.empty) FileMentionList(fileView, rows, mentions,
            onFile = { r -> moved(if (r.folder) fileMentions.enter(text.text, text.selection.start, r) else fileMentions.put(text.text, text.selection.start, r.text)) },
            onMention = { row -> pickMention(text, row).let { (v, end) -> text = v; picked = end } },
            onBack = { moved(fileMentions.back(text.text, text.selection.start)) },
            onSelf = { fileMentions.self()?.let { moved(fileMentions.put(text.text, text.selection.start, it)) } })
        else if (rows.isNotEmpty() && mentions != null) MentionList(rows, mentions) { row -> pickMention(text, row).let { (v, end) -> text = v; picked = end } }
        // What holds the bots back (HeldLines, #1090, #1668): Claude signed out ([onSignIn] is given while it is), or else
        // the usage limit and when the bots carry on; a line for each other connection held; "Change provider" under a limit.
        val holds = HeldLines.of(onSignIn != null, backAt, backAtName, held)
        holds.lines.forEach { line ->
            val tap = if (!line.signIn) null else if (line.ofHeld) onSignInHeld else onSignIn
            if (line.signIn) Text(
                AnnotatedString.Builder().apply { append("${line.text} "); pushStyle(SpanStyle(fontWeight = FontWeight.SemiBold)); append(HeldLines.signInText); pop() }.toAnnotatedString(),
                color = p.warnText, fontSize = Type.s12, lineHeight = Type.line16,
                modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).clip(Radius.small)
                    .then(if (tap != null) Modifier.clickable(onClickLabel = HeldLines.signInText, role = Role.Button, onClick = tap) else Modifier)
                    .padding(start = Space.s8, end = Space.s8).wrapContentHeight(Alignment.CenterVertically),
            ) else Text(
                line.text,
                color = p.warnText, fontSize = Type.s12, lineHeight = Type.line16,
                modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).padding(start = Space.s8, end = Space.s8).wrapContentHeight(Alignment.CenterVertically)
                    .semantics { liveRegion = LiveRegionMode.Polite },
            )
        }
        if (onChangeProvider != null && holds.changeProvider) {
            androidx.compose.material3.TextButton(onClick = onChangeProvider) { Text(HeldLines.changeProviderText) }
        }
        // Why the last send failed, until the owner sends or edits.
        outbox.note?.let { note ->
            Text(note, color = p.warnText, fontSize = Type.s12, lineHeight = Type.line16,
                modifier = Modifier.padding(start = Space.s8, bottom = Space.s8).semantics { liveRegion = LiveRegionMode.Polite })
        }
        // A box of one line is a pill; of more, a rounded rectangle, as on the web (`.composer-box.tall`): the ends of a
        // pill as tall as several lines cut into the text and into Send (#1800).
        var tall by remember { mutableStateOf(false) }
        voice?.bar?.let { VoiceBarRow(it, voice.onMute, voice.onHangUp, Modifier.padding(bottom = Space.s8)) }
        Row(verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(Space.s8)) {
            if (files != null) RoundButton(Icons.Filled.Add, tr("Attach files"), size = 48.dp) { pick.launch("*/*") }
            val refs = outbox.references
            val hasReferences = reference != null || refs.isNotEmpty()
            Column(Modifier.weight(1f).lifted(if (tall || hasReferences) Radius.card else Radius.pill)
                .padding(start = Space.s16, top = 2.dp, end = 2.dp, bottom = 2.dp)) {
                if (hasReferences) {
                    val scroll = rememberScrollState()
                    LaunchedEffect(refs.size) { scroll.scrollTo(scroll.maxValue) }
                    Column(Modifier.fillMaxWidth().heightIn(max = 160.dp).verticalScroll(scroll)) {
                        reference?.invoke()
                        refs.forEachIndexed { index, ref ->
                            // Identical passages can be expanded separately.
                            androidx.compose.runtime.key(System.identityHashCode(ref)) {
                                ReferenceRow(ref.source, ref.text) {
                                    outbox.references = refs.filterIndexed { i, _ -> i != index }
                                    outbox.edited()
                                }
                            }
                        }
                    }
                    HorizontalDivider(Modifier.padding(end = Space.s12), color = p.line)
                }
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.Bottom) {
                    BasicTextField(
                        value = text,
                        onValueChange = { v ->
                            if (v.text != text.text || v.selection != text.selection) { // not only the keyboard's composing
                                if (v.text != text.text) outbox.edited()
                                text = slashAfterPick(text, v, picked) ?: v
                                picked = -1
                            } else text = v
                        },
                        textStyle = TextStyle(color = p.text, fontSize = Type.s16, lineHeight = Type.line24, fontFamily = Geist),
                        cursorBrush = SolidColor(p.text),
                        maxLines = 6,
                        onTextLayout = { tall = it.lineCount > 1 },
                        visualTransformation = remember(mentions, p.mention) { CommandChips(mentions, p.mention) },
                        modifier = Modifier.weight(1f).padding(vertical = 10.dp).heightIn(min = 22.dp).focusRequester(focus),
                        decorationBox = { inner ->
                            Box { if (text.text.isEmpty()) Text(placeholder, color = p.faint, fontSize = Type.s16); inner() }
                        },
                    )
                    // Talk instead of typing (ADR 328): while a conversation goes, its bar above has the way to end it.
                    if (voice != null && voice.bar == null) Box(
                        Modifier.size(48.dp).clip(CircleShape).clickable(onClickLabel = tr("Voice conversation"), role = Role.Button, onClick = voice.onStart),
                        contentAlignment = Alignment.Center,
                    ) { Icon(Icons.Filled.Mic, contentDescription = tr("Voice conversation"), tint = p.muted, modifier = Modifier.size(22.dp)) }
                    // One message at a time: while one is on its way, Send waits for it.
                    val canSend = !outbox.sending && (text.text.isNotBlank() || files?.items?.any { it.status == "ready" || it.waits != null } == true)
                    // Send (or Stop) is tapped over 48 dp, Android's least, and drawn as the 36 dp circle inside it (#1113).
                    Box(
                        Modifier.size(48.dp).clip(CircleShape).clickable(role = Role.Button) {
                            if (busy) return@clickable onStop()
                            if (files?.uploading == true) return@clickable onError(STILL_UPLOADING)
                            if (!canSend) return@clickable
                            // The box empties at once, for the next message; a message that did not go comes back (above).
                            val go = {
                                val t = Quote.message(text.text.trim(), outbox.references)
                                outbox.references = emptyList()
                                text = TextFieldValue() // no edit: sent as it failed, the message keeps its key (the send takes the line away)
                                onSend(t, files?.take().orEmpty())
                            }
                            if (files?.waiting == true) files.again {
                                when { // as at the tap: the box may have changed while they went up
                                    !here -> Unit
                                    files.uploading -> onError(STILL_UPLOADING)
                                    text.text.isNotBlank() || files.items.any { it.status == "ready" } -> go()
                                }
                            } else go()
                        },
                        contentAlignment = Alignment.Center,
                    ) {
                        Box(Modifier.size(36.dp).clip(CircleShape).background(if (busy) p.err else if (canSend) p.ink else p.line), contentAlignment = Alignment.Center) {
                            Icon(if (busy) Icons.Filled.Stop else Icons.Filled.ArrowUpward, contentDescription = if (busy) tr("Stop") else tr("Send"),
                                tint = if (busy) Color.White else if (canSend) p.inkText else p.faint, modifier = Modifier.size(20.dp))
                        }
                    }
                }
            }
        }
    }
}

/** The unsent answers of the question cards of this app run (#1545). */
private val cardDrafts = dev.botdot.app.data.CardDrafts()

/** The key of what a question card sends: the same while its text is the same, a new one once it changed. */
internal class CardKey {
    private var last: Pair<String, String>? = null
    fun of(text: String): String = (last?.takeIf { it.first == text } ?: (text to messageKey()).also { last = it }).second
}

/** Like onFailure, but not when the work was only cancelled (the screen closed or reloaded): that's no error to show. */
inline fun <T> Result<T>.onError(block: (Throwable) -> Unit): Result<T> =
    onFailure { if (it !is kotlinx.coroutines.CancellationException) block(it) }

/**
 * Quick answers put away with the small ×, by reply: what the owner chose here, which wins over the list the server
 * last sent ([dev.botdot.app.data.QuickAnswers.away]). Kept for as long as the app runs.
 */
object QuickAnswersState {
    val put = androidx.compose.runtime.mutableStateMapOf<String, Boolean>()
}

/**
 * Where a reply's quick answers can be put away: [key] is the reply (its run id, or the Chief message's
 * [dev.botdot.app.data.QuickAnswers.chiefKey]), [dismissed] what the server says now, and [save] sends the owner's choice
 * (`PUT …/choices-dismissed`). Null for a botdot without `choices-dismiss`: no ×.
 */
class Putaway(val key: String, val dismissed: Boolean, val save: suspend (Boolean) -> Unit)

/**
 * Quick answers under the newest reply ("Yes" / "No"…): tap one to send it. [onPick] sends the answer with its key
 * and says whether it went: the answers go at the tap, and come back to be tapped again when it did not. An answer keeps
 * its key for as long as it is shown, so tapped again after a failed send it is the same message. The one at [yes]
 * is filled with [color], the colour of the bot that asks. [putaway]: a small × after the last answer puts them all away
 * without answering; "Answers hidden · Undo" stands in their place for a few seconds, and the choice is kept with the
 * reply on the server. The bot is not told.
 */
@OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class)
@Composable
fun Choices(choices: List<String>?, yes: Int? = null, color: String? = null, putaway: Putaway? = null, sendKey: String? = null, onPick: suspend (String, String) -> Boolean) {
    if (choices.isNullOrEmpty()) return
    val p = LocalPaper.current
    val scope = rememberCoroutineScope()
    var used by remember(choices) { mutableStateOf(false) }
    // Gone at the tap, as the owner's message shows; back only when the send did not go (#495).
    var sending by remember(choices) { mutableStateOf(false) }
    // before the return: they outlast a send that failed. [sendKey]: a Chief message's own key (`answerKey`, ADR 300), the one its notification sends its answers with.
    val keys = remember(choices, sendKey) { choices.map { sendKey?.takeIf { k -> k.isNotBlank() } ?: messageKey() } }
    var undoing by remember(putaway?.key) { mutableStateOf(false) } // "Answers hidden · Undo" stands where the row was
    LaunchedEffect(undoing) { if (undoing) { kotlinx.coroutines.delay(dev.botdot.app.data.QuickAnswers.UNDO_MS); undoing = false } }
    if (used || sending) return
    val away = putaway != null && dev.botdot.app.data.QuickAnswers.away(QuickAnswersState.put, putaway.key, putaway.dismissed)
    if (away) {
        if (undoing && putaway != null) {
            Row(Modifier.fillMaxWidth().padding(start = Space.s4), verticalAlignment = Alignment.CenterVertically) {
                Text("${tr("Answers hidden")} · ", color = p.muted, style = MaterialTheme.typography.bodySmall)
                Box(
                    Modifier.heightIn(min = 48.dp).clickable(role = Role.Button) {
                        undoing = false
                        QuickAnswersState.put[putaway.key] = false
                        scope.launch { try { putaway.save(false) } catch (e: kotlinx.coroutines.CancellationException) { throw e } catch (e: Exception) { QuickAnswersState.put[putaway.key] = true; undoing = true } }
                    },
                    contentAlignment = Alignment.Center,
                ) {
                    Text(tr("Undo"), color = p.text, style = MaterialTheme.typography.bodySmall.copy(textDecoration = androidx.compose.ui.text.style.TextDecoration.Underline))
                }
            }
        }
        return
    }
    androidx.compose.foundation.layout.FlowRow(Modifier.fillMaxWidth().padding(start = Space.s4), horizontalArrangement = Arrangement.spacedBy(Space.s8), verticalArrangement = Arrangement.spacedBy(Space.s8)) {
        choices.forEachIndexed { i, c ->
            val pick: () -> Unit = { sending = true; scope.launch { try { if (onPick(c, keys[i])) used = true } finally { sending = false } } }
            val fill = if (i == yes) color?.let { parseColor(it, Color.Unspecified) }?.takeIf { it != Color.Unspecified } else null
            if (fill != null) androidx.compose.material3.Button(onClick = pick, colors = androidx.compose.material3.ButtonDefaults.buttonColors(containerColor = fill, contentColor = inkOn(fill))) { Text(c) }
            else SecondaryButton(onClick = pick) { Text(c, color = p.text) }
        }
        if (putaway != null) {
            val label = tr("Dismiss suggested answers")
            Box(
                Modifier.size(48.dp).clip(CircleShape).clickable(onClickLabel = label, role = Role.Button) {
                    QuickAnswersState.put[putaway.key] = true
                    undoing = true
                    scope.launch { try { putaway.save(true) } catch (e: kotlinx.coroutines.CancellationException) { throw e } catch (e: Exception) { QuickAnswersState.put[putaway.key] = false; undoing = false } }
                }.semantics { contentDescription = label },
                contentAlignment = Alignment.Center,
            ) {
                Box(Modifier.size(28.dp).clip(CircleShape), contentAlignment = Alignment.Center) {
                    Icon(Icons.Filled.Close, contentDescription = null, tint = p.muted, modifier = Modifier.size(14.dp))
                }
            }
        }
    }
}

/** The text colour that reads best on [fill]: near-black or white, whichever contrasts more (WCAG). */
fun inkOn(fill: Color): Color {
    val l = fill.luminance()
    return if (1.05f / (l + 0.05f) >= (l + 0.05f) / 0.0556f) Color.White else Color(0xFF111111)
}

/**
 * Several questions at once, under the newest reply: a box under each, and Send posts them all as one message.
 * [onSend] sends them with their key and says whether it went: the card goes only then, and keeps its answers when it
 * did not. The card keeps its key until an answer changes: changed answers are a new message. [picks]: each
 * question's choices (null for one without), under its box; a tap fills the box, typed over it is the owner's own.
 * [of]: the reply it stands under. What was typed and not sent is kept ([cardDrafts]) when the card leaves the screen
 * (its chat works, it scrolls away) and is in its boxes when it is back, until it is sent (#1545).
 */
@Composable
fun Questions(questions: List<String>?, picks: List<List<String>?>? = null, of: String? = null, onSend: suspend (String, String) -> Boolean) {
    if (questions.isNullOrEmpty()) return
    var used by remember(questions) { mutableStateOf(false) }
    if (used) return
    val keys = remember(questions) { CardKey() }
    Column(Modifier.fillMaxWidth().padding(end = Space.s24).raised(Radius.card).padding(Space.s16), verticalArrangement = Arrangement.spacedBy(Space.s12)) {
        AnswerBoxes(questions, picks, of) { answers ->
            // Each question with its answer (see lib/choices.js).
            val all = dev.botdot.app.data.questionsAnswer(questions, answers)
            onSend(all, keys.of(all)).also { if (it) used = true }
        }
    }
}

/**
 * The boxes of a card of questions, in the card around them: each of [questions] (none said for an empty one) with its box
 * and its [picks], and the button that sends them ([send]). [onSend] says whether they went: until then what was typed
 * stays, kept by the reply it stands under ([of], [cardDrafts]).
 */
@OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class)
@Composable
internal fun AnswerBoxes(questions: List<String>, picks: List<List<String>?>?, of: String?, send: String = tr("Send"), onSend: suspend (List<String>) -> Boolean) {
    val p = LocalPaper.current
    val scope = rememberCoroutineScope()
    val draft = cardDrafts.key(of, questions)
    val answers = remember(draft) { mutableStateListOf(*cardDrafts.of(draft, questions.size).toTypedArray()) }
    fun set(i: Int, text: String) { answers[i] = text; cardDrafts.put(draft, answers) }
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(Space.s12)) {
        questions.forEachIndexed { i, q ->
            Column(verticalArrangement = Arrangement.spacedBy(Space.s4)) {
                if (q.isNotEmpty()) Text(q, color = p.text, fontSize = Type.s14)
                BasicTextField(
                    value = answers[i],
                    onValueChange = { set(i, it) },
                    textStyle = TextStyle(color = p.text, fontSize = Type.s16, lineHeight = Type.line24, fontFamily = Geist),
                    cursorBrush = SolidColor(p.text),
                    maxLines = 6, // one line to start with; it grows as you type
                    modifier = Modifier.fillMaxWidth().clip(Radius.card).background(p.bg).padding(horizontal = Space.s12, vertical = Space.s8),
                )
                picks?.getOrNull(i)?.takeIf { it.isNotEmpty() }?.let { cs ->
                    androidx.compose.foundation.layout.FlowRow(Modifier.fillMaxWidth().padding(top = Space.s4), horizontalArrangement = Arrangement.spacedBy(Space.s8), verticalArrangement = Arrangement.spacedBy(Space.s8)) {
                        cs.forEach { c ->
                            // The one the box says is filled.
                            if (answers[i].trim() == c) androidx.compose.material3.Button(onClick = { set(i, c) }) { Text(c) }
                            else SecondaryButton(onClick = { set(i, c) }) { Text(c, color = p.text) }
                        }
                    }
                }
            }
        }
        val canSend = answers.any { it.isNotBlank() }
        androidx.compose.material3.Button(
            onClick = { scope.launch { if (onSend(answers.toList())) cardDrafts.drop(draft) } },
            enabled = canSend,
            modifier = Modifier.align(Alignment.End),
        ) { Text(send) }
    }
}

/** Work that runs on after the tap (#475, #478): [kind] is busy, ok or err; [retry]: what a tap on an error does. */
internal data class Work(val kind: String, val text: String, val retry: (() -> Unit)? = null)

/** A screen's work that runs on after the tap (#478), as Bitwarden's unlock does, and the line that says how it goes. */
internal class WorkState(private val scope: CoroutineScope) {
    var now by mutableStateOf<Work?>(null)
    val busy get() = now?.kind == "busy"

    /**
     * [words] while [act] runs, then [ok] (gone by itself). On an error, [refused] gets its sentence when given (a dialog
     * that comes back with it); otherwise the line says it, and its tap tries again with [retry].
     */
    fun run(words: String, ok: () -> String, retry: (() -> Unit)? = null, refused: ((String) -> Unit)? = null, act: suspend () -> Unit) {
        now = Work("busy", words)
        scope.launch {
            runCatching { act() }
                .onSuccess { val w = Work("ok", ok()); now = w; kotlinx.coroutines.delay(2500); if (now === w) now = null }
                .onError { val said = it.message ?: tr("Couldn't do it"); if (refused != null) { now = null; refused(said) } else now = Work("err", said, retry) }
        }
    }
}

@Composable
internal fun rememberWork(): WorkState {
    val scope = rememberCoroutineScope()
    return remember { WorkState(scope) }
}

/** The line that says how work that runs on goes (#475, #478): a pulsing dot, then done, or the error to tap. */
@Composable
internal fun WorkLine(w: Work, modifier: Modifier = Modifier, onClose: () -> Unit) {
    val p = LocalPaper.current
    val a by rememberInfiniteTransition(label = "work").animateFloat(1f, if (w.kind == "busy") 0.35f else 1f, infiniteRepeatable(tween(700), RepeatMode.Reverse), label = "a")
    val err = w.kind == "err"
    Row(modifier.clip(Radius.pill).background(if (err) p.errSoft else p.sunk)
        .then(if (err) Modifier.clickable { onClose(); w.retry?.invoke() } else Modifier).padding(horizontal = Space.s12, vertical = Space.s8),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Space.s8)) {
        Box(Modifier.size(8.dp).alpha(a).clip(CircleShape).background(when (w.kind) { "ok" -> p.ok; "err" -> p.err; else -> p.dot }))
        Text(w.text, color = if (err) p.err else p.text, fontSize = Type.s14)
        if (err) Text("✕", color = p.err, fontSize = Type.s12, modifier = Modifier.clickable(onClick = onClose))
    }
}
