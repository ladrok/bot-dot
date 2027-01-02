package dev.botdot.app.data

/**
 * What a phone says once before the first message goes (App Store guideline 5.1.2(i), #1374): what the bots work with
 * goes to the provider of the model each one uses (lib/engines.js: Claude Code to Anthropic or a provider connected in its
 * place, Codex to OpenAI or a custom connection, Vibe to Mistral, Antigravity to Google), short decisions to Jev where the
 * server's admin or operator chose it (TypeSafe on OpenRouter, ADR 082), and a voice conversation to ElevenLabs,
 * which hears the owner and reads the replies aloud (ADR 328, #2455). Accepted once on the device
 * ([Settings.setAiNoticeSeen]); the iPhone shows it once signed in, before any screen, and its share extension before it sends.
 */
object AiNotice {
    /**
     * Which notice was accepted. Raise it when [text] names a new recipient or new data: an acceptance covers only what
     * was read, so everyone is asked once more. 2: every provider; the one before it named only Anthropic and ElevenLabs.
     */
    const val VERSION = 2

    val text: String get() =
        tr("Your bots send your messages, files and what they read for you to the provider of the AI model they use: Anthropic for Claude, OpenAI for ChatGPT, Mistral, Google, or another provider you connect to botdot. If Jev is on for your server, some of it also goes to OpenRouter and TypeSafe. In a voice conversation, what you say and the replies also go to ElevenLabs.")
    val go: String get() = tr("Continue")

    /** Whether the notice shows first: not once this [VERSION] was accepted on this device. */
    @Throws(Exception::class)
    suspend fun asks(settings: Settings): Boolean = !settings.aiNoticeSeenNow()

}
