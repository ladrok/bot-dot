import SwiftUI
import UIKit
import BotdotShared

// The media of an answer view (Android's AnswerViewUi.kt, "media"): a picture, a gallery, a video, a sound or a file of
// the bot's, a link card and shopping results. A picture comes through botdot (ViewDraw.picturePath): an https one from
// its /product-image, a bot's file only where the reply opens its paths. Nothing is embedded or played from outside.

struct ViewMediaView: View {
    let n: ViewNode

    var body: some View {
        switch n.type {
        case "image": ViewImage(media: n.media(name: "src"), alt: n.text(name: "alt") ?? "", caption: n.text(name: "caption"), square: false)
        case "gallery": ViewGallery(n: n)
        case "video": ViewFileRow(media: n.media(name: "src"), title: n.text(name: "alt") ?? "", caption: n.text(name: "caption"), icon: "play.circle", kind: tr("Video"))
        case "audio": ViewFileRow(media: n.media(name: "src"), title: n.text(name: "title") ?? "", caption: nil, icon: "waveform", kind: tr("Audio"))
        case "file": ViewFileRow(media: n.media(name: "src"), title: ViewDraw.shared.fileTitle(n: n), caption: nil, icon: "doc", kind: tr("File"))
        case "link-card": ViewLinkCard(n: n)
        case "products": ViewProducts(n: n)
        default: EmptyView()
        }
    }
}

/// A picture of a view: fetched through botdot and kept with the pictures under replies; its box and its alt until it comes.
struct ViewPicture: View {
    let media: ViewMedia?
    let alt: String
    var fill = false
    @Environment(\.replyPictures) private var pictures
    @Environment(\.answerBot) private var bot
    @Environment(\.answerFilePaths) private var filePaths
    @State private var image: UIImage?

    var body: some View {
        let src = media.flatMap { ViewDraw.shared.picturePath(media: $0, botId: bot, linkFilePaths: filePaths) }
        ZStack {
            Rectangle().fill(.quaternary)
            if let image {
                Image(uiImage: image).resizable().aspectRatio(contentMode: fill ? .fill : .fit)
            } else {
                Image(systemName: "photo").foregroundStyle(.tertiary)
            }
        }
        .clipShape(RoundedRectangle(cornerRadius: 8))
        // The alt is the box's own words, so it is read whether the picture came, failed or was never asked for.
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(alt)
        .accessibilityAddTraits(.isImage)
        .task(id: src) {
            image = nil
            guard let src, let pictures, let path = try? await pictures.at(src: src) else { return }
            image = await Task.detached { UIImage(contentsOfFile: path)?.preparingThumbnail(of: CGSize(width: 1200, height: 1200)) }.value
        }
    }
}

private struct ViewImage: View {
    let media: ViewMedia?
    let alt: String
    let caption: String?
    let square: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Color.clear.aspectRatio(square ? 1 : 16.0 / 9.0, contentMode: .fit)
                .frame(maxWidth: .infinity)
                .overlay { ViewPicture(media: media, alt: alt, fill: square) }
                .clipped()
            if let caption { Text(caption).font(.caption).foregroundStyle(.secondary) }
        }
    }
}

private struct ViewGallery: View {
    let n: ViewNode

    var body: some View {
        Columns(spacing: 8, columns: { w in w >= Double(ViewDraw.shared.WIDE) ? 3 : 2 }) {
            ForEach(Array(ViewDraw.shared.items(n: n, name: "items").enumerated()), id: \.offset) { _, item in
                ViewImage(media: item.media(name: "src"), alt: item.text(name: "alt") ?? "", caption: item.text(name: "caption"), square: true)
            }
        }
    }
}

/// A video, a sound or a file of the bot's: its name, which opens in the viewer where the chat has one.
private struct ViewFileRow: View {
    let media: ViewMedia?
    let title: String
    let caption: String?
    let icon: String
    let kind: String
    @Environment(\.answerFilePaths) private var filePaths
    @Environment(\.openAnswerFile) private var open

