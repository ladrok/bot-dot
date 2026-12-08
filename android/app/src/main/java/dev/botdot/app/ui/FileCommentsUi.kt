package dev.botdot.app.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.botdot.app.data.CommentEdit
import dev.botdot.app.data.FileComment
import dev.botdot.app.data.FileComments
import dev.botdot.app.data.FileCommentsDesk
import dev.botdot.app.data.tr
import dev.botdot.app.data.trn

/**
 * A Markdown file of a bot's folder, drawn rendered with comments (#2109, ADR 329): cut into its paragraphs, each its own
 * selection with Comment in its menu ([LocalComment]), and a comment stands as a card under the paragraph it is on. What
 * was selected, written and answered is text, drawn as it is, never as markup (ADR 004). A passage the file no longer
 * has (the bot edited it) is listed at the end. Above the file, a bar counts the drafts: Discard, and Send to the bot.
 * [bot]: the bot's name.
 */
@Composable
internal fun CommentedDocument(desk: FileCommentsDesk, text: String, bot: String, modifier: Modifier = Modifier) {
    val p = LocalPaper.current
    val state by desk.state.collectAsState()
    val chunks = remember(text) { FileComments.chunks(text) }
    val name = bot.ifBlank { tr("Bot") }
    val places = remember(chunks, state.comments, state.editing) {
        val byChunk = HashMap<Int, MutableList<FileComment>>()
        val lost = mutableListOf<FileComment>()
        state.comments.forEach { c -> val i = FileComments.placeOf(chunks, c.quote); if (i < 0) lost += c else byChunk.getOrPut(i) { mutableListOf() }.add(c) }
        val editAt = state.editing?.let { FileComments.placeOf(chunks, it.quote) }
        Triple(byChunk, lost, editAt)
    }
    val (byChunk, lost, editAt) = places
    Column(modifier.fillMaxSize()) {
        val drafts = state.drafts.size
        if (drafts > 0) Row(Modifier.fillMaxWidth().padding(horizontal = Space.s16, vertical = Space.s8), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Space.s8)) {
            Text(trn(drafts, "{n} comment not sent yet", "{n} comments not sent yet"), color = p.muted, fontSize = Type.s14, modifier = Modifier.weight(1f))
            SecondaryButton(onClick = { desk.discard() }, enabled = !state.sending) { Text(tr("Discard"), color = p.text) }
            Button(onClick = { desk.send() }, enabled = !state.sending, colors = ButtonDefaults.buttonColors(containerColor = p.ink, contentColor = p.inkText)) {
                Text(if (drafts == 1) tr("Send to {name}", "name" to name) else tr("Send {n} to {name}", "n" to drafts, "name" to name), maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
        state.error?.takeIf { it.isNotBlank() }?.let { Text(it, color = p.err, fontSize = Type.s14, modifier = Modifier.padding(horizontal = Space.s16, vertical = Space.s4).clickable { desk.errorSeen() }) }
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = Space.s16, vertical = Space.s12)) {
            chunks.forEachIndexed { i, chunk ->
                val comment = remember(desk, chunk) { CommentBox { q -> desk.comment(q, chunk.plain) } }
                Column(Modifier.padding(top = if (i == 0) 0.dp else Space.s12)) {
                    CompositionLocalProvider(LocalComment provides comment) { MarkdownText(chunk.text, onWeb = null, paths = null) }
                    byChunk[i].orEmpty().forEach { c -> CommentThread(desk, c, state.editing?.takeIf { it.id == c.id }, name) }
                    // A passage just selected: its card, empty, under its paragraph.
                    state.editing?.takeIf { it.id == null && editAt == i }?.let { CommentThread(desk, null, it, name) }
                }
            }
            // A comment with no place (the file was edited) still shows, with the passage it was made on.
            state.editing?.takeIf { it.id == null && (editAt == null || editAt < 0) }?.let { CommentThread(desk, null, it, name) }
            if (lost.isNotEmpty()) {
                Text(tr("These passages aren't in this version of the file"), color = p.muted, fontSize = Type.s14, fontWeight = FontWeight.SemiBold, modifier = Modifier.padding(top = Space.s24, bottom = Space.s8))
                lost.forEach { c -> CommentThread(desk, c, state.editing?.takeIf { it.id == c.id }, name) }
            }
            Spacer(Modifier.height(Space.s32))
        }
    }
}

