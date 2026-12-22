package dev.botdot.app.data

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonPrimitive
import kotlin.random.Random

/**
 * Where a project's setup is on a phone (Android's CompanyScreen): botdot not read yet, the start screen, the
 * conversation with the Chief before its first step, the review of that step and its team, the team being made, the
 * About and Team steps of a setup started without the conversation ([SetupState.steps]), and a running project (its page).
 */
enum class SetupPhase { LOADING, START, CONVERSATION, REVIEW, CREATING, STEPS, RUNNING }

/** One objective or card of the starter board (#810) on the review, ticked or not. */
data class StarterRow(val key: String, val label: String, val on: Boolean, val goal: Boolean)

/** A bot of a team just made, with the lead marked where the team has more than one. */
data class MadeBot(val name: String, val color: String?, val lead: Boolean)

/**
 * What a project's setup shows (ADR 242: the iPhone draws it all, Android its steps and review). [sources] are the
 * start screen's, before Go; [scratch]: Start from scratch is offered; [review]: Review first step is (a proposal
 * waits); [approve] is the review's button.
 */
data class SetupState(
    val phase: SetupPhase,
    val company: Company?,
    val name: String,
    val error: String?,
    val conversation: Boolean,
    val scratch: Boolean,
    val sources: List<SourceDraft>,
    val going: Boolean,
    val start: String,
    val firstStep: String,
    val review: Boolean,
    val proposed: List<Proposed>,
    /** The review's bots as cards (#2450), as the Team step draws them, and the choices of their "Asks first". */
    val cards: List<SetupBotCard>,
    val asks: List<SetupOption>,
    /** "Add a bot" on the review: the owner's bots that can join as they are (ADR 244); none: it asks the Chief. */
    val joinable: List<Bot>,
    val teamChat: List<TeamLine>,
    val canUndo: Boolean,
    val starter: List<StarterRow>,
    val never: List<String>,
    val facts: Int,
    val approve: String,
    val approveOn: Boolean,
    val creating: Boolean,
    val sending: Boolean,
    val folder: Boolean,
    val made: List<MadeBot>,
    /** The About and Team steps, in [SetupPhase.STEPS]. */
    val steps: StepsState?,
    /** About, Team, Start over a setup without the conversation (its steps and the team being made); else empty. */
    val bar: List<StepTab>,
    val notice: String?,
    val noticeId: Int,
)

/**
 * A project's setup for both phones (Android's CompanyUi, CompanyScreen's StartForm, ProjectCreationIntro and
 * TeamStep): what each screen shows ([state]) and what each tap sends, from the Store's company. The iPhone draws all of
 * [state]; Android its phase, its steps and its review, with a start screen and a conversation page of its own.
 */
class CompanySetupDesk(private val store: Store, private val api: Api, private val scope: CoroutineScope) {
    private data class Local(
        val step: String? = null, val sources: List<SourceDraft> = emptyList(), val going: Boolean = false,
        val saving: Int = 0, val sending: Boolean = false, val creating: Boolean = false,
        /** The projects whose Chief chat is being opened: a second tap meanwhile asks nothing. */
        val openingChief: Set<String> = emptySet(),
        val notice: String? = null, val noticeId: Int = 0,
    )

    private val local = MutableStateFlow(Local())

    /** Checks a flag and sets it in one compare-and-set: of two taps at once, from any thread, one goes on. */
    private inline fun claim(crossinline taken: (Local) -> Boolean, crossinline set: (Local) -> Local): Boolean {
        var won = false
        local.update { if (taken(it)) { won = false; it } else { won = true; set(it) } }
        return won
    }
    // The key of a conversational creation (docs/api.md): the same while what Go sends is the same, so a retry after
    // an uncertain answer makes no second project; another one once the words or the files change.
    private var creationKey = newKey()
    private var creationBasis = ""

    /** The About and Team steps of a setup without the conversation. */
    val steps = SetupSteps(store, api, scope, ::save, ::call, ::say) { to -> local.update { it.copy(step = to) } }

    private val both = combine(local, steps.held) { l, s -> l to s }

