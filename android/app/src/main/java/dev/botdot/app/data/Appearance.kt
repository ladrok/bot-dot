package dev.botdot.app.data

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue

/** The appearance chosen on this device, read once as the app starts and kept in [keep] when it changes. [current] is watched by Compose. */
class AppearanceStore(private val keep: Keep) {
    /** Where the choice is kept: the app's preferences "appearance"; none saved is System. */
    interface Keep {
        fun read(): String?
        fun write(value: String?)
    }

    var current by mutableStateOf(Appearance.of(keep.read()))
        private set

    fun choose(next: Appearance) {
        if (next == current) return
        current = next
        keep.write(if (next == Appearance.System) null else next.id)
    }
}
