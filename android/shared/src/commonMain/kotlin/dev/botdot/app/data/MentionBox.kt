package dev.botdot.app.data

/**
 * The "@" in one chat's message box (Mentions), for the iPhone as Android's rememberMentions: who and what can be
 * mentioned here, read from the store (the bots with the Chief first, the skill library and the Claude account's skills,
 * and the pages, tiles and projects a botdot that takes them hands to the run), the suggestions for what is typed and
 * the text once one is picked. [chat]: a bot's id, or [Mentions.CHIEF]; in a group's chat its [groupKey], with [groupId].
 */
class MentionBox(private val store: Store, private val chat: String, private val groupId: String?, private val api: Api? = null) {
    private var fileMentions: FileMentions? = null

    /**
     * Files for "@" (#604, Android's rememberFileMentions): only in a bot's own chat, with [api], on a botdot whose
     * `features` have [Mentions.FILE_MENTIONS]; null elsewhere.
     */
    private fun files(): FileMentions? {
        val a = api ?: return null
        if (groupId != null || chat == Mentions.CHIEF) return null
        if (store.version.value.value?.features?.contains(Mentions.FILE_MENTIONS) != true) return null
        return fileMentions ?: FileMentions(find = { q -> a.searchFiles(chat, q).results }, list = { d -> a.workspace(chat, d.apiRoot, d.path).entries })
            .also { fileMentions = it }
    }

    /** The files and folders for the text typed before the cursor ([FileMentions.look]); empty where the box has none. */
    @Throws(Exception::class)
    suspend fun lookFiles(typed: String): FileMentions.View = files()?.look(typed) ?: FileMentions.View()

    /** A folder row tapped: it opens, and the text says so ("@reports/"); null when no "@" is typed there. */
    fun enterFolder(text: String, cursor: Int, row: FileMentions.Row): Mentions.Picked? =
        files()?.enter(text, cursor.coerceIn(0, text.length), row)?.let { Mentions.Picked(it.first, it.second, false) }

    /** The folder header's back: up one folder, or from a place's top to "@". */
    fun backFolder(text: String, cursor: Int): Mentions.Picked? =
        files()?.back(text, cursor.coerceIn(0, text.length))?.let { Mentions.Picked(it.first, it.second, false) }

    /** A file or folder picked: its [mention] and a space in place of the "@" and what was typed after it. */
    fun putFile(text: String, cursor: Int, mention: String): Mentions.Picked? =
        files()?.put(text, cursor.coerceIn(0, text.length), mention)?.let { Mentions.Picked(it.first, it.second, false) }

    /** The folder opened, as its mention (a tap on the header's path); null at a place's top. */
    fun folderSelf(): String? = files()?.self()

    /**
     * Who and what can be mentioned here; null until the bots are read. In a group's chat ([groupId]) its members, and
     * "@all" on a botdot that knows it (Android's GroupChatScreen); else every bot with the Chief first, and the skills.
     */
    fun world(): Mentions.World? {
        val bots = store.bots.value.value ?: return null
        val features = store.version.value.value?.features.orEmpty()
        if (groupId != null) {
            val members = store.groups.value.value?.firstOrNull { it.id == groupId }?.members.orEmpty().mapNotNull { id -> bots.firstOrNull { it.id == id } }
            return Mentions.World(chat, members, emptyList(), hasGroupAll(features), pages = pages(features), tiles = tiles(features), projects = projects(features),
                allAnywhere = hasGroupAllAnywhere(features))
        }
        val skills = store.skills.value.value
        val library = skills?.library.orEmpty()
        val account = skills?.machine.orEmpty()
        val chief = Bot(id = Mentions.CHIEF, name = store.chiefName.value, color = CHIEF_COLOR, outfit = FigureDef.CHIEF)
        return Mentions.World(chat, listOf(chief) + bots, library.map { it.name },
            about = account.associate { it.name to it.description } + library.associate { it.name to it.description },
            runsSkills = Mentions.SKILL_COMMANDS in features, account = account.map { it.name },
            pages = pages(features), tiles = tiles(features), projects = projects(features))
    }

    private fun pages(features: Collection<String>) =
        if (Mentions.PAGE_MENTIONS in features) store.pages.value.value.orEmpty().map { Mentions.PageRef(it.botId, it.slug, it.title) } else emptyList()
    private fun tiles(features: Collection<String>) =
        if (Mentions.PAGE_MENTIONS in features) store.dashboard.value.value?.tiles.orEmpty().filter { it.approved }.map { Mentions.TileRef(it.id, it.title, it.kind) } else emptyList()
    private fun projects(features: Collection<String>) = if (Mentions.PROJECT_MENTIONS in features) store.projects.value.value.orEmpty() else emptyList()

    /** A stretch of a message, from [start] until [end] (UTF-16, as Kotlin's strings count), that is drawn marked. */
    data class Marked(val start: Int, val end: Int)

