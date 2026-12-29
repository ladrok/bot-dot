package dev.botdot.app.data

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.datetime.TimeZone
import kotlinx.datetime.toLocalDateTime
import kotlin.random.Random
import kotlin.time.Clock
import kotlin.time.Instant

// Needs you as a list of cards a phone draws and nothing more (ADR 242, #1363): every card's words, its blocks and its
// buttons, and what each button does (the rules: NeedsCards.kt). Android's Needs you, the cards in its chats and the iPhone
// draw [NeedsState] and hand each tap back to [NeedsDesk].

/** Whose card it is, as its small mark draws it: the bot as it looks now, or the Chief. */
data class NeedsWho(val name: String, val color: String?, val outfit: JsonElement?)

/** When a card that folds ([NeedsCard.folds]) shows a block: always, or only once it is open. A phone that never folds shows both. */
enum class NeedsWhen { ALWAYS, OPEN }

/** How a block of a card is drawn: a line of text, muted or faint, a grey box (in a monospaced font: [CODE]), what goes above what comes, rows of facts, a warning in amber, a secret's row. */
enum class NeedsLook { TEXT, MUTED, FAINT, BOX, CODE, WAS_NOW, FACTS, WARNING, SECRET }

/**
 * One block of a card's body. [was]: what goes, struck, above [text] ([NeedsLook.WAS_NOW]). [label]: what a changed text
 * is, faint above it, and the label of a [NeedsLook.SECRET] row, whose [text] is dots until Show. On a card that folds
 * ([NeedsCard.folds]): [shows] says whether it waits for the card to open, and [more] is the faint line under it while the
 * card is closed, that says where the rest is. [small]: a muted line in the size of the line under the title.
 */
data class NeedsBlock(
    val look: NeedsLook, val text: String = "", val was: String = "", val label: String = "", val rows: List<ToolCard.Fact> = emptyList(),
    val shows: NeedsWhen = NeedsWhen.ALWAYS, val more: String? = null, val small: Boolean = false,
)

/** How a button is drawn: filled, outlined, as a link, or as a row of its own across the card. */
enum class NeedsButtonLook { PRIMARY, SECONDARY, LINK, WIDE }

/**
 * The question a tap asks before its answer goes: [text] (under [title]), answered with [yes], or with [other] where
 * there is a second answer, or Cancel. Pressed, [yes] is the button's own id and [other] the id with [NeedsDesk.OTHER].
 * [grave]: its yes trusts what no one checks again (a script's later changes), so a phone may draw it in its red.
 */
data class NeedsQuestion(val title: String?, val text: String, val yes: String, val other: String? = null, val grave: Boolean = false)

/**
 * A button of a card: what it reads now (its busy word while its answer goes), and whether it takes a tap. [tint]: a
 * filled answer in the asking bot's colour. [connecting]: pressed, and its yes makes a connection, which takes a while (#154).
 */
data class NeedsButton(
    val id: String, val label: String, val look: NeedsButtonLook, val enabled: Boolean = true, val ask: NeedsQuestion? = null, val tint: String? = null,
    val connecting: Boolean = false,
    /** The line that says what this answer does, under its label: the card draws its buttons full width (`answers`, docs/decisions/2026-12-22-the-ask-card-says-what-each-answer-does.md). */
    val line: String? = null,
)

data class NeedsOption(val id: String, val label: String)

/**
 * The new-login fields of a login's card (VaultTypes): the type, when the server keeps types, the username's label (null:
 * none), the secret's label, in a box of several lines when [multiline], and Bitwarden's master password when it is
 * locked ([master]). [lead] stands over these fields: where the secret goes, or "Or save a new one:". Save takes a tap only with a secret typed. Above them, "Use another saved login": the logins
 * saved for other websites ([others], OtherLogins), [usingOther] while the one picked is on its way.
 */
data class NeedsLoginForm(
    val types: List<NeedsOption>, val typeLabel: String, val type: String,
    val username: String?, val typed: String, val secret: String, val multiline: Boolean, val master: String?,
    val save: String, val decline: String, val busy: Boolean,
    val others: List<NeedsOtherLogin> = emptyList(), val usingOther: Boolean = false, val lead: String = "",
) {
    /** A list longer than [OtherLogins.SEARCH_ABOVE] gets a search field and scrolls inside the card. */
    val searches: Boolean get() = OtherLogins.hasSearch(others.map { it.login })
    /** The rows left for what was typed in the search, in the server's order. */
    fun shown(typed: String): List<NeedsOtherLogin> = if (searches) others.filter { OtherLogins.matches(it.login, typed) } else others
}

/**
 * A login saved for another website, as a row of "Use another saved login": its [label] and [site], the second question
 * before it is used ([confirm]), and the button id [NeedsDesk.press] takes once that question was answered with yes.
 */
data class NeedsOtherLogin(val login: OtherLogin, val confirm: OtherLogins.Confirm, val press: String) {
    val id: String get() = login.id
    val label: String get() = OtherLogins.label(login)
    val site: String get() = login.site
}

/** A locked Bitwarden's card: its master password and Unlock. */
data class NeedsUnlockForm(val label: String, val button: String)

/**
 * A bot's open question with a box for each of [questions] and its choices under it ([picks]), or, with [reply], one
 * box for the answer. Send posts them as one message. [of]: the reply that asks, by its run.
 */
data class NeedsAnswerForm(val questions: List<String>, val picks: List<List<String>>, val reply: Boolean, val send: String, val of: String = "")

/**
 * What goes on with the owner's passwords and is no one screen's: Bitwarden unlocking and logins being saved ([saving], by
 * their request). Android has one for the whole app, so that an unlock and a save outlive the screen they began on and the
 * Vault shows the same; the iPhone's screens each have their own. [say]: where the end of one is said; null, on the screen ([NeedsState.notice]).
 */
class NeedsSecrets(internal val say: ((String) -> Unit)? = null) {
    private val _unlocking = MutableStateFlow(false)
    val unlocking: StateFlow<Boolean> = _unlocking.asStateFlow()
    private val _unlockError = MutableStateFlow<String?>(null)
    /** Why the last unlock did not work, until the next try. */
    val unlockError: StateFlow<String?> = _unlockError.asStateFlow()
    private val _saving = MutableStateFlow<Set<String>>(emptySet())
    val saving: StateFlow<Set<String>> = _saving.asStateFlow()

    /** Bitwarden unlocked with its [master] password, and what came of it said with [told]. False when it did not unlock, or one is on its way. */
    @Throws(Exception::class)
    suspend fun unlock(api: Api, master: String, told: (String) -> Unit = { say?.invoke(it) }): Boolean {
        if (!_unlocking.compareAndSet(false, true)) return false
        _unlockError.value = null
        val error = try { runCatching { api.unlockBitwarden(master) }.exceptionOrNull()?.let(::unlockFailed) } finally { _unlocking.value = false }
        _unlockError.value = error
        told(error ?: tr("Bitwarden is unlocked"))
        return error == null
    }

    /** [send] saves the login of the request [id]: while it goes, its card is taken down. */
    internal suspend fun save(id: String, send: suspend () -> Unit): Throwable? {
        _saving.update { it + id }
        return try { runCatching { send() }.exceptionOrNull() } finally { _saving.update { it - id } }
    }
}

/** One card of Needs you. [inner]: one of the asks under a card of several. [done]: answered here, faded. [busy]: a line with a pulsing dot in the card's place. */
data class NeedsCard(
    val key: String, val who: NeedsWho?, val title: String, val meta: String?, val blocks: List<NeedsBlock>, val buttons: List<NeedsButton>,
    val failed: String? = null, val done: Boolean = false, val inner: Boolean = false, val busy: String? = null,
    val replyTo: ChatHit? = null,
    val login: NeedsLoginForm? = null, val unlock: NeedsUnlockForm? = null, val answer: NeedsAnswerForm? = null,
    /** The Chief's chat it waits in, opened by "Open chat" (a bot's plan for the Chief). */
    val chief: String? = null,
    /** A card that takes a password while it is busy unlocking or saving it, and so has no form for now. */
    val keepsSecret: Boolean = false,
    /** Where a phone folds cards (Android): closed until it is tapped, a few lines of each text. Never a card that is typed into. */
    val folds: Boolean = false,
) {
    /**
     * It takes or shows a secret: Bitwarden's master password, a login's password (also while it unlocks or saves), a
     * secret behind Show. While it stands on screen the phone keeps it out of the app switcher's preview, as Android's
     * `Secure` does on Needs you (#2462).
     */
    val secret: Boolean get() = keepsSecret || unlock != null || login != null || blocks.any { it.look == NeedsLook.SECRET }
}

