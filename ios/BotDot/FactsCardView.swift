import SwiftUI
import BotdotShared

/// The "Remember these" card (docs/api.md, ADR 290, Android's FactsCardView): the facts a get-to-know-me look read, a
/// line each that the owner can strike out, with Remember these and Not now. What it decides is the shared FactsCard's:
/// whether it still waits, the lines kept, and what the answered card says. The lines struck are kept while the card is
/// on screen. Once saved, it says how many notes it made; a card put away is not drawn (the shared layer leaves it out).
struct FactsCardView: View {
    let facts: Facts
    /// The places of the lines kept, or nil for Not now: whether botdot took it (a refusal is said by the chat).
    let onAnswer: ([Int]?) async -> Bool
    @State private var struck: Set<Int> = []
    @State private var busy = false

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(tr("From your mail")).font(.caption).fontWeight(.semibold).foregroundStyle(.tertiary)
            if !FactsCard.shared.open(f: facts) {
                HStack(spacing: 8) {
                    Circle().fill(Color.green).frame(width: 8, height: 8)
                    Text(FactsCard.shared.saved(f: facts)).font(.subheadline).foregroundStyle(.green)
                }
            } else {
                ForEach(Array(facts.lines.enumerated()), id: \.offset) { i, line in row(i, line) }
                Text(tr("Tap a line to strike it out.")).font(.caption).foregroundStyle(.tertiary)
                HStack(spacing: 8) {
                    Button(tr("Remember these")) { answer(keep) }
                        .buttonStyle(.borderedProminent)
                        .disabled(busy || keep.isEmpty)
                    Button(tr("Not now")) { answer(nil) }
                        .buttonStyle(.bordered)
                        .disabled(busy)
                }
                .padding(.top, 4)
            }
        }
        .padding(14)
        .frame(maxWidth: 560, alignment: .leading)
        .background(Color.secondary.opacity(0.12), in: RoundedRectangle(cornerRadius: 12))
        .accessibilityElement(children: .contain)
        .accessibilityLabel(tr("From your mail"))
        // Another card in this place starts with every line kept.
        .onChange(of: facts.lines) { struck = [] }
    }

    /// The lines kept, as the shared layer counts them.
    private var keep: [Int] {
        FactsCard.shared.keep(f: facts, struck: Set(struck.map { KotlinInt(int: Int32($0)) })).map { $0.intValue }
    }

    private func row(_ i: Int, _ line: String) -> some View {
        let kept = !struck.contains(i)
        return Button {
            if kept { struck.insert(i) } else { struck.remove(i) }
        } label: {
            HStack(alignment: .firstTextBaseline, spacing: 12) {
                Image(systemName: kept ? "checkmark.square.fill" : "square")
                    .foregroundStyle(kept ? Color.primary : Color.secondary)
                Text(line).font(.subheadline)
                    .foregroundStyle(kept ? .primary : .tertiary)
                    .strikethrough(!kept)
                    .multilineTextAlignment(.leading)
                Spacer(minLength: 0)
            }
            .frame(minHeight: 36)
            .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .disabled(busy)
        .accessibilityAddTraits(kept ? .isSelected : [])
    }

    private func answer(_ places: [Int]?) {
        busy = true
        Task { _ = await onAnswer(places); busy = false }
    }
}
