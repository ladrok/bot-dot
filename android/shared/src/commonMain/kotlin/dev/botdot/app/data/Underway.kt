package dev.botdot.app.data

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.update

/**
 * The uploads and deletes that go on when their screen is left, for both phones: whose each is and how far, kept for
 * the process, so any screen of the same files or project says it (FilesWork, ProjectSources).
 */
object Underway {
    /** One of them: [of] names whose it is, [words] how far ("Deleting 2 of 4"). */
    data class Going(val key: Any, val api: Api, val of: String, val words: String)

    private val _going = MutableStateFlow<List<Going>>(emptyList())
    val going: StateFlow<List<Going>> = _going

    /** What is under way for [of], in one line; null for nothing. */
    fun words(going: List<Going>, api: Api?, of: String): String? =
        going.filter { it.api === api && it.of == of }.joinToString(" · ") { it.words }.ifEmpty { null }

    /** Runs [block], which says how far it is, for [of]: said until it ends. */
    internal suspend fun <T> run(api: Api, of: String, block: suspend ((String) -> Unit) -> T): T {
        val key = Any()
        return try {
            block { words ->
                val now = Going(key, api, of, words)
                _going.update { all -> if (all.any { it.key === key }) all.map { if (it.key === key) now else it } else all + now }
            }
        } finally {
            _going.update { all -> all.filterNot { it.key === key } }
        }
    }
}
