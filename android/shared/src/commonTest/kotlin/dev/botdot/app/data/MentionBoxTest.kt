package dev.botdot.app.data

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest

/** The "@" of a chat's box as the iPhone has it (MentionBox): read from the store, the Chief first, a pick in place. */
class MentionBoxTest {
    private fun bot(id: String, name: String) = Api.JSON.decodeFromString(Bot.serializer(), """{"id":"$id","name":"$name"}""")

    @Test fun theBotsAndTheChiefAreSuggestedAndAPickTakesThePlaceOfWhatIsTyped() = runTest {
        val store = Store(backgroundScope, MutableStateFlow(unreachable()))
        runCurrent()
        val box = MentionBox(store, "b1", null)
        assertTrue(box.suggest("@Fl", 3).isEmpty(), "nothing before the bots are read")
        store.bots.set(listOf(bot("b1", "Fleet Doctor"), bot("b2", "Web Surfer")))
        store.version.set(VersionInfo(features = emptyList()))
        assertEquals(listOf("@FleetDoctor"), box.suggest("Ask @Fl", 7).map { it.text })
        assertTrue(("@" + Mentions.shortName(store.chiefName.value).take(3)).let { box.suggest(it, it.length) }.any { it.bot == Mentions.CHIEF }, "the Chief is one of them")
        assertTrue(box.suggest("no at sign", 10).isEmpty())
        val row = box.suggest("Ask @we", 7).single()
        assertEquals("Ask @WebSurfer ", box.pick("Ask @we", 7, row)?.text)
        // In the middle of the text: the "@…" before the cursor, the rest of the message kept after it.
        val middle = "Ask @we today"
        assertEquals(listOf("@WebSurfer"), box.suggest(middle, 7).map { it.text })
        assertTrue(box.suggest(middle, middle.length).isEmpty(), "at the end no \"@\" is being typed")
        val picked = box.pick(middle, 7, row)!!
        assertEquals("Ask @WebSurfer today", picked.text)
        assertEquals(15, picked.cursor)
    }

    private fun unreachable() = unreachableApi()

    @Test fun loadReadsWhatTheFeaturesHandToTheRunFromEmptyStores() = runTest {
        val server = FakeServer { t ->
            when (t.path) {
                "/api/version" -> 200 to """{"features":["page-mentions","project-mentions"]}"""
                "/api/bots" -> 200 to """[{"id":"b1","name":"Fleet Doctor"}]"""
                "/api/skills" -> 500 to """{"error":"no skills here"}"""
                "/api/pages" -> 200 to """{"pages":[{"botId":"b1","slug":"issues","title":"Issue List"}]}"""
                "/api/dashboard" -> 200 to """{"tiles":[{"id":"t1","kind":"value","title":"Living Room"}]}"""
                "/api/company" -> 200 to """{"company":{"id":"p1","name":"Botdot"}}"""
                "/api/chief" -> 200 to """{"chief":{"name":"Alfred"},"chats":[]}"""
                else -> 404 to "{}"
            }
        }
        val store = Store(backgroundScope, MutableStateFlow(server.api))
        runCurrent()
        val box = MentionBox(store, "b1", null)
        box.load()
        val w = box.world()!!
        assertEquals(listOf("issues"), w.pages.map { it.slug }, "pages, the skills' failure notwithstanding")
        assertEquals(listOf("t1"), w.tiles.map { it.id })
        assertEquals(listOf("p1"), w.projects.map { it.id })
        assertEquals("Alfred", w.bots.first { it.id == Mentions.CHIEF }.name, "the Chief by its name, read too")
    }

    @Test fun aGroupsBoxSuggestsItsMembersAndAllAndMarksEachAll() = runTest {
        val store = Store(backgroundScope, MutableStateFlow(unreachable()))
        runCurrent()
        store.bots.set(listOf(bot("b1", "Coder"), bot("b2", "Reviewer"), bot("b3", "Outsider")))
        store.groups.set(Group.list("""[{"id":"g1","name":"Dev","members":["b1","b2"]}]"""))
        store.version.set(VersionInfo(features = listOf(GROUP_ALL, GROUP_ALL_ANYWHERE)))
        val box = MentionBox(store, groupKey("g1"), "g1")
        assertEquals(listOf("b1", "b2"), box.world()!!.bots.map { it.id }, "its members, not the Chief nor another bot")
        assertEquals("@all", box.suggest("@a", 2).first().text, "\"@all\" first at the start of a message")
        val text = "Hi @all and @Coder, see `@all`"
        assertEquals(listOf(3 until 7), box.marks(text).map { it.start until it.end }, "the box marks \"@all\", not in code")
        assertEquals(listOf("Hi " to false, "@all" to true, " and " to false, "@Coder" to true, ", see `@all`" to false),
            box.bubble(text).map { it.text to it.marked }, "the bubble marks \"@all\" and the member")
        store.version.set(VersionInfo(features = listOf(GROUP_ALL)))
        assertTrue(box.marks("Hi @all").isEmpty(), "a botdot that reads only a leading \"@all\"")
        assertEquals(listOf(0 until 4), box.marks("@all go").map { it.start until it.end })
    }

