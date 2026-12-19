package dev.botdot.app.markdown

import dev.botdot.app.data.trn
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlin.math.floor
import kotlin.math.roundToInt

/** A product of a ```products fence (#685, ADR 113): what the cards draw of it. [off]: how much less than [was], in
 *  whole percent; [was] is kept only with it. */
data class Product(
    val name: String, val url: String, val image: String, val price: String, val was: String, val off: Int,
    val store: String, val rating: Double?, val reviews: Int?, val arrives: String, val why: String,
)

/**
 * Shopping results in a reply (#685, ADR 113): a ```products fence holds a JSON list, the first product is the bot's
 * pick. Read by the rules the web page shares (test/fixtures/products-cases.json; public/products.js): known fields
 * only, cut to their lengths, https addresses only, at most [MAX]; a fence that can't be read stays its code. Android's
 * ui/Products.kt and the iOS app's ProductCardsView draw them.
 */
object Products {
    const val MAX = 10
    private val HTTPS = Regex("""^https://[^\s/?#]+\S*$""")
    private val AMOUNT = Regex("""\d[\d\s.,'  ]*""")
    private val DECIMAL = Regex("""^(.*\d)[.,](\d{1,2})$""")

    // Half up, as Java's Math.round is for the positive numbers rounded here.
    private fun round(x: Double): Double = floor(x + 0.5)

    private fun str(v: JsonElement?, n: Int): String {
        val p = v as? JsonPrimitive ?: return ""
        if (p is JsonNull || (!p.isString && p.booleanOrNull != null)) return ""
        return p.content.replace(Regex("\\s+"), " ").trim().take(n)
    }
    private fun https(v: JsonElement?): String = str(v, 2000).takeIf { HTTPS.matches(it) }.orEmpty()
    /** A number, or a text that is one; anything else is none. */
    private fun num(v: JsonElement?): Double? {
        val p = v as? JsonPrimitive ?: return null
        if (p is JsonNull || (!p.isString && p.booleanOrNull != null)) return null
        return if (p.isString) p.content.trim().takeIf { it.isNotEmpty() }?.toDoubleOrNull() else p.doubleOrNull
    }

    /** A price's number: "€1.299" 1299, "379,99 zł" 379.99, "$1,299.00" 1299; NaN without digits. A separator followed
     *  by one or two digits at the number's end is its decimal point; any other is a thousands separator. */
    fun amount(text: String): Double {
        val m = AMOUNT.find(text) ?: return Double.NaN
        val t = m.value.replace(Regex("[\\s'  ]"), "").trimEnd('.', ',')
        val dec = DECIMAL.matchEntire(t)
        return (if (dec != null) "${dec.groupValues[1].replace(Regex("[.,]"), "")}.${dec.groupValues[2]}" else t.replace(Regex("[.,]"), "")).toDoubleOrNull() ?: Double.NaN
    }

    /** How much less than it was, in whole percent: 15 for €339 that was €399; 0 when it is not less. */
    fun off(price: String, was: String): Int {
        val p = amount(price); val w = amount(was)
        if (!(p > 0) || !(w > p)) return 0
        return round((1 - p / w) * 100).toInt()
    }

    /** The products a fence holds, or null when it can't be drawn. */
    fun parse(text: String): List<Product>? {
        val v = runCatching { Json.parseToJsonElement(text) }.getOrNull() ?: return null
        val items = when (v) { is JsonArray -> v.toList(); is JsonObject -> listOf(v); else -> emptyList() }
        val list = items.mapNotNull { e ->
            val o = e as? JsonObject ?: return@mapNotNull null
            val name = str(o["name"], 120).ifEmpty { return@mapNotNull null }
            val price = str(o["price"], 30); val was = str(o["was"], 30)
            val off = off(price, was)
            val rating = num(o["rating"])?.takeIf { it > 0 && it <= 5 }?.let { round(it * 10) / 10.0 }
            val reviews = num(o["reviews"])?.takeIf { it >= 1 }?.let { floor(it).toInt() }
            Product(name, https(o["url"]), https(o["image"]), price, if (off > 0) was else "", off, str(o["store"], 60), rating, reviews, str(o["arrives"], 60), str(o["why"], 200))
        }.take(MAX)
        return list.ifEmpty { null }
    }

    /** The products of a block a chat draws as cards ([productCardsShown]): a ```products fence that can be read; else null. */
    fun of(b: Block): List<Product>? = (b as? Block.Code)?.takeIf { it.lang == "products" }?.let { parse(it.text) }

    /** A rating as the cards show it: "4.6". */
    fun ratingText(rating: Double): String { val t = (rating * 10).roundToInt(); return "${t / 10}.${t % 10}" }

    /** What a card says under its name after the rating: its reviews, its store and, in a row ([arrives]), its delivery. */
    fun facts(x: Product, arrives: Boolean): List<String> = listOfNotNull(
        x.reviews?.let { trn(it, "{n} review", "{n} reviews") },
        x.store.ifEmpty { null },
        x.arrives.takeIf { arrives && it.isNotEmpty() },
    )
}
