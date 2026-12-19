import SwiftUI
import UIKit
import Observation
import BotdotShared

extension EnvironmentValues {
    /// The account's Store (Home's): the feed's `file_comments` and the bots' names, for comments on a file.
    @Entry var sharedStore: Store? = nil
}

/// One file's comments in the viewer (#2349): the shared layer's ViewerComments and its desk, their state as it changes,
/// and the feed followed while the viewer is open. Kept by the viewer's model, so a file read again keeps them.
@MainActor
@Observable
final class FileCommentsModel {
    let comments: ViewerComments
    private(set) var state = FileCommentsState(comments: [], editing: nil, sending: false, error: nil)
    @ObservationIgnored private var watching: Kotlinx_coroutines_coreJob?
    @ObservationIgnored private var following: Kotlinx_coroutines_coreJob?

    init(_ comments: ViewerComments) {
        self.comments = comments
        watching = comments.watch { [weak self] s in MainActor.assumeIsolated { self?.state = s } }
    }

    var desk: FileCommentsDesk { comments.desk }

    /// The feed's `file_comments` followed: [edited] when the bot answered one, as it edited the file.
    func follow(_ saves: FileCommentSaves?, edited: @escaping @MainActor () -> Void) {
        guard following == nil, let saves else { return }
        following = comments.follow(saves: saves) { MainActor.assumeIsolated { edited() } }
    }

    /// The header's second line, with "Edited after your comments" once the bot edited the file for one.
    func subtitle(_ sub: String) -> String { comments.subtitle(sub: sub, state: state) }

    deinit { comments.close() }
}

/// A Markdown file of a bot's or a project's folder drawn rendered with comments, as Android's CommentedDocument (#2109,
/// ADR 329): cut into its paragraphs, each its own selection with Comment in its menu, and a comment as a card under the
/// paragraph it is on. Where the file takes none (another file, a botdot without comments), the file as it was.
struct CommentedMarkdown: View {
    let model: ViewerModel
    let text: String
    @Environment(\.sharedStore) private var store

    var body: some View {
        if let comments = model.comments {
            CommentedDocument(comments: comments, text: text, bot: comments.comments.recipient(store: store, view: model.viewed?.view))
        } else {
            ScrollView { MarkdownView(text: text).textSelection(.enabled).padding() }
                .task { await model.loadComments(follow: store?.fileCommentSaves) }
        }
    }
}

/// The file's paragraphs with their comments; above them, a bar counting the drafts: Discard, and Send to the bot. What
/// was selected, written and answered is text, drawn as it is, never as markup (ADR 004). A passage the file no longer
/// has (the bot edited it) is listed at the end.
struct CommentedDocument: View {
    let comments: FileCommentsModel
    let text: String
    /// The bot's name the comments go to.
    let bot: String

