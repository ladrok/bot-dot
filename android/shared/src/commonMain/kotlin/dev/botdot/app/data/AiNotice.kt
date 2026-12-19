package dev.botdot.app.data

/**
 * What a phone says once before the first message goes (App Store guideline 5.1.2(i), #1374): the bots run on Claude by
 * Anthropic, so what is sent to them goes to Anthropic, and in a voice conversation the phone streams what the owner says
 * to ElevenLabs' speech to text (ADR 328, #2455). Accepted once on the device ([Settings.setAiNoticeSeen]); the
 * iPhone shows it once signed in, before any screen, and its share extension before it sends.
 */
object AiNotice {
    val text: String get() =
        tr("Your bots run on Claude by Anthropic. What you send them goes to Anthropic. In a voice conversation, what you say goes to ElevenLabs.")
    val go: String get() = tr("Continue")

    /** Whether the notice shows first: not once it was accepted on this device. */
    @Throws(Exception::class)
    suspend fun asks(settings: Settings): Boolean = !settings.aiNoticeSeenNow()

}
