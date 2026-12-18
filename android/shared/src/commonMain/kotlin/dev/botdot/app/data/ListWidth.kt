package dev.botdot.app.data

/**
 * How wide the list beside the chat is: the owner drags its edge (Android's ListGrip, the iPad's). Widths in dp (points
 * on the iPad). The limits of the web page and the Mac (72 to 480); the chat keeps less than there (280), so that an
 * unfolded phone has a list to resize. Android and the iPad draw from these rules (ADR 242).
 */
object ListWidth {
    const val STANDARD = 300
    const val LEAST = 72
    const val MOST = 480
    const val CHAT = 280
    /** The line between the list and the chat. */
    const val LINE = 1

    /** A width the list may have in a window [window] wide. [wanted]: the owner's, null for a list nobody resized. */
    fun fitting(wanted: Int?, window: Int) = (wanted ?: STANDARD).coerceAtMost(minOf(MOST, window - CHAT - LINE)).coerceAtLeast(LEAST)

    /** What a list [width] wide shows of each row, as the web page's (style.css, @container side). */
    fun shows(width: Int) = if (width < 140) Shows.FIGURES else if (width < 240) Shows.NAMES else Shows.ALL

    enum class Shows {
        /** The figure, the name, the time and the newest line. */
        ALL,
        /** Under 240: the figure and the name. */
        NAMES,
        /** Under 140: the figure alone, with the dots of a new reply under it. */
        FIGURES,
    }
}
