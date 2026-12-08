package dev.botdot.app.data

/**
 * A reply as speech (ADR 328, #2092): what a voice conversation reads aloud of a bot's reply, and in which pieces. The
 * rules of `public/speech-text.js` on the web page, in Kotlin, for both phones; both are held to the one table of cases
 * in `test/fixtures/speech-text-cases.json`, so they say the same words in the same pieces.
 *
 * - [speakable]: the words of a reply that are said: no code, Markdown marks, web addresses, tables, `ui` fences or
 *   `[[choices: …]]` / `[[ask: …]]` markers; links keep their words; one line per paragraph, heading or list item, each
 *   ending as a sentence.
 * - [pieces]: the pieces of a speakable text that are complete, and the rest that may still grow.
 * - [Planner]: what to say as a reply's draft grows ([Planner.draft]) and ends ([Planner.end]); [Planner.held] is what of it was not given as a piece yet.
 * - [isInterruption]: whether a partial transcript is the owner speaking over the voice.
 *
 * A piece is a sentence, or a clause of one that is longer than the piece may be: the first piece of a reply at most
 * [FIRST_MAX] characters (it is spoken at once), the later ones at most [LATER_MAX]. A sentence is complete when more
 * text follows it (a draft's last sentence may still grow); the end of the reply completes the last.
 */
object SpeechText {
    const val FIRST_MAX = 90
    const val LATER_MAX = 220
    private const val MIN_CUT = 25 // a piece cut out of a long sentence is not shorter than this, where a clause allows it

    // JavaScript's \s: the regex engines of the phones know fewer white space characters by default.
    private const val WS = """\s   -     　﻿"""

    // Words that end with a full stop without ending a sentence (English and Polish; lower case, no stop).
    private val ABBREVIATIONS = setOf(
        "mr", "mrs", "ms", "dr", "prof", "sr", "jr", "st", "vs", "etc", "inc", "ltd", "fig", "approx", "dept", "cf", "ca", "est", "jan", "feb", "mar", "apr", "jun", "jul", "aug", "sep", "sept", "oct", "nov", "dec",
        "np", "tzn", "tzw", "itd", "itp", "godz", "ul", "pl", "ok", "mgr", "inż", "hab", "tys", "mln", "mld", "wg", "ww", "ws", "im", "św", "ks", "płk", "gen", "por", "kpt", "nr", "tel", "art", "pkt", "ust", "poz", "zob", "red", "wyd", "os", "pn", "wt", "śr", "czw", "sob", "niedz", "ndz", "ang", "pol", "ros", "niem", "fr",
    )

    // ---------- the words that are said ----------

    private val FENCE = Regex("""^[$WS]*(`{3,}|~{3,})""")
    private val FENCE_MARKS = Regex("""^[$WS]*[`~]+""")
    private val MARKER_LINE = Regex("""^[$WS]*\[\[""")
    private val TABLE_ROW = Regex("""^[$WS]*\|""")
    private val TABLE_RULE = Regex("""^[$WS]*:?-{3,}:?[$WS]*(\|[$WS]*:?-{3,}:?[$WS]*)+\|?[$WS]*\z""")
    private val RULE = Regex("""^[$WS]*([-*_])([$WS]*\1){2,}[$WS]*\z""")
    private val HEADING = Regex("""^[$WS]*#{1,6}[$WS]+""")
    private val QUOTE = Regex("""^[$WS]*>+[$WS]?""")
    private val ITEM = Regex("""^[$WS]*(?:[-*+•]|\d+[.)])[$WS]+(?:\[[ xX]][$WS]+)?""")
    private val MARKER = Regex("""\[\[[$WS]*(?:choices|ask|draft)\b[^\]]*]]""", RegexOption.IGNORE_CASE)
    private val MARKER_BEGUN = Regex("""\[\[.*\z""", RegexOption.DOT_MATCHES_ALL)
    private val BREAK = Regex("""<br[$WS]*/?>""", RegexOption.IGNORE_CASE)
    private val TAG = Regex("""</?[a-z][^>]*>""", RegexOption.IGNORE_CASE)
    private val IMAGE = Regex("""!\[([^\]\n]*)]\([^)\n]*\)""")
    private val LINK = Regex("""\[([^\]\n]*)]\([^)\n]*\)""")
    private val REFERENCE = Regex("""\[([^\]\n]*)]\[[^\]\n]*]""")
    private val LINK_BEGUN = Regex("""\[([^\]\n]*)]\([^)\n]*\z""")
    private val LONE_BRACKET = Regex("""\[(?=[^\]]*\z)""")
    private val ADDRESS = Regex("""\b(?:https?://|www\.)[^$WS]+""", RegexOption.IGNORE_CASE)
    private val CODE = Regex("""`+([^`\n]*)`+""")
    private val STARS = Regex("""\*\*+|__+""")
    private val OPENING_MARKS = Regex("""(^|[$WS(])[*_]+(?=[^$WS])""")
    private val CLOSING_MARKS = Regex("""(?<=[^$WS])[*_]+(?=[$WS).,;:!?]|\z)""")
    private val SPACES = Regex("""[$WS]+""")
    private val WORD_CHAR = Regex("""[\p{L}\p{N}]""")
    private val ENDS_IN_WORD = Regex("""[\p{L}\p{N}]\z""")

