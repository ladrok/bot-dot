package dev.botdot.app.data

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlin.time.Clock

/**
 * Settings → Computer (#579, ADR 263, ADR 330), for both phones: which parts it shows, from what botdot said. [kind] NONE:
 * no row; FACT: a row that only says [value] (the admin chooses the size, ADR 163); SECTION: a section titled Computer with
 * [value] beside it and, inside, the account's own boat.dev key ([boatKey]), the own PC ([ownPc], with [place] for its own
 * Where), the Where to choose ([where], with [ComputerPlace.options]) and the Size ([size], with [BoatSizes.offered]).
 */
class ComputerSection(
    val kind: Kind,
    val value: String? = null,
    val boatKey: Boolean = false,
    val ownPc: Boolean = false,
    /** Where the account's computer is, as shown: the own PC only where the own PC shows. */
    val place: ComputerPlace? = null,
    val where: ComputerPlace? = null,
    val size: BoatSizes? = null,
) {
    enum class Kind { NONE, FACT, SECTION }

    /** What a move asks first: nothing, whether the bots' files go along (Copy files or Start empty), or only Start empty (an older server). */
    enum class Ask { NONE, FILES, EMPTY }

    companion object {
        /** The section for these [features], Advanced [advanced] and what botdot said; a null part is not there on this server. */
        fun of(features: List<String>?, advanced: Boolean, place: ComputerPlace?, sizes: BoatSizes?, ownPc: OwnPc?, boatKey: BoatKey?): ComputerSection {
            // The own PC (ADR 330) is drawn with Advanced on, as the own boat.dev key is; "own" is a place only where it is shown.
            val pcShown = OwnPcRules.shows(features, advanced) && ownPc != null
            val shown = if (pcShown) place else place?.takeUnless { it.place == "own" }
            // From the real place, not the one shown: with Advanced off an account on the own PC shows no boat.dev size.
            val sizeShown = sizes != null && (place == null || place.place == "boat")
            val keyShown = BoatKey.shows(features, advanced) && boatKey != null
            val value = shown?.let { ComputerPlace.name(it.place) }
            return when {
                // While the account pays with its own key (ADR 263) the owner moves its computer and chooses its size, not the admin.
                keyShown || pcShown -> {
                    val chooses = ComputerPlace.byOwner(features, shown)
                    ComputerSection(Kind.SECTION, value, keyShown, pcShown, shown,
                        // Linked, the own PC's part has its own Where, with the PC among its choices.
                        where = shown?.takeIf { chooses && !it.ownPc },
                        size = sizes?.takeIf { chooses && shown?.place == "boat" })
                }
                BoatSizes.byAdmin(features) ->
                    if (sizeShown) ComputerSection(Kind.FACT, listOfNotNull(tr("Boat PC"), sizes?.sizeName).joinToString(" · ")) else ComputerSection(Kind.NONE)
                sizeShown || (shown != null && !ComputerPlace.byAdmin(features)) ->
                    // Only the admin moves it, on the admin page, on a server that says so (ADR 146): then it is the value alone.
                    ComputerSection(Kind.SECTION, value, place = shown,
                        where = shown?.takeUnless { ComputerPlace.byAdmin(features) },
                        // A new size reaches each machine when it starts next.
                        size = sizes?.takeIf { place == null || place.place == "boat" })
                else -> ComputerSection(Kind.NONE)
            }
        }

        /**
         * What moving from [from] to [to] asks first. The section's Where ([pcWhere] false) asks whether the files go along
         * when a bot it knows has a computer (#556); the own PC's Where asks also while the list loads, and on an older
         * server only offers to start empty on a move to or from the PC.
         */
        fun ask(pcWhere: Boolean, bots: List<Bot>?, features: List<String>?, from: String, to: String): Ask = when {
            !pcWhere -> if (bots.orEmpty().any { it.computer == "linux" || it.computer == "boat" }) Ask.FILES else Ask.NONE
            !OwnPcRules.asksBeforeMove(bots) -> Ask.NONE
            OwnPcRules.canCopy(features, from, to) -> Ask.FILES
            else -> Ask.EMPTY
        }

        /** Whether the question whether the files go along offers Cancel: on a move to or from the own PC. */
        fun cancels(from: String?, to: String) = to == "own" || from == "own"

        /** Whether removing the account's own boat.dev key asks what happens to the machines it made: Keep them or Delete. */
        fun removeKeyAsksMachines(key: BoatKey?) = (key?.machines ?: 0) > 0

        /** What removing the account's own boat.dev key says: where the bots then work, and what it made at boat.dev. */
        fun removeKeyText(key: BoatKey?): String {
            val made = key?.machines ?: 0
            return if (key?.machineKey == true) {
                if (made > 0) trn(made, "Your bots then go on with the admin's key on the Boat PC. It made {n} machine on boat.dev: delete it with its files, or keep it there.",
                    "Your bots then go on with the admin's key on the Boat PC. It made {n} machines on boat.dev: delete them with their files, or keep them there.")
                else tr("Your bots then go on with the admin's key on the Boat PC.")
            } else if (made > 0) trn(made, "Your bots then work on this machine. It made {n} machine on boat.dev: delete it with its files, or keep it there.",
                "Your bots then work on this machine. It made {n} machines on boat.dev: delete them with their files, or keep them there.")
            else tr("Your bots then work on this machine.")
        }
    }
}

