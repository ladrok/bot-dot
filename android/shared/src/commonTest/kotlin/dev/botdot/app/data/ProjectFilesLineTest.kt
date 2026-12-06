package dev.botdot.app.data

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.test.runTest
import kotlin.test.assertFailsWith

/** What the Files tile and the Overview's Files say in place of a list (ADR 236, ADR 245), worded once for both phones. */
class ProjectFilesLineTest {
    private val some = RecentFiles("on", listOf(RecentFile("a.md", "a.md", 1, 1)))

    @Test fun theLineSaysComingUnavailableOffOrEmptyAndNothingWhenThereAreFiles() {
        assertEquals("Loading…", ProjectFiles.line(null, null))
        assertEquals("Information unavailable", ProjectFiles.line(null, "no answer"))
        assertEquals("Files are unavailable while the computer is off.", ProjectFiles.line(RecentFiles("off", emptyList()), null))
        assertEquals("No files yet.", ProjectFiles.line(RecentFiles("on", emptyList()), null))
        assertNull(ProjectFiles.line(some, null))
        assertNull(ProjectFiles.line(some, "later read failed"), "the saved files are shown, the problem is its own line")
        assertEquals("Files are unavailable while the computer is off.", ProjectFiles.line(RecentFiles("off", emptyList()), "later read failed"))
    }

    @Test fun theProblemNamesWhyTheFilesCouldNotBeReadAndThatSavedOnesShow() {
        assertNull(ProjectFiles.problem(some, null))
        assertEquals("Couldn't load files: no answer", ProjectFiles.problem(null, "no answer"))
        assertEquals("Couldn't load files: no answer · Showing saved information", ProjectFiles.problem(some, "no answer"))
    }

    @Test fun aReadThatFailsKeepsTheFilesAndAnEmptyMessageIsSaidInOurWords() = runTest {
        val first = ProjectFiles.Read().again { some }
        assertEquals(some, first.files)
        assertNull(first.error)
        val failed = first.again { throw IllegalStateException("botdot is restarting") }
        assertEquals(some, failed.files, "kept")
        assertEquals("botdot is restarting", failed.error)
        assertEquals("Couldn't load files", first.again { throw IllegalStateException() }.error)
        assertNull(failed.again { some }.error, "read again: no error")
        assertFailsWith<CancellationException> { first.again { throw CancellationException("stopped") } }
    }
}
