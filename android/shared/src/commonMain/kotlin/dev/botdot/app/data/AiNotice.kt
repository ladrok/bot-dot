package dev.botdot.app.data

/**
 * What a phone says once before the first message goes (App Store guideline 5.1.2(i), #1374): what the bots work with
 * goes to the provider of the model each one uses (lib/engines.js: Claude Code to Anthropic or a provider connected in its
 * place, Codex to OpenAI or a custom connection, Vibe to Mistral, Antigravity to Google), background work to
 * the provider of another model of the account where that differs (who answers in a group and its notes: the background
 * model, ADR 357; the memory review: its own model, reviewLlm in lib/bots.js), short decisions to Jev where the server's admin or operator chose it (TypeSafe on
 * OpenRouter, ADR 082), what is read or done in an app connected through Composio, also by a job or by botdot's own timed
 * reads (lib/connectors.js, lib/app-signals.js), and a voice conversation to ElevenLabs,
 * which hears the owner and reads the replies aloud (ADR 328, #2455). Accepted once on the device
 * ([Settings.setAiNoticeSeen]); the iPhone shows it once signed in, before any screen, and its share extension before it sends.
 * Android shows it once signed in too, and again before what would go to a bot ([AiConsent]); the web page and the desktop
 * app have their own copy (public/ai-notice.js, held to this one by test/ai-notice-web.test.js).
 */
object AiNotice {
    /**
     * Which notice was accepted. Raise it when [text] names a new recipient or new data: an acceptance covers only what
     * was read, so everyone is asked once more. 2: every provider; the one before it named only Anthropic and ElevenLabs.
     */
    const val VERSION = 2

    val text: String get() =
        tr("Your bots send your messages, files and what they read for you to the provider of the AI model they use: Anthropic for Claude, OpenAI for ChatGPT, Mistral, Google, or another provider you connect to botdot. Background work, such as deciding who answers in a group or reviewing a bot's memory, can go to the provider of another model of your account. If Jev is on for your server, some of it also goes to OpenRouter and TypeSafe. What a bot reads or does in an app you connect through Composio goes through Composio, also in scheduled jobs and when your server checks the app by itself. In a voice conversation, what you say and the replies also go to ElevenLabs.")
    val go: String get() = tr("Continue")

    /** Whether the notice shows first: not once this [VERSION] was accepted on this device. */
    @Throws(Exception::class)
    suspend fun asks(settings: Settings): Boolean = !settings.aiNoticeSeenNow()

    val refused: String get() = tr("Tap Continue on the notice in botdot first.")
    /** Whether a request failed only because the notice is not accepted yet: it can go once it is. */
    fun isRefusal(e: Throwable?): Boolean = e is ApiException && e.status == 0 && e.message == refused

    /**
     * The requests that bring a bot nothing of the owner's: what an app sends by itself, settings, sign-ins, how things are
     * laid out, each with its whole address. Every other one that is not a GET or a DELETE waits for the notice: also /settings
     * itself and a bot's own, which carry the instructions written there, and a saved login, whose name and username the
     * bots see. The same list as QUIET of public/ai-notice.js.
     */
    private val QUIET = listOf(
        Regex("""^/(presence|read|push|whats-new|setup|proxies|storage|backups|export|connectors|groups|cron|voice/key|voice/voices)(/|$)"""),
        Regex("""^/settings/"""),
        Regex("""^/vault/bitwarden/"""),
        Regex("""^/dashboard/(layout|refresh|live)$"""),
        Regex("""^/dashboard/tiles/[^/]+/(move|size)$"""),
        Regex("""^/bots/[^/]+/computer(/desktop|/move|/stop)?$"""),
        Regex("""^/computer/"""),
        Regex("""^/company/(layout|chief-chat|dispatch/stop)$"""),
        Regex("""^/(runs|group-chats|chief/chats)/[^/]+/(stop|stop-here|dismiss|choices-dismissed)$"""),
        Regex("""^/chief/chats/[^/]+/messages/\d+/(rating|choices-dismissed)$"""),
        Regex("""^/bots/[^/]+/pages/[^/]+/(data|board|versions/\d+)$"""),
        Regex("""^/bots/[^/]+/file-comments/discard$"""),
    )
    private val ROOM_MESSAGE = Regex("""^/front-door/rooms/[^/]+/messages$""")

    /** Whether a request ([address] on the botdot server, "/api/…" or "/front-door/…") takes something to the bots. */
    fun sends(method: String, address: String): Boolean {
        if (method.uppercase() in setOf("GET", "HEAD", "DELETE")) return false
        val path = address.substringBefore('?')
        if (path.startsWith("/api/")) return QUIET.none { it.containsMatchIn(path.removePrefix("/api")) }
        return ROOM_MESSAGE.matches(path)
    }
}
