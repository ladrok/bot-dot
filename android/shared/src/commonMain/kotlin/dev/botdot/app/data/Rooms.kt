package dev.botdot.app.data

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.put

/**
 * A bot's shared-room settings (ADR 060, #316), kept in its own account: whether it may be in shared rooms
 * ([allowRooms]: a server with `rooms-every-bot`, ADR 269, sends true for every bot and the apps draw no switch for it;
 * an older one sends what its owner chose, and the apps draw the switch), and who may mention it there ([whoMayMention]: [OWNER], only its owner, or [MEMBERS],
 * anyone in the room). The account refuses a room turn these do not allow, whatever the front door asks.
 */
data class BotRooms(val allowRooms: Boolean = false, val whoMayMention: String = OWNER) {
    companion object {
        /** The feature of a botdot that keeps these settings. */
        const val FEATURE = "room-settings"
        const val OWNER = "owner"
        const val MEMBERS = "anyone"

        /** The choices of "Who may mention it", as their wire value and their words. */
        val WHO: List<Pair<String, String>> get() = listOf(OWNER to tr("Only you"), MEMBERS to tr("Anyone in the room"))

        /** Whether the bot settings show the section: the server keeps them (while its features are not known: no). */
        fun shows(features: Collection<String>?): Boolean = features != null && FEATURE in features

        /** `rooms` on a bot as the server sent it; null when it sent none. A value it doesn't know is the default. */
        fun of(v: JsonElement?): BotRooms? {
            val o = v as? JsonObject ?: return null
            val allow = (o["allowRooms"] as? JsonPrimitive)?.takeIf { !it.isString }?.content == "true"
            val who = (o["whoMayMention"] as? JsonPrimitive)?.takeIf { it.isString }?.content?.let { if (it == "room members") MEMBERS else it }?.takeIf { it == OWNER || it == MEMBERS } ?: OWNER
            return BotRooms(allow, who)
        }

        /** The change `PUT /api/bots/:id` takes for these settings (a partial object merges), or null when nothing changed. */
        fun change(was: BotRooms, now: BotRooms): JsonObject? {
            if (was == now) return null
            return buildJsonObject {
                if (now.allowRooms != was.allowRooms) put("allowRooms", now.allowRooms)
                if (now.whoMayMention != was.whoMayMention) put("whoMayMention", now.whoMayMention)
            }
        }
    }
}

/** A person in a shared room: their account's name, as the front door sets it. */
@Serializable
data class RoomMember(val account: String = "", val joined: String? = null)

/** A bot in a shared room: [id] is its id in its own [account]. Shown as "name · account" ([Rooms.label]). */
@Serializable
data class RoomBot(val account: String = "", val id: String = "", val name: String = "", val color: String? = null, val emoji: String? = null)

/** An account invited to a room, by whom and when. */
@Serializable
data class RoomInvite(val account: String = "", val by: String = "", val at: String? = null)

/** Who a message named: a bot ([bot], its id in [account]) and its [name]. */
@Serializable
data class RoomMention(val account: String = "", val bot: String = "", val name: String = "")

/** Which bot wrote a message, by its id in the message's account and its name then. */
@Serializable
data class RoomAuthor(val id: String = "", val name: String = "")

/**
 * One message of a shared room. [bot] null: a person wrote it, and [account] is who. [kind] "notice": the front door's
 * own line (joined, left, a bot that may not be mentioned by the sender, a turn that failed). [mentions]: who it named.
 */
@Serializable
data class RoomMessage(
    val id: String = "",
    val at: String? = null,
    val account: String = "",
    val bot: RoomAuthor? = null,
    val text: String = "",
    val mentions: List<RoomMention> = emptyList(),
    val kind: String = "text",
) {
    val notice: Boolean get() = kind == "notice"
}

/** A bot at work in a room. */
@Serializable
data class RoomWorking(val account: String = "", val bot: String = "")

