package dev.botdot.app.ui

import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import dev.botdot.app.BotDotApp
import dev.botdot.app.data.Bot
import dev.botdot.app.data.BoardKit
import dev.botdot.app.data.Tile
import dev.botdot.app.data.tileAsked
import dev.botdot.app.data.tr
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonPrimitive

/**
 * What a tap on a switch or a button does, written once for the Board's page and for Home (ADR 283): the value shown at
 * once, the call, the words under the tile for a moment ([flash]: "Asked Home Keeper" and the like), the pop of a button
 * that worked ([popped]) and the question of a tile that asks first ([sure], asked by [Question]). The screens draw them
 * under their tiles; [tell] says what went wrong.
 */
internal class TileTaps(private val app: BotDotApp, private val scope: CoroutineScope, var tell: (String) -> Unit) {
    val flash = mutableStateMapOf<String, String>()
    val popped = mutableStateMapOf<String, Boolean>()
    /** A tile that asks first (its confirm), and the state the tap would set. */
    var sure by mutableStateOf<Pair<Tile, Boolean?>?>(null)

    /** The tile as the server now says it is, in the store both screens draw from. */
    fun replace(t: Tile) { app.store.dashboard.update { d -> d.copy(tiles = d.tiles.map { if (it.id == t.id) t else it }) } }
    fun blink(t: Tile, text: String) = scope.launch { flash[t.id] = text; delay(2500); if (flash[t.id] == text) flash.remove(t.id) } // a later word stays its own time
    fun pop(t: Tile) = scope.launch { popped[t.id] = true; delay(180); popped.remove(t.id) }

    /** The tap itself: [on] is the state a switch is set to (null for a button), [bots] the bots there are, for the one that keeps the tile. */
    fun send(t: Tile, on: Boolean?, bots: List<Bot>) {
        val how = t.look?.tap
        if (on != null) replace(t.copy(value = JsonPrimitive(on), look = t.look?.let { l -> l.copy(dot = l.dot?.copy(filled = on)) })) // at once; the read after it says whether it took
        val asked = bots.firstOrNull { it.id == t.bot }?.name
        if (t.asks) blink(t, tileAsked(asked, queued = false))
        scope.launch {
            runCatching { app.api.value!!.tapTile(t.id, on) }
                // Its bot was busy: the tile says so in place of "Asked …".
                .onSuccess { a -> a.tile?.let { replace(it) }; if (a.queued) blink(t, tileAsked(asked, queued = true)); if (how == "act" && !t.asks) pop(t) }
                .onError { tell(it.message ?: tr("That didn't work")); app.store.dashboard.refresh() }
        }
    }

    /** The question of a tile that asks first; its yes is [onYes]. */
    @Composable
    fun Question(onYes: (Tile) -> Unit) {
        val p = LocalPaper.current
        sure?.let { (t, on) ->
            AlertDialog(
                onDismissRequest = { sure = null },
                title = { Text(BoardKit.askTitle(t, on)) },
                confirmButton = { TextButton(onClick = { sure = null; onYes(t) }) { Text(BoardKit.askYes(on), color = if (on == false) p.err else p.text) } },
                dismissButton = { TextButton(onClick = { sure = null }) { Text(tr("Cancel"), color = p.text) } },
            )
        }
    }
}

@Composable
internal fun rememberTileTaps(app: BotDotApp, tell: (String) -> Unit): TileTaps {
    val scope = rememberCoroutineScope()
    return remember(app) { TileTaps(app, scope, tell) }.also { it.tell = tell }
}
