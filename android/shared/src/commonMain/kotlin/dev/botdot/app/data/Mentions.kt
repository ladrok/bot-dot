package dev.botdot.app.data

/**
 * Mentions: "@" plus the name of a bot, a bot's job or a skill in a chat message, saying the message is about it
 * (CONTEXT.md: Mention). Reference only: nothing is sent, run, loaded or granted.
 *   - bot: its name without spaces, each word capitalised: @FleetDoctor (the Chief is @ChiefOfStaff); also its whole name,
 *     its words apart as in its name and in any case: @Fleet Doctor (not across a line break, and the longest name wins:
 *     "@Claude Coder" is Claude Coder, not Claude). One exception, numbers only (#2019): beside "Coder", the spaced
 *     "@Coder 2" names Coder and the number is text; Coder 2 is named by "@Coder2"
 *   - job: bot then job: @FleetDoctor/MorningCheck
 *   - skill: its name as is: @weekly-report
 *   - page (#473): a bot's page (or the Chief's), its title squashed as a bot's name: @IssueList, or @FleetDoctor/IssueList
 *   - tile (#473): a tile of the Board, its title squashed the same way: @LivingRoom
 *   - project (#700, #705): one of the account's projects, its name squashed the same way: @Botdot
 * A page, a tile or a project mention hands its content to the run that answers (the botdot server does that).
 * Matching ignores case; for one name a bot wins, then a page (the chat's own bot's first), then a tile, then a project, then a skill; "@" inside a word (an email) isn't one; anything
 * that matches nothing stays plain text.
 *
 * Commands (#237): "/" and one of a bot's skills at the very start of a message in that bot's own chat runs the skill,
 * with the rest of the message as its arguments. Typing "/" there lists the bot's skills; a name it has no skill of is
 * plain text. Not in the Chief chat or a group. The botdot server does the running; the app lists and picks. The
 * skills are the ones that reach the bot's runs: while its skills are on, its picked library skills, then the Claude
 * account's not switched off for it and not named like a library skill (#236).
 *
 * Files (#604, feature [FILE_MENTIONS]): "@[" its place and path "]", the form a pick from the "@" file picker puts in
 * a bot's own chat: @[botdot:reports/summary.md] (its workspace on botdot), @[computer:archive/a.csv] (its folder on the
 * account's computer), @[project:Website/index.html] (a shared project it is in: the project's name, then the path). A
 * path has no "]" and no line break. While "@" and a word without spaces is typed ([fileTyping]) the app looks for files
 * and folders of that name (FileMentions); a "/" after a folder's name goes into it ("@reports/").
 *
 * "@all" (#2027): wherever it stands in the owner's message in a group's chat, it is drawn as a mark, in the message box and in
 * the owner's bubble ([findAll]).
 *
 * Chips: a message that runs a skill, or a "/btw" in a bot's own chat or the Chief chat, is drawn with that start as a
 * chip, in the message box and in the owner's bubble ([mark]). The text sent stays as typed.
 *
 * The same rules as lib/mentions.js on the botdot server, both checked against test/fixtures/mentions.json.
 */
object Mentions {
    const val MAX_ROWS = 6 // suggestions shown at once
    /** The Chief's id, and its chat's. */
    val CHIEF = ChiefInfo().id

