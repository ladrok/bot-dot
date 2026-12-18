package dev.botdot.app.data

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

/** Home on the iPhone as on Android (#2413): "Can't reach botdot", New bot's words, and no chat page kept past sign-out. */
class HomeLeftoversTest {
    private fun home(unreachable: Boolean) =
        HomeState(null, null, null, null, null, emptyList(), emptyMap(), null).also { it.unreachable = unreachable }

    @Test fun homeSaysItCantReachBotdotOnlyWhileTheFeedRetries() {
        assertEquals("Can't reach botdot", home(unreachable = true).unreachableLine)
        assertNull(home(unreachable = false).unreachableLine)
    }

    @Test fun newBotStartsTheChiefsBoxAsAndroidDoes() {
        assertEquals("A new bot that ", HomeWords.NEW_BOT)
    }

    @Test fun closingHomeDropsTheChatPagesItKept() {
        val home = HomeStore(Api("https://127.0.0.1:9"))
        val pages = home.store.chatPages
        val generation = pages.generation
        pages.keepBot(home.api.baseUrl, "a", emptyList(), generation)
        assertEquals(1, pages.size)
        home.close() // signed out, or another botdot
        assertEquals(0, pages.size)
        pages.keepBot(home.api.baseUrl, "a", emptyList(), generation)
        assertEquals(0, pages.size, "a chat still open as Home closed keeps nothing after")
    }
}
