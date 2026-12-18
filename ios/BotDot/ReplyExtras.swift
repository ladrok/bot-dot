import SwiftUI
import UIKit
import BotdotShared

extension EnvironmentValues {
    /// "Open as document" tapped under a reply: the chat opens it in the viewer.
    @Entry var openDocument: ((DocumentView.Opening) -> Void)? = nil
    /// botdot as the chat has it: what a Reconnect card's button calls.
    @Entry var replyApi: Api? = nil
}

// What stands under a reply besides its files (#2408; Android's OpenAsDocument, ReconnectCards, PlanFold,
// RunScreenshots and the answer quote): when each shows is the shared layer's (RunView, ChiefLine, GroupReplyView),
// drawn here.

/// "Open as document" under a long reply (#348): the reply in the viewer, with Export. Long is the shared rule
/// (DocumentExport.isDocument), on its words as Copy writes them: an answer view is its `alt` (ADR 264).
struct OpenAsDocumentButton: View {
    let text: String
    let from: String
    @Environment(\.answerViews) private var views
    @Environment(\.openDocument) private var open

    var body: some View {
        let plain = views.copied(text)
        if let open, DocumentExport.shared.isDocument(text: plain) {
            Button { open(DocumentView.shared.ofDocument(text: plain, from: from)) } label: {
                Label(tr("Open as document"), systemImage: "arrow.up.forward.square").font(.subheadline)
                    .padding(.horizontal, 12).padding(.vertical, 6)
                    .background(.quaternary.opacity(0.5), in: .capsule)
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("open-as-document")
        }
    }
}

/// A Reconnect card (#431): an app the run found signed out, and its button, which connects it as the Apps screen
/// does and opens the sign-in in Safari. It says where it is (ReconnectStep), and why a connect failed under it.
struct ReconnectCardView: View {
    let card: ReconnectCard
    @Environment(\.replyApi) private var api
    @State private var step = ReconnectStep.ready
    @State private var problem: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(spacing: 8) {
                (Text(card.label).fontWeight(.semibold) + Text(" " + tr("is signed out")))
                    .font(.subheadline).lineLimit(1)
                Spacer(minLength: 0)
                Button(step.button) { connect() }
                    .font(.subheadline)
                    .disabled(step == .opening || api == nil)
            }
            if let problem { Text(problem).font(.footnote).foregroundStyle(.red) }
        }
        .padding(.horizontal, 12).padding(.vertical, 8)
        .frame(maxWidth: 320, alignment: .leading)
        .background(.quaternary.opacity(0.5), in: .rect(cornerRadius: 12))
        .accessibilityIdentifier("reconnect-card")
    }

    private func connect() {
        guard let api else { return }
        step = .opening
        problem = nil
        Task {
            do {
                let link = try await Reconnects.shared.connect(api: api, card: card)
                step = .ready
                if let link, let url = URL(string: link) { await UIApplication.shared.open(url) }
            } catch {
                step = .failed
                problem = Reconnects.shared.failed(card: card, message: error.localizedDescription)
            }
        }
    }
}

/// A plan under a reply that is done: one line, "Plan · 5 of 5 done", that opens to its steps.
struct PlanFoldView: View {
    let plan: Plan
    @State private var open = false

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Button { withAnimation { open.toggle() } } label: {
                HStack(spacing: 8) {
                    if plan.finished { Image(systemName: "checkmark").font(.caption).foregroundStyle(.green) }
                    Text(tr("Plan · {done} of {total} done", ["done": "\(plan.done)", "total": "\(plan.total)"]))
                        .font(.subheadline).foregroundStyle(.secondary)
                    Image(systemName: open ? "chevron.down" : "chevron.right").font(.caption2).foregroundStyle(.secondary)
                }
                .frame(minHeight: 32)
                .contentShape(.rect)
            }
            .buttonStyle(.plain)
            .accessibilityHint(open ? tr("Fold the plan") : tr("Show the plan"))
            .accessibilityIdentifier("plan-fold")
            if open {
                ForEach(Array(plan.steps.enumerated()), id: \.offset) { (i, step: Plan.Step) in
                    Text("\(i + 1). \(step.text)").font(.subheadline).foregroundStyle(.tertiary)
                        .strikethrough(step.status == Plan.companion.DONE)
                        .padding(.leading, 4)
                }
            }
        }
    }
}

