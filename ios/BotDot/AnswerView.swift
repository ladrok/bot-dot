import SwiftUI
import BotdotShared

// Answer views (#1626, ADR 264; iOS #2335): a ```ui fence in a bot's or the Chief's reply, drawn from the tree the shared
// validator reads (answerview/AnswerView.kt), as Android's AnswerViewUi.kt draws it. A bot sets no colour, size or style:
// it names a tone, which this file maps to the system's colours. What is drawn is worked out by the shared ViewDraw; Swift
// only draws it (ADR 242). One file per group of components: layout (AnswerLayout), text (AnswerText), data (AnswerData),
// charts (AnswerCharts), media (AnswerMedia), inputs and actions (AnswerInputs, with Send here), live numbers (AnswerLive),
// and the long tail (AnswerTail). A component this app does not know is one quiet line (ViewUnknown).

extension EnvironmentValues {
    /// The catalog of answer views, from a botdot whose features name `ui-catalog`; nil where there is none (a fence is then its code).
    @Entry var answerViews: AnswerViews? = nil
    /// The botdot a view's live numbers are asked of: one whose features name `ui-live` (AnswerLive); nil elsewhere.
    @Entry var answerLiveApi: Api? = nil
    /// The bot whose folder a view's pictures and files are in (a bot's chat, a group member's reply); nil in the Chief's and a room.
    @Entry var answerBot: String? = nil
    /// Whether a view opens paths in that bot's folder (its run's linkFilePaths).
    @Entry var answerFilePaths: Bool = true
    /// A tap on a file a view names: the chat opens it in the viewer. Nil where nothing opens.
    @Entry var openAnswerFile: ((String) -> Void)? = nil
}

extension View {
    /// The answer views of this botdot for the screens inside: asked once for its revision, and only from a server that has them.
    /// Their pictures are kept with the pictures under replies (a chat sets its own; a room has only these).
    func answerViews(api: Api, version: VersionInfo?) -> some View {
        modifier(AnswerViewsLoad(api: api, version: version))
            .environment(\.replyPictures, ReplyPictures(api: api, root: ReplyPictures.cache.path))
    }

    /// The views inside are those of [bot]'s reply: its pictures and files come from its folder where [paths] says they open.
    func answerFiles(bot: String?, paths: Bool, open: ((String) -> Void)? = nil) -> some View {
        environment(\.answerBot, bot).environment(\.answerFilePaths, paths).environment(\.openAnswerFile, open)
    }
}

/// Asks the catalog (AnswerViewShelf), a few times and slower each time, before a fence stays code; as Android's rememberAnswerViews.
private struct AnswerViewsLoad: ViewModifier {
    let api: Api
    let version: VersionInfo?
    @State private var views: AnswerViews?

    private var on: Bool { AnswerViewShelf.shared.shows(features: version?.features) }
    private var revision: String? { version?.revision ?? version?.version }
    private var key: String { "\(api.baseUrl) \(revision ?? "") \(on)" }

    func body(content: Content) -> some View {
        content
            .environment(\.answerViews, on ? (views ?? AnswerViewShelf.shared.cached(baseUrl: api.baseUrl, revision: revision)) : nil)
            .environment(\.answerLiveApi, version?.features.contains(AnswerViewLive.shared.FEATURE) == true ? api : nil)
            .task(id: key) {
                views = on ? AnswerViewShelf.shared.cached(baseUrl: api.baseUrl, revision: revision) : nil
                guard on, views == nil else { return }
                for attempt in 0..<4 {
                    views = try? await AnswerViewShelf.shared.load(api: api, revision: revision)
                    if views != nil || Task.isCancelled { break }
                    try? await Task.sleep(for: .seconds(2 * (attempt + 1)))
                }
            }
    }
}

extension Optional where Wrapped == AnswerViews {
    /// A reply as Copy writes it: each view as its `alt` with its tables as Markdown tables (copyText), else as it was written.
    func copied(_ reply: String) -> String {
        guard let views = self, reply.contains("```ui") else { return reply }
        return views.doCopyText(reply: reply, done: true) // copyText, as Kotlin/Native names a "copy" for Swift
    }
}

/// A tone's words, its soft background and its mark; a bot never names a colour.
struct ViewTone {
    let text: Color
    let soft: Color
    let accent: Color
    /// "neutral", or no tone: drawn in the plain colours.
    let neutral: Bool

