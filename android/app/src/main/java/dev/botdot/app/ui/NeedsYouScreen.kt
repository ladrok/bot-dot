package dev.botdot.app.ui

import android.content.Intent
import android.net.Uri
import android.view.WindowManager
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyItemScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.autofill.ContentType
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentType
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.constrainHeight
import androidx.compose.ui.unit.constrainWidth
import androidx.compose.ui.unit.dp
import dev.botdot.app.BotDotApp
import dev.botdot.app.data.ChatHit
import dev.botdot.app.data.ChatPlace
import dev.botdot.app.data.GroupRef
import dev.botdot.app.data.NeedsBlock
import dev.botdot.app.data.NeedsButton
import dev.botdot.app.data.NeedsButtonLook
import dev.botdot.app.data.NeedsCard
import dev.botdot.app.data.NeedsDesk
import dev.botdot.app.data.NeedsLeave
import dev.botdot.app.data.NeedsLoginForm
import dev.botdot.app.data.NeedsLook
import dev.botdot.app.data.NeedsOtherLogin
import dev.botdot.app.data.NeedsState
import dev.botdot.app.data.NeedsUnlockForm
import dev.botdot.app.data.NeedsWhen
import dev.botdot.app.data.OtherLogins
import dev.botdot.app.data.ToolCard
import dev.botdot.app.data.approveAll
import dev.botdot.app.data.needsGroups
import dev.botdot.app.data.tr
import dev.botdot.app.data.without
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch

// Needs you on Android: the page, and the cards inside a chat. Which cards wait, their words, their buttons, what a tap
// sends and what an answered card says are the shared Needs you's ([NeedsDesk], ADR 377), as on the iPhone; this draws
// them. Android's own: a card folds until it is tapped, and while a password can be typed the window stays out of
// screenshots.

/** The taps on the cards of one [desk]: a button's question first, then its answer, and a sign-in page in the browser. */
class NeedsHands(val desk: NeedsDesk, private val outlives: CoroutineScope, private val context: android.content.Context, private val scope: CoroutineScope) {
    /** The card and the button whose question is on screen ([Question]). */
    internal var asking by mutableStateOf<Pair<String, NeedsButton>?>(null)
    /** In a chat: the ids of the cards each of its messages names, which stand under them and not at its end. */
    internal var named by mutableStateOf(emptyList<List<String>>())

    fun tap(key: String, button: NeedsButton) { if (button.ask != null) asking = key to button else send(key, button.id) }

    fun send(key: String, id: String) {
        scope.launch {
            val url = desk.press(key, id) ?: return@launch
            runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }.onFailure { desk.notOpened(key) }
        }
    }

    // An unlock and a save go on when the screen is left, so they run in the app's own scope ([outlives]); how they ended is said over whatever is on screen by then.
    internal fun unlock(master: String) { outlives.launch { desk.unlock(master) } }
    internal fun save(key: String, type: String, user: String, secret: String, master: String) { outlives.launch { desk.saveLogin(key, type, user, secret, master) } }
}

/**
 * The cards that wait, as long as the screen stands: all of them, or with a [chat] ("chief", a bot's id, "group:<id>")
 * those of that chat, whose messages name some of them ([named], [newestNames]). Null while no botdot is reached.
 */
@Composable
fun rememberNeeds(app: BotDotApp, chat: String? = null, named: Map<String, List<String>> = emptyMap()): NeedsHands? {
    val api by app.api.collectAsState()
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    val openConnectors by rememberUpdatedState(LocalOpenConnectors.current)
    val hands = remember(api, chat) {
        api?.let { NeedsHands(NeedsDesk(app.store, it, scope, chat, app.secrets, openApps = { openConnectors?.invoke(it) }, time = ::shortTime), app.scope, context, scope) }
    }
    DisposableEffect(hands) { onDispose { hands?.desk?.close() } }
    val lists = remember(named) { dev.botdot.app.data.NamedCards.lists(named) }
    if (hands != null && hands.named != lists) hands.named = lists
    LaunchedEffect(hands, lists) { hands?.desk?.namedHere(lists) }
    if (hands != null) Question(hands) // here, not at the end of a chat: the card that asks may stand under a message
    return hands
}

