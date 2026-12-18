package dev.botdot.app.data

import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonPrimitive

/**
 * An interactive page drawn as an app on the Board (ADR 353, #2225 for the web page, #2227 for the phones): what makes
 * a tile one, the limits of what its frame says, and the one message it is handed. The frame is the WebView an
 * interactive page already has ([InteractivePages]); what it saves and how high it is come in as navigations the
 * WebView never loads ([InteractivePages.go]), and [AppData] keeps the rest.
 */
object AppCards {
    /** `features` of a botdot that keeps an app's data and sends `app` on a page tile. */
    const val FEATURE = "app-tiles"

    /** What botdot keeps of an app's data, as JSON written out. */
    const val SAVE_MAX = 256 * 1024

    /** A card is as high as its page says, within these (dp). Until it says, it is [HEIGHT_FIRST]. */
    const val HEIGHT_MIN = 120
    const val HEIGHT_MAX = 720
    const val HEIGHT_FIRST = 280

    /** Of the saves a frame makes within it, the last is sent (ms). */
    const val SAVE_AFTER_MS = 350L

    /** A read that fails is tried again after these (ms), the last one over and over, while the frame is shown. */
    val RETRY_MS = listOf(1000L, 2000L, 4000L, 8000L, 15000L, 30000L)

    fun shows(features: Collection<String>?): Boolean = features != null && FEATURE in features

    /** The address of a page on the sandbox (ADR 072): its host, the account, a signed token and one HTML file. Nothing else is framed. */
    private val FRAME = Regex("""^https?://[A-Za-z0-9.-]+(:\d{1,5})?/[a-z][a-z0-9-]{1,23}/[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/[A-Za-z0-9_@+-][A-Za-z0-9._@+-]{0,99}\.[hH][tT][mM][lL]?$""")
    fun isFrame(url: String?): Boolean = url != null && FRAME.matches(url)

    /** A page tile of an interactive page, on a botdot with `app-tiles` and the sandbox's address: drawn as the page itself. */
    fun isApp(features: Collection<String>?, t: Tile): Boolean =
        shows(features) && t.kind == "page" && t.page?.kind == "interactive" && t.page.bot != Pages.CHIEF && isFrame(t.app?.frame)

    /**
     * An app's page open in the viewer is held as the same app as its card, handed its data and its saves kept: on a botdot
     * with `app-tiles`, a bot's page (not the Chief's), and the version the page shows (an older one shown keeps nothing).
     */
    fun holdsPage(features: Collection<String>?, botId: String?, site: InteractiveView): Boolean =
        shows(features) && !botId.isNullOrEmpty() && botId != Pages.CHIEF && site.shown == site.current

    /** "Change it…" in an app card's menu: the Chief's new chat starts with the page named, under its bot's name when there is one. */
    fun changeWords(botName: String, title: String): String =
        "@" + botName.takeIf { it.isNotEmpty() }?.let { Mentions.shortName(it) + "/" }.orEmpty() + Mentions.shortName(title) + " "

    /** The columns an app's card takes of [cols]: as its size says, but at least two where there are two. */
    fun span(t: Tile, cols: Int): Int = maxOf(BoardKit.span(t, cols), minOf(2, cols))

    fun clamp(height: Double): Int = height.let { kotlin.math.round(it) }.coerceIn(HEIGHT_MIN.toDouble(), HEIGHT_MAX.toDouble()).toInt()

    /** Whether [data] is JSON of a size botdot keeps (bytes, as botdot counts them). */
    fun fits(data: JsonElement): Boolean = data.toString().encodeToByteArray().size <= SAVE_MAX

    /**
     * What the frame is handed: { botdot: "data", data }, the JSON parsed in the page, so that a key named `__proto__`
     * stays a key. Its origin is opaque, so the message names none ('*'); there is one frame.
     */
    fun dataScript(data: JsonElement): String = "window.postMessage({\"botdot\":\"data\",\"data\":JSON.parse(${JsonPrimitive(data.toString())})},'*');"
}