/**
 * Needs you at one moment. [approveAll]: what the one button above the cards reads ("Approve 3"), null without it;
 * [approveAllLine]: what it leaves for the cards' own buttons. [allDone]: the line of an empty list. [notice]: a
 * message for a moment, new with each [noticeId]. [leave]: the last card was answered here, back where Needs you was
 * opened from (NeedsLeave).
 */
data class NeedsState(
    val cards: List<NeedsCard> = emptyList(), val loaded: Boolean = false, val allDone: String? = null,
    val approveAll: String? = null, val approveAllLine: String? = null,
    val notice: String? = null, val noticeId: Int = 0, val leave: Boolean = false,
    /** "Approve N" was pressed and its answers are on their way: it takes no second tap. */
    val approving: Boolean = false,
    /** How many cards stand open, once the lists were read since the screen opened; -1 before. */
    val open: Int = -1,
    /**
     * The cards a message may name (`cards`, ADR 252; [NamedCards.of]), those answered here among them, faded. On Needs
     * you, every card; in a chat ([NeedsDesk] with its chat), also the asks and requests named there that stand elsewhere.
     */
    val named: List<NeedsCard> = emptyList(),
)

/**
 * The answers of a card of several questions as one message (lib/choices.js): each question, then its answer on a line
 * `→ answer`, `→ –` for one left empty.
 */
fun questionsAnswer(questions: List<String>, answers: List<String>): String =
    questions.mapIndexed { i, q -> "$q\n→ ${answers.getOrNull(i).orEmpty().trim().ifEmpty { "–" }}" }.joinToString("\n\n")

/**
 * The answers the owner typed or picked on a card of questions and has not sent (#1545). A card leaves the screen while
 * its chat works or scrolls and comes back as a new one, so its answers are kept here, by card ([key]: the reply it is
 * under and its questions), until it is sent ([drop]) or no longer asked.
 */
class CardDrafts(private val most: Int = 100) {
    private val kept = LinkedHashMap<String, List<String>>()

    fun key(of: String?, questions: List<String>): String = "${of.orEmpty()}\n${questions.joinToString("\n")}"

    /** What was typed on the card, one answer per question; blanks when nothing was. */
    fun of(key: String, size: Int): List<String> = kept[key]?.takeIf { it.size == size } ?: List(size) { "" }

    /** Remembers what stands in the card's boxes; a card with every box empty keeps nothing. */
    fun put(key: String, answers: List<String>) {
        kept.remove(key)
        if (answers.all { it.isEmpty() }) return
        kept[key] = answers.toList()
        while (kept.size > most) kept.remove(kept.keys.first()) // the oldest card of long ago
    }

    fun drop(key: String) { kept.remove(key) }
}

/** The cards as they stand on screen: a card of several with its asks' own cards under it ([NeedsCard.inner]) is one of them. */
fun needsGroups(cards: List<NeedsCard>): List<List<NeedsCard>> {
    val groups = mutableListOf<MutableList<NeedsCard>>()
    for (c in cards) if (c.inner && groups.isNotEmpty()) groups.last() += c else groups += mutableListOf(c)
    return groups
}

/** Why Bitwarden did not unlock, in the app's words. */
fun unlockFailed(e: Throwable): String = if (e.message.orEmpty().contains("not right")) tr("Wrong master password") else e.message ?: tr("That didn't work")

/** Why a login was not saved, in the app's words: Bitwarden locked, a wrong master password, or the server's reason. */
fun loginNotSaved(e: Throwable): String = when {
    e is ApiException && e.status == 423 -> tr("Bitwarden is locked: enter your master password too.")
    e.message.orEmpty().contains("not right") -> tr("Wrong master password, login not saved")
    else -> tr("Login not saved: {why}", "why" to (e.message ?: tr("that didn't work")))
}

/** A new key for a message the owner sends (docs/api.md `key`). */
internal fun newMessageKey(): String = Random.nextBytes(16).joinToString("") { (it.toInt() and 0xff).toString(16).padStart(2, '0') }

/**
 * Needs you for one botdot, once for Android and the iPhone (ADR 377): the shared [Store]'s parts as cards ([state]), and
 * each answer sent through [api]. What was answered here stays, faded, until the screen closes; why an answer did not go stays on
 * its card until the next tap on it. [time] says a moment the server wrote, as the phone shows times ("13:52").
 *
 * With a [chat] ("chief", a bot's id, or "group:<id>"), the cards that wait at the end of that chat ([ChatPlace]): no plan, no question and no "Approve all"; a tile the bot suggested for the Board
 * too; whose card it is only in the Chief's and a group's chat; and one answered here just leaves (#2099), but stays,
 * faded, in [NeedsState.named] for the message that names it. A chat's cards are read by who keeps the [store]; Needs you
 * reads them itself as it opens.
 *
 * [secrets]: the passwords on their way, shared where the phone keeps them beyond a screen. [openApps]: opens the Apps
 * screen for the card of that id, on a phone that has one to open: only there has a card whose button is "Open Apps" that button.
 */
