package dev.botdot.app.ui

import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.compose.runtime.compositionLocalOf
import dev.botdot.app.BotDotApp
import dev.botdot.app.data.Ask
import dev.botdot.app.data.NeedsRows
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch

/** Opens the Connectors screen for the card of that id, for the cards whose button does (`act` open, and Connect on a server without connect cards). */
val LocalOpenConnectors = compositionLocalOf<((String) -> Unit)?> { null }

/**
 * A missing app's card's Connect on Android: where it stands is the shared [dev.botdot.app.data.Connects]
 * (`app.store.connects`), which its card in a chat, on Needs you and its row on Home all read, as the iPhone's do. This
 * opens what the press leaves to the phone: the sign-in page in the browser, or the Connectors screen.
 */
internal object ConnectAsks {
    /**
     * The card's main button ([dev.botdot.app.data.Connects.press]). Connect: the sign-in page in the browser, or connected
     * at once. Open Connectors, and Connect on a server without connect cards: the Connectors screen.
     */
    fun press(scope: CoroutineScope, app: BotDotApp, context: Context, a: Ask, openConnectors: ((String) -> Unit)?) {
        if (a.act == null) return
        val connects = app.store.connects
        scope.launch {
            when (val p = connects.press(app.api.value, a, app.store.version.value.value?.features)) {
                NeedsRows.Press.Apps -> openConnectors?.invoke(a.id)
                is NeedsRows.Press.Page -> runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(p.url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
                    .onFailure { connects.notOpened(a) }
                NeedsRows.Press.Done -> {}
            }
        }
    }

    /** Back in the app: how each Connect that waits stands ([dev.botdot.app.data.Connects.check]). */
    suspend fun check(app: BotDotApp) = app.store.connects.check(app.api.value)
}
