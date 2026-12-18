import SwiftUI
import UIKit
import BotdotShared

/// A reply's Markdown, read by the shared layer as the web page and Android read it (parseBlocks, inlineRuns), drawn
/// with SwiftUI: headings, paragraphs, lists and tasks, quotes, code with its Copy and tables, their number columns on the
/// right; links open in the browser, and the words searched on Home are marked. A ```ui fence is an answer view (ADR 264),
/// drawn from the catalog of a botdot that has one (AnswerView.swift); elsewhere it is code. In a chat (markdownChat,
/// MarkdownExtras.swift) also "Open on web" under a diagram, site icons, bots' names as links and product cards.
struct MarkdownView: View {
    let text: String
    /// File paths in it are links the chat opens in the viewer (a bot's reply, on a botdot that shows them); a long
    /// press on a paragraph with one offers Open and Copy path.
    var paths = false
    /// The reply is still being written: a fence not closed yet waits as "Drawing a view…", and its code has no Copy.
    var draft = false
    @Environment(\.answerViews) private var views
    @Environment(\.markdownChat) private var chat
    @Environment(\.replyPictures) private var pictures
    @Environment(\.openURL) private var outer

    var body: some View {
        Group {
            if let views, text.contains("```ui") {
                // A reply with a view is split into its text, its views and the code of what can't be drawn, as Android's MarkdownText.
                VStack(alignment: .leading, spacing: 8) {
                    ForEach(Array(views.split(reply: text, done: !draft).enumerated()), id: \.offset) { i, part in
                        if case .text(let t) = onEnum(of: part) { prose(t.text) } else { AnswerPart(part: part, at: i) }
                    }
                }
            } else {
                prose(text)
            }
        }
        // A bot's name opens its chat; any other link goes where the chat sends it (a file path to the viewer).
        .environment(\.openURL, OpenURLAction { url in
            guard let chat, let id = MarkdownKt.botOf(link: url.absoluteString) else { outer(url); return .handled }
            chat.open(id)
            return .handled
        })
        .task(id: sitesKey) {
            if let pictures, chat?.sites == true { await SiteIcons.shared.load(hosts, pictures: pictures) }
        }
    }

    // The hosts whose icons this text shows, asked for once it is on screen.
    private var hosts: [String] {
        guard chat?.sites == true else { return [] }
        return Array(Set(MarkdownKt.parseBlocks(src: text).flatMap(Self.lines).flatMap { runs($0) }.compactMap { ReplyExtrasKt.siteOf(run: $0) }))
            .sorted()
    }
    private var sitesKey: String { chat?.sites == true ? text : "" }

    private func prose(_ text: String) -> some View {
        let blocks = MarkdownKt.parseBlocks(src: text)
        return VStack(alignment: .leading, spacing: 8) {
            ForEach(Array(blocks.enumerated()), id: \.offset) { _, block in
                view(block)
            }
        }
        .textSelection(.enabled)
    }