    private const val NAME = "[\\p{L}\\p{N}_-]"
    private val TOKEN = Regex("(?<![\\p{L}\\p{N}_])@($NAME+)(?:/($NAME+))?")
    private val TYPING = Regex("(?<![\\p{L}\\p{N}_])@($NAME*)(?:/($NAME*))?\\z")
    private val WORD_REST = Regex("^[\\p{L}\\p{N}_/-]*") // the rest of a mention's word after the cursor
    private val SPACES = Regex("\\s+") // no (?U): Android's ICU regex rejects it, and its \s is Unicode already
    /** "@all" in a group ([World.all], #124): every member at once, and no member's mention. */
    private const val ALL = "all"
    /** "@all" in the owner's message (#2027): not as a part of a word or an address, and (see [findAll]) not in code. */
    private val ALL_TOKEN = Regex("(?<![\\p{L}\\p{N}_])@all(?![\\p{L}\\p{N}_-]|/[\\p{L}\\p{N}_-]|\\.[\\p{L}\\p{N}_])", RegexOption.IGNORE_CASE)
    private val CODE_FENCE = Regex("```\\w*\\r?\\n[\\s\\S]*?```")
    private val CODE_SPAN = Regex("`(?:[^`\\n]|\\n(?!\\s*\\n))+`")
    private val QUOTE_LINE = Regex("^[ \\t]*>.*$", RegexOption.MULTILINE) // a quoted line is somebody else's words, as code is
    /** The feature of a botdot that runs a skill sent as "/" and its name (#237). */
    const val SKILL_COMMANDS = "skill-commands"
    /** The text before the cursor while a command's name is typed, and a message that may run a skill (#237). */
    private val COMMAND_TYPING = Regex("^/($NAME*)\\z")
    private val COMMAND = Regex("^/($NAME+)(?:\\s+([\\s\\S]*))?\\z")

    /** The feature of a botdot that finds a bot's files and hands a mentioned one to the run (#604). */
    const val FILE_MENTIONS = "file-mentions"
    private val FILE = Regex("(?<![\\p{L}\\p{N}_])@\\[(botdot|computer|project):([^\\]\\n]+)\\]")
    private val FILE_TYPING = Regex("(?<![\\p{L}\\p{N}_])@([^\\s@\\[\\]]*)\\z")
    private val FILE_REST = Regex("^[^\\s@\\[\\]]*") // the rest of a file mention's word after the cursor
    /** The word in a mention's text → the API's root. */
    private val PLACES = mapOf("botdot" to "server", "computer" to "computer", "project" to "project")

    /** A file or folder a mention names (#604): [root] "server", "computer" or "project" (then [project] names it), [path]
     *  in that place (empty: the project's folder itself). */
    data class FileRef(val root: String, val path: String, val project: String? = null) {
        val name: String get() = path.ifEmpty { project.orEmpty() }.substringAfterLast('/')
    }

    /** A file's place and path as a mention puts them, or null. */
    fun fileRef(place: String, rest: String): FileRef? {
        val root = PLACES[place] ?: return null
        var project: String? = null
        var p = rest
        if (root == "project") { val i = p.indexOf('/'); project = if (i < 0) p else p.substring(0, i); p = if (i < 0) "" else p.substring(i + 1) }
        val parts = p.split('/').filter { it.isNotEmpty() }
        if ((root == "project" && project.isNullOrEmpty()) || (parts.isEmpty() && root != "project") || parts.any { it == "." || it == ".." }) return null
        return FileRef(root, parts.joinToString("/"), project)
    }

    /** The text a file mention is: "@[botdot:reports/a.md]"; null for a path it can't hold (a "]" or a line break). */
    fun fileText(f: FileRef): String? {
        val place = PLACES.entries.firstOrNull { it.value == f.root }?.key ?: return null
        val where = if (f.root == "project") listOfNotNull(f.project, f.path.ifEmpty { null }).joinToString("/") else f.path
        if (where.isEmpty() || where.contains(']') || where.contains('\n') || (f.root == "project" && (f.project.isNullOrEmpty() || f.project.contains('/')))) return null
        return "@[$place:$where]"
    }

    // Preserve offsets while ignoring names and files inside quoted lines, as the server does.
    private val quotedLine = Regex("(?m)^[ \\t]*>.*$")
    private fun unquoted(text: String) = quotedLine.replace(text) { " ".repeat(it.value.length) }

    /** The file mentions in a text, in order. */
    fun findFiles(text: String): List<Found> = if (!text.contains("@[")) emptyList() else FILE.findAll(unquoted(text)).mapNotNull { m ->
        fileRef(m.groupValues[1], m.groupValues[2])?.let { Found(Kind.FILE, m.value, m.range.first, m.range.last + 1, file = it) }
    }.toList()

