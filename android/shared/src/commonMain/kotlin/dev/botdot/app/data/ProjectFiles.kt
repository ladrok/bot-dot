package dev.botdot.app.data

import kotlinx.serialization.Serializable
import kotlin.time.Clock
import kotlin.time.Instant
import kotlinx.datetime.DateTimeUnit
import kotlinx.datetime.LocalDate
import kotlinx.datetime.TimeZone
import kotlinx.datetime.minus
import kotlinx.datetime.toLocalDateTime
import kotlinx.datetime.todayIn

/**
 * The Files tile of a project's board (`project-files`; web: public/company-files-view.js, docs/api.md "The Files
 * tile"): the newest files of the project's folder, from GET /api/company/files. The server never starts the account's
 * computer for it: while it is off the answer is `off` with no files. This file draws nothing (ui/ProjectFilesTile.kt).
 */
@Serializable
data class RecentFile(val name: String = "", val path: String = "", val size: Long = 0, val at: Long = 0)

@Serializable
data class RecentFiles(val state: String = "off", val files: List<RecentFile> = emptyList())

object ProjectFiles {
    const val FEATURE = "project-files"
    const val PIECE = "files"
    /** Asked again at most this often while the board is on screen. */
    const val AGAIN_MS = 60_000L

    /** Whose Files a project's folder [folder] (its name) is: Files opens it as that owner, at its one place. */
    fun owner(folder: String): String = UploadedFiles.FOLDER + folder

    /**
     * What stands in place of the files list, for the tile and the Overview alike (ADR 236, ADR 245): "Loading…" before the
     * first answer, "Information unavailable" when that failed, the computer being off, none yet; null when there are files
     * to show (the saved ones stay when a later read fails: [problem] says so). Web: ProjectOverview.filesLine.
     */
    fun line(files: RecentFiles?, error: String?): String? = when {
        files == null -> if (error == null) tr("Loading…") else tr("Information unavailable")
        files.state == "off" -> tr("Files are unavailable while the computer is off.")
        files.files.isEmpty() -> tr("No files yet.")
        else -> null
    }

    /** Why the files could not be read again, null when they could; "Showing saved information" when the saved ones are shown. */
    fun problem(files: RecentFiles?, error: String?): String? =
        error?.let { "${tr("Couldn't load files")}: $it" + if (files != null) " · ${tr("Showing saved information")}" else "" }

    /** The files of a project as last read, and why the last read failed; what was read before stays when one fails. */
    class Read(val files: RecentFiles? = null, val error: String? = null) {
        val line: String? get() = line(files, error)
        val problem: String? get() = problem(files, error)

        /** The next state after one more [load]: its answer, or these files with the error it failed with. */
        suspend fun again(load: suspend () -> RecentFiles): Read =
            try { Read(load(), null) } catch (e: kotlinx.coroutines.CancellationException) { throw e } catch (e: Exception) { Read(files, e.message ?: tr("Couldn't load files")) }
    }

    /** The folder a file is in, from the project's folder: "" at its top. */
    fun folderOf(path: String): String = path.substringBeforeLast('/', "")

    /**
     * The Files route a tap on one of the tile's files goes to: the project's folder at the file's folder, the file
     * opened over it (web: Files.openFolderFile). [encode] is Uri.encode on the phone.
     */
    fun fileRoute(folder: String, path: String, encode: (String) -> String): String =
        "files/${encode(UploadedFiles.FOLDER + folder)}?root=&path=${encode(folderOf(path))}&file=${encode(path)}"

    /** When a file changed, as Files says it: its time today, "Yesterday", else its day ("4 Nov"). */
    fun whenOf(at: Long, zone: TimeZone = TimeZone.currentSystemDefault(), today: LocalDate = Clock.System.todayIn(zone)): String {
        if (at <= 0) return ""
        val t = Instant.fromEpochMilliseconds(at)
        val day = t.toLocalDateTime(zone).date
        return when (day) {
            today -> formatDate(t, "HH:mm", null, zone)
            today.minus(1, DateTimeUnit.DAY) -> tr("Yesterday")
            else -> formatDate(t, if (day.year == today.year) I18n.shortDay else "d MMM yyyy", I18n.language, zone)
        }
    }
}
