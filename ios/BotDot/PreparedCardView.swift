import SwiftUI
import BotdotShared

/// A prepared action's card the server hands out as data (ADR 308, Android's PreparedDataCard): the answer to an
/// invitation. Every word on it is the server's (ChiefPreparedCard): its lines, the first its title line, its state
/// line, why an answer failed, and its buttons, so a kind this app has never seen is drawn as well. A button taps the
/// card's own route with its answer; the chat is read again and the card says how it ended. Put away, it folds to its
/// first line.
struct PreparedCardView: View {
    let card: ChiefPreparedCard
    let onTap: (String) async -> Bool
    /// A tap on the route is on its way: the buttons wait for how it ended.
    @State private var tapping = false

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            VStack(alignment: .leading, spacing: 4) {
                ForEach(Array(card.lines.enumerated()), id: \.offset) { i, line in
                    Text(line).font(.subheadline).fontWeight(i == 0 ? .semibold : .regular)
                }
            }
            Divider()
            HStack(spacing: 8) {
                Circle().fill(card.done ? Color.green : Color.orange).frame(width: 8, height: 8)
                Text(card.status).font(.caption).foregroundStyle(card.done ? .green : .secondary)
            }
            if let error = card.error { CardError(text: error) }
            if !card.buttons.isEmpty && !tapping {
                HStack(spacing: 8) {
                    ForEach(Array(card.buttons.enumerated()), id: \.offset) { _, b in
                        Button { tap(b.answer) } label: { Text(b.label).frame(minHeight: 28) }
                            .modifier(PreparedButtonStyle(primary: b.primary))
                    }
                }
            }
        }
        .padding(14)
        .frame(maxWidth: 560, alignment: .leading)
        .background(Color.secondary.opacity(0.12), in: RoundedRectangle(cornerRadius: 12))
        .accessibilityElement(children: .contain)
        .accessibilityLabel(card.title)
    }

    private func tap(_ answer: String) {
        tapping = true
        Task { _ = await onTap(answer); tapping = false }
    }
}

/// The proposed answer filled, the others outlined.
private struct PreparedButtonStyle: ViewModifier {
    let primary: Bool
    func body(content: Content) -> some View {
        if primary { content.buttonStyle(.borderedProminent) } else { content.buttonStyle(.bordered) }
    }
}