/**
 * Everything waiting for you: bots that ask, logins and payments they ask for, Bitwarden, jobs and memory changes to approve.
 * [home]: the cards stand at the top of Home (ADR 283, #2558), with what Home puts around them in one list: no top bar,
 * and no way back to leave after the last card.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun NeedsYouScreen(app: BotDotApp, onGroup: (String) -> Unit, onChat: (String) -> Unit = {}, onDone: (() -> Unit)? = null, home: HomeEmbed? = null, onBack: () -> Unit) {
    val p = LocalPaper.current
    val scope = rememberCoroutineScope()
    val snack = remember { SnackbarHostState() }
    val hands = rememberNeeds(app)
    val none = remember { MutableStateFlow(NeedsState()) }
    val state by (hands?.desk?.state ?: none).collectAsState()
    // After the last card, back where the screen was opened from (NeedsLeave, #264): only while it is the screen in front.
    LaunchedEffect(state.leave) { if (state.leave && home == null) (onDone ?: onBack)() }
    // A message at the bottom, without holding up what comes after it (showSnackbar waits until it's gone).
    val needsError by app.store.needs.error.collectAsState()
    LaunchedEffect(needsError) { needsError?.let { scope.launch { snack.showSnackbar(it) } } }
    LaunchedEffect(hands, state.noticeId) { state.notice?.let { scope.launch { snack.showSnackbar(it) } } }
    var refreshing by remember { mutableStateOf(false) }

    // Passwords are typed here: keep this screen out of screenshots and the app switcher's preview. In Home (a wide window)
    // only while a card that takes or shows a secret stands there: Home is the window's first page and is not secret in itself.
    if (home == null || state.cards.any { it.secret }) Secure()

    // AI jobs and memory changes need only a yes; a script, logins, payments and Bitwarden need you to look.
    @Composable
    fun ApproveAll(modifier: Modifier) {
        val label = state.approveAll ?: return
        PrimaryButton({ scope.launch { hands?.desk?.approveAll() } }, enabled = !state.approving, modifier = modifier) { Text(label) }
    }

    Scaffold(
        containerColor = p.bg,
        snackbarHost = { BotSnackbarHost(snack) },
        topBar = {
            if (home == null) TopAppBar(navigationIcon = { BackButton(onBack) }, colors = TopAppBarDefaults.topAppBarColors(containerColor = p.bg),
                title = { Text(tr("Needs you"), style = MaterialTheme.typography.titleMedium) },
                actions = { ApproveAll(Modifier.padding(end = Space.s8)) })
        },
    ) { pad ->
        PullToRefreshBox(isRefreshing = refreshing, onRefresh = { scope.launch { refreshing = true; hands?.desk?.load(); refreshing = false } }, modifier = Modifier.padding(pad).fillMaxSize()) {
            LazyColumn(Modifier.fillMaxSize(), state = home?.state ?: rememberLazyListState(), contentPadding = PaddingValues(Space.s16), verticalArrangement = Arrangement.spacedBy(Space.s12)) {
                home?.head?.invoke(this, state.cards.isNotEmpty())
                // In Home the button stands over the cards, where the top bar would hold it.
                if (home != null && state.approveAll != null) item(key = "approve-all") { Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) { ApproveAll(Modifier) } }
                // Home says nothing when nothing waits: Needs you is not there (#2558).
                if (home == null) state.allDone?.let { done -> item(key = "all-done") { Text(done, color = p.muted, modifier = Modifier.padding(Space.s12)) } }
                // What the button above leaves for its own card, in one line.
                state.approveAllLine?.let { line -> item(key = "left") { Text(line, color = p.muted, fontSize = Type.s12, textAlign = TextAlign.End, modifier = Modifier.fillMaxWidth()) } }
                if (hands != null) items(needsGroups(state.cards), key = { it.first().key }) { group -> Moves {
                    CardGroup(group, hands, onReply = { hit -> hit.group?.let { app.jump = hit; onGroup(it.id) } }, onChat = onChat)
                } }
                home?.below?.invoke(this)
            }
        }
    }
}

// ---------- in the chat ----------

/** The cards a message names (`cards`, ADR 252), drawn right under it while they wait, and what the owner answered here. */
@Composable
fun NamedCards(needs: NeedsHands?, ids: List<String>?) {
    if (needs == null || ids.isNullOrEmpty()) return
    val state by needs.desk.state.collectAsState()
    val cards = dev.botdot.app.data.NamedCards.of(state.named, ids)
    if (cards.isNotEmpty()) Box(Modifier.fillMaxWidth().padding(top = Space.s8)) { ChatCards(cards, needs) }
}

/** Which cards each message of a chat shows, by its key ([NamedCards.newest], shared with the iOS app). */
fun newestNames(named: List<Pair<String, List<String>?>>): Map<String, List<String>> = dev.botdot.app.data.NamedCards.newest(named)

/** The ids of the cards that the messages of a chat name ([NamedCards.all]). */
fun namedCards(lists: List<List<String>?>): Set<String> = dev.botdot.app.data.NamedCards.all(lists)

