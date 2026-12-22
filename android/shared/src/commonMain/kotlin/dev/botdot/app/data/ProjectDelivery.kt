package dev.botdot.app.data

import kotlinx.datetime.DateTimeUnit
import kotlinx.datetime.LocalDate
import kotlinx.datetime.plus

/**
 * The target delivery date (#792): `deliverBy` is a day as YYYY-MM-DD, "none" for Indefinite, "" while not answered.
 * The presets (#800) are days the app works out from today; the server sees only the day. The day's own words are
 * the platform's (a medium date in the phone's language).
 */
object ProjectDelivery {
    const val NONE = "none"
    val PRESETS = listOf("month", "quarter", "year")

    fun day(deliverBy: String): LocalDate? = runCatching { LocalDate.parse(deliverBy) }.getOrNull()

    /** The day of [preset] from [today]: in one month, in three months, the last day of the year. */
    fun presetDay(preset: String, today: LocalDate): LocalDate = when (preset) {
        "month" -> today.plus(1, DateTimeUnit.MONTH)
        "quarter" -> today.plus(3, DateTimeUnit.MONTH)
        else -> LocalDate(today.year, 12, 31)
    }

    /** The preset [deliverBy] is from [today], or null for another day (shown on Pick a date) or none. */
    fun presetOf(deliverBy: String, today: LocalDate): String? = day(deliverBy)?.let { d -> PRESETS.firstOrNull { presetDay(it, today) == d } }

    fun presetName(preset: String): String = when (preset) {
        "month" -> tr("In 1 month")
        "quarter" -> tr("In 3 months")
        else -> tr("End of year")
    }

    /**
     * The chips under "When should it be delivered?" and on the review's Delivery row: the presets, Pick a date
     * ([DeliveryChip.day] the day picked when it is none of them) and Indefinite.
     */
    fun chips(deliverBy: String, today: LocalDate): List<DeliveryChip> {
        val day = day(deliverBy)
        val preset = presetOf(deliverBy, today)
        val other = day != null && preset == null
        return PRESETS.map { DeliveryChip(it, presetName(it), preset == it) } +
            DeliveryChip(PICK, tr("Pick a date"), other, if (other) day.toString() else null, opens = day?.toString()) +
            DeliveryChip(NONE, tr("Indefinite"), deliverBy == NONE)
    }

    /** `deliverBy` after a tap on chip [key] (not Pick a date, which opens the calendar): a chip on is taken off. */
    fun tapped(deliverBy: String, key: String, today: LocalDate): String = when (key) {
        NONE -> if (deliverBy == NONE) "" else NONE
        else -> if (presetOf(deliverBy, today) == key) "" else presetDay(key, today).toString()
    }

    /** The chip that opens the calendar. */
    const val PICK = "pick"
}

/**
 * One delivery chip: [key] a preset, [ProjectDelivery.PICK] or [ProjectDelivery.NONE]; [day] the day picked on the
 * calendar; [opens], of Pick a date, the day its calendar opens on: the date set, a preset's too, or null for today.
 */
data class DeliveryChip(val key: String, val label: String, val on: Boolean, val day: String? = null, val opens: String? = null)
