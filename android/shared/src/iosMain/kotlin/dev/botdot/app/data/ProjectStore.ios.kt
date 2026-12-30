package dev.botdot.app.data

import kotlinx.coroutines.Job
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch

/**
 * Projects on the iPhone (#1366), for the botdot of [home]: a [ProjectDesk] on the same shared [Store] as Home, which
 * follows the live feed. [watch] hands the screen a new [ProjectState] after every change, on the main thread. Home
 * keeps one for the switch of spaces; each project's page keeps its own and [close]s it when it goes.
 */
class ProjectStore(private val home: HomeStore) {
    private val scope = MainScope()
    // What waits for Undo is sent when the page goes, on a scope that outlives this store (close() ends [scope] at once).
    private val desk = ProjectDesk(home.store, home.api, scope, Leaving)

    /** The project's calendar (#695): its own desk, on the same Store, which the calendar tile [CalendarDesk.close]s. */
    fun calendar(): CalendarDesk = CalendarDesk(home.store, home.api, scope)

    /** Calls [onChange] with the project's page now and after every change, until the returned job is cancelled or [close]. */
    fun watch(onChange: (ProjectState) -> Unit): Job = scope.launch { desk.state.collect { onChange(it) } }

    fun show(id: String) = desk.show(id)

    /** The Files tile's files are asked while the page is on screen. */
    fun follow(on: Boolean) = desk.follow(on)

    @Throws(Exception::class) suspend fun refresh() = desk.refresh()
    @Throws(Exception::class) suspend fun tidy(): String = desk.tidy()
    @Throws(Exception::class) suspend fun chiefChat(): String = desk.chiefChat()

    fun openCard(id: String) = desk.openCard(id)
    fun closeCard() = desk.closeCard()
    @Throws(Exception::class) suspend fun ask(text: String): Boolean = desk.ask(text)
    /** True once botdot took the answer; false (said) when it didn't, so the card's buttons work again. */
    @Throws(Exception::class) suspend fun answer(card: String, text: String): Boolean = desk.answer(card, text)
    @Throws(Exception::class) suspend fun closeQuestions(card: String) = desk.closeQuestions(card)
    @Throws(Exception::class) suspend fun refreshCard(card: String) = desk.refreshCard(card)
    /** A card's text drawn [size] times its normal size: true once botdot took it, false (said) when it refused. */
    @Throws(Exception::class) suspend fun sizeCard(card: String, size: Double): Boolean = desk.sizeCard(card, size)
    /** The arranged board after a tile was moved or resized, saved whole; false when botdot refused it. */
    @Throws(Exception::class) suspend fun arrange(layout: Map<String, BoardCanvas.R>): Boolean = desk.arrange(layout)
    /** A long press on a board never arranged puts its tiles on the canvas and saves that (ADR 130); false when there is nothing to start or botdot refused. */
    @Throws(Exception::class) suspend fun arrangeFirst(): Boolean = desk.arrangeFirst()
    /** Keep going, Change direction or Stop on the check-in that waits: whether it went, and for Change the Chief chat's first words. */
    @Throws(Exception::class) suspend fun answerCheckin(day: Int, decision: String): ProjectDesk.CheckinResult = desk.answerCheckin(day, decision)
    /** A goal's Remove (false, said, when refused), and Change: the Chief chat it started ("" when none). */
    @Throws(Exception::class) suspend fun removeGoal(id: String): Boolean = desk.removeGoal(id)
    @Throws(Exception::class) suspend fun askGoalChange(id: String, text: String): String = desk.askGoalChange(id, text)
    /** A goal's "Show as", and a tick of its [index]th step (null: Done of a goal without steps); false when nothing went. */
    @Throws(Exception::class) suspend fun setGoalDisplay(id: String, display: String): Boolean = desk.setGoalDisplay(id, display)
    @Throws(Exception::class) suspend fun tickGoal(id: String, index: Int?, done: Boolean): Boolean = desk.tickGoal(id, index, done)
    /** The dispatch plan card's Approve (true) or Stop, one at a time. */
    @Throws(Exception::class) suspend fun answerDispatch(review: String, approve: Boolean): Boolean = desk.answerDispatch(review, approve)
    /** A card's Remove stands as "Removed · Undo" for a few seconds, then it is sent; [undoRemoveCard] sends nothing (false: too late). */
    @Throws(Exception::class) suspend fun removeCard(card: String) = desk.removeCard(card)
    fun undoRemoveCard(card: String): Boolean = desk.undoRemoveCard(card)
    @Throws(Exception::class) suspend fun putPiece(piece: String) = desk.putPiece(piece)
    /** The Chief's suggested bot: Add (true) or dismiss. */
    @Throws(Exception::class) suspend fun answerSuggested(add: Boolean): Boolean = desk.answerSuggested(add)

    /** The week's plan's Approve and Change, and the decisions' Add and Remove. */
    @Throws(Exception::class) suspend fun approvePlan(): Boolean = desk.approvePlan()
    @Throws(Exception::class) suspend fun changePlan(text: String): Boolean = desk.changePlan(text)
    @Throws(Exception::class) suspend fun addDecision(typed: String): Boolean = desk.addDecision(typed)
    @Throws(Exception::class) suspend fun deleteDecision(id: String): Boolean = desk.deleteDecision(id)