    @ViewBuilder
    private func view(_ block: any Block_) -> some View { // Block_: the Markdown package's Block, beside the Board's
        switch onEnum(of: block) {
        case .heading(let h):
            line(h.text).font(h.level == 1 ? .title3.bold() : .headline)
        case .para(let p):
            withPaths(p.text) { line(p.text) }
        case .item(let i):
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                Text(i.task == "done" ? "☑︎" : i.task == "todo" ? "☐" : i.number.map { "\($0)." } ?? "•")
                    .foregroundStyle(.secondary)
                withPaths(i.text) { line(i.text) }
            }
            .padding(.leading, CGFloat(i.indent) * 18)
        case .quote(let q):
            line(q.text).foregroundStyle(.secondary)
                .padding(.leading, 10)
                .overlay(alignment: .leading) { Rectangle().fill(.secondary).frame(width: 3) }
        case .code(let c):
            if let chat, chat.cards, let products = Products.shared.of(b: block) {
                ProductCardsView(list: products, api: chat.api)
            } else {
                code(block, c.text)
            }
        case .table(let t):
            table(t.rows)
        case .rule:
            Divider()
        }
    }

    /// A block of code that scrolls sideways, with Copy in its corner (none while the reply is written); a diagram's
    /// code in a chat has "Open on web" under it, where the web page draws it.
    @ViewBuilder
    private func code(_ block: any Block_, _ text: String) -> some View {
        HStack(alignment: .top, spacing: 0) {
            ScrollView(.horizontal) {
                Text(text).font(.callout.monospaced()).padding(10)
            }
            if !draft, let copy = ReplyExtrasKt.doCopyTextOf(b: block) { CopyCodeButton(text: copy) }
        }
        .background(.quaternary, in: .rect(cornerRadius: 8))
        if let web = ReplyExtrasKt.webLinkUnder(b: block, onWeb: chat?.web), let url = URL(string: web) {
            Link(destination: url) { Text(tr("Open on web")).underline() }
                .font(.subheadline).foregroundStyle(.secondary)
        }
    }

    /// A grid with its header bold; a column of numbers lines up on the right, as on the web page.
    private func table(_ rows: [[String]]) -> some View {
        let numbers = ReplyExtrasKt.numericColumns(rows: rows)
        let cols = Int(numbers.size)
        return ScrollView(.horizontal) {
            Grid(alignment: .leading, horizontalSpacing: 12, verticalSpacing: 6) {
                ForEach(Array(rows.enumerated()), id: \.offset) { n, row in
                    GridRow {
                        ForEach(0..<cols, id: \.self) { c in
                            line(c < row.count ? row[c] : "").font(n == 0 ? .callout.bold() : .callout)
                                .gridColumnAlignment(numbers.get(index: Int32(c)) ? .trailing : .leading)
                        }
                    }
                }
            }
        }
    }

    /// A paragraph or an item with file paths in it: a long press offers each one's Open and Copy path (#251), and Copy.
    @ViewBuilder
    private func withPaths(_ text: String, @ViewBuilder _ content: () -> some View) -> some View {
        let found = paths ? runs(text).compactMap { $0.link.flatMap { MarkdownKt.filePathOf(link: $0) } } : []
        if found.isEmpty {
            content()
        } else {
            content().contextMenu {
                ForEach(Array(Set(found)).sorted(), id: \.self) { path in
                    Section(path) {
                        Button(tr("Open"), systemImage: "doc") { if let url = Self.url(MarkdownKt.FILE_LINK + path) { outer(url) } }
                        Button(tr("Copy path"), systemImage: "doc.on.doc") { UIPasteboard.general.string = path }
                    }
                }
                Button(tr("Copy"), systemImage: "doc.on.doc") { UIPasteboard.general.string = String(Self.inline(text).characters) }
            }
        }
    }

    private func runs(_ text: String) -> [InlineRun] {
        MarkdownKt.inlineRuns(s: text, bold: false, italic: false, strike: false, paths: paths, bots: chat?.bots ?? [])
    }

    /// A line of a block: its runs, the searched words marked, and in a chat that shows them a site's icon before each web link.
    private func line(_ text: String) -> Text {
        let rs = runs(text)
        let sites = chat?.sites == true
        let icons = sites ? SiteIcons.shared.images : [:]
        var pieces = rs.map { Self.piece($0) }
        Self.mark(&pieces, rs, SearchMarks.shared.terms)
        var out = Text("")
        for (run, piece) in zip(rs, pieces) {
            if sites, let host = ReplyExtrasKt.siteOf(run: run) { out = out + siteIconText(host, icons) + Text("\u{2009}") }
            out = out + Text(piece)
        }
        return out
    }

    /// The text of each kind of block, for the site icons it shows.
    private static func lines(_ block: any Block_) -> [String] {
        switch onEnum(of: block) {
        case .heading(let h): [h.text]
        case .para(let p): [p.text]
        case .item(let i): [i.text]
        case .quote(let q): [q.text]
        case .table(let t): t.rows.flatMap { $0 }
        case .code, .rule: []
        }
    }

    /// A run of marked text as an attributed string.
    private static func piece(_ run: InlineRun) -> AttributedString {
        var piece = AttributedString(run.text)
        var intent: InlinePresentationIntent = []
        if run.bold { intent.insert(.stronglyEmphasized) }
        if run.italic { intent.insert(.emphasized) }
        if run.code { intent.insert(.code) }
        if run.strike { intent.insert(.strikethrough) }
        if !intent.isEmpty { piece.inlinePresentationIntent = intent }
        if let link = run.link, let url = url(link) { piece.link = url }
        return piece
    }

    /// The words searched on Home, marked across the runs of a line (SearchWords: in UTF-16, as NSRange counts).
    private static func mark(_ pieces: inout [AttributedString], _ runs: [InlineRun], _ terms: [String]) {
        guard !terms.isEmpty else { return }
        let marks = SearchWords.shared.find(text: runs.map(\.text).joined(), terms: terms)
        guard !marks.isEmpty else { return }
        var at = 0
        for (i, run) in runs.enumerated() {
            let end = at + (run.text as NSString).length
            for m in marks {
                let from = max(Int(m.start), at), to = min(Int(m.end), end)
                if from < to, let r = Range(NSRange(location: from - at, length: to - from), in: pieces[i]) {
                    pieces[i][r].backgroundColor = Color.yellow.opacity(0.42)
                }
            }
            at = end
        }
    }

    /// A link's address, its spaces and other such letters escaped (a file path may have them).
    private static func url(_ link: String) -> URL? {
        URL(string: link) ?? link.addingPercentEncoding(withAllowedCharacters: .urlFragmentAllowed).flatMap { URL(string: $0) }
    }

    /// A line's runs of marked text (inlineRuns) as one attributed string, outside a chat: no bots' names, no marks.
    static func inline(paths: Bool = false, _ text: String) -> AttributedString {
        MarkdownKt.inlineRuns(s: text, bold: false, italic: false, strike: false, paths: paths, bots: []).reduce(into: AttributedString()) { $0 += piece($1) }
    }
}
