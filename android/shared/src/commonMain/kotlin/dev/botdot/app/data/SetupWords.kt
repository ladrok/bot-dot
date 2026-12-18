package dev.botdot.app.data

/**
 * The words of a setup's About step (#670, #800; web: public/company-about.js), for both phones (ADR 242): a
 * question of the server's catalogue in this app's words, the label its answer shows on in the review, and the
 * "I want my <who> to…" groups.
 */
object SetupWords {
    /** A question of the setup's catalogue (lib/company-chief.js CATALOGUE) in this app's words; another as the server wrote it (#805). */
    fun ideaQuestion(c: Company, key: String): String = when (key) {
        "who" -> tr("Who is it for?")
        "today" -> tr("How is it done today?")
        "why" -> tr("Why you?")
        "signal" -> tr("What would show it works in 90 days?")
        "test" -> tr("What can you test this week?")
        "runs" -> tr("What do you run?")
        "care" -> tr("What breaks or needs care?")
        "reach" -> tr("How do the bots reach it?")
        "watch" -> tr("What should be watched?")
        "done" -> tr("What does done look like?")
        "now" -> tr("Where are you now?")
        "blocks" -> tr("What is in the way?")
        "help" -> tr("Where do you want help?")
        "first" -> tr("What first?")
        else -> CompanySetup.questionScreen(c, key)?.question ?: c.card(key)?.question?.ifEmpty { null } ?: key
    }

    /** The line a question's answer shows on in the review. */
    fun ideaLabel(c: Company, key: String): String = when (key) {
        "who" -> tr("Who")
        "today" -> tr("Today")
        "why" -> tr("Why you")
        "signal" -> tr("90 days")
        "test", "first" -> tr("First step")
        "runs" -> tr("Runs")
        "care" -> tr("Needs care")
        "reach" -> tr("Access")
        "watch" -> tr("Watch")
        "done" -> tr("Finish line")
        "now" -> tr("Now")
        "blocks" -> tr("In the way")
        "help" -> tr("Help")
        else -> CompanySetup.questionScreen(c, key)?.label ?: key
    }

    /** A review row's label (#800): botdot's own words for its fields. */
    fun rowLabel(c: Company, key: String): String = when (key) {
        "stories" -> tr("Stories")
        "goal" -> tr("Goal")
        "never" -> tr("Asks before")
        "time" -> tr("Time")
        "deliverBy" -> tr("Delivery")
        else -> key.removePrefix("about:").let { k -> if (c.site) c.card(k)?.let { questionOf(c, it) } ?: k else ideaLabel(c, k) }
    }

    /** A card's question: botdot's own in this app's words; one the Chief wrote, as it wrote it. */
    fun questionOf(c: Company, a: AboutCard): String = when {
        a.key == "today" && c.site -> tr("How do you work today?")
        !c.site && a.key in CompanySetup.questions(c) -> ideaQuestion(c, a.key)
        a.key == "about" -> tr("What is your project about?")
        a.key == "serves" -> tr("Who do you serve?")
        else -> a.question
    }

    /** A group of "I want my <who> to…" in this app's words. */
    fun whoWord(w: String): String = when (w) {
        "users" -> tr("users")
        "customers" -> tr("customers")
        "clients" -> tr("clients")
        "members" -> tr("members")
        "students" -> tr("students")
        "team" -> tr("team")
        "partners" -> tr("partners")
        else -> w
    }

    /** The setup's steps on its bar. */
    fun stepLabel(step: String): String = when (step) {
        "about" -> tr("About")
        "team" -> tr("Team")
        else -> tr("Start")
    }

    /** What "Asks first" may be on a proposed bot's card, with its words. */
    fun asks(): List<Pair<String, String>> = listOf("rules" to tr("Project rules"), "every" to tr("Every action"), "never" to tr("Never"))
}
