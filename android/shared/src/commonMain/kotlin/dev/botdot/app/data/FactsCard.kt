package dev.botdot.app.data

import kotlinx.serialization.Serializable

/** The feature of a botdot server that draws and answers the "Remember these" card (docs/api.md, ADR 290). While its features are not known yet: no. */
const val FACTS_CARD = "facts-card"

fun hasFactsCard(features: Collection<String>?): Boolean = features != null && FACTS_CARD in features

/**
 * The facts a get-to-know-me look read from the owner's mail and calendar, on its message (`facts`, ADR 290): [lines] as
 * the look wrote them, and [state] "open" until the owner answers, then "saved" ([kept] the places of the lines they
 * kept, [saved] the notes that made, [already] the lines that were notes before) or "dismissed" (Not now).
 */
@Serializable
data class Facts(
    val lines: List<String> = emptyList(), val state: String = "open",
    val kept: List<Int> = emptyList(), val saved: Int = 0, val already: Int = 0,
)

/** The card, decided once for Android and iOS (docs/api.md, "The Remember these card"). */
object FactsCard {
    /**
     * The facts [m] shows as a card: under the Chief's finished message, from a server that announces the card, until the
     * owner puts it away. None while the reply is written, for any other message and for a card with no line.
     */
    fun card(m: ChiefMessage, features: Collection<String>?): Facts? =
        m.facts?.takeIf { hasFactsCard(features) && m.role == "chief" && !m.pending && it.lines.isNotEmpty() && it.state != "dismissed" }

    /** Whether it still waits for the owner's answer: a state this app does not know is read as waiting. */
    fun open(f: Facts) = f.state != "saved"

    /** The places of the lines the owner did not strike out, which Remember these sends. */
    fun keep(f: Facts, struck: Set<Int>): List<Int> = f.lines.indices.filter { it !in struck }

    /** What the answered card says: how many notes it made, or that the lines were notes already. */
    fun saved(f: Facts): String =
        if (f.saved > 0) trn(f.saved, "Remembered {n} note", "Remembered {n} notes") else tr("These were notes already")
}
