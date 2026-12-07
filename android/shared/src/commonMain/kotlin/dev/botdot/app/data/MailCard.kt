package dev.botdot.app.data

/** A mail draft in the Chief's chat (docs/api.md, "A mail draft", #415): what the card shows, decided once here. */
object MailCard {
    val SEND: String get() = tr("Send now")
    val KEEP: String get() = tr("Not now")

    /** The feature of a botdot that keeps the action of a card and sends it on the card's own tap (ADR 291). */
    const val PREPARED = "prepared-actions"

    /** The prepared action of [m]'s card when this botdot keeps them and its kind is the mail: the card then taps the server's route. */
    fun prepared(m: ChiefMessage, features: Collection<String>?): PreparedAction? =
        m.prepared?.takeIf { features != null && PREPARED in features && it.kind == "mail" }

    /** The feature of a botdot that hands out a prepared action's whole card as data (`prepared.card`, ADR 308): the answer to an invitation. */
    const val PREPARED_CARDS = "prepared-cards"

    /** The card [m] shows as data from the server, or null: this botdot says it hands them out and the message has one with a title. */
    fun dataCard(m: ChiefMessage, features: Collection<String>?): PreparedAction? =
        m.prepared?.takeIf { m.role == "chief" && !m.pending && features != null && PREPARED_CARDS in features && it.card != null && it.card.title.isNotBlank() }

    /** Whether the card is folded to its header: sent, or put away with Not now ([prepared] "declined"). */
    fun folded(d: MailDraft, p: PreparedAction? = null) = d.state == "sent" || p?.state == "declined"

    /**
     * The state line, without the sent time: "Sent" is followed by it. A look's draft ([MailDraft.unsaved], #422) is in no
     * mailbox yet; a card the server is sending ([p] "sending") says so, and one put away is "Not sent".
     */
    fun state(d: MailDraft, p: PreparedAction? = null) = when {
        d.state == "sent" -> tr("Sent")
        p?.state == "sending" -> tr("Sending…")
        p?.state == "unknown" -> tr("Maybe sent") // it may have gone: never "Not sent", in a look's draft too
        p?.state == "declined" || d.unsaved -> tr("Not sent")
        d.state == "kept" -> tr("Kept in Drafts · not sent")
        else -> tr("In Drafts · not sent")
    }

    /** The words under the state line: why a send failed, or that it may have gone and to look in Sent mail ([p] "unknown"); null otherwise. */
    fun error(p: PreparedAction?): String? = p?.takeIf { it.state == "failed" || it.state == "unknown" }?.error?.takeIf { it.isNotBlank() }

    /**
     * The buttons on the card: Send now and Not now while it waits, Send now alone once kept, none when sent or folded.
     * With a [p] the server sends: none while it sends, once it was put away, and once the Chief took it; a failed one has them again.
     */
    fun actions(d: MailDraft, p: PreparedAction? = null) = when {
        d.earlier || d.state == "sent" -> emptyList()
        p != null && p.state != "ready" && p.state != "failed" -> emptyList()
        d.state == "kept" -> listOf(SEND)
        else -> listOf(SEND, KEEP)
    }

    /** The Gmail account that sends the mail, which the server says while the owner has two or more ([p] "from"); null otherwise. */
    fun from(p: PreparedAction?): String? = p?.from?.trim()?.takeIf { it.isNotEmpty() }

    /** How a file the mail carries opens: as the owner's upload in this chat, as a bot's file, or not at all (a name alone). */
    enum class Opens { OWN, RUN, NONE }
    fun opens(f: Attachment) = when {
        f.file.isBlank() -> Opens.NONE
        f.file.startsWith("uploads/") -> Opens.OWN
        else -> Opens.RUN
    }

    /** The draft [m] shows as a card: under the Chief's finished reply; none while it is written. */
    fun card(m: ChiefMessage): MailDraft? = m.draft?.takeIf { m.role == "chief" && !m.pending }

    /** A chip of the run that wrote the draft: the card's footer takes its place. */
    fun takesChip(d: MailDraft?, a: ChiefAction) = d?.botId != null && (a.kind == "run" || a.kind == "from") && a.botId == d.botId
}

/** A prepared action's card handed out as data (ADR 308): what the app decides about it. */
object PreparedCards {
    /** The words under the state line: why an answer failed, or that it may have gone through ([p] "failed" or "unknown"); null otherwise. */
    fun error(p: PreparedAction?): String? = p?.takeIf { it.state == "failed" || it.state == "unknown" }?.error?.takeIf { it.isNotBlank() }
}
