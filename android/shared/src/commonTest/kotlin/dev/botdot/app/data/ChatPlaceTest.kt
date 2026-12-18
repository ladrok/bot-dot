package dev.botdot.app.data

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/** Which cards stand at the end of which chat (ChatPlace), as Android's ChatNeeds and the iOS chats draw them. */
class ChatPlaceTest {
    private fun bot(json: String): Bot = Api.JSON.decodeFromString(Bot.serializer(), json)
    private fun ask(json: String): Ask = Api.JSON.decodeFromString(Ask.serializer(), json)
    private val dev = GroupRef("dev", "Dev")
    private val chats = listOf("chief", "coder", "mail", "group:dev", "group:ops")

    /** The chats, of [chats], where [stands] is true. */
    private fun where(stands: (ChatPlace) -> Boolean): List<String> = chats.filter { stands(ChatPlace(it)) }

    @Test fun aJobStandsInTheChatOfWhoeverAskedForIt() {
        val coder = bot("""{"id":"coder","name":"Coder","jobs":[{"id":"j1","name":"Mine"},{"id":"j2","name":"Chief's","changedBy":"chief"}]}""")
        assertEquals(listOf("coder"), where { it.job(coder, coder.jobs[0], null) })
        assertEquals(listOf("chief"), where { it.job(coder, coder.jobs[1], null) })
        assertEquals(listOf("group:dev"), where { it.job(coder, coder.jobs[0], dev) })
    }

    @Test fun aMemoryChangeStandsInItsBotsChatOrItsGroupsNeverTheChiefs() {
        assertEquals(listOf("coder"), where { it.memory(MemoryChange("m", botId = "coder")) })
        val inGroup = Api.JSON.decodeFromString(MemoryChange.serializer(), """{"id":"m","botId":"coder","groupId":"dev","groupName":"Dev"}""")
        assertEquals(listOf("group:dev"), where { it.memory(inGroup) })
    }

    @Test fun anAskNamedByAMessageStandsUnderItNotAtTheEnd() {
        val a = ask("""{"id":"a1","kind":"permission","permission":"web","bot":{"id":"coder","name":"Coder"}}""")
        assertEquals(listOf("coder"), where { it.ask(a) })
        assertEquals(emptyList(), where { it.ask(a, setOf("a1")) })
    }

    @Test fun aLoginStandsInItsBotsChatAndOneTheChiefJoinedInBoth() {
        assertEquals(listOf("coder"), where { it.request(LoginRequest("r1", bot = BotRef("coder", "Coder"))) })
        assertEquals(listOf("chief", "coder"), where { it.request(LoginRequest("r1", bot = BotRef("coder", "Coder"), chiefAsked = true)) })
        assertEquals(emptyList(), where { it.request(LoginRequest("r1", bot = BotRef("coder", "Coder")), setOf("r1")) })
    }

    @Test fun aLockedBitwardenStandsInTheChatOfTheBotThatWaitsForIt() {
        val locked = BitwardenStatus(configured = true, unlocked = false, wantedBy = BotRef("coder", "Coder"))
        assertEquals(listOf("coder"), where { it.bitwarden(locked) })
        assertEquals(emptyList(), where { it.bitwarden(locked.copy(unlocked = true)) })
        assertEquals(emptyList(), where { it.bitwarden(null) })
    }

    @Test fun aSuggestedTileStandsInItsBotsChatAlone() {
        assertEquals(listOf("coder"), where { it.suggestion(TileSuggestion("s1", bot = "coder")) })
    }

    @Test fun aWaitingTileStandsWithItsBotWhenTheBotAskedElseWithTheChief() {
        assertEquals(listOf("coder"), where { it.tile(Tile("t1", bot = "coder", changedBy = "bot", approved = false), null) })
        assertEquals(listOf("chief"), where { it.tile(Tile("t1", bot = "coder", approved = false), null) })
        assertEquals(listOf("group:dev"), where { it.tile(Tile("t1", bot = "coder", approved = false), dev) })
    }

    @Test fun onlyTheChiefsAndAGroupsChatSayWhoseCardItIs() {
        assertTrue(ChatPlace("chief").names)
        assertTrue(ChatPlace("group:dev").names)
        assertFalse(ChatPlace("coder").names)
    }
}
