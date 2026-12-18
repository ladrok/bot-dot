package dev.botdot.app.data

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * What Files offers both phones over a selection and a folder upload (#603, #576): the bar under what is picked, the
 * words of a folder's upload, the grid's pictures, and what an HTML file opens as (ADR 281).
 */
class FilesSelectionTest {
    private val file = WorkspaceEntry(name = "a.txt", path = "a.txt")
    private val folder = WorkspaceEntry(name = "docs", path = "docs", type = "folder")
    private val kept = WorkspaceEntry(name = "notes.md", path = "uploads/notes.md", kept = true)
    private val listing = WorkspaceListing(entries = listOf(file, folder, kept), readOnly = false)

    @Test fun theBarOffersWhatEveryOnePickedCanAndDownloadWhenAnyCan() {
        val can = { e: WorkspaceEntry -> FilesExplorer.can(WorkspaceFiles.SERVER, listing, e, emptySet()) }
        val both = FilesExplorer.bar(listOf(can(file), can(folder)))
        assertTrue(both.move); assertTrue(both.copies); assertTrue(both.download, "the file downloads"); assertTrue(both.delete)
        val withKept = FilesExplorer.bar(listOf(can(file), can(kept)))
        assertFalse(withKept.move, "what botdot keeps doesn't move")
        assertFalse(withKept.delete, "nor is it deleted")
        assertTrue(withKept.download)
        val folders = FilesExplorer.bar(listOf(can(folder)))
        assertFalse(folders.download, "a folder alone has nothing to download")
        val none = FilesExplorer.bar(emptyList())
        assertFalse(none.move || none.copies || none.download || none.delete, "nothing picked, nothing offered")
    }

    @Test fun aFolderUploadSaysHowFarItIsAndWhatDidntGo() {
        assertEquals("Uploading Photos: 2 of 5", FilesExplorer.folderProgressWords("Photos", 2, 5))
        assertEquals("Uploaded Photos", FilesExplorer.folderDoneWords("Photos", 0, 5))
        assertEquals("Photos: 1 of 5 files didn't upload.", FilesExplorer.folderDoneWords("Photos", 1, 5))
        assertEquals("Photos has more than 1,000 files: upload at most that many at a time.", FilesExplorer.folderTooManyWords("Photos"))
    }

    @Test fun theGridShowsSmallPicturesAsThemselves() {
        assertEquals(WorkspaceFiles.thumb("b1", "computer", "p/a.png"), FilesExplorer.thumbOf("b1", "computer", WorkspaceEntry(name = "a.png", path = "p/a.png", size = 10)))
        assertNull(FilesExplorer.thumbOf("b1", "server", WorkspaceEntry(name = "a.png", path = "a.png", size = 2L * 1024 * 1024)), "over 1 MB: its icon")
        assertNull(FilesExplorer.thumbOf("b1", "server", file), "not a picture")
    }

    @Test fun anHtmlFileWithAFrameOpensRenderedWithItsNoteAndAStaleFrameIsReadAgain() {
        val frame = "https://sandbox.test/acct1/abc.def/index.html"
        val v = FileView(name = "a.html", kind = "text", text = "<p>hi</p>", preview = HtmlPreview(frame, "2026-01-01T00:00:00Z"))
        val on = listOf(DocumentView.FEATURE, DocumentView.HTML_PREVIEW)
        assertEquals(frame, DocumentView.htmlFrame(v, "a.html", on))
        assertEquals("rendered", DocumentView.modeFor(v, "a.html", on))
        assertEquals("Only what is in this file loads", DocumentView.frameNote(v))
        assertEquals("The files beside it load, nothing from the internet", DocumentView.frameNote(v.copy(preview = v.preview!!.copy(bundle = true))))
        assertNull(DocumentView.htmlFrame(v, "a.html", listOf(DocumentView.FEATURE)), "an older botdot: its source")
        assertTrue(DocumentView.frameStale(v, kotlin.time.Instant.parse("2026-01-02T00:00:00Z")))
    }

    @Test fun aCutFileSaysSoUnlessItIsShownRenderedAndOneThatDownloadsSaysToSaveIt() {
        val cut = FileView(name = "a.txt", kind = "text", text = "x", truncated = true)
        assertEquals("Too large to show whole. Showing its start (up to 1 MB or 1,000 lines). Save it to see everything.", DocumentView.cutWords(cut, framed = false))
        assertEquals("Too large to show whole. Showing its start (up to 1 MB or 1,000 lines).", DocumentView.cutWords(cut.copy(downloadable = false), framed = false))
        assertNull(DocumentView.cutWords(cut, framed = true), "a rendered page is the whole file")
        assertNull(DocumentView.cutWords(cut.copy(truncated = false), framed = false))
    }
}
