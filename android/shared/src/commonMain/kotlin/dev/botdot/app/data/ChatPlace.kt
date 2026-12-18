package dev.botdot.app.data

/**
 * Which cards of Needs you stand at the end of one chat ([scope]: "chief", a bot's id, or a group's "group:<id>"),
 * decided once for Android's ChatNeeds and the iOS app's chat. In a bot's chat: the jobs it set up, the permissions and
 * skills it asked for, its memory changes, its logins and payments, a locked Bitwarden it waits for, and the tiles it
 * suggested or asked for. In the Chief's: what the Chief set up or asked for. In a group's: the cards asked in that group
 * ([asked]), and in no other chat (docs/api.md, "A card and a question in a group").
 */
class ChatPlace(val scope: String) {
    val chief: Boolean = scope == "chief"
    val group: String? = groupOfChat(scope)

    /** Whether a card names whose it is: in a bot's chat it's all that bot's; in the Chief's and a group's it says which bot. */
    val names: Boolean get() = chief || group != null

    /** A card asked in the group [asked] stands at the end of that group's chat alone; one asked anywhere else in no group's. */
    fun here(asked: GroupRef?): Boolean = group == asked?.id

    /** A job that waits, of bot [b], asked in [asked]: the Chief's in its chat, the bot's own in the bot's. */
    fun job(b: Bot, j: Job, asked: GroupRef?): Boolean =
        here(asked) && (group != null || if (chief) j.askedBy == "chief" else b.id == scope && j.askedBy != "chief")

    /** A memory change: in its bot's chat, or its group's; never in the Chief's. */
    fun memory(m: MemoryChange): Boolean = !chief && here(m.group) && (group != null || m.botId == scope)

    /** An ask ([Ask.standsInChat]), unless a message of the chat names it ([except]): then it stands under that message. */
    fun ask(a: Ask, except: Set<String> = emptySet()): Boolean = a.standsInChat(scope) && a.id !in except

    /** A login or a payment ([LoginRequest.standsInChat]), unless a message of the chat names it ([except]). */
    fun request(r: LoginRequest, except: Set<String> = emptySet()): Boolean =
        here(r.group) && (group != null || r.standsInChat(chief, scope)) && r.id !in except

    /** A locked Bitwarden: in the chat of the bot that waits for it (#1186), where it is unlocked. */
    fun bitwarden(bw: BitwardenStatus?): Boolean =
        bw?.configured == true && !bw.unlocked && !chief && group == null && bw.wantedBy?.id == scope

    /** A tile this bot suggested for the Board: in its own chat alone. */
    fun suggestion(x: TileSuggestion): Boolean = !chief && group == null && x.bot == scope

    /** A tile that waits for approval, asked in [asked]: the bot's own in its chat, any other in the Chief's. */
    fun tile(t: Tile, asked: GroupRef?): Boolean =
        here(asked) && (group != null || if (chief) t.askedBy != "bot" else t.bot == scope && t.askedBy == "bot")
}
