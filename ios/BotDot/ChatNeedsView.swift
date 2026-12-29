import SwiftUI
import BotdotShared

/// What waits for the owner's OK at the end of a chat (Android's ChatNeeds, #2396): in a bot's chat, the jobs it set up,
/// the permissions and skills it asked for, its memory changes, logins and payments, a locked Bitwarden it waits for, the
/// tile it suggested for the Board and the tiles it asked for; in the Chief's, what the Chief set up or asked for; in a
/// group's, what was asked in that group. Which cards stand where, and their words, are the shared NeedsDesk's
/// (ChatPlace); they are drawn and answered as on Needs you. One answered here just leaves (#2099).
struct ChatNeedsView: View {
    let model: NeedsYouModel?
    var figure: FigureDef? = nil

    var body: some View {
        if let model, let cards = model.state?.cards, !cards.isEmpty {
            NamedCardsView(cards: cards, model: model, figure: figure)
        }
    }
}

/// The cards a message names (`cards`, ADR 252), right under it while they wait; one answered here stays, faded.
struct ChatNamedCardsView: View {
    let ids: [String]
    let model: NeedsYouModel?
    var figure: FigureDef? = nil

    var body: some View {
        if let model, !ids.isEmpty, let all = model.state?.named {
            let cards = NamedCards.shared.of(cards: all, ids: ids)
            if !cards.isEmpty { NamedCardsView(cards: cards, model: model, figure: figure) }
        }
    }
}

extension EnvironmentValues {
    /// Opens Apps for the card of that id, for a card whose button is Open Apps (Android's LocalOpenConnectors).
    @Entry var openApps: ((String) -> Void)? = nil
}

extension View {
    /// The cards that wait inside the chat [chat] ("chief", a bot's id, "group:<id>"), kept in [model] while the chat is
    /// on screen; [names]: the cards each of its messages names, which stand under those messages.
    func chatNeeds(home: HomeStore, chat: String, names: [[String]], model: Binding<NeedsYouModel?>) -> some View {
        modifier(ChatNeedsKeeper(home: home, chat: chat, names: names, model: model))
    }
}

private struct ChatNeedsKeeper: ViewModifier {
    let home: HomeStore
    let chat: String
    let names: [[String]]
    @Binding var model: NeedsYouModel?
    @Environment(\.openApps) private var openApps

    func body(content: Content) -> some View {
        content
            .task {
                guard model == nil else { return }
                let made = NeedsYouModel(home: home, chat: chat, openApps: openApps)
                made.namedHere(names)
                made.start()
                model = made
            }
            .onChange(of: names) { _, now in model?.namedHere(now) }
            .onDisappear { model?.stop(); model = nil }
    }
}
