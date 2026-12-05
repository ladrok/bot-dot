package dev.botdot.app.data

/**
 * The reply of a group's chat the owner is taken to: the one that asks in a notification, in Needs you, or the one a
 * search found. The chat opens at it, the fold it is in opens and it is marked for a moment (`state.jump.group` of
 * the web page, `public/groups.js`).
 */
object GroupJump {
    /** The group a tapped notification opens, and the run (the member's turn) it opens at; none: the group only. */
    data class At(val groupId: String, val runId: String?) {
        /** The jump the chat goes to; null when the notification named no run. */
        fun hit(): ChatHit? = runId?.let { ChatHit(runId = it, group = GroupRef(groupId, "")) }
    }

    /** What a notification of a group's question opens: `group:<id>`, and `/<run>` for the turn that asked. */
    fun target(groupId: String, runId: String): String = groupKey(groupId) + if (runId.isBlank()) "" else "/$runId"

    /** The group and the run of a notification's target; null for what is no group's. */
    fun parse(target: String): At? {
        val group = groupOfChat(target.substringBefore('/')) ?: return null
        return At(group, target.substringAfter('/', "").ifBlank { null })
    }
}