/// The screenshots a run's tools took: one folded line, "Screenshots ›", that opens to a row of them; a tap shows them
/// full screen, one page each.
struct RunScreenshotsView: View {
    let runId: String
    @Environment(\.replyPictures) private var pictures
    @State private var open = false
    @State private var shots: [String]?
    @State private var failed = false
    @State private var showing: Showing?

    struct Showing: Identifiable { let id: Int }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Button { withAnimation { open.toggle() } } label: {
                Text(tr("Screenshots") + (open ? " ⌄" : " ›")).font(.subheadline).foregroundStyle(.secondary)
                    .contentShape(.rect)
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("run-screenshots")
            if open {
                if failed {
                    Text(tr("Couldn't load them.")).font(.subheadline).foregroundStyle(.secondary)
                } else if let shots {
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 8) {
                            ForEach(Array(shots.enumerated()), id: \.offset) { i, src in
                                Button { showing = Showing(id: i) } label: { Shot(src: src, thumb: true) }.buttonStyle(.plain)
                            }
                        }
                    }
                } else {
                    ProgressView().controlSize(.small)
                }
            }
        }
        .task(id: open) {
            guard open, shots == nil, let pictures else { return }
            failed = false // opened again: asked again
            do { shots = try await pictures.screenshots(runId: runId) } catch { failed = true }
        }
        .fullScreenCover(item: $showing) { s in
            ShotsPager(shots: shots ?? [], page: s.id) { showing = nil }
                .environment(\.replyPictures, pictures)
        }
    }
}

/// The screenshots full screen, one page each from the one tapped; a tap closes them.
private struct ShotsPager: View {
    let shots: [String]
    @State var page: Int
    let onClose: () -> Void

    var body: some View {
        TabView(selection: $page) {
            ForEach(Array(shots.enumerated()), id: \.offset) { i, src in
                Shot(src: src, thumb: false).tag(i)
            }
        }
        .tabViewStyle(.page)
        .background(Color.black.opacity(0.92).ignoresSafeArea())
        .onTapGesture(perform: onClose)
        .accessibilityAction(.escape, onClose)
    }
}

/// One screenshot, kept with the pictures under replies; its place until it has come.
private struct Shot: View {
    let src: String
    let thumb: Bool
    @Environment(\.replyPictures) private var pictures
    @State private var image: UIImage?

    var body: some View {
        Group {
            if let image {
                if thumb {
                    Image(uiImage: image).resizable().scaledToFill().frame(height: 110).frame(minWidth: 60)
                        .clipShape(RoundedRectangle(cornerRadius: 8))
                } else {
                    Image(uiImage: image).resizable().scaledToFit()
                }
            } else {
                RoundedRectangle(cornerRadius: 8).fill(.quaternary).frame(width: thumb ? 80 : nil, height: thumb ? 110 : nil)
            }
        }
        .accessibilityLabel(tr("Screenshot"))
        .task(id: src) {
            guard image == nil, let pictures, let path = try? await pictures.at(src: src) else { return }
            let most: CGFloat = thumb ? 330 : 2400
            image = await Task.detached { () -> UIImage? in
                guard let full = UIImage(contentsOfFile: path), full.size.width > 0, full.size.height > 0 else { return nil }
                let scale = min(1, most / max(full.size.width, full.size.height)) // its own shape, at most [most] points
                return full.preparingThumbnail(of: CGSize(width: full.size.width * scale, height: full.size.height * scale))
            }.value
        }
    }
}

/// The question an owner's answer answers (AnswerQuote): a reply arrow and the question, two lines at most, muted, over
/// the owner's bubble; a tap goes to the reply that asked it.
struct AnswerQuoteLine: View {
    let quote: AnswerQuote.Quote
    let onTap: (String) -> Void

    var body: some View {
        Button { onTap(quote.runId) } label: {
            HStack(alignment: .top, spacing: 4) {
                Image(systemName: "arrowshape.turn.up.left").font(.caption2).padding(.top, 2)
                Text(quote.text).font(.caption).lineLimit(2).multilineTextAlignment(.leading)
            }
            .foregroundStyle(.secondary)
            .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .accessibilityHint(tr("Show the question"))
        .accessibilityIdentifier("answer-quote")
        .frame(maxWidth: .infinity, alignment: .trailing)
        .padding(.leading, 48)
    }
}
