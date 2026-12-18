package dev.botdot.app.data

/**
 * The tabs of Home's Today (ADR 283): Needs you and Activity, in the main panel of a wide window, Android's and the
 * iPad's. [id] is what the device remembers (Settings.homeTab).
 */
enum class HomeTab(val id: String) {
    NEEDS("needs"), ACTIVITY("activity");

    /** The tab's name, in the app's language. */
    val label: String get() = if (this == NEEDS) tr("Needs you") else tr("Activity")

    companion object {
        /** The tab kept on this device; none, or one of a newer app: Needs you. */
        fun of(id: String?) = entries.firstOrNull { it.id == id } ?: NEEDS
    }
}