/**
 * What waits for your OK, at the bottom of the chat [needs] is of ([rememberNeeds]): which cards stand there is decided
 * once for Android and iOS (ChatPlace). A login and a payment are answered in their card here, as on Needs you, and a
 * locked Bitwarden in the chat of the bot that waits for it (#1186). One answered here just leaves (#2099).
 */
@Composable
fun ChatNeeds(needs: NeedsHands?) {
    if (needs == null) return
    val state by needs.desk.state.collectAsState()
    // What stands under a message, not again here: also while the shared cards are still to hear of a message that just came.
    val under = dev.botdot.app.data.NamedCards.of(state.cards, needs.named.flatten())
    val cards = state.cards.filter { it !in under }
    if (cards.isNotEmpty()) ChatCards(cards, needs)
}

@Composable
private fun ChatCards(cards: List<NeedsCard>, needs: NeedsHands) {
    // The password is typed in the chat, which is kept out of screenshots while a card that takes or shows a secret stands in it.
    if (cards.any { it.secret }) Secure()
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(Space.s12)) {
        needsGroups(cards).forEach { group ->
            val first = group.first()
            // Under the message that names it (ADR 252) the answer stays as a faded line, as the web page keeps the faded card.
            if (first.done) Text("${first.title} · ${first.blocks.firstOrNull()?.text.orEmpty()}", color = LocalPaper.current.muted, fontSize = Type.s12)
            else androidx.compose.runtime.key(first.key) { CardGroup(group, needs) }
        }
    }
}

/**
 * Whether a card stands at the end of the chat [scope] ("chief", a bot's id, or a group's "group:<id>") as far as
 * the group it was [asked] in goes: a card asked in a group stands in that group's chat alone, and a card asked
 * anywhere else in no group's (docs/api.md, "A card and a question in a group").
 */
internal fun chatCards(scope: String, asked: GroupRef?): Boolean = ChatPlace(scope).here(asked)

// ---------- the cards ----------

/** Whether the card around it is open: closed, cards show a few lines of each text (like the web page). */
private val LocalCardOpen = staticCompositionLocalOf { true }

// How many places on screen take a password now (Needs you, a login's card in a chat): the window stays out of
// screenshots and the app switcher's preview until the last of them goes.
private var secureHolds = 0

/** While it is on screen, the window is kept out of screenshots and the app switcher's preview. */
@Composable
private fun Secure() {
    val window = androidx.activity.compose.LocalActivity.current?.window
    DisposableEffect(window) {
        if (secureHolds++ == 0) window?.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        onDispose { if (--secureHolds == 0) window?.clearFlags(WindowManager.LayoutParams.FLAG_SECURE) }
    }
}


/** A card, or the card of everything one run waits on (#277) with each ask's own card under it, with its own buttons. */
@Composable
internal fun CardGroup(group: List<NeedsCard>, needs: NeedsHands, onReply: (ChatHit) -> Unit = {}, onChat: (String) -> Unit = {}) {
    if (group.size == 1) return CardView(group[0], needs, onReply, onChat)
    Column(verticalArrangement = Arrangement.spacedBy(Space.s8)) {
        CardView(group[0], needs, onReply, onChat)
        Column(Modifier.padding(start = Space.s12), verticalArrangement = Arrangement.spacedBy(Space.s8)) {
            group.drop(1).forEach { androidx.compose.runtime.key(it.key) { CardView(it, needs, onReply, onChat) } }
        }
    }
}

/** One card, as the shared Needs you says it: whose, its title and line, its blocks, what it is answered with, and why an answer did not go. */
@Composable
private fun CardView(card: NeedsCard, needs: NeedsHands, onReply: (ChatHit) -> Unit, onChat: (String) -> Unit) {
    card.busy?.let { return Busy(it) }
    val p = LocalPaper.current
    Card(card.who?.let { Named(it.name, it.color, it.outfit) }, card.title, card.meta, card.done, card.folds, card.failed, says = card.buttons.any { it.line != null }) {
        val login = card.login
        if (login != null) return@Card LoginBody(card, login, needs)
        if (card.done) return@Card Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) { card.blocks.forEach { Muted(it.text) } }
        val open = LocalCardOpen.current
        if (card.blocks.any { it.look == NeedsLook.SECRET }) DisposableEffect(card.key) { onDispose { needs.desk.hide(card.key) } }
        card.blocks.forEach { b ->
            if (open || b.shows == NeedsWhen.ALWAYS) {
                if (b.look == NeedsLook.SECRET) SecretRow(b, card.buttons.firstOrNull { it.id == NeedsDesk.REVEAL }) { needs.tap(card.key, it) } else Block(b)
                if (!open) b.more?.let { Faint(it) }
            }
        }
        // A bot's plan for the Chief: its chat, where it can be answered in the owner's own words too.
        card.chief?.let { id -> Text(tr("Open chat"), color = p.muted, fontSize = Type.s14, modifier = Modifier.clip(Radius.small).clickable { onChat(id) }.padding(Space.s8)) }
        card.unlock?.let { UnlockBody(it, needs) }
        card.answer?.let { form ->
            // Each question with its box, or the one box for the answer: the question is the card's title. What was typed is kept by its reply, as under it in the chat.
            AnswerBoxes(if (form.reply) listOf("") else form.questions, form.picks, form.of, form.send) { needs.desk.answer(card.key, it) }
        }
        val reply = card.replyTo
        if (reply != null) Text(card.buttons.single().label, color = p.text, fontSize = Type.s14, modifier = Modifier.clip(Radius.small).clickable { onReply(reply) }.padding(Space.s12))
        else Buttons(card, needs)
    }
}