    /** What the file picker looks for while "@" and a word are typed: where the "@" is, the folder names before each "/",
     *  and what follows the last. */
    data class FileTyping(val start: Int, val folders: List<String>, val q: String)

    fun fileTyping(typed: String): FileTyping? {
        val m = FILE_TYPING.find(typed) ?: return null
        val parts = m.groupValues[1].split('/')
        val folders = parts.dropLast(1)
        if (folders.any { it.isEmpty() || it == "." || it == ".." }) return null
        return FileTyping(m.range.first, folders, parts.last())
    }

    /** The end of the word a file mention is typed in, from [cursor] on. */
    fun fileWordEnd(text: String, cursor: Int): Int = cursor + (FILE_REST.find(text.substring(cursor))?.value?.length ?: 0)

    /** Picking a file: [mention] and a space in place of what is from [at] (its "@") to the end of the word at [cursor]. */
    fun putAt(text: String, at: Int, cursor: Int, mention: String): Picked {
        val end = fileWordEnd(text, cursor)
        val spaced = text.getOrNull(end) == ' '
        return Picked(text.substring(0, at) + mention + (if (spaced) "" else " ") + text.substring(end), at + mention.length + 1, jobsNext = false)
    }

    /** "Fleet Doctor" → "FleetDoctor", "Chief of Staff" → "ChiefOfStaff", "Morning check" → "MorningCheck". */
    fun shortName(name: String): String =
        name.trim().split(SPACES).joinToString("") { w -> w.take(1).uppercase() + w.drop(1) }.let(::nameChars)

    private fun same(a: String, b: String) = a.lowercase() == b.lowercase()

    /** A skill switched off for a bot, by its name or a namespaced one ("anthropic-skills:pdf"). */
    private fun isOff(name: String, off: List<String>) = off.any { it == name || it.endsWith(":$name") }

    /** The feature of a botdot that hands a mentioned page or tile to the run (#473): only then are they offered. */
    const val PAGE_MENTIONS = "page-mentions"

    /** A page a mention can name (#473): its bot's id ([CHIEF] for the Chief's), its slug and its title. */
    data class PageRef(val bot: String, val slug: String, val title: String)
    /** A tile of the Board a mention can name (#473); a page's tile and a group of tiles are left out. */
    data class TileRef(val id: String, val title: String, val kind: String = "")

    /** The feature of a botdot that hands a mentioned project to the run (#700): only then are projects offered. */
    const val PROJECT_MENTIONS = "project-mentions"

    /** One of the account's projects a mention can name (#700); one without a name is none. */
    data class ProjectRef(val id: String, val name: String, val color: String? = null)

    /** The Chief's mention by its role, which still means it after the owner named it (#41); never suggested. */
    const val CHIEF_ALIAS = "ChiefOfStaff"

