import Foundation
import Observation
import BotdotShared

/// A group's chat on screen: the shared GroupChat's state, and what its message box and its members panel do with
/// it. Everything it decides is the shared layer's, as Android's group chat. The box's part has the shape of a
/// chat's message box, for the shared Composer.
@MainActor
@Observable
final class GroupChatModel: MessageBox {
    private(set) var state: GroupChatState?
    private let chat: GroupChat
    private var watching: Kotlinx_coroutines_coreJob?
    /// The "@" of its box: its members, and "@all" (MentionBox).
    let mentions: MentionBox?
    private let inbox = QuoteInbox()
    var quoted: (ref: Quote.Ref, count: Int)? { inbox.quoted }
    /// Quote: [text] goes into the box, after what is typed.
    func quote(_ text: String, source: String = tr("Quote")) { inbox.quote(text, source: source) }

    init(home: HomeStore, groupId: String) {
        chat = home.groupChat(groupId: groupId)
        mentions = home.groupMentions(groupId: groupId)
    }

    func start() {
        guard watching == nil else { return }
        chat.start()
        watching = chat.watch { [weak self] state in
            MainActor.assumeIsolated { self?.state = state }
        }
    }

    func stop() {
        watching?.cancel(cause: nil)
        watching = nil
        chat.stop()
    }

    // The message box.
    var note: String? { state?.note }
    var files: [Attachment] { state?.files ?? [] }
    var uploading: Bool { state?.uploading ?? false }
    /// A message to a group whose members work waits its turn: Send stays.
    var boxStops: Bool { false }
    var back: FailedSend? { state?.back }
    func send(_ text: String) async -> Bool { (try? await chat.send(text: text))?.boolValue ?? false }
    /// What an answer view's Send or button posts: the owner's own message to the group with its key (ADR 265), not the box's.
    func sendView(_ text: String, _ key: String) async -> Bool { (try? await chat.sendView(text: text, key: key))?.boolValue ?? false }
    func takeFailed(typed: String) -> String? {
        guard let failed = chat.takeFailed() else { return nil }
        return OutboxKt.withFailed(failed: failed, typedSince: typed)
    }
    func edited() { chat.edited() }
    func leave(_ typed: String) { chat.leave(typed: typed) }
    func takeUnsent() -> String { chat.takeUnsent() }
    func drop(_ file: Attachment) { chat.drop(file: file) }
    func attach(_ url: URL, name: String) async { try? await chat.attach(file: Files_iosKt.outgoingFile(path: url.path, name: name)) }
    func attachFailed(_ name: String) { chat.attachFailed(name: name) }
    func stopFromBox() { chat.stopAll() }

    // The chat.
    func refresh() async { try? await chat.load() }
    func loadOlder() { chat.loadOlder() }
    /// An answer button under the group's open question.
    func answer(_ choice: String) { Task { _ = try? await chat.answer(choice: choice) } }
    /// The small × under a member's quick answers, or Undo: whether it was kept (the shared layer brings the row back when not).
    func dismissChoices(_ runId: String, _ dismissed: Bool) async -> Bool {
        (try? await chat.dismissChoices(runId: runId, dismissed: dismissed)) != nil
    }
    func makeLead(_ botId: String) { chat.makeLead(botId: botId) }
    func answerQuestions(_ runId: String, _ answers: [String]) async -> Bool {
        (try? await chat.answerQuestions(runId: runId, answers: answers))?.boolValue ?? false
    }
    /// A fold's row tapped: the members' replies it holds open, or close.
    func toggleFold(_ messageId: String) { chat.toggleFold(messageId: messageId) }
    func takeBack(_ m: GroupMessage) { chat.takeBack(m: m) }
    /// "Steer" on a message that waits: the busy member's run reads it at its next tool call (ADR 253).
    func steer(_ m: GroupMessage) { chat.steer(m: m) }
    // The "New" line and a jump to a member's turn, its fold opened (NewReplies): the shared GroupChat's.
    func arrive() async -> Bool { (try? await chat.arrive())?.boolValue ?? false }
    func clearNew() { chat.clearNew() }
    func reachNew() async -> Bool { (try? await chat.reachNew())?.boolValue ?? false }
    func goTo(_ runId: String) async -> Bool { (try? await chat.goTo(runId: runId))?.boolValue ?? false }
    func stopAll() { chat.stopAll() }
    /// Stop on one member's working line: that run alone ends.
    func stopMember(_ runId: String) { chat.stopMember(runId: runId) }
    func goOn() { chat.goOn() }
    /// "Stop here" on the stopped line (`group-stop-here`, #2022): it ends without "Go on".
    func stopHere() { chat.stopHere() }

    // The members panel.
    func rename(_ typed: String) { chat.rename(typed: typed) }
    func takeOut(_ botId: String) { chat.takeOut(botId: botId) }
    func pin(_ on: Bool) { chat.pin(on: on) }
    func add(_ botIds: [String]) { chat.add(botIds: botIds) }
    func delete() async -> Bool { (try? await chat.delete())?.boolValue ?? false }
    /// True once saved: the box keeps what was typed until then.
    func addNote(kind: String, _ typed: String) async -> Bool { (try? await chat.addNote(kind: kind, typed: typed))?.boolValue ?? false }
    func panelOpened() { chat.panelOpened() }
    func setNoteKind(_ note: GroupNote, _ kind: String) { chat.setNoteKind(note: note, kind: kind) }
    func setNoteText(_ note: GroupNote, _ typed: String) { chat.setNoteText(note: note, typed: typed) }
    func removeNote(_ note: GroupNote) { chat.removeNote(note: note) }
}
