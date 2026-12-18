import SwiftUI
import BotdotShared

/// A project's Overview for the screen (OverviewDesk): read when it shows, then every 30 seconds while it does.
@MainActor
@Observable
final class OverviewModel {
    private(set) var state: OverviewState?
    private let desk: OverviewDesk

    init(api: Api, projectId: String) { desk = OverviewDesk(api: api, projectId: projectId) }

    /// Reads it now and again every 30 seconds until the task is cancelled (the screen went).
    func follow() async {
        while !Task.isCancelled {
            try? await desk.read()
            state = desk.state.value
            try? await Task.sleep(for: .milliseconds(Int(desk.everyMs)))
        }
    }

    func refresh() async { try? await desk.read(); state = desk.state.value }
}

/// A project's Overview (Android's FixedProjectOverview, ADR 236): what botdot recorded, never a score. Its goal, the
/// work going on, what is blocked, the latest replies, each opening its chat, and the newest files of its folder.
struct ProjectOverviewView: View {
    let company: Company
    let api: Api
    /// Where an entry opens: the project's screen does it.
    let onOpen: (OverviewEntry) -> Void
    /// A row of Current work: its bot's chat about that row (ADR 337).
    let onWork: (OverviewEntry) -> Void
    /// A file of its folder, or the folder itself (nil).
    let onFile: (String?) -> Void
    /// The account's bots, for each row's head; the Chief's and theirs are drawn from [figure].
    let bots: [Bot]?
    let figure: FigureDef?
    @State private var model: OverviewModel?

    var body: some View {
        List {
            if let s = model?.state {
                if let problem = s.problem { Text(problem).foregroundStyle(.red) }
                Text(s.status).font(.caption).foregroundStyle(.secondary)
                if let d = s.snapshot {
                    // The questions waiting for the owner, in Needs you, not again under Blockers (as Android's).
                    if !d.questions().isEmpty { entries(tr("Needs you"), d.questions(), "") }
                    entries(tr("Current work"), d.work, Overviews.shared.noWork, onWork)
                    entries(tr("Blockers"), d.failures(), Overviews.shared.noBlockers)
                    entries(tr("Latest replies"), d.replies, Overviews.shared.noReplies)
                }
                Section(tr("Files")) {
                    if let problem = s.filesProblem { Text(problem).foregroundStyle(.red) }
                    if let line = s.filesLine {
                        Text(line).foregroundStyle(.secondary)
                    } else {
                        ForEach(s.files?.files ?? [], id: \.path) { f in
                            Button { onFile(f.path) } label: {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(f.name)
                                    Text(Overviews.shared.fileWhen(f: f)).font(.caption).foregroundStyle(.secondary)
                                }
                            }
                            .disabled(company.folder == nil)
                        }
                    }
                    if company.folder != nil { Button(tr("Open folder")) { onFile(nil) } }
                }
            } else {
                ProgressView().frame(maxWidth: .infinity)
            }
        }
        .navigationTitle(tr("Overview"))
        .navigationBarTitleDisplayMode(.inline)
        .refreshable { await model?.refresh() }
        .task {
            if model == nil { model = OverviewModel(api: api, projectId: company.id) }
            await model?.follow()
        }
    }

    private func entries(_ title: String, _ items: [OverviewEntry], _ empty: String, _ open: ((OverviewEntry) -> Void)? = nil) -> some View {
        Section(title) { OverviewRows(items: items, bots: bots, figure: figure, empty: empty, onOpen: open ?? onOpen) }
    }
}

/// The Overview's entries (Android's OverviewRows): each its head, its name, its state and when, and its words, opening its chat.
struct OverviewRows: View {
    let items: [OverviewEntry]
    /// The account's bots, whose heads stand beside their rows (Overviews.head).
    let bots: [Bot]?
    let figure: FigureDef?
    /// In place of none; nil draws nothing.
    let empty: String?
    let onOpen: (OverviewEntry) -> Void
    /// A board card's question (card-asks-in-needs): the owner's tap on one of its choices, with the card's id and the choice;
    /// the answer is the owner's alone (ADR 123). nil draws no choices.
    var onAnswer: ((String, String) async -> Bool)? = nil

    var body: some View {
        if items.isEmpty, let empty { Text(empty).foregroundStyle(.secondary) }
        ForEach(items, id: \.id) { e in OverviewRow(e: e, bots: bots, figure: figure, onOpen: onOpen, onAnswer: onAnswer) }
    }
}