/**
 * A shared room as the front door hands it out (#318). [by]: the account that made it, the one that may delete it.
 * [unread]: the people's and bots' messages this account has not read, its own not counted, and [firstUnread] the first
 * of them, where the "New" line goes (#2292; 0 and null from a front door before it).
 */
@Serializable
data class Room(
    val id: String = "",
    val name: String = "",
    val created: String? = null,
    val by: String = "",
    val members: List<RoomMember> = emptyList(),
    val bots: List<RoomBot> = emptyList(),
    val invites: List<RoomInvite> = emptyList(),
    val last: RoomMessage? = null,
    val working: List<RoomWorking> = emptyList(),
    val unread: Int = 0,
    val firstUnread: String? = null,
)

/** An invitation waiting for this account: to [room], from [by]. */
@Serializable
data class RoomInvitation(val room: RoomRef = RoomRef(), val by: String = "", val at: String? = null)

@Serializable
data class RoomRef(val id: String = "", val name: String = "", val by: String = "")

/** `GET /front-door/rooms`: the rooms this account is in, and the invitations waiting for it. */
@Serializable
data class RoomsAnswer(val rooms: List<Room> = emptyList(), val invites: List<RoomInvitation> = emptyList())

/** A page of a room's messages, oldest first; [more]: older ones remain. */
@Serializable
data class RoomPage(val messages: List<RoomMessage> = emptyList(), val more: Boolean = false)

@Serializable
internal data class RoomAnswer(val room: Room? = null)

/** A room's invite link (ADR 068): the address its maker shares, and when it stops working. */
@Serializable
data class RoomLink(val url: String = "", val expires: String? = null)

@Serializable
internal data class RoomLinkAnswer(val link: RoomLink? = null)

/** What an invite link opens: the room's [room] id, name and maker, and whether this account is a [member] already. */
@Serializable
data class RoomLinkPreview(val room: RoomRef = RoomRef(), val member: Boolean = false)

@Serializable
internal data class RoomMessageAnswer(val message: RoomMessage? = null)

/**
 * Shared rooms (ADR 060, #318): chats on this machine between people of several accounts and their bots, kept by the
 * front door. The app shows them only when the front door's session says `rooms: true`; a bot there answers only when
 * mentioned, and only talks.
 */
object Rooms {
    /** Whether to show Rooms: behind a front door (`accounts`) whose session says they are on. */
    fun on(features: Collection<String>?, session: JsonObject?): Boolean =
        features?.contains("accounts") == true && (session?.get("rooms") as? JsonPrimitive)?.let { !it.isString && it.content == "true" } == true

    /** Whether the front door makes invite links for rooms (`roomLinks` in its session, ADR 068). */
    fun links(session: JsonObject?): Boolean = (session?.get("roomLinks") as? JsonPrimitive)?.let { !it.isString && it.content == "true" } == true

    /** Whether the front door keeps what was read in each room (`roomUnread` in its session, #2292). */
    fun unread(session: JsonObject?): Boolean = (session?.get("roomUnread") as? JsonPrimitive)?.let { !it.isString && it.content == "true" } == true

    /** How many of [a]'s rooms have messages this account has not read. */
    fun news(a: RoomsAnswer?): Int = a?.rooms.orEmpty().count { it.unread > 0 }

    /** Whether the room's maker may take a person out (`roomMembers` in the front door's session, ADR 365). */
    fun members(session: JsonObject?): Boolean = (session?.get("roomMembers") as? JsonPrimitive)?.let { !it.isString && it.content == "true" } == true

    private val JOIN = Regex("(?:^|[#/])join=([A-Za-z0-9_-]{1,100})\\s*$")

    /**
     * The token of an invite link as the owner pasted it: the whole link (`https://<machine>/#rooms/join=<token>`) or
     * its end; null for text that isn't one.
     */
    fun linkToken(text: String): String? = JOIN.find(text.trim())?.groupValues?.get(1)

    /** The account this app is signed in as, when the front door says (`account` in its session); null otherwise. */
    fun account(session: JsonObject?): String? = (session?.get("account") as? JsonPrimitive)?.takeIf { it.isString }?.content?.ifBlank { null }

