package dev.botdot.app.answerview

import dev.botdot.app.data.tr
import kotlinx.serialization.json.JsonElement

/**
 * What one answer view's Send and buttons do (#1628, ADR 265), for a screen that keeps only what was typed and what is on its
 * way (the iOS app; Android's AnswerView reads the same ViewForm rules): its inputs and buttons, what Send posts, and, in a
 * chat, whether it is open, what it sent and the line under it.
 */
class ViewSendPlan(val root: ViewNode) {
    val fields: List<ViewFound> = ViewForm.fields(root)
    /** Several quizzes or polls and no form: picked in and sent together, as a form is (ADR 265, amendment). */
    val picking: Boolean = ViewForm.picking(root)
    val questions: List<ViewFound> = ViewForm.questions(root)
    private val buttons = ViewForm.buttons(root, choices = !picking)
    private val says = buttons.map { ViewForm.press(it.node) }
    private val labels = if (picking) questions.map { it.node.text("question").orEmpty() } else fields.map { it.node.text("label").orEmpty() }

    /** It takes input or a press: once it may no longer, a line under it says what it sent, or "Not sent". */
    val acts: Boolean = fields.isNotEmpty() || buttons.isNotEmpty() || picking

    /** One Send under it: for its inputs, or for its several questions. */
    val sends: Boolean = fields.isNotEmpty() || picking

    /** What Send posts with [values] (path -> what the owner set): the form's lines, or each question's choice. */
    fun message(values: Map<String, JsonElement>): String =
        if (fields.isNotEmpty()) ViewForm.form(root, values) else if (picking) ViewForm.picks(root, ViewInputs.chosen(root, values)) else ""

    /** Whether Send may be pressed with [values]: several questions wait until each has a choice. */
    fun ready(values: Map<String, JsonElement>): Boolean = !picking || ViewInputs.chosen(root, values).size == questions.size

    /**
     * The view in its chat: the bot message it is in is the [newest] one a view answers, [mine] are the owner's messages after
     * it, [posted] what this phone posted that the chat may not show yet. The chat is the truth.
     */
    fun read(newest: Boolean, mine: List<String>, posted: String?): ViewSendRead {
        val r = ViewForm.sendOf(mine, says, labels, posted)
        val state = ViewForm.state(newest, r.sent)
        val said = (state as? ViewState.Sent)?.said
        val open = state == ViewState.Open
        return ViewSendRead(
            open = open,
            said = said,
            forgetsPost = posted != null && r.pending == null,
            line = if (!acts || open) null else said?.let { tr("Sent: {text}", "text" to it) } ?: tr("Not sent"),
        )
    }

    companion object {
        /** What names a view: its reply's id and its place in the reply. */
        fun key(replyId: String?, at: Int): String = "${replyId.orEmpty()}#$at"
    }
}

/**
 * A view as its chat reads it: [open] it takes input, [said] what it sent, [forgetsPost] the chat shows what this phone posted
 * (forget the post, so one the owner takes back opens it again), [line] what is said under it ("Sent: …", "Not sent"), or null.
 */
class ViewSendRead(val open: Boolean, val said: String?, val forgetsPost: Boolean, val line: String?)
