package dev.botdot.app.data

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch

/**
 * Shared rooms as this app holds them (ADR 060, #318): whether the front door has them on for this account, the
 * account it is signed in as, the rooms and the invitations, kept up to date from the front door's live events while
 * the app is in front ([inFront]). The room screens read the same events ([events]) for their messages.
 */
class RoomsHub(private val scope: CoroutineScope, private val api: StateFlow<Api?>, features: StateFlow<VersionInfo?>, inFront: StateFlow<Boolean>) {
    /** The room's chat on screen ([id]) and where its "New" line goes ([line]: its firstUnread when it opened); [placed]: the line was set from the list. */
    data class OpenRoom(val id: String, val line: String? = null, val placed: Boolean = false)
    private val _on = MutableStateFlow(false)
    /** The front door says Rooms are on for this account. */
    val on: StateFlow<Boolean> = _on.asStateFlow()
    private val _account = MutableStateFlow<String?>(null)
    /** The account this app is signed in as, as the front door says; null until it does. */
    val account: StateFlow<String?> = _account.asStateFlow()
    private val _links = MutableStateFlow(false)
    /** The front door makes invite links for rooms (ADR 068). */
    val links: StateFlow<Boolean> = _links.asStateFlow()
    private val _unread = MutableStateFlow(false)
    /** The front door keeps what was read in each room (#2292): the apps draw it and tell it what was read. */
    val unread: StateFlow<Boolean> = _unread.asStateFlow()
    private val _open = MutableStateFlow<OpenRoom?>(null)
    /** The room whose chat is on screen, with its "New" line; null for none. */
    val open: StateFlow<OpenRoom?> = _open.asStateFlow()
    private val reading = mutableSetOf<String>()
    private var readsTaken = 0 // by the front door, so a list asked for before one is told from one after
    private val _members = MutableStateFlow(false)
    /** The room's maker takes a person out (ADR 365). */
    val members: StateFlow<Boolean> = _members.asStateFlow()
    private val _list = MutableStateFlow<RoomsAnswer?>(null)
    /** The rooms and the invitations; null until read. */
    val list: StateFlow<RoomsAnswer?> = _list.asStateFlow()
    private val _events = MutableSharedFlow<FeedEvent>(extraBufferCapacity = 64)
    /** The front door's room events as they come, and a `reset` after the stream came back. */
    val events: SharedFlow<FeedEvent> = _events

    init {
        // Asked again for each server, and when its features change (an update may turn Rooms on).
        scope.launch {
            combine(api, features.map { it?.features?.contains("accounts") == true }.distinctUntilChanged()) { a, accounts -> a to accounts }.collectLatest { (a, accounts) ->
                _on.value = false
                _links.value = false
                _unread.value = false
                _members.value = false
                _account.value = null
                _list.value = null
                if (a == null || !accounts) return@collectLatest
                val session = runCatching { a.frontDoorSession() }.getOrNull()
                _account.value = Rooms.account(session)
                _on.value = Rooms.on(listOf("accounts"), session)
                _links.value = _on.value && Rooms.links(session)
                _unread.value = _on.value && Rooms.unread(session)
                _members.value = _on.value && Rooms.members(session)
                if (_on.value) refresh()
            }
        }
        // The live events, while the app is in front and Rooms are on: tried again a little later when they drop.
        scope.launch {
            combine(api, on, inFront) { a, isOn, front -> a.takeIf { isOn && front } }.collectLatest { a ->
                if (a == null) return@collectLatest
                var first = true
                while (true) {
                    try {
                        a.roomEvents().collect { ev -> apply(ev); _events.emit(ev) }
                    } catch (e: CancellationException) {
                        throw e
                    } catch (_: Exception) {
                    }
                    delay(if (first) 2_000 else 10_000)
                    first = false
                    refresh() // what happened meanwhile
                    _events.emit(FeedEvent(null, "reset", kotlinx.serialization.json.JsonObject(emptyMap())))
                }
            }
        }
        following(inFront)
    }

    /**
     * The room on screen while the app is in front: its "New" line is placed from what the list says first, then the
     * front door is told it was read, up to its last message, here and so in the account's other apps.
     */
    private fun following(inFront: StateFlow<Boolean>) = scope.launch {
        combine(_list, _open, _unread, inFront) { list, open, on, front -> Triple(list, open, on to front) }.collect { (list, open, flags) ->
            val (on, front) = flags
            val r = list?.rooms?.firstOrNull { it.id == open?.id } ?: return@collect
            // Placed once when it opens; and what came while the app was behind another gets the line too.
            if (open != null && (!open.placed || (!front && open.line == null && r.unread > 0))) _open.value = open.copy(line = r.firstUnread.takeIf { on }, placed = true)
            if (on && front && r.unread > 0) scope.launch { read(r.id) } // a slow answer holds up no other room
        }
    }

    private suspend fun read(id: String) {
        val a = api.value ?: return
        // As the list is now: a change seen before an earlier read took it may still be on its way here.
        val r = _list.value?.rooms?.firstOrNull { it.id == id }?.takeIf { it.unread > 0 } ?: return
        if (!reading.add(r.id)) return
        took(r.copy(unread = 0, firstUnread = null))
        try {
            val answer = runCatching { a.readRoom(r.id, r.last?.id) }
            answer.onSuccess { readsTaken++; took(it) }
            if (answer.isFailure) {
                // Not reached: its count comes back a little later, and the room is read again if it is still open.
                delay(5_000)
                reading.remove(r.id)
                _list.value?.rooms?.firstOrNull { it.id == r.id }?.takeIf { it.unread == 0 }?.let { took(it.copy(unread = r.unread, firstUnread = r.firstUnread)) }
            }
        } finally {
            reading.remove(r.id)
        }
    }

    /** Whether the "New" line of the open room [id] goes above a message not among [held]: the chat reads further back, once. */
    fun lineBeyond(id: String, held: List<RoomMessage>): Boolean = _open.value?.takeIf { it.id == id }?.line?.let { l -> held.none { it.id == l } } == true

    /** A room's chat came on screen ([closed]: it went). */
    fun opened(id: String) { if (_open.value?.id != id) _open.value = OpenRoom(id) }
    fun closed(id: String) { if (_open.value?.id == id) _open.value = null }

    /**
     * Reads the rooms and invitations again. A list on its way while a room was read may still count what was read, and
     * would bring the count back and have the open room read a second time (#2536): it is asked for again instead.
     */
    suspend fun refresh() {
        val a = api.value ?: return
        if (!_on.value) return
        while (true) {
            val before = readsTaken
            val list = runCatching { a.rooms() }.getOrNull() ?: return
            if (readsTaken == before) { _list.value = list; return }
        }
    }

    /** A room as an answer gave it: in the list, in its place, or first when new. */
    fun took(room: Room) { _list.value = _list.value?.let { Rooms.withRoom(it, room) } ?: RoomsAnswer(listOf(room)) }

    /** A room this account is no longer in, and no invitation to it either. */
    fun gone(id: String) { _list.value = _list.value?.let { Rooms.withoutRoom(it, id) } }

    private fun apply(ev: FeedEvent) { _list.value = Rooms.applied(_list.value ?: return, ev) }
}
