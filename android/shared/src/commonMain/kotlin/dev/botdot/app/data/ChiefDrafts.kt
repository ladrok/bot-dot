package dev.botdot.app.data

import kotlinx.coroutines.CancellationException

/**
 * One account's Chief conversations, including the first message of a new chat (null).
 * The phone supplies its own input state, such as Android's files picked by Uri. The draft
 * stays the same when the server gives the conversation its id, including a retry's key.
 */
class ChiefDrafts<out T>(private val current: () -> Api?, private val makeInput: (() -> Api?) -> T) {
    private val api = current()
    private val signIn = api?.session?.signInGeneration
    val isCurrent get() = current() === api && api?.session?.signInGeneration == signIn
    fun connected(): Api? = api?.takeIf { isCurrent }

    // A screen left on the navigation stack belongs to the account that opened it.
    val key = messageKey()
    private val drafts = mutableMapOf<String?, Draft>()

    fun forChat(id: String?): Draft = drafts.getOrPut(id) { Draft(id) }

    inner class Draft internal constructor(id: String?) {
        val outbox = Outbox()
        val input by lazy { makeInput(::connected) }
        private val destination = observed(id)
        val chatId get() = destination.value

        /** The first send gives this draft a permanent destination before posting its words. A failed
         * post can then be retried in that chat even if the owner went elsewhere during creation. */
        suspend fun deliver(
            text: String, attachments: List<Attachment>, key: String, card: CardEdit.Target?,
            unsaidIfSpoken: String?, onCreated: (ChiefChat) -> Unit,
        ): ChiefChat? {
            val id = chatId ?: try {
                val chat = (connected() ?: throw ApiException(NOT_CONNECTED)).newChiefChat()
                drafts.remove(null)
                drafts[chat.id] = this
                destination.value = chat.id
                outbox.sentIn(chat.id)
                onCreated(chat)
                chat.id
            } catch (e: CancellationException) { throw e } catch (e: Exception) { throw notSent(e) }
            // Signing in again while the new chat was being made must never post with the next account.
            val server = connected() ?: throw ApiException(NOT_CONNECTED)
            return server.sendToChief(id, text, attachments, key, card, voice = unsaidIfSpoken != null, unsaid = unsaidIfSpoken.orEmpty())?.takeIf { it.id == id }
        }
    }
}
