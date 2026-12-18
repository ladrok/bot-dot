import Foundation
import Observation
import QuickLook
import SwiftUI
import BotdotShared

/// The document viewer for one file (DocumentViewer): its start, and the file itself where QuickLook and Share take it.
@MainActor
@Observable
final class ViewerModel {
    private(set) var viewed: Viewed?
    /// The file itself, once saved for QuickLook or Share.
    private(set) var file: URL?
    var mode = "source"
    var notice: String?

    let viewer: DocumentViewer
    /// Where its file is saved, gone with the viewer.
    private let dir = FileManager.default.temporaryDirectory.appendingPathComponent("viewer").appendingPathComponent(UUID().uuidString)

    init(api: Api, opening: DocumentView.Opening) {
        viewer = DocumentViewer(api: api, opening: opening)
    }

    /// Reads the file; [keeping] a mode to show it in again (an HTML file rendered anew), else the one it opens in.
    func load(keeping: String? = nil) async {
        viewed = nil
        blocks = nil
        guard let v = try? await viewer.load() else { return }
        viewed = v
        mode = keeping ?? v.mode
        exports = (try? await viewer.exports(view: v.view))?.boolValue ?? false
        docs = try? await viewer.googleDocs(view: v.view)
        docsLabel = docs?.label ?? ""
        // A Markdown page's bar (#346, #451): the shared PageDesk, told the page as it was read.
        if v.site == nil, v.view?.page != nil {
            if pageDesk == nil, let desk = try? await viewer.pageDesk() {
                pageDesk = desk
                watching = desk.watch { [weak self] s in MainActor.assumeIsolated { self?.bar = s } }
            }
            pageDesk?.show(p: v.view?.page)
        }
    }

    /// A page's blocks as last read again while it is open (PageReblock); nil until then.
    private(set) var blocks: PageBlocks?
    private var reblocking: Kotlinx_coroutines_coreJob?

    /// A page with blocks that read tiles: read again when a tile has a new value ([ticks], the feed's) and each minute.
    func follow(_ ticks: TileTicks?) {
        reblocking?.cancel(cause: nil); reblocking = nil
        guard let ticks, let v = viewed?.view else { return }
        reblocking = viewer.reblock(ticks: ticks, view: v) { [weak self] b in MainActor.assumeIsolated { self?.blocks = b } }
    }

    func unfollow() { reblocking?.cancel(cause: nil); reblocking = nil }

    /// Comments on a Markdown file (#2349, FileCommentsView.swift); nil until read, and for a file that takes none.
    var comments: FileCommentsModel?

    /// The file read again in place (the bot edited it for a comment): the mode shown and where it is scrolled stay.
    func reread() async {
        if let v = try? await viewer.load(), v.view != nil { viewed = v }
    }

    /// A Markdown page's bar, and its desk; nil for any other file.
    private(set) var bar: PageBarState?
    private(set) var pageDesk: PageDesk?
    private var watching: Kotlinx_coroutines_coreJob?
    /// Export… is offered: a Markdown file on a botdot with document-export.
    private(set) var exports = false

    /// Save to Google Docs in Export…, and what its row says beside it; nil where botdot has none.
    private(set) var docs: GoogleDocs?
    private(set) var docsLabel = ""

    /// Google Docs tapped: the Doc saved (its address to open), or Google's sign-in to open; what to say is said.
    func saveToGoogleDocs() async -> URL? {
        guard let docs, let v = viewed?.view, let text = v.plain ?? v.text else { return nil }
        guard let done = try? await docs.tap(title: viewer.opening.name, text: text, saying: { @Sendable [weak self] w in Task { @MainActor in self?.notice = w } }) else { return nil }
        notice = done.say
        docsLabel = docs.label
        return done.open.flatMap(URL.init(string:))
    }

    /// Export… in [format]: botdot makes the file, saved for the share sheet; nil (said) when it couldn't.
    func export(_ format: String) async -> URL? {
        guard let v = viewed?.view, let text = v.plain ?? v.text else { return nil }
        do {
            try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
            return URL(fileURLWithPath: try await viewer.export(text: text, format: format, dir: dir.path))
        } catch {
            notice = error.localizedDescription
            return nil
        }
    }

    private var fetching: Task<URL?, Never>?

    /// The file itself, saved once and kept while the viewer is open: QuickLook and Share wait for the same download.
    func fetch() async -> URL? {
        if let file { return file }
        let task = fetching ?? Task { await Self.save(viewer, in: dir) { self.notice = $0 } }
        fetching = task
        let url = await task.value
        if url == nil { fetching = nil } // asked again on the next tap
        file = url
        return url
    }

    /// An interactive page's version [n] shown (nil: the one the page shows), read again.
    func show(version n: Int?) async {
        viewer.version = n.map { KotlinInt(int: Int32($0)) }
        await load()
    }

