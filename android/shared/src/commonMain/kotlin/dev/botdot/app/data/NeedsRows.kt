package dev.botdot.app.data

/**
 * Home's Needs you rows (#636), the same on Android and the iPhone: the first [ROWS] of what waits, then how many more
 * ([more]). A row that asks for a permission or a missing app is answered on the row, and a tap on its words opens the
 * chat its card stands in ([opens]); a tap on any other row opens Needs you. A missing app's row has its card's main
 * button ([act]): Connect, or Open Apps.
 */
object NeedsRows {
    /** How many of what waits Home shows as rows. */
    const val ROWS = 3

    /** The rows Home shows. */
    fun shown(waiting: List<Waiting>): List<Waiting> = waiting.take(ROWS)

    /** "{n} more" under the rows, for what they leave out; null when they show all of it. */
    fun more(waiting: List<Waiting>): String? = (waiting.size - ROWS).takeIf { it > 0 }?.let { tr("{n} more", "n" to it) }

    /** Whether a tap on the row's words opens its chat: a row answered on Home. Any other row opens Needs you as a whole. */
    fun opensChat(w: Waiting): Boolean = w.permission != null || w.act != null

    /**
     * What a row of a rule to lift says beside its action ([Waiting.text]): the card it stands for ([id]), the line under it
     * ([lead]) and its answers in the server's words, the second yes ([always]) and the two others ([yes] is missing where the
     * card gives none).
     */
    data class Says(val id: String, val lead: String?, val yes: String?, val always: String?, val no: String)

    /**
     * The words and answers of [w], from the cards that wait ([asks]): the card whose action the row says, from the same bot and
     * group. null for a row that cannot say it all: it opens its card. [Waiting] itself is unchanged, so that the iOS app's rows
     * stay as they are until it draws the same.
     */
    fun says(w: Waiting, asks: List<Ask>?): Says? {
        val a = asks?.firstOrNull { it.rowSaysAll && it.headline == w.text && it.bot?.id == w.bot && it.group?.id == w.group } ?: return null
        val ans = a.answers ?: return null
        return Says(a.id, a.lead?.takeIf { it.isNotBlank() }, ans.yes?.label, ans.always?.label, ans.no.label)
    }

    /** Where a row's words open: the group it was asked in, else its bot's chat, else Needs you. */
    sealed class Opens {
        data class Group(val id: String) : Opens()
        data class Bot(val id: String) : Opens()
        data object Needs : Opens()
    }

    fun opens(w: Waiting): Opens = w.group?.let { Opens.Group(it) } ?: w.bot?.let { Opens.Bot(it) } ?: Opens.Needs

    /** Where a Connect pressed on a row stands: opening the sign-in, waiting for it in the browser, or failed. */
    enum class Step { OPENING, WAITING, FAILED }

    /** A missing app's button on its row: its card's id, its words now, and whether a tap does anything. */
    data class Act(val id: String, val label: String, val enabled: Boolean)

    /** [w]'s button, from the cards that wait ([asks]) and the Connects pressed ([connects], [Connects.at]); null for a row without one. */
    fun act(w: Waiting, asks: List<Ask>?, connects: Map<String, Connects.At>): Act? {
        val id = w.act ?: return null
        val label = w.actLabel.orEmpty()
        if (asks?.any { it.id == id } != true) return Act(id, label, false)
        val at = connects[id]
        return Act(id, Connects.button(at, label), at?.step != Step.OPENING)
    }

    /** A press that opens the Apps screen instead of connecting on the row: an Open verb, or a botdot without connect cards. */
    fun opensApps(a: Ask, features: Collection<String>?): Boolean = a.act?.verb == AskAct.OPEN || CONNECT_CARDS !in features.orEmpty()

    /** What a press on a row's button leaves the app to do: open the Apps screen, open a sign-in page, or nothing more. */
    sealed class Press {
        data object Apps : Press()
        data class Page(val url: String) : Press()
        data object Done : Press()
    }
}
