package dev.botdot.app.data

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlinx.coroutines.test.runTest

class ChiefDraftsTest {
    @Test fun changingAccountsWhileCreatingAChatNeverPostsTheFirstMessage() = runTest {
        val session = Session(object : Session.Keep {
            private var token: String? = "first"
            override fun read(server: String) = token
            override fun write(server: String, token: String?) { this.token = token }
        })
        val server = FakeServer(session) {
            session.answered("https://botdot.test", true, "first", 200, listOf("botdot_session=second")) { "" }
            200 to """{"id":"created","messages":[]}"""
        }
        val drafts = ChiefDrafts({ server.api }) { Unit }
        assertFailsWith<ApiException> {
            drafts.forChat(null).deliver("Private", emptyList(), "key", card = null, unsaidIfSpoken = null) {}
        }
        assertEquals(listOf("/api/chief/chats"), server.posts().map { it.path })
    }
}
