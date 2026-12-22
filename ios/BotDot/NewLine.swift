import SwiftUI
import BotdotShared

/// The line at the first new reply of a chat, as Android's NewLine: thin, in the bot's colour, with "New" in the middle.
struct NewLineView: View {
    var color: String? = nil

    var body: some View {
        let c = color.map { ContactRow.tint($0) } ?? .secondary
        HStack(spacing: 12) {
            Rectangle().fill(c.opacity(0.45)).frame(height: 1)
            Text(tr("New|messages")).font(.caption).fontWeight(.semibold).foregroundStyle(c)
            Rectangle().fill(c.opacity(0.45)).frame(height: 1)
        }
        .padding(.vertical, 4)
        .accessibilityIdentifier("new-line")
    }
}

/// What a chat goes to as it comes on screen, as Android's NewReplies and `app.jump`, for the three chats alike. The
/// chat says what it holds and how it scrolls; where to go is the shared layer's (ChatJump, the desks' arrive).
struct NewReplies: ViewModifier {
    /// The chat on screen: another one (the Chief's conversations) arrives anew.
    var key = ""
    /// Something stands over the chat (a group's members panel): it is not on screen, as Android's LocalChatCovered.
    var covered = false
    /// The message the chat was opened at (ChatJump), taken once: its id in the list, once the chat holds it; nil for none.
    let jump: () -> (() async -> String?)?
    /// The chat came on screen with the app in front: the line placed, then the chat reported read. True when it moved.
    let arrive: () async -> Bool
    /// The row the line is at, once the chat holds it; nil when it can't be reached.
    let toNew: () async -> String?
    /// The chat was left: its line goes, and it is no longer read.
    let leave: () -> Void
    let scroll: ScrollViewProxy
    /// The row gone to from a jump: marked for a moment, as Android's chats mark it.
    @Binding var marked: String?
    @Environment(\.scenePhase) private var phase

    func body(content: Content) -> some View {
        content
            .task(id: "\(phase)|\(key)|\(covered)") {
                if covered { leave(); return }
                guard phase == .active else { return }
                let jumping = jump()
                let placed = await arrive()
                if let jumping {
                    guard let id = await jumping() else { return }
                    await show(id, anchor: .center)
                    marked = id
                    try? await Task.sleep(for: .milliseconds(1400))
                    if marked == id { marked = nil }
                } else if placed, let id = await toNew() {
                    await show(id, anchor: .top) // the exchange that holds the line from its start, however long its reply
                }
            }
            .onDisappear(perform: leave)
    }

    /// Once the rows the chat now holds are laid out.
    private func show(_ id: String, anchor: UnitPoint) async {
        try? await Task.sleep(for: .milliseconds(150))
        scroll.scrollTo(id, anchor: anchor)
    }
}

/// A row a jump went to: tinted for a moment.
struct Marked: ViewModifier {
    let on: Bool

    func body(content: Content) -> some View {
        content
            .background(on ? Color.accentColor.opacity(0.14) : .clear, in: .rect(cornerRadius: 10))
            .animation(.easeInOut(duration: 0.3), value: on)
    }
}