class NeedsDesk(
    private val store: Store, private val api: Api, scope: CoroutineScope, chat: String? = null, private val secrets: NeedsSecrets = NeedsSecrets(),
    private val openApps: ((String) -> Unit)? = null, private val time: (String) -> String = { "" },
) {
    private val place = chat?.let(::ChatPlace)
    private val job = SupervisorJob(scope.coroutineContext[Job])
    private val own = CoroutineScope(scope.coroutineContext + job)

    private data class Done(val key: String, val who: NeedsWho?, val title: String, val label: String)

    /** What the owner did on this screen, beside what botdot says. */
    private data class Local(
        val done: List<Done> = emptyList(),
        val failures: Map<String, String> = emptyMap(),
        val pressing: Map<String, String> = emptyMap(),
        val types: Map<String, String> = emptyMap(),
        val typed: Map<String, String> = emptyMap(),
        val revealed: Map<String, String> = emptyMap(),
        val runs: Map<String, Run> = emptyMap(),
        val fresh: Boolean = false,
        val notice: String? = null,
        val noticeId: Int = 0,
        val leave: Boolean = false,
        val approving: Boolean = false,
    )

    private val local = MutableStateFlow(Local())
    private var actions: Map<String, Map<String, suspend () -> String?>> = emptyMap()
    private var approveAllAction: (suspend () -> Unit)? = null

    private class Parts(val needs: Needs?, val bots: List<Bot>?, val chief: ChiefOverview?, val dash: Dashboard?, val version: VersionInfo?)

    private val parts: Flow<Parts> = combine(store.needs.value, store.bots.value, store.chief.value, store.dashboard.value, store.version.value) { n, b, c, d, v -> Parts(n, b, c, d, v) }
    private class Names(val cardGroups: Map<String, GroupRef>, val groups: List<Group>?, val chief: String)
    private val names: Flow<Names> = combine(store.cardGroups.value, store.groups.value, store.chiefName) { cg, g, c -> Names(cg, g, c) }
    /** What happens elsewhere to a card: its Connect, and the passwords on their way. */
    private class Going(val connects: Map<String, Connects.At>, val unlocking: Boolean, val unlockError: String?, val saving: Set<String>)
    private val going: Flow<Going> = combine(store.connects.at, secrets.unlocking, secrets.unlockError, secrets.saving) { c, u, e, s -> Going(c, u, e, s) }

    // In a chat: the ids of the cards each of its messages names, which stand under those messages and not at its end.
    private val named = MutableStateFlow<List<List<String>>>(emptyList())

    // A question's answer keeps its key while its text is the same: sent again after a failed send, it is not a second message.
    private val sentKeys = mutableMapOf<String, Pair<String, String>>()
    private var answerActions: Map<String, suspend (List<String>) -> Unit> = emptyMap()

    /** Needs you as it is now, after every change of what botdot says or the owner does here: at once from what the [store] holds. */
    val state: StateFlow<NeedsState> = combine(parts, names, local, named, going) { p, n, l, x, g -> build(p, n, l, x, g) }.stateIn(own, SharingStarted.Eagerly, build(
        Parts(store.needs.value.value, store.bots.value.value, store.chief.value.value, store.dashboard.value.value, store.version.value.value),
        Names(store.cardGroups.value.value, store.groups.value.value, store.chiefName.value), local.value, named.value,
        Going(store.connects.at.value, secrets.unlocking.value, secrets.unlockError.value, secrets.saving.value)))

    /**
     * In a chat: the cards each of its messages names ([NamedCards.newest]); they stand under those messages, not at its
     * end, several asks of one run a message names as one card (#2414).
     */
    fun namedHere(lists: List<List<String>>) { named.value = lists }

    private var seen = false
    private var leaving: Job? = null

    init {
        // The questions' runs: their choices, read once each. A chat has no question among its cards, and nothing to leave.
        if (place == null) own.launch { store.bots.value.collect { bots -> bots?.let { askedRuns(it) } } }
        // The last open card answered here: back where Needs you was opened from, after a moment (NeedsLeave).
        if (place == null) own.launch {
            state.map { it.open }.distinctUntilChanged().collect { open ->
                if (open < 0) return@collect
                leaving?.cancel()
                val step = NeedsLeave.step(seen, open, local.value.done.isNotEmpty())
                seen = step.seen
                if (step.leave) leaving = own.launch { delay(NeedsLeave.DELAY_MS); local.update { it.copy(leave = true) } }
            }
        }
        if (place == null) own.launch { load(); local.update { it.copy(fresh = true) } }
    }

    /** Pull to refresh, and after an answer: every list Needs you reads, at once. */
    @Throws(Exception::class)
    suspend fun load() = coroutineScope {
        listOf(store.needs, store.bots, store.chief, store.dashboard, store.groups).forEach { launch { it.refresh() } }
    }

    /**
     * A tap on the button [button] of the card [key]. Its answer goes, the lists are read again, and the card says
     * why when it did not go. Returns the address to open in the browser, for a Connect that has a sign-in page.
     */
    @Throws(Exception::class)
    suspend fun press(key: String, button: String): String? {
        val act = actions[key]?.get(button) ?: return null
        if (key in local.value.pressing) return null
        local.update { it.copy(pressing = it.pressing + (key to button), failures = it.failures - key) }
        try {
            return act()
        } catch (e: kotlinx.coroutines.CancellationException) {
            throw e
        } catch (e: Exception) {
            refused(key, e)
            return null
        } finally {
            local.update { it.copy(pressing = it.pressing - key) }
        }
    }

    /** "Approve N": every job and memory change a card shows in words, at once, then the lists once (#1112). */
    @Throws(Exception::class)
    suspend fun approveAll() {
        val act = approveAllAction ?: return
        if (local.value.approving) return
        local.update { it.copy(approving = true) }
        try { act() } finally { local.update { it.copy(approving = false) } }
    }

    /** The type picked on a login's card: its fields follow it. */
    fun choose(key: String, type: String) = local.update { it.copy(types = it.types + (key to type)) }

    /**
     * A login's new fields saved (VaultTypes): the card is taken down while it saves, and comes back as it was left when it
     * failed. Returns whether it was saved: until then the phone keeps what was typed, so a failed save loses nothing.
     */
    @Throws(Exception::class)
    suspend fun saveLogin(key: String, type: String, username: String, secret: String, master: String): Boolean {
        val r = store.needs.value.value?.requests?.firstOrNull { "r:${it.id}" == key } ?: return false
        if (r.id in secrets.saving.value) return false
        val features = store.version.value.value?.features
        local.update { it.copy(types = it.types + (key to type), typed = it.typed + (key to username), failures = it.failures - key) }
        val sent = VaultTypes.sent(type, username, features)
        // A save of the login it replaces names it, so the server updates that item (LoginReplaces). The card stays down until the list is read again.
        var error: Throwable? = null
        secrets.save(r.id) {
            error = runCatching { api.answerRequest(r.id, VaultTypes.requestSave(sent, secret, master, LoginReplaces.idSent(r, sent))) }.exceptionOrNull()
            runCatching { store.needs.refresh() }
        }
        val why = error?.let(::loginNotSaved)
        // On its card, where its fields are empty again, and over whatever is on screen when the card's own screen was left.
        if (why != null) { fail(key, why); secrets.say?.invoke(why) }
        else told(tr("Saved. {botName} will continue.", "botName" to (r.bot?.name ?: tr("The bot"))))
        return why == null
    }

    /**
     * The line above a login's new fields when a save, as [type] and [username] would send it, replaces the login already
     * shared with its bot (LoginReplaces); null when it replaces none.
     */
    fun replacesLine(key: String, type: String, username: String): String? {
        val r = store.needs.value.value?.requests?.firstOrNull { "r:${it.id}" == key } ?: return null
        return LoginReplaces.line(r, VaultTypes.sent(type, username, store.version.value.value?.features))
    }

    /** Bitwarden's master password: unlocked, the bots can use the saved logins. Returns whether it unlocked: a wrong one stays typed. */
    @Throws(Exception::class)
    suspend fun unlock(master: String): Boolean {
        if (secrets.unlocking.value) return false
        val unlocked = secrets.unlock(api, master, ::told)
        runCatching { load() }
        return unlocked
    }

    /**
     * The answers typed on a question's card ([NeedsAnswerForm]) go to its bot as one message, as the chat sends them.
     * Returns whether they went: until then the phone keeps what was typed.
     */
    @Throws(Exception::class)
    suspend fun answer(key: String, answers: List<String>): Boolean {
        val act = answerActions[key] ?: return false
        if (key in local.value.pressing) return false
        local.update { it.copy(pressing = it.pressing + (key to SEND), failures = it.failures - key) }
        try {
            act(answers)
            return local.value.done.any { it.key == key }
        } catch (e: kotlinx.coroutines.CancellationException) {
            throw e
        } catch (e: Exception) {
            refused(key, e)
            return false
        } finally {
            local.update { it.copy(pressing = it.pressing - key) }
        }
    }

    /**
     * Back in the app after a Connect's sign-in page: how each Connect that waits stands. Connected, or answered elsewhere
     * meanwhile: the card goes with the next list. Failed or expired: its button again.
     */
    @Throws(Exception::class)
    suspend fun back() = store.connects.check(api)

    /** The sign-in page [press] returned for the card [key] could not be opened on the phone: its button says Try again. */
    fun notOpened(key: String) { store.needs.value.value?.asks?.firstOrNull { "a:${it.id}" == key }?.let { store.connects.notOpened(it) } }

    fun close() = job.cancel()

    private fun keyOf(card: String, text: String): String =
        (sentKeys[card]?.takeIf { it.first == text } ?: (text to newMessageKey()).also { sentKeys[card] = it }).second

    private fun tell(text: String) = local.update { it.copy(notice = text, noticeId = it.noticeId + 1) }
    /** Said where the phone says how a password's work ended: over whatever is on screen by then, or here. */
    private fun told(text: String) = secrets.say?.invoke(text) ?: tell(text)

    private suspend fun askedRuns(bots: List<Bot>) {
        val ids = bots.flatMap { it.asks?.runs.orEmpty() }.distinct().filter { it !in local.value.runs }
        for (id in ids) runCatching { api.run(id) }.onSuccess { r -> local.update { it.copy(runs = it.runs + (id to r)) } }
    }

    /** An answer recorded on its card: faded, with what the owner said. A chat keeps no line of it (#2099). */
    private fun record(key: String, who: NeedsWho?, title: String, label: String) {
        local.update { l -> l.copy(done = if (l.done.any { it.key == key }) l.done else l.done + Done(key, who, title, label), failures = l.failures - key) }
    }

    /** Why an answer did not go, on its card until the next tap on it. */
    private fun fail(key: String, why: String?) = local.update { it.copy(failures = it.failures + (key to (why ?: tr("That didn't work")))) }

    /** An answer that did not go: the card says why. Botdot refused it: the lists are read again too, for it may be answered elsewhere already. */
    private suspend fun refused(key: String, e: Exception) {
        fail(key, e.message)
        if ((e as? ApiException)?.status in 400..499) after()
    }

    /** The card [key] left the screen: a secret it showed is forgotten, and Show asks for it again. */
    fun hide(key: String) = local.update { it.copy(revealed = it.revealed - key.removePrefix("a:")) }

    private suspend fun after() { runCatching { load() } }

    private fun build(p: Parts, n: Names, l: Local, namedLists: List<List<String>>, going: Going): NeedsState {
        val connects = going.connects
        val except = namedLists.flatten().toSet()
        val acts = mutableMapOf<String, MutableMap<String, suspend () -> String?>>()
        val answers = mutableMapOf<String, suspend (List<String>) -> Unit>()
        val features = p.version?.features
        val bots = p.bots.orEmpty()
        val needs = p.needs
        val decided = l.done.map { it.key }
        val chief = NeedsWho(ChiefName.named(n.chief), CHIEF_COLOR, FigureDef.CHIEF)
        val groupName = { g: GroupRef? -> g?.let { ref -> n.groups?.firstOrNull { it.id == ref.id }?.name ?: ref.name } }
        // In a chat the group is the chat itself: a card names its bot alone.
        val inGroup = { who: NeedsWho, g: GroupRef? -> if (place != null) who else who.copy(name = nameInGroup(who.name, groupName(g))) }
        val whoOf = { id: String?, name: String -> bots.firstOrNull { it.id == id }.let { b -> NeedsWho(name, b?.color, b?.outfit) } }
        val whoRef = { b: BotRef -> whoOf(b.id, b.name).let { w -> if (w.color == null) w.copy(color = b.color) else w } }
        val botWho = { b: Bot -> NeedsWho(b.name, b.color, b.outfit) }
        val cards = mutableListOf<NeedsCard>()
        // In a chat: the keys of the cards built only for a message that names them, not for its end.
        val aside = mutableSetOf<String>()

        fun on(key: String, id: String, act: suspend () -> String?) { acts.getOrPut(key) { mutableMapOf() }[id] = act }
        // The buttons of a card while one of its answers goes: the pressed one says so, none takes a tap.
        fun buttons(key: String, list: List<NeedsButton>, connects: Boolean = false): List<NeedsButton> {
            val pressed = l.pressing[key] ?: return list
            return list.map { b ->
                val making = b.id == pressed && connects && b.id != NO
                b.copy(enabled = false, label = if (b.id == pressed) busyWord(b.label, making) else b.label, connecting = making)
            }
        }
        fun card(c: NeedsCard, connects: Boolean = false) { cards += c.copy(buttons = buttons(c.key, c.buttons, connects), failed = c.failed ?: l.failures[c.key]) }
        // A yes or a no that the server answers with its words: recorded with them, then the lists again.
        fun decide(key: String, who: NeedsWho?, title: String, yes: Boolean, label: String? = null, send: suspend () -> Answered?): suspend () -> String? = {
            val said = send()
            record(key, who, title, answeredLabel(answeredWord(label, said, yes), said?.carriesOn.takeIf { yes }))
            after()
            null
        }
        val yesNo = { yes: String, no: String -> listOf(NeedsButton(NO, no, NeedsButtonLook.SECONDARY), NeedsButton(YES, yes, NeedsButtonLook.PRIMARY)) }

        // Questions first, as on the web page: a bot waits for words, not for an OK.
        if (place == null) {
            for (b in bots) questionCards(b, l, decided, botWho(b), ::on, { c -> card(c) }) { key, send -> answers[key] = send }
            cards += groupQuestions(n.groups.orEmpty(), waitingOf(bots, p.chief, needs, p.dash, n.cardGroups), bots)
        }

        // Logins and payments the bots asked for, and a locked Bitwarden.
        val requests = needs?.requests.orEmpty()
        val bw = needs?.bitwarden
        val locked = bw?.configured == true && !bw.unlocked
        if (locked && (place == null || place.bitwarden(bw))) {
            val key = BITWARDEN
            if (going.unlocking) cards += NeedsCard(key, null, tr("Bitwarden is locked"), null, emptyList(), emptyList(), busy = tr("Unlocking Password Manager…"), keepsSecret = true)
            else cards += NeedsCard(key, bw.wantedBy?.let { whoOf(it.id, it.name) }, tr("Bitwarden is locked"), null,
                listOfNotNull(
                    NeedsBlock(NeedsLook.MUTED, bw.wantedBy?.let { tr("{name} needs a saved login. Unlock Bitwarden so bots can use your logins.", "name" to it.name) }
                        ?: tr("Bots can't use your saved logins until you unlock it. The master password is only kept in botdot's memory, never saved.")),
                ), emptyList(), failed = going.unlockError, unlock = NeedsUnlockForm(tr("Master password"), tr("Unlock")))
        }
        for (r in requests) {
            val key = "r:${r.id}"
            if (key in decided) continue
            if (place != null && !place.request(r, except)) { if (r.id in except) aside += key else continue }
            val who = inGroup(if (r.bot == null && r.from == "chief") chief else whoOf(r.bot?.id, r.bot?.name ?: tr("A bot")), r.group)
            val botName = r.bot?.name ?: tr("The bot")
            val title = if (r.kind == "card") tr("Pay on {site}", "site" to r.site) else tr("A login for {site}", "site" to r.site)
            // In a chat its answer is the faded line under the message that named it, as any other card's; on Needs you it is said once.
            val answer = { done: String, body: kotlinx.serialization.json.JsonObject ->
                suspend { api.answerRequest(r.id, body); if (place != null) record(key, who, title, done) else tell(done); after(); null }
            }
            val decline = answer(tr("Declined"), buildJsonObject { put("action", "decline") })
            if (r.kind == "card") {
                val with = r.card?.let { "${it.name}${it.last4?.let { l4 -> " ••$l4" } ?: ""}" } ?: tr("a saved card")
                on(key, YES, answer(tr("Allowed for this task"), buildJsonObject { put("action", "approve") }))
                on(key, NO, decline)
                card(NeedsCard(key, who, title, null, listOfNotNull(
                    NeedsBlock(NeedsLook.MUTED, tr("With {card}{amount}.", "card" to with, "amount" to if (r.amount.isNotBlank()) ", ${r.amount}" else "")),
                    r.reason.takeIf { it.isNotBlank() }?.let { NeedsBlock(NeedsLook.MUTED, "“$it”") },
                    NeedsBlock(NeedsLook.MUTED, tr("Your OK covers this task, this card and this site for 15 minutes. The bot never sees the card number.")),
                ), yesNo(tr("Allow"), tr("Decline"))))
                continue
            }
            if (r.id in going.saving) { cards += NeedsCard(key, who, title, null, emptyList(), emptyList(), busy = tr("Saving login…"), keepsSecret = true); continue }
            val type = l.types[key] ?: VaultTypes.of(r.type).id
            val fields = VaultTypes.requestFields(type, features)
            val usable = r.existing.filter { !it.allowed }
            usable.forEach { e -> on(key, "use:${e.id}", answer(tr("{name} can use it now", "name" to botName), buildJsonObject { put("action", "allow"); put("loginId", e.id) })) }
            // A login saved for another website: pressed only after its second question (OtherLogins.confirm).
            val others = OtherLogins.of(r).map { e ->
                on(key, "$OTHER_LOGIN${e.id}", answer(tr("{name} can use it on {site} now", "name" to botName, "site" to r.site), buildJsonObject { put("action", "allow"); put("loginId", e.id) }))
                NeedsOtherLogin(e, OtherLogins.confirm(r, e, who.name), "$OTHER_LOGIN${e.id}")
            }
            on(key, NO, decline)
            val blocks = buildList {
                if (r.reason.isNotBlank()) add(NeedsBlock(NeedsLook.MUTED, "“${r.reason}”"))
                if (usable.isNotEmpty()) add(NeedsBlock(NeedsLook.MUTED, tr("Let it use a login you already saved:")))
            }
            val uses = usable.map { e -> NeedsButton("use:${e.id}", tr("Use {name}", "name" to e.name + (if (e.username.isNotBlank()) " (${e.username})" else "")), NeedsButtonLook.WIDE) }
            val lead = if (usable.isNotEmpty()) tr("Or save a new one:") else tr("It goes straight into your vault{where}. The bot never sees the password.", "where" to if (locked) " (Bitwarden)" else "")
            val declines = l.pressing[key] == NO
            card(NeedsCard(key, who, title, null, blocks, uses,
                login = NeedsLoginForm(
                    if (VaultTypes.shows(features)) VaultTypes.options(features, r.type).map { NeedsOption(it.first, it.second) } else emptyList(),
                    VaultTypes.CONTROL, type, fields.username, l.typed[key] ?: r.username, fields.secret, fields.multiline,
                    if (locked) tr("Bitwarden master password (it's locked)") else null, tr("Save"), tr("Decline").let { if (declines) busyWord(it) else it }, key in l.pressing,
                    others, l.pressing[key]?.startsWith(OTHER_LOGIN) == true, lead,
                )))
        }

        // Jobs and their changes: what a card shows is what its yes approves.
        val waitingJobs = jobsLeft(bots.flatMap { b -> b.jobs.filter { it.waits }.map { b to it } }
            .filter { (b, j) -> place == null || place.job(b, j, n.cardGroups[CardGroups.jobKey(b.id, j.id)]) }, decided)
        for ((b, j) in waitingJobs) {
            val key = jobKey(b, j)
            val who = inGroup(botWho(b), n.cardGroups[CardGroups.jobKey(b.id, j.id)])
            val c = jobCard(j)
            val script = c.script != null
            val asked = { text: String -> if (script) tr("Then the AI is asked: {text}", "text" to text) else text }
            val blocks = buildList {
                // The change in its proposer's sentence: on a closed card it stands for what goes and what comes.
                c.summary?.let { add(NeedsBlock(NeedsLook.TEXT, it, more = SEE_FULL_CHANGE)) }
                val rest = if (showsFull(c, open = false)) NeedsWhen.ALWAYS else NeedsWhen.OPEN
                c.scriptWas?.let { was -> add(NeedsBlock(NeedsLook.FAINT, tr("Approved script"), shows = rest)); add(NeedsBlock(NeedsLook.CODE, was.ifBlank { tr("(empty)") }, shows = rest)); if (script) add(NeedsBlock(NeedsLook.FAINT, tr("New script"), shows = rest)) }
                c.script?.let { add(NeedsBlock(NeedsLook.CODE, it.ifBlank { tr("(empty)") }, shows = rest)) }
                val promptWas = c.promptWas
                if (promptWas != null) add(NeedsBlock(NeedsLook.WAS_NOW, c.prompt.takeIf { it.isNotBlank() }?.let(asked).orEmpty(), asked(promptWas), shows = rest))
                else if (c.prompt.isNotBlank()) add(NeedsBlock(NeedsLook.BOX, asked(c.prompt), shows = if (script) NeedsWhen.OPEN else rest))
                c.also.forEach { add(NeedsBlock(NeedsLook.FAINT, it, shows = rest)) }
                if (j.assessment.isNotBlank()) add(NeedsBlock(NeedsLook.MUTED, j.assessment, shows = NeedsWhen.OPEN))
                c.line?.takeIf { it.isNotBlank() }?.let { add(NeedsBlock(NeedsLook.MUTED, it, small = true)) }
            }
            on(key, YES, decide(key, who, c.title, true) { api.approveJob(b.id, j.id, true) })
            on(key, NO, decide(key, who, c.title, false) { api.approveJob(b.id, j.id, false) })
            on(key, ALWAYS, decide(key, who, c.title, true, tr("Always approved")) { api.approveJob(b.id, j.id, true, always = true) })
            // "Always approve" a job: approve it and trust its later changes. A script only after the warning.
            val always = NeedsButton(ALWAYS, tr("Always approve"), NeedsButtonLook.SECONDARY,
                ask = if (j.touchesScript) NeedsQuestion(tr("Always approve \"{name}\"?", "name" to j.name), scriptWarningText(b.name), tr("Always approve"), grave = true) else null)
            card(NeedsCard(key, who, c.title, c.meta, blocks, listOf(NeedsButton(NO, c.no, NeedsButtonLook.SECONDARY), always, NeedsButton(YES, c.yes, NeedsButtonLook.PRIMARY)), folds = true), connects = j.createsConnection)
        }

        // Memory changes.
        val memory = needs?.memory.orEmpty().filter { "m:${it.id}" !in decided && (place == null || place.memory(it)) }
        val memWho = { m: MemoryChange -> inGroup(whoOf(m.botId, bots.firstOrNull { it.id == m.botId }?.name ?: m.bot?.name ?: tr("A bot")), m.group) }
        for (m in memory) {
            val key = "m:${m.id}"
            val c = memoryCard(m, features)
            val who = memWho(m)
            val blocks = if (c.was != null && c.now.isNotEmpty() && c.oneBlock) listOf(NeedsBlock(NeedsLook.WAS_NOW, c.now, c.was))
                else listOfNotNull(c.was?.let { NeedsBlock(NeedsLook.BOX, it) }, c.now.takeIf { it.isNotEmpty() }?.let { NeedsBlock(NeedsLook.BOX, it) })
            on(key, YES, decide(key, who, c.title, true) { api.settleMemoryChange(m.id, true) })
            on(key, NO, decide(key, who, c.title, false) { api.settleMemoryChange(m.id, false) })
            card(NeedsCard(key, who, c.title, c.meta, blocks, yesNo(c.yes, c.no), folds = true))
        }

        // A tile of the Board with a script, or a change to one: it runs on the botdot, so it waits for the owner.
        val tiles = tilesLeft(p.dash?.waiting.orEmpty().filter { t -> place == null || place.tile(t, n.cardGroups[CardGroups.tileKey(t.id)]) }, decided)
        // In a chat they come last, after the tiles the bot suggested, as on Android.
        fun tileCards() { for (t in tiles) {
            val key = tileKey(t)
            val who = bots.firstOrNull { it.id == t.bot }?.let(botWho).let { if (it == null && place != null) null else inGroup(it ?: chief, n.cardGroups[CardGroups.tileKey(t.id)]) }
            val c = tileCard(t)
            val blocks = buildList {
                if (c.scriptsWas.isNotEmpty()) {
                    add(NeedsBlock(NeedsLook.FAINT, if (c.scriptsWas.size == 1) tr("Approved script") else tr("Approved scripts")))
                    c.scriptsWas.forEach { add(NeedsBlock(NeedsLook.CODE, it.ifBlank { tr("(empty)") })) }
                    if (c.scripts.isNotEmpty()) add(NeedsBlock(NeedsLook.FAINT, if (c.scripts.size == 1) tr("New script") else tr("New scripts")))
                }
                c.scripts.forEach { add(NeedsBlock(NeedsLook.CODE, it.ifBlank { tr("(empty)") })) }
                c.line?.takeIf { it.isNotBlank() }?.let { add(NeedsBlock(NeedsLook.MUTED, it, small = true)) }
            }
            on(key, YES, decide(key, who, c.title, true) { api.approveTile(t.id, true) })
            on(key, NO, decide(key, who, c.title, false) { api.approveTile(t.id, false) })
            card(NeedsCard(key, who, c.title, c.meta, blocks, yesNo(c.yes, c.no), folds = true))
        } }
        if (place == null) tileCards()

        // Permissions, skills, tools, changed bots, connected apps' actions, the Vault's switches: one card per run (#277).
        val askWho = { a: Ask -> inGroup(a.bot?.let(whoRef) ?: chief, a.group) }
        // Whose card it says: in a chat, the Chief's own card names no one, as on Android.
        val askShown = { a: Ask -> askWho(a).takeUnless { place != null && a.bot == null } }
        val asks = needs?.asks.orEmpty().filter { "a:${it.id}" !in decided && (place == null || place.ask(it, except)) }
        // One card, or the card of one run's asks with each ask's own card under it (#277).
        fun askCardOf(ac: AskCard, key: String = ac.key) { when (ac) {
            is AskCard.One -> askCard(ac.ask, askWho(ac.ask), false, l, connects, features, ::on, ::card, ::decide)
            is AskCard.Several -> {
                val all = { yes: Boolean ->
                    suspend {
                        val r = api.answerAskBatch(ac.id, yes, ac.asks.map { it.id })
                        for (d in r.done) {
                            val a = ac.asks.firstOrNull { it.id == d.id } ?: continue
                            if (d.error != null) fail("a:${a.id}", d.error) else record("a:${a.id}", askShown(a), askTitle(a), answeredLabel(answeredWord(null, d.answered, yes), d.answered?.carriesOn.takeIf { yes }))
                        }
                        after()
                        null
                    }
                }
                on(key, YES, all(true))
                on(key, NO, all(false))
                val allows = ac.asks.any { it.batch?.own != true && !it.rowsCut }
                card(NeedsCard(key, askShown(ac.asks.first()), ac.title.ifBlank { trn(ac.asks.size, "{n} thing waits for your OK", "{n} things wait for your OK") }, null,
                    listOfNotNull(batchOwnLine(ac.asks)?.let { NeedsBlock(NeedsLook.MUTED, it) }),
                    if (allows) yesNo(tr("Allow all"), tr("Decline all")) else listOf(NeedsButton(NO, tr("Decline all"), NeedsButtonLook.SECONDARY))))
                ac.asks.forEach { askCard(it, askWho(it), true, l, connects, features, ::on, ::card, ::decide) }
            }
        } }
        // In a chat, the asks each message of it names: their cards for that message, wherever they stand, several asks of
        // one run that it names as one card of their own (#2414), keyed apart from the
        // card of that run's other asks at the chat's end. An ask two messages name is drawn once, with the first.
        if (place != null) {
            val left = needs?.asks.orEmpty().filter { "a:${it.id}" !in decided && it.id in except && !place.ask(it, except) }
            val drawnHere = mutableSetOf<String>()
            for (ids in namedLists) for (ac in askCards(left.filter { it.id in ids && drawnHere.add(it.id) })) {
                val before = cards.size
                askCardOf(ac, if (ac is AskCard.Several) "b:${ac.id}:${ac.asks.first().id}" else ac.key)
                cards.drop(before).forEach { aside += it.key }
            }
        }
        for (ac in askCards(asks)) askCardOf(ac)

        // A tile a bot suggested for the Board: in its own chat alone, Add or No.
        if (place != null) for (x in p.dash?.suggestions.orEmpty().filter { place.suggestion(it) && "s:${it.id}" !in decided }) {
            val key = "s:${x.id}"
            on(key, YES, decide(key, null, x.tile.title, true, tr("On your Board")) { api.answerSuggestion(x.id, true) })
            on(key, NO, decide(key, null, x.tile.title, false, tr("Not added")) { api.answerSuggestion(x.id, false) })
            card(NeedsCard(key, null, tr("Put “{title}” on your Board?", "title" to x.tile.title), x.reason.ifBlank { null },
                x.tile.scripts.map { NeedsBlock(NeedsLook.CODE, it) }, yesNo(tr("Add"), tr("No")), folds = x.tile.scripts.isNotEmpty()))
        }
        if (place != null) tileCards()

        // A bot's plan for the Chief: nothing happens until the owner approves it. Not in a chat.
        if (place == null) for (c in p.chief?.chats.orEmpty().filter { it.waiting != null && "p:${it.id}" !in decided }) {
            val key = "p:${c.id}"
            val w = c.waiting!!
            val from = w.from
            val who = whoOf(from.id, from.name)
            val title = tr("A plan for the Chief: {title}", "title" to c.title)
            on(key, YES, decide(key, who, title, true, tr("Approved · the Chief is on it")) { api.sendToChief(c.id, PLAN_APPROVAL, emptyList()); null })
            on(key, NO, decide(key, who, title, false) { api.dismissSuggestion(c.id); null })
            card(NeedsCard(key, who, title, null, listOf(NeedsBlock(NeedsLook.BOX, w.text.replace("**", "").replace(Regex("""(?m)^\s*[-*#]+\s+"""), ""))), yesNo(tr("Approve"), tr("Decline")), chief = c.id, folds = true))
        }

        // Answered here: faded, with what the owner said, until the screen closes. In a chat, under its message alone.
        val done = l.done.map { d -> NeedsCard("d:${d.key}", d.who, d.title, null, listOf(NeedsBlock(NeedsLook.MUTED, d.label)), emptyList(), done = true) }

        // What one tap may approve: what a card shows in words. A script is answered on its own card. Not in a chat.
        val all = if (place == null) approveAll(waitingJobs, memory, tiles) else approveAll(emptyList(), emptyList(), emptyList())
        approveAllAction = all.label?.let {
            suspend {
                coroutineScope {
                    all.jobs.forEach { (b, j) ->
                        launch {
                            val key = jobKey(b, j)
                            runCatching { api.approveJob(b.id, j.id, true) }
                                .onSuccess { said -> record(key, inGroup(botWho(b), n.cardGroups[CardGroups.jobKey(b.id, j.id)]), jobCard(j).title, answeredLabel(answeredWord(null, said, true), said.carriesOn)) }
                                .onFailure { e -> if (e !is kotlinx.coroutines.CancellationException) fail(key, e.message) }
                        }
                    }
                    all.memory.forEach { m ->
                        launch {
                            val key = "m:${m.id}"
                            runCatching { api.settleMemoryChange(m.id, true) }
                                .onSuccess { said -> record(key, memWho(m), memoryCard(m, features).title, answeredLabel(answeredWord(null, said, true), said.carriesOn)) }
                                .onFailure { e -> if (e !is kotlinx.coroutines.CancellationException) fail(key, e.message) }
                        }
                    }
                }
                after()
            }
        }
        actions = acts
        answerActions = answers
        val loaded = needs != null
        if (place != null) {
            // Whose card it is, only where the chat is not that bot's own.
            val drawn = if (place.names) cards else cards.map { it.copy(who = null) }
            val doneHere = if (place.names) done else done.map { it.copy(who = null) }
            return NeedsState(drawn.filter { it.key !in aside }, loaded, notice = l.notice, noticeId = l.noticeId, named = drawn + doneHere)
        }
        cards += done
        val open = cards.count { !it.done && !it.inner }
        return NeedsState(
            cards, loaded, tr("All done.").takeIf { loaded && open == 0 },
            all.label, all.line, l.notice, l.noticeId, l.leave, l.approving, if (loaded && l.fresh) open else -1, cards,
        )
    }

    /**
     * The card of one ask, as the Android app draws it by its kind: a card whose main button is a verb (Connect), an
     * action in a connected app, the Chief's action, a shared room's card, a changed bot, a tool, the Vault's cards
     * and a computer's step, a permission, a skill the bot wrote, and a skill to install.
     */
    private fun askCard(
        a: Ask, who: NeedsWho, inner: Boolean, l: Local, connects: Map<String, Connects.At>, features: Collection<String>?,
        on: (String, String, suspend () -> String?) -> Unit,
        card: (NeedsCard, Boolean) -> Unit,
        decide: (String, NeedsWho?, String, Boolean, String?, suspend () -> Answered?) -> (suspend () -> String?),
    ) {
        val key = "a:${a.id}"
        // In a chat, the Chief's own card names no one, as on Android (askShown); its words still say the Chief's name.
        val shown = who.takeUnless { place != null && a.bot == null }
        fun one(title: String, yes: Boolean, label: String?, always: Boolean = false, everyBot: Boolean = false) =
            decide(key, shown, title, yes, label) { api.answerAsk(a.id, yes, always, everyBot) }
        fun add(title: String, meta: String?, blocks: List<NeedsBlock>, buttons: List<NeedsButton>, failed: String? = null, folds: Boolean = true) =
            card(NeedsCard(key, shown, title, meta?.ifBlank { null }, blocks, buttons, failed = failed, inner = inner, folds = folds), false)
        val decline = NeedsButton(NO, tr("Decline"), NeedsButtonLook.SECONDARY)
        val facts = { rows: List<ToolCard.Fact> -> if (rows.isEmpty()) emptyList() else listOf(NeedsBlock(NeedsLook.FACTS, rows = rows)) }
        when {
            a.kind == "update" -> {
                // A new version that waits for the account (#1690, ADR 271): the server's title, when it moves, and its
                // buttons by verb, no Not now. Both go to the front door's own routes (never the account's botdot server);
                // Now asks first only when the card says the account is busy. A card the app has no verb of draws nothing.
                if (a.act?.verb !in AskAct.UPDATE_VERBS) return
                val going = key in l.pressing
                a.updateButtons.forEach { b ->
                    on(key, b.verb) {
                        if (b.verb == AskAct.UPDATE_NOW) api.updateNow() else api.updateTonight()
                        runCatching { store.needs.refresh() }
                        null
                    }
                }
                add(a.title, ToolCard.text(a.body).takeIf { it.isNotEmpty() }, emptyList(),
                    a.updateButtons.mapIndexed { i, b ->
                        NeedsButton(b.verb, b.label.orEmpty(), if (i == 0) NeedsButtonLook.PRIMARY else NeedsButtonLook.SECONDARY, enabled = !going,
                            ask = if (b.verb == AskAct.UPDATE_NOW && a.asksBeforeNow) NeedsQuestion(tr("Update now?"), tr("Your account moves to the new version: your bots restart, and work still running stops."), tr("Update now")) else null)
                    }, folds = false)
            }
            a.act != null -> {
                // Its title, Not now and the server's verb: Connect opens the app's sign-in page in the browser.
                val label = a.actLabel ?: return
                val at = connects[a.id]
                val no = a.no ?: tr("Not now")
                on(key, NO, one(a.title, false, no))
                val connectable = a.act?.verb == AskAct.CONNECT && CONNECT_CARDS in features.orEmpty()
                val apps = openApps?.takeIf { NeedsRows.opensApps(a, features) }
                if (apps != null) on(key, YES) { apps(a.id); null }
                else if (connectable) on(key, YES) { (store.connects.press(api, a, features) as? NeedsRows.Press.Page)?.url }
                val opening = at?.step == NeedsRows.Step.OPENING
                add(a.title, Connects.line(at),
                    listOfNotNull(ToolCard.text(a.body).takeIf { it.isNotEmpty() }?.let { NeedsBlock(NeedsLook.BOX, it) }),
                    listOfNotNull(NeedsButton(NO, no, NeedsButtonLook.SECONDARY, enabled = !opening), if (connectable || apps != null) NeedsButton(YES, Connects.button(at, label), NeedsButtonLook.PRIMARY, enabled = !opening) else null),
                    failed = Connects.error(at), folds = false)
            }
            a.kind == "connector-action" -> {
                val always = a.always?.takeIf { it.isNotBlank() } ?: tr("Always allow")
                val e = a.everyBot
                on(key, YES, one(a.title, true, tr("Approved")))
                on(key, NO, one(a.title, false, null))
                // "Always allow" grants the action with any arguments: it asks first, in the server's words (#474);
                // for an action every bot may be allowed, whom: all bots or this one (ADR 201).
                on(key, ALWAYS, if (e != null) one(a.title, true, tr("Always allowed for all bots"), always = true, everyBot = true) else one(a.title, true, tr("Always allowed"), always = true))
                if (e != null) on(key, ALWAYS + OTHER, one(a.title, true, tr("Always allowed"), always = true))
                val question = if (e != null) NeedsQuestion(e.question, e.note, e.all, e.only)
                    else NeedsQuestion(null, ToolCard.text(a.warning).ifEmpty { if (a.chiefsAction) alwaysAllowChief(who.name) else ALWAYS_ALLOW_QUESTION }, always)
                val ans = a.answers
                add(a.title, connectorLine(who.name, a.held, a.stoppedAt, time) ?: a.reason,
                    facts(a.rows) + listOfNotNull(
                        a.details.takeIf { connectorDetails(a) }?.let { NeedsBlock(NeedsLook.BOX, it) },
                        if (connectorTooLong(a)) NeedsBlock(NeedsLook.MUTED, TOO_LONG, small = true) else null,
                    ),
                    if (ans != null) answerButtons(ans, yes = connectorOnce(a), always = connectorAlways(a), alwaysAsk = question)
                    else listOfNotNull(
                        NeedsButton(ALWAYS, always, NeedsButtonLook.LINK, ask = question).takeIf { connectorAlways(a) },
                        decline,
                        NeedsButton(YES, tr("Allow once"), NeedsButtonLook.PRIMARY).takeIf { connectorOnce(a) },
                    ), folds = ans == null)
            }
            a.kind == "chief-action" -> {
                val always = a.always?.takeIf { it.isNotBlank() && a.chiefActionYes }
                val ans = a.answers
                on(key, YES, one(a.title, true, tr("Approved")))
                on(key, NO, one(a.title, false, null))
                if (always != null) on(key, ALWAYS, one(a.title, true, tr("Always allowed"), always = true))
                add(a.title, a.chiefActionLine, facts(a.rows) + listOfNotNull(if (a.tooLong) NeedsBlock(NeedsLook.MUTED, TOO_LONG, small = true) else null),
                    if (ans != null) answerButtons(ans, yes = a.chiefActionYes, always = always != null, alwaysAsk = ans.always?.let { NeedsQuestion(null, ToolCard.text(a.warning).ifEmpty { "${it.label}?" }, it.label) })
                    else if (!a.chiefActionYes) listOf(decline)
                    else listOfNotNull(decline, always?.let { NeedsButton(ALWAYS, it, NeedsButtonLook.SECONDARY, ask = NeedsQuestion(null, ToolCard.text(a.warning).ifEmpty { "$it?" }, it)) }, NeedsButton(YES, tr("Approve"), NeedsButtonLook.PRIMARY)),
                    folds = ans == null)
            }
            a.isRoomCard -> {
                on(key, YES, one(a.title, true, tr("Allowed")))
                on(key, NO, one(a.title, false, null))
                add(a.title, a.roomLine, facts(a.rows) + listOfNotNull(if (a.tooLong) NeedsBlock(NeedsLook.MUTED, TOO_LONG, small = true) else null),
                    if (a.roomYes) listOf(decline, NeedsButton(YES, a.yes ?: tr("Allow"), NeedsButtonLook.PRIMARY)) else listOf(decline))
            }
            a.kind == "bot-change" -> {
                on(key, YES, one(a.title, true, tr("Approved")))
                on(key, NO, one(a.title, false, null))
                add(a.title, a.reason, if (a.parts.isNotEmpty()) changedParts(a.parts) else listOf(NeedsBlock(NeedsLook.BOX, a.details)),
                    listOf(decline, NeedsButton(YES, changeYes(a), NeedsButtonLook.PRIMARY)))
            }
            ToolCard.isTool(a) -> {
                val t = ToolCard.parts(a)
                on(key, YES, one(t.title, true, ToolCard.answered(true)))
                on(key, NO, one(t.title, false, ToolCard.answered(false)))
                add(t.title, t.meta, listOfNotNull(
                    t.body.takeIf { it.isNotEmpty() }?.let { NeedsBlock(NeedsLook.BOX, it) },
                    t.warning.takeIf { it.isNotEmpty() }?.let { NeedsBlock(NeedsLook.WARNING, it) },
                ) + facts(t.facts).map { it.copy(shows = NeedsWhen.OPEN) }, listOf(NeedsButton(NO, ToolCard.DECLINE, NeedsButtonLook.SECONDARY), NeedsButton(YES, ToolCard.INSTALL, NeedsButtonLook.PRIMARY)))
            }
            (a.kind == "override" || a.kind == "computer-step") && a.answers != null -> {
                // A rule to lift or an irreversible step, from a server that says what each answer does (`answers`): the action is the
                // question, one line says why, a step keeps its rows; the card never folds, so what a yes approves shows in full.
                val ans = a.answers ?: return
                val title = a.headline ?: a.title
                on(key, YES, one(title, true, tr("Allowed")))
                on(key, NO, one(title, false, null))
                if (ans.always != null) on(key, ALWAYS, one(title, true, tr("Always allowed"), always = true))
                add(title, a.lead ?: a.reason, if (a.kind == "computer-step") changedParts(a.parts) else emptyList(), answerButtons(ans), folds = false)
            }
            a.kind in VAULT_KINDS -> {
                // A switch of a saved login, a Vault entry to remove, a secret to save (hidden until Show), secrets to
                // keep in a file, a rule to lift, and an irreversible step on a bot's computer.
                val warning = ToolCard.text(a.warning)
                val always = if (a.kind == "override") a.always?.takeIf { it.isNotBlank() } else null
                on(key, YES, one(a.title, true, tr("Allowed")))
                on(key, NO, one(a.title, false, null))
                if (always != null) on(key, ALWAYS, one(a.title, true, tr("Always allowed"), always = true))
                val secret = a.secret
                val shown = l.revealed[a.id]
                if (secret != null) on(key, REVEAL) {
                    if (a.id in local.value.revealed) local.update { it.copy(revealed = it.revealed - a.id) }
                    else { val v = runCatching { api.askSecret(a.id) }.getOrNull(); if (v != null) local.update { it.copy(revealed = it.revealed + (a.id to v)) } }
                    null
                }
                add(a.title, a.reason,
                    changedParts(a.parts) + listOfNotNull(
                        secret?.let { NeedsBlock(NeedsLook.SECRET, shown ?: "••••••••", label = it.label) },
                        warning.takeIf { it.isNotEmpty() }?.let { NeedsBlock(NeedsLook.WARNING, it) },
                    ),
                    listOfNotNull(
                        secret?.let { NeedsButton(REVEAL, if (shown == null) it.show else it.hide, NeedsButtonLook.LINK) },
                        decline,
                        always?.let { NeedsButton(ALWAYS, it, NeedsButtonLook.SECONDARY) },
                        NeedsButton(YES, a.yes ?: tr("Allow"), NeedsButtonLook.PRIMARY),
                    ))
            }
            a.kind == "permission" -> {
                val title = tr("Let it {what}?", "what" to (a.what?.label ?: a.permission.orEmpty()))
                on(key, YES, one(title, true, tr("Allowed")))
                on(key, NO, one(title, false, null))
                add(title, a.reason, listOf(NeedsBlock(NeedsLook.BOX, tr("{hint}. It can't until you allow it; you can change this in its settings.", "hint" to I18n.upperFirst(a.what?.hint ?: "")))),
                    listOf(decline, NeedsButton(YES, tr("Allow"), NeedsButtonLook.PRIMARY)))
            }
            a.written -> {
                val title = skillTitle(a)
                on(key, YES, one(title, true, tr("Approved")))
                on(key, NO, one(title, false, null))
                add(title, a.reason, listOf(NeedsBlock(NeedsLook.BOX, a.skill?.instructions.orEmpty().ifBlank { tr("(empty)") })), listOf(decline, NeedsButton(YES, tr("Approve"), NeedsButtonLook.PRIMARY)))
            }
            else -> {
                val k = a.skill ?: AskSkill()
                val title = tr("Install the skill \"{name}\"?", "name" to k.name)
                val forWhom = if (a.forBots.isNotEmpty()) " · " + tr("for {names}", "names" to a.forBots.joinToString(", ") { it.name }) else ""
                on(key, YES, one(title, true, tr("Installed")))
                on(key, NO, one(title, false, null))
                add(title, a.url.removePrefix("https://").removePrefix("www.") + forWhom,
                    listOf(NeedsBlock(NeedsLook.BOX, k.description.ifBlank { tr("No description.") } + (if (k.files > 1) " " + trn(k.files, "({n} file)", "({n} files)") else "") + (if (k.exists) " " + tr("It replaces your skill of the same name.") else "") + (if (a.reason.isNotBlank()) "\n\n" + tr("Why: {reason}", "reason" to a.reason) else ""))),
                    listOf(decline, NeedsButton(YES, tr("Install"), NeedsButtonLook.PRIMARY)))
            }
        }
    }

    /**
     * A bot's open questions ([Asks.runs]), a card each with its answers, in one place, once for each run that asks (ADR 211,
     * ADR 243). In a chat the question stands under its reply instead. [answers]: how the card's typed answers are sent.
     */
    private fun questionCards(
        b: Bot, l: Local, decided: List<String>, who: NeedsWho,
        on: (String, String, suspend () -> String?) -> Unit, card: (NeedsCard) -> Unit, answers: (String, suspend (List<String>) -> Unit) -> Unit,
    ) {
        val asks = b.asks ?: return
        for (runId in asks.runs.distinct()) {
            val key = "q:${b.id}:$runId"
            if (key in decided) continue
            val run = l.runs[runId]
            val title = run?.question ?: asks.text.takeIf { runId == asks.runId } ?: continue
            suspend fun send(text: String, label: String) {
                api.runBot(b.id, text, emptyList(), keyOf(key, text), answers = runId)
                record(key, who, title, label)
                after()
            }
            val choices = run?.choices.orEmpty()
            val questions = run?.questions.orEmpty()
            choices.forEachIndexed { i, c -> on(key, "choice:$i") { send(c, c); null } }
            if (questions.isNotEmpty()) answers(key) { a -> send(questionsAnswer(questions, a), tr("Sent")) }
            else if (choices.isEmpty()) answers(key) { a -> a.firstOrNull()?.trim()?.takeIf { it.isNotEmpty() }?.let { send(it, it) } }
            card(NeedsCard(key, who, title, null, emptyList(),
                choices.mapIndexed { i, c -> NeedsButton("choice:$i", c, if (i == run?.yes) NeedsButtonLook.PRIMARY else NeedsButtonLook.SECONDARY, tint = b.color.takeIf { i == run?.yes }) },
                answer = if (choices.isNotEmpty()) null else NeedsAnswerForm(questions, questions.indices.map { run?.questionChoices?.getOrNull(it).orEmpty() }, questions.isEmpty(),
                    if (key in l.pressing) tr("Sending…") else tr("Send"), runId)))
        }
    }

    // The buttons of a card that says what each answer does: Allow once, Always allow, Decline, full width, each with its line.
    // yes, always: whether this card gives them (an action too long to show can't be allowed once). alwaysAsk: the question before "Always allow".
    private fun answerButtons(ans: AskAnswers, yes: Boolean = true, always: Boolean = true, alwaysAsk: NeedsQuestion? = null) = listOfNotNull(
        ans.yes?.takeIf { yes }?.let { NeedsButton(YES, it.label, NeedsButtonLook.PRIMARY, line = it.line.ifEmpty { null }) },
        ans.always?.takeIf { always }?.let { NeedsButton(ALWAYS, it.label, NeedsButtonLook.SECONDARY, ask = alwaysAsk, line = it.line.ifEmpty { null }) },
        NeedsButton(NO, ans.no.label, NeedsButtonLook.SECONDARY, line = ans.no.line.ifEmpty { null }),
    )

    /** What a bot change changes ([partGroups]): the parts that are no text as rows of one box, and each changed text with what goes struck above what comes. */
    private fun changedParts(parts: List<ChangedPart>): List<NeedsBlock> = partGroups(parts).map { g ->
        val t = g.first()
        if (t.was == null) NeedsBlock(NeedsLook.FACTS, rows = g.map { ToolCard.Fact(it.label, it.now) })
        else NeedsBlock(NeedsLook.WAS_NOW, t.now, t.was.orEmpty(), label = if (parts.size > 1) t.label else "")
    }

    companion object {
        /** The ids of a card's buttons: its yes, its no, its second yes that lasts, and Show on a secret. */
        const val YES = "yes"
        const val NO = "no"
        const val ALWAYS = "always"
        const val REVEAL = "reveal"
        /** After a button's id: the second answer of its question ([NeedsQuestion.other]). */
        const val OTHER = ":other"
        /** Before a login's id: the button that lets the bot use a login saved for another website (NeedsOtherLogin). */
        const val OTHER_LOGIN = "other:"
        private const val SEND = "send"
        private const val BITWARDEN = "bitwarden"
        private val VAULT_KINDS = setOf("vault-switch", "vault-remove", "vault-save", "vault-file", "override", "computer-step")
    }
}

