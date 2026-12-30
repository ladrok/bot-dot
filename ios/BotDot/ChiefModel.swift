import Foundation
import Observation
import BotdotShared

/// The Chief's chat on screen: the shared ChiefDesk's state, and what the message box does with it. Everything it
/// decides is the shared layer's, as Android's Chief chat.
@MainActor
@Observable
final class ChiefModel: MessageBox {
    private(set) var state: ChiefState?
    private let desk: ChiefDesk
    private var watching: Kotlinx_coroutines_coreJob?
    let mentions: MentionBox?
    private let inbox = QuoteInbox()
    var quoted: (ref: Quote.Ref, count: Int)? { inbox.quoted }
    /// Quote: [text] goes into the box, after what is typed.
    func quote(_ text: String, source: String = tr("Quote")) { inbox.quote(text, source: source) }
    var filled: (text: String, count: Int)? { inbox.filled }
    /// A new chat that starts with [text] in its box (Storage's Ask the Chief).
    func fill(_ text: String) { inbox.fill(text) }
    func takeFilled() -> String? { inbox.takeFilled() }

    /// [chatId]: the conversation a notification asked for; nil, the latest.
    init(home: HomeStore, chatId: String? = nil) {
        desk = home.chief(chatId: chatId)
        mentions = home.mentions(chat: Mentions.shared.CHIEF)
        voice = VoiceCallModel(desk: home.voiceCall(desk: desk), setup: home.voice)
    }

    /// The voice conversation of this chat (ADR 328).
    let voice: VoiceCallModel?

    func start() {
        guard watching == nil else { return }
        desk.start()
        watching = desk.watch { [weak self] state in
            MainActor.assumeIsolated { self?.state = state }
        }
        voice?.watch()
    }

    /// A job's chip in an empty chat: the Chief's own job runs now, and the chat says so.
    func runJob(_ id: String) { desk.runJob(id: id) }
    /// ✕ on one of the Chief's watches (ADR 248, ADR 311): gone at once, and stopped on botdot.
    func stopWatch(_ id: String) { desk.stopWatch(id: id) }

    func stop() {
        voice?.unwatch() // the chat left the screen: its conversation ends
        watching?.cancel(cause: nil)
        watching = nil
        desk.stop()
    }

