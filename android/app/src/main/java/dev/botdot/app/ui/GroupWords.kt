package dev.botdot.app.ui

import dev.botdot.app.data.Bot
import dev.botdot.app.data.Group
import dev.botdot.app.data.GroupMessage
import dev.botdot.app.data.Groups
import dev.botdot.app.data.Run
import dev.botdot.app.data.TurnLine
import dev.botdot.app.data.TurnLines
import dev.botdot.app.data.tr
import dev.botdot.app.data.trn

// What the app says of a group, in the words the web page uses for the same thing (public/groups.js), and where
// a group and a bot stand in the list. Nothing here asks the botdot server anything.

/** The grey of a bot that is gone, and of a group whose bots are all gone. */
internal const val GONE_COLOR = dev.botdot.app.data.GroupLines.GONE_COLOR

/** "Coder", "Coder and Reviewer", "Coder, Reviewer and Issue Writer". */
internal fun namesList(names: List<String>): String = dev.botdot.app.data.GroupChat.namesList(names)

/** What a screen reader is told of the heads of who is next in a group, which carry no words: "Next: Reviewer and Issue Writer". */
internal fun nextWords(names: List<String>): String = if (names.isEmpty()) "" else tr("Next: {names}", "names" to namesList(names))

/** A member's name now, or as the server [said] it for a bot that is gone. */
internal fun memberName(bots: List<Bot>, botId: String?, said: String? = null): String = dev.botdot.app.data.GroupLines.memberName(bots, botId, said)

/** A member's colour now, or as the server [said] it for a bot that is gone. */
internal fun memberColor(bots: List<Bot>, botId: String?, said: String? = null): String = dev.botdot.app.data.GroupLines.memberColor(bots, botId, said)

/** The bot the name above a member's reply opens the chat of, null for a bot that is gone (#2024): the shared [dev.botdot.app.data.GroupChat.replyNameOpens]. */
internal fun replyNameOpens(bots: List<Bot>, botId: String?): String? = dev.botdot.app.data.GroupChat.replyNameOpens(bots, botId)

/** How long a member's turn took, for its reply's footer: the shared [dev.botdot.app.data.GroupChat.replyTook]. */
internal fun groupReplyTook(r: Run, stepLine: Boolean): String = dev.botdot.app.data.GroupChat.replyTook(r, stepLine)

/** Under a member's reply: when it ended, and how long the turn took: the shared [dev.botdot.app.data.GroupChat.replyFooter]. */
internal fun groupReplyFooter(r: Run, stepLine: Boolean): String = dev.botdot.app.data.GroupChat.replyFooter(r, stepLine)

/** The line under a group's name in the list ([dev.botdot.app.data.GroupLine], shared with the iPhone). */
internal typealias GroupLine = dev.botdot.app.data.GroupLine

/** What a group's row says ([dev.botdot.app.data.GroupLines.of]). [lines]: what the turns at work said. */
internal fun groupLine(g: Group, bots: List<Bot>, lines: Map<String, TurnLine>): GroupLine = dev.botdot.app.data.GroupLines.of(g, bots, lines)

/** What the search box finds a group by: its name, its category and its members' names. */
internal fun groupSearchText(g: Group, bots: List<Bot>): String = dev.botdot.app.data.HomeSearch.groupText(g, bots)

/** Under a message of the owner's that waits for busy members: the shared [dev.botdot.app.data.GroupChat.waitsLine]. */
internal fun waitsLine(m: GroupMessage, bots: List<Bot>): String = dev.botdot.app.data.GroupChat.waitsLine(m, bots)

/** Under an owner's message nobody answered: the shared [dev.botdot.app.data.GroupChat.silentLine]. */
internal fun silentLine(m: GroupMessage, bots: List<Bot>): String = dev.botdot.app.data.GroupChat.silentLine(m, bots)

/** A group with no message yet: its members, and that all of them read what is written there. */
internal fun emptyGroupWords(names: List<String>): String =
    if (names.isEmpty()) tr("Its bots are all gone. Add one, or delete the group.") else tr("{names}. What you write here, all of them read.", "names" to namesList(names))

/** Under the picker that makes a group from the chat of [bot]: how many are picked ([n]), with that bot. */
internal fun makeHint(n: Int, bot: String): String = dev.botdot.app.data.GroupMaker.hint(n, bot)

/** What a screen reader says of the small plus right of the name in a bot's chat. It has no words beside it. */
internal val ADD_A_BOT: String get() = tr("Add a bot to this chat")

/** Whether a group can be made from a bot's chat: the botdot server has groups, and there is another bot. */
internal fun canMakeGroup(features: Collection<String>?, otherBots: Int): Boolean = dev.botdot.app.data.GroupMaker.canMake(features, otherBots)

/** Under the picker that adds bots to a group of [members] bots called [name]. */
internal fun addHint(n: Int, members: Int, name: String): String = if (n > 0) trn(members + n, "{n} bot in {name}.", "{n} bots in {name}.", "name" to name) else tr("A group has two to six bots.")

/** A card's bot as Needs you names it when the card was asked in a group: "Coder in Dev". */
internal fun Named.inGroup(group: String?): Named = if (group.isNullOrBlank()) this else copy(name = dev.botdot.app.data.nameInGroup(name, group))