/** A block of a card's body, as the shared Needs you says it is drawn. On a closed card, a few lines of it. */
@Composable
private fun Block(b: NeedsBlock) {
    val p = LocalPaper.current
    when (b.look) {
        NeedsLook.TEXT -> Text(b.text, color = p.text, fontSize = Type.s14)
        NeedsLook.MUTED -> if (b.small) Text(b.text, color = p.muted, fontSize = Type.s12) else Muted(b.text)
        NeedsLook.FAINT -> Faint(b.text)
        NeedsLook.BOX -> Body(b.text)
        NeedsLook.CODE -> Body(b.text, mono = true)
        NeedsLook.WAS_NOW -> WasNow(b)
        NeedsLook.FACTS -> Facts(b.rows, whole = LocalCardOpen.current)
        NeedsLook.WARNING -> Warning(b.text)
        NeedsLook.SECRET -> SecretRow(b, null) {}
    }
}

/** [folds]: closed until tapped, then everything shows (not for cards you type into). [says]: the card says what each answer does, its line a size up. [failed]: why its last answer did not go (#1071), read out when it comes. */
@Composable
private fun Card(who: Named?, title: String, meta: String?, done: Boolean, folds: Boolean, failed: String?, says: Boolean = false, content: @Composable () -> Unit) {
    val p = LocalPaper.current
    var open by remember { mutableStateOf(!folds) }
    Column(
        Modifier.fillMaxWidth().alpha(if (done) 0.4f else 1f).raised(Radius.card)
            .then(if (folds) Modifier.clickable(onClickLabel = if (open) tr("Show less") else tr("Show all")) { open = !open } else Modifier).padding(Space.s16),
        verticalArrangement = Arrangement.spacedBy(Space.s8),
    ) {
        if (who != null) Row(verticalAlignment = Alignment.CenterVertically) {
            SmallFigure(who.color, who.outfit, 16.dp)
            Text(" ${who.name}", color = p.muted, fontSize = Type.s12)
        }
        val whole = open || !folds
        Text(title, style = MaterialTheme.typography.titleMedium, color = p.text, maxLines = if (whole) Int.MAX_VALUE else 2, overflow = TextOverflow.Ellipsis)
        if (!meta.isNullOrBlank()) Text(meta, color = p.muted, fontSize = if (says) Type.s14 else Type.s12, maxLines = if (whole) Int.MAX_VALUE else 1, overflow = TextOverflow.Ellipsis)
        CompositionLocalProvider(LocalCardOpen provides whole) { content() }
        if (failed != null) Text(failed, color = p.err, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.semantics { liveRegion = LiveRegionMode.Assertive })
    }
}

/** A grey box for what it will do: the task, the script, the note. */
@Composable
private fun Body(text: String, mono: Boolean = false) {
    val p = LocalPaper.current
    Text(text, color = p.text, fontSize = Type.s14, fontFamily = if (mono) GeistMono else null,
        maxLines = if (LocalCardOpen.current) Int.MAX_VALUE else 3, overflow = TextOverflow.Ellipsis,
        modifier = Modifier.fillMaxWidth().background(p.sunk, Radius.small).then(if (mono) Modifier.horizontalScroll(rememberScrollState()) else Modifier).padding(Space.s12))
}

/**
 * A card's buttons at its right edge, the no first and the yes last, wrapping if needed; above them, the one drawn as a
 * link ("Always allow"). A press says so on its button and leaves none of them to press again until the answer came back (#129).
 */
