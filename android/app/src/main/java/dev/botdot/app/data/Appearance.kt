package dev.botdot.app.data

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue

/**
 * How the app looks on this device (#1867): the device's own light or dark ([System], the default), or [Light] or [Dark]
 * whatever the device says. Kept on the device only, not in the account: a phone and a tablet may differ.
 */
enum class Appearance(val id: String) {
    System("system"),
    Light("light"),
    Dark("dark");

    /** Whether the dark paper is shown, given whether the device is dark now. */
    fun dark(deviceDark: Boolean): Boolean = when (this) {
        System -> deviceDark
        Light -> false
        Dark -> true
    }

    companion object {
        /** A saved id; one unknown (a newer app's) or none is System. */
        fun of(id: String?): Appearance = entries.firstOrNull { it.id == id } ?: System
    }
}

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