    var body: some View {
        let path = media?.isFile == true ? media?.value : nil
        let opens = filePaths && path != nil && open != nil
        Button { if opens, let path { open?(path) } } label: {
            HStack(spacing: 12) {
                Image(systemName: icon).font(.title3).foregroundStyle(.secondary)
                VStack(alignment: .leading, spacing: 4) {
                    Text(title.isEmpty ? kind : title).font(.subheadline).foregroundStyle(.primary).lineLimit(2)
                    if let caption { Text(caption).font(.caption).foregroundStyle(.secondary) }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                if opens { Image(systemName: "arrow.up.right.square").font(.caption).foregroundStyle(.tertiary) }
            }
            .padding(12)
            .frame(minHeight: 48)
            .background(.quaternary, in: .rect(cornerRadius: 8))
        }
        .buttonStyle(.plain)
        .disabled(!opens)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(kind): \(title)" + (caption.map { ", \($0)" } ?? ""))
        .accessibilityAddTraits(opens ? .isButton : [])
    }
}

/// A link: its picture, title, words and site; a tap opens it in the browser.
private struct ViewLinkCard: View {
    let n: ViewNode
    @Environment(\.openURL) private var openURL

    var body: some View {
        let url = n.text(name: "url") ?? ""
        let title = n.text(name: "title") ?? ""
        let host = ViewDraw.shared.host(url: url)
        Button { if let u = URL(string: url) { openURL(u) } } label: {
            HStack(spacing: 12) {
                if let image = n.media(name: "image") { ViewPicture(media: image, alt: "", fill: true).frame(width: 56, height: 56) }
                VStack(alignment: .leading, spacing: 4) {
                    Text(title).font(.subheadline.weight(.semibold)).foregroundStyle(.primary).lineLimit(2)
                    if let text = n.text(name: "text") { Text(text).font(.subheadline).foregroundStyle(.secondary).lineLimit(2) }
                    Text(host).font(.caption).foregroundStyle(.tertiary).lineLimit(1)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                Image(systemName: "arrow.up.right.square").font(.caption).foregroundStyle(.tertiary)
            }
            .padding(12)
            .frame(minHeight: 64)
            .background(.background.secondary, in: .rect(cornerRadius: 12))
            .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(Color.secondary.opacity(0.25)))
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(tr("Open link: {title}, {site}", ["title": title, "site": host]))
        .accessibilityAddTraits(.isButton)
    }
}

/// Shopping results: each product's picture, name, price and store; a tap opens its page.
private struct ViewProducts: View {
    let n: ViewNode
    @Environment(\.openURL) private var openURL

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            ForEach(Array(ViewDraw.shared.items(n: n, name: "items").enumerated()), id: \.offset) { _, o in
                let url = o.text(name: "url") ?? ""
                let image = o.text(name: "image").flatMap { $0.isEmpty ? nil : ViewMedia(kind: "https", value: $0) }
                Button { if let u = URL(string: url) { openURL(u) } } label: {
                    HStack(spacing: 12) {
                        if let image { ViewPicture(media: image, alt: "", fill: true).frame(width: 56, height: 56) }
                        VStack(alignment: .leading, spacing: 4) {
                            Text(o.text(name: "name") ?? "").font(.subheadline.weight(.semibold)).foregroundStyle(.primary).lineLimit(2)
                            Text(ViewDraw.shared.productLine(o: o))
                                .font(.caption).foregroundStyle(.secondary)
                            if let why = o.text(name: "why"), !why.isEmpty { Text(why).font(.caption).foregroundStyle(.secondary).lineLimit(2) }
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    .padding(12)
                    .background(.background.secondary, in: .rect(cornerRadius: 12))
                    .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(Color.secondary.opacity(0.25)))
                }
                .buttonStyle(.plain)
            }
        }
    }
}