    var body: some View {
        let state = comments.state
        let layout = comments.comments.layout(text: text, state: state)
        let name = bot.isEmpty ? tr("Bot") : bot
        let drafts = state.drafts.count
        VStack(spacing: 0) {
            if drafts > 0 {
                HStack(spacing: 8) {
                    Text(FileComments.shared.unsent(n: Int32(drafts))).font(.subheadline).foregroundStyle(.secondary)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    Button(tr("Discard")) { comments.desk.discard() }.buttonStyle(.bordered).disabled(state.sending)
                    Button { comments.desk.send() } label: { Text(FileComments.shared.sendTo(n: Int32(drafts), name: name)).lineLimit(1) }
                        .buttonStyle(.borderedProminent).disabled(state.sending)
                        .accessibilityIdentifier("comments-send")
                }
                .padding(.horizontal).padding(.vertical, 8)
            }
            if let error = state.error, !error.isEmpty {
                Text(error).font(.subheadline).foregroundStyle(.red)
                    .frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal).padding(.vertical, 4)
                    .onTapGesture { comments.desk.errorSeen() }
            }
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    ForEach(Array(layout.chunks.enumerated()), id: \.offset) { i, chunk in
                        VStack(alignment: .leading, spacing: 8) {
                            SelectableMarkdown(markdown: chunk.text) { q in
                                comments.desk.comment(quote: FileComments.shared.selected(text: q), paragraph: chunk.plain)
                            }
                            ForEach(layout.under(i: Int32(i)), id: \.id) { c in
                                CommentCard(desk: comments.desk, comment: c, editing: layout.editing(c: c), bot: name)
                            }
                            // A passage just selected: its card, empty, under its paragraph.
                            if Int(layout.newAt) == i, let e = layout.newCard { CommentCard(desk: comments.desk, comment: nil, editing: e, bot: name) }
                        }
                    }
                    // A comment with no place (the file was edited) still shows, with the passage it was made on.
                    if layout.newLost, let e = layout.newCard { CommentCard(desk: comments.desk, comment: nil, editing: e, bot: name) }
                    if !layout.lost.isEmpty {
                        Text(tr("These passages aren't in this version of the file")).font(.subheadline.weight(.semibold)).foregroundStyle(.secondary)
                            .padding(.top, 16)
                        ForEach(layout.lost, id: \.id) { c in
                            CommentCard(desk: comments.desk, comment: c, editing: layout.editing(c: c), bot: name)
                        }
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding()
                .padding(.bottom, 24)
            }
        }
    }
}

/// One comment: its card, or the card being written ([editing]; [comment] is nil for a new one).
private struct CommentCard: View {
    let desk: FileCommentsDesk
    let comment: FileComment?
    let editing: CommentEdit?
    let bot: String

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            MessageReference(source: (desk.target.path as NSString).lastPathComponent, text: editing?.quote ?? comment?.quote ?? "")
            if editing != nil { Divider() }
            if let editing {
                // Another passage selected, or another draft changed: a new field, with that card's words.
                CommentField(desk: desk, edit: editing, bot: bot).id("\(editing.id ?? "")|\(editing.quote)")
            } else if let c = comment {
                HStack {
                    Text(tr("You")).font(.subheadline.weight(.semibold))
                    Spacer()
                    Text(FileComments.shared.stateWord(state: c.state)).font(.caption).foregroundStyle(.secondary)
                }
                Text(c.text).font(.subheadline)
                if c.state == "sent" {
                    HStack(spacing: 8) {
                        Text(bot).font(.subheadline.weight(.semibold))
                        Text(tr("Writing")).font(.subheadline).foregroundStyle(.secondary)
                    }
                }
                if let reply = c.reply {
                    Text(bot).font(.subheadline.weight(.semibold))
                    Text(reply).font(.subheadline)
                }
                HStack(spacing: 16) {
                    if c.state == "draft" { Button(tr("Edit")) { desk.edit(id: c.id) } }
                    Button(tr("Delete")) { desk.delete(id: c.id) }
                }
                .font(.subheadline).foregroundStyle(.secondary).buttonStyle(.borderless)
                .frame(minHeight: 44)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(12)
        .background(Color(.secondarySystemBackground), in: .rect(cornerRadius: 12))
    }
}

/// The words of a comment being written or changed: Cancel, and Comment which keeps it as a draft.
private struct CommentField: View {
    let desk: FileCommentsDesk
    let edit: CommentEdit
    let bot: String
    @State private var text: String
    @FocusState private var focused: Bool

    init(desk: FileCommentsDesk, edit: CommentEdit, bot: String) {
        self.desk = desk
        self.edit = edit
        self.bot = bot
        _text = State(initialValue: edit.text)
    }

