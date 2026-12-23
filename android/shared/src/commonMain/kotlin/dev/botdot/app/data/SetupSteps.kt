package dev.botdot.app.data

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.datetime.LocalDate
import kotlinx.datetime.TimeZone
import kotlinx.datetime.todayIn
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlin.time.Clock

/**
 * The About and Team steps of a setup started without the conversation (web: public/company-about.js,
 * public/company-team.js), as Android (AboutStep and TeamStep) and the iPhone draw them ([SetupState.steps]). [at] is
 * the step on the bar: "about" or "team".
 */
data class StepsState(val at: String, val about: AboutStepState?, val team: TeamStepState?)

/** One step on the setup's bar: [done] lit (it or one after it is on screen), [on] the one on screen, [tappable] opens it. */
data class StepTab(val key: String, val label: String, val done: Boolean, val on: Boolean, val tappable: Boolean)

/** A chip of a question: [text] what is sent, [label] what it shows, [on] picked. */
data class SetupChip(val text: String, val label: String, val on: Boolean)

/** One group of "I want my <who> to…": its word and its stories, each Start or Later. */
data class StoryGroupView(val who: String, val label: String, val items: List<Story>)

/**
 * One row of the About step's review (#800): its label over its answer ([value]; the delivery's [day] for the
 * platform to write), [wanted] when a site's setup still needs it. [open]: its editor shows under it, [editor] one of
 * "chips" ([chips], [multi]), "delivery" ([delivery]) or "field" ([question] with [answer] in it); [waiting] while the
 * Chief writes its chips.
 */
data class ReviewLine(
    val key: String,
    val label: String,
    val value: String?,
    val day: String?,
    val wanted: Boolean,
    val open: Boolean,
    val editor: String,
    val chips: List<SetupChip>,
    val multi: Boolean,
    val delivery: List<DeliveryChip>,
    val question: String,
    val answer: String,
    val waiting: Boolean,
)

/**
 * The About step on screen. [screen]: "reading" (the Chief reads the site or names the idea; [readFailed] offers Try
 * again), "question", "stories", "delivery" or "review". [ticks] under the bar with [tick] the one on screen (0
 * ticks: none, a site's review); [back]: the header goes back to the screen before.
 */
data class AboutStepState(
    val screen: String,
    val ticks: Int,
    val tick: Int,
    val back: Boolean,
    val title: String,
    /** The project has a name of its own: while it is read, [start] shows under it. */
    val named: Boolean,
    val start: String,
    val sources: List<CompanySource>,
    val readFailed: Boolean,
    /** A question: the answer before it, its title held while the Chief writes it again, its chips. */
    val previous: String?,
    val titleWaiting: Boolean,
    val chipsWaiting: Boolean,
    val chips: List<SetupChip>,
    val nextOn: Boolean,
    /** The stories: the group shown, its chooser, the Chief's ideas for it, and the groups written. */
    val who: String,
    val whoLabel: String,
    val choosingWho: Boolean,
    val whoChips: List<SetupChip>,
    val ideas: List<String>,
    val stories: List<StoryGroupView>,
    /** The delivery date's own question. */
    val delivery: List<DeliveryChip>,
    /** The review: a new idea's SWOT ([swotShown], empty cells while the Chief writes it) and its rows. */
    val swot: Swot?,
    val swotShown: Boolean,
    val rows: List<ReviewLine>,
)

/** A tag on a bot's card: an app it connects ([off] not connected) or a login, key or computer it reaches. */
data class SetupTag(val text: String, val off: Boolean)

/** One choice of several: what is sent, and its words. */
data class SetupOption(val key: String, val label: String)

/** A Vault login or SSH key a proposed bot needs and has none for (#808): its button's words. */
data class SetupGap(val kind: String, val need: String, val label: String)

/**
 * One bot of the proposal on the Team step or the review of a first step: a new one ([existing] false) with what the
 * owner edits, or one of the owner's bots joining as it is (ADR 244). [asksFirst] null: not offered (a duplicate keeps
 * its own); [connect] the apps to connect, each its slug with its button's words. [assignment] the effective grant
 * shown before a conversational project's first step is approved (Android's CreationBotDetails), with its [tools] and
 * its [schedule] in the project's time zone; null in a setup without the conversation. [outfit]: what a joining bot
 * wears; a proposed one has none yet.
 */
data class SetupBotCard(
    val key: String,
    val existing: Boolean,
    val name: String,
    val description: String,
    val color: String?,
    val assignment: String?,
    val tools: List<String>,
    val schedule: String?,
    val owns: List<String>,
    val connects: List<SetupTag>,
    val routines: String,
    val routinesOn: Boolean,
    val access: List<SetupTag>,
    val computer: Boolean,
    val asksFirst: String?,
    val previewLabel: String,
    val preview: String,
    val previewShown: Boolean,
    val connect: List<SetupOption>,
    val gaps: List<SetupGap>,
    val outfit: JsonElement?,
)