/// One entry of the Overview (Android's OverviewRow): whose it is on the left, then its name, state and words, opening its chat.
struct OverviewRow: View {
    let e: OverviewEntry
    let bots: [Bot]?
    let figure: FigureDef?
    let onOpen: (OverviewEntry) -> Void
    var onAnswer: ((String, String) async -> Bool)? = nil

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            OverviewHead(e: e, bots: bots, figure: figure)
            VStack(alignment: .leading, spacing: 8) {
                Button { onOpen(e) } label: {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(e.name).fontWeight(.semibold)
                        Text(Overviews.shared.meta(e: e)).font(.caption).foregroundStyle(.secondary)
                        // The bot's Markdown, as in its chat, in at most four lines (as Android's Overview).
                        if e.text.isEmpty { Text(Overviews.shared.text(e: e)) } else { Text(MarkdownView.inline(e.text)).lineLimit(4) }
                        // A to-do someone is doing: its note, plain text (ADR 286).
                        if let note = e.note, !note.isEmpty { Text(note).font(.caption).foregroundStyle(.secondary).lineLimit(2) }
                    }
                    // A button's label centres its lines: a row's words read from the left, as Android's.
                    .multilineTextAlignment(.leading)
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
                .buttonStyle(.borderless)
                .tint(.primary)
                if let cardId = e.cardId, let onAnswer, !e.choices.isEmpty {
                    CardChoices(cardId: cardId, choices: e.choices, onAnswer: onAnswer).id(e.text)
                }
            }
        }
    }
}

/// Whose an entry is, 28 points on the left of its row (web: head in public/project-overview.js; the choice is the shared
/// Overviews.head): its bot in its state, the Chief's (working while the entry is), the owner's, or an empty place that
/// keeps the rows aligned.
struct OverviewHead: View {
    let e: OverviewEntry
    let bots: [Bot]?
    let figure: FigureDef?

    var body: some View {
        Group {
            switch onEnum(of: Overviews.shared.head(e: e, bots: bots)) {
            case .of(let o): ProjectHead(bot: o.bot, figure: figure, size: 28)
            case .chief:
                if let figure {
                    FigureView(drawing: FigurePaint.shared.figure(def: figure, color: ChiefColorKt.CHIEF_COLOR, state: e.state == "working" ? "working" : "idle", outfit: FigureDef.companion.CHIEF, dark: Look.dark))
                } else {
                    Circle().fill(ContactRow.tint(ChiefColorKt.CHIEF_COLOR))
                }
            case .you: YouHead(size: 28)
            case .unknown: Color.clear
            }
        }
        .frame(width: 28, height: 28)
        .accessibilityHidden(true)
    }
}

/// A board card's likely answers under its question in Needs you, one tap each; locked from the tap until botdot answered,
/// and a refusal unlocks it (Android's OverviewRow).
struct CardChoices: View {
    let cardId: String
    let choices: [String]
    let onAnswer: (String, String) async -> Bool
    @State private var sent = false

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                ForEach(choices, id: \.self) { choice in
                    Button(choice) {
                        sent = true
                        Task { if !(await onAnswer(cardId, choice)) { sent = false } }
                    }
                    .buttonStyle(.bordered)
                    .controlSize(.small)
                    .disabled(sent)
                }
            }
        }
    }
}

/// Current work, Blockers or Latest replies as a board tile (overview-board, ADR 245; Android's OverviewTile).
struct OverviewTile: View {
    /// "work", "blockers" or "replies".
    let key: String
    let state: OverviewState
    let bots: [Bot]?
    let figure: FigureDef?
    /// On the canvas, where the tile has the height the owner gave it: the whole rows that fit, then "{n} more".
    var fixed = false
    let onOpen: (OverviewEntry) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text(ProjectBoard.shared.label(k: key)).font(.headline)
                Spacer(minLength: 0)
                CardPencil(id: key, label: ProjectBoard.shared.label(k: key))
            }
            if let problem = state.problem { Text(problem).font(.caption).foregroundStyle(.red) }
            if let d = state.snapshot {
                let (items, none) = Self.rows(key, d)
                // On the canvas the tile's height is the owner's: whole rows and "N more" (Android's OverviewRowsFit). In the column every row is shown.
                if fixed && items.count > 1 {
                    FitLines(count: items.count, spacing: 0, more: { n in Text(FitCount.moreWords(n)).font(.subheadline).foregroundStyle(.secondary) }) { i in
                        OverviewRow(e: items[i], bots: bots, figure: figure, onOpen: onOpen).padding(.vertical, 4)
                    }
                } else {
                    OverviewRows(items: items, bots: bots, figure: figure, empty: none, onOpen: onOpen)
                }
            } else {
                Text(state.status).foregroundStyle(.secondary)
            }
        }
        .padding(12)
        .frame(maxWidth: .infinity, maxHeight: fixed ? .infinity : nil, alignment: .topLeading)
        .background(.quaternary.opacity(0.5), in: .rect(cornerRadius: 12))
        .cardRing(key)
        .accessibilityIdentifier("overview-\(key)")
    }

    /// The tile's entries and its line when it has none.
    private static func rows(_ key: String, _ d: ProjectOverview) -> ([OverviewEntry], String) {
        switch key {
        case "work": (d.work, Overviews.shared.noWork)
        case "blockers": (d.failures(), Overviews.shared.noBlockers)
        default: (d.replies, Overviews.shared.noReplies)
        }
    }
}