    val state: StateFlow<SetupState> = combine(store.company.value, store.company.error, store.version.value, store.bots.value, both) { held, error, v, bots, (l, s) ->
        of(held, error, v?.features.orEmpty(), bots.orEmpty(), l, s)
    }.stateIn(scope, SharingStarted.Eagerly, of(store.company.value.value, store.company.error.value, store.version.value.value?.features.orEmpty(), store.bots.value.value.orEmpty(), Local(), steps.held.value))

    init {
        // The project already held is the steps' from the first state on, so a tap on it is kept.
        company()?.let(steps::follow)
        // What the step on screen waits for, asked of botdot as it shows. Also when a save ends, which need not
        // change the state: the next question's chips wait for it (#2383). The count of saves is
        // read as it is now, not as the flow last carried it, so a change drawn before its save is counted waits too.
        // The project is read as it is now too: the state can still carry it from before an answer, and chips asked
        // on that would be built on the old answers (#2397). And when an ask for chips ends, which also need not
        // change the state, it is looked at again: an answer saved while the ask was out wants chips of its own.
        scope.launch {
            combine(
                state,
                local.map { it.saving }.distinctUntilChanged(),
                steps.held.map { it.asking }.distinctUntilChanged(),
            ) { s, _, _ -> s }.collect { s ->
                val c = company()?.takeIf { it.id == s.company?.id }
                if (c != null) steps.follow(c)
                if (s.phase == SetupPhase.STEPS && c != null) steps.react(c, s.steps?.at ?: "about", local.value.saving)
                if (s.phase == SetupPhase.REVIEW && c != null) steps.reviewing(c)
            }
        }
    }

    /** Reads the project shown again (the screen opened). */
    fun start() { scope.launch { runCatching { store.company.refresh() } } }

    private fun company(): Company? = store.company.value.value?.company

    private fun say(words: String?) = local.update { it.copy(notice = words ?: tr("That didn't work"), noticeId = it.noticeId + 1) }

    // ---------- the start screen ----------

    /** "Add a link": false (said) when it isn't one or there are already [CompanySetup.MAX_SOURCES]. */
    fun addLink(typed: String): Boolean {
        val s = CompanySetup.link(newKey(), typed) ?: return false
        if (local.value.sources.size >= CompanySetup.MAX_SOURCES) { say(tr("Add at most 20 sources.")); return false }
        local.update { it.copy(sources = it.sources + s) }
        return true
    }

    /** "Add files": each is uploaded for the Chief at once, shown as uploading, then as added or failed (red). */
    fun addFile(file: OutgoingFile) {
        if (local.value.sources.size >= CompanySetup.MAX_SOURCES) return say(tr("Add at most 20 sources."))
        val s = SourceDraft(newKey(), "file", file.name, size = file.size ?: 0)
        local.update { it.copy(sources = it.sources + s) }
        scope.launch {
            val done = try { Result.success(api.upload(file, "chief")) } catch (e: CancellationException) { throw e } catch (e: Exception) { Result.failure(e) }
            local.update { l ->
                l.copy(sources = l.sources.map { x ->
                    if (x.id != s.id) x else done.fold({ x.copy(upload = it, size = if (it.size > 0) it.size else x.size) }, { x.copy(failed = true) })
                })
            }
            done.exceptionOrNull()?.let { say("${file.name}: ${it.message}") }
        }
    }

    /**
     * A file picked that this phone couldn't read (not downloaded from iCloud, not allowed, no room for its copy): shown
     * as failed, red, so Go waits until it is taken off or added again, as an upload that failed.
     */
    fun addFailed(name: String) {
        if (local.value.sources.size >= CompanySetup.MAX_SOURCES) return say(tr("Add at most 20 sources."))
        local.update { it.copy(sources = it.sources + SourceDraft(newKey(), "file", name, failed = true)) }
    }

    fun removeSource(id: String) = local.update { l -> l.copy(sources = l.sources.filterNot { it.id == id }) }

    /** The setup's screen closed: a start screen left with no project made gives back the project shown before. */
    fun leave() {
        if (company() == null) store.leaveNewProject()
    }

