package dev.botdot.app.data

import kotlinx.atomicfu.locks.SynchronizedObject
import kotlinx.atomicfu.locks.synchronized
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/**
 * The owner's changes of a project's setup on their way to botdot, for both phones: sent one after another in the
 * order they were made, since each PATCH carries a whole list and an older one arriving last would overwrite a newer
 * answer. Each is drawn at once and stays drawn over whatever botdot says meanwhile ([over]) until its own answer.
 *
 * They belong to the [Store], not to a screen, so one made is sent also when its screen or project is left. A change is
 * an edit of a project, applied to what botdot answered last as it is sent; as it can be laid over a project that has
 * it already, applying it twice must change nothing more.
 */
internal class ProjectSaves(
    private val scope: CoroutineScope,
    /** botdot's answer to a save. */
    private val took: (Company) -> Unit,
    /** A save was made or refused: the project (as botdot last answered it, when refused) is drawn again. */
    private val draw: (id: String, back: Company?) -> Unit,
) : SynchronizedObject() {
    private class Save(val edit: (Company) -> Company, val send: suspend (Company) -> Company) {
        val done = CompletableDeferred<Company>()
    }

    /** One project's saves, the first one on its way; [base] is the project as botdot last answered it. */
    private class Line(var base: Company) { val waiting = ArrayDeque<Save>() }

    // Never held while calling out: the Store calls in here with a lock of its own.
    private val lines = mutableMapOf<String, Line>()
    private val _counts = MutableStateFlow<Map<String, Int>>(emptyMap())
    /** How many saves of each project have no answer yet. */
    val counts: StateFlow<Map<String, Int>> = _counts.asStateFlow()
    fun count(id: String?): Int = _counts.value[id] ?: 0
    private val _ended = MutableStateFlow(0)
    /** How many saves were answered: only rises, as a count that went up and down again tells a slow reader nothing. */
    val ended: StateFlow<Int> = _ended.asStateFlow()

    /**
     * Adds a save of [c], the project shown: [edit] draws it, [send] is given the project as botdot last answered it.
     * The answer fails with botdot's words when it is refused; the saves after it go on.
     */
    fun add(c: Company, edit: (Company) -> Company, send: suspend (Company) -> Company): Deferred<Company> {
        val save = Save(edit, send)
        var started: Line? = null
        synchronized(this) {
            val line = lines[c.id] ?: Line(c).also { lines[c.id] = it; started = it }
            line.waiting += save
            // Counted before it is drawn: what waits for the saves to end must not see the change without its save.
            _counts.update { it + (c.id to line.waiting.size) }
        }
        draw(c.id, null)
        started?.let { scope.launch { work(c.id, it) } }
        return save.done
    }

    private suspend fun work(id: String, line: Line) {
        while (true) {
            val (save, base) = synchronized(this) {
                val next = line.waiting.firstOrNull()
                if (next == null) { if (lines[id] === line) lines.remove(id); return }
                next to line.base
            }
            val answer = try {
                Result.success(save.send(base))
            } catch (e: Throwable) {
                if (e is CancellationException) try { currentCoroutineContext().ensureActive() } catch (gone: CancellationException) { save.done.cancel(gone); throw gone }
                Result.failure(e)
            }
            val ours = synchronized(this) {
                line.waiting.removeFirst()
                answer.onSuccess { line.base = it }
                lines[id] === line
            }
            // Left for another botdot, or the project deleted: sent all the same, its answer shown nowhere.
            if (ours) {
                answer.fold(took) { draw(id, base(id)) }
                synchronized(this) { if (lines[id] === line) _counts.update { if (line.waiting.isEmpty()) it - id else it + (id to line.waiting.size) } }
                _ended.update { it + 1 }
            }
            answer.fold(save.done::complete, save.done::completeExceptionally)
        }
    }

    /** [c] with the changes that have no answer yet: how it is drawn, whoever says it is so. */
    fun over(c: Company): Company = edits(c.id).fold(c) { now, edit -> edit(now) }
    private fun edits(id: String) = synchronized(this) { lines[id]?.waiting?.map { it.edit }.orEmpty() }

    /** botdot answered a change of the project with [c]: the next save is made on it. */
    fun answered(c: Company) = synchronized(this) { lines[c.id]?.base = c }

    /** The project [id] as botdot last answered it, without the changes on their way; null when none are. */
    fun base(id: String): Company? = synchronized(this) { lines[id]?.base }

    /** Waits for the saves of [id] made until now: what is asked of botdot next is built on them. False: one was refused. */
    suspend fun settled(id: String): Boolean {
        val all = synchronized(this) { lines[id]?.waiting?.map { it.done }.orEmpty() }
        return all.map { d ->
            try { d.await(); true } catch (e: Throwable) { currentCoroutineContext().ensureActive(); false }
        }.all { it }
    }

    /**
     * [ask] once the saves of [id] made until now have their answers (given false when one was refused). It belongs to the
     * Store as they do, so what was tapped is also asked when the screen is left while it waits.
     */
    fun <T> afterwards(id: String, ask: suspend (saved: Boolean) -> T): Deferred<T> {
        val done = CompletableDeferred<T>()
        scope.launch { try { done.complete(ask(settled(id))) } catch (e: Throwable) { done.completeExceptionally(e); if (e is CancellationException) throw e } }
        return done
    }

    /** The project [id] is deleted, or with null another botdot is shown: nothing of its saves is drawn any more. */
    fun forget(id: String? = null) = synchronized(this) {
        if (id == null) lines.clear() else lines.remove(id)
        _counts.update { if (id == null) emptyMap() else it - id }
    }
}
