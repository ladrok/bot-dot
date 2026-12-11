package dev.botdot.app.data

import kotlinx.datetime.TimeZone
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.datetime.toLocalDateTime
import kotlin.math.floor
import kotlin.math.roundToInt
import kotlin.time.Instant

/*
 * The Board's rules, for every phone (ADR 242): what the block kit says (like the web page's public/blocks.js), the
 * order the Board's tiles are drawn in, its words, and what a tap on a tile does. The Android app's DashboardScreen
 * and the iPhone's BoardView draw from them; lib/tile-blocks.js fills the blocks in.
 */
object BoardKit {
    /** A time as the owner's clock shows it: "08:00". */
    fun clock(ms: Long): String = Instant.fromEpochMilliseconds(ms).toLocalDateTime(TimeZone.currentSystemDefault()).let {
        "${it.hour.toString().padStart(2, '0')}:${it.minute.toString().padStart(2, '0')}"
    }

    fun num(n: Double): String = ((n * 100).roundToInt() / 100.0).let { if (it == floor(it)) it.toLong().toString() else it.toString() }

    /** "3s ago", "2 min ago", "2 h ago": the age of a value, as the web page says it. */
    fun ageWords(secs: Long): String {
        val s = maxOf(0L, secs)
        return tr("{age} ago", "age" to when { s < 60 -> "${s}s"; s < 3600 -> "${s / 60} min"; else -> "${s / 3600} h" })
    }

    /** When the newest value came, in epoch ms; 0 while none has. */
    fun newestAt(tiles: List<Tile>): Long = tiles.maxOfOrNull { t -> t.at?.let { runCatching { Instant.parse(it).toEpochMilliseconds() }.getOrNull() } ?: 0L } ?: 0L

    private val number = Regex("^[-+−]?[\$€£¥]?\\d[\\d\\s.,:/'%]*[\\p{L}°%]{0,3}$")

    /** A value in words ("Eco until 17:00") rather than a number ("21.5", "−3", "62%", "17:00", "1.2k"): drawn at 20,
     *  so it fits one line, while a number stays big. kitIsWords on the web page says the same. */
    fun isWords(text: String?): Boolean = text.orEmpty().trim().let { it.isNotEmpty() && !number.matches(it) }

    /** The narrowest a block of a row is drawn, in dp: a stat's label, number and change each stay on whole words. */
    const val ROW_MIN = 128f

    /** The gap between the blocks of a row, in dp. */
    const val ROW_GAP = 12f

    /**
     * How many of a row's [count] blocks stand side by side in [width] dp: as many as fit at [ROW_MIN] each, at least
     * one; the rest flow onto the next lines of the same columns. Five stats are two across on a phone, more on a
     * wider screen, all of them in one line only when each still has [ROW_MIN]. The web page's .b-row says the same.
     */
    fun rowColumns(width: Float, count: Int): Int {
        if (count <= 1) return 1
        val fit = ((width + ROW_GAP) / (ROW_MIN + ROW_GAP)).toInt()
        return fit.coerceIn(1, count)
    }

    /** A tile whose face is one number (a value or a kpi): a kpi's head; a small one goes two across on a phone. */
    fun isKpiTile(t: Tile): Boolean = t.kind != "group" && t.look?.face?.singleOrNull()?.type in setOf("value", "kpi")

    /** A switch or a button as it comes (no blocks of its own): a row of a Controls box. */
    fun isControlRow(t: Tile): Boolean = t.kind in setOf("switch", "button") && t.look?.face.orEmpty().isEmpty() && t.size == "small" && !t.wide

    /** Beside a heading: the bots its tiles come from. */
    fun sectionBots(tiles: List<Tile>, bots: List<Bot>): String = tiles.mapNotNull { t -> bots.firstOrNull { it.id == t.bot }?.name }.distinct().joinToString(", ")

    /** Where a heading's tiles' values come from, when that is one for all of them (its end then says how long ago they read); else "". */
    fun sectionSource(tiles: List<Tile>): String = tiles.mapNotNull { it.source }.distinct().singleOrNull() ?: ""

    /** How a number changed: "▲ 0.8 since 08:00", or "" when it doesn't say. */
    fun deltaLine(b: Block, clock: (Long) -> String = ::clock): String {
        val d = b.delta ?: return ""
        val arrow = when (d.dir) { "up" -> "▲"; "down" -> "▼"; else -> "–" }
        val since = b.since?.let { runCatching { Instant.parse(it).toEpochMilliseconds() }.getOrNull() }?.let { " " + tr("since {time}", "time" to clock(it)) } ?: ""
        return "$arrow ${d.text}$since"
    }

