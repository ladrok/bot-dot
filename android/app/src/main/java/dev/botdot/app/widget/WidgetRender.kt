package dev.botdot.app.widget

import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.view.View
import android.widget.RemoteViews
import dev.botdot.app.MainActivity
import dev.botdot.app.R
import dev.botdot.app.data.CHIEF_COLOR
import dev.botdot.app.data.ChiefName
import dev.botdot.app.data.FigureDef
import dev.botdot.app.data.tr
import dev.botdot.app.feed.Notifier
import dev.botdot.app.ui.figureBitmap

/**
 * The widget's views, drawn from its [WidgetState]. Plain views, no library: each head is the picture a notification
 * has, drawn from the one figure definition (ADR 003, ADR 169). It is a window: a tap only opens the app.
 */
internal object WidgetRender {
    private const val HEAD_PX = 96
    private val heads = intArrayOf(R.id.widget_head_1, R.id.widget_head_2, R.id.widget_head_3, R.id.widget_head_4, R.id.widget_head_5)

    fun views(context: Context, state: WidgetState?, def: FigureDef?): RemoteViews {
        val v = RemoteViews(context.packageName, R.layout.widget_botdot)
        val dark = context.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK == Configuration.UI_MODE_NIGHT_YES
        val s = state ?: WidgetState(server = "")
        val places = WidgetModel.places(s)
        heads.forEachIndexed { i, id ->
            val place = places.getOrNull(i)
            if (place == null) { v.setViewVisibility(id, View.GONE); return@forEachIndexed }
            v.setViewVisibility(id, View.VISIBLE)
            v.setImageViewBitmap(id, bitmap(place, def, dark))
            v.setContentDescription(id, says(place))
            v.setOnClickPendingIntent(id, opens(context, WidgetModel.opens(place)))
        }
        val chief = places.singleOrNull() as? Place.Chief
        if (chief != null) {
            v.setViewVisibility(R.id.widget_name, View.VISIBLE)
            v.setTextViewText(R.id.widget_name, chief.name ?: ChiefName.role)
            v.setOnClickPendingIntent(R.id.widget_name, opens(context, WidgetModel.opens(chief)))
        } else v.setViewVisibility(R.id.widget_name, View.GONE)
        val line = s.line
        if (line != null) {
            v.setViewVisibility(R.id.widget_line, View.VISIBLE)
            v.setTextViewText(R.id.widget_line, line.text) // text, never markup: a TextView draws it as it is
            v.setOnClickPendingIntent(R.id.widget_line, opens(context, line.chat))
        } else v.setViewVisibility(R.id.widget_line, View.GONE)
        v.setOnClickPendingIntent(R.id.widget_root, opens(context, null))
        return v
    }

    private fun says(p: Place): String = when (p) {
        is Place.Head -> p.head.name ?: if (p.head.bot == null) ChiefName.role else tr("A bot")
        Place.More -> WidgetModel.moreSays()
        is Place.Chief -> p.name ?: ChiefName.role
    }

    private fun bitmap(p: Place, def: FigureDef?, dark: Boolean): Bitmap = when (p) {
        Place.More -> more(dark)
        is Place.Chief -> head(def, CHIEF_COLOR, FigureDef.CHIEF, dark)
        is Place.Head -> if (p.head.bot == null) head(def, CHIEF_COLOR, FigureDef.CHIEF, dark) else head(def, p.head.color, p.head.outfit, dark)
    }

    private fun head(def: FigureDef?, color: String?, outfit: kotlinx.serialization.json.JsonElement?, dark: Boolean): Bitmap =
        def?.let { runCatching { figureBitmap(it, color, outfit, HEAD_PX, dark) }.getOrNull() } ?: dot(color)

    /** Without a definition: a coloured circle, as a notification has. */
    private fun dot(color: String?): Bitmap {
        val c = runCatching { android.graphics.Color.parseColor(color) }.getOrElse { android.graphics.Color.parseColor(CHIEF_COLOR) }
        return Bitmap.createBitmap(HEAD_PX, HEAD_PX, Bitmap.Config.ARGB_8888).also {
            Canvas(it).drawCircle(HEAD_PX / 2f, HEAD_PX / 2f, HEAD_PX / 2f, Paint(Paint.ANTI_ALIAS_FLAG).apply { this.color = c })
        }
    }

    /** The mark for "more": a grey circle with three dots. Never a number. */
    private fun more(dark: Boolean): Bitmap = Bitmap.createBitmap(HEAD_PX, HEAD_PX, Bitmap.Config.ARGB_8888).also {
        val c = Canvas(it)
        val paint = Paint(Paint.ANTI_ALIAS_FLAG)
        paint.color = if (dark) 0xFF3A3A3C.toInt() else 0xFFD1D1D6.toInt()
        c.drawCircle(HEAD_PX / 2f, HEAD_PX / 2f, HEAD_PX / 2f, paint)
        paint.color = if (dark) 0xFFF2F2F4.toInt() else 0xFF1C1C1E.toInt()
        for (i in -1..1) c.drawCircle(HEAD_PX / 2f + i * HEAD_PX / 4f, HEAD_PX / 2f, HEAD_PX / 12f, paint)
    }

    /** Opens the app on [target] (Notifier.EXTRA_OPEN), or as it is when none. */
    private fun opens(context: Context, target: String?): PendingIntent {
        val i = Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        if (target != null) i.putExtra(Notifier.EXTRA_OPEN, target)
        return PendingIntent.getActivity(context, "widget:${target.orEmpty()}".hashCode(), i, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    }
}