    /** The words of [text] that are said (see the class), one line per paragraph, heading or list item. */
    fun speakable(text: String?): String {
        val lines = ArrayList<String>()
        var fence: String? = null // a code fence is open: its first run of marks
        for (line in (text ?: "").replace("\r\n", "\n").replace('\r', '\n').split('\n')) {
            val mark = FENCE.find(line)?.groupValues?.get(1)
            val open = fence
            if (open != null) {
                if (mark != null && mark[0] == open[0] && mark.length >= open.length && line.replace(FENCE_MARKS, "").trim().isEmpty()) fence = null
                continue
            }
            if (mark != null) { fence = mark; continue } // a fence of any kind, `ui` too, and one still open, to the end
            lines.add(line)
        }
        val out = ArrayList<String>()
        for (raw in lines) {
            var line = raw
            if (MARKER_LINE.containsMatchIn(line)) continue // a marker line, and the beginning of one
            if (TABLE_ROW.containsMatchIn(line) || TABLE_RULE.containsMatchIn(line)) continue // a table
            if (RULE.containsMatchIn(line)) continue // a rule
            var heading = false
            line = HEADING.replace(line) { heading = true; "" }
            line = QUOTE.replaceFirst(line, "")
            var item = false
            line = ITEM.replace(line) { item = true; "" }
            line = MARKER.replace(line, " ")
            line = MARKER_BEGUN.replace(line, " ") // a marker inside a line, or one begun
            line = BREAK.replace(line, " ")
            line = TAG.replace(line, " ") // tags and autolinks
            line = IMAGE.replace(line) { it.groupValues[1] } // an image: its words
            line = LINK.replace(line) { it.groupValues[1] } // a link: its words
            line = REFERENCE.replace(line) { it.groupValues[1] }
            line = LINK_BEGUN.replace(line) { it.groupValues[1] } // a link still being written
            line = LONE_BRACKET.replaceFirst(line, "") // a lone [
            line = ADDRESS.replace(line, " ") // a web address
            line = CODE.replace(line) { it.groupValues[1] }.replace("`", "")
            line = line.replace("~~", "")
            line = STARS.replace(line, "")
            line = OPENING_MARKS.replace(line) { it.groupValues[1] }
            line = CLOSING_MARKS.replace(line, "")
            line = withoutPictographs(line)
            line = SPACES.replace(line, " ").trim()
            if (line.isEmpty() || !WORD_CHAR.containsMatchIn(line)) continue
            if ((heading || item) && ENDS_IN_WORD.containsMatchIn(line)) line += "."
            out.add(line)
        }
        return out.joinToString("\n")
    }

    // ---------- the pieces ----------

    private val NEXT_LINE = Regex("""\n[$WS]*[^$WS]""")
    private val STOP = Regex("""([.!?…]+)(["'”’)\]»]*)([$WS]+)(?=[^$WS])""")
    private val LAST_WORD = Regex("""([\p{L}\p{N}.'’-]+)\z""")
    private val LEADING_MARKS = Regex("""^[-'’]+""")
    private val UPPER = Regex("""^\p{Lu}\z""")
    private val INITIALS = Regex("""^(\p{L}\.)+\p{L}\z""")
    private val LOWER = Regex("""^\p{Ll}""")
    private val CLAUSE = Regex("""[,;:](?=[$WS])|[$WS][–—-](?=[$WS])""")
    private val LEADING_SPACE = Regex("""^[$WS]+""")

    // Where the first complete sentence of `s` ends (the index after its stop and closing marks), or -1 while it may still
    // go on: a stop counts once more text follows it; `final` makes the end of the text one.
    private fun boundary(s: String, final: Boolean): Int {
        val nl = NEXT_LINE.find(s)?.range?.first ?: -1
        for (m in STOP.findAll(s)) {
            if (nl >= 0 && m.range.first > nl) break
            val stops = m.groupValues[1]
            val end = m.range.first + stops.length + m.groupValues[2].length
            if ('!' in stops || '?' in stops || stops == "…") return end
            // A single stop: not after an abbreviation or an initial, and not before a lower case letter ("etc. and", "godz. dziesiąta").
            val word = LAST_WORD.find(s.substring(0, m.range.first))?.groupValues?.get(1) ?: ""
            val bare = LEADING_MARKS.replace(word, "").lowercase()
            val next = s.getOrNull(m.range.last + 1)?.toString() ?: ""
            if (bare in ABBREVIATIONS || UPPER.containsMatchIn(word) || INITIALS.containsMatchIn(word) || LOWER.containsMatchIn(next)) continue
            return end
        }
        if (nl >= 0) return nl
        return if (final && s.trim().isNotEmpty()) s.length else -1
    }