    /** How many columns a tile takes in a grid of [cols]: a kpi two across on a phone, the rest one across there. */
    fun span(t: Tile, cols: Int): Int = when {
        t.size == "row" -> cols
        t.size == "wide" || t.size == "big" || t.wide -> minOf(2, cols)
        cols <= 2 && isKpiTile(t) -> 1
        cols <= 2 -> cols
        else -> 1
    }

    /** The columns of the Board at a width in dp: four wide, three on a tablet, two on a phone. */
    fun columns(widthDp: Float): Int = when { widthDp >= 840 -> 4; widthDp >= 600 -> 3; else -> 2 }

    /** Whether blocks have Markdown text in them (a note): a value a bot wrote shows "written by AI" there. */
    fun hasMarkdown(list: List<Block>): Boolean = list.any { (it.type == "text" && it.markdown) || hasMarkdown(it.blocks) }

    fun level(l: String?): String = if (l in setOf("ok", "warn", "err", "info", "plan")) l!! else "info"

    /** A control's value as a number, or as text (a choice's, a colour's); null when it has none. */
    fun numberOf(v: JsonElement?): Double? = (v as? JsonPrimitive)?.takeIf { it !is JsonNull }?.doubleOrNull
    fun textOf(v: JsonElement?): String? = (v as? JsonPrimitive)?.takeIf { it !is JsonNull }?.contentOrNull

    private fun fmt(n: Double): String = ((n * 100).roundToInt() / 100.0).let { if (it == it.toLong().toDouble()) it.toLong().toString() else it.toString() }

    /** What a slider says beside its label at [v]: "40 %", or the number and its unit. */
    fun sliderText(b: Block, v: Double): String = if (b.percent) "${(((v - b.min) / (b.max - b.min)) * 100).roundToInt()} %" else fmt(v) + (b.unit?.let { " $it" } ?: "")

    /** Where a slider let go at [v] lands: on its steps from its min. */
    fun snap(b: Block, v: Double): Double = ((v - b.min) / b.step).roundToInt() * b.step + b.min

    /** Markdown, flattened for a few lines on a tile. */
    fun plain(md: String): String = md.replace("**", "").replace(Regex("(?m)^\\s*[-*#]+\\s+"), "").replace(Regex("\\n\\s*\\n+"), "\n").trim()

    /** A heading's key in [layout]: "h:<heading>". The top and the end of an open group's tiles: "in:<group>", "out:<group>". */
    const val HEADING = "h:"
    const val GROUP_TOP = "in:"
    const val GROUP_END = "out:"

    /** The headings that have a loose tile under them, in the Board's order: the filter offers them. */
    fun headings(d: Dashboard?): List<String> = d?.sections.orEmpty().filter { s -> d?.tiles.orEmpty().any { it.parent == null && it.section == s } }

    /**
     * The Board as a list of keys: each heading's key, its loose tiles' ids, and around an open group's tiles its
     * [GROUP_TOP] and [GROUP_END]. Only the heading [filter] ("" for all of them); [open]: the groups opened.
     */
    fun layout(d: Dashboard?, filter: String, open: Set<String>): List<String> {
        val all = d?.tiles.orEmpty()
        val loose = all.filter { it.parent == null }
        val out = mutableListOf<String>()
        for ((name, ts) in listOf("" to loose.filter { it.section.isEmpty() }) + d?.sections.orEmpty().map { s -> s to loose.filter { it.section == s } }) {
            if (ts.isEmpty() || (filter.isNotEmpty() && name != filter)) continue
            if (name.isNotEmpty()) out += "$HEADING$name"
            for (t in ts) {
                out += t.id
                if (t.kind == "group" && t.id in open) { out += "$GROUP_TOP${t.id}"; out += all.filter { it.parent == t.id }.map { it.id }; out += "$GROUP_END${t.id}" }
            }
        }
        return out
    }

    /** How a tile's face is drawn in a grid of [cols]: "wide" (its axes too), "compact" (a kpi half a phone wide) or "face". */
    fun where(t: Tile, cols: Int): String = when { t.size != "small" || t.wide -> "wide"; cols <= 2 && isKpiTile(t) -> "compact"; else -> "face" }

