package dev.botdot.app.data

import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/**
 * A notification botdot pushed to a phone (docs/api.md "Notifications on this device", ADR 150), as the app acts on
 * it: what a tap opens, what Reply, Approve and Decline send, and the phone's registration. The server decides what
 * rings and which buttons a notification has (`buttons` in the seal); the iOS app's extension opens the seal and
 * draws them, and the app hands a tap or a button here. The Android app answers its own notifications the same way.
 */
object PushNotices {
    /** The feature a botdot announces when it sends to iPhones: by default, unless `BOT_DOT_PUSH_RELAY=off`. */
    const val FEATURE = "apns-push"

    /** The buttons' ids, as the server names them in `buttons`: Reply on a chat, Decline (`no`) and Approve (`yes`) on a card. */
    const val REPLY = "reply"
    const val NO = "no"
    const val YES = "yes"

    /** The ids of an answer's button on the iOS notification: `answer:0`, `answer:1`, … (ADR 300); the texts are in the notification's userInfo. */
    const val ANSWER = "answer:"

    /**
     * The answers on the notification of a Chief message (ADR 300), beside Reply: what each sends, and the message key every send of
     * them has (`answerKey`), the one the chat's own buttons send with. The same at most 3 and 40 characters each as the server's.
     */
    data class Answers(val texts: List<String>, val key: String)

    private val ANSWER_KEY = Regex("[A-Za-z0-9_-]{8,64}")

    /** The answers of [chat]'s notification from what the server sent ([texts] and [key]); null unless it is a Chief chat's, with 2 or more and a valid key: that notification is today's, Reply alone. */
    fun answers(chat: String, texts: List<String>?, key: String?): Answers? {
        if (replyTo(chat) !is ReplyTo.Chief || key == null || !ANSWER_KEY.matches(key)) return null
        val kept = texts.orEmpty().map { it.trim() }.filter { it.isNotEmpty() }.take(3).map { it.take(40) }
        return if (kept.size >= 2) Answers(kept, key) else null
    }

    /** Which answer an iOS button id names (`answer:1` is 1), or null for any other id. */
    fun answerIndex(action: String): Int? = if (action.startsWith(ANSWER)) action.removePrefix(ANSWER).toIntOrNull()?.takeIf { it in 0..2 } else null

    /** Whether this botdot sends to iPhones, so the app asks for the permission and registers. [features]: null while unknown. */
    fun sendsToPhones(features: Collection<String>?): Boolean = features?.contains(FEATURE) == true

    /**
     * What a tap on a notification opens. [target] is the payload's (`"bot:<id>"`, `"chief:<chatId>"`, `"group:<id>"`,
     * `"needs"`, …); [thread] the notification's thread, the target too (the relay's `thread-id`), which a notification
     * whose seal could not be opened still has. A shared room (`"room:<id>"`) opens its chat, as on Android; anything
     * else opens the app.
     */
    fun opens(target: String?, thread: String? = null): Opens {
        val t = target?.trim()?.ifEmpty { null } ?: thread?.trim()?.ifEmpty { null } ?: return Opens.App
        if (t == "needs") return Opens.NeedsYou
        if (t == CHIEF_LATEST) return Opens.Chat(t)
        return if (chatOf(t) != null || roomOf(t) != null) Opens.Chat(t) else Opens.App
    }

    sealed class Opens {
        /** A bot's chat, a Chief chat, a group's or a shared room's: [chat] is `"bot:<id>"`, `"chief:<chatId>"`, `"group:<id>"` or `"room:<id>"`. */
        data class Chat(val chat: String) : Opens()
        data object NeedsYou : Opens()
        data object App : Opens()
    }

    /** Where a reply typed in the notification of [chat] goes; null for what is no chat. */
    fun replyTo(chat: String): ReplyTo? = chatOf(chat)

    /**
     * What Home does with the chat a notification's tap asked for ([chat], `"bot:<id>"` and so on), knowing [bots]
     * and [groups] (null: not read yet). A bot's or a group's chat opens once it is known, and is let go when they are
     * read and it isn't among them; a Chief conversation and a shared room open at once (a room's chat reads the room
     * itself). What is let go leaves Home showing.
     */
    fun opening(chat: String?, bots: List<Bot>?, groups: List<Group>?): Opening = when (val to = chat?.let { chatOf(it) }) {
        null -> if (chat == null) Opening.Unasked else if (chat == CHIEF_LATEST) Opening.ChiefLatest else roomOf(chat)?.let { Opening.RoomChat(it) } ?: Opening.LetGo
        is ReplyTo.Bot -> when {
            bots == null -> Opening.Wait
            else -> bots.firstOrNull { it.id == to.id }?.let { Opening.BotChat(it.id, it.name) } ?: Opening.LetGo
        }
        is ReplyTo.Chief -> Opening.ChiefChat(to.chatId)
        is ReplyTo.Group -> when {
            groups == null -> Opening.Wait
            else -> groups.firstOrNull { it.id == to.id }?.let { Opening.GroupChat(it.id, it.name) } ?: Opening.LetGo
        }
    }

