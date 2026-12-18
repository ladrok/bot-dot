import SwiftUI
import BotdotShared

/// The cards of Needs you a message names (`cards`, ADR 252, Android's NamedCards), right under it while they wait, to
/// answer there: the shared NamedCards picks them from Needs you (NeedsDesk), and they are drawn and answered as on
/// Needs you; one answered here stays, faded. A button that asks first asks here too.
struct NamedCardsView: View {
    let cards: [NeedsCard]
    let model: NeedsYouModel
    /// The figure a card's bot is drawn with, beside its name; nil: its name alone.
    var figure: FigureDef? = nil
    @Environment(\.openURL) private var openURL
    @State private var asking: NeedsYouView.Asking?

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            ForEach(cards, id: \.key) { card in
                NeedsCardView(card: card, figure: figure, model: model, tap: tap)
                    .padding(.leading, card.inner ? 12 : 0)
            }
        }
        .frame(maxWidth: 560, alignment: .leading)
        .alert(asking?.button.ask?.title ?? "", isPresented: Binding(get: { asking != nil }, set: { if !$0 { asking = nil } }), presenting: asking) { a in
            if let q = a.button.ask {
                Button(q.yes) { send(a.key, a.button.id) }
                if let other = q.other { Button(other) { send(a.key, a.button.id + NeedsDesk.companion.OTHER) } }
                Button(tr("Cancel"), role: .cancel) {}
            }
        } message: { a in
            Text(a.button.ask?.text ?? "")
        }
    }

    private func tap(_ key: String, _ button: NeedsButton) {
        if button.ask != nil { asking = NeedsYouView.Asking(key: key, button: button) } else { send(key, button.id) }
    }

    private func send(_ key: String, _ button: String) {
        Task { if let url = await model.press(key, button) { openURL(url) } }
    }
}