    /** The line under a tile: that it waits for the owner's OK, what a tap just said ([flash]), or that it couldn't update. */
    fun note(t: Tile, waiting: Boolean, flash: String?): String? =
        if (waiting) tr("Waiting for your OK") else flash ?: if (t.error != null) tr("Couldn't update") else null

    /** How long ago a page tile's page was saved ([Pages.age]), as of now; "" for a tile without that time. */
    fun pageAge(t: Tile): String = t.at?.let { Pages.age(it) }.orEmpty()

    /** What the Board's page must change for tile [id] to be on screen: the heading shown ([filter], "" for all) and the group to open when the tile is inside one; null for a tile there is not. */
    fun reveal(d: Dashboard?, id: String, filter: String): TileReveal? {
        val all = d?.tiles.orEmpty()
        val t = all.firstOrNull { it.id == id } ?: return null
        val top = if (t.parent != null) all.firstOrNull { it.id == t.parent } ?: t else t
        return TileReveal(if (filter.isNotEmpty() && top.section != filter) "" else filter, t.parent)
    }

    /** The question before a tap of a tile that asks first ([BoardTap.Ask]), and its yes. */
    fun askTitle(t: Tile, on: Boolean?): String = when (on) { true -> tr("Turn on “{title}”?", "title" to t.title); false -> tr("Turn off “{title}”?", "title" to t.title); null -> "${t.title}?" }
    fun askYes(on: Boolean?): String = when (on) { true -> tr("Turn on"); false -> tr("Turn off"); null -> "OK" }

    // The colour wheel (a colour block's pop-up): hue around it, red at the right going clockwise, white in the middle.
    // Brightness is a slider of its own. A point is where on the wheel's square, 0..1 across and down.

    /** The colour at a point of the wheel: "#rrggbb". */
    fun wheelHex(x: Double, y: Double): String {
        val dx = x - 0.5; val dy = y - 0.5
        val h = (kotlin.math.atan2(dy, dx) * 180 / kotlin.math.PI + 360) % 360
        val sat = kotlin.math.min(kotlin.math.hypot(dx, dy) * 2, 1.0)
        fun f(n: Int): String {
            val k = (n + h / 60) % 6
            return (255 * (1 - sat * maxOf(0.0, minOf(k, 4 - k, 1.0)))).roundToInt().toString(16).padStart(2, '0')
        }
        return "#" + f(5) + f(3) + f(1)
    }

    /** Where on the wheel a colour is (its mark), 0..1 across and down; null for one that isn't "#rrggbb". */
    fun wheelAt(hex: String?): Pair<Double, Double>? {
        if (hex == null || !Regex("^#[0-9a-fA-F]{6}$").matches(hex)) return null
        val (r, g, b) = listOf(1, 3, 5).map { hex.substring(it, it + 2).toInt(16) / 255.0 }
        val mx = maxOf(r, g, b); val d = mx - minOf(r, g, b)
        var h = 0.0
        if (d > 0) h = when (mx) { r -> ((g - b) / d) % 6; g -> (b - r) / d + 2; else -> (r - g) / d + 4 }
        val hue = ((h * 60 + 360) % 360) * kotlin.math.PI / 180
        val sat = if (mx > 0) d / mx else 0.0
        return (0.5 + kotlin.math.cos(hue) * sat / 2) to (0.5 + kotlin.math.sin(hue) * sat / 2)
    }

    /** A colour block's own pop-up: the block [key] on a tile's face, wherever it is in its rows and columns. */
    fun faceBlock(look: TileLook?, key: String): Block? {
        fun inList(list: List<Block>): Block? { for (b in list) { if (b.key == key) return b; inList(b.blocks)?.let { return it } }; return null }
        return look?.let { inList(it.face) }
    }

    // Drag to move (the Board's layout keys, [layout]: "h:<heading>", tile ids, an open group's "in:<g>" … "out:<g>").

    /** The group the place [i] of [rows] is inside: between an open group's "in:" and "out:"; null when loose. */
    fun groupAt(rows: List<String>, i: Int): String? {
        for (j in i - 1 downTo 0) { val k = rows[j]; if (k.startsWith("out:") || k.startsWith("h:")) return null; if (k.startsWith("in:")) return k.removePrefix("in:") }
        return null
    }

    /** [rows] with [from] moved to where [to] is; null when it can't go there (a group stays out of groups). */
    fun moved(rows: List<String>, from: String, to: String, tiles: List<Tile>): List<String>? {
        val a = rows.indexOf(from); val b = rows.indexOf(to)
        if (a < 0 || b < 0 || a == b) return null
        val next = rows.toMutableList().apply { add(b, removeAt(a)) }
        if (tiles.firstOrNull { it.id == from }?.kind == "group" && groupAt(next, next.indexOf(from)) != null) return null
        return next
    }

