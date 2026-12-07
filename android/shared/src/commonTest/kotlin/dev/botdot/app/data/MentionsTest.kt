package dev.botdot.app.data

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.Test
import kotlin.test.assertTrue

/** The Mention rules, from the table every app is checked against (test/fixtures/mentions.json; see its "about"). */
class MentionsTest {
    @Serializable
    data class Library(val name: String, val description: String = "")

    @Serializable
    data class Page(val bot: String, val slug: String, val title: String)

    @Serializable
    data class Tile(val id: String, val title: String, val kind: String = "")

    @Serializable
    data class World(val bots: List<Bot>, val library: List<Library>, val all: Boolean = false, val allAnywhere: Boolean = false, val account: List<Library> = emptyList(),
                     val pages: List<Page> = emptyList(), val tiles: List<Tile> = emptyList(), val projects: List<ProjectRef> = emptyList())

    @Serializable
    data class ProjectRef(val id: String, val name: String = "")

    @Serializable
    data class Match(val kind: String, val text: String, val bot: String? = null, val job: String? = null, val skill: String? = null,
                     val page: String? = null, val tile: String? = null, val project: String? = null)

    @Serializable
    data class Case(val name: String, val world: String, val chat: String, val text: String? = null, val matches: List<Match>? = null,
                    val typed: String? = null, val suggestions: List<String>? = null)

    @Serializable
    data class Pick(val name: String, val world: String, val chat: String, val before: String, val pick: String, val after: String, val jobsNext: Boolean)

    @Serializable
    data class Command(val skill: String, val args: String)

    @Serializable
    data class CommandCase(val name: String, val world: String, val chat: String, val text: String, val command: Command? = null)

    @Serializable
    data class MarkWant(val kind: String, val skill: String? = null, val text: String, val start: Int, val end: Int)

    @Serializable
    data class MarkCase(val name: String, val world: String, val chat: String, val text: String, val mark: MarkWant? = null)

    @Serializable
    data class TogetherMark(val text: String, val start: Int, val end: Int)

    @Serializable
    data class TogetherCase(val name: String, val world: String, val chat: String, val text: String, val marks: List<TogetherMark>)

    @Serializable
    data class Ref(val root: String, val path: String, val project: String? = null)

    @Serializable
    data class FileWant(val text: String, val root: String, val path: String, val project: String? = null, val name: String)

    @Serializable
    data class FileFound(val text: String, val files: List<FileWant>)

    @Serializable
    data class FileText(val ref: Ref, val text: String? = null)

    @Serializable
    data class Typing(val start: Int, val folders: List<String>, val q: String)

    @Serializable
    data class TypingCase(val typed: String, val want: Typing? = null)

    @Serializable
    data class FilePick(val before: String, val ref: Ref, val after: String)

    @Serializable
    data class Files(val found: List<FileFound>, val texts: List<FileText>, val typing: List<TypingCase>, val picks: List<FilePick>)

    /** Projects (#700): a section with a world of its own; its cases and picks have no world name. */
    @Serializable
    data class ProjectCase(val name: String, val chat: String, val text: String? = null, val matches: List<Match>? = null, val typed: String? = null, val suggestions: List<String>? = null)

    @Serializable
    data class ProjectPick(val name: String, val chat: String, val before: String, val pick: String, val after: String, val jobsNext: Boolean)

    @Serializable
    data class Projects(val world: World, val cases: List<ProjectCase>, val picks: List<ProjectPick>)

    @Serializable
    data class Table(val maxRows: Int, val shortNames: List<List<String>>, val worlds: Map<String, World>, val cases: List<Case>,
                     val picks: List<Pick>, val commands: List<CommandCase> = emptyList(), val marks: List<MarkCase> = emptyList(), val togethers: List<TogetherCase> = emptyList(), val files: Files, val projects: Projects, val about: JsonElement? = null)

    private val table: Table = Json { ignoreUnknownKeys = true }.decodeFromString(
        Table.serializer(),
        fixture("mentionsTable"),
    )

    private fun world(name: String, chat: String) = worldOf(table.worlds.getValue(name), chat)
    private fun worldOf(w: World, chat: String) = w.let {
        Mentions.World(chat, it.bots, it.library.map { k -> k.name }, all = it.all, allAnywhere = it.allAnywhere,
            about = it.account.associate { k -> k.name to k.description } + it.library.associate { k -> k.name to k.description }, account = it.account.map { k -> k.name },
            pages = it.pages.map { p -> Mentions.PageRef(p.bot, p.slug, p.title) }, tiles = it.tiles.map { t -> Mentions.TileRef(t.id, t.title, t.kind) },
            projects = it.projects.map { p -> Mentions.ProjectRef(p.id, p.name) })
    }
    private fun world(c: Case) = world(c.world, c.chat)

    @Test fun maxRows() = assertEquals(table.maxRows, Mentions.MAX_ROWS)

    @Test fun shortNames() = table.shortNames.forEach { (name, short) -> assertEquals(short, Mentions.shortName(name), name) }

    @Test fun matches() {
        val cases = table.cases.filter { it.text != null }
        assertTrue(cases.isNotEmpty())
        cases.forEach { c ->
            val found = Mentions.find(c.text!!, world(c)).map { Match(it.kind.name.lowercase(), it.text, it.bot, it.job, it.skill, it.page, it.tile, it.project) }
            assertEquals(c.matches, found, c.name)
            // Where each one is: its text, at its place in the message.
            Mentions.find(c.text, world(c)).forEach { assertEquals(it.text, c.text.substring(it.start, it.end), c.name) }
        }
    }