    init(_ tone: String?) {
        switch tone {
        case "good": (text, soft, accent, neutral) = (.green, Color.green.opacity(0.14), .green, false)
        case "warn": (text, soft, accent, neutral) = (.orange, Color.orange.opacity(0.14), .orange, false)
        case "bad": (text, soft, accent, neutral) = (.red, Color.red.opacity(0.14), .red, false)
        case "accent": (text, soft, accent, neutral) = (.accentColor, Color.accentColor.opacity(0.14), .accentColor, false)
        default: (text, soft, accent, neutral) = (.primary, Color.secondary.opacity(0.12), .secondary, true)
        }
    }

    /// Its words where it has a tone, else the plain [plain].
    func words(_ plain: Color = .primary) -> Color { neutral ? plain : text }
}

/// The part of a reply the validator split that is not text: a view, the code of a fence that can't be drawn under its `alt`, or "Drawing a view…".
struct AnswerPart: View {
    let part: ReplyPart
    /// Its place in its reply: with the reply, it names the view's form.
    var at = 0

    var body: some View {
        switch onEnum(of: part) {
        case .view(let v): AnswerView(alt: v.alt, root: v.root, at: at)
        case .code(let c):
            VStack(alignment: .leading, spacing: 4) {
                if !c.alt.isEmpty { Text(c.alt).font(.subheadline).foregroundStyle(.secondary) }
                ScrollView(.horizontal) { Text(c.code).font(.callout.monospaced()).padding(10) }
                    .background(.quaternary, in: .rect(cornerRadius: 8))
            }
        case .drawing: Text(tr("Drawing a view…")).font(.subheadline).foregroundStyle(.secondary)
        case .text: EmptyView()
        }
    }
}

/// One view: its tree, and under it, for a view with inputs, one Send (#1628, ADR 265), as Android's AnswerView. [at]: its
/// place in its reply, which names it with the reply. In a chat that wires its views (`viewReply`) the newest bot message's
/// inputs and buttons work and post the owner's own message; an older view is read-only and says what was sent, or "Not
/// sent". Anywhere else a view only shows.
struct AnswerView: View {
    let alt: String
    let root: ViewNode
    var at = 0
    @Environment(\.viewReply) private var reply
    @State private var values: [String: ViewRaw] = [:]
    private let memory = AnswerViewMemory.shared

    private var viewKey: String { ViewSendPlan.companion.key(replyId: reply?.id, at: Int32(at)) }

