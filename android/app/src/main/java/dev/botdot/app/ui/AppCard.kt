package dev.botdot.app.ui

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.Description
import androidx.compose.material.icons.outlined.Edit
import androidx.compose.material.icons.outlined.History
import androidx.compose.material.icons.outlined.Restore
import androidx.compose.material.icons.outlined.OpenInFull
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.platform.rememberNestedScrollInteropConnection
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.botdot.app.data.Api
import dev.botdot.app.data.AppData
import dev.botdot.app.data.InteractiveView
import dev.botdot.app.data.Mentions
import dev.botdot.app.data.Pages
import dev.botdot.app.data.Tile
import dev.botdot.app.data.tr
import kotlinx.coroutines.launch

/**
 * An interactive page's tile on the Board, drawn as the app itself (ADR 353, #2227): a card with its title, a small "App" badge and a menu
 * (Open full screen, Change it…, Versions, Reset its data, Remove from Board), and the page below in the locked-down WebView interactive
 * pages already use, as high as the page says it is. What it saves and is handed is [AppData]'s. [modifier] is put on the card's head, so that it takes a tap, a hold and a drag as the Board's
 * tiles do (a tap on the page itself is the app's); [botName] is the name of the page's bot.
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
fun AppCard(t: Tile, appData: AppData, api: Api?, botName: String, modifier: Modifier, onFull: () -> Unit, onChange: (String) -> Unit, onChanged: () -> Unit, tell: (String) -> Unit) {
    val p = LocalPaper.current
    val page = t.page ?: return
    val app = t.app ?: return
    val scope = rememberCoroutineScope()
    var menu by remember { mutableStateOf(false) }
    var versions by remember { mutableStateOf<InteractiveView?>(null) }
    var resetting by remember { mutableStateOf(false) }
    var removing by remember { mutableStateOf(false) }
    // The signed address is made anew with each read of the Board: the card keeps the one it was drawn with, until the page has a new version.
    val frame = remember(t.id, page.version, page.updatedAt) { app.frame }
    var height by remember(page.bot, page.slug) { mutableIntStateOf(appData.heightOf(page.bot, page.slug)) }
    val shape = Radius.card

    Column(Modifier.fillMaxWidth().raised(shape, p.raise2)) {
        Row(modifier.fillMaxWidth().padding(start = Space.s16, top = Space.s4, bottom = Space.s4), verticalAlignment = Alignment.CenterVertically) {
            Icon(Icons.Outlined.Description, contentDescription = null, tint = p.muted, modifier = Modifier.size(15.dp))
            Spacer(Modifier.size(Space.s8))
            Box(Modifier.weight(1f, fill = false)) { Title(t.title) }
            Text(tr("App"), color = p.faint, fontSize = Type.s12, maxLines = 1, modifier = Modifier.padding(start = Space.s8).background(p.fill, Radius.pill).padding(horizontal = Space.s8, vertical = 1.dp))
            Spacer(Modifier.weight(1f))
            Box {
                IconButton(onClick = { menu = true }) { Icon(Icons.Filled.MoreVert, contentDescription = tr("More"), tint = p.muted, modifier = Modifier.size(20.dp)) }
                DropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
                    @Composable fun item(icon: androidx.compose.ui.graphics.vector.ImageVector, label: String, err: Boolean = false, go: () -> Unit) =
                        DropdownMenuItem(text = { Text(label, color = if (err) p.err else p.text) }, leadingIcon = { Icon(icon, contentDescription = null, tint = if (err) p.err else p.muted) }, onClick = { menu = false; go() })
                    item(Icons.Outlined.OpenInFull, tr("Open full screen")) { onFull() }
                    item(Icons.Outlined.Edit, tr("Change it…")) { onChange("@${botName.takeIf { it.isNotEmpty() }?.let { Mentions.shortName(it) + "/" }.orEmpty()}${Mentions.shortName(t.title)} ") }
                    item(Icons.Outlined.History, tr("Versions")) {
                        val a = api ?: return@item tell(tr("Not connected to botdot"))
                        scope.launch { runCatching { a.viewFile(Pages.src(page.bot, page.slug)) }.onSuccess { v -> v.interactive?.let { versions = it } }.onFailure { tell(it.message ?: tr("Couldn't load")) } }
                    }
                    item(Icons.Outlined.Restore, tr("Reset its data…")) { resetting = true }
                    item(Icons.Outlined.Delete, tr("Remove from Board"), err = true) { removing = true }
                }
            }
        }
        Box(Modifier.fillMaxWidth().height(height.dp).clip(RoundedCornerShape(bottomStart = Radius.r14, bottomEnd = Radius.r14)).semantics { contentDescription = t.title }) {
            // The page scrolls inside the card when it is higher than the card may be; at its ends the Board scrolls on.
            SandboxedFrame(frame, null, p.raise2.toArgb(), Modifier.fillMaxWidth().height(height.dp).nestedScroll(rememberNestedScrollInteropConnection()),
                AppHold(appData, page.bot, page.slug, app.rev) { height = it })
        }
    }

    versions?.let { site ->
        VersionsSheet(t.title, site, onShow = { n ->
            versions = null
            DocViewer.open = DocViewer.Request(dev.botdot.app.data.DocumentView.withQuery(Pages.src(page.bot, page.slug), "version=$n"), t.title, botName, page = DocViewer.PageAt(page.bot, page.slug))
        }, onCurrent = { n ->
            versions = null
            val a = api ?: return@VersionsSheet tell(tr("Not connected to botdot"))
            scope.launch { runCatching { a.setPageVersion(page.bot, page.slug, n) }.onSuccess { tell(dev.botdot.app.data.InteractivePages.shownAgain(n)); onChanged() }.onFailure { tell(it.message ?: tr("Couldn't change it")) } }
        }, onDismiss = { versions = null })
    }
    if (resetting) AlertDialog(
        onDismissRequest = { resetting = false },
        title = { Text(tr("Reset the data of “{title}”?", "title" to t.title), color = p.text) },
        text = { Text(tr("Everything the app saved is erased, on all your devices, and the app starts empty."), color = p.text) },
        confirmButton = {
            TextButton(onClick = {
                resetting = false
                val a = api ?: return@TextButton tell(tr("Not connected to botdot"))
                scope.launch {
                    runCatching { a.resetAppData(page.bot, page.slug, appData.me) }
                        .onSuccess { appData.reset(page.bot, page.slug); tell(tr("The data of the app was reset")) } // every frame of the page on this device is handed nothing kept
                        .onFailure { tell(it.message ?: tr("Couldn't change it")) }
                }
            }) { Text(tr("Reset"), color = p.err) }
        },
        dismissButton = { TextButton(onClick = { resetting = false }) { Text(tr("Cancel"), color = p.text) } },
    )
    if (removing) AlertDialog(
        onDismissRequest = { removing = false },
        title = { Text(tr("Remove “{title}”?", "title" to t.title), color = p.text) },
        text = { Text(tr("It goes off your Board."), color = p.text) },
        confirmButton = {
            TextButton(onClick = {
                removing = false
                val a = api ?: return@TextButton tell(tr("Not connected to botdot"))
                scope.launch { runCatching { a.setPageOnBoard(page.bot, page.slug, false) }.onSuccess { onChanged() }.onFailure { tell(it.message ?: tr("Couldn't remove")) } }
            }) { Text(tr("Remove"), color = p.err) }
        },
        dismissButton = { TextButton(onClick = { removing = false }) { Text(tr("Cancel"), color = p.text) } },
    )
}