    // `s` cut at the last clause (after a comma, semicolon or colon, or at a dash) or else the last space within `limit`
    // characters; the index after the piece, with its mark.
    private fun cutAt(s: String, limit: Int): Int {
        val win = s.take(limit + 1)
        var at = -1
        for (m in CLAUSE.findAll(win)) {
            val end = m.range.last + 1
            if (end <= limit && end >= MIN_CUT) at = end
        }
        if (at < 0) {
            val space = win.lastIndexOf(' ')
            at = if (space >= MIN_CUT) space else limit
        }
        return at
    }

    /** The length of [s] in characters as a person counts them (a pair of surrogates is one). */
    private fun length(s: String): Int = s.length - s.indices.count { it > 0 && s[it].isLowSurrogate() && s[it - 1].isHighSurrogate() }

    // A complete sentence as its pieces: whole when it fits the first limit, else cut at clauses.
    private fun split(sentence: String, limit: Int): List<String> {
        val out = ArrayList<String>()
        var s = sentence.trim()
        var max = limit
        while (length(s) > max) {
            val at = cutAt(s, max)
            out.add(s.substring(0, at).trim())
            s = s.substring(at).trim()
            max = LATER_MAX
        }
        if (s.isNotEmpty()) out.add(s)
        return out
    }

    /** The complete [pieces] of a speakable text, and the [rest] that may still grow. */
    data class Pieces(val pieces: List<String>, val rest: String)

    /**
     * The complete pieces of a speakable text, and the rest that may still grow. [lead]: the first piece is the reply's
     * first (at most [FIRST_MAX] characters). [final]: the text is whole, so its last words are a piece too.
     */
    fun pieces(text: String?, lead: Boolean = false, final: Boolean = false): Pieces {
        val out = ArrayList<String>()
        var s = text ?: ""
        while (true) {
            s = LEADING_SPACE.replace(s, "")
            if (s.isEmpty()) break
            val limit = if (out.isEmpty() && lead) FIRST_MAX else LATER_MAX
            val end = boundary(s, final)
            if (end >= 0) { out.addAll(split(s.substring(0, end), limit)); s = s.substring(end); continue }
            if (length(s) > limit) { val at = cutAt(s, limit); out.add(s.substring(0, at).trim()); s = s.substring(at); continue } // no stop yet, and long enough to be said
            break
        }
        return Pieces(out.filter { it.isNotEmpty() }, s.trim())
    }

    /**
     * What to say as a reply's draft grows. A draft is the whole text of the message being written since its last tool
     * call (ADR 042), so the planner counts the pieces it has given: a longer draft gives the new ones, a shorter one (a
     * held line comes back) none, and a cleared one ("") starts the next message's text again from its first piece.
     * [end] gives what is left of the reply the run ended with. Each piece is given once.
     */
    class Planner {
        private var said = 0 // pieces of the text being written that were given
        private var lead = true // the next first piece is the reply's first
        private var dropping = false // the owner spoke over it: the rest of the message being written is not said
        private var last: Triple<String, Boolean, Boolean>? = null // the text taken last (clean, lead, final), to say what of it has not been given

        private fun take(text: String, final: Boolean): List<String> {
            val clean = speakable(text)
            last = if (clean.isEmpty()) null else Triple(clean, lead, final)
            if (clean.isEmpty()) {
                if (!final && (said > 0 || dropping)) { lead = false; said = 0; dropping = false } // cleared: what follows is a new message
                return emptyList()
            }
            val all = pieces(clean, lead = lead, final = final).pieces
            val fresh = all.drop(said)
            said = maxOf(said, all.size)
            return if (dropping) emptyList() else fresh
        }

        /** The pieces that are new in the draft [text] of the message being written. */
        fun draft(text: String): List<String> = take(text, false)

        /** What is left of [reply], the whole text the run ended with. */
        fun end(reply: String): List<String> = take(reply, true)

        /** The owner spoke over it: the rest of the message being written is not said. */
        fun drop() { dropping = true }

        /** The words of the message being written that were not given as pieces yet (a sentence that may still grow, held back); none once the owner spoke over it. */
        fun held(): String {
            if (dropping) return ""
            val (clean, lead, final) = last ?: return ""
            val got = pieces(clean, lead = lead, final = final)
            return (got.pieces.drop(said) + got.rest).filter { it.isNotEmpty() }.joinToString(" ")
        }
    }

