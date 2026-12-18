package dev.botdot.app.ui

import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.saveable.Saver
import dev.botdot.app.data.Panel
import dev.botdot.app.data.tr

// The settings panel's rules ([Panel], [SettingsPanel]) are the shared layer's, which the iPad draws too; here what Compose needs.

/** The panel survives a turn of the screen. */
val PanelSaver = Saver<Panel?, List<String>>(
    save = { p -> p?.let { listOf(it.chat, it.jobs.toString(), it.fromSettings.toString()) } ?: emptyList() },
    restore = { l -> l.takeIf { it.size == 3 }?.let { Panel(it[0], it[1].toBoolean(), it[2].toBoolean()) } },
)

/** The chat is under the panel: it is not on screen, so its new replies stay new (ADR 005). */
val LocalChatCovered = compositionLocalOf { false }

/** Set where a screen stands in the panel beside the chat: what its close button does. Null where it covers the chat (there's Back). */
val LocalPanelClose = compositionLocalOf<(() -> Unit)?> { null }

/** The panel's close button, in the screen's top bar; nothing where the screen covers the chat. */
@Composable
fun PanelClose() {
    val close = LocalPanelClose.current ?: return
    IconButton(onClick = close) { Icon(Icons.Filled.Close, contentDescription = tr("Close")) }
}
