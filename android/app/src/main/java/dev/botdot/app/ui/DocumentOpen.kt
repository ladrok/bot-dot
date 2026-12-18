package dev.botdot.app.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import dev.botdot.app.BotDotApp
import dev.botdot.app.answerview.copyText
import dev.botdot.app.data.DocumentExport
import dev.botdot.app.data.tr

/** Whether a reply is a document (#348): the shared rule ([DocumentExport.isDocument]). */
internal fun isDocument(text: String): Boolean = DocumentExport.isDocument(text)

/** A document's title from its text: its first heading, else its first line. */
internal fun documentTitle(text: String): String = DocumentExport.documentTitle(text)

/** "Open as document" under a long reply, from a server with `document-export`: the reply full screen in the viewer,
 *  with Export. [from]: who wrote it. */
@Composable
fun OpenAsDocument(text: String?, from: String) {
    if (text.isNullOrBlank()) return
    val app = BotDotApp.of(LocalContext.current)
    val server by app.store.version.value.collectAsState()
    if (!DocumentExport.shows(server?.features)) return
    // A reply with an answer view is exported as its text: the `alt`, its tables as Markdown tables (ADR 264).
    val views = LocalAnswerViews.current
    val plain = remember(text, views) { if (views != null && text.contains("```ui")) views.copyText(text) else text }
    val long = remember(plain) { isDocument(plain) }
    if (!long) return
    val p = LocalPaper.current
    Row(
        Modifier.padding(top = Space.s12).raised(Radius.pill)
            .clickable { DocViewer.open = DocViewer.Request(src = "", name = documentTitle(plain), from = from, text = plain) }
            .padding(horizontal = Space.s12, vertical = Space.s8),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(tr("Open as document") + "  ↗", color = p.text, fontSize = Type.s14)
    }
}