    /**
     * What can be mentioned in one chat. [chat] is [CHIEF] or the id of the bot whose chat it is; [bots] include the
     * Chief; [library] is the names of the whole skill library. Skills in scope: the whole library in the Chief chat,
     * the bot's picked skills in its own chat. [all]: a group's chat on a server that knows "@all" (#124): it is
     * offered first while typed at the start of a message, and is no member's mention (a member named All is neither
     * matched nor suggested). [about]: the library's descriptions by name, shown beside a skill to run. [runsSkills]:
     * the server runs a skill sent as "/" and its name (feature `skill-commands`, #237); without it "/" lists nothing.
     * [account]: the names of the Claude account's skills, for "/" only. [labels]: a bot's words in the suggestions by its
     * id, in place of its name (a shared room's "name · account", ADR 060). [pages] and [tiles]: every page of the account
     * and the Board's tiles (#473), on a botdot with [PAGE_MENTIONS]. [projects]: the account's projects (#700), on a
     * botdot with [PROJECT_MENTIONS]. [allAnywhere]: the server also reads "@all" further in the message (#2027, feature
     * `group-all-anywhere`); without it only the "@all" at the very start counts.
     */
    class World(val chat: String, val bots: List<Bot>, val library: List<String>, val all: Boolean = false, val about: Map<String, String> = emptyMap(),
                val runsSkills: Boolean = true, val account: List<String> = emptyList(), val labels: Map<String, String> = emptyMap(),
                val pages: List<PageRef> = emptyList(), tiles: List<TileRef> = emptyList(), projects: List<ProjectRef> = emptyList(), val allAnywhere: Boolean = false) {
        /** The pages by their flat name, the chat's own bot's first. */
        val pagesInScope: List<PageRef> = pages.filter { it.title.isNotBlank() && shortName(it.title).isNotEmpty() }.let { ok -> ok.filter { it.bot == chat } + ok.filter { it.bot != chat } }
        val tiles: List<TileRef> = tiles.filter { shortName(it.title).isNotEmpty() && it.kind != "page" && it.kind != "group" }
        val projects: List<ProjectRef> = projects.filter { it.id.isNotEmpty() && it.name.isNotBlank() && shortName(it.name).isNotEmpty() }
        val skills: List<String> = if (chat == CHIEF) library else bots.firstOrNull { it.id == chat }
            ?.takeIf { it.useSkills }?.let { b -> library.filter { it in b.skills } }.orEmpty()
        /** The skills "/" runs here: a bot's own chat only. The account's after the library's (#236). */
        val commands: List<String> = if (!runsSkills || chat == CHIEF) emptyList() else bots.firstOrNull { it.id == chat }
            ?.takeIf { it.useSkills }?.let { b -> skills + account.filter { it !in library && !isOff(it, b.disabledSkills) } }.orEmpty()
        fun bot(id: String?) = bots.firstOrNull { it.id == id }
    }

    enum class Kind { BOT, JOB, SKILL, ALL, COMMAND, PAGE, TILE, PROJECT, FILE }

    /** One mention in a text: [start] until [end] is [text]. [bot] and [job] are ids, [skill] a name, [page] a slug, [tile] and [project] ids, [file] a file's place and path. */
    data class Found(val kind: Kind, val text: String, val start: Int, val end: Int, val bot: String? = null, val job: String? = null, val skill: String? = null,
                     val page: String? = null, val tile: String? = null, val file: FileRef? = null, val project: String? = null)

    /** One suggestion: picking it puts [text] plus a space in place of the "@…" (or the "/…") being typed. [about]: a
     *  skill to run's description. */
    data class Row(val kind: Kind, val text: String, val label: String, val bot: String? = null, val job: String? = null, val skill: String? = null, val about: String = "",
                   val page: String? = null, val tile: String? = null, val project: String? = null)

    /** Where a whole name ends: no character of a word goes on, and no "/" with a name after it. */
    private const val WORD_GO_ON = "(?![\\p{L}\\p{N}_-]|/[\\p{L}\\p{N}_-])"

    /**
     * A bot named by its whole name (a name of two words or more), as "@Fleet Doctor": the words of its name that have
     * letters or digits, apart by spaces (never a line break), ending where no word goes on. The longest such name at
     * the "@" that is at [at], or null.
     */
    private fun wholeName(text: String, at: Int, w: World): Found? {
        var best: Found? = null
        val names = w.bots.map { it to nameWords(it.name) }
        for ((bot, words) in names) {
            if (words.size < 2 || numbered(words, names)) continue
            val m = Regex("@" + words.joinToString("[^\\S\\r\\n]+") + WORD_GO_ON, RegexOption.IGNORE_CASE).find(text, at)?.takeIf { it.range.first == at } ?: continue
            if (best == null || m.value.length > best.text.length) best = Found(Kind.BOT, m.value, at, at + m.value.length, bot = bot.id)
        }
        return best
    }