@Composable
private fun Buttons(card: NeedsCard, needs: NeedsHands) {
    val p = LocalPaper.current
    val tap = { b: NeedsButton -> needs.tap(card.key, b) }
    // A card that says what each answer does: three full-width buttons, the label over its line.
    if (card.buttons.any { it.line != null }) return Answers(card.buttons, tap)
    card.buttons.filter { it.look == NeedsButtonLook.LINK && it.id != NeedsDesk.REVEAL }.forEach { b -> TextButton(onClick = { tap(b) }, enabled = b.enabled) { Text(b.label) } }
    val row = card.buttons.filter { it.look == NeedsButtonLook.PRIMARY || it.look == NeedsButtonLook.SECONDARY }
    if (row.isNotEmpty()) ButtonRow {
        row.forEach { b ->
            if (b.look == NeedsButtonLook.PRIMARY) PrimaryButton({ tap(b) }, b.enabled, tint = b.tint) {
                if (b.connecting) ButtonSpinner(LocalContentColor.current)
                Text(b.label)
            } else SecondaryButton(onClick = { tap(b) }, enabled = b.enabled) {
                if (b.connecting) ButtonSpinner(p.text)
                Text(b.label, color = p.text)
            }
        }
    }
}

/** Allow once, Always allow and Decline as full-width buttons, each with the server's line that says what it does (`answers`). */
@Composable
private fun Answers(buttons: List<NeedsButton>, tap: (NeedsButton) -> Unit) {
    val p = LocalPaper.current
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(Space.s8)) {
        buttons.filter { it.look == NeedsButtonLook.PRIMARY || it.look == NeedsButtonLook.SECONDARY }.forEach { b ->
            val primary = b.look == NeedsButtonLook.PRIMARY
            val ink = if (primary) p.inkText else p.text
            Button(onClick = { tap(b) }, enabled = b.enabled, modifier = Modifier.fillMaxWidth(), shape = Radius.card,
                colors = ButtonDefaults.buttonColors(containerColor = if (primary) p.ink else p.fill, contentColor = ink, disabledContainerColor = if (primary) p.ink else p.fill, disabledContentColor = ink.copy(alpha = 0.6f)),
                contentPadding = PaddingValues(horizontal = Space.s16, vertical = Space.s12)) {
                Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(Space.s4)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        if (b.connecting) ButtonSpinner(ink)
                        Text(b.label, fontSize = Type.s16, fontWeight = FontWeight.SemiBold)
                    }
                    b.line?.let { Text(it, fontSize = Type.s14, color = if (primary) ink.copy(alpha = 0.78f) else p.muted) }
                }
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ButtonRow(content: @Composable () -> Unit) = FlowRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(Space.s8, Alignment.End)) { content() }

/** The filled button of a card; [tint]: an answer in the colour of the bot that asks. */
@Composable
private fun PrimaryButton(onClick: () -> Unit, enabled: Boolean = true, modifier: Modifier = Modifier, tint: String? = null, content: @Composable () -> Unit) {
    val p = LocalPaper.current
    val fill = tint?.let { parseColor(it, Color.Unspecified) }?.takeIf { it != Color.Unspecified }
    Button(onClick = onClick, enabled = enabled, modifier = modifier,
        colors = ButtonDefaults.buttonColors(containerColor = fill ?: p.ink, contentColor = fill?.let { inkOn(it) } ?: p.inkText)) { content() }
}

/** A small spinner before a pressed button's words (#154). */
@Composable
private fun ButtonSpinner(color: Color) {
    CircularProgressIndicator(Modifier.size(14.dp), color = color, strokeWidth = 2.dp)
    Spacer(Modifier.width(Space.s8))
}

@Composable
private fun Muted(text: String) = Text(text, color = LocalPaper.current.muted, style = MaterialTheme.typography.bodyMedium)

/** A faint label above a box: which of two scripts it is. */
@Composable
private fun Faint(text: String) = Text(text, color = LocalPaper.current.faint, fontSize = Type.s12)

/** A text that changes, in one box: what goes, struck, above what comes; its label over them where the change has several parts. */
@Composable
private fun WasNow(b: NeedsBlock) {
    val p = LocalPaper.current
    val open = LocalCardOpen.current
    Column(Modifier.fillMaxWidth().background(p.sunk, Radius.small).padding(Space.s12), verticalArrangement = Arrangement.spacedBy(Space.s8)) {
        if (b.label.isNotEmpty()) Faint(b.label)
        if (b.was.isNotEmpty()) Text(b.was, color = p.muted, fontSize = Type.s14, textDecoration = TextDecoration.LineThrough, maxLines = if (open) Int.MAX_VALUE else 2, overflow = TextOverflow.Ellipsis)
        if (b.text.isNotEmpty()) Text(b.text, color = p.text, fontSize = Type.s14, maxLines = if (open) Int.MAX_VALUE else 3, overflow = TextOverflow.Ellipsis)
    }
}

