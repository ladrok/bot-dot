// Small parts of Android's Home, Settings and a bot's settings drawn on iOS (#2413).
import SwiftUI
import BotdotShared

extension ChiefRoute {
    /// A new chat with the Chief, the box as it was (Android's "chief/new"): ChiefView opens a new conversation for any words.
    static var newChat: ChiefRoute { ChiefRoute(words: "") }

    /// "New bot": a new chat with the Chief, who makes bots, its box started with the shared words (#853, Android's startBot).
    static var newBot: ChiefRoute { ChiefRoute(words: HomeWords.shared.NEW_BOT) }
}

/// Home's "+" (#2413): New chat and New bot, as Android's "+" New chat on Home and New bot in the switch of spaces.
struct HomeNewMenu: View {
    let newChat: () -> Void
    let newBot: () -> Void

    var body: some View {
        Menu {
            Button { newChat() } label: { Label(tr("New chat"), systemImage: "square.and.pencil") }
                .accessibilityIdentifier("new-chat")
            Button { newBot() } label: { Label(tr("New bot"), systemImage: "plus") }
                .accessibilityIdentifier("new-bot")
        } label: {
            Image(systemName: "plus").accessibilityLabel(tr("New"))
        }
        .accessibilityIdentifier("home-new")
    }
}

/// "Can't reach botdot" at the top of Home while the live feed tries again (Android's ConnectionDot); nothing while all is well.
struct UnreachableLine: View {
    let text: String

    var body: some View {
        HStack(spacing: 6) {
            Circle().fill(.orange).frame(width: 8, height: 8).accessibilityHidden(true)
            Text(text).font(.footnote).foregroundStyle(.orange)
        }
        .padding(.horizontal, 16)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("unreachable")
    }
}

/// Settings → Delete account (#2413), where the front door offers it, as Android's SettingsScreen: the row opens the
/// confirmation (AccountDeletionView) with the account's name typed, botdot.app's page, or why the admin's can't be.
struct DeleteAccountRow: View {
    let offer: AccountDeletion.Offer
    let api: Api
    let deleted: (String) -> Void
    @State private var open = false

    var body: some View {
        Button(tr("Delete account…"), role: .destructive) { open = true }
            .accessibilityIdentifier("delete-account")
            .sheet(isPresented: $open) { AccountDeletionView(offer: offer, api: api, deleted: deleted) }
    }
}

/// A bot's "Scheduled jobs" row in its settings, with its line after the name (Android's BotSettingsScreen): orange
/// while jobs wait for the owner's OK.
struct JobsRowLabel: View {
    let line: BotSettings.JobsLine

    var body: some View {
        LabeledContent(tr("Scheduled jobs")) {
            Text(line.text).foregroundStyle(line.waits ? AnyShapeStyle(.orange) : AnyShapeStyle(.secondary)).lineLimit(1)
        }
        .accessibilityIdentifier("scheduled-jobs")
    }
}