    var body: some View {
        let plan = ViewSendPlan(root: root)
        let key = viewKey
        let posted = memory.pending[key]
        // The chat is the truth: what it shows of the owner's messages first, else what this phone posted that it does not show yet.
        let read = reply.map { plan.read(newest: $0.newest, mine: $0.mine, posted: posted) }
        let live = read?.open == true && !memory.sending.contains(key)
        let context = ViewFormContext(viewKey: key, live: live, values: values,
                                      set: { path, raw in values[path] = raw; memory.drafts.put(view: key, path: path, raw: raw) },
                                      press: { post($0, live: live) }, picking: plan.picking)
        VStack(alignment: .leading, spacing: 12) {
            ViewBlock(n: root, alt: alt, path: "0", top: true)
            if plan.sends {
                // Several questions: Send waits until every one has a choice.
                Button(tr("Send")) { post(plan.message(values: values), live: live) }
                    .buttonStyle(.borderedProminent).disabled(!live || !plan.ready(values: values))
            }
            if let line = read?.line { Text(line).font(.subheadline).foregroundStyle(.secondary) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .environment(\.viewForm, context)
        .environment(\.viewSaid, read?.said)
        .onChange(of: key, initial: true) { values = memory.drafts.of(view: key) }
        // The chat shows the message now: the post is forgotten, so one the owner takes back opens the view again.
        .onChange(of: read?.forgetsPost == true, initial: true) { _, shown in
            if shown { memory.pending[key] = nil }
        }
        // What it sent, or that it was not sent, is said to VoiceOver when it changes, as Android's polite live region.
        .onChange(of: read?.line) { _, line in
            if let line { AccessibilityNotification.Announcement(line).post() }
        }
    }

    /// [text] posted as the owner's message, once: a second tap while it is on its way finds it sending. The send outlives the view.
    private func post(_ text: String, live: Bool) {
        let key = viewKey
        guard !text.isEmpty, let reply, live, !memory.sending.contains(key) else { return }
        memory.sending.insert(key)
        let messageKey = memory.drafts.keyFor(view: key, text: text) // the same text again is the same message
        Task { @MainActor in
            let went = await reply.send(text, messageKey)
            memory.sending.remove(key)
            if went {
                memory.drafts.sent(view: key)
                memory.pending[key] = text
                if viewKey == key { values = [:] } // a view drawn again for another reply keeps what was typed there
            }
        }
    }
}

/// One component, by the tree's own name for it: the validator decided what it holds, only the drawing is here. [path]: where it
/// stands in its view (`0`, then `.i` for each child), which names what an input holds. A component that names a tile of the
/// Board (#1630) is drawn from the tile's live values once the chat has them (AnswerLive). One this app does not know is ViewUnknown.
struct ViewBlock: View {
    let n: ViewNode
    let alt: String
    let path: String
    var top = false

    var body: some View {
        if AnswerViewLive.shared.isBound(n: n) {
            LiveBlock(n: n) { ViewBlockOf(n: $0, alt: alt, path: path, top: top) }
        } else {
            ViewBlockOf(n: n, alt: alt, path: path, top: top)
        }
    }

    /// The children of [n], each at its path.
    static func children(_ n: ViewNode, alt: String, path: String) -> some View {
        ForEach(Array((n.children ?? []).enumerated()), id: \.offset) { i, c in ViewBlock(n: c, alt: alt, path: "\(path).\(i)") }
    }
}

private struct ViewBlockOf: View {
    let n: ViewNode
    let alt: String
    let path: String
    let top: Bool

    var body: some View {
        switch n.type {
        case "stack", "row", "grid", "stat-row", "card", "section", "tabs", "accordion", "panel", "divider", "spacer":
            ViewLayout(n: n, alt: alt, path: path)
        case "heading", "text", "list", "quote", "code", "badge", "status", "key-value", "steps", "hero", "timeline", "comparison", "checklist", "callout":
            ViewText(n: n)
        case "kpi": ViewKpiView(n: n)
        case "progress": ViewProgressView(n: n)
        case "table": ViewTableList(n: n)
        case "chart", "pie", "scatter", "histogram", "sparkline", "gauge", "heatmap": ViewChart(n: n)
        case "image", "gallery", "video", "audio", "file", "link-card", "products": ViewMediaView(n: n)
        case "text-input", "textarea", "number", "slider", "range", "select", "multi-select", "radio", "checkbox", "toggle", "date", "time", "rating", "segmented":
            ViewInput(n: n, path: path)
        case "button": ViewButton(n: n)
        case "button-group": ViewButtons(n: n, alt: alt, path: path)
        case "link": ViewLink(n: n)
        case "copy": ViewCopy(n: n)
        case "tree": ViewTree(n: n)
        case "calendar": ViewCalendar(n: n)
        case "kanban": ViewKanban(n: n)
        case "alert": ViewAlert(n: n)
        case "empty-state": ViewEmptyState(n: n, alt: alt, path: path)
        case "countdown": CountdownView(n: n)
        case "poll", "quiz": ViewPoll(n: n, path: path)
        default: ViewUnknown(alt: alt, whole: top)
        }
    }
}

/// What an app can't draw: one quiet line, and, where it is the whole view, the fence's `alt` under it.
struct ViewUnknown: View {
    let alt: String
    let whole: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(tr("Can't show this here")).font(.subheadline).foregroundStyle(.secondary)
            if whole && !alt.isEmpty { Text(alt).font(.caption).foregroundStyle(.tertiary) }
        }
    }
}

/// Where a chart's, a table's or a KPI's numbers came from, quietly; "No source" where a bot gave none.
struct SourceLine: View {
    let n: ViewNode

    var body: some View {
        if let text = ViewDraw.shared.source(n: n) { Text(text).font(.caption).foregroundStyle(.tertiary) }
    }
}

/// A heading of a component (a card's, a table's, a list's), read as one by VoiceOver.
struct ViewTitle: View {
    let text: String
    var font: Font = .callout.weight(.semibold)
    var color: Color = .primary

    var body: some View { Text(text).font(font).foregroundStyle(color).accessibilityAddTraits(.isHeader) }
}

extension ViewNode {
    /// A number prop as Swift's.
    func num(_ name: String) -> Double? { number(name: name)?.doubleValue }
    /// A true/false prop, false when not said.
    func flagged(_ name: String) -> Bool { flag(name: name)?.boolValue == true }
}