/** The secret a yes saves (`vault-save`, ADR 153): dots until Show reads it from the server; Hide forgets it. */
@Composable
private fun SecretRow(b: NeedsBlock, reveal: NeedsButton?, onReveal: (NeedsButton) -> Unit) {
    val p = LocalPaper.current
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Space.s8)) {
        Text(b.label, color = p.muted, fontSize = Type.s12)
        Text(b.text, color = p.text, fontSize = Type.s14, fontFamily = FontFamily.Monospace, modifier = Modifier.weight(1f))
        if (reveal != null) TextButton(onClick = { onReveal(reveal) }, enabled = reveal.enabled) { Text(reveal.label) }
    }
}

/** The question a button asks before its answer goes ([NeedsQuestion]): its yes, a second answer where there is one, or Cancel. */
@Composable
private fun Question(needs: NeedsHands) {
    val (key, button) = needs.asking ?: return
    val q = button.ask ?: return
    val p = LocalPaper.current
    val close = { needs.asking = null }
    AlertDialog(
        onDismissRequest = close,
        title = q.title?.let { { Text(it) } },
        text = { Text(q.text) },
        confirmButton = {
            Row {
                TextButton(onClick = { close(); needs.send(key, button.id) }) { Text(q.yes, color = if (q.grave) p.err else p.text) }
                q.other?.let { TextButton(onClick = { close(); needs.send(key, button.id + NeedsDesk.OTHER) }) { Text(it, color = p.text) } }
            }
        },
        dismissButton = { TextButton(onClick = close) { Text(tr("Cancel"), color = p.text) } },
    )
}

/** Show or Hide at the end of a secret the owner types: they see what they typed. */
@Composable
private fun RevealToggle(shown: Boolean, onToggle: () -> Unit) {
    TextButton(onClick = onToggle) { Text(if (shown) tr("Hide") else tr("Show")) }
}

@Composable
internal fun PasswordField(value: String, onChange: (String) -> Unit, label: String) {
    var shown by remember { mutableStateOf(false) }
    Field(
        value = value, onValueChange = onChange, label = { Text(label) }, singleLine = true,
        trailingIcon = { RevealToggle(shown) { shown = !shown } },
        visualTransformation = if (shown) VisualTransformation.None else PasswordVisualTransformation(),
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password, autoCorrectEnabled = false),
        modifier = Modifier.fillMaxWidth().semantics { contentType = ContentType.Password },
    )
}

/** A secret of several lines (a private key, #155): masked as a password is, its line breaks kept. */
@Composable
internal fun SecretBox(value: String, onChange: (String) -> Unit, label: String) {
    var shown by remember { mutableStateOf(false) }
    Field(
        value = value, onValueChange = onChange, label = { Text(label) }, minLines = 3, maxLines = 6,
        trailingIcon = { RevealToggle(shown) { shown = !shown } },
        visualTransformation = if (shown) VisualTransformation.None else PasswordVisualTransformation(),
        textStyle = MaterialTheme.typography.bodySmall.copy(fontFamily = FontFamily.Monospace),
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password, autoCorrectEnabled = false),
        modifier = Modifier.fillMaxWidth(),
    )
}

@Composable
private fun UnlockBody(form: NeedsUnlockForm, needs: NeedsHands) {
    var pw by remember { mutableStateOf("") }
    PasswordField(pw, { pw = it }, form.label)
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) { PrimaryButton({ needs.unlock(pw); pw = "" }, enabled = pw.isNotEmpty()) { Text(form.button) } }
}

/** Bitwarden unlocking, or a login being saved, in the background: one line with a pulsing dot. */
@Composable
private fun Busy(text: String) {
    val p = LocalPaper.current
    val a by rememberInfiniteTransition(label = "unlocking").animateFloat(1f, 0.35f, infiniteRepeatable(tween(700), RepeatMode.Reverse), label = "a")
    Row(Modifier.padding(horizontal = Space.s8, vertical = Space.s4), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Space.s12)) {
        Box(Modifier.size(9.dp).alpha(a).clip(CircleShape).background(p.dot))
        Text(text, color = p.muted, style = MaterialTheme.typography.bodyMedium)
    }
}

/**
 * A login's card: the saved logins it may use, those saved for other websites (each only after a second question, which
 * stands in the card's place), then a new one's fields as its type asks, with what a save replaces, Decline and Save.
 */
