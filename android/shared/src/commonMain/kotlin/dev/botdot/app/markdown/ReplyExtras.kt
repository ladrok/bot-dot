package dev.botdot.app.markdown

import dev.botdot.app.data.Api
import dev.botdot.app.data.parseUri

// What a reply's Markdown adds to its blocks in a chat, for both phones (ADR 242): Copy on code, "Open on web" under a
// diagram, a site's icon before a link, number columns on the right and the searched words marked. Android's
// ui/Markdown.kt and the iOS app's MarkdownView draw them.

/** A chat's address on the web page, which opens it from `#chief/<chatId>`, `#bot/<id>` or `#group/<id>` (public/boot.js). */
fun chatOnWeb(baseUrl: String, kind: String, id: String): String = baseUrl.trimEnd('/') + "/#$kind/" + id

/** The link under a block: the app draws no diagram, so a `mermaid` block is its code with "Open on web" under it,
 *  where the web page draws it (#177). Only in a chat: null for any other block or without [onWeb]. */
fun webLinkUnder(b: Block, onWeb: String?): String? = onWeb?.takeIf { b is Block.Code && b.lang == "mermaid" }

/** What a block's Copy button copies (#285): a code block's text as written, a diagram's block its source; null for
 *  every other block, so an inline `code` has none (test/code-copy-web.test.js on the web page). */
fun copyTextOf(b: Block): String? = (b as? Block.Code)?.text

/** Whether a chat shows site icons: only from a server whose features name `site-icons` (#530). */
fun sitesShown(features: List<String>?): Boolean = features?.contains("site-icons") == true

/** Product cards in the replies of a chat: only from a server whose features name `product-cards` (#685). */
fun productCardsShown(features: List<String>?): Boolean = features?.contains("product-cards") == true

/** The host botdot is asked for a link's icon, or null for one it would refuse (an IP address, a local name): the
 *  web page's linkHost (test/fixtures/site-hosts.json). */
fun siteHostOf(url: String): String? {
    val host = parseUri(url)?.host?.lowercase() ?: return null
    return host.takeIf { it.contains('.') && !NOT_A_SITE.containsMatchIn(it) }
}
private val NOT_A_SITE = Regex("""^[\d.]+$|^\[|\.(local|localhost|lan|internal|home\.arpa)$""")

/** The icon before a run of a reply's text (#530): the host of a web link ("" for the globe, where botdot would refuse
 *  it), null for a run that is no web link (text, a file path, a bot's name). */
fun siteOf(run: InlineRun): String? {
    val link = run.link ?: return null
    if (!link.startsWith("http://", true) && !link.startsWith("https://", true)) return null
    return siteHostOf(link).orEmpty()
}

/** Where botdot keeps a site's icon (/api/favicon), as an API path. */
fun siteIconPath(host: String): String = "/favicon?host=" + Api.enc(host)

private val NUM_CELL = Regex("""^[-+−]?\d[\d\s.,:]*%?$""")

/** Which columns hold only numbers below the header (at least one, blanks allowed): they line up on the right, as on
 *  the web (app.js tableHTML). */
fun numericColumns(rows: List<List<String>>): BooleanArray {
    val cols = rows.maxOfOrNull { it.size } ?: 0
    val body = rows.drop(1)
    return BooleanArray(cols) { c ->
        val cells = body.map { it.getOrElse(c) { "" } }
        cells.any { it.isNotEmpty() } && cells.all { it.isEmpty() || NUM_CELL.matches(it) }
    }
}

/** The words in Home's search box, marked in the chats opened from there: each word, and words it starts. */
object SearchWords {
    /** A searched word in a text: from [start], up to [end] (not included). */
    data class Mark(val start: Int, val end: Int)

    /** The words of [query] that are marked: none for a query shorter than 2, each word of 2 or more letters once. */
    fun of(query: String): List<String> =
        if (query.trim().length < 2) emptyList() else WORD.findAll(query.lowercase()).map { it.value }.filter { it.length > 1 }.distinct().toList()

    // Made once per search, not for every piece of text marked.
    private var last: Pair<List<String>, Regex>? = null

    /** Where [terms] stand in [text]: each word that starts with one of them, whatever its case. */
    fun find(text: String, terms: List<String>): List<Mark> {
        if (terms.isEmpty()) return emptyList()
        val re = last?.takeIf { it.first == terms }?.second
            ?: Regex("(?<![\\p{L}\\p{N}])(?:${terms.joinToString("|") { Regex.escape(it) }})[\\p{L}\\p{N}]*", RegexOption.IGNORE_CASE).also { last = terms to it }
        return re.findAll(text).map { Mark(it.range.first, it.range.last + 1) }.toList()
    }

    private val WORD = Regex("[\\p{L}\\p{N}]+")
}