    /** A bot as everyone in the room sees it: "name · account". */
    fun label(name: String, account: String): String = if (account.isBlank()) name else "$name · $account"

    /** Who wrote [m], as the room shows it: a bot "name · account", a person by their account; a notice by nobody. */
    fun author(m: RoomMessage): String = when {
        m.notice -> ""
        m.bot != null -> label(m.bot.name, m.account)
        else -> m.account
    }

    /** "mentioned @Scout · ann, @Pip · bob": who [m] named, so everyone sees who mentioned whom; "" for none. */
    fun mentionLine(m: RoomMessage): String =
        m.mentions.distinctBy { it.account to it.bot }.joinToString(", ") { "@${Mentions.shortName(it.name)} · ${it.account}" }.let { if (it.isEmpty()) "" else tr("mentioned {names}", "names" to it) }

    /** The key a room bot has in the mention picker, unique across accounts. */
    fun key(b: RoomBot): String = "${b.account}/${b.id}"

    /**
     * What can be mentioned in a room: its bots, each as a [Bot] whose id is [key] and whose [Mentions.World.labels]
     * say "name · account". Two bots of the same name in different accounts are both offered, with the same "@Name":
     * the front door asks every bot of that name.
     */
    fun world(room: Room?): Mentions.World? {
        room ?: return null
        val bots = room.bots.map { Bot(id = key(it), name = it.name, color = it.color, emoji = it.emoji ?: "🤖") }
        return Mentions.World("room:${room.id}", bots, emptyList(), labels = room.bots.associate { key(it) to label(it.name, it.account) })
    }

    /** The line under the room's name in the list: its last message, by whom, or how many are in it. */
    fun summary(r: Room): String = r.last?.let { m ->
        val who = author(m)
        val text = m.text.lineSequence().firstOrNull { it.isNotBlank() }?.trim().orEmpty()
        if (who.isEmpty()) text else "$who: $text"
    } ?: (trn(r.members.size, "{n} person", "{n} people") + ", " + trn(r.bots.size, "{n} bot", "{n} bots"))

    /** [held] with [more] added (by id, a newer copy wins), oldest first. */
    fun merge(held: List<RoomMessage>, more: List<RoomMessage>): List<RoomMessage> {
        val byId = LinkedHashMap<String, RoomMessage>()
        for (m in held + more) byId[m.id] = m
        return byId.values.sortedBy { it.at.orEmpty() } // stable: messages of the same moment keep their order
    }

    /** The bots at work in [r], as the room shows them: "name · account is writing…"; "" for none. */
    fun workingLine(r: Room): String {
        val names = r.working.mapNotNull { w -> r.bots.firstOrNull { it.account == w.account && it.id == w.bot }?.let { label(it.name, it.account) } }
        return when (names.size) {
            0 -> ""
            1 -> tr("{name} is writing…", "name" to names[0])
            else -> tr("{names} and {last} are writing…", "names" to names.dropLast(1).joinToString(", "), "last" to names.last())
        }
    }

    /** The owner's own bots that may join [r]: allowed in rooms ([BotRooms.allowRooms]) and not in it yet. */
    fun addable(r: Room, mine: List<Bot>, account: String?): List<Bot> =
        mine.filter { b -> b.rooms?.allowRooms == true && r.bots.none { it.id == b.id && (account == null || it.account == account) } }

    /** Whether [account] runs [r] (its `by`: who made it, or took it over, ADR 365), and so may delete it. */
    fun mayDelete(r: Room, account: String?): Boolean = account != null && r.by == account

    /** Whether [account] may take [whom] out of [r]: the front door says so ([members]), [account] runs it, and [whom] is another of its people (ADR 365). */
    fun mayRemove(r: Room, account: String?, whom: String, members: Boolean): Boolean =
        members && mayDelete(r, account) && whom != account && r.members.any { it.account == whom }

    /** The longest name a room has (the front door takes 1 to 60 characters). */
    const val LONGEST_NAME = 60