    // ---------- speaking over the voice ----------

    private val LETTERS = Regex("""\p{L}+""")
    private fun words(t: String?): List<String> = LETTERS.findAll((t ?: "").lowercase()).map { it.value }.toList()

    /**
     * A partial transcript [heard] of at least 3 letters that are not words of what is being said ([saying]) is the owner
     * speaking, not the voice heard again through their microphone.
     */
    fun isInterruption(heard: String?, saying: String?): Boolean {
        val known = words(saying).toSet()
        return words(heard).filter { it !in known }.joinToString("").length >= 3
    }

    // ---------- emoji ----------

    // Unicode's Extended_Pictographic (emoji data 15), as JavaScript's \p{Extended_Pictographic} knows it: the regex engines
    // of the phones have no such property. With the variation selector and the joiner that make an emoji of several.
    private val PICTOGRAPHS = intArrayOf(
        0xA9, 0xA9, 0xAE, 0xAE, 0x203C, 0x203C, 0x2049, 0x2049, 0x2122, 0x2122, 0x2139, 0x2139, 0x2194, 0x2199, 0x21A9, 0x21AA,
        0x231A, 0x231B, 0x2328, 0x2328, 0x2388, 0x2388, 0x23CF, 0x23CF, 0x23E9, 0x23F3, 0x23F8, 0x23FA, 0x24C2, 0x24C2,
        0x25AA, 0x25AB, 0x25B6, 0x25B6, 0x25C0, 0x25C0, 0x25FB, 0x25FE, 0x2600, 0x2605, 0x2607, 0x2612, 0x2614, 0x2685,
        0x2690, 0x2705, 0x2708, 0x2712, 0x2714, 0x2714, 0x2716, 0x2716, 0x271D, 0x271D, 0x2721, 0x2721, 0x2728, 0x2728,
        0x2733, 0x2734, 0x2744, 0x2744, 0x2747, 0x2747, 0x274C, 0x274C, 0x274E, 0x274E, 0x2753, 0x2755, 0x2757, 0x2757,
        0x2763, 0x2767, 0x2795, 0x2797, 0x27A1, 0x27A1, 0x27B0, 0x27B0, 0x27BF, 0x27BF, 0x2934, 0x2935, 0x2B05, 0x2B07,
        0x2B1B, 0x2B1C, 0x2B50, 0x2B50, 0x2B55, 0x2B55, 0x3030, 0x3030, 0x303D, 0x303D, 0x3297, 0x3297, 0x3299, 0x3299,
        0x1F000, 0x1F0FF, 0x1F10D, 0x1F10F, 0x1F12F, 0x1F12F, 0x1F16C, 0x1F171, 0x1F17E, 0x1F17F, 0x1F18E, 0x1F18E,
        0x1F191, 0x1F19A, 0x1F1AD, 0x1F1E5, 0x1F201, 0x1F20F, 0x1F21A, 0x1F21A, 0x1F22F, 0x1F22F, 0x1F232, 0x1F23A,
        0x1F23C, 0x1F23F, 0x1F249, 0x1F3FA, 0x1F400, 0x1F53D, 0x1F546, 0x1F64F, 0x1F680, 0x1F6FF, 0x1F774, 0x1F77F,
        0x1F7D5, 0x1F7FF, 0x1F80C, 0x1F80F, 0x1F848, 0x1F84F, 0x1F85A, 0x1F85F, 0x1F888, 0x1F88F, 0x1F8AE, 0x1F8FF,
        0x1F90C, 0x1F93A, 0x1F93C, 0x1F945, 0x1F947, 0x1FAFF, 0x1FC00, 0x1FFFD,
    )

    private fun isPictograph(cp: Int): Boolean {
        if (cp == 0xFE0F || cp == 0x200D) return true
        var i = 0
        while (i < PICTOGRAPHS.size) { if (cp >= PICTOGRAPHS[i] && cp <= PICTOGRAPHS[i + 1]) return true; i += 2 }
        return false
    }

    private fun withoutPictographs(s: String): String {
        if (s.all { it.code < 0xA9 }) return s
        val sb = StringBuilder(s.length)
        var i = 0
        while (i < s.length) {
            val c = s[i]
            val pair = c.isHighSurrogate() && i + 1 < s.length && s[i + 1].isLowSurrogate()
            val cp = if (pair) 0x10000 + ((c.code - 0xD800) shl 10) + (s[i + 1].code - 0xDC00) else c.code
            if (!isPictograph(cp)) { sb.append(c); if (pair) sb.append(s[i + 1]) }
            i += if (pair) 2 else 1
        }
        return sb.toString()
    }
}
