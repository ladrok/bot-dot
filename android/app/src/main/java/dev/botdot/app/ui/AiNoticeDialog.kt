package dev.botdot.app.ui

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.window.DialogProperties
import dev.botdot.app.data.AiNotice
import dev.botdot.app.data.tr

/** The AI notice (AiNotice), over whatever is on screen. Back is "Not now"; a tap beside it is no answer. */
@Composable
fun AiNoticeDialog(onContinue: () -> Unit, onLater: () -> Unit) {
    val p = LocalPaper.current
    AlertDialog(
        onDismissRequest = onLater,
        properties = DialogProperties(dismissOnClickOutside = false),
        // Scrolls with the largest text sizes, so the whole notice can be read before Continue.
        text = { Column(Modifier.verticalScroll(rememberScrollState())) { Text(AiNotice.text, color = p.text) } },
        confirmButton = {
            Button(onClick = onContinue, colors = ButtonDefaults.buttonColors(containerColor = p.ink, contentColor = p.inkText)) { Text(AiNotice.go) }
        },
        dismissButton = { TextButton(onClick = onLater) { Text(tr("Not now"), color = p.text) } },
    )
}