    /** Go, with what was typed: the project is made, and its setup opens (with the Chief, where botdot has that). */
    @Throws(Exception::class)
    suspend fun go(typed: String): Boolean {
        val start = CompanySetup.creationText(typed)
        if (start.isEmpty()) return false
        val conversation = talks()
        if (!claimGo(conversation)) return false
        val l = local.value
        val basis = CompanySetup.startBody(start, l.sources).toString()
        if (basis != creationBasis) { creationBasis = basis; creationKey = newKey() }
        return made(l.sources) { it.startCompany(start, l.sources, creationKey.takeIf { conversation }) }?.also {
            local.update { it.copy(step = if (conversation) null else "about") }
            creationKey = newKey()
        } != null
    }

    /** "Start from scratch", with the project's name: made empty, its folder named after it. */
    @Throws(Exception::class)
    suspend fun scratch(typed: String): Boolean {
        val name = typed.trim()
        if (name.isEmpty() || !claimGo(false)) return false
        val l = local.value
        return made(l.sources) { it.startEmptyProject(name, l.sources) }?.also { local.update { it.copy(step = null) } } != null
    }

    /** Go or Start from scratch claimed: not while one is on its way, nor while a file uploads (or failed, to the Chief). */
    private fun claimGo(failedStop: Boolean): Boolean {
        var why: String? = null
        val won = claim({ l ->
            why = when {
                l.going -> ""
                l.sources.any { it.uploading } -> tr("Wait for the files to finish uploading.")
                failedStop && l.sources.any { it.failed } -> tr("Remove failed files or add them again.")
                else -> null
            }
            why != null
        }) { it.copy(going = true) }
        why?.takeIf { it.isNotEmpty() }?.let(::say)
        return won
    }