@Composable
private fun LoginBody(card: NeedsCard, form: NeedsLoginForm, needs: NeedsHands) {
    val p = LocalPaper.current
    // The username is the card's again after a save that failed; what was typed as a secret is not kept.
    // It stays while the card scrolls away and back.
    var user by rememberSaveable { mutableStateOf(form.typed) }
    var pw by remember { mutableStateOf("") }
    var master by remember { mutableStateOf("") }
    var othersOpen by remember { mutableStateOf(false) }
    var typed by remember { mutableStateOf("") }
    // The login of another website picked from the list, by its id: gone from the list, the question is gone too.
    var picked by remember { mutableStateOf<String?>(null) }
    var fileError by remember { mutableStateOf<String?>(null) }
    val pick = rememberSecretFilePick({ pw = it; fileError = null }) { fileError = it }
    val confirming = form.others.firstOrNull { it.id == picked }
    if (confirming != null) return OtherLoginConfirm(confirming.confirm, onBack = { picked = null }, onYes = { picked = null; needs.send(card.key, confirming.press) })
    card.blocks.forEach { Block(it) }
    card.buttons.forEach { b -> SecondaryButton(onClick = { needs.tap(card.key, b) }, enabled = b.enabled, modifier = Modifier.fillMaxWidth()) { Text(b.label, color = p.text) } }
    if (form.usingOther) Busy(OtherLogins.SENDING)
    else if (form.others.isNotEmpty()) {
        Text(OtherLogins.OPEN, color = p.muted, fontSize = Type.s14,
            modifier = Modifier.clip(Radius.small).clickable(onClickLabel = if (othersOpen) tr("Hide the list") else tr("Show the list")) { othersOpen = !othersOpen }.padding(Space.s8))
        if (othersOpen) OtherLoginsList(form, typed, { typed = it }) { picked = it.id }
    }
    needs.desk.replacesLine(card.key, form.type, user)?.let { Muted(it) }
    Muted(form.lead)
    if (form.types.isNotEmpty()) Choice(form.typeLabel, form.type, form.types.map { it.id to it.label }) { needs.desk.choose(card.key, it) }
    form.username?.let { label ->
        Field(user, { user = it }, label = { Text(label) }, singleLine = true,
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email, autoCorrectEnabled = false),
            modifier = Modifier.fillMaxWidth().semantics { contentType = ContentType.Username })
    }
    if (form.multiline) {
        SecretBox(pw, { pw = it }, form.secret)
        TextButton(onClick = pick) { Text(tr("Pick its file"), color = p.text) }
        fileError?.let { Text(it, color = p.err, style = MaterialTheme.typography.bodyMedium) }
    } else PasswordField(pw, { pw = it }, form.secret)
    form.master?.let { PasswordField(master, { master = it }, it) }
    ButtonRow {
        SecondaryButton(onClick = { needs.send(card.key, NeedsDesk.NO) }, enabled = !form.busy) { Text(form.decline, color = p.text) }
        PrimaryButton({ needs.save(card.key, form.type, user, pw, master); pw = ""; master = "" }, enabled = pw.isNotEmpty() && !form.busy) { Text(form.save) }
    }
}

/**
 * The logins saved for other websites: a row each, with its name, username and website. A long list has a search
 * field above it and scrolls inside the card, so the new-login fields below stay near (OtherLogins).
 */