/** One of the account's bots under "Add existing bot": Duplicate, or Added once its copy is in the team. */
data class ExistingBot(val id: String, val name: String, val description: String, val color: String?, val outfit: JsonElement?, val added: Boolean)

/**
 * The Team step of a setup without the conversation. [proposing]: the Chief puts the team together ([wait] says so;
 * [failed] its refusal, with Try again); then the bots' [cards], "Add existing bot" ([adding] opens [existing]), and
 * the project's memory ([facts]). The chat, the starter board, "Never without asking" and Create N bots are
 * [SetupState]'s, as on the review.
 */
data class TeamStepState(
    val proposing: Boolean,
    val wait: String,
    val failed: String,
    val cards: List<SetupBotCard>,
    val asks: List<SetupOption>,
    val adding: Boolean,
    val existing: List<ExistingBot>,
    val facts: String,
)

/**
 * The rules and taps of the About and Team steps for [CompanySetupDesk]: what each screen shows ([view]) and what it
 * asks of botdot by itself ([react]: the read, the Chief's chips, the SWOT, the story ideas, the proposal and the
 * connected apps). [save], [inTurn], [say] and [step] are the desk's.
 */
class SetupSteps internal constructor(
    private val store: Store,
    private val api: Api,
    private val scope: CoroutineScope,
    private val save: (edit: (Company) -> Company, body: (Company) -> JsonObject) -> Unit,
    private val inTurn: suspend (suspend (Api, String?) -> Company) -> Boolean,
    private val say: (String?) -> Unit,
    private val step: (String) -> Unit,
) {
    internal data class Local(
        val forId: String? = null,
        val screen: AboutScreen? = null,
        val reading: Boolean = false,
        val readFailed: Boolean = false,
        val asking: Set<String> = emptySet(),
        /** How many of the reads and asks for chips have ended: only rises, see [ProjectSaves.ended]. */
        val ended: Int = 0,
        val tried: Set<String> = emptySet(),
        val swotting: Boolean = false,
        val who: String? = null,
        val choosingWho: Boolean = false,
        val ideas: Map<String, List<String>> = emptyMap(),
        val missing: String = "",
        /** Chips the owner wrote, per question. */
        val own: Map<String, List<String>> = emptyMap(),
        /** A question's picks before Next. */
        val picked: Map<String, List<String>> = emptyMap(),
        val editing: String? = null,
        val proposing: Boolean = false,
        val proposeFailed: String = "",
        val long: Boolean = false,
        val adding: Boolean = false,
        val apps: Set<String>? = null,
        val appsAsked: Boolean = false,
        /** The Chief was asked for this project's team: not again by itself (nor on coming back to the step). */
        val proposeAsked: Boolean = false,
    )

    private val local = MutableStateFlow(Local())
    internal val held: StateFlow<Local> get() = local
    private var longTimer: Job? = null

    private fun company(): Company? = store.company.value.value?.company
    private fun features(): List<String> = store.version.value.value?.features.orEmpty()
    private fun today(): LocalDate = Clock.System.todayIn(TimeZone.currentSystemDefault())

    /** The server has the delivery date, and the project ends (an ongoing one, #925, has none). */
    private fun delivery(c: Company, features: List<String>): Boolean = CompanySetup.DELIVERY in features && !c.ongoing

    /** The About screen on show: a site's always its review; a new idea's where it was left, else where it starts. */
    private fun screenOf(c: Company, l: Local): AboutScreen =
        if (c.site) AboutScreen.Review else l.screen?.takeIf { it !is AboutScreen.Question || it.index < CompanySetup.questions(c).size } ?: CompanySetup.startScreen(c, delivery(c, features()))

    // ---------- what is asked of botdot by itself ----------

    /** Called with every change while the setup is at its steps: asks botdot for what the step on screen waits for. */
    internal fun react(c: Company, at: String, saving: Int) {
        val l = local.value
        if (at == "about") {
            if (c.about.isEmpty()) { if (!l.reading && !l.readFailed) read(c); return }
            val s = screenOf(c, l)
            if (l.screen != s) local.update { it.copy(screen = s) }
            val idle = saving == 0
            when (s) {
                is AboutScreen.Question -> {
                    val key = CompanySetup.questions(c)[s.index]
                    val basis = CompanySetup.basis(c, key)
                    refresh(c, key, c.card(key)?.basis != basis, basis, idle)
                }
                AboutScreen.Stories -> {
                    val who = whoOf(c, l)
                    if (l.who != who) local.update { it.copy(who = who) }
                    if (who !in l.ideas) ideasFor(c, who)
                }
                AboutScreen.Review -> {
                    val (stale, basis) = reviewChips(c)
                    reviewKeys(c).forEach { refresh(c, it, stale, basis, idle) }
                }
                AboutScreen.Delivery -> {}
            }
        } else if (at == "team") {
            if (c.proposal == null && !l.proposing && !l.proposeAsked && l.proposeFailed.isEmpty()) propose(c)
            if (!l.appsAsked) connectedApps()
        }
    }

    /** The group of stories shown: the one picked, else the first written, else users. */
    private fun whoOf(c: Company, l: Local): String = l.who ?: c.stories.firstOrNull()?.who ?: "users"

    /**
     * Whether the review's chips are stale, and the basis they are asked for (#787): a new idea's build on all its
     * answers, a site's come with its read.
     */
    private fun reviewChips(c: Company): Pair<Boolean, String> {
        val basis = CompanySetup.basis(c, "goal")
        return (if (c.site) c.suggestions == null else c.suggestions?.basis != basis) to basis
    }

    /** The keys whose chips the Chief writes on the review: the goal, the rules, and an idea's time. */
    private fun reviewKeys(c: Company) = listOfNotNull("goal", "never", if (c.site) null else "time")

    /**
     * The project shown, at its steps or not: another than the steps were drawn for keeps nothing of the last one's
     * but the account's connected apps, so one left and come back to starts where it stands.
     */
    internal fun follow(c: Company) {
        if (local.value.forId == c.id) return
        longTimer?.cancel()
        local.update { Local(forId = c.id, ended = it.ended, apps = it.apps, appsAsked = it.appsAsked) }
    }

    /**
     * What an ask for [c] ends with, kept only while its steps are still the ones shown: a project left meanwhile
     * neither shows its refusal on the next one nor ends the next one's own ask.
     */
    private fun ifShown(c: Company, change: (Local) -> Local) = local.update { if (it.forId == c.id) change(it) else it }

    private fun read(c: Company) {
        local.update { it.copy(reading = true) }
        scope.launch {
            try {
                store.tookProject(api.readCompany(store.named(c)))
                ifShown(c) { it.copy(readFailed = false) }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                say(e.message)
                ifShown(c) { it.copy(readFailed = true) }
            } finally {
                ifShown(c) { it.copy(reading = false, ended = it.ended + 1) }
            }
        }
    }

    /**
     * Fresh chips for [key] once the answers they build on are saved (#787): asked once per [basis], not while a save
     * is on its way. A failure leaves the ones drafted at the start.
     */
    private fun refresh(c: Company, key: String, stale: Boolean, basis: String, idle: Boolean) {
        val at = "$key:$basis"
        val id = "suggest:$key"
        var go = false
        local.update { l ->
            if (stale && idle && id !in l.asking && at !in l.tried) { go = true; l.copy(tried = l.tried + at, asking = l.asking + id) } else { go = false; l }
        }
        if (!go) return
        scope.launch {
            try {
                val r = api.suggestForCompany(key, store.named(c))
                val now = answered(r.id)
                store.tookProject(if (now != null) chipsOf(now, r) else r)
            } catch (e: CancellationException) { throw e } catch (_: Exception) {}
            finally { ifShown(c) { it.copy(asking = it.asking - id, ended = it.ended + 1) } }
        }
    }

    /** The project [id] while it is shown, as botdot answered it: the saves on their way are the Store's to lay over. */
    private fun answered(id: String): Company? = company()?.takeIf { it.id == id }?.let { store.saves.base(id) ?: it }

    /**
     * The Chief's answer [r] to an ask for chips, laid over the project shown [now]: its cards (one it dropped when the
     * questions ended early stays dropped) with their chips and words, its suggestions and screens, and [now]'s answers
     * and everything else, so what was saved while the chips were on their way stays.
     */
    private fun chipsOf(now: Company, r: Company): Company = now.copy(
        about = r.about.map { card -> now.card(card.key)?.let { card.copy(answer = it.answer, open = it.open) } ?: card },
        suggestions = r.suggestions ?: now.suggestions,
        screens = r.screens ?: now.screens,
    )

    /** True while [key]'s chips are on their way, when the chips there are are not shown. */
    private fun waiting(l: Local, key: String, stale: Boolean, basis: String): Boolean =
        "suggest:$key" in l.asking || (stale && "$key:$basis" !in l.tried)

    private fun ideasFor(c: Company, who: String) {
        local.update { it.copy(ideas = it.ideas + (who to emptyList())) }
        scope.launch {
            try {
                val r = api.storyIdeas(who, store.named(c))
                ifShown(c) { l -> l.copy(ideas = l.ideas + (who to r.stories), missing = r.group.ifEmpty { l.missing }) }
            } catch (e: CancellationException) { throw e } catch (_: Exception) {}
        }
    }

    private fun propose(c: Company) {
        local.update { it.copy(proposing = true, proposeAsked = true, long = false) }
        longTimer?.cancel()
        // One call of up to two minutes (web: public/company-team.js): a long wait says so.
        longTimer = scope.launch { delay(30_000); ifShown(c) { it.copy(long = true) } }
        scope.launch {
            try {
                store.saves.settled(c.id) // the team is proposed from the answers, the last one too
                store.tookProject(api.proposeTeam(store.named(c)))
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                ifShown(c) { it.copy(proposeFailed = e.message ?: tr("That didn't work")) }
            } finally {
                // The next project's own wait goes on.
                if (local.value.forId == c.id) longTimer?.cancel()
                ifShown(c) { it.copy(proposing = false) }
            }
        }
    }

    /** The apps the account has connected: a bot that needs another shows Connect. */
    private fun connectedApps() {
        local.update { it.copy(appsAsked = true) }
        scope.launch {
            val apps = try { api.connectors().connections.filter { it.status == "ACTIVE" }.map { it.toolkit }.toSet() } catch (e: CancellationException) { throw e } catch (_: Exception) { emptySet() }
            local.update { it.copy(apps = apps) }
        }
    }

    /** Goes on to [to] past the questions and stories: the Chief starts the SWOT meanwhile, where the setup has one. */
    private fun leave(c: Company, to: AboutScreen) {
        local.update { it.copy(screen = to) }
        if (!CompanySetup.hasSwot(c) || c.swot != null) return
        var go = false
        local.update { l -> if (l.swotting) { go = false; l } else { go = true; l.copy(swotting = true) } }
        if (!go) return
        scope.launch {
            try {
                // It is written once, from the answers: the last one too.
                store.saves.afterwards(c.id) { val r = api.companySwot(store.named(c)); store.tookProject(CompanySetup.withSwot(answered(r.id), r)) }.await()
            } catch (e: CancellationException) { throw e } catch (_: Exception) {}
            finally { ifShown(c) { it.copy(swotting = false) } }
        }
    }

    // ---------- the About step's taps ----------

    /** Try again, after the read failed. */
    fun retryRead() = local.update { it.copy(readFailed = false) }

    /** The header's Back: the screen before on a new idea's way. */
    fun back() {
        val c = company() ?: return
        val s = screenOf(c, local.value)
        CompanySetup.before(c, s, delivery(c, features()))?.let { b -> local.update { it.copy(screen = b) } }
    }

    private fun question(): Pair<Company, Int>? {
        val c = company() ?: return null
        val s = screenOf(c, local.value) as? AboutScreen.Question ?: return null
        return c to s.index
    }

    /** A chip of the question on screen tapped: picked or not, several at once. */
    fun pick(chip: String) {
        val (c, i) = question() ?: return
        val key = CompanySetup.questions(c)[i]
        local.update { l -> l.copy(picked = l.picked + (key to CompanySetup.pick(picked(c, l, key), chip, multi = true))) }
    }

    /** "Write your own" on the question on screen: a chip of the owner's, picked. */
    fun write(typed: String) {
        val (c, i) = question() ?: return
        val key = CompanySetup.questions(c)[i]
        val t = clean(typed).ifEmpty { return }
        local.update { l -> l.copy(own = own(l, key, t), picked = l.picked + (key to (picked(c, l, key) + t).distinct())) }
    }

    private fun picked(c: Company, l: Local, key: String): List<String> = l.picked[key] ?: CompanySetup.split(c.card(key)?.answer.orEmpty())
    private fun own(l: Local, id: String, t: String) = l.own + (id to (l.own[id].orEmpty() + t).distinct())
    private fun clean(typed: String) = typed.replace(Regex("\\s+"), " ").trim()

    /** Next: the question answered with its picks. */
    fun next() {
        val (c, i) = question() ?: return
        answer(c, i, picked(c, local.value, CompanySetup.questions(c)[i]).joinToString(CompanySetup.SEP))
    }

    /** Skip: the question answered with nothing. */
    fun skip() {
        val (c, i) = question() ?: return
        answer(c, i, "")
    }

    private fun answer(c: Company, i: Int, text: String) {
        val key = CompanySetup.questions(c)[i]
        val a = c.card(key) ?: AboutCard(key, SetupWords.ideaQuestion(c, key))
        local.update { it.copy(picked = it.picked - key) }
        val question = a.question.ifEmpty { SetupWords.ideaQuestion(c, key) }
        // Saved first: the next screen asks for its chips only once no save is on its way, so an
        // answer to that ask can't put back the project without this answer.
        saveAnswer(key, text, question)
        val then = CompanySetup.after(c, AboutScreen.Question(i), delivery(c, features()))
        if (CompanySetup.startsSwot(then)) leave(c, then) else local.update { it.copy(screen = then) }
    }

    private fun saveAnswer(key: String, text: String, question: String) =
        save({ it.copy(about = CompanySetup.answered(it.about, key, text, question)) }) { CompanySetup.patchAbout(it.about) }

    /** The "<who>" of the stories tapped: its chooser opens or closes. */
    fun chooseWho() = local.update { it.copy(choosingWho = !it.choosingWho) }

    /** A group picked in the chooser (or written, [typed]): its stories show. */
    fun pickWho(who: String, typed: Boolean = false) {
        val w = clean(who).ifEmpty { return }
        local.update { l -> l.copy(who = w, choosingWho = false, own = if (typed) own(l, "who", w) else l.own) }
    }

    /** A story added to the group shown (typed, or one of the Chief's ideas). */
    fun addStory(text: String) {
        val c = company() ?: return
        val who = whoOf(c, local.value)
        if (CompanySetup.addStory(c.stories, who, text) != null) saveStories { CompanySetup.addStory(it, who, text) ?: it }
    }

    /** A story's Start or Later flipped. */
    fun flipStory(group: Int, story: Int) {
        val (who, s) = story(group, story) ?: return
        saveStories { CompanySetup.setStart(it, who, s.text, !s.start) }
    }

    fun dropStory(group: Int, story: Int) {
        val (who, s) = story(group, story) ?: return
        saveStories { CompanySetup.dropStory(it, who, s.text) }
    }

    private fun story(group: Int, story: Int): Pair<String, Story>? = company()?.stories?.getOrNull(group)?.let { g -> g.items.getOrNull(story)?.let { g.who to it } }
    private fun saveStories(edit: (List<StoryGroup>) -> List<StoryGroup>) = save({ it.copy(stories = edit(it.stories)) }) { CompanySetup.patchStories(it.stories) }

    /** Next or Skip on the stories: on to the delivery date where the server has it, else the review. */
    fun storiesDone() {
        val c = company() ?: return
        leave(c, CompanySetup.after(c, AboutScreen.Stories, delivery(c, features())))
    }

    /** A delivery chip tapped (not Pick a date, which opens the calendar for [deliverOn]). */
    fun deliver(key: String) {
        val c = company() ?: return
        setDelivery(ProjectDelivery.tapped(c.deliverBy, key, today()))
    }

    /** A day picked on the calendar, as YYYY-MM-DD. */
    fun deliverOn(day: String) {
        ProjectDelivery.day(day) ?: return
        setDelivery(day)
    }

    private fun setDelivery(v: String) = save({ it.copy(deliverBy = v) }) { CompanySetup.patchText("deliverBy", v) }

    /** Skip on the delivery date: none is set, also when one was picked before (as on the web page, #2579); the review. */
    fun skipDelivery() {
        if (!company()?.deliverBy.isNullOrEmpty()) setDelivery("")
        deliveryDone()
    }

    /** Next on the delivery date: the review. */
    fun deliveryDone() = local.update { it.copy(screen = AboutScreen.Review) }

    /** A review row tapped: the stories open their screen, another row its editor (a second tap closes it). */
    fun openRow(key: String) {
        if (key == "stories") local.update { it.copy(screen = AboutScreen.Stories) }
        else local.update { it.copy(editing = if (it.editing == key) null else key) }
    }

    /** A chip of a review row tapped: the goal and the time are one, the rules several; an answer's chip answers it. */
    fun rowPick(key: String, chip: String) {
        val c = company() ?: return
        when (key) {
            "goal" -> setText("goal", CompanySetup.pick(listOfNotNull(c.goal.ifEmpty { null }), chip, false).firstOrNull().orEmpty())
            "time" -> setText("time", CompanySetup.pick(listOfNotNull(c.time.ifEmpty { null }), chip, false).firstOrNull().orEmpty())
            "never" -> setNever(chip, on = chip !in c.never)
            else -> answerRow(key, chip)
        }
    }

    /** "Write your own" on a review row with chips: the owner's chip, picked. */
    fun rowWrite(key: String, typed: String) {
        if (company() == null) return
        val t = clean(typed).ifEmpty { return }
        local.update { l -> l.copy(own = own(l, key, t)) }
        when (key) {
            "goal" -> setText("goal", t)
            "time" -> setText("time", t)
            "never" -> setNever(t, on = true)
            else -> answerRow(key, t)
        }
    }

    private fun setText(field: String, v: String) = save({ if (field == "goal") it.copy(goal = v) else it.copy(time = v) }) { CompanySetup.patchText(field, v) }

    private fun setNever(line: String, on: Boolean) =
        save({ it.copy(never = if (on) (it.never + line).distinct() else it.never - setOf(line)) }) { CompanySetup.patchLines("never", it.never) }

    /** A review row's answer saved (empty: the editor closes and nothing changes). */
    fun answerRow(key: String, typed: String) {
        val c = company() ?: return
        val t = clean(typed)
        local.update { it.copy(editing = null) }
        if (t.isEmpty()) return
        val k = key.removePrefix("about:")
        val card = c.card(k)
        val question = card?.let { SetupWords.questionOf(c, it) } ?: SetupWords.ideaQuestion(c, k)
        saveAnswer(k, t, card?.question?.ifEmpty { null } ?: question)
    }

    /** "Build my team": on to Team. */
    fun buildTeam() {
        local.update { it.copy(editing = null) }
        step("team")
    }

    // ---------- the Team step's taps ----------

    /** Try again, after the Chief couldn't put the team together. */
    fun retryPropose() = local.update { it.copy(proposeFailed = "", proposeAsked = false) }

    private fun change(key: String, change: (Proposed) -> Map<String, JsonElement>) = save({ c ->
        c.proposed()?.firstOrNull { it.key == key }?.let { c.copy(proposal = CompanySetup.edited(c.proposal.orEmpty(), key, change(it))) } ?: c
    }) { CompanySetup.patch(it.proposal.orEmpty()) }

    /** A bot's Routines switched on or off. */
    fun routines(key: String, on: Boolean) = change(key) { mapOf("routinesOn" to JsonPrimitive(on)) }

    /** A bot's "Asks first": one of [CompanySetup.ASKS]. */
    fun asksFirst(key: String, value: String) {
        if (value in CompanySetup.ASKS) change(key) { mapOf("asksFirst" to JsonPrimitive(value)) }
    }

    /**
     * "Connect <app>": the address of its sign-in to open, or "" when there is none to open (connected at once, or
     * refused: said).
     */
    @Throws(Exception::class)
    suspend fun connect(app: String): String = try {
        val link = api.connectApp(app)
        if (link.noAuth) local.update { it.copy(apps = it.apps.orEmpty() + app) }
        if (link.noAuth) "" else link.redirectUrl.orEmpty()
    } catch (e: CancellationException) {
        throw e
    } catch (e: Exception) {
        say(e.message); ""
    }

    /** The Vault's entries a gap of [kind] can be filled with; null when it couldn't be read (said): nothing opens. */
    @Throws(Exception::class)
    suspend fun pickable(kind: String): List<VaultItem>? = try {
        TeamReaches.pickable(api.vault(), kind)
    } catch (e: CancellationException) {
        throw e
    } catch (e: Exception) {
        say(e.message ?: tr("Can't reach botdot.")); null
    }

    /** A gap filled with the Vault's entry [id]. */
    fun fill(key: String, kind: String, need: String, id: String) = change(key) { TeamReaches.picked(it, kind, need, id) }

    /** "Add existing bot": the account's bots open or close. */
    fun adding() = local.update { it.copy(adding = !it.adding) }

    /** Duplicate: a copy of one of the owner's bots joins the team. */
    @Throws(Exception::class)
    suspend fun duplicate(bot: String): Boolean = inTurn { a, to -> a.duplicateIntoTeam(bot, to) }

    // ---------- what the steps show ----------

    internal fun view(c: Company, at: String, features: List<String>, bots: List<Bot>, l: Local): StepsState {
        val mine = l.forId == c.id
        val k = if (mine) l else Local()
        return StepsState(at, if (at == "about") about(c, features, k) else null, if (at == "team") team(c, features, bots, k) else null)
    }

    private fun about(c: Company, features: List<String>, l: Local): AboutStepState {
        val delivery = delivery(c, features)
        val reading = c.about.isEmpty()
        val s = screenOf(c, l)
        val today = today()
        var title = c.name.ifEmpty { c.start }
        var previous: String? = null
        var titleWaiting = false
        var chipsWaiting = false
        var chips = emptyList<SetupChip>()
        var nextOn = true
        var rows = emptyList<ReviewLine>()
        val who = whoOf(c, l)
        val name = when {
            reading -> "reading"
            s is AboutScreen.Question -> "question"
            s == AboutScreen.Stories -> "stories"
            s == AboutScreen.Delivery -> "delivery"
            else -> "review"
        }
        when {
            reading -> {}
            s is AboutScreen.Question -> {
                val key = CompanySetup.questions(c)[s.index]
                val a = c.card(key) ?: AboutCard(key, SetupWords.ideaQuestion(c, key))
                val basis = CompanySetup.basis(c, key)
                val waiting = waiting(l, key, a.basis != basis, basis)
                val picked = l.picked[key] ?: CompanySetup.split(a.answer)
                previous = CompanySetup.previous(c, key)
                // A question the Chief wrote is held until it is written again from the answers before it (#1298).
                titleWaiting = waiting && CompanySetup.questionScreen(c, key)?.draft == true
                title = SetupWords.ideaQuestion(c, key)
                chipsWaiting = waiting
                chips = CompanySetup.chips(if (waiting) emptyList() else a.chips.orEmpty(), picked, l.own[key].orEmpty()).map { SetupChip(it, it, it in picked) }
                nextOn = picked.isNotEmpty()
            }
            s == AboutScreen.Stories -> {
                previous = CompanySetup.split(c.card(CompanySetup.questions(c).lastOrNull().orEmpty())?.answer.orEmpty()).firstOrNull()
                title = tr("I want my")
            }
            s == AboutScreen.Delivery -> {
                title = tr("When should it be delivered?")
                nextOn = c.deliverBy.isNotEmpty()
            }
            else -> {
                val (stale, basis) = reviewChips(c)
                rows = CompanySetup.reviewKeys(c, delivery).map { row(c, it, l, today, it in reviewKeys(c) && waiting(l, it, stale, basis)) }
            }
        }
        return AboutStepState(
            screen = name,
            ticks = if (c.site || reading) 0 else CompanySetup.count(c),
            tick = if (c.site || reading) 0 else CompanySetup.tick(c, s),
            back = !reading && !c.site && CompanySetup.before(c, s, delivery) != null,
            title = title,
            named = c.name.isNotEmpty(),
            start = c.start,
            sources = c.sources,
            readFailed = l.readFailed,
            previous = previous,
            titleWaiting = titleWaiting,
            chipsWaiting = chipsWaiting,
            chips = chips,
            nextOn = nextOn,
            who = who,
            whoLabel = SetupWords.whoWord(who),
            choosingWho = l.choosingWho,
            whoChips = if (l.choosingWho) CompanySetup.chips(CompanySetup.whoWords(c.stories, who, l.missing), emptyList(), l.own["who"].orEmpty()).map { SetupChip(it, SetupWords.whoWord(it), false) } else emptyList(),
            ideas = CompanySetup.ideas(l.ideas[who].orEmpty(), c.stories, who),
            stories = c.stories.map { StoryGroupView(it.who, SetupWords.whoWord(it.who), it.items) },
            delivery = ProjectDelivery.chips(c.deliverBy, today),
            swot = c.swot,
            swotShown = !c.site && CompanySetup.hasSwot(c) && (c.swot != null || l.swotting),
            rows = rows,
        )
    }

    /** What a review row shows: the answer as one line, or null while not answered. */
    private fun value(c: Company, key: String): String? = when (key) {
        "stories" -> c.stories.filter { it.items.isNotEmpty() }.joinToString("\n") { g -> I18n.upperFirst(SetupWords.whoWord(g.who)) + ": " + g.items.joinToString(" · ") { it.text } }
        "goal" -> c.goal
        "never" -> c.never.joinToString(", ")
        "time" -> c.time
        "deliverBy" -> if (c.deliverBy == ProjectDelivery.NONE) tr("Indefinite") else null
        else -> c.card(key.removePrefix("about:"))?.answer
    }?.takeIf { it.isNotEmpty() }

    private fun row(c: Company, key: String, l: Local, today: LocalDate, waiting: Boolean): ReviewLine {
        val value = value(c, key)
        val day = if (key == "deliverBy") ProjectDelivery.day(c.deliverBy)?.toString() else null
        val card = if (key.startsWith("about:")) c.card(key.removePrefix("about:")) else null
        // What the owner has yet to answer on a site's review, as the setup asked before (#670).
        val wanted = c.site && value == null && day == null && (card?.open == true || key == "goal" || key == "never")
        val sug = c.suggestions
        fun of(chief: List<String>?, picked: List<String>, plusOwn: String = key) =
            CompanySetup.chips(if (waiting) emptyList() else chief.orEmpty(), picked, l.own[plusOwn].orEmpty()).map { SetupChip(it, it, it in picked) }
        var editor = "chips"
        var chips = emptyList<SetupChip>()
        var multi = false
        var question = ""
        var answer = ""
        when (key) {
            "stories" -> editor = "stories"
            "goal" -> chips = of(sug?.goal, listOfNotNull(c.goal.ifEmpty { null }))
            "never" -> { chips = of(sug?.never, c.never); multi = true }
            "time" -> chips = of(sug?.time, listOfNotNull(c.time.ifEmpty { null }))
            "deliverBy" -> editor = "delivery"
            else -> {
                val k = key.removePrefix("about:")
                question = card?.let { SetupWords.questionOf(c, it) } ?: SetupWords.ideaQuestion(c, k)
                if (card?.answer.isNullOrEmpty() && !card?.chips.isNullOrEmpty()) chips = of(card!!.chips, emptyList())
                else { editor = "field"; answer = card?.answer.orEmpty() }
            }
        }
        return ReviewLine(key, SetupWords.rowLabel(c, key), value, day, wanted, l.editing == key, editor, chips, multi,
            if (key == "deliverBy") ProjectDelivery.chips(c.deliverBy, today) else emptyList(), question, answer, waiting)
    }

    private fun team(c: Company, features: List<String>, bots: List<Bot>, l: Local): TeamStepState {
        val proposed = c.proposed()
        return TeamStepState(
            proposing = proposed == null,
            wait = if (l.long) tr("Almost there…") else tr("Putting your team together…"),
            failed = l.proposeFailed,
            cards = cards(c, features, bots, l),
            asks = asks(),
            adding = l.adding,
            existing = if (l.adding) CompanySetup.existing(bots, proposed.orEmpty()).map { ExistingBot(it.id, it.name, it.description, it.color, it.outfit, CompanySetup.added(proposed.orEmpty(), it.id)) } else emptyList(),
            facts = trn(c.facts, "{n} fact", "{n} facts"),
        )
    }

    /** The choices of "Asks first", each its key and words. */
    internal fun asks(): List<SetupOption> = SetupWords.asks().map { (k, w) -> SetupOption(k, w) }

    /**
     * The review of a conversational project's first step (#2450): its bots' cards as the Team step draws them, with
     * the assignment, tools and schedule each is made with, and Connect once [reviewing] read the connected apps.
     */
    internal fun review(c: Company, features: List<String>, bots: List<Bot>, l: Local): List<SetupBotCard> =
        cards(c, features, bots, if (l.forId == c.id) l else Local(apps = l.apps))

    /** Called with every change while the review shows: the apps the account has connected, read once, for Connect. */
    internal fun reviewing(c: Company) {
        if (!local.value.appsAsked) connectedApps()
    }

    private fun cards(c: Company, features: List<String>, bots: List<Bot>, l: Local): List<SetupBotCard> {
        val reaches = TeamReaches.FEATURE in features
        return c.proposed().orEmpty().map { b ->
            if (b.existing) {
                val bot = bots.firstOrNull { it.id == b.bot }
                SetupBotCard(
                    key = b.key, existing = true, name = bot?.name ?: b.name, description = bot?.description ?: b.description, color = bot?.color ?: b.color,
                    assignment = null, tools = emptyList(), schedule = null, owns = emptyList(), connects = emptyList(), routines = "", routinesOn = false,
                    access = emptyList(), computer = false, asksFirst = null, previewLabel = "", preview = "", previewShown = false,
                    connect = emptyList(), gaps = emptyList(), outfit = bot?.outfit,
                )
            } else {
                val missing = CompanySetup.missing(b, l.apps)
                val gaps = if (reaches) TeamReaches.gaps(b) else emptyList()
                SetupBotCard(
                    key = b.key, existing = false, name = b.name, description = b.description, color = b.color,
                    assignment = if (c.conversation) b.prompt.ifBlank { b.description } else null,
                    tools = if (c.conversation) b.tools else emptyList(),
                    schedule = if (c.conversation) b.schedule?.let { words -> listOf(words, c.creationZone).filter { it.isNotBlank() }.joinToString(" · ") } else null,
                    owns = b.owns,
                    connects = b.connects.map { SetupTag(CompanySetup.appName(it), it in missing) },
                    routines = b.routines, routinesOn = b.routinesOn,
                    access = if (reaches) (b.logins + b.ssh).map { SetupTag(it.name ?: it.need, it.id == null) } else emptyList(),
                    computer = reaches && b.computer,
                    asksFirst = if (b.from == null) b.asksFirst else null,
                    previewLabel = if (c.site) tr("Yesterday") else tr("Week one"),
                    preview = b.preview.ifEmpty { "—" },
                    previewShown = b.preview.isNotEmpty() || missing.isNotEmpty() || gaps.isNotEmpty(),
                    connect = missing.map { SetupOption(it, tr("Connect {app}", "app" to CompanySetup.appName(it))) },
                    gaps = gaps.map { (kind, n) -> SetupGap(kind, n.need, if (kind == TeamReaches.SSH) tr("SSH key for {need}", "need" to n.need) else tr("Login for {need}", "need" to n.need)) },
                    outfit = null,
                )
            }
        }
    }
}
