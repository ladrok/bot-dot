import SwiftUI
import BotdotShared

// The pencil on a board tile (ADR 276, #1877; Android's CardEditUi.kt, the web's board-edit.js). The rules are the
// shared CardEdit's: which tiles have one, which chat it opens, what a message carries and how a tile is named. Swift
// holds the tile pointed at, from the board to the chat it opened, and draws the pencil, the ring and the chip.

/// The tile the owner pointed at with its pencil, until it is sent or taken off. One for the app, as Android's
/// `app.cardTarget`: the board sets it, the chat it opens reads it. Beside it the Current work rows each bot's chat
/// was opened from (ADR 337, Android's `app.workTargets`): one per bot, kept with its draft while the owner moves
/// between chats.
@MainActor
@Observable
final class CardPointer {
    static let shared = CardPointer()
    var target: CardEdit.Target?
    /// The Current work row each bot's next message is about, by the bot's id.
    private(set) var work: [String: CardEdit.Target] = [:]

    /// The tile pointed at while [open] is the chat it stands in; nil in any other chat.
    func pointed(in open: ProjectChats.Open) -> CardEdit.Target? {
        guard let t = target, t.isIn(open: open) else { return nil }
        return t
    }

    /// What a bot's next message is about: the Current work row it was opened from, else the tile pointed at in its chat.
    func pointed(bot: String) -> CardEdit.Target? {
        work[bot] ?? pointed(in: ProjectChats.Open(kind: ProjectChats.shared.BOT, id: bot))
    }

    /// A row of Current work opened its bot's chat ([CardEdit.workTarget]): the pencil's tile is off.
    func point(work t: CardEdit.Target) {
        target = nil
        work[t.chat.id] = t
    }

    /// The pencil on a tile: a bot's chat it opens is about that tile, not a row it was opened from before.
    func point(card t: CardEdit.Target) {
        target = t
        if t.chat.kind == ProjectChats.shared.BOT { work[t.chat.id] = nil }
    }

    /// A send that went clears the chip, unless the owner pointed at another tile or row meanwhile.
    func sent(_ t: CardEdit.Target) {
        if t.isWork {
            if work[t.chat.id]?.isEqual(t) == true { work[t.chat.id] = nil }
        } else if target?.isEqual(t) == true { target = nil }
    }

    /// Signed out, or another botdot: no chat is about anything the last one showed.
    func forget() {
        target = nil
        work = [:]
    }
}

/// What the board's tiles read: the tile pointed at now, and how to point at one. Nil where the board has no pencil (the
/// server lacks `card-edit`, the project is not running or has no chat to open).
struct CardEditHandle {
    let target: CardEdit.Target?
    let point: (_ id: String, _ label: String) -> Void
}

private struct CardEditKey: EnvironmentKey {
    nonisolated(unsafe) static let defaultValue: CardEditHandle? = nil
}

extension EnvironmentValues {
    var cardEdit: CardEditHandle? {
        get { self[CardEditKey.self] }
        set { self[CardEditKey.self] = newValue }
    }
}

/// The pencil in a tile's head, right of its title: opens the project's chat with a chip naming the tile.
struct CardPencil: View {
    let id: String
    let label: String
    @Environment(\.cardEdit) private var edit

    var body: some View {
        if let edit {
            Button { edit.point(id, label) } label: {
                Image(systemName: "pencil").font(.caption).foregroundStyle(.secondary)
                    .frame(width: 28, height: 28)
                    .background(.quaternary.opacity(0.5), in: .circle)
                    .contentShape(.circle)
            }
            .buttonStyle(.borderless)
            .accessibilityLabel(tr("Edit {name}", ["name": label]))
            .accessibilityIdentifier("pencil-\(id)")
        }
    }
}

/// A thin ring around the tile while it is the one the chip names.
private struct CardRing: ViewModifier {
    let id: String
    @Environment(\.cardEdit) private var edit

    func body(content: Content) -> some View {
        content.overlay {
            if edit?.target?.id == id { RoundedRectangle(cornerRadius: 12).strokeBorder(Color.secondary, lineWidth: 1) }
        }
    }
}

extension View {
    func cardRing(_ id: String) -> some View { modifier(CardRing(id: id)) }
}

/// Above the message box while a tile is pointed at: its name, and ✕ to send a plain message.
struct CardChip: View {
    let label: String
    /// A row of Current work takes two lines, a tile one (as Android's).
    var lines = 1
    let onClear: () -> Void

    var body: some View {
        HStack(spacing: 0) {
            Text(label).font(.caption).lineLimit(lines).padding(.leading, 12).padding(.vertical, 4)
            Button(action: onClear) { Image(systemName: "xmark").font(.caption2).frame(width: 28, height: 28) }
                .buttonStyle(.borderless)
                .accessibilityLabel(tr("Remove {name} from this message", ["name": label]))
        }
        .background(.quaternary.opacity(0.5), in: .rect(cornerRadius: 8))
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityIdentifier("card-chip")
    }
}

/// The tile's name, small, above an owner's message that was about it.
struct CardAbout: View {
    let name: String?
    var body: some View {
        if let name, !name.isEmpty { Text(name).font(.caption).foregroundStyle(.tertiary).lineLimit(1) }
    }
}