/** Settings → Computer at one moment: what botdot said, the line to paste on a PC while one shows, and what the last change said. */
class ComputerState(
    val features: List<String>? = null,
    val settings: AppSettings? = null,
    /** Advanced (ADR 205) as Settings says it now: the own key and the own PC show only with it on. */
    val advanced: Boolean = true,
    val place: ComputerPlace? = null,
    val sizes: BoatSizes? = null,
    val ownPc: OwnPc? = null,
    val boatKey: BoatKey? = null,
    val bots: List<Bot>? = null,
    val line: OwnPcLine? = null,
    /** Counts each change that saved: "Saved" for a moment. */
    val savedAt: Int = 0,
    /** What a change said ("Saved", "Removed"), shown for a moment. */
    val notice: String? = null,
    val error: String? = null,
) {
    val section: ComputerSection get() = ComputerSection.of(features, advanced, place, sizes, ownPc, boatKey)

    /** "Expires in 9:59" for the line shown, from now. */
    fun countdownNow(): String = OwnPcRules.countdown(line, Clock.System.now())

    internal fun copy(
        features: List<String>? = this.features, settings: AppSettings? = this.settings, advanced: Boolean = this.advanced, place: ComputerPlace? = this.place, sizes: BoatSizes? = this.sizes,
        ownPc: OwnPc? = this.ownPc, boatKey: BoatKey? = this.boatKey, bots: List<Bot>? = this.bots, line: OwnPcLine? = this.line,
        savedAt: Int = this.savedAt, notice: String? = this.notice, error: String? = this.error,
    ) = ComputerState(features, settings, advanced, place, sizes, ownPc, boatKey, bots, line, savedAt, notice, error)
}

/**
 * Settings → Computer on the iPhone (#2331), with Android's rules: everything read at once, each change saved as it is made
 * and the section read again after it, the own PC asked again every [OwnPcRules.POLL_MS] while its screen is open.
 */
class ComputerDesk(private val api: Api, private val store: Store) {
    private val _state = MutableStateFlow(ComputerState())
    val state: StateFlow<ComputerState> = _state.asStateFlow()

    private fun set(f: (ComputerState) -> ComputerState) { _state.value = f(_state.value) }
    private fun said(e: Exception, otherwise: String) = set { it.copy(error = e.message ?: otherwise, notice = null) }
    private fun saved(notice: String? = null) = set { it.copy(savedAt = it.savedAt + 1, notice = notice, error = null) }

    private suspend fun attempt(otherwise: String, block: suspend () -> Unit): Boolean = try {
        block(); true
    } catch (e: CancellationException) {
        throw e
    } catch (e: Exception) {
        said(e, otherwise); false
    }

