package dev.botdot.app.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CallEnd
import androidx.compose.material.icons.filled.Mic
import androidx.compose.material.icons.filled.MicOff
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.botdot.app.data.VoiceBar
import dev.botdot.app.data.tr

/**
 * The bar of a voice conversation above the message box (ADR 328), as the web page's `.voice-bar`: what the conversation
 * is doing (Listening, Working, Speaking, or Muted), the words heard so far, the microphone's switch and Hang up.
 */
@Composable
fun VoiceBarRow(bar: VoiceBar, onMute: () -> Unit, onHangUp: () -> Unit, modifier: Modifier = Modifier) {
    val p = LocalPaper.current
    Row(
        modifier.fillMaxWidth().sunken(Radius.card).padding(start = Space.s12, top = Space.s4, end = Space.s4, bottom = Space.s4),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Space.s8),
    ) {
        // The mode is read out when it changes; the words heard so far are not (they change every moment).
        Text(bar.label, color = p.text, fontSize = Type.s14, fontWeight = FontWeight.SemiBold, maxLines = 1, modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite })
        Text(bar.caption, color = p.muted, fontSize = Type.s14, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
        val mute = if (bar.muted) tr("Unmute") else tr("Mute")
        Box(
            Modifier.size(48.dp).clip(CircleShape).clickable(onClickLabel = mute, role = Role.Switch, onClick = onMute).semantics { contentDescription = mute },
            contentAlignment = Alignment.Center,
        ) { Icon(if (bar.muted) Icons.Filled.MicOff else Icons.Filled.Mic, contentDescription = null, tint = if (bar.muted) p.err else p.text, modifier = Modifier.size(22.dp)) }
        val hang = tr("Hang up")
        Box(
            Modifier.size(48.dp).clip(CircleShape).clickable(onClickLabel = hang, role = Role.Button, onClick = onHangUp).semantics { contentDescription = hang },
            contentAlignment = Alignment.Center,
        ) { Icon(Icons.Filled.CallEnd, contentDescription = null, tint = p.err, modifier = Modifier.size(22.dp)) }
    }
}