    /** The new name [typed] in a room's settings, trimmed, when it is one to save (Save shows); null when blank or the same as [now]. */
    fun renamed(typed: String, now: String): String? = typed.trim().takeIf { it.isNotEmpty() && it != now }

    /** Whether the room's settings show its invite link: the front door makes them ([links]), and [account] made [r]. */
    fun maker(r: Room?, account: String?, links: Boolean): Boolean = links && r != null && mayDelete(r, account)

    /** Whether none of the owner's bots may be in shared rooms ([BotRooms.allowRooms]), on a server before ADR 269: the settings say where to switch it on. */
    fun noneAllowed(mine: List<Bot>?): Boolean = mine.orEmpty().none { it.rooms?.allowRooms == true }

    /**
     * A room's settings' hint under its bots, as Android's RoomSettingsScreen: none can be [addable], the server keeps
     * the switch per bot (no `rooms-every-bot` in [features]) and none of [mine] has it on; null otherwise.
     */
    fun noneAllowedHint(addable: List<Bot>, mine: List<Bot>?, features: Collection<String>?): String? =
        if (addable.isEmpty() && !BotSettings.everyBotInRooms(features) && noneAllowed(mine)) RoomWords.NONE_ALLOWED else null

    /** This account's own messages among [messages], for [SentMessage]'s look: a person's message by [mine]. */
    fun own(messages: List<RoomMessage>, mine: String?): List<Queued> =
        messages.filter { it.bot == null && !it.notice && it.account == mine }.map { Queued(it.id, it.text) }

    /** [a] with [room] in its place, or first when it is new; no longer an invitation. */
    fun withRoom(a: RoomsAnswer, room: Room): RoomsAnswer = a.copy(
        rooms = if (a.rooms.any { it.id == room.id }) a.rooms.map { if (it.id == room.id) room else it } else listOf(room) + a.rooms,
        invites = a.invites.filterNot { it.room.id == room.id },
    )

    /** [a] without the room [id], and without an invitation to it. */
    fun withoutRoom(a: RoomsAnswer, id: String): RoomsAnswer = a.copy(rooms = a.rooms.filterNot { it.id == id }, invites = a.invites.filterNot { it.room.id == id })

    /**
     * [a] after one of the front door's live events: `room` puts the room in, `room_gone` takes it out, `invite` adds an
     * invitation, `invite_gone` takes it away, `room_message` makes it the room's last message, with what this account has
     * not read in it when the event says. Others change nothing.
     */
    fun applied(a: RoomsAnswer, ev: FeedEvent): RoomsAnswer {
        val d = ev.data
        return when (ev.type) {
            "room" -> decode<Room>(d["room"])?.takeIf { it.id.isNotEmpty() }?.let { withRoom(a, it) } ?: a
            "room_gone" -> withoutRoom(a, d.str("id"))
            "invite" -> decode<RoomInvitation>(d)?.takeIf { it.room.id.isNotEmpty() }?.let { i -> a.copy(invites = a.invites.filterNot { it.room.id == i.room.id } + i) } ?: a
            "invite_gone" -> a.copy(invites = a.invites.filterNot { it.room.id == d.str("id") })
            "room_message" -> {
                val m = decode<RoomMessage>(d["message"]) ?: return a
                val unread = (d["unread"] as? JsonPrimitive)?.takeIf { !it.isString }?.content?.toIntOrNull()
                val first = (d["firstUnread"] as? JsonPrimitive)?.takeIf { it.isString }?.content
                a.copy(rooms = a.rooms.map { if (it.id != d.str("roomId")) it else if (unread == null) it.copy(last = m) else it.copy(last = m, unread = unread, firstUnread = first) })
            }
            else -> a
        }
    }

    /** A message from a `room_message` event for the room [roomId]; null for another room's, or none. */
    fun messageOf(ev: FeedEvent, roomId: String): RoomMessage? =
        if (ev.type == "room_message" && ev.data.str("roomId") == roomId) decode<RoomMessage>(ev.data["message"])?.takeIf { it.id.isNotEmpty() } else null

