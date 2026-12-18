import SwiftUI
import UIKit
import BotdotShared

// What a chat adds to its replies' Markdown (#2409), as Android's ui/Markdown.kt and Products.kt: "Open on web" under a
// diagram, a site's icon before a link, each bot's name a link to its chat, the words searched on Home marked, and a
// ```products fence as product cards. What each one is, is read by the shared layer (markdown/ReplyExtras.kt,
// Products.kt); this file only draws it (ADR 242).

/// What Home knows for every chat's Markdown: the botdot's features and address, its bots and the Chief's name, and
/// how a bot's chat opens. Given once, where the screens are (HomeView).
struct MarkdownHome {
    let api: Api
    let features: [String]
    let bots: [BotNames.Bot]
    let chiefName: String
    let open: (String) -> Void
}

/// What one chat adds to the Markdown of its messages (Android's LocalChatOnWeb, LocalSiteIcons, LocalProductCards and
/// LocalBotLinks): nil outside a chat (a page, a skill, a file, a shared room), where Markdown is plain.
struct MarkdownChat {
    let api: Api
    /// Where this chat opens on the web page, for the link under a diagram; nil where there is none.
    let web: String?
    let sites: Bool
    let cards: Bool
    /// The bots whose names are links, and what a tap on one opens.
    let bots: [BotNames.Bot]
    let open: (String) -> Void
}

extension EnvironmentValues {
    @Entry var markdownHome: MarkdownHome? = nil
    @Entry var markdownChat: MarkdownChat? = nil
}

extension View {
    /// The messages inside are a chat's (Android's chat screens): on the web page at `#<kind>/<id>` once [id] is known,
    /// each bot's name a link but [own]'s (the bot whose chat it is, Mentions.CHIEF in the Chief's).
    func markdownChat(kind: String, id: String?, own: String?) -> some View {
        modifier(MarkdownChatGiven(kind: kind, id: id, own: own))
    }
}

private struct MarkdownChatGiven: ViewModifier {
    let kind: String
    let id: String?
    let own: String?
    @Environment(\.markdownHome) private var home

    func body(content: Content) -> some View {
        content.environment(\.markdownChat, home.map { h in
            MarkdownChat(
                api: h.api,
                web: id.map { ReplyExtrasKt.chatOnWeb(baseUrl: h.api.baseUrl, kind: kind, id: $0) },
                sites: ReplyExtrasKt.sitesShown(features: h.features),
                cards: ReplyExtrasKt.productCardsShown(features: h.features),
                bots: BotNames.shared.linked(bots: h.bots, chief: h.chiefName, role: ChiefName.shared.role, own: own),
                open: h.open
            )
        })
    }
}

/// The words in Home's search box, marked in the chats opened from there (Android's SearchMarks): set as the box changes.
@MainActor @Observable
final class SearchMarks {
    static let shared = SearchMarks()
    var terms: [String] = []
}

/// The icons botdot keeps for sites (/api/favicon, #530), each asked once and kept drawn at the text's size on a light
/// backing, so a dark icon shows on a dark screen. A site without one keeps the globe.
@MainActor @Observable
final class SiteIcons {
    static let shared = SiteIcons()
    private(set) var images: [String: UIImage] = [:]
    @ObservationIgnored private var asked: Set<String> = []

    func load(_ hosts: [String], pictures: ReplyPictures) async {
        for host in hosts where !host.isEmpty && !asked.contains(host) {
            asked.insert(host)
            guard let path = try? await pictures.at(src: ReplyExtrasKt.siteIconPath(host: host)),
                  let icon = UIImage(contentsOfFile: path) else { continue }
            images[host] = Self.badge(icon)
        }
    }

    private static func badge(_ icon: UIImage) -> UIImage {
        let side: CGFloat = 16
        return UIGraphicsImageRenderer(size: CGSize(width: side, height: side)).image { _ in
            let box = CGRect(x: 0, y: 0, width: side, height: side).insetBy(dx: 1, dy: 1)
            UIColor(white: 0.9, alpha: 1).setFill()
            UIBezierPath(roundedRect: box, cornerRadius: 4).fill()
            icon.draw(in: box.insetBy(dx: 1, dy: 1))
        }
    }
}

/// A run's site icon in a line of text: the site's own, else the globe.
func siteIconText(_ host: String, _ images: [String: UIImage]) -> Text {
    if let image = images[host] { return Text(Image(uiImage: image)).baselineOffset(-3) }
    return Text(Image(systemName: "globe")).foregroundStyle(.tertiary)
}

/// A code block's Copy (#285): its text to the clipboard, and a check for 1.5 s.
struct CopyCodeButton: View {
    let text: String
    @State private var copied = false

    var body: some View {
        Button {
            UIPasteboard.general.string = text
            copied = true
        } label: {
            Image(systemName: copied ? "checkmark" : "doc.on.doc").font(.footnote).foregroundStyle(.secondary)
                .frame(width: 40, height: 40)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(copied ? tr("Copied") : tr("Copy code"))
        .task(id: copied) {
            guard copied else { return }
            try? await Task.sleep(for: .seconds(1.5))
            copied = false
        }
    }
}

/// What each bot has saved from its product cards, by address (Android's SavedProducts): asked once per bot, then kept as Save changes it.
@MainActor @Observable
final class SavedProducts {
    static let shared = SavedProducts()
    var urls: [String: Set<String>] = [:]
    @ObservationIgnored private var asked: Set<String> = []