    /** The words of a name that have letters or digits, as its whole name is written. */
    private fun nameWords(name: String): List<String> = name.trim().split(SPACES).map(::nameChars).filter { it.isNotEmpty() }

    private val DIGITS = Regex("\\p{Nd}+")

    /**
     * A name that is another bot's name followed by words that are digits alone ("Coder 2" beside "Coder", #2019): its
     * spaced form names the shorter bot and the number is text. Only its one word ("@Coder2") names it.
     */
    private fun numbered(words: List<String>, names: List<Pair<Bot, List<String>>>): Boolean =
        names.any { (_, w) -> w.isNotEmpty() && w.size < words.size && w.indices.all { w[it].equals(words[it], ignoreCase = true) } && words.drop(w.size).all { DIGITS.matches(it) } }

    /** The mentions in a text, in order; a file's among them, and a name inside a file's mention is none. */
    fun find(text: String, w: World): List<Found> {
        if ('@' !in text) return emptyList()
        val files = findFiles(text)
        val out = mutableListOf<Found>()
        var upto = 0 // where the last mention ended: a whole name's words are no mentions of their own
        for (m in TOKEN.findAll(unquoted(text))) {
            if (m.range.first < upto || files.any { m.range.first >= it.start && m.range.first < it.end }) continue
            val token = tokenFound(m, w)
            val named = if (w.all && same(m.groupValues[1], ALL)) null else wholeName(text, m.range.first, w)
            val found = if (named != null && (token == null || named.text.length > token.text.length)) named else token ?: continue
            out += found
            upto = found.end
        }
        return (out + files).sortedBy { it.start }
    }

    /**
     * The "@all" of [text] that make it a message for every member at once (#124, #2027), in order, when [World.all]
     * (a group's chat on a botdot that knows it), else none. It counts anywhere, in any case, written as a mention is
     * (on a botdot that knows [World.allAnywhere]; on one that only knows "@all", only the one at the very start of the
     * message counts, followed by a space, a line or its end, as before):
     * not as a part of a word or an address ("@allison", "mail@all.example", "@all-hands", "@all/x", "@all.example"),
     * not inside code (a fenced block, or a span between backticks), not in a quoted line ("> …") and not inside a file mention. The sentence's own
     * punctuation after it ("@all,") is fine. The apps draw each as a mark; the server reads the first.
     */
    fun findAll(text: String, w: World): List<Found> {
        if (!w.all || '@' !in text) return emptyList()
        val files = findFiles(text)
        fun blank(m: MatchResult): CharSequence = m.value.map { if (it == '\n') '\n' else ' ' }.joinToString("") // places stay the text's own
        val plain = text.replace(CODE_FENCE, ::blank).replace(CODE_SPAN, ::blank).replace(QUOTE_LINE, ::blank)
        return ALL_TOKEN.findAll(plain).filter { m -> files.none { m.range.first >= it.start && m.range.first < it.end } }
            .filter { m -> w.allAnywhere || (text.substring(0, m.range.first).isBlank() && text.getOrNull(m.range.last + 1)?.isWhitespace() != false) }
            .map { Found(Kind.ALL, it.value, it.range.first, it.range.last + 1) }.toList()
    }