    /** Where a tile let go at its place in [rows] is: its heading ("" for none; null inside a group), its group, the tile after it. */
    fun placeOf(rows: List<String>, id: String): TilePlace {
        val i = rows.indexOf(id)
        val parent = groupAt(rows, i)
        val section = if (parent != null) null else (i - 1 downTo 0).map { rows[it] }.firstOrNull { it.startsWith("h:") }?.removePrefix("h:") ?: ""
        // The next tile in the same place (skipping an open group's tiles when it's loose).
        var before: String? = null
        var j = i + 1
        while (j < rows.size) {
            val k = rows[j]
            if (k.startsWith("h:") || (parent != null && k.startsWith("out:"))) break
            if (parent == null && k.startsWith("in:")) { j = rows.indexOf("out:" + k.removePrefix("in:")) + 1; continue }
            if (!k.contains(':')) { before = k; break }
            j++
        }
        return TilePlace(section, parent, before)
    }
}

/** The Board's own words, the same as the web page's (public/app.js). */
object BoardWords {
    val NAME: String get() = tr("Board")
    /** In the list's strip, after the name, while no tile is there to show. */
    val NOTHING: String get() = tr("Nothing on it yet")
    /** The empty page, its first line: what the Board is for. */
    val WHAT_FOR: String get() = tr("Tiles for the things you use most: a light switch, the temperature, a shopping list, a morning summary.")
    /** The iOS app's empty page, its second line, up to the example, until it has Add as Android has (#1355). */
    val TELL: String get() = tr("Nothing is on it yet. Tell the Chief or any bot, for example: ")
    val EXAMPLE: String get() = tr("“Put a shopping list on my board.”")
    /** Add, in the Board's head: a new chat with the Chief, its message box started with [START]. */
    val ADD: String get() = tr("Add")
    /** The same, the empty page's one button. */
    val ADD_TILE: String get() = tr("Add a tile")
    /** What Add starts the Chief's message box with, for the owner to finish, as the web page's (public/board.js). */
    val START: String get() = tr("Put on my Board: ")
    /** Over the switches and buttons of a heading, drawn as rows of one box (#394). */
    val CONTROLS: String get() = tr("Controls")
    /** On a tile whose value a bot or the Chief wrote (#394). */
    val WRITTEN_BY_AI: String get() = tr("written by AI")
}

/**
 * What a tile says for a moment after a tap that asks its bot: "Asked <Bot>", or, when the bot was busy and the
 * server kept the request ([queued]), "<Bot> will do it when it is free". [bot]: its name, or null when it is not known.
 */
fun tileAsked(bot: String?, queued: Boolean): String =
    if (queued) tr("{bot} will do it when it is free", "bot" to (bot ?: tr("Its bot"))) else tr("Asked {bot}", "bot" to (bot ?: tr("its bot")))

/**
 * How often a tile refreshes, in words, for its pop-up (#42), as the web page says it: [Tile.every] as the owner
 * chose it, 0 for only when tapped; null for a tile that reads nothing, or from a server that doesn't say.
 */
fun refreshLine(t: Tile): String? {
    val n = t.every ?: return null
    fun open(every: String) = tr("{every} while the Board is open", "every" to every)
    val now = when {
        n == 0 -> tr("only when tapped")
        n % 86400 == 0 -> open(trn(n / 86400, "every day", "every {n} days"))
        n % 3600 == 0 -> open(trn(n / 3600, "every hour", "every {n} hours"))
        n % 60 == 0 -> open(trn(n / 60, "every minute", "every {n} minutes"))
        else -> open(trn(n, "every second", "every {n} seconds"))
    }
    return tr("Refreshes {when}. Ask the Chief of Staff to change it.", "when" to now)
}

/** The bot a tile belongs to: the one it names. A group has no bot: it takes the one whose tiles are in it. null: the Chief's, or tiles of several bots. */
private fun tileOwner(t: Tile, tiles: List<Tile>): String? = t.bot ?: tiles.filter { it.parent == t.id }.mapNotNull { it.bot }.toSet().singleOrNull().takeIf { t.kind == "group" }

