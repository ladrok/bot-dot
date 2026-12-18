import SwiftUI
import BotdotShared

/// A member at work in a group's chat (Android's StatusLine): its line in the server's words, a Stop of its own where
/// several are at work ([GroupTurnView.stops], the shared Groups.stoppable) and, on the last line, Stop all.
struct TurnLine: View {
    let turn: GroupTurnView
    /// The last line: Stop all stands at its end.
    let stopsAll: Bool
    let onStop: () -> Void
    let onStopAll: () -> Void

    var body: some View {
        HStack {
            ProgressView().controlSize(.small).tint(ContactRow.tint(turn.color))
            Text(turn.line).font(.callout).foregroundStyle(turn.held ? .orange : .secondary).lineLimit(2)
            if turn.stops || stopsAll { Spacer() }
            if turn.stops { MemberStop(label: turn.stopLabel, onStop: onStop) }
            if stopsAll { Button(tr("Stop all"), action: onStopAll).font(.callout) }
        }
    }
}

/// Stop on one member's working line (Android's StatusLine onStopOne): a small square, 44 points to the touch, read out
/// as "Stop Coder". That run alone ends; the others go on.
struct MemberStop: View {
    let label: String
    let onStop: () -> Void

    var body: some View {
        Button(action: onStop) {
            Image(systemName: "stop.fill").font(.caption).foregroundStyle(.secondary)
                .frame(width: 44, height: 44).contentShape(.rect)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
    }
}

/// A bot outside the group a member's turn asked (ADR 219; Android's AskedFold): one folded line, "Asked Mail Steward ›"
/// with its small head and the first words of its answer, that opens to the question and the answer. An ask with no
/// answer yet opens to its question. What it says is the shared GroupAskedView's.
struct AskedFold: View {
    let asked: GroupAskedView
    let figure: FigureDef?
    var startOpen = false
    @State private var open: Bool?

    var body: some View {
        let isOpen = open ?? startOpen
        VStack(alignment: .leading, spacing: 8) {
            Button { open = !isOpen } label: { FoldHeading(lead: tr("Asked"), who: [asked.who], open: isOpen, peek: asked.peek) }
                .buttonStyle(.plain)
            if isOpen {
                MarkdownView(text: asked.text)
                    .padding(.horizontal, 12).padding(.vertical, 8)
                    .background(.quaternary.opacity(0.5), in: .rect(cornerRadius: 16))
                if let reply = asked.reply {
                    VStack(alignment: .leading, spacing: 4) {
                        WhoLabel(who: asked.who).font(.caption).foregroundStyle(.secondary)
                        MarkdownView(text: reply)
                    }
                    .padding(.horizontal, 12).padding(.vertical, 8)
                    .background(.quaternary.opacity(0.5), in: .rect(cornerRadius: 16))
                }
            }
        }
        .environment(\.chatFigure, figure)
    }
}
