package dev.botdot.app.data

import kotlinx.coroutines.CancellationException
import kotlinx.serialization.json.JsonElement

/** The versions of an app's page as read for its card's Versions ([site]), or why they could not be read ([failed]). */
class AppVersionsRead(val site: InteractiveView?, val failed: String?)

/**
 * An app on the Board and its page in full screen, for the iPhone (ADR 353, #2347): what Android's AppCard and
 * DocumentViewer do around the frame (the frame itself is [AppData]'s, on the shared [store], so a card and its page in
 * full screen are one app): whether a page in the viewer is held as the app, the words "Change it…" starts the Chief's
 * box with, and the card's menu: Versions, Go back to it, Reset its data and Remove from Board. Each call answers what
 * to say, botdot's refusal in its own words; only a cancel throws.
 */
class AppDesk(private val store: Store, private val api: Api) {
    /** What the apps' frames are handed and save; the feed's `page-data` tells it of another device's save. */
    val data: AppData get() = store.appData

    private val features: List<String>? get() = store.version.value.value?.features

    /** An app's page in the viewer is the same app as its card: not an older version shown, nor the Chief's page, nor a botdot before `app-tiles`. */
    fun holds(botId: String?, site: InteractiveView): Boolean = AppCards.holdsPage(features, botId, site)

    /** Takes a frame of the page under [data]'s care ([AppData.hold]); [rev] is the Board's read of its data's revision, null in the viewer. */
    fun hold(botId: String, slug: String, rev: String?, post: (JsonElement) -> Unit, onHeight: (Int) -> Unit): AppFrame =
        data.hold(botId, slug, rev, post, onHeight)

    /** How high the page's card last was, in points. */
    fun heightOf(botId: String, slug: String): Int = data.heightOf(botId, slug)

    private fun botName(id: String?): String = store.bots.value.value?.firstOrNull { it.id == id }?.name.orEmpty()

    /** "Change it…": the Chief's new chat starts with the page named under its bot. */
    fun changeWords(t: Tile): String = AppCards.changeWords(botName(t.page?.bot ?: t.bot), t.title)

    /** The page of an app's card in the viewer: [version] from Versions' Show, or (null) the one the page shows; null for a tile that is no page. */
    fun opening(t: Tile, version: Int?): DocumentView.Opening? {
        val p = t.page ?: return null
        val o = DocumentView.ofPage(p.bot, p.slug, t.title, botName(p.bot))
        return if (version == null) o else o.copy(src = DocumentView.withQuery(o.src, "version=$version"))
    }

    /** The versions kept of the page, for the card's Versions. */
    @Throws(Exception::class)
    suspend fun versions(botId: String, slug: String): AppVersionsRead = try {
        AppVersionsRead(api.viewFile(Pages.src(botId, slug)).interactive, null)
    } catch (e: CancellationException) {
        throw e
    } catch (e: Exception) {
        AppVersionsRead(null, e.message ?: tr("Couldn't load"))
    }

    /** Version [n] made what the page shows again (Go back to it); what to say after. */
    @Throws(Exception::class)
    suspend fun setVersion(botId: String, slug: String, n: Int): String = said({ tr("Couldn't change it") }) {
        api.setPageVersion(botId, slug, n)
        InteractivePages.shownAgain(n)
    }

    /** Reset its data: erased on botdot, on all the owner's devices, and every frame of the page here handed nothing kept. */
    @Throws(Exception::class)
    suspend fun reset(botId: String, slug: String): String = said({ tr("Couldn't change it") }) {
        val saved = api.resetAppData(botId, slug, data.me)
        data.reset(botId, slug, saved.version)
        tr("The data of the app was reset")
    }

    /** Remove from Board: null once it is off the Board (the screen reads the Board again), else what went wrong. */
    @Throws(Exception::class)
    suspend fun remove(botId: String, slug: String): String? = try {
        api.setPageOnBoard(botId, slug, false)
        null
    } catch (e: CancellationException) {
        throw e
    } catch (e: Exception) {
        e.message ?: tr("Couldn't remove")
    }

    private suspend fun said(failed: () -> String, go: suspend () -> String): String = try {
        go()
    } catch (e: CancellationException) {
        throw e
    } catch (e: Exception) {
        e.message ?: failed()
    }
}