    func load(api: Api, bot: String) async {
        guard !asked.contains(bot) else { return }
        asked.insert(bot)
        do { urls[bot, default: []].formUnion(try await api.savedProducts(botId: bot)) } catch { asked.remove(bot) }
    }
}

/// Shopping results in a reply (#685, ADR 113; Android's ProductCards): the bot's pick as a card with its photo on top,
/// Open and Save; the rest as rows that open their store.
struct ProductCardsView: View {
    let list: [Product]
    let api: Api
    @Environment(\.openURL) private var openURL
    /// The bot whose reply it is, for Save; nil where there is none (the Chief's chat).
    @Environment(\.answerBot) private var saver

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            if let pick = list.first { card(pick) }
            if list.count > 1 {
                VStack(spacing: 0) {
                    Divider()
                    ForEach(Array(list.dropFirst().enumerated()), id: \.offset) { _, r in
                        row(r)
                        Divider()
                    }
                }
            }
        }
    }

    private func open(_ url: String) { if let u = URL(string: url) { openURL(u) } }

    private func photo(_ image: String) -> some View {
        ZStack {
            if image.isEmpty {
                Rectangle().fill(.quaternary)
                Image(systemName: "bag").foregroundStyle(.tertiary)
            } else {
                ViewPicture(media: ViewMedia(kind: "https", value: image), alt: "")
            }
        }
    }

    private func card(_ pick: Product) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            photo(pick.image).aspectRatio(16 / 9, contentMode: .fit).clipShape(RoundedRectangle(cornerRadius: 12))
            Text(pick.name).font(.headline)
            if !pick.price.isEmpty {
                HStack(alignment: .lastTextBaseline, spacing: 8) {
                    Text(pick.price).font(.title2.weight(.semibold))
                    if !pick.was.isEmpty { Text(pick.was).font(.subheadline).strikethrough().foregroundStyle(.tertiary) }
                    if pick.off > 0 { Text("−\(pick.off)%").font(.caption.monospaced()).foregroundStyle(.green) }
                }
            }
            ProductFacts(product: pick, arrives: false)
            if !pick.why.isEmpty { Text(pick.why).font(.subheadline).foregroundStyle(.secondary) }
            if !pick.arrives.isEmpty { Text(pick.arrives).font(.caption).foregroundStyle(.secondary) }
            if !pick.url.isEmpty {
                HStack(spacing: 8) {
                    Button { open(pick.url) } label: { Label(tr("Open"), systemImage: "arrow.up.right.square") }
                        .buttonStyle(.borderedProminent)
                    if let saver { SaveProductButton(bot: saver, product: pick, api: api) }
                }
                .font(.subheadline)
                .padding(.top, 4)
            }
        }
        .padding(12)
        .background(.background.secondary, in: .rect(cornerRadius: 12))
        .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(Color.secondary.opacity(0.25)))
    }

    private func row(_ r: Product) -> some View {
        Button { open(r.url) } label: {
            HStack(spacing: 12) {
                photo(r.image).frame(width: 48, height: 48).clipShape(RoundedRectangle(cornerRadius: 6))
                VStack(alignment: .leading, spacing: 4) {
                    Text(r.name).font(.subheadline.weight(.semibold)).lineLimit(1)
                    ProductFacts(product: r, arrives: true)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                if !r.price.isEmpty {
                    VStack(alignment: .trailing, spacing: 2) {
                        Text(r.price).font(.callout.weight(.semibold)).lineLimit(1)
                        if r.off > 0 { Text("−\(r.off)%").font(.caption.monospaced()).foregroundStyle(.green) }
                    }
                }
                if !r.url.isEmpty { Image(systemName: "arrow.up.right.square").font(.caption).foregroundStyle(.tertiary) }
            }
            .frame(minHeight: 64)
            .padding(.horizontal, 4)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(r.url.isEmpty)
    }
}

/// "★ 4.6 · 2140 reviews · amazon.de", and in a row the delivery after it.
private struct ProductFacts: View {
    let product: Product
    let arrives: Bool

    var body: some View {
        let bits = Products.shared.facts(x: product, arrives: arrives)
        let rating = product.rating.map { Products.shared.ratingText(rating: $0.doubleValue) }
        if rating != nil || !bits.isEmpty {
            HStack(spacing: 6) {
                if let rating {
                    Image(systemName: "star.fill").font(.caption2).foregroundStyle(.orange)
                    Text(rating)
                }
                ForEach(Array(bits.enumerated()), id: \.offset) { i, b in
                    if i > 0 || rating != nil { Text("·").foregroundStyle(.tertiary) }
                    Text(b).lineLimit(1)
                }
            }
            .font(.caption)
            .foregroundStyle(.secondary)
        }
    }
}

/// Save: the product goes in the bot's Saved-products file, and again comes out.
private struct SaveProductButton: View {
    let bot: String
    let product: Product
    let api: Api
    @State private var failed = false

    var body: some View {
        let on = SavedProducts.shared.urls[bot]?.contains(product.url) == true
        Button {
            let before = SavedProducts.shared.urls[bot] ?? []
            SavedProducts.shared.urls[bot] = on ? before.subtracting([product.url]) : before.union([product.url])
            Task {
                do {
                    try await api.saveProduct(botId: bot, name: product.name, url: product.url, price: product.price, store: product.store, saved: !on)
                } catch {
                    SavedProducts.shared.urls[bot] = before
                    failed = true
                }
            }
        } label: {
            Label(on ? tr("Saved") : tr("Save"), systemImage: on ? "bookmark.fill" : "bookmark")
        }
        .buttonStyle(.bordered)
        .task(id: bot) { await SavedProducts.shared.load(api: api, bot: bot) }
        .overlay(alignment: .bottomLeading) {
            if failed {
                Text(tr("Couldn't save it")).font(.caption).foregroundStyle(.red).fixedSize().offset(y: 22)
                    .task { try? await Task.sleep(for: .seconds(3)); failed = false }
            }
        }
    }
}
