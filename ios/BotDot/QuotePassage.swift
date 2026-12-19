import SwiftUI
import UIKit
import BotdotShared

// Quote a passage (#97, #2468): Android selects words in a message in place and has Quote beside Copy in the
// selection's menu (QuoteUi.kt). SwiftUI's Text on the iPhone selects only the whole of it, so a message's long press
// has "Select text", which opens its words in a sheet as text selectable in parts, with Quote first in the selection's
// menu. The passage goes into the chat's box as Android's does (Quote.passage, through ChatHere).

/// The words of one message to select a passage of, and whose they are: the bot's or the Chief's name, or "You".
struct QuotePassage: Identifiable {
    let id = UUID()
    let source: String
    let text: String
}

extension EnvironmentValues {
    /// Opens a message's words in the passage sheet; nil outside a chat, where nothing is quoted.
    @Entry var selectPassage: ((QuotePassage) -> Void)? = nil
}

extension View {
    /// The chat's passage sheet, behind each message's "Select text". Put it inside the chat's `chatHere`, which takes
    /// the quote into the box.
    func passageSheet() -> some View { modifier(PassageSheet()) }
}

private struct PassageSheet: ViewModifier {
    @State private var selecting: QuotePassage?
    @Environment(\.chatHere) private var chatHere

    func body(content: Content) -> some View {
        content
            .environment(\.selectPassage, chatHere == nil ? nil : { selecting = $0 })
            .sheet(item: $selecting) { passage in
                SelectPassageView(passage: passage) { words in
                    selecting = nil
                    chatHere?.reply(passage.source, words)
                }
            }
    }
}

/// "Select text" in a message's long press: its words in the passage sheet. Nothing outside a chat.
struct SelectTextButton: View {
    let text: String
    let source: String
    @Environment(\.selectPassage) private var select

    var body: some View {
        if let select, !text.isEmpty {
            Button { select(QuotePassage(source: source, text: text)) } label: {
                Label(tr("Select text"), systemImage: "selection.pin.in.out")
            }
        }
    }
}

/// A message's words, selectable in parts, with Quote first in the selection's menu: the passage goes to the box.
struct SelectPassageView: View {
    let passage: QuotePassage
    let quote: (String) -> Void
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    Text(tr("Select the words to quote.")).font(.subheadline).foregroundStyle(.secondary)
                    SelectableMarkdown(markdown: passage.text, action: tr("Quote"), symbol: "text.quote", take: quote)
                        .accessibilityIdentifier("passage-text")
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding()
            }
            .navigationTitle(passage.source)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button(tr("Cancel")) { dismiss() } }
            }
        }
        .presentationDetents([.medium, .large])
    }
}

/// A message with no long press of its own in a chat (the owner's bubble, a group message a member wrote): Quote,
/// Select text and Copy of [text] under [source], as Android's MyBubble has Quote in its selection's menu. Nothing
/// outside a chat or for no words.
struct QuoteMenu: ViewModifier {
    let text: String
    let source: String
    @Environment(\.chatHere) private var chatHere

    /// The words the owner wrote, without the passages they quoted.
    static func ownWords(_ raw: String) -> String { Quote.shared.split(raw: raw).text }

    func body(content: Content) -> some View {
        if let chatHere, !text.isEmpty {
            content.contextMenu {
                Button { chatHere.reply(source, text) } label: { Label(tr("Quote"), systemImage: "text.quote") }
                SelectTextButton(text: text, source: source)
                Button { UIPasteboard.general.string = text } label: { Label(tr("Copy"), systemImage: "doc.on.doc") }
            }
        } else {
            content
        }
    }
}