@Composable
private fun OtherLoginsList(form: NeedsLoginForm, typed: String, onTyped: (String) -> Unit, onPick: (NeedsOtherLogin) -> Unit) {
    val p = LocalPaper.current
    val long = form.searches
    val rows = form.shown(typed)
    Muted(OtherLogins.HEADING)
    if (long) Field(typed, onTyped, label = { Text(OtherLogins.SEARCH) }, singleLine = true,
        keyboardOptions = KeyboardOptions(autoCorrectEnabled = false), modifier = Modifier.fillMaxWidth())
    if (rows.isEmpty()) Muted(OtherLogins.NO_MATCH)
    else Column(
        Modifier.fillMaxWidth().then(if (long) Modifier.heightIn(max = 240.dp).verticalScroll(rememberScrollState()) else Modifier),
        verticalArrangement = Arrangement.spacedBy(Space.s8),
    ) {
        rows.forEach { e ->
            Column(Modifier.fillMaxWidth().raised(Radius.small).clickable(onClickLabel = OtherLogins.USE) { onPick(e) }.padding(horizontal = Space.s12, vertical = Space.s8)) {
                Text(e.label, color = p.text, fontSize = Type.s14, maxLines = 1, overflow = TextOverflow.Ellipsis)
                if (e.site.isNotBlank()) Text(e.site, color = p.muted, fontSize = Type.s12, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
    }
}

/**
 * The second question, in the card's place: only its button sends the answer, Back returns to the card. The button
 * takes a tap only after a moment, so that a second tap on a row of the list, which stood where it now is, answers nothing.
 */
@Composable
private fun OtherLoginConfirm(c: OtherLogins.Confirm, onBack: () -> Unit, onYes: () -> Unit) {
    val p = LocalPaper.current
    var armed by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) { delay(OtherLogins.CONFIRM_AFTER_MS); armed = true }
    Muted(c.lead)
    Text(c.login, color = p.text, style = MaterialTheme.typography.titleMedium)
    Muted(c.savedFor)
    Muted(c.on)
    Text(c.host, color = p.text, style = MaterialTheme.typography.titleMedium)
    Warning(c.warning)
    ButtonRow {
        SecondaryButton(onClick = onBack) { Text(OtherLogins.BACK, color = p.text) }
        PrimaryButton(onYes, enabled = armed) { Text(c.yes) }
    }
}

/** A warning, set apart in amber: that of a tool from a link, and that of a login used on another website; the app puts the sign in front. Closed, it keeps two lines in sight. */
@Composable
private fun Warning(text: String) {
    val p = LocalPaper.current
    Text("⚠️ $text", color = p.text, fontSize = Type.s14, maxLines = if (LocalCardOpen.current) Int.MAX_VALUE else 2, overflow = TextOverflow.Ellipsis,
        modifier = Modifier.fillMaxWidth().background(p.sunk, Radius.small).border(1.dp, p.warnLine, Radius.small).padding(Space.s12))
}

/**
 * The two columns of a tool's facts in a box [width] wide: the labels' is as wide as the [widestLabel], at most
 * 40% of the box; the values' is what is left after the [gap]. Together they never exceed the box.
 */
internal fun factColumns(width: Int, widestLabel: Int, gap: Int): Pair<Int, Int> {
    val label = widestLabel.coerceIn(0, (width * 0.4f).toInt().coerceAtLeast(0))
    return label to (width - label - gap).coerceAtLeast(0)
}

/**
 * The facts of a tool's card, as on the web page: rows of a faint label and its value, in two columns. A value takes
 * the width its column has and wraps inside it (an address, a checksum, a file's name), so nothing scrolls sideways.
 * [whole]: every value in full; without it each row keeps to one line, for a closed card.
 */
@Composable
private fun Facts(rows: List<ToolCard.Fact>, whole: Boolean = true) {
    val p = LocalPaper.current
    val lines = if (whole) Int.MAX_VALUE else 1
    Layout(
        content = {
            rows.forEach { f ->
                Text(f.label, color = p.faint, fontSize = Type.s14, maxLines = lines, overflow = TextOverflow.Ellipsis)
                Text(f.value, color = p.text, fontSize = Type.s14, maxLines = lines, overflow = TextOverflow.Ellipsis)
            }
        },
        modifier = Modifier.fillMaxWidth().background(p.sunk, Radius.small).padding(Space.s12),
    ) { measurables, constraints ->
        val gap = 12.dp.roundToPx()
        val between = 2.dp.roundToPx()
        val labels = measurables.filterIndexed { i, _ -> i % 2 == 0 }
        val values = measurables.filterIndexed { i, _ -> i % 2 == 1 }
        val widest = labels.maxOfOrNull { it.maxIntrinsicWidth(constraints.maxHeight) } ?: 0
        // In a card the width is given. Where it is not, the labels and the values are as wide as their text.
        val (labelWidth, valueWidth) = if (constraints.hasBoundedWidth) factColumns(constraints.maxWidth, widest, gap) else widest to Constraints.Infinity
        val label = labels.map { it.measure(Constraints(maxWidth = labelWidth)) }
        val value = values.map { it.measure(Constraints(maxWidth = valueWidth)) }
        val heights = label.indices.map { maxOf(label[it].height, value[it].height) }
        val width = if (constraints.hasBoundedWidth) constraints.maxWidth else labelWidth + gap + (value.maxOfOrNull { it.width } ?: 0)
        layout(constraints.constrainWidth(width), constraints.constrainHeight(heights.sum() + between * (heights.size - 1).coerceAtLeast(0))) {
            var y = 0
            label.indices.forEach { i ->
                label[i].placeRelative(0, y)
                value[i].placeRelative(labelWidth + gap, y)
                y += heights[i] + between
            }
        }
    }
}

/** A card of the list that fades in, fades away once decided, and lets the cards below move up into its place (#496). */
@Composable
private fun LazyItemScope.Moves(content: @Composable () -> Unit) =
    Box(Modifier.animateItem(fadeInSpec = Motion.enter(), placementSpec = Motion.enter(), fadeOutSpec = Motion.exit())) { content() }
