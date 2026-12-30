package dev.botdot.app.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.saveable.rememberSaveable
import dev.botdot.app.data.Api
import dev.botdot.app.data.ProjectCards
import dev.botdot.app.data.Repeat
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.MapSerializer
import kotlinx.serialization.builtins.serializer

/**
 * What is half-typed on the projects' pages, by project and field (#2638; web: `drafts` in public/company-home.js, iOS:
 * ProjectDrafts.swift): a page shows one project after another in the same place, and each field holds its own project's
 * words. An empty text is a field open with nothing in it; null, nothing typed there.
 */
internal class ProjectDrafts {
    private val kept = mutableStateMapOf<String, String>()
    private var used = false

    operator fun get(project: String, field: String): String? = kept["$project $field"]

    operator fun set(project: String, field: String, words: String?) {
        used = true
        if (words == null) kept.remove("$project $field") else kept["$project $field"] = words
    }

    /** Botdot took [words]: they leave the field, unless others were typed there meanwhile. */
    fun sent(project: String, field: String, words: String) { if (this[project, field]?.trim() == words.trim()) this[project, field] = null }

    /** Add a task's row: its words, whom it is for and when. */
    fun adding(project: String): Adding = this[project, ADD]?.let { runCatching { Api.JSON.decodeFromString(Adding.serializer(), it) }.getOrNull() } ?: Adding()
    fun keepAdding(project: String, row: Adding) { this[project, ADD] = Api.JSON.encodeToString(Adding.serializer(), row) }

    /** The card's ask left half-typed in a project with the cards [cards]: [ProjectCards.NEW], a card's id (its Change), or null. */
    fun ask(project: String, cards: List<String>): String? =
        if (!this[project, card(null)].isNullOrBlank()) ProjectCards.NEW else cards.firstOrNull { !this[project, card(it)].isNullOrBlank() }

    /** Signed out, or another botdot: nor does what Android kept come back. */
    fun clear() { used = true; kept.clear() }

    internal fun saved(): String = Api.JSON.encodeToString(MAP, kept.toMap())

    /** What Android kept over the app's restart; an app still running knows better. */
    internal fun restore(saved: String) {
        if (used) return
        used = true
        runCatching { Api.JSON.decodeFromString(MAP, saved) }.getOrNull()?.let { kept.putAll(it) }
    }

    /** [dropped]: the words the owner kept as text, not read again for a day or a rhythm. */
    @Serializable
    data class Adding(val typed: String = "", val who: String? = null, val due: String? = null, val repeat: Repeat? = null, val dropped: String = "")

    companion object {
        const val ADD = "add"
        /** Add a task on a botdot without the full To-do: plain words. */
        const val ADD_PLAIN = "add.plain"
        const val DECIDE = "decide"
        const val CHANGE = "change"
        fun todo(id: String) = "todo.$id"
        /** A card's Change, or a new card's ask (null). */
        fun card(id: String?) = "card.$id"
        /** Other, under a card's question [q]. */
        fun answer(card: String, q: String?) = "answer.$card.$q"
        private val MAP = MapSerializer(String.serializer(), String.serializer())
    }
}

/** Keeps [drafts] over the app's restart, with the screen that shows them. */
@Composable
internal fun KeepDrafts(drafts: ProjectDrafts) {
    rememberSaveable(saver = Saver<ProjectDrafts, String>(save = { it.saved() }, restore = { drafts.apply { restore(it) } })) { drafts }
}