    @Test fun suggestions() {
        val cases = table.cases.filter { it.typed != null }
        assertTrue(cases.isNotEmpty())
        cases.forEach { c -> assertEquals(c.suggestions, Mentions.suggest(c.typed!!, world(c)).map { it.text }, c.name) }
    }

    @Test fun picks() {
        assertTrue(table.picks.isNotEmpty())
        table.picks.forEach { c ->
            val text = c.before.replace("|", "")
            val at = c.before.indexOf('|')
            val row = Mentions.suggest(text.substring(0, at), world(c.world, c.chat)).firstOrNull { it.text == c.pick }
            assertNotNull(row, "${c.name}: ${c.pick} is offered")
            val done = Mentions.pick(text, at, row!!)!!
            assertEquals(c.after, done.text.substring(0, done.cursor) + "|" + done.text.substring(done.cursor), c.name)
            assertEquals(c.jobsNext, done.jobsNext, c.name)
        }
    }

    @Test fun commands() {
        assertTrue(table.commands.isNotEmpty())
        table.commands.forEach { c ->
            assertEquals(c.command, Mentions.command(c.text, world(c.world, c.chat))?.let { Command(it.skill, it.args) }, c.name)
        }
    }

    @Test fun marks() {
        assertTrue(table.marks.isNotEmpty())
        table.marks.forEach { c ->
            val got = Mentions.mark(c.text, world(c.world, c.chat))?.let { MarkWant(if (it.skill != null) "skill" else "btw", it.skill, it.text, it.start, it.end) }
            assertEquals(c.mark, got, c.name)
        }
    }

    // "@all" anywhere in the owner's message (#2027).
    @Test fun togethers() {
        assertTrue(table.togethers.isNotEmpty())
        table.togethers.forEach { c ->
            val found = Mentions.findAll(c.text, world(c.world, c.chat)).map {
                assertEquals(Mentions.Kind.ALL, it.kind, c.name)
                assertEquals(it.text, c.text.substring(it.start, it.end), c.name)
                TogetherMark(it.text, it.start, it.end)
            }
            assertEquals(c.marks, found, c.name)
        }
    }

    // Files (#604).
    @Test fun filesFound() = table.files.found.forEach { c ->
        assertEquals(c.files, Mentions.findFiles(c.text).map { f ->
            assertEquals(f.text, c.text.substring(f.start, f.end))
            FileWant(f.text, f.file!!.root, f.file!!.path, f.file!!.project, f.file!!.name)
        }, c.text)
    }

    @Test fun fileTexts() = table.files.texts.forEach { c -> assertEquals(c.text, Mentions.fileText(Mentions.FileRef(c.ref.root, c.ref.path, c.ref.project)), c.ref.toString()) }

    @Test fun fileTyping() = table.files.typing.forEach { c ->
        assertEquals(c.want, Mentions.fileTyping(c.typed)?.let { Typing(it.start, it.folders, it.q) }, c.typed)
    }

    @Test fun filePicks() = table.files.picks.forEach { c ->
        val text = c.before.replace("|", "")
        val at = c.before.indexOf('|')
        val done = Mentions.putAt(text, Mentions.fileTyping(text.substring(0, at))!!.start, at, Mentions.fileText(Mentions.FileRef(c.ref.root, c.ref.path, c.ref.project))!!)
        assertEquals(c.after, done.text.substring(0, done.cursor) + "|" + done.text.substring(done.cursor), c.before)
    }

    // Projects (#700).
    @Test fun projects() {
        val t = table.projects
        assertTrue(t.cases.isNotEmpty() && t.picks.isNotEmpty())
        t.cases.forEach { c ->
            val w = worldOf(t.world, c.chat)
            if (c.text != null) assertEquals(c.matches, Mentions.find(c.text, w).map { Match(it.kind.name.lowercase(), it.text, it.bot, it.job, it.skill, it.page, it.tile, it.project) }, c.name)
            if (c.typed != null) assertEquals(c.suggestions, Mentions.suggest(c.typed, w).map { it.text }, c.name)
        }
        t.picks.forEach { c ->
            val text = c.before.replace("|", "")
            val at = c.before.indexOf('|')
            val row = Mentions.suggest(text.substring(0, at), worldOf(t.world, c.chat)).firstOrNull { it.text == c.pick }
            assertNotNull(row, "${c.name}: ${c.pick} is offered")
            val done = Mentions.pick(text, at, row!!)!!
            assertEquals(c.after, done.text.substring(0, done.cursor) + "|" + done.text.substring(done.cursor), c.name)
            assertEquals(c.jobsNext, done.jobsNext, c.name)
        }
    }

    @Test fun aSkillToRunShowsItsDescription() =
        assertEquals("Write a short digest.", Mentions.suggest("/dig", world("team", "fleet")).single().about)

    @Test fun nothingBeingTypedNothingPicked() =
        assertNull(Mentions.pick("no mention here", 4, Mentions.Row(Mentions.Kind.BOT, "@FleetDoctor", "Fleet Doctor")))
}
