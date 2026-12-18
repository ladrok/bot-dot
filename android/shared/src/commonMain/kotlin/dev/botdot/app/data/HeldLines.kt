package dev.botdot.app.data

/**
 * One line above a chat's message box about what holds the bots back. [signIn]: it ends in "Sign in", which opens
 * where Claude signs in; [ofHeld] says it is about a connection other than the account default's (#1668), whose
 * sign-in may open elsewhere. A line without "Sign in" changes while the chat is open, so it is read out when it does.
 */
class HeldLine(val text: String, val signIn: Boolean, val ofHeld: Boolean)

/**
 * What the message box says about Claude and the other connections (Android's Composer, #1090, #1668): Claude
 * signed out, or else the account default's usage limit and when its bots carry on; then a line for each other
 * connection that is held; and [changeProvider] while a usage limit holds one. A sign-out wins over the limit's line.
 */
class HeldLines(val lines: List<HeldLine>, val changeProvider: Boolean) {
    companion object {
        /** The line of a signed-out Claude, also what a notification of it says. */
        val signedOutText: String get() = tr("Claude is signed out: bots can't work.")

        /** "Sign in", after a sign-out's words. */
        val signInText: String get() = tr("Sign in")

        /** "Change provider", under a usage limit's line. */
        val changeProviderText: String get() = tr("Change provider")

        /** Nothing holds the bots back. */
        val NONE = HeldLines(emptyList(), false)

        /** The lines of [signedOut], [backAt] and [backAtName] (whose limit it is when not Claude's) and [held] ([ClaudeState]). */
        fun of(signedOut: Boolean, backAt: String?, backAtName: String?, held: List<ClaudeHeld>): HeldLines {
            val lines = mutableListOf<HeldLine>()
            if (signedOut) lines += HeldLine(signedOutText, signIn = true, ofHeld = false)
            else if (backAt != null) lines += HeldLine(
                if (backAtName != null) tr("{name}'s usage limit is reached: its bots carry on at {time}.", "name" to backAtName, "time" to chatClock(backAt))
                else tr("Claude's usage limit is reached: bots carry on at {time}.", "time" to chatClock(backAt)),
                signIn = false, ofHeld = false,
            )
            held.forEach { h ->
                lines += if (h.signedOut) HeldLine(tr("Claude is signed out: bots that use it can't work."), signIn = true, ofHeld = true)
                else HeldLine(
                    if (h.disconnected) h.problem ?: tr("Connect an OpenAI project key or choose another model.")
                    else tr("{name}'s usage limit is reached: its bots carry on at {time}.", "name" to h.name, "time" to chatClock(h.backAt ?: "")),
                    signIn = false, ofHeld = true,
                )
            }
            val limited = backAt != null || held.any { it.backAt != null && !it.signedOut && !it.disconnected }
            return HeldLines(lines, limited)
        }
    }
}
