package dev.botdot.app.data

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/** What Send says while a picked file is still on its way up: the message would go without it. */
val STILL_UPLOADING: String get() = tr("Wait a moment: the files are still uploading.")

/**
 * The files picked for a chat's next message, uploaded, and how many are still coming. Kept with the chat's words in its
 * [Outbox], so a file that is up after the owner went to another chat is in the box of the one it was picked for. (Android's
 * message box keeps its files itself.)
 */
class BoxFiles {
    internal data class Held(val files: List<Attachment> = emptyList(), val coming: Int = 0)
    private val held = MutableStateFlow(Held())
    /** Changes with each file that comes, is taken off or goes with a message. */
    internal val changes: StateFlow<Held> = held.asStateFlow()

    var files: List<Attachment>
        get() = held.value.files
        internal set(v) { held.update { it.copy(files = v) } }
    val uploading: Boolean get() = held.value.coming > 0

    internal fun begin() = held.update { it.copy(coming = it.coming + 1) }
    /** One that was coming is here ([file]), or won't come (null). The list is read as it is now, not as it was when the upload began. */
    internal fun end(file: Attachment?) = held.update { Held(it.files + listOfNotNull(file), it.coming - 1) }
}

/**
 * A file the owner picked in the iPhone's message box, from the moment it was picked: the box is uploading while the phone
 * still fetches it (a photo in iCloud) and while it goes up, and it lands in [box], the one it was picked for, whichever
 * chat is open by then. It ends once, with [attach] or [failed].
 */
class FilePick internal constructor(
    private val scope: CoroutineScope,
    private val box: BoxFiles,
    private val say: (String) -> Unit,
    /** The chat draws its box again. */
    private val changed: () -> Unit,
    private val upload: suspend (OutgoingFile) -> Attachment,
) {
    private var open = true

    init { box.begin(); changed() }

    /** The phone has the file: it goes up, and is in the box; one that didn't upload says why. */
    @Throws(Exception::class)
    suspend fun attach(file: OutgoingFile) {
        val going = scope.launch {
            try {
                end(upload(file))
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                end(null)
                say("${file.name}: ${e.message ?: tr("Couldn't upload")}")
            }
        }
        // Signed out meanwhile, the upload never ran or was cut off: it holds no message back.
        going.invokeOnCompletion { end(null) }
        going.join()
    }

    /** The phone couldn't read or copy it ([name]): said as an upload that failed is. */
    fun failed(name: String) {
        end(null)
        say("$name: ${tr("Couldn't read that file.")}")
    }

    private fun end(file: Attachment?) {
        if (!open) return
        open = false
        box.end(file)
        changed()
    }
}