    func refresh() async { try? await desk.refresh(whole: false) }
    func loadOlder() { desk.loadOlder() }
    func reload() async { try? await desk.load() }
    func takeBack(_ q: Queued) { desk.takeBack(q: q) }
    // The "New" line and a jump to a message (NewReplies): the shared ChiefDesk's.
    func arrive() async -> Bool { (try? await desk.arrive())?.boolValue ?? false }
    func clearNew() { desk.clearNew() }
    func reachNew() async -> Bool { (try? await desk.reachNew())?.boolValue ?? false }
    func reachIndex(_ index: Int32) async -> Bool { (try? await desk.reachIndex(index: index))?.boolValue ?? false }
    func steer(_ q: Queued) { desk.steer(q: q) }
    func rate(_ index: Int32, _ tapped: String) { desk.rate(index: index, tapped: tapped) }
    func stopReply() { desk.stopReply() }
    /// Another conversation, or a new one (nil), made by its first message.
    func open(_ id: String?) { desk.open(id: id) }
    func approve(_ index: Int32) async -> Bool { (try? await desk.approve(index: index))?.boolValue ?? false }
    func decline() async { try? await desk.decline() }
    func mail(_ index: Int32, _ words: String) async -> Bool { (try? await desk.mail(index: index, words: words))?.boolValue ?? false }
    func chipBot(_ chip: ChiefChip) async -> ChiefDesk.ChipBot? { (try? await desk.chipBot(chip: chip)) ?? nil }
    func mailBot(_ index: Int32) async -> ChiefDesk.ChipBot? { (try? await desk.mailBot(index: index)) ?? nil }
    /// The chat of a team an about line names; nil when it has none.
    func teamChat(_ teamId: String) async -> BotdotShared.Group? { (try? await desk.teamChat(teamId: teamId)) ?? nil }
    func mailFile(_ f: Attachment) -> DocumentView.Opening? { desk.mailFile(f: f) }
    func foldPlan(_ folded: Bool) { desk.foldPlan(folded: folded) }
    func dismissPlan() { desk.dismissPlan() }
    /// What an answer view's Send or button posts: the owner's own message with its key (ADR 265), not the box's.
    func sendView(_ text: String, _ key: String) async -> Bool { (try? await desk.sendView(text: text, key: key))?.boolValue ?? false }
    func answer(_ index: Int32, _ answers: [String]) async -> Bool { (try? await desk.answer(index: index, answers: answers))?.boolValue ?? false }
    /// A prepared card's button (ADR 308): its answer taps the card's route; whether botdot took it.
    func tapPrepared(_ index: Int32, _ answer: String) async -> Bool { (try? await desk.tapPrepared(index: index, answer: answer))?.boolValue ?? false }
    /// The "Remember these" card (ADR 290): the places of the lines kept, or nil for Not now; whether botdot took it.
    func answerFacts(_ index: Int32, _ keep: [Int]?) async -> Bool {
        (try? await desk.answerFacts(index: index, keep: keep?.map { KotlinInt(int: Int32($0)) }))?.boolValue ?? false
    }
    /// A quick answer under the newest reply, sent with the message's own key (`answerKey`, ADR 300).
    func choose(_ index: Int32, _ words: String) async -> Bool { (try? await desk.choose(index: index, words: words))?.boolValue ?? false }
    /// The quick answers put away (true) or back (false): whether botdot kept it; the shared layer undoes it when not.
    func dismissChoices(_ index: Int32, _ dismissed: Bool) async -> Bool {
        do { try await desk.dismissChoices(index: index, dismissed: dismissed); return true } catch { return false }
    }

    // The message box (Composer).
    var note: String? { state?.note }
    var files: [Attachment] { state?.files ?? [] }
    var uploading: Bool { state?.uploading == true }
    var boxStops: Bool { state?.boxStops == true }
    var back: FailedSend? { state?.back }
    func edited() { desk.edited() }
    func drop(_ file: Attachment) { desk.drop(file: file) }
    func picking() -> FilePick { desk.picking() }
    func waitsForFiles() -> Bool { desk.waitsForFiles() }
    /// The conversation's draft the box shows (ChiefState.draftKey): each conversation keeps its own words, files and failed message.
    /// Read from the desk: [state] stands still while another screen covers the chat, and a conversation can be opened there
    /// (the settings' earlier chats), whose words would then be taken for the one before (#2636).
    var draftKey: String {
        _ = state // the box hears of another draft as the chat's state changes
        return desk.state.value.draftKey
    }
    func leave(_ typed: String) { desk.leave(typed: typed) }
    func leave(_ typed: String, draftKey: String) { desk.leave(typed: typed, draftKey: draftKey) }
    func takeUnsent() -> String { desk.takeUnsent() }
    func stopFromBox() { desk.stopReply() }

    /// The board tile pointed at while this is the project's own Chief chat (ADR 276): the message carries it, and sending clears it.
    private var pointed: CardEdit.Target? {
        state?.chatId.flatMap { CardPointer.shared.pointed(in: ProjectChats.Open(kind: ProjectChats.shared.CHIEF, id: $0)) }
    }
    var pointedLabel: String? { pointed?.label }
    func unpoint() { CardPointer.shared.target = nil }

    func send(_ text: String) async -> Bool {
        let tile = pointed
        let went = (try? await desk.send(text: text, card: tile))?.boolValue ?? false
        if went, let tile { CardPointer.shared.sent(tile) }
        return went
    }

    func takeFailed(typed: String) -> String? {
        guard let failed = desk.takeFailed() else { return nil }
        return OutboxKt.withFailed(failed: failed, typedSince: typed)
    }
}