    /** What the "@a" or "@a/b" token [m] stands for, or null. */
    private fun tokenFound(m: MatchResult, w: World): Found? {
        val a = m.groupValues[1]
        val b = m.groups[2]?.value
        val start = m.range.first
        if (w.all && same(a, ALL)) return null
        // The Chief keeps its role's mention beside the name the owner gave it (CHIEF_ALIAS).
        val bot = w.bots.firstOrNull { same(shortName(it.name), a) } ?: if (same(CHIEF_ALIAS, a)) w.bots.firstOrNull { it.id == CHIEF } else null
        val flat = if (b == null) m.value else "@$a" // the mention without what follows its "/"
        if (bot != null) {
            val job = b?.let { j -> bot.jobs.firstOrNull { same(shortName(it.name), j) } }
            val page = if (job == null && b != null) w.pages.firstOrNull { it.bot == bot.id && it.title.isNotBlank() && same(shortName(it.title), b) } else null
            return if (job != null) Found(Kind.JOB, m.value, start, m.range.last + 1, bot = bot.id, job = job.id)
            else if (page != null) Found(Kind.PAGE, m.value, start, m.range.last + 1, bot = bot.id, page = page.slug)
            else "@$a".let { Found(Kind.BOT, it, start, start + it.length, bot = bot.id) }
        }
        val page = w.pagesInScope.firstOrNull { same(shortName(it.title), a) }
        val tile = if (page == null) w.tiles.firstOrNull { same(shortName(it.title), a) } else null
        val project = if (page == null && tile == null) w.projects.firstOrNull { same(shortName(it.name), a) } else null
        return when {
            page != null -> Found(Kind.PAGE, flat, start, start + flat.length, bot = page.bot, page = page.slug)
            tile != null -> Found(Kind.TILE, flat, start, start + flat.length, tile = tile.id)
            project != null -> Found(Kind.PROJECT, flat, start, start + flat.length, project = project.id)
            else -> w.skills.firstOrNull { same(it, a) }?.let { Found(Kind.SKILL, flat, start, start + flat.length, skill = it) }
        }
    }

    /**
     * The suggestion rows for the text typed up to the cursor, when it ends in a word starting with "@". "@all" first
     * in a group ([World.all]), then bots, then jobs, then pages, then tiles, then projects, then skills, at most [MAX_ROWS]; a name an earlier
     * row took is not offered again, except a page's, offered as "@Bot/Title". After "@Bot/" only that bot's jobs, then its pages.
     * "/" at the very start of a bot's own chat lists its skills to run instead ([Kind.COMMAND]).
     */
    fun suggest(typed: String, w: World): List<Row> {
        fun has(name: String, q: String) = name.lowercase().contains(q.lowercase())
        COMMAND_TYPING.find(typed)?.let { c ->
            return w.commands.filter { has(it, c.groupValues[1]) }.take(MAX_ROWS).map { Row(Kind.COMMAND, "/$it", it, skill = it, about = w.about[it].orEmpty()) }
        }
        val m = TYPING.find(typed) ?: return emptyList()
        val bots = w.bots.filter { shortName(it.name).isNotEmpty() && !(w.all && same(shortName(it.name), ALL)) } // a name of only emoji can't be mentioned
        fun jobRow(bot: Bot, j: Job) = Row(Kind.JOB, "@${shortName(bot.name)}/${shortName(j.name)}", "${bot.name} · ${j.name}", bot = bot.id, job = j.id)
        fun pageRow(p: PageRef, text: String) = Row(Kind.PAGE, text, w.bot(p.bot)?.name?.let { "$it · ${p.title}" } ?: p.title, bot = p.bot, page = p.slug)
        val q = m.groupValues[1]
        val after = m.groups[2]?.value
        val rows = if (after != null) {
            val bot = bots.firstOrNull { same(shortName(it.name), q) }
            bot?.let { b ->
                b.jobs.filter { has(shortName(it.name), after) }.map { jobRow(b, it) } +
                    w.pages.filter { it.bot == b.id && shortName(it.title).isNotEmpty() && has(shortName(it.title), after) }.map { pageRow(it, "@${shortName(b.name)}/${shortName(it.title)}") }
            }.orEmpty()
        } else {
            val taken = bots.map { shortName(it.name).lowercase() }.toMutableSet()
            val all = if (w.all && typed.substring(0, m.range.first).isBlank() && has(ALL, q)) listOf(Row(Kind.ALL, "@$ALL", tr("all: every member at once"))) else emptyList()
            // A page's flat name, or "@Bot/Title" when a bot or an earlier page has it (and its bot can be mentioned).
            val pageRows = w.pagesInScope.filter { has(shortName(it.title), q) }.mapNotNull { p ->
                val short = shortName(p.title)
                if (taken.add(short.lowercase())) pageRow(p, "@$short")
                else shortName(w.bot(p.bot)?.name.orEmpty()).takeIf { it.isNotEmpty() }?.let { pageRow(p, "@$it/$short") }
            }
            val tileRows = w.tiles.filter { has(shortName(it.title), q) && taken.add(shortName(it.title).lowercase()) }
                .map { Row(Kind.TILE, "@${shortName(it.title)}", it.title, tile = it.id) }
            val projectRows = w.projects.filter { has(shortName(it.name), q) && taken.add(shortName(it.name).lowercase()) }
                .map { Row(Kind.PROJECT, "@${shortName(it.name)}", it.name, project = it.id) }
            all + bots.filter { has(shortName(it.name), q) }.map { Row(Kind.BOT, "@${shortName(it.name)}", w.labels[it.id] ?: it.name, bot = it.id) } +
                bots.flatMap { b -> b.jobs.filter { has(shortName(it.name), q) }.map { jobRow(b, it) } } +
                pageRows + tileRows + projectRows +
                w.skills.filter { has(it, q) && it.lowercase() !in taken }.map { Row(Kind.SKILL, "@$it", it, skill = it) }
        }
        return rows.take(MAX_ROWS)
    }