    @Test fun aBotsBoxMarksWhatItsMessageRuns() = runTest {
        val store = Store(backgroundScope, MutableStateFlow(unreachable()))
        runCurrent()
        store.bots.set(listOf(bot("b1", "Coder")))
        store.version.set(VersionInfo(features = emptyList()))
        val box = MentionBox(store, "b1", null)
        assertTrue(box.marks("@all of it").isEmpty(), "no \"@all\" outside a group")
        assertEquals(listOf(0 until 4), box.marks("/btw it is late").map { it.start until it.end }, "\"/btw\" in a bot's own chat")
    }

    /** Files for "@" (#604) on the iPhone as Android's FileMentionList: only in a bot's own chat on a botdot with them. */
    @Test fun aBotsChatFindsItsFilesOpensAFolderAndPutsThePickedOneInTheMessage() = runTest {
        val server = FakeServer { t ->
            when {
                t.path.endsWith("/workspace/search") -> 200 to """{"results":[{"name":"reports","path":"reports","type":"folder","root":"server"},{"name":"report.md","path":"report.md","type":"file","root":"server"}]}"""
                t.path.endsWith("/workspace") -> 200 to """{"entries":[{"name":"w43.csv","path":"reports/w43.csv","type":"file"}]}"""
                else -> 404 to "{}"
            }
        }
        val store = Store(backgroundScope, MutableStateFlow(server.api))
        runCurrent()
        store.bots.set(listOf(bot("b1", "Fleet Doctor")))
        val box = MentionBox(store, "b1", null, server.api)
        store.version.set(VersionInfo(features = emptyList()))
        assertTrue(box.lookFiles("Send @rep").empty, "a botdot without file mentions")
        store.version.set(VersionInfo(features = listOf(Mentions.FILE_MENTIONS)))
        assertTrue(MentionBox(store, Mentions.CHIEF, null, server.api).lookFiles("Send @rep").empty, "not in the Chief's chat")
        val found = box.lookFiles("Send @rep")
        assertEquals(listOf("@[botdot:reports]", "@[botdot:report.md]"), found.rows.map { it.text })
        val opened = box.enterFolder("Send @rep", 9, found.rows.first())!!
        assertEquals("Send @reports/", opened.text)
        assertEquals(14, opened.cursor)
        val inside = box.lookFiles(opened.text)
        assertEquals("reports", inside.dir?.path)
        assertEquals("@[botdot:reports]", box.folderSelf())
        assertEquals("Send @[botdot:reports/w43.csv] ", box.putFile(opened.text, opened.cursor, inside.rows.single().text)?.text)
        assertEquals(listOf("a", "b", "c", "d"), FileMentions.under(found, listOf("a", "b", "c", "d", "e", "f", "g", "h").map { Mentions.Row(Mentions.Kind.BOT, it, it) }).map { it.text }, "as many others as fit beside the files")
        assertTrue(FileMentions.under(inside, listOf(Mentions.Row(Mentions.Kind.BOT, "a", "a"))).isEmpty(), "a folder opened lists its own")
    }

    @Test fun aSentBubbleDrawsEachFileMentionedAsAChipThatOpensInTheBotsOwnChat() = runTest {
        val store = Store(backgroundScope, MutableStateFlow(unreachable()))
        runCurrent()
        assertEquals(listOf(MentionBox.Piece("See @[botdot:a.md]")), MentionBox(store, "b1", null).bubble("See @[botdot:a.md]"), "as typed before the bots are read")
        store.bots.set(listOf(bot("b1", "Coder")))
        store.version.set(VersionInfo(features = listOf(Mentions.FILE_MENTIONS)))
        val pieces = MentionBox(store, "b1", null).bubble("See @[botdot:reports/sum.md] and @[project:Web/site], @Coder")
        assertEquals(listOf("See ", "@[botdot:reports/sum.md]", " and ", "@[project:Web/site]", ", ", "@Coder"), pieces.map { it.text })
        val file = pieces[1].file!!
        assertEquals("sum.md" to "doc", file.name to file.kind)
        assertEquals(WorkspaceFiles.file("b1", "server", "reports/sum.md"), file.open?.src, "a file opens from the bot's workspace")
        assertEquals("b1", file.open?.botId)
        val folder = pieces[3].file!!
        assertEquals("site" to "folder", folder.name to folder.kind)
        assertEquals(null, folder.open, "a folder is no file to open")
        assertEquals(null, pieces[5].file, "a bot is marked, no chip")
        assertTrue(pieces[5].marked)
        val chief = MentionBox(store, Mentions.CHIEF, null).bubble("@[botdot:a.md]").single().file!!
        assertEquals("a.md" to null, chief.name to chief.open, "a chip, but nothing to open outside a bot's own chat")
    }
}