    /** Everything the section shows, at once: over Tailscale one after another would take a round trip each. */
    suspend fun load() {
        coroutineScope {
            launch { runCatching { api.settings() }.onSuccess { s -> set { it.copy(settings = s.settings) } } }
            launch { runCatching { store.bots.refresh() }; set { it.copy(bots = store.bots.value.value) } }
            launch {
                val version = runCatching { api.version() }.getOrNull() ?: return@launch
                val features = version.features
                set { it.copy(features = features) }
                coroutineScope {
                    if (version.boat && "boat-size" in features) launch { runCatching { api.boatSizes() }.onSuccess { b -> set { it.copy(sizes = b) } } }
                    if (ComputerPlace.shows(features, version.boat)) launch { runCatching { api.computerPlace() }.onSuccess { p -> set { it.copy(place = p) } } }
                    if (BoatKey.FEATURE in features) launch { runCatching { api.boatKey() }.onSuccess { k -> set { it.copy(boatKey = k) } } }
                }
                reloadOwnPc()
            }
        }
        // Advanced from what botdot said, only when both reads worked: otherwise what the app holds now. A switch in Settings
        // later comes through [takeAdvanced]. The app-wide value is Settings' to set, not this screen's.
        val now = _state.value
        val on = if (now.features != null && now.settings != null) Advanced.shows(now.features, now.settings) else Advanced.on.value
        set { it.copy(advanced = on) }
    }

    /** Advanced switched in Settings (Advanced.on): the own key and the own PC show or hide at once. */
    fun takeAdvanced(on: Boolean) = set { it.copy(advanced = on) }

    /** The own PC and, while one is linked, where the account's computer is: asked again while the section is open. */
    suspend fun reloadOwnPc() {
        val features = _state.value.features.orEmpty()
        if (OwnPcRules.FEATURE !in features) return
        val pc = runCatching { api.ownPc() }.getOrNull() ?: return
        // The line is done with once the PC linked.
        set { it.copy(ownPc = pc, line = if (pc.linked) null else it.line) }
        if ((pc.linked || _state.value.place?.ownPc == true) && "account-computer" in features) {
            runCatching { api.computerPlace() }.getOrNull()?.let { p -> set { it.copy(place = p) } }
        }
    }

    private suspend fun botsChanged() {
        runCatching { store.bots.refresh() }
        set { it.copy(bots = store.bots.value.value) }
    }

    /** Moves the account's computer to [to], the bots' files along with [copy]. */
    suspend fun move(to: String, copy: Boolean) {
        attempt(tr("Couldn't save")) {
            val p = api.setComputerPlace(to, copy)
            set { it.copy(place = p) }
            saved()
            botsChanged()
            reloadOwnPc()
        }
    }

    suspend fun setSize(size: String) {
        attempt(tr("Couldn't save")) {
            val b = api.setBoatSize(size)
            set { it.copy(sizes = b) }
            saved()
        }
    }

    /** Keeps the account's own boat.dev key once boat.dev checked it; false, with boat.dev's reason, when it refused. */
    suspend fun setBoatKey(key: String): Boolean {
        val ok = attempt(tr("Couldn't save")) {
            api.setBoatKey(key)
            saved(tr("Saved"))
        }
        // Read again either way, as Android does: boat.dev's check may have changed what the key's row says.
        load()
        return ok
    }

    /** Removes it; [machines] "delete" or "keep" what it made at boat.dev, null when it made none. */
    suspend fun removeBoatKey(machines: String?) {
        attempt(tr("Couldn't remove it")) {
            api.removeBoatKey(machines)
            saved(tr("Removed"))
        }
        load()
    }

    /** A new line to paste on the PC, good for ten minutes. */
    suspend fun makeLine() {
        attempt(tr("Couldn't save")) {
            val l = api.ownPcLine()
            set { it.copy(line = l, error = null) }
        }
    }

    /** Removes the PC: its connector stops, and the bots on it move back. */
    suspend fun removeOwnPc() {
        attempt(tr("Couldn't remove it")) {
            api.removeOwnPc()
            set { it.copy(line = null) }
            saved(tr("Removed"))
            botsChanged()
            reloadOwnPc()
        }
    }
}
