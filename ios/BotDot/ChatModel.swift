import Foundation
import Observation
import BotdotShared

/// A bot's chat on screen: the shared BotChat's state, and what the message box does with it. Everything it decides
/// is the shared layer's, as Android's bot chat.
@MainActor
@Observable
final class ChatModel: MessageBox {
    private(set) var state: BotChatState?
    private let chat: BotChat
    private let botId: String
    private var watching: Kotlinx_coroutines_coreJob?
    let mentions: MentionBox?
    private let inbox = QuoteInbox()
    var quoted: (ref: Quote.Ref, count: Int)? { inbox.quoted }
    /// Quote: [text] goes into the box, after what is typed.
    func quote(_ text: String, source: String = tr("Quote")) { inbox.quote(text, source: source) }
    var filled: (text: String, count: Int)? { inbox.filled }
    /// The chat opens with [text] in its box (a standup's Reply).
    func fill(_ text: String) { inbox.fill(text) }
    func takeFilled() -> String? { inbox.takeFilled() }

    /// The voice conversation of this chat (ADR 328).
    let voice: VoiceCallModel?

    init(home: HomeStore, botId: String) {
        chat = home.chat(botId: botId)
        self.botId = botId
        mentions = home.mentions(chat: botId)
        voice = VoiceCallModel(desk: home.voiceCall(chat: chat), setup: home.voice)
    }

    func start() {
        // Opened from a row of Current work: the message is about that row, not a reply to a task (as Android's).
        if CardPointer.shared.work[botId] != nil { chat.clearReply() }
        guard watching == nil else { return }
        chat.start()
        watching = chat.watch { [weak self] state in
            MainActor.assumeIsolated { self?.state = state }
        }
        voice?.watch()
    }

    func stop() {
        voice?.unwatch() // the chat left the screen: its conversation ends
        watching?.cancel(cause: nil)
        watching = nil
        chat.stop()
    }

    func refresh() async { try? await chat.refresh() }
    func loadOlder() { chat.loadOlder() }
    func stopRun(_ runId: String? = nil) { chat.stopRun(runId: runId) }
    /// A quick answer, or several questions' answers, to the run that asked: whether they went.
    func answer(_ runId: String, _ choice: String) async -> Bool { (try? await chat.answer(runId: runId, choice: choice))?.boolValue ?? false }
    func answerQuestions(_ runId: String, _ answers: [String]) async -> Bool {
        (try? await chat.answerQuestions(runId: runId, answers: answers))?.boolValue ?? false
    }
    /// The small × under a run's quick answers, or Undo: whether it was kept (the shared layer brings the row back when not).
    func dismissChoices(_ runId: String, _ dismissed: Bool) async -> Bool {
        (try? await chat.dismissChoices(runId: runId, dismissed: dismissed)) != nil
    }
    func takeBack(_ q: Queued) { chat.takeBack(q: q) }
    /// Steer on a message that waits (ADR 040): the run at work reads it at its next step.
    func steer(_ q: Queued) { chat.steer(q: q) }
    /// Run now under the notes that wait (#225), a job's chip in an empty chat, ✕ on a watch (ADR 248).
    func runNotes() { chat.runNotes() }
    func runJob(_ jobId: String) { chat.runJob(jobId: jobId) }
    func stopWatch(_ id: String) { chat.stopWatch(id: id) }
    /// Try again on the chat's last run, which failed: the bot starts the same request again.
    func retryRun(_ runId: String) { chat.retryRun(runId: runId) }

    // The "New" line and a jump to a run (NewReplies): the shared BotChat's.
    func arrive() async -> Bool { (try? await chat.arrive())?.boolValue ?? false }
    func clearNew() { chat.clearNew() }
    func reachNew() async -> Bool { (try? await chat.reachNew())?.boolValue ?? false }
    func goTo(_ runId: String) async -> Bool { (try? await chat.goTo(runId: runId))?.boolValue ?? false }

    // The message box (Composer).
    var note: String? { state?.note }
    var files: [Attachment] { state?.files ?? [] }
    var uploading: Bool { state?.uploading == true }
    var boxStops: Bool { state?.boxStops == true }
    var back: FailedSend? { state?.back }
    func edited() { chat.edited() }
    func drop(_ file: Attachment) { chat.drop(file: file) }
    func attachFailed(_ name: String) { chat.attachFailed(name: name) }
    func leave(_ typed: String) { chat.leave(typed: typed) }
    func takeUnsent() -> String { chat.takeUnsent() }
    func stopFromBox() { chat.stopRun(runId: nil) }
    func replies(_ runId: String) -> Bool { chat.replies(runId: runId) }
    /// Reply to a task: the next message is not about a row of Current work (as Android's).
    func replyTo(_ runId: String) {
        if let work = CardPointer.shared.work[botId] { CardPointer.shared.sent(work) }
        chat.replyTo(runId: runId)
    }
    var replyReference: Quote.Ref? {
        guard !pointsAtWork, let reply = state?.reply else { return nil }
        return reply.preview(name: state?.bot?.name)
    }
    func clearReply() { chat.clearReply() }
    func foldPlan(_ folded: Bool) { chat.foldPlan(folded: folded) }
    func dismissPlan() { chat.dismissPlan() }

    /// The Current work row this chat was opened from (ADR 337), else the board tile pointed at while this is the
    /// project's chat (ADR 276): the message carries it, and sending clears it.
    private var pointed: CardEdit.Target? { CardPointer.shared.pointed(bot: botId) }
    var pointedLabel: String? {
        guard let p = pointed else { return nil }
        return p.isWork ? tr("About {name}", ["name": p.label]) : p.label
    }
    var pointsAtWork: Bool { pointed?.isWork == true }
    /// The empty box's words: a question about the row, or a message.
    var placeholder: String { pointsAtWork ? tr("Ask about this work…") : tr("Message") }
    func unpoint() { if let p = pointed { CardPointer.shared.sent(p) } }

    /// What an answer view's Send or button posts: the owner's own message with its key (ADR 265), not the box's.
    func sendView(_ text: String, _ key: String) async -> Bool { (try? await chat.sendView(text: text, key: key))?.boolValue ?? false }

    /// Sends what is typed; false when it didn't go (it comes back to the box with the line saying why).
    func send(_ text: String) async -> Bool {
        let tile = pointed
        if tile?.isWork == true { chat.clearReply() } // a message about a row of Current work is never also a reply (as Android's)
        let went = (try? await chat.send(text: text, card: tile))?.boolValue ?? false
        if went, let tile { CardPointer.shared.sent(tile) }
        return went
    }

    /// A failed message the box takes back, in front of what was typed since ([withFailed], as on Android).
    func takeFailed(typed: String) -> String? {
        guard let failed = chat.takeFailed() else { return nil }
        return OutboxKt.withFailed(failed: failed, typedSince: typed)
    }

    /// A file picked in Photos or Files, at [url] in the app's own storage: uploaded for the next message.
    func attach(_ url: URL, name: String) async {
        try? await chat.attach(file: Files_iosKt.outgoingFile(path: url.path, name: name))
    }
}