    var body: some View {
        TextField(tr("Comment for {name}", ["name": bot]), text: $text, axis: .vertical)
            .lineLimit(3...10)
            .focused($focused)
            .padding(10)
            .background(Color(.tertiarySystemBackground), in: .rect(cornerRadius: 8))
            .onChange(of: text) { _, t in
                let most = Int(FileCommentsDesk.companion.MAX_TEXT)
                if t.count > most { text = String(t.prefix(most)) }
                desk.typing(text: text)
            }
            .onAppear { focused = true }
            .accessibilityIdentifier("comment-field")
        HStack(spacing: 8) {
            Button { desk.cancel() } label: { Text(tr("Cancel")).frame(maxWidth: .infinity) }.buttonStyle(.bordered)
            Button { desk.save() } label: { Text(tr("Comment")).frame(maxWidth: .infinity) }
                .buttonStyle(.borderedProminent)
                .disabled(text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
        }
    }
}

/// A paragraph of the file drawn as text the owner can select, with Comment first in the selection's menu (Android's
/// selection with Comment in place of Quote); a message in its passage sheet has Quote there instead (SelectPassageView).
/// Its Markdown is read by the shared layer (parseBlocks, inlineRuns) and drawn in the phone's own text styles and
/// colours, light or dark as the app is.
struct SelectableMarkdown: UIViewRepresentable {
    let markdown: String
    /// The selection menu's first item: its words and its symbol.
    var action = tr("Comment")
    var symbol = "text.bubble"
    let take: (String) -> Void

    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeUIView(context: Context) -> UITextView {
        let view = UITextView()
        view.isEditable = false
        view.isSelectable = true
        view.isScrollEnabled = false
        view.backgroundColor = .clear
        view.textContainerInset = .zero
        view.textContainer.lineFragmentPadding = 0
        view.adjustsFontForContentSizeCategory = true
        view.delegate = context.coordinator
        view.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        return view
    }

    func updateUIView(_ view: UITextView, context: Context) {
        context.coordinator.take = take
        context.coordinator.action = (action, symbol)
        if context.coordinator.drawn != markdown {
            context.coordinator.drawn = markdown
            view.attributedText = Self.attributed(markdown)
        }
    }

    func sizeThatFits(_ proposal: ProposedViewSize, uiView: UITextView, context: Context) -> CGSize? {
        guard let width = proposal.width, width.isFinite else { return nil }
        let size = uiView.sizeThatFits(CGSize(width: width, height: .greatestFiniteMagnitude))
        return CGSize(width: width, height: ceil(size.height))
    }

    final class Coordinator: NSObject, UITextViewDelegate {
        var take: (String) -> Void = { _ in }
        var action = (title: tr("Comment"), symbol: "text.bubble")
        var drawn: String?

        func textView(_ textView: UITextView, editMenuForTextIn range: NSRange, suggestedActions: [UIMenuElement]) -> UIMenu? {
            guard let selected = Self.selected(textView.text, range) else { return nil }
            let first = UIAction(title: action.title, image: UIImage(systemName: action.symbol)) { [weak self, weak textView] _ in
                textView?.selectedRange = NSRange(location: range.location, length: 0)
                self?.take(selected)
            }
            return UIMenu(children: [first] + suggestedActions)
        }

        /// The words of [text] in the selected [range]; nil for none.
        static func selected(_ text: String?, _ range: NSRange) -> String? {
            guard range.length > 0, let text, let r = Range(range, in: text) else { return nil }
            return String(text[r])
        }
    }