    private inline fun <reified T> decode(v: JsonElement?): T? = v?.let { runCatching { Api.JSON.decodeFromJsonElement<T>(it) }.getOrNull() }

    /** The body of a message sent to a room: its [text] and the key that makes a resend the same message. */
    fun messageBody(text: String, key: String?): JsonObject = buildJsonObject {
        put("text", text)
        if (key != null) put("key", key)
    }
}

/** What the list's row and the Rooms screens say, in one place for their tests and both phones. */
object RoomWords {
    /** The rooms' name in the list and on their screen. */
    val TITLE: String get() = tr("Shared rooms")

    val NOT_CONNECTED: String get() = tr("Not connected to botdot")

    /** The list's hint while the front door has the rooms off for this account. */
    val OFF: String get() = tr("Shared rooms are off on this machine. The admin turns them on.")

    /** A room's settings' hint where none of this account's bots may be in a room yet (ADR 269 before `rooms-every-bot`). */
    val NONE_ALLOWED: String get() = tr("None of your bots may be in shared rooms yet: switch it on in a bot's settings.")

    /** What the row says after its name: the invitations that wait (#493), else the rooms with [news] (#2292), nothing otherwise. */
    fun rowLine(invites: Int, news: Int = 0): String? = when {
        invites > 0 -> trn(invites, "{n} invitation", "{n} invitations")
        news > 0 -> trn(news, "{n} new", "{n} new")
        else -> null
    }

    val NOT_A_LINK: String get() = tr("That isn't a room's invite link.")

    /** What a failed action says: the front door's own sentence, or that it was not reached. */
    fun failed(e: Throwable): String = if (e is ApiException && e.said) e.message.orEmpty() else e.message ?: tr("That didn't work")

    /** Under an invitation's room name: who invites. */
    fun invites(i: RoomInvitation): String = tr("{name} invites you", "name" to i.by)

    /** A person of the room, "(you)" after this account. */
    fun person(m: RoomMember, mine: String?): String = m.account + if (m.account == mine) " " + tr("(you)") else ""

    /** An account still invited by name, and by whom. */
    fun invited(i: RoomInvite): String = "${i.account} · " + tr("invited by {name}", "name" to i.by)

    /** The question before Leave or Delete ([delete]) of the room [name]: its title, what it says, and its button. */
    fun askTitle(delete: Boolean, name: String?): String = if (delete) tr("Delete {name}?", "name" to name) else tr("Leave {name}?", "name" to name)
    fun askText(delete: Boolean): String = if (delete) tr("The room and its messages go, for everyone in it.") else tr("Your bots leave with you. The room stays with the others.")
    fun askYes(delete: Boolean): String = if (delete) tr("Delete") else tr("Leave")

    /** The question before Remove beside [account] in the room [name] (ADR 365), and its button. */
    fun askRemove(account: String, name: String?): String = tr("Take {name} out of {room}? Their bots leave with them.", "name" to account, "room" to name)
    val REMOVE: String get() = tr("Remove")

    /** The join dialog's title: before the link was read, and once it shows the room. */
    fun joinTitle(seen: RoomLinkPreview?): String = seen?.let { tr("Join {name}?", "name" to it.room.name) } ?: tr("Join a room")

    /** What the join dialog says of the room a link opens: who made it. */
    fun joinSays(seen: RoomLinkPreview): String = tr("{name} made this room and shared its invite link.", "name" to seen.room.by.ifBlank { tr("Someone") })
}

/** What a room's chat says, for its tests and both phones. */
object RoomChat {
    val EMPTY: String get() = tr("Nothing here yet. Mention a bot with @ and it answers; it only talks, it uses no tools.")

    /** Whether [m] stands right, as this account's own: a person's message by [mine]. */
    fun isMine(m: RoomMessage, mine: String?): Boolean = mine != null && m.bot == null && !m.notice && m.account == mine

    /** The message box's placeholder in the room [name] (null: not known yet). */
    fun placeholder(name: String?): String = name?.let { tr("Message {name}…", "name" to it) } ?: tr("Message the room…")
}
