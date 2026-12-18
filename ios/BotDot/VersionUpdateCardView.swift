import SwiftUI
import BotdotShared

/// The Chief's note of a new version as one card of the block kit (Android's VersionUpdateCardUi; #1759), in the look of
/// the project update's card: the head with the version, the line saying when the account moves to it, the What's new
/// titles as plain text, and, while its card waits in Needs you ([opens], the shared ChiefLine.versionOpens), Open card,
/// which opens Needs you. Now and Tonight stay on that card and are not repeated here. Every word is the server's.
struct VersionUpdateCardView: View {
    let card: VersionUpdateCard
    let opens: Bool
    @Environment(\.projectUpdateWays) private var ways

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 12) {
                Image(systemName: "arrow.up").font(.footnote).foregroundStyle(.secondary)
                    .frame(width: 32, height: 32).background(Color(.tertiarySystemFill), in: .rect(cornerRadius: 8))
                VStack(alignment: .leading, spacing: 2) {
                    Text(card.head).fontWeight(.semibold).accessibilityAddTraits(.isHeader)
                    if let version = card.version { Text(version).font(.caption).foregroundStyle(.secondary) }
                }
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 16).padding(.top, 16).padding(.bottom, 12)
            if !card.body.isEmpty {
                Text(card.body).padding(.horizontal, 16).padding(.bottom, 16)
            }
            if !card.notes.isEmpty {
                Divider()
                VStack(alignment: .leading, spacing: 12) {
                    if !card.heading.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                        Text(card.heading).font(.caption.weight(.semibold)).foregroundStyle(.secondary).accessibilityAddTraits(.isHeader)
                    }
                    VStack(alignment: .leading, spacing: 8) {
                        ForEach(Array(card.notes.enumerated()), id: \.offset) { _, note in Text(note) }
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, 16).padding(.top, 12).padding(.bottom, 16)
            }
            // A button that opens nothing is no button: with no card waiting in Needs you, there is none.
            if opens, let ways {
                Divider()
                Button { ways.open("needs") } label: {
                    Text(tr("Open card")).font(.subheadline.weight(.semibold)).lineLimit(1)
                        .padding(.horizontal, 16).frame(minHeight: 44)
                        .background(Color(.tertiarySystemFill), in: .capsule)
                }
                .buttonStyle(.plain)
                .padding(.horizontal, 16).padding(.top, 12).padding(.bottom, 16)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color(.secondarySystemBackground), in: .rect(cornerRadius: 16))
        .overlay(RoundedRectangle(cornerRadius: 16).stroke(Color(.separator), lineWidth: 0.5))
        .accessibilityIdentifier("version-update")
    }
}