    sealed class Opening {
        /** No chat asked for. */
        data object Unasked : Opening()
        /** Not yet: Home hasn't read its bots or groups. */
        data object Wait : Opening()
        /** Nothing to open: done with it, Home shows. */
        data object LetGo : Opening()
        data class BotChat(val id: String, val name: String) : Opening()
        data class ChiefChat(val chatId: String) : Opening()
        /** The Chief's latest conversation: `"chief:"`, the home-screen widget's Chief (ADR 301). */
        data object ChiefLatest : Opening()
        data class GroupChat(val id: String, val name: String) : Opening()
        /** A shared room's chat (ADR 060). */
        data class RoomChat(val id: String) : Opening()
    }

    sealed class ReplyTo {
        data class Bot(val id: String) : ReplyTo()
        data class Chief(val chatId: String) : ReplyTo()
        /** An answer to a group's question is a message to the group: the member that asked has the first turn. */
        data class Group(val id: String) : ReplyTo()
    }

    /** What the Chief is told when the owner approves a bot's plan from its notification, as from its card. */
    const val PLAN_APPROVAL = dev.botdot.app.data.PLAN_APPROVAL // Needs you's words (NeedsCards.kt)

    /** What Decline ([yes] false) or Approve on the notification of what waits ([tag]: `"job:<bot>/<job>"`, `"ask:<id>"`, …) does; null: nothing. */
    fun answer(tag: String, yes: Boolean): Answer? {
        val id = tag.substringAfter(':', "")
        if (id.isEmpty()) return null
        return when (tag.substringBefore(':')) {
            "job" -> if ('/' in id) Answer.Job(id.substringBefore('/'), id.substringAfter('/'), yes) else null
            "ask" -> if (id.startsWith("batch:")) null else Answer.Ask(id, yes) // a card of several is answered on its card
            "tile" -> Answer.Tile(id, yes)
            "memory" -> Answer.Memory(id, yes)
            "plan" -> if (yes) Answer.PlanApproved(id) else Answer.PlanDismissed(id)
            else -> null
        }
    }

    sealed class Answer {
        data class Job(val botId: String, val jobId: String, val yes: Boolean) : Answer()
        data class Ask(val id: String, val yes: Boolean) : Answer()
        data class Tile(val id: String, val yes: Boolean) : Answer()
        data class Memory(val id: String, val yes: Boolean) : Answer()
        /** The Chief chat [chatId] is told [PLAN_APPROVAL]. */
        data class PlanApproved(val chatId: String) : Answer()
        data class PlanDismissed(val chatId: String) : Answer()
    }

    /** Sends a reply typed in the notification of [chat], with the message key [key], as its message box sends it. Blank: nothing. */
    @Throws(Exception::class)
    suspend fun reply(api: Api, chat: String, text: String, key: String?) {
        val words = text.trim()
        if (words.isEmpty()) return
        when (val to = replyTo(chat)) {
            is ReplyTo.Chief -> api.sendToChief(to.chatId, words, emptyList(), key)
            is ReplyTo.Bot -> api.runBot(to.id, words, emptyList(), key)
            is ReplyTo.Group -> api.sendToGroup(to.id, words, emptyList(), key)
            null -> Unit
        }
    }

    /** Sends the answer [text] tapped in the notification of the Chief chat [chat], with its message's [key]: the chat's own send (ADR 300). */
    @Throws(Exception::class)
    suspend fun sendAnswer(api: Api, chat: String, text: String, key: String) = reply(api, chat, text, key)

    /** Sends Decline or Approve from the notification of [tag] ([answer]). */
    @Throws(Exception::class)
    suspend fun answer(api: Api, tag: String, yes: Boolean) {
        when (val a = answer(tag, yes)) {
            is Answer.Job -> api.approveJob(a.botId, a.jobId, a.yes)
            is Answer.Ask -> api.answerAsk(a.id, a.yes)
            is Answer.Tile -> api.approveTile(a.id, a.yes)
            is Answer.Memory -> api.settleMemoryChange(a.id, a.yes)
            is Answer.PlanApproved -> api.sendToChief(a.chatId, PLAN_APPROVAL, emptyList())
            is Answer.PlanDismissed -> api.dismissSuggestion(a.chatId)
            null -> Unit
        }
    }

    /** The APNs environment a build's device token is of: `development` for a build from Xcode, else `production`. */
    fun environment(fromXcode: Boolean): String = if (fromXcode) "development" else "production"

    /**
     * What `POST /api/push/apns` takes: the device [token] in hex, the [key] its notifications are sealed with (32
     * bytes, base64url), the [environment] and a few words of the [device].
     */
    fun registration(token: String, key: String, environment: String, device: String?): JsonObject = buildJsonObject {
        put("token", token.trim().lowercase())
        put("key", key)
        put("environment", environment)
        device?.trim()?.ifEmpty { null }?.let { put("device", it.take(80)) }
    }

    /** The Chief without a conversation named: its latest (the home-screen widget's, as Android's MainActivity opens it). */
    const val CHIEF_LATEST = "chief:"
    private val ID = Regex("""[\w.-]{1,80}""")

    /** The room `"room:<id>"` names; null for anything else. A room is no chat a reply goes to: it has no Reply. */
    private fun roomOf(t: String): String? = t.substringAfter(':', "").takeIf { t.substringBefore(':') == "room" && ID.matches(it) }

    private fun chatOf(t: String): ReplyTo? {
        val id = t.substringAfter(':', "")
        if (!ID.matches(id)) return null
        return when (t.substringBefore(':')) {
            "bot" -> ReplyTo.Bot(id)
            "chief" -> ReplyTo.Chief(id)
            "group" -> ReplyTo.Group(id)
            else -> null
        }
    }
}