/** One comment: its card, or the card being written ([editing]; [c] is null for a new one). */
@Composable
private fun CommentThread(desk: FileCommentsDesk, c: FileComment?, editing: CommentEdit?, bot: String) {
    val p = LocalPaper.current
    Column(Modifier.padding(top = Space.s8).fillMaxWidth().background(p.raise2, Radius.card).padding(Space.s12), verticalArrangement = Arrangement.spacedBy(Space.s8)) {
        val quote = editing?.quote ?: c?.quote.orEmpty()
        Text(quote, color = p.muted, fontSize = Type.s12, maxLines = 2, overflow = TextOverflow.Ellipsis)
        if (editing != null) return@Column CommentField(desk, editing, bot)
        c ?: return@Column
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(tr("You"), color = p.text, fontWeight = FontWeight.SemiBold, fontSize = Type.s14, modifier = Modifier.weight(1f))
            Text(when (c.state) { "draft" -> tr("Not sent"); "done" -> tr("Done"); else -> tr("Sent") }, color = p.muted, fontSize = Type.s12)
        }
        Text(c.text, color = p.text, fontSize = Type.s14)
        if (c.state == "sent") Row(horizontalArrangement = Arrangement.spacedBy(Space.s8)) {
            Text(bot, color = p.text, fontWeight = FontWeight.SemiBold, fontSize = Type.s14)
            Text(tr("Writing"), color = p.muted, fontSize = Type.s14)
        }
        c.reply?.let { reply ->
            Text(bot, color = p.text, fontWeight = FontWeight.SemiBold, fontSize = Type.s14)
            Text(reply, color = p.text, fontSize = Type.s14)
        }
        Row {
            if (c.state == "draft") CardAction(tr("Edit")) { desk.edit(c.id) }
            CardAction(tr("Delete")) { desk.delete(c.id) }
        }
    }
}

/** The words of a comment being written or changed: Cancel, and Comment which keeps it as a draft. */
@Composable
private fun CommentField(desk: FileCommentsDesk, e: CommentEdit, bot: String) {
    val p = LocalPaper.current
    var text by remember(e.id, e.quote) { mutableStateOf(e.text) }
    val focus = remember { FocusRequester() }
    LaunchedEffect(e.id, e.quote) { runCatching { focus.requestFocus() } }
    BasicTextField(text, { text = it.take(2000); desk.typing(text) }, textStyle = TextStyle(color = p.text, fontSize = Type.s14), cursorBrush = SolidColor(p.text),
        modifier = Modifier.fillMaxWidth().defaultMinSize(minHeight = 72.dp).focusRequester(focus).background(p.sunk, Radius.small).padding(Space.s12),
        decorationBox = { inner -> if (text.isEmpty()) Text(tr("Comment for {name}", "name" to bot), color = p.faint, fontSize = Type.s14); inner() })
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(Space.s8)) {
        SecondaryButton(onClick = { desk.cancel() }, modifier = Modifier.weight(1f)) { Text(tr("Cancel"), color = p.text) }
        Button(onClick = { desk.save() }, enabled = text.isNotBlank(), modifier = Modifier.weight(1f), colors = ButtonDefaults.buttonColors(containerColor = p.ink, contentColor = p.inkText)) { Text(tr("Comment")) }
    }
}

@Composable
private fun CardAction(label: String, onClick: () -> Unit) {
    val p = LocalPaper.current
    Text(label, color = p.muted, fontSize = Type.s14, modifier = Modifier.defaultMinSize(minHeight = 48.dp).clickable(onClick = onClick).padding(horizontal = Space.s8, vertical = Space.s12))
}
