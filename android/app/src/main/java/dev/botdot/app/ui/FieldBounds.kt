package dev.botdot.app.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned

/**
 * Where the text fields inside a board that is held with a long press stand (#1872, ADR 130: "a press in a field never
 * drags", as the web page's `tileAt` does). A long press in a field is the field's own (select, paste); the canvas takes
 * a press as a tile's only where [holds] says it is not in one. [Field] puts itself here; a board that is moved by a
 * long press ([BoardCanvasView], the flow of a project never arranged) provides one and asks it before it takes the press.
 */
internal class FieldBounds {
    private val rects = HashMap<Any, Rect>()
    /** The node the presses are given in ([tracking]): its window position turns a press into the window's. */
    private var coords: LayoutCoordinates? = null

    fun put(key: Any, window: Rect) { rects[key] = window }
    fun remove(key: Any) { rects.remove(key) }

    /** Whether the window point [at] is inside a field. */
    fun holds(at: Offset): Boolean = rects.values.any { at.x >= it.left && at.x <= it.right && at.y >= it.top && at.y <= it.bottom }

    /** Whether a press at [local], in the coordinates of the node [tracking] is on, is inside a field. */
    fun holdsLocal(local: Offset): Boolean = coords?.takeIf { it.isAttached }?.let { holds(it.localToWindow(local)) } == true

    /** On the node that gets the presses: remembers where it is, so [holdsLocal] reaches window coordinates. */
    fun tracking(): Modifier = Modifier.onGloballyPositioned { coords = it }
}

/** The fields of the board that holds this part of the composition, if there is one. */
internal val LocalFieldBounds = compositionLocalOf<FieldBounds?> { null }

/** Marks a text field's place for the board around it, if any: a long press there is the field's. */
@Composable
internal fun Modifier.keepsLongPress(): Modifier {
    val fields = LocalFieldBounds.current ?: return this
    val key = remember { Any() }
    DisposableEffect(fields, key) { onDispose { fields.remove(key) } }
    return this.onGloballyPositioned { fields.put(key, it.boundsInWindow()) }
}
