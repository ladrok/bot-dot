package dev.botdot.app.data

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * Where a file's comments stand as both phones draw it (#2109, #2349): under the paragraph each passage is in, the ones
 * whose passage is gone at the end, and the card being written with them; the words of the drafts' bar and of a card.
 */
class FileCommentsLayoutTest {
    private val text = "# Plan\n\nWe ship **on Friday**, after the review.\n\n- one\n- two\n\nLast words."
    private fun c(id: String, quote: String, state: String = "draft") = FileComment(id, "a.md", quote = quote, text = "t", state = state)

    @Test fun eachCommentStandsUnderItsParagraphAndAPassageThatIsGoneAtTheEnd() {
        val one = c("c1", "on Friday")
        val two = c("c2", "Last words.", "done")
        val gone = c("c3", "Not in the file any more", "sent")
        val layout = FileComments.layout(text, FileCommentsState(listOf(one, two, gone)))
        assertEquals(4, layout.chunks.size)
        assertEquals(listOf(one), layout.under(1))
        assertEquals(listOf(two), layout.under(3))
        assertTrue(layout.under(0).isEmpty())
        assertTrue(layout.under(9).isEmpty(), "a paragraph the file hasn't")
        assertEquals(listOf(gone), layout.lost)
        assertEquals(-1, layout.newAt, "nothing is being written")
        assertFalse(layout.newLost)
    }

    @Test fun aPassageJustSelectedOpensItsCardUnderItsParagraphOrAtTheEndAndADraftIsChangedInPlace() {
        val draft = c("c1", "on Friday")
        val selected = FileComments.layout(text, FileCommentsState(listOf(draft), editing = CommentEdit(null, "two")))
        assertEquals(2, selected.newAt)
        assertFalse(selected.newLost)
        assertNull(selected.editing(draft), "a new card is not the draft's")
        val nowhere = FileComments.layout(text, FileCommentsState(editing = CommentEdit(null, "elsewhere")))
        assertEquals(-1, nowhere.newAt)
        assertTrue(nowhere.newLost, "a passage the file hasn't: its card after the paragraphs")
        val changing = FileComments.layout(text, FileCommentsState(listOf(draft), editing = CommentEdit("c1", "on Friday", text = "Say more")))
        assertEquals("Say more", changing.editing(draft)?.text)
        assertEquals(-1, changing.newAt, "a draft changed stays where it stands")
        assertFalse(changing.newLost)
    }

    @Test fun aSelectionInTheDrawnFileIsTheWordsItShowsWithoutTheListsMarks() {
        assertEquals("one two", FileComments.selected("• one\n• two"))
        assertEquals("first second", FileComments.selected("1. first\n2. second"))
        assertEquals("done todo", FileComments.selected("☑︎ done\n☐ todo"))
        assertEquals("on Friday, after", FileComments.selected("  on   Friday,\nafter "))
        val chunks = FileComments.chunks(text)
        assertEquals(2, FileComments.placeOf(chunks, FileComments.selected("• one\n• two")), "found in the paragraph it was selected in")
    }

    @Test fun theBarCountsTheDraftsAndACardSaysWhereItsCommentIs() {
        assertEquals("1 comment not sent yet", FileComments.unsent(1))
        assertEquals("3 comments not sent yet", FileComments.unsent(3))
        assertEquals("Send to Scout", FileComments.sendTo(1, "Scout"))
        assertEquals("Send 3 to Scout", FileComments.sendTo(3, "Scout"))
        assertEquals("Not sent", FileComments.stateWord("draft"))
        assertEquals("Sent", FileComments.stateWord("sent"))
        assertEquals("Done", FileComments.stateWord("done"))
    }
}
