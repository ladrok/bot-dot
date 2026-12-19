package dev.botdot.app.data

import dev.botdot.app.markdown.Block
import dev.botdot.app.markdown.parseBlocks

/**
 * A long reply opened as a document and exported (#348): Word, PDF or Markdown made by the server (POST /api/export).
 * Only from a server whose `features` name `document-export`. Which reply is long is [isDocument].
 */
object DocumentExport {
    const val FEATURE = "document-export"
    /** A reply this long is a document; so is a shorter one with a heading or a table, from [SECTIONED_WORDS]. */
    const val LONG_WORDS = 300
    const val SECTIONED_WORDS = 120

    /** The formats, in the order the sheet lists them: format, label, extension. */
    val FORMATS: List<Triple<String, String, String>> get() = listOf(Triple("docx", tr("Word document"), ".docx"), Triple("pdf", "PDF", ".pdf"), Triple("md", "Markdown", ".md"))

    fun shows(features: Collection<String>?): Boolean = features != null && FEATURE in features

    /** Whether a reply is a document (#348), with "Open as document" under it: the rule the web page shares (test/fixtures/document-cases.json). */
    fun isDocument(text: String): Boolean {
        val n = words(text)
        if (n >= LONG_WORDS) return true
        return n >= SECTIONED_WORDS && parseBlocks(text).any { it is Block.Heading || it is Block.Table }
    }

    /** A document's title from its text: its first heading, else its first line. */
    fun documentTitle(text: String): String = title((parseBlocks(text).firstOrNull { it is Block.Heading } as? Block.Heading)?.text, text)

    /** Save to Google Docs (#351), from a server whose `features` name it. */
    const val GOOGLE_DOCS = "document-google-docs"
    fun savesToGoogleDocs(features: Collection<String>?): Boolean = features != null && GOOGLE_DOCS in features

    /** The Google Docs row (#378), from GET /api/export/google-docs: null until it answers. An older server sends no
     *  `configured`: then it counts as set up. */
    data class GoogleDocsStatus(val configured: Boolean = true, val connected: Boolean = false)
    fun googleDocsLabel(s: GoogleDocsStatus?): String = when {
        s == null -> ""
        !s.configured -> tr("Not set up")
        s.connected -> tr("connected")
        else -> tr("Connect…")
    }
    const val GOOGLE_DOCS_APP = "googledocs"
    val GOOGLE_DOCS_NOT_SET_UP: String get() = tr("Google Docs can't be reached: connected apps aren't set up on this server. Add a Composio key on the Apps page, then try again.")
    val GOOGLE_DOCS_SIGN_IN: String get() = tr("Sign in to Google in the browser, then come back and tap Google Docs again to save.")

    /** Only a Google Doc's own address is opened from the server's answer. */
    fun isGoogleDoc(url: String): Boolean = Regex("^https://docs\\.google\\.com/document/d/[A-Za-z0-9_-]+/edit$").matches(url)

    /** Words: what stands between white space, as the web page counts them. */
    fun words(text: String): Int = text.split(Regex("\\s+")).count { it.isNotEmpty() }

    /** The file's name from the answer's `Content-Disposition` (filename*=UTF-8''…), else "document.<format>". A name
     *  with a folder in it is cut to its last part. */
    fun fileName(disposition: String?, format: String): String {
        val raw = disposition?.let { Regex("filename\\*=UTF-8''([^;]+)").find(it)?.groupValues?.get(1) }
        val name = raw?.let { runCatching { formDecode(it.replace("+", "%2B")) }.getOrNull() }
            ?.substringAfterLast('/')?.substringAfterLast('\\')?.trim()
        return if (name.isNullOrEmpty() || name.startsWith(".")) "document.$format" else name
    }

    /** A document's title: its first heading, else the start of its first line, without Markdown's marks. */
    fun title(firstHeading: String?, text: String): String {
        val plain = { s: String -> s.replace(Regex("[*_`~]"), "").trim() }
        if (firstHeading != null) return plain(firstHeading).ifEmpty { tr("Document") }
        val first = plain(text.lineSequence().firstOrNull { it.isNotBlank() }.orEmpty().replace(Regex("^#+\\s*"), "")).ifEmpty { tr("Document") }
        return if (first.length > 80) first.take(77) + "…" else first
    }
}
