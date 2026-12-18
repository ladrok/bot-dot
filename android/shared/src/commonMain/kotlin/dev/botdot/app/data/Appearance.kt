package dev.botdot.app.data

/**
 * How the app looks on this device (#1867): the device's own light or dark ([System], the default), or [Light] or [Dark]
 * whatever the device says. Kept on the device only, not in the account: a phone and a tablet may differ. Shared by
 * Android's AppearanceStore and the iPhone's Settings (#2333).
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

    /** What Settings → Appearance calls it. */
    val label: String get() = when (this) {
        System -> tr("System")
        Light -> tr("Light")
        Dark -> tr("Dark")
    }

    companion object {
        /** A saved id; one unknown (a newer app's) or none is System. */
        fun of(id: String?): Appearance = entries.firstOrNull { it.id == id } ?: System

        /** Settings → Appearance's choices, in the order they are offered. */
        val choices: List<Option> get() = entries.map { Option(it.id, it.label, null) }
    }
}