    /**
     * What the box marks in its [text] (Android's CommandChips): what its message runs ("/btw", a skill), each file
     * mentioned and, in a group's chat, each "@all" that makes it a message for every member (#2027). The text stays as typed.
     */
    fun marks(text: String): List<Marked> = marked(text) { w -> Mentions.findFiles(text) + Mentions.findAll(text, w) }

    /**
     * A file or folder the owner's bubble mentions (#604, Android's fileChip): drawn as its icon [kind]
     * ([FileMentions.kindOf], "folder" for a folder) and [name] in place of its mention. [open]: what a tap opens in the
     * viewer, a file (not a folder) in a bot's own chat; null elsewhere.
     */
    data class FileChip(val name: String, val kind: String, val open: DocumentView.Opening?)

    /** One stretch of the owner's bubble: [text] as typed, [marked] (what it runs, a mention, "@all"), or a [file]'s chip. */
    data class Piece(val text: String, val marked: Boolean = false, val file: FileChip? = null)

    /**
     * The owner's bubble of [text] in pieces (Android's withMentions): what it runs and each mention, "@all" among them,
     * marked, each file mentioned as its chip, in order. Text that matches nothing stays as typed; one piece of it while
     * the bots are not read.
     */
    fun bubble(text: String): List<Piece> {
        val w = world() ?: return listOf(Piece(text))
        val m = Mentions.mark(text, w)
        val found = (Mentions.find(text, w) + Mentions.findAll(text, w)).filter { m == null || it.start >= m.end }.sortedBy { it.start }
        val out = mutableListOf<Piece>()
        var at = 0
        fun plain(until: Int) { if (until > at) out += Piece(text.substring(at, until)) }
        if (m != null) { plain(m.start); out += Piece(text.substring(m.start, m.end), marked = true); at = m.end }
        for (f in found) {
            if (f.start < at) continue
            plain(f.start)
            out += Piece(f.text, marked = true, file = f.file?.let { chip(it, w) })
            at = f.end
        }
        plain(text.length)
        return out
    }

    /** [f]'s chip: a file opens in a bot's own chat, through the bot's workspace (Android's fileChip). */
    private fun chip(f: Mentions.FileRef, w: Mentions.World): FileChip {
        val file = FileMentions.isFile(f)
        val bot = w.chat.takeIf { c -> c != Mentions.CHIEF && groupId == null && w.bots.any { it.id == c } }
        val open = if (file && bot != null)
            DocumentView.Opening(WorkspaceFiles.file(bot, FileMentions.Dir(f.root, f.path, f.project).apiRoot, f.path), f.name, botId = bot)
        else null
        return FileChip(f.name, if (file) FileMentions.kindOf(f.name, "file") else "folder", open)
    }

    /** What [text] runs ([Mentions.mark]), then what [found] finds after it, in order. */
    private fun marked(text: String, found: (Mentions.World) -> List<Mentions.Found>): List<Marked> {
        val w = world() ?: return emptyList()
        val m = Mentions.mark(text, w)
        val rest = found(w).filter { m == null || it.start >= m.end }.map { Marked(it.start, it.end) }
        return (listOfNotNull(m?.let { Marked(it.start, it.end) }) + rest).sortedBy { it.start }
    }

    /**
     * The suggestions for the box's [text] with the cursor at [cursor] (UTF-16, as Kotlin's strings count): none when
     * no "@" or "/" is being typed just before it.
     */
    fun suggest(text: String, cursor: Int): List<Mentions.Row> =
        world()?.let { Mentions.suggest(text.substring(0, cursor.coerceIn(0, text.length)), it) }.orEmpty()

    /** [text] with [row] picked in place of the "@…" before [cursor] and the rest of its word, the cursor after its space; null when none is typed there. */
    fun pick(text: String, cursor: Int, row: Mentions.Row): Mentions.Picked? = Mentions.pick(text, cursor.coerceIn(0, text.length), row)

    /**
     * What the suggestions need, each read once when nothing has yet: the botdot's features, the bots, the Chief (for
     * its name, first among them) and the skills, and the pages, tiles and projects where the features say a mention hands them to the run. One that can't be
     * read leaves the others to be read.
     */
    @Throws(Exception::class)
    suspend fun load() {
        suspend fun read(part: Store.Part<*>) {
            if (part.value.value != null) return
            try { part.refresh() } catch (e: kotlinx.coroutines.CancellationException) { throw e } catch (_: Exception) {}
        }
        read(store.version)
        read(store.bots)
        read(store.chief)
        read(store.skills)
        if (groupId != null) read(store.groups)
        val features = store.version.value.value?.features.orEmpty()
        if (Mentions.PAGE_MENTIONS in features) { read(store.pages); read(store.dashboard) }
        if (Mentions.PROJECT_MENTIONS in features) read(store.projects)
    }
}
