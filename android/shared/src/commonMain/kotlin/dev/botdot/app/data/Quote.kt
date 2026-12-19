package dev.botdot.app.data

/** A readable Markdown suffix, shared with public/quote.js. The label is plain display text, never a route. */
object Quote {
    private const val HEADER = "> ↩ "
    data class Ref(val source: String, val text: String)
    data class Parts(val text: String, val refs: List<Ref>)

    /** The name is shown on an explicit Reply. A quick answer has just its question. */
    fun explicit(run: Run, quote: AnswerQuote.Quote?): Ref? =
        quote?.takeIf { it.runId == run.replyTo }?.let { Ref(run.botName.ifBlank { tr("Reply") }, it.text) }

    /** A reply still on its way or waiting may point at a run with no result yet. */
    fun reply(id: String?, runs: List<Run>): Ref? {
        if (id == null) return null
        val run = runs.firstOrNull { it.id == id } ?: return null
        return Ref(run.botName.ifBlank { tr("Reply") }, run.result.orEmpty().ifBlank { run.prompt.orEmpty().ifBlank { tr("this task") } })
    }

    fun passage(source: String, selection: String): Ref? {
        val name = source.replace(Regex("\\s+"), " ").trim()
        val words = block(selection)
        if (name.isEmpty() || words.isEmpty()) return null
        return Ref(name, words.lines().joinToString("\n") { it.drop(2) })
    }

    /** The owner's words stay first so a command still starts the message. */
    fun message(text: String, refs: List<Ref>): String = buildString {
        append(text)
        refs.forEach { ref ->
            if (isNotEmpty()) append("\n\n")
            append(HEADER).append(ref.source).append('\n').append(block(ref.text))
        }
    }

    /** Leave old messages, ordinary Markdown and incomplete passages alone. */
    fun split(raw: String): Parts {
        if (HEADER !in raw) return Parts(raw, emptyList())
        val parts = raw.split(Regex("\n\n(?=> ↩ )"))
        val refs = mutableListOf<Ref>()
        for (part in parts.asReversed()) {
            val rows = part.split('\n')
            val head = rows.first()
            if (!head.startsWith(HEADER) || head.drop(HEADER.length).isBlank() || rows.size < 2) break
            val lines = rows.drop(1)
            if (lines.any { it != ">" && !it.startsWith("> ") }) break
            refs.add(Ref(head.drop(HEADER.length), lines.joinToString("\n") { it.drop(2) }))
        }
        return Parts(parts.dropLast(refs.size).joinToString("\n\n"), refs.reversed())
    }

    /** The quote of the selected text: "" when there is nothing to quote. */
    fun block(selected: String): String {
        val lines = selected.replace("\r\n", "\n").replace('\r', '\n').replace(' ', ' ').split('\n').map { it.trimEnd() }.toMutableList()
        while (lines.isNotEmpty() && lines.first().isEmpty()) lines.removeAt(0)
        while (lines.isNotEmpty() && lines.last().isEmpty()) lines.removeAt(lines.size - 1)
        // Several blank lines in a row are one.
        val kept = lines.filterIndexed { i, l -> l.isNotEmpty() || lines[i - 1].isNotEmpty() }
        return kept.joinToString("\n") { if (it.isEmpty()) ">" else "> $it" }
    }
}