    /** A picked suggestion: the new [text] and [cursor]. [jobsNext]: a bot was picked and its space is new, so a "/"
     *  typed next goes in place of the space and lists the bot's jobs. */
    data class Picked(val text: String, val cursor: Int, val jobsNext: Boolean)

    /**
     * Picking [row] while typing: the "@…" before [cursor] (and the rest of that word) becomes the row's text and a
     * space (unless a space follows already), and the cursor goes after the space. [text] is the whole message. Null
     * when no "@…" is being typed.
     */
    fun pick(text: String, cursor: Int, row: Row): Picked? {
        val at = (if (row.kind == Kind.COMMAND) COMMAND_TYPING else TYPING).find(text.substring(0, cursor))?.range?.first ?: return null
        val end = cursor + (WORD_REST.find(text.substring(cursor))?.value?.length ?: 0)
        val spaced = text.getOrNull(end) == ' '
        return Picked(text.substring(0, at) + row.text + (if (spaced) "" else " ") + text.substring(end),
            at + row.text.length + 1, jobsNext = row.kind == Kind.BOT && !spaced)
    }

    /** What sending a message runs (#237): the skill and its arguments (the rest, trimmed). */
    data class Command(val skill: String, val args: String)

    /** [text] as a command: it starts with "/" and the name of a skill the bot has; null when it is plain text. */
    fun command(text: String, w: World): Command? {
        val m = COMMAND.find(text) ?: return null
        val skill = w.commands.firstOrNull { same(it, m.groupValues[1]) } ?: return null
        return Command(skill, m.groupValues[2].trim())
    }

    /** What the start of a message invokes: a skill it runs ([skill]) or "/btw" ([skill] null). [text], from [start] to
     *  [end], is the part of the message the chip shows, as typed. */
    data class Mark(val skill: String?, val text: String, val start: Int, val end: Int)

    private val BTW = Regex("^\\s*(/btw)(?=\\s|\\z)", RegexOption.IGNORE_CASE) // the owner's quick side question (ADR 063)

    /** The chip the apps draw at the start of the owner's message, or null: the skill sending [text] runs, or "/btw" in a
     *  bot's own chat or the Chief chat (never a group). The message itself stays as typed. */
    fun mark(text: String, w: World): Mark? {
        command(text, w)?.let { c -> return Mark(c.skill, text.substring(0, c.skill.length + 1), 0, c.skill.length + 1) }
        val own = w.chat == CHIEF || w.bots.any { it.id == w.chat && it.id != CHIEF }
        val b = if (own && !w.all) BTW.find(text) else null
        val g = b?.groups?.get(1) ?: return null
        return Mark(null, g.value, g.range.first, g.range.last + 1)
    }
}