/**
 * A moment the server wrote, as the phone's cards say it: "13:52" today, "5 Oct, 13:52" another day (as the Android
 * app's shortTime); "" for one that cannot be read.
 */
fun shortClock(iso: String?, zone: TimeZone = TimeZone.currentSystemDefault(), now: Instant = Clock.System.now()): String {
    if (iso.isNullOrBlank()) return ""
    val t = runCatching { Instant.parse(iso).toLocalDateTime(zone) }.getOrNull() ?: return ""
    val today = now.toLocalDateTime(zone).date
    val clock = "${t.hour.toString().padStart(2, '0')}:${t.minute.toString().padStart(2, '0')}"
    return if (t.date == today) clock else "${t.day} ${monthShort(t.month.ordinal)}, $clock"
}

/**
 * Whether Home's Needs you opens Needs you: something waits for the owner ([waiting]), or a bot asks them something,
 * which Needs you answers on its card.
 */
fun needsYouOpens(waiting: List<Waiting>, bots: List<Bot>?): Boolean = waiting.isNotEmpty() || bots.orEmpty().any { it.asks != null }

// A waiting card takes precedence over a question in the same group, as on the web page.
fun groupQuestions(groups: List<Group>, waiting: List<Waiting>, bots: List<Bot>): List<NeedsCard> {
    val covered = waiting.mapNotNull { it.group }.toSet()
    return groups.mapNotNull { g ->
        val ask = g.asks ?: return@mapNotNull null
        if (g.id in covered || g.working.any { id -> bots.any { it.id == id } }) return@mapNotNull null
        val bot = bots.firstOrNull { it.id == ask.botId }
        val name = bot?.name ?: ask.botName.ifBlank { tr("A bot") }
        val who = NeedsWho(nameInGroup(name, g.name), bot?.color, bot?.outfit)
        NeedsCard("group:${g.id}", who, ask.text.ifBlank { tr("{name} asks", "name" to name) }, null, emptyList(),
            listOf(NeedsButton("reply", tr("Reply"), NeedsButtonLook.LINK)),
            replyTo = ChatHit(group = GroupRef(g.id, g.name), runId = ask.runId))
    }
}