    private suspend fun made(sent: List<SourceDraft>, call: suspend (Api) -> Company): Company? {
        return try {
            call(api).also { c ->
                store.tookProject(c, made = true)
                local.update { l -> l.copy(sources = l.sources - sent.toSet()) }
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            say(e.message); null
        } finally {
            local.update { it.copy(going = false) }
        }
    }

    private fun talks(): Boolean = CONVERSATION in store.version.value.value?.features.orEmpty()

    // ---------- with the Chief, then the review ----------

    /**
     * The project's Chief chat, where its first step is talked over: its id, or "" when it couldn't be opened (said) or
     * is being opened by a tap before. Android's CompanyUi.openChief has the same rules.
     */
    @Throws(Exception::class)
    suspend fun chiefChat(): String {
        val c = company() ?: return ""
        c.chiefChat?.takeIf { it.isNotEmpty() && (!c.conversation || c.creationSent) }?.let { return it }
        if (!claim({ c.id in it.openingChief }) { it.copy(openingChief = it.openingChief + c.id) }) return ""
        return try {
            val chat = api.projectChiefChat(c.id)
            if (company()?.id == c.id && chat.isNotEmpty()) { runCatching { store.company.refresh() }; chat } else ""
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            say(e.message ?: tr("Couldn't open the chat")); ""
        } finally {
            local.update { it.copy(openingChief = it.openingChief - c.id) }
        }
    }

    /** Another project is shown, or one just made: its setup opens where it stands, not at the last one's step. */
    fun startOver() = local.update { it.copy(step = null) }

    /** "Review first step": the proposal the Chief staged, its team's cards. */
    fun review() = local.update { it.copy(step = "team") }

    /** The step bar's About or Team, in a setup without the conversation. */
    fun stepTo(to: String) {
        if (to in listOf("about", "team")) local.update { it.copy(step = to) }
    }

    /** Back from the review: to the conversation, or to About in a setup without it. */
    fun back() = local.update { it.copy(step = if (company()?.conversation == true) null else "about") }

    /** A bot renamed in place; an empty name or the one it has changes nothing. */
    fun rename(key: String, name: String) {
        val c = company() ?: return
        val n = name.trim()
        if (n.isEmpty() || c.proposed()?.firstOrNull { it.key == key }?.name == n) return
        saveProposal(CompanySetup.edited(c.proposal.orEmpty(), key, mapOf("name" to JsonPrimitive(n))))
    }

    fun remove(key: String) {
        val c = company() ?: return
        saveProposal(CompanySetup.removed(c.proposal.orEmpty(), key))
    }

    /**
     * "Add a bot" on the review: the owner's bots [picked] join the team as they are (ADR 244). It throws with botdot's
     * words when refused, for a picker that stays open and shows them; Approve waits for it (docs/api.md).
     */
    @Throws(Exception::class)
    suspend fun join(picked: List<String>) {
        val c = company() ?: return
        local.update { it.copy(saving = it.saving + 1) }
        try {
            store.tookProject(api.patchCompany(CompanySetup.patch(CompanySetup.joined(c.proposal.orEmpty(), store.bots.value.value.orEmpty(), picked))))
        } finally {
            local.update { it.copy(saving = it.saving - 1) }
        }
    }

    /** [join] for a picker that closes at once (the iPhone's): whether they joined; a refusal is said. */
    @Throws(Exception::class)
    suspend fun joinOrSay(picked: List<String>): Boolean = try {
        join(picked)
        true
    } catch (e: CancellationException) {
        throw e
    } catch (e: Exception) {
        say(e.message); false
    }

    private fun saveProposal(next: List<kotlinx.serialization.json.JsonObject>) = save(CompanySetup.patch(next)) { it.copy(proposal = next) }

    /** A starter board's objective or card ticked or not (#810). */
    fun tick(key: String, on: Boolean) {
        val s = company()?.starter ?: return
        val next = ProjectStarter.ticked(s, key, on)
        save(ProjectStarter.patch(next)) { it.copy(starter = next) }
    }

    /** One of "Never without asking" taken off. */
    fun removeNever(index: Int) {
        val c = company() ?: return
        val next = c.never.filterIndexed { i, _ -> i != index }
        save(CompanySetup.patchLines("never", next)) { it.copy(never = next) }
    }

    /** "Change the team…" with what was typed: true once the Chief took it, so the field empties. */
    @Throws(Exception::class)
    suspend fun changeTeam(typed: String): Boolean {
        val text = typed.trim()
        if (text.isEmpty() || !claim({ it.sending }) { it.copy(sending = true) }) return false
        return try { call { it.changeTeam(text) } } finally { local.update { it.copy(sending = false) } }
    }

    /** Undo the Chief's last change of the team. */
    @Throws(Exception::class)
    suspend fun undo() {
        local.update { it.copy(saving = it.saving + 1) }
        try { call { it.undoTeam() } } finally { local.update { it.copy(saving = it.saving - 1) } }
    }

    /**
     * "Approve first step" (or "Create N bots" in a setup without the conversation): the team is made from the proposal
     * reviewed; a refusal goes back to the review. Nothing goes while an edit is on its way (docs/api.md). [review]: the
     * [Company.creationReview] of the proposal the screen shows, so botdot refuses one that changed under the tap.
     */
    @Throws(Exception::class)
    suspend fun approve(review: String?): Boolean {
        val c = company() ?: return false
        if (c.proposed().isNullOrEmpty()) return false
        if (!claim({ it.creating || (c.conversation && (it.saving > 0 || it.sending)) }) { it.copy(creating = true, step = "start") }) return false
        val ok = try { call { it.createTeam(review) } } finally { local.update { it.copy(creating = false) } }
        if (!ok) local.update { it.copy(step = "team") }
        return ok
    }

    /** "Delete project", and with a folder whether it goes too: the next project shows, or the start screen. */
    @Throws(Exception::class)
    suspend fun delete(dropFolder: Boolean): Boolean {
        val c = company() ?: return false
        return try {
            ManyProjects.delete(api, store, c.id, dropFolder)
            local.update { it.copy(step = null) }
            true
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            say(e.message); false
        }
    }

    /** Saves [fields], drawn at once as [now] has them; a refused save says why and takes botdot's project back. */
    private fun save(fields: kotlinx.serialization.json.JsonObject, now: (Company) -> Company) {
        store.company.update { h -> CompanyHeld(h.company?.let(now)) }
        local.update { it.copy(saving = it.saving + 1) }
        scope.launch {
            try {
                store.tookProject(api.patchCompany(fields))
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                say(e.message)
                runCatching { store.company.refresh() }
            } finally {
                local.update { it.copy(saving = it.saving - 1) }
            }
        }
    }

    /**
     * One call that answers the project; whether it went. What botdot refused may be what it no longer has: the project
     * is read again.
     */
    private suspend fun call(block: suspend (Api) -> Company): Boolean = try {
        store.tookProject(block(api))
        true
    } catch (e: CancellationException) {
        throw e
    } catch (e: Exception) {
        say(e.message)
        scope.launch { runCatching { store.company.refresh() } }
        false
    }

    private fun of(held: CompanyHeld?, error: String?, features: List<String>, bots: List<Bot>, l: Local, sl: SetupSteps.Local): SetupState {
        val c = held?.company
        val talks = CONVERSATION in features
        val phase = when {
            held == null -> SetupPhase.LOADING
            c == null -> SetupPhase.START
            c.running -> SetupPhase.RUNNING
            c.conversation && talks && l.step !in listOf("team", "start") -> SetupPhase.CONVERSATION
            else -> when (CompanySetup.stepOf(c, l.step)) {
                "team" -> if (c.conversation) SetupPhase.REVIEW else SetupPhase.STEPS
                "start" -> SetupPhase.CREATING
                else -> SetupPhase.STEPS
            }
        }
        val proposed = c?.proposed().orEmpty()
        val starter = c?.starter?.takeIf { ProjectStarter.FEATURE in features }
        return SetupState(
            phase = phase,
            company = c,
            name = c?.let(ManyProjects::nameOf).orEmpty(),
            error = error.takeIf { held == null },
            conversation = talks,
            scratch = CompanySetup.EMPTY in features && !talks,
            sources = l.sources,
            going = l.going,
            start = c?.start.orEmpty(),
            firstStep = c?.firstStep.orEmpty(),
            review = !c?.proposal.isNullOrEmpty(),
            proposed = proposed,
            cards = c?.takeIf { phase == SetupPhase.REVIEW }?.let { steps.review(it, features, bots, sl) }.orEmpty(),
            asks = if (phase == SetupPhase.REVIEW) steps.asks() else emptyList(),
            joinable = c?.takeIf { phase == SetupPhase.REVIEW && CompanySetup.EXISTING_FEATURE in features }?.let { CompanySetup.existing(bots, proposed) }.orEmpty(),
            teamChat = c?.teamChat.orEmpty(),
            canUndo = c?.canUndo == true,
            starter = starter?.let { s -> s.goals.map { StarterRow(it.key, ProjectStarter.label(it), it.on, true) } + s.cards.map { StarterRow(it.key, it.ask, it.on, false) } }.orEmpty(),
            never = c?.never.orEmpty(),
            facts = c?.facts ?: 0,
            approve = if (c?.conversation == true) tr("Approve first step") else trn(proposed.size, "Create {n} bot", "Create {n} bots"),
            approveOn = proposed.isNotEmpty() && !l.creating && (c?.conversation != true || (l.saving == 0 && !l.sending)),
            creating = l.creating,
            sending = l.sending,
            folder = c?.folder != null,
            made = proposed.map { b -> MadeBot(bots.firstOrNull { it.id == b.bot }?.name ?: b.name, bots.firstOrNull { it.id == b.bot }?.color ?: b.color, false) },
            steps = c?.takeIf { phase == SetupPhase.STEPS }?.let { steps.view(it, CompanySetup.stepOf(it, l.step), features, bots, sl) },
            bar = c?.takeIf { !it.conversation && (phase == SetupPhase.STEPS || phase == SetupPhase.CREATING) }?.let { bar(CompanySetup.stepOf(it, l.step), !it.running) }.orEmpty(),
            notice = l.notice,
            noticeId = l.noticeId,
        )
    }

    /** The bar's three steps, [at] on screen; About and Team open their step while setting up ([enabled]). */
    private fun bar(at: String, enabled: Boolean): List<StepTab> {
        val i = CompanySetup.STEPS.indexOf(at)
        return CompanySetup.STEPS.mapIndexed { n, k -> StepTab(k, SetupWords.stepLabel(k), n <= i, n == i, enabled && k != "start") }
    }

    companion object {
        /** Conversational project creation (docs/api.md). */
        const val CONVERSATION = "project-conversation"

        /**
         * Whether [c] opens its setup in place of its page (the iPhone's ProjectView): a project not running yet, set
         * up with the Chief or by the About and Team steps, as Android's Company screen.
         */
        fun opensSetup(c: Company?): Boolean = c != null && !c.running

        private fun newKey(): String = (1..16).map { "0123456789abcdef"[Random.nextInt(16)] }.joinToString("")
    }
}
