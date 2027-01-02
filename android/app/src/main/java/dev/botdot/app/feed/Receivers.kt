package dev.botdot.app.feed

import dev.botdot.app.data.PLAN_APPROVAL
import android.app.Activity
import android.app.KeyguardManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.view.WindowManager
import android.widget.Toast
import androidx.core.app.RemoteInput
import dev.botdot.app.BotDotApp
import dev.botdot.app.data.Api
import dev.botdot.app.data.ApiException
import dev.botdot.app.data.PushNotices
import dev.botdot.app.data.tr
import dev.botdot.app.data.PLAN_APPROVAL
import dev.botdot.app.data.replyFromNotification
import dev.botdot.app.data.answerFromNotification
import dev.botdot.app.data.stackAfterAnswer
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull

/** A notification's buttons: Reply in a chat, the answers of a Chief message, and Decline / Approve on what waits for your OK (see [Notifier]). */
class NotificationActions : BroadcastReceiver() {
    companion object {
        const val REPLY = "dev.botdot.app.REPLY"
        const val ANSWER = "dev.botdot.app.ANSWER"
        const val CHOICE = "dev.botdot.app.CHOICE" // an answer of a Chief message (ADR 300): its text and the key the chat's buttons send it with
        const val EXTRA_ANSWER = "answer"
        const val EXTRA_ANSWER_KEY = "answerKey"
        const val EXTRA_THEN = "then" // what [UnlockToAnswer] sends once the phone is unlocked: ANSWER when it is left out
        const val EXTRA_KEY = "key" // the notification's tag: "chief:<chatId>", "job:<botId>/<jobId>", …
        const val EXTRA_YES = "yes"
        const val KEY_TEXT = "text"
    }

    override fun onReceive(context: Context, intent: Intent) {
        val app = BotDotApp.of(context)
        val key = intent.getStringExtra(EXTRA_KEY) ?: return
        val done = goAsync()
        app.scope.launch {
            try {
                // Android may have started the app just for this: wait a moment for botdot's address.
                val api = withTimeoutOrNull(5_000) { app.api.filterNotNull().first() }
                when (intent.action) {
                    REPLY -> reply(context, app, api, key, RemoteInput.getResultsFromIntent(intent)?.getCharSequence(KEY_TEXT)?.toString()?.trim().orEmpty())
                    ANSWER -> answer(context, app, api, key, intent.getBooleanExtra(EXTRA_YES, false))
                    CHOICE -> choice(context, app, api, key, intent.getStringExtra(EXTRA_ANSWER).orEmpty(), intent.getStringExtra(EXTRA_ANSWER_KEY).orEmpty())
                }
            } finally {
                done.finish()
            }
        }
    }

    private suspend fun reply(context: Context, app: BotDotApp, api: Api?, chat: String, text: String) {
        if (text.isEmpty()) { withContext(app.notifying) { app.notifier.replied(chat, null) }; return }
        // To a busy bot or a replying Chief the answer is the message that waits its turn (`message-waits`): it went,
        // as one that started a run did. It goes with a message key, as from the chat's box; one that did not go waits
        // in that box with the line that says why (#1069).
        val notSent = replyFromNotification(chat, text, app.store.version.value.value?.features, app.currentChiefDrafts()) { k ->
            val a = api ?: throw ApiException(tr("Not connected to botdot"))
            app.aiConsent.mustBeAccepted() // the AI notice is not accepted: the reply waits in the chat's box, and says so
            PushNotices.reply(a, chat, text, k) // the chat's own send, as the iPhone's Reply (shared)
        }
        withContext(app.notifying) { app.notifier.replied(chat, text.takeIf { notSent == null }) }
        notSent?.let { Toast.makeText(context, it, Toast.LENGTH_LONG).show() }
    }

    /** An answer of a Chief message, sent as its chat's own button sends it, with the message's key: once, wherever it is tapped. The notification stays until botdot reads the chat. */
    private suspend fun choice(context: Context, app: BotDotApp, api: Api?, chat: String, text: String, answerKey: String) {
        if (text.isBlank() || answerKey.isBlank()) return
        val notSent = answerFromNotification(chat, text, answerKey, app.store.version.value.value?.features, app.currentChiefDrafts()) { k ->
            val a = api ?: throw ApiException(tr("Not connected to botdot"))
            app.aiConsent.mustBeAccepted()
            PushNotices.sendAnswer(a, chat, text, k) // the chat's own send, as the iPhone's (shared)
        }
        // Not taken away here: it stays, without its buttons and with the owner's word under it, until botdot says the chat is read (`chat_seen`), which it does not with an older reply still new (ADR 300).
        // A failed one leaves the notification as it is, buttons and all, to be tapped again.
        val shown = stackAfterAnswer(text, notSent)
        if (shown != null) withContext(app.notifying) { app.notifier.replied(chat, shown) } else Toast.makeText(context, notSent, Toast.LENGTH_LONG).show()
    }

    private suspend fun answer(context: Context, app: BotDotApp, api: Api?, key: String, yes: Boolean) {
        runCatching {
            val a = api ?: error(tr("Not connected to botdot"))
            app.aiConsent.mustBeAccepted()
            PushNotices.answer(a, key, yes) // what each card's answer sends, as the iPhone's (shared)
        }.onSuccess { withContext(app.notifying) { app.notifier.take(key) } }
            .onFailure { Toast.makeText(context, tr("That didn't work: {why}", "why" to it.message), Toast.LENGTH_LONG).show() }
    }
}

/** Decline / Approve from a notification before Android 12: asks for the phone's unlock, then answers.
 *  Cancelled: nothing is sent. (From Android 12 the buttons ask for the unlock themselves.) */
class UnlockToAnswer : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (Build.VERSION.SDK_INT >= 27) setShowWhenLocked(true)
        @Suppress("DEPRECATION")
        if (Build.VERSION.SDK_INT < 27) window.addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED)
        val keyguard = getSystemService(KeyguardManager::class.java)
        if (keyguard == null || !keyguard.isKeyguardLocked) return answer()
        keyguard.requestDismissKeyguard(this, object : KeyguardManager.KeyguardDismissCallback() {
            override fun onDismissSucceeded() = answer()
            override fun onDismissCancelled() = finish()
            override fun onDismissError() = finish()
        })
    }

    private fun answer() {
        sendBroadcast(Intent(this, NotificationActions::class.java).setAction(intent.getStringExtra(NotificationActions.EXTRA_THEN) ?: NotificationActions.ANSWER)
            .putExtra(NotificationActions.EXTRA_KEY, intent.getStringExtra(NotificationActions.EXTRA_KEY))
            .putExtra(NotificationActions.EXTRA_YES, intent.getBooleanExtra(NotificationActions.EXTRA_YES, false))
            .putExtra(NotificationActions.EXTRA_ANSWER, intent.getStringExtra(NotificationActions.EXTRA_ANSWER))
            .putExtra(NotificationActions.EXTRA_ANSWER_KEY, intent.getStringExtra(NotificationActions.EXTRA_ANSWER_KEY)))
        finish()
    }
}

/** After the phone restarts, or the app was updated: open the connection to botdot again, so notifications keep coming. */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Intent.ACTION_BOOT_COMPLETED && intent.action != Intent.ACTION_MY_PACKAGE_REPLACED) return
        val app = BotDotApp.of(context)
        val done = goAsync()
        app.scope.launch {
            try {
                withContext(app.notifying) { app.notifier.afterRestart() }
                if (app.settings.serverNow() != null) runCatching { FeedService.start(context) }
            } finally {
                done.finish()
            }
        }
    }
}
