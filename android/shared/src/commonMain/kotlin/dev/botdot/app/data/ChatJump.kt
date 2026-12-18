package dev.botdot.app.data

/**
 * The message a chat opens at, for both phones as Android's `app.jump` (#2339): a search match, a question in Needs
 * you or on a project's board, a group's notification that names the turn that asked. It is set before the chat is
 * opened; the chat it names takes it once, goes to that message and does not go to its "New" line.
 */
class ChatJump {
    /** The message the next chat to open goes to; null for none. */
    var hit: ChatHit? = null

    /** A key that says Needs you opens the chat its question is in (Keypad.waitTarget): at the run that asks, when it names one. */
    fun question(q: Keypad.Wait.Question) {
        hit = q.runId?.let { if (q.group) ChatHit(runId = it, group = GroupRef(q.id, "")) else ChatHit(runId = it, bot = BotRef(id = q.id)) }
    }

    /** The run a bot's own chat goes to, taken; null when the jump is not in this bot's chat (a member's turn is its group's). */
    fun bot(botId: String): String? = take { it.chatId == null && it.group == null && it.bot?.id == botId }?.runId

    /** The place in the whole chat of the message a Chief conversation goes to, taken; null when the jump is not in it. */
    fun chief(chatId: String): Int? = take { it.chatId == chatId }?.index

    /** The run (a member's turn) a group's chat goes to, taken; null when the jump is not in this group. */
    fun group(groupId: String): String? = take { it.chatId == null && it.group?.id == groupId }?.runId

    private fun take(mine: (ChatHit) -> Boolean): ChatHit? = hit?.takeIf(mine)?.also { hit = null }
}
