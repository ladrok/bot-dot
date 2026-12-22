package dev.botdot.app.ui

import dev.botdot.app.data.locale
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.AllInclusive
import androidx.compose.material.icons.filled.DateRange
import androidx.compose.material3.DatePicker
import androidx.compose.material3.DatePickerDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberDatePickerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import dev.botdot.app.data.DeliveryChip
import dev.botdot.app.data.I18n
import dev.botdot.app.data.ProjectDelivery
import kotlinx.datetime.toJavaLocalDate
import dev.botdot.app.data.tr
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle

/**
 * The target delivery date (#792): `deliverBy` is a day as YYYY-MM-DD, "none" for Indefinite, "" while not answered.
 * Its presets (#800) are the shared [ProjectDelivery]'s.
 */
internal object Delivery {
    const val NONE = ProjectDelivery.NONE
    fun day(deliverBy: String): LocalDate? = ProjectDelivery.day(deliverBy)?.toJavaLocalDate()
    fun dayText(d: LocalDate): String = d.format(DateTimeFormatter.ofLocalizedDate(FormatStyle.MEDIUM).withLocale(I18n.locale))

    /** The review's value, or null while not answered. */
    fun value(deliverBy: String): String? = if (deliverBy == NONE) tr("Indefinite") else day(deliverBy)?.let(::dayText)
}

/**
 * The delivery date's [chips] (#800): the presets, a day picked on the calendar, or Indefinite. [onTap] gets the chip
 * tapped, [onDay] the day picked on the calendar, as YYYY-MM-DD.
 */
@OptIn(ExperimentalLayoutApi::class, ExperimentalMaterial3Api::class)
@Composable
internal fun DeliveryChips(chips: List<DeliveryChip>, onTap: (String) -> Unit, onDay: (String) -> Unit) {
    var picking by remember { mutableStateOf(false) }
    FlowRow(horizontalArrangement = Arrangement.spacedBy(Space.s8), verticalArrangement = Arrangement.spacedBy(Space.s8)) {
        chips.forEach { c ->
            val icon = when (c.key) { ProjectDelivery.PICK -> Icons.Filled.DateRange; ProjectDelivery.NONE -> Icons.Filled.AllInclusive; else -> null }
            CoChip(c.day?.let(Delivery::value) ?: c.label, on = c.on, dashed = false, icon = icon) { if (c.key == ProjectDelivery.PICK) picking = true else onTap(c.key) }
        }
    }
    if (picking) {
        val start = chips.firstNotNullOfOrNull { it.opens }?.let(Delivery::day) ?: LocalDate.now()
        val state = rememberDatePickerState(initialSelectedDateMillis = start.atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli())
        DatePickerDialog(onDismissRequest = { picking = false },
            confirmButton = { TextButton({ state.selectedDateMillis?.let { ms -> onDay(Instant.ofEpochMilli(ms).atZone(ZoneOffset.UTC).toLocalDate().toString()) }; picking = false }) { Text(tr("Save")) } },
            dismissButton = { TextButton({ picking = false }) { Text(tr("Cancel")) } }) { DatePicker(state) }
    }
}