    /// Version [n] made what the page shows again; the page read again, and what happened said.
    func setVersion(_ n: Int) async {
        do { notice = try await viewer.setVersion(n: Int32(n)) } catch { notice = error.localizedDescription }
        await load()
    }

    func startComputer() async {
        do { try await viewer.startComputer(); await load() } catch { notice = error.localizedDescription }
    }

    deinit {
        // The page's bar follows in the viewer's own scope: closing it ends the watch too.
        viewer.close()
        try? FileManager.default.removeItem(at: dir)
    }

    /// [viewer]'s file in the folder [dir] (one of its own in the app's temporary files); nil when it couldn't be saved
    /// ([failed] says why).
    static func save(_ viewer: DocumentViewer, in dir: URL, failed: (String) -> Void) async -> URL? {
        do {
            try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
            return URL(fileURLWithPath: try await viewer.save(dir: dir.path))
        } catch {
            failed(error.localizedDescription)
            return nil
        }
    }
}

/// The document viewer (#1368), as Android's: a file opened full screen. Text and code with line numbers, a CSV as a
/// table (find, and a tap on a column's name sorts by it), an HTML file rendered in its sandboxed frame or as its source
/// (ADR 281), and pictures, PDFs and the kinds the app doesn't draw in the phone's own previewer (QuickLook). The ⋯ menu
/// copies its text and shares the file.
struct ViewerView: View {
    let opening: DocumentView.Opening
    @Environment(\.openURL) var openURL
    /// The feed's tile ticks, for a page's blocks read again while it is open.
    @Environment(\.tileTicks) var tileTicks
    // Not private: the interactive page's part of the view is in InteractivePageView.swift.
    @State var model: ViewerModel
    @State var sharing: SharedFile?
    /// An interactive page: its frame alone, the bars hidden; its versions' sheet.
    @State var full = false
    @State var versions = false
    /// Export…'s formats, and Keep up to date's sheet (with what was entered when a save failed).
    @State var exporting = false
    @State var keeping: KeepDraft?

    init(api: Api, opening: DocumentView.Opening) {
        self.opening = opening
        _model = State(initialValue: ViewerModel(api: api, opening: opening))
    }

    var body: some View {
        content
            .navigationTitle(opening.name)
            .navigationSubtitle(model.commentedSubtitle)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { more }
            .overlay(alignment: .bottom) { Notice(text: $model.notice) }
            .safeAreaInset(edge: .top) {
                if let bar = model.bar, bar.shown, let page = model.viewed?.view?.page, let desk = model.pageDesk {
                    PageBarView(bar: bar, desk: desk) { keeping = desk.draft() ?? KeepDraft.companion.of(page: page) }
                }
            }
            .onChange(of: model.bar?.reopen) { _, draft in
                if let draft { keeping = draft; model.pageDesk?.reopened() }
            }
            .confirmationDialog(tr("Export…"), isPresented: $exporting) { exportChoices }
            .sheet(item: $keeping) { draft in
                if let page = model.viewed?.view?.page {
                    KeepSheet(page: page, from: opening.from, draft: draft) { d in model.pageDesk?.keep(draft: d) }
                }
            }
            .sheet(item: $sharing) { ShareSheet(urls: $0.urls) }
            .sheet(isPresented: $versions) {
                if let site = model.viewed?.site {
                    VersionsSheet(title: opening.name, site: site,
                                  onShow: { n in versions = false; Task { await model.show(version: n == Int(site.current) ? nil : n) } },
                                  onCurrent: { n in versions = false; Task { await model.setVersion(n) } })
                }
            }
            .toolbar(full ? .hidden : .visible, for: .navigationBar)
            .task { await model.load(); model.follow(tileTicks) }
            .onDisappear { model.unfollow() }
    }

    /// The ⋯ menu: Copy text (what is shown), Share…, and Export… on a Markdown file.
    @ViewBuilder
    private var more: some View {
        if let v = model.viewed?.view {
            Menu {
                if let text = model.viewed?.textToCopy(mode: model.mode) { Button { UIPasteboard.general.string = text } label: { Label(tr("Copy text"), systemImage: "doc.on.doc") } }
                if v.downloadable {
                    Button { Task { if let url = await model.fetch() { sharing = SharedFile(url: url) } } } label: { Label(tr("Share…"), systemImage: "square.and.arrow.up") }
                }
                if model.exports { Button { exporting = true } label: { Label(tr("Export…"), systemImage: "arrow.down.doc") } }
            } label: {
                Label(tr("More"), systemImage: "ellipsis.circle")
            }
        }
    }