/** A tile's dot colour: its own, else its bot's. A group has no bot: it takes the one whose tiles are in it (the Chief's when they're mixed). */
fun tileColor(t: Tile, tiles: List<Tile>, bots: List<Bot>): String = t.color ?: bots.firstOrNull { it.id == tileOwner(t, tiles) }?.color ?: CHIEF_COLOR

/** The bot that keeps a tile, whose head Home's tile shows ([tileOwner]); null: the Chief keeps it. */
fun tileKeeper(t: Tile, tiles: List<Tile>, bots: List<Bot>): Bot? = bots.firstOrNull { it.id == tileOwner(t, tiles) }

/** Whether a tap on a tile asks "are you sure" first (its confirm, docs/api.md "A tile that asks first"). */
fun tileAsksFirst(confirm: String?, tap: String, on: Boolean?): Boolean = when {
    confirm.isNullOrEmpty() -> false
    tap == "toggle" -> confirm == "always" || confirm == (if (on == true) "on" else "off")
    tap == "act" -> confirm == "always"
    else -> false
}

/** What [BoardKit.reveal] says: the heading to show ([filter]) and the group to open ([open], null for a loose tile). */
data class TileReveal(val filter: String, val open: String?)

/**
 * What a tap on a tile does (its `look.tap`, docs/api.md): open the page it is ([Page]), open or close a group
 * ([Group]), Needs you while it waits for the owner's OK ([Needs]), its pop-up ([Panel]), its bot's chat ([Chat]),
 * nothing ([Quiet]), ask first ([Ask]) or send the tap ([Send]: switched to [Send.on], or run, or read again).
 */
sealed class BoardTap {
    data class Page(val bot: String, val slug: String) : BoardTap()
    data object Group : BoardTap()
    data object Needs : BoardTap()
    data object Panel : BoardTap()
    data class Chat(val bot: String) : BoardTap()
    data object Quiet : BoardTap()
    data class Ask(val on: Boolean?) : BoardTap()
    data class Send(val on: Boolean?) : BoardTap()

    companion object {
        /** A switch or a button does its thing where it stands, on Home as on the Board's page (ADR 283); any other tile is opened on the Board's page. */
        fun actsInPlace(t: Tile): Boolean = t.kind in listOf("switch", "button") && t.look?.tap in listOf("toggle", "act")

        /** A tap on [t]; [waiting]: it waits for the owner's OK; [bots]: the ids of the bots there are; [asked]: its question was answered yes. */
        fun of(t: Tile, waiting: Boolean, bots: Collection<String>, asked: Boolean = false): BoardTap {
            if (t.kind == "page") return t.page?.let { Page(it.bot, it.slug) } ?: Quiet
            val how = t.look?.tap ?: if (t.kind == "group") "group" else "none"
            if (how == "group") return Group
            if (waiting) return Needs
            when (how) {
                "panel" -> return Panel
                "chat" -> return t.bot?.takeIf { it in bots }?.let { Chat(it) } ?: Quiet
                "none" -> return Quiet
            }
            val on = if (how == "toggle") t.look?.dot?.filled != true else null
            return if (!asked && tileAsksFirst(t.confirm, how, on)) Ask(on) else Send(on)
        }
    }
}

/**
 * What a tap on a tile of Home does (ADR 283): a tile that waits for the owner's OK opens Needs you ([Needs]); a switch or a
 * button does its thing where it stands, the Board page's tap ([BoardTap.of]): ask first ([Ask]) or send it ([Send]); any
 * other tile is opened on the Board's page at that tile ([OnBoard]).
 */
sealed class HomeTap {
    data object Needs : HomeTap()
    data class OnBoard(val id: String) : HomeTap()
    data class Ask(val on: Boolean?) : HomeTap()
    data class Send(val on: Boolean?) : HomeTap()
    data object Quiet : HomeTap()

    companion object {
        /** A tap on [t]; [waiting]: it waits for the owner's OK; [bots]: the ids of the bots there are; [asked]: its question was answered yes. */
        fun of(t: Tile, waiting: Boolean, bots: Collection<String>, asked: Boolean = false): HomeTap {
            if (waiting) return Needs
            if (!BoardTap.actsInPlace(t)) return OnBoard(t.id)
            return when (val a = BoardTap.of(t, false, bots, asked)) {
                is BoardTap.Ask -> Ask(a.on)
                is BoardTap.Send -> Send(a.on)
                else -> Quiet
            }
        }
    }
}

/** Where a tile goes on the Board (POST /dashboard/tiles/:id/move): its heading, its group, the tile it goes before. */
data class TilePlace(val section: String?, val parent: String?, val before: String?)
