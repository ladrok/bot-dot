package dev.botdot.app.ui

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.TextFieldValue
import dev.botdot.app.data.Mentions
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** Picking a mention in the message box, then "/" for the picked bot's jobs. */
class MentionsUiTest {
    private val bot = Mentions.Row(Mentions.Kind.BOT, "@FleetDoctor", "Fleet Doctor", bot = "fleet")
    private fun typed(t: String) = TextFieldValue(t, TextRange(t.length))

    @Test fun aSlashRightAfterAPickedBotTakesTheSpace() {
        val (picked, end) = pickMention(typed("Ask @fle"), bot)
        assertEquals(typed("Ask @FleetDoctor "), picked)
        val slash = slashAfterPick(picked, typed("Ask @FleetDoctor /"), end)
        assertEquals(typed("Ask @FleetDoctor/"), slash)
    }

    @Test fun anythingElseIsTypedAsIs() {
        val (picked, end) = pickMention(typed("Ask @fle"), bot)
        assertNull(slashAfterPick(picked, typed("Ask @FleetDoctor x"), end))
        assertNull(slashAfterPick(picked, typed("Ask @FleetDoctor /"), -1)) // nothing picked
    }

    @Test fun noNewSpaceNoSlashSwap() {
        val (_, end) = pickMention(TextFieldValue("Ask @fle now", TextRange(8)), bot)
        assertEquals(-1, end)
    }

    // "@all" wherever it stands in a group's chat is marked: a message for every member at once (#2027).
    private val group = Mentions.World("group:g1", emptyList(), emptyList(), all = true, allAnywhere = true)

    @Test fun allIsTintedInTheBubbleWhereverItStands() {
        val shown = withMentions("Hey @all, where does this stand?", group, Color.Blue)
        assertEquals(listOf(4 to 8), shown.spanStyles.map { it.start to it.end })
        assertEquals(emptyList<Pair<Int, Int>>(), withMentions("Type `@all` or mail@all.example", group, Color.Blue).spanStyles.map { it.start to it.end })
        assertEquals(emptyList<Pair<Int, Int>>(), withMentions("Hey @all", Mentions.World("group:g1", emptyList(), emptyList()), Color.Blue).spanStyles.map { it.start to it.end })
    }

    @Test fun allIsMarkedInTheMessageBoxWhereverItStands() {
        val shown = CommandChips(group, Color.Blue).filter(androidx.compose.ui.text.AnnotatedString("Hey @all, and @ALL")).text
        assertEquals(listOf(4 to 8, 14 to 18), shown.spanStyles.map { it.start to it.end })
        assertEquals(emptyList<Pair<Int, Int>>(), CommandChips(group, Color.Blue).filter(androidx.compose.ui.text.AnnotatedString("plain words")).text.spanStyles.map { it.start to it.end })
    }
}