    /// Export…'s formats, and Save to Google Docs (#351): connected, it saves and opens the Doc; not yet, Google's sign-in opens.
    @ViewBuilder
    private var exportChoices: some View {
        ForEach(DocumentExport.shared.FORMATS, id: \.first) { f in
            Button(f.second as String? ?? "") { Task { if let url = await model.export(f.first as String? ?? "") { sharing = SharedFile(url: url) } } }
        }
        if model.docs != nil {
            Button(model.docsLabel.isEmpty ? "Google Docs" : "Google Docs · \(model.docsLabel)") {
                Task { if let url = await model.saveToGoogleDocs() { openURL(url) } }
            }
        }
        Button(tr("Cancel"), role: .cancel) {}
    }

    @ViewBuilder
    private var content: some View {
        if let viewed = model.viewed {
            switch viewed.pane {
            case .notFound:
                ContentUnavailableView(tr("File not found"), systemImage: "doc.questionmark",
                                       description: Text(tr("Nothing is at this path. It may not be made yet, or it was moved or deleted.")))
            case .computerOff:
                ContentUnavailableView {
                    Label(tr("The computer is off"), systemImage: "power")
                } description: {
                    Text(tr("This file is on the account's computer, which is stopped. Start it to open the file."))
                } actions: {
                    if opening.botId != nil {
                        Button(tr("Start the computer")) { Task { await model.startComputer() } }.buttonStyle(.borderedProminent)
                    }
                }
            case .pcAway:
                ContentUnavailableView(tr("Your own PC is away"), systemImage: "desktopcomputer", description: Text(viewed.failed ?? ""))
            case .interactive:
                if let site = viewed.site { interactive(site) }
            case .failed:
                ContentUnavailableView(tr("Couldn't open it"), systemImage: "exclamationmark.triangle", description: Text(viewed.failed ?? ""))
            case .loading:
                ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
            case .tooLarge:
                ContentUnavailableView(tr("Too large to bring out of the computer"), systemImage: "externaldrive.badge.exclamationmark",
                                       description: Text(tr("Files on the computer open here up to 1 MB. Ask the bot to put it in its folder or to make it smaller.")))
            case .pdf, .noPreview, .image:
                Previewed(model: model)
            case .text:
                text(viewed)
            }
        } else {
            ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }

    @ViewBuilder
    private func text(_ viewed: Viewed) -> some View {
        let v = viewed.view!
        VStack(spacing: 0) {
            if !viewed.switches.isEmpty {
                Picker("", selection: $model.mode) {
                    ForEach(viewed.switches, id: \.self) { Text(viewed.modeLabel(mode: $0)).tag($0) }
                }
                .pickerStyle(.segmented).padding(.horizontal).padding(.vertical, 6)
                // Rendered again after its frame's address ran out: read anew, which signs another.
                .onChange(of: model.mode) { _, m in if m == "rendered", viewed.stale() { Task { await model.load(keeping: m) } } }
            }
            if viewed.frame(mode: model.mode) != nil {
                Label(viewed.frameNote, systemImage: "lock.fill").font(.caption).foregroundStyle(.secondary)
                    .frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal).padding(.bottom, 6)
            }
            if let cut = viewed.cutWords(mode: model.mode) {
                Text(cut)
                    .font(.footnote).padding(10).frame(maxWidth: .infinity, alignment: .leading)
                    .background(.orange.opacity(0.15), in: .rect(cornerRadius: 10)).padding(.horizontal)
            }
            if let frame = viewed.frame(mode: model.mode) {
                // An HTML file rendered: scripts on, in the sandbox's frame and nothing more (ADR 281).
                InteractiveFrame(frame: frame, values: nil, go: { model.viewer.go(frame: frame, url: $0) })
                    .ignoresSafeArea(edges: .bottom)
                    .accessibilityIdentifier("viewer-html")
            } else if viewed.table(mode: model.mode) {
                CsvTable(viewer: model.viewer, text: v.text ?? "")
            } else if viewed.rendered(mode: model.mode), let parts = model.blocks?.parts ?? v.parts {
                // A bot's page with blocks: its Markdown and its blocks drawn (Android's PageParts).
                ScrollView { PagePartsView(parts: parts).textSelection(.enabled).padding() }
            } else if viewed.rendered(mode: model.mode) {
                CommentedMarkdown(model: model, text: v.text ?? "")
            } else {
                Lines(lines: model.viewer.lines(text: v.text ?? ""))
            }
        }
    }
}

/// Text and code: monospace, each line with its number.
struct Lines: View {
    let lines: [String]