    /** The To-do (#692): its filter, a tick, Delete, and Add. */
    fun todoFilter(filter: String) = desk.todoFilter(filter)
    @Throws(Exception::class) suspend fun tickTodo(id: String, done: Boolean) = desk.tickTodo(id, done)
    @Throws(Exception::class) suspend fun deleteTodo(id: String) = desk.deleteTodo(id)
    /** Undo of a tick or a Delete (false: too late), and an item's edit (#1882): only what differs is sent. */
    @Throws(Exception::class) suspend fun untickTodo(id: String): Boolean = desk.untickTodo(id)
    fun undoDeleteTodo(id: String): Boolean = desk.undoDeleteTodo(id)
    @Throws(Exception::class) suspend fun editTodo(id: String, text: String?, bot: String?, due: String?, repeat: Repeat?, stopRepeat: Boolean): Boolean =
        desk.editTodo(id, ProjectTodo.Edit(text, bot, due, repeat, stopRepeat))
    /** A quick pick over an item's When sheet (Tomorrow, Next week, No date, Stop repeating). */
    @Throws(Exception::class) suspend fun quickEditTodo(id: String, quick: ProjectTodo.Quick): Boolean = desk.editTodo(id, ProjectTodo.quickEdit(quick))
    /** Add a task that also reads a day or a rhythm at the end of [typed] (#1890); the words the owner [dropped] stay text. */
    @Throws(Exception::class) suspend fun addTyped(typed: String, who: String?, due: String?, repeat: Repeat?, dropped: String): Boolean = desk.addTyped(typed, who, due, repeat, dropped)

    fun offered(team: String): List<Bot> = desk.offered(team)
    fun newBotWords(team: String?): String = desk.newBotWords(team)
    @Throws(Exception::class) suspend fun addOwn(ids: List<String>): Boolean = desk.addOwn(ids)
    @Throws(Exception::class) suspend fun removeOwn(id: String): Boolean = desk.removeOwn(id)
    @Throws(Exception::class) suspend fun addToTeam(team: String, ids: List<String>): Boolean = desk.addToTeam(team, ids)
    @Throws(Exception::class) suspend fun makeLead(team: String, bot: String): Boolean = desk.makeLead(team, bot)

    @Throws(Exception::class) suspend fun rename(name: String): Boolean = desk.rename(name)
    @Throws(Exception::class) suspend fun setColor(color: String): Boolean = desk.setColor(color)
    @Throws(Exception::class) suspend fun setLead(bot: String?): Boolean = desk.setLead(bot)
    @Throws(Exception::class) suspend fun setArchived(on: Boolean): Boolean = desk.setArchived(on)
    @Throws(Exception::class) suspend fun setStart(text: String): Boolean = desk.setStart(text)
    @Throws(Exception::class) suspend fun addLink(typed: String): Boolean = desk.addLink(typed)
    @Throws(Exception::class) suspend fun removeSource(id: String): Boolean = desk.removeSource(id)
    @Throws(Exception::class) suspend fun addNever(text: String): Boolean = desk.addNever(text)
    @Throws(Exception::class) suspend fun removeNever(index: Int): Boolean = desk.removeNever(index)
    @Throws(Exception::class) suspend fun setTime(text: String): Boolean = desk.setTime(text)
    @Throws(Exception::class) suspend fun setUpdates(every: String): Boolean = desk.setUpdates(every)
    @Throws(Exception::class) suspend fun setReportRhythm(team: String, every: String): Boolean = desk.setReportRhythm(team, every)
    @Throws(Exception::class) suspend fun setStandupOn(on: Boolean): Boolean = desk.setStandupOn(on)
    @Throws(Exception::class) suspend fun setStandupTime(time: String): Boolean = desk.setStandupTime(time)
    @Throws(Exception::class) suspend fun delete(dropFolder: Boolean): Boolean = desk.delete(dropFolder)
    @Throws(Exception::class) suspend fun saveTeam(team: String?, name: String, bots: List<String>, lead: String?): Boolean = desk.saveTeam(team, name, bots, lead)
    @Throws(Exception::class) suspend fun deleteTeam(team: String): Boolean = desk.deleteTeam(team)
    @Throws(Exception::class) suspend fun addableLogins(): List<VaultItem>? = desk.addableLogins()
    @Throws(Exception::class) suspend fun addLogin(id: String): Boolean = desk.addLogin(id)
    @Throws(Exception::class) suspend fun removeLogin(id: String): Boolean = desk.removeLogin(id)
    /** Files picked in Files, by their copies' [paths] and their [names], added as sources; [unread]: those not copied. */
    @Throws(Exception::class) suspend fun addFiles(project: String, paths: List<String>, names: List<String>, unread: List<String>): Boolean =
        desk.addFiles(project, paths.zip(names) { p, n -> outgoingFile(p, n) }, unread)

    fun close() {
        desk.close()
        scope.cancel()
    }
}

/** The scope of what must be sent after a page is gone: the app's own. */
private val Leaving = MainScope()
