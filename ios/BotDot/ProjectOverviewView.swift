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
        Section(title) { OverviewRows(items: items, empty: empty, onOpen: open ?? onOpen) }
    }
}

/// The Overview's entries (Android's OverviewRows): each its name, its state and when, and its words, opening its chat.
struct OverviewRows: View {
    let items: [OverviewEntry]
    /// In place of none; nil draws nothing.
    let empty: String?
    let onOpen: (OverviewEntry) -> Void
    /// A board card's question (card-asks-in-needs): the owner's tap on one of its choices, with the card's id and the choice;
    /// the answer is the owner's alone (ADR 123). nil draws no choices.
    var onAnswer: ((String, String) async -> Bool)? = nil

    var body: some View {
        if items.isEmpty, let empty { Text(empty).foregroundStyle(.secondary) }
        ForEach(items, id: \.id) { e in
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
                switch key {
                case "work": OverviewRows(items: d.work, empty: Overviews.shared.noWork, onOpen: onOpen)
                case "blockers": OverviewRows(items: d.failures(), empty: Overviews.shared.noBlockers, onOpen: onOpen)
                default: OverviewRows(items: d.replies, empty: Overviews.shared.noReplies, onOpen: onOpen)
                }
            } else {
                Text(state.status).foregroundStyle(.secondary)
            }
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(.quaternary.opacity(0.5), in: .rect(cornerRadius: 12))
        .cardRing(key)
        .accessibilityIdentifier("overview-\(key)")
    }
}