    var body: some View {
        ScrollView([.vertical, .horizontal]) {
            LazyVStack(alignment: .leading, spacing: 2) {
                ForEach(Array(lines.enumerated()), id: \.offset) { i, line in
                    HStack(alignment: .firstTextBaseline, spacing: 10) {
                        Text("\(i + 1)").foregroundStyle(.tertiary).frame(minWidth: CGFloat(String(lines.count).count) * 9, alignment: .trailing)
                        Text(line.isEmpty ? " " : line).textSelection(.enabled).fixedSize()
                    }
                    .font(.caption.monospaced())
                }
            }
            .padding(12)
        }
        .accessibilityIdentifier("viewer-lines")
    }
}

/// A CSV as a table (DocumentView.table): find in it, and a tap on a column's name sorts by it, again the other way.
struct CsvTable: View {
    let viewer: DocumentViewer
    let text: String
    @State private var find = ""
    @State private var sort: (col: Int, up: Bool)?

    var body: some View {
        let t = viewer.table(text: text, sortCol: Int32(sort?.col ?? -1), ascending: sort?.up ?? true, find: find)
        VStack(alignment: .leading, spacing: 0) {
            HStack {
                TextField(tr("Find in table"), text: $find).textFieldStyle(.roundedBorder)
                Text(viewer.tableCount(t: t)).font(.caption).foregroundStyle(.secondary)
            }
            .padding(.horizontal).padding(.vertical, 6)
            ScrollView([.vertical, .horizontal]) {
                Grid(alignment: .leading, horizontalSpacing: 12, verticalSpacing: 8) {
                    GridRow {
                        Text("")
                        ForEach(0..<Int(t.cols), id: \.self) { c in
                            Button { tap(c) } label: {
                                Text((c < t.head.count ? t.head[c] : "") + arrow(c)).bold().lineLimit(2).frame(width: 140, alignment: .leading)
                            }
                            .buttonStyle(.plain)
                        }
                    }
                    Divider()
                    ForEach(0..<t.rows.count, id: \.self) { i in
                        let cells = viewer.rowCells(t: t, i: Int32(i))
                        GridRow {
                            Text("\(viewer.rowNumber(t: t, i: Int32(i)))").font(.caption.monospaced()).foregroundStyle(.tertiary)
                            ForEach(0..<Int(t.cols), id: \.self) { c in
                                Text(c < cells.count ? cells[c] : "").lineLimit(3).frame(width: 140, alignment: .leading)
                            }
                        }
                    }
                }
                .font(.subheadline)
                .padding(12)
                if t.rows.isEmpty { Text(tr("Nothing found.")).foregroundStyle(.secondary).padding() }
            }
        }
        .accessibilityIdentifier("viewer-table")
    }

    private func arrow(_ c: Int) -> String {
        guard let sort, sort.col == c else { return "" }
        return sort.up ? " ▲" : " ▼"
    }

    private func tap(_ c: Int) {
        if sort?.col != c { sort = (c, true) } else if sort?.up == true { sort = (c, false) } else { sort = nil }
    }
}

/// A picture, a PDF or another kind of file in the phone's own previewer, once the file is saved on the phone; a kind
/// QuickLook can't show says so, with Share.
struct Previewed: View {
    let model: ViewerModel
    @State private var url: URL?
    @State private var tried = false
    @State private var sharing: SharedFile?

    var body: some View {
        Group {
            if let url, QLPreviewController.canPreview(url as NSURL) {
                QuickLookPreview(url: url).ignoresSafeArea(edges: .bottom).accessibilityIdentifier("viewer-preview")
            } else if tried {
                ContentUnavailableView {
                    Label(tr("No preview for this kind of file"), systemImage: "doc")
                } actions: {
                    if let url { Button(tr("Share…")) { sharing = SharedFile(url: url) }.buttonStyle(.borderedProminent) }
                }
            } else {
                ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .sheet(item: $sharing) { ShareSheet(url: $0.url) }
        .task {
            url = await model.fetch()
            tried = true
        }
    }
}

/// QuickLook's previewer for one file, in the viewer's place.
struct QuickLookPreview: UIViewControllerRepresentable {
    let url: URL

    func makeCoordinator() -> Source { Source(url: url) }

    func makeUIViewController(context: Context) -> QLPreviewController {
        let controller = QLPreviewController()
        controller.dataSource = context.coordinator
        return controller
    }

    func updateUIViewController(_ controller: QLPreviewController, context: Context) {
        if context.coordinator.url != url {
            context.coordinator.url = url
            controller.reloadData()
        }
    }

    final class Source: NSObject, QLPreviewControllerDataSource {
        var url: URL
        init(url: URL) { self.url = url }
        func numberOfPreviewItems(in controller: QLPreviewController) -> Int { 1 }
        func previewController(_ controller: QLPreviewController, previewItemAt index: Int) -> QLPreviewItem { url as NSURL }
    }
}

extension EnvironmentValues {
    /// The Store's tile ticks (the feed's `dashboard`), for a page's blocks read again while it is open.
    @Entry var tileTicks: TileTicks? = nil
}
