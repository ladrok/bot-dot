package dev.botdot.app.data

/**
 * The line under a group's name in the list and on its key. [who]: the bot named before it ("Coder: …"), or "". [working]: a member
 * works, and the line is what it does. [asks]: a member asks the owner something, and the row has the mark in place
 * of the dots. [color]: the colour of the dots and of the mark.
 */
data class GroupLine(val who: String, val text: String, val working: Boolean = false, val asks: Boolean = false, val color: String = GroupLines.GONE_COLOR)

/** What a group's row and key say, in the words the web page uses for the same thing (public/groups.js), on Android and on the iPhone. */
object GroupLines {
    /** The grey of a bot that is gone, and of a group whose bots are all gone. */
    const val GONE_COLOR = "#888780"

    /** A member's name now, or as the server [said] it for a bot that is gone. */
    fun memberName(bots: List<Bot>, botId: String?, said: String? = null): String =
        bots.firstOrNull { it.id == botId }?.name ?: said?.trim()?.ifEmpty { null } ?: tr("A bot")

    /** A member's colour now, or as the server [said] it for a bot that is gone. */
    fun memberColor(bots: List<Bot>, botId: String?, said: String? = null): String =
        bots.firstOrNull { it.id == botId }?.color ?: said?.trim()?.ifEmpty { null } ?: GONE_COLOR

    /**
     * What a group's row says: while a member works, who it is and its line; else "… asks" when a member asks
     * the owner something; else its newest reply, with the bot's name before it. [lines]: what the turns at work said.
     */
    fun of(g: Group, bots: List<Bot>, lines: Map<String, TurnLine>): GroupLine {
        val one = { text: String -> plainText(text).replace('\n', ' ').take(120) }
        val dots = memberColor(bots, g.last?.botId ?: g.members.firstOrNull { id -> bots.any { it.id == id } })
        val at = g.working.firstNotNullOfOrNull { id -> bots.firstOrNull { it.id == id } }
        if (at != null) return GroupLine(at.name, "${TurnLines.of(lines, g.id, at.id).ifEmpty { tr("Working") }}…", working = true, color = dots)
        g.asks?.let { a ->
            val text = one(a.text)
            return GroupLine("", tr("{name} asks", "name" to memberName(bots, a.botId, a.botName)) + if (text.isNotEmpty()) ": $text" else "", asks = true, color = memberColor(bots, a.botId))
        }
        g.last?.let { l -> return GroupLine(memberName(bots, l.botId, l.botName), one(l.text).ifBlank { if (l.status == "success") tr("Done.") else tr("Couldn't finish") }, color = dots) }
        return GroupLine("", "", color = dots) // nothing said yet: the row is its name alone (#636)
    }
}