    /// The paragraph's blocks as one attributed text: headings bold, list items with their mark, a quote and code set off.
    static func attributed(_ markdown: String) -> NSAttributedString {
        let out = NSMutableAttributedString()
        let blocks = MarkdownKt.parseBlocks(src: markdown)
        for (n, block) in blocks.enumerated() {
            let style = NSMutableParagraphStyle()
            style.paragraphSpacing = n == blocks.count - 1 ? 0 : 8
            var line = NSMutableAttributedString()
            switch onEnum(of: block) {
            case .heading(let h):
                line = runs(h.text, font: .preferredFont(forTextStyle: h.level == 1 ? .title3 : .headline).bold())
            case .para(let p):
                line = runs(p.text, font: .preferredFont(forTextStyle: .body))
            case .item(let i):
                let mark = i.task == "done" ? "☑︎ " : i.task == "todo" ? "☐ " : i.number.map { "\($0). " } ?? "• "
                line = NSMutableAttributedString(string: mark, attributes: [.font: UIFont.preferredFont(forTextStyle: .body), .foregroundColor: UIColor.secondaryLabel])
                line.append(runs(i.text, font: .preferredFont(forTextStyle: .body)))
                let indent = CGFloat(i.indent) * 18
                style.firstLineHeadIndent = indent
                style.headIndent = indent + 16
                style.paragraphSpacing = 4
            case .quote(let q):
                line = runs(q.text, font: .preferredFont(forTextStyle: .body), color: .secondaryLabel)
                style.firstLineHeadIndent = 12
                style.headIndent = 12
            case .code(let c):
                line = NSMutableAttributedString(string: c.text, attributes: [
                    .font: UIFont.monospacedSystemFont(ofSize: UIFont.preferredFont(forTextStyle: .callout).pointSize, weight: .regular),
                    .foregroundColor: UIColor.label, .backgroundColor: UIColor.tertiarySystemFill,
                ])
            case .table(let t):
                let rows = t.rows.map { $0.joined(separator: "\t") }.joined(separator: "\n")
                line = NSMutableAttributedString(string: rows, attributes: [.font: UIFont.preferredFont(forTextStyle: .callout), .foregroundColor: UIColor.label])
            case .rule:
                line = NSMutableAttributedString(string: "⸻", attributes: [.font: UIFont.preferredFont(forTextStyle: .body), .foregroundColor: UIColor.separator])
            }
            if n < blocks.count - 1 { line.append(NSAttributedString(string: "\n")) }
            line.addAttribute(.paragraphStyle, value: style, range: NSRange(location: 0, length: line.length))
            out.append(line)
        }
        return out
    }

    /// A line's runs of marked text (inlineRuns) in [font]: bold, italic, code, struck through and links.
    private static func runs(_ text: String, font: UIFont, color: UIColor = .label) -> NSMutableAttributedString {
        let out = NSMutableAttributedString()
        for run in MarkdownKt.inlineRuns(s: text, bold: false, italic: false, strike: false, paths: false, bots: []) {
            var f = font
            if run.code { f = .monospacedSystemFont(ofSize: font.pointSize, weight: .regular) }
            var traits = f.fontDescriptor.symbolicTraits
            if run.bold { traits.insert(.traitBold) }
            if run.italic { traits.insert(.traitItalic) }
            if let d = f.fontDescriptor.withSymbolicTraits(traits) { f = UIFont(descriptor: d, size: f.pointSize) }
            var attrs: [NSAttributedString.Key: Any] = [.font: f, .foregroundColor: color]
            if run.strike { attrs[.strikethroughStyle] = NSUnderlineStyle.single.rawValue }
            if let link = run.link, let url = URL(string: link) { attrs[.link] = url }
            out.append(NSAttributedString(string: run.text, attributes: attrs))
        }
        return out
    }
}

private extension UIFont {
    func bold() -> UIFont {
        fontDescriptor.withSymbolicTraits(fontDescriptor.symbolicTraits.union(.traitBold)).map { UIFont(descriptor: $0, size: pointSize) } ?? self
    }
}

extension ViewerModel {
    /// The file's comments, where it takes them, read once; [saves] (the feed's `file_comments`) followed, and the file
    /// read again when the bot answered one, as it edited the file.
    func loadComments(follow saves: FileCommentSaves?) async {
        guard comments == nil, let v = viewed?.view, let made = try? await viewer.comments(view: v), comments == nil else { return }
        let model = FileCommentsModel(made)
        comments = model
        model.follow(saves) { [weak self] in Task { await self?.reread() } }
    }

    /// The header's second line, with "Edited after your comments" once the bot edited the file for one.
    var commentedSubtitle: String {
        let sub = viewer.subtitle(view: viewed?.view)
        return comments?.subtitle(sub) ?? sub
    }
}
