import SwiftUI
import BotdotShared

/// The figure definition a bot's chat draws its small heads from.
private struct ChatFigureKey: EnvironmentKey { static let defaultValue: FigureDef? = nil }

extension EnvironmentValues {
    var chatFigure: FigureDef? {
        get { self[ChatFigureKey.self] }
        set { self[ChatFigureKey.self] = newValue }
    }
}

/// A bot named in a folded line: its small head (the Chief's for the Chief; none for a job's call) and its name.
struct WhoLabel: View {
    let who: ChatWho
    /// What follows the name without a space: the comma between names.
    var after = ""
    @Environment(\.chatFigure) private var figure

    var body: some View {
        HStack(spacing: 4) {
            if who.head, let figure {
                FigureView(drawing: who.chief
                    ? FigurePaint.shared.small(def: figure, color: ChiefColorKt.CHIEF_COLOR, outfit: FigureDef.companion.CHIEF, dark: true)
                    : FigurePaint.shared.small(def: figure, color: who.color, outfit: who.outfit, dark: true))
                    .frame(width: 16, height: 16)
            }
            Text(who.name + after).lineLimit(1)
        }
    }
}

/// "[lead] Fleet Doctor, Coder ›": the words before the names, each name with its head, and whether it is open.
struct FoldHeading: View {
    let lead: String
    let who: [ChatWho]
    let open: Bool
    var peek = ""

    var body: some View {
        HStack(spacing: 4) {
            Text(lead).lineLimit(1).layoutPriority(1)
            ForEach(Array(who.enumerated()), id: \.offset) { (i, w: ChatWho) in
                WhoLabel(who: w, after: i < who.count - 1 ? "," : "")
            }
            Text(open ? "⌄" : "›")
            if !open && !peek.isEmpty { Text(peek).foregroundStyle(.tertiary).lineLimit(1) }
        }
        .font(.subheadline)
        .foregroundStyle(.secondary)
        .contentShape(.rect)
    }
}

/// A run another bot's message or a Chief task started (Android's FromBotBubble): "Message from Fleet Doctor ›" and its
/// first words, which open to what it said, on the owner's side.
struct FromFoldView: View {
    let fold: ChatFold
    var startOpen = false
    @State private var open: Bool?

    var body: some View {
        let isOpen = open ?? startOpen
        VStack(alignment: .trailing, spacing: 8) {
            Button { open = !isOpen } label: { FoldHeading(lead: fold.lead, who: fold.who, open: isOpen, peek: fold.peek) }
                .buttonStyle(.plain)
            if isOpen { Mine(text: fold.text, files: fold.attachments, waiting: false, owners: false) }
        }
        .frame(maxWidth: .infinity, alignment: .trailing)
        .padding(.leading, 48)
    }
}

/// A reply between bots (Android's ExchangeFold): "Replied to Fleet Doctor ›" and its first words; open, what it sent
/// each teammate and the [reply]. Folded, its time stays under it.
struct ExchangeFoldView<Reply: View>: View {
    let fold: ChatFold
    let footer: String
    var startOpen = false
    @ViewBuilder let reply: () -> Reply
    @State private var open: Bool?

    var body: some View {
        let isOpen = open ?? startOpen
        VStack(alignment: .leading, spacing: 8) {
            Button { open = !isOpen } label: { FoldHeading(lead: fold.lead, who: fold.who, open: isOpen, peek: fold.peek) }
                .buttonStyle(.plain)
                .padding(.trailing, 32)
            if isOpen {
                ForEach(Array(fold.messages.enumerated()), id: \.offset) { (_, m: FoldMessage) in
                    HStack(spacing: 4) { Text(tr("To")); WhoLabel(who: m.to) }.font(.subheadline).foregroundStyle(.secondary)
                    MarkdownView(text: m.text)
                        .padding(.horizontal, 12).padding(.vertical, 8)
                        .background(.quaternary.opacity(0.5), in: .rect(cornerRadius: 16))
                }
                reply()
            } else if !footer.isEmpty {
                Text(footer).font(.caption).foregroundStyle(.tertiary)
            }
        }
    }
}

/// Notes other bots left (Android's NotesFold): "Read notes from Web Surfer, Coder ›", opening to each note. Under the
/// notes that wait: how long the oldest has waited, Later, and Run now.
struct NotesFoldView: View {
    let notes: NotesView
    var foot = ""
    var onRunNow: (() -> Void)? = nil
    @State private var open = false

    var body: some View {
        VStack(alignment: .trailing, spacing: 8) {
            Button { open.toggle() } label: { FoldHeading(lead: notes.heading, who: notes.who, open: open) }
                .buttonStyle(.plain)
            if open {
                ForEach(Array(notes.notes.enumerated()), id: \.offset) { (_, n: NoteView) in
                    HStack(spacing: 6) {
                        WhoLabel(who: n.who)
                        if !n.time.isEmpty { Text("· " + n.time) }
                        if n.later { LaterPill() }
                    }
                    .font(.subheadline).foregroundStyle(.secondary)
                    Text(MarkdownView.inline(n.text))
                        .padding(.horizontal, 12).padding(.vertical, 8)
                        .background(.quaternary.opacity(0.5), in: .rect(cornerRadius: 16))
                        .textSelection(.enabled)
                        .padding(.leading, 48)
                }
            }
            if !foot.isEmpty || onRunNow != nil {
                HStack(spacing: 8) {
                    if !foot.isEmpty { Text(foot).foregroundStyle(.tertiary) }
                    if notes.later { LaterPill() }
                    if let onRunNow { Button(tr("Run now"), action: onRunNow).foregroundStyle(.secondary) }
                }
                .font(.caption)
            }
        }
        .frame(maxWidth: .infinity, alignment: .trailing)
    }
}

/// What the chat's last run offers under why it failed (Android's FailActions): Try again where botdot takes it, the
/// Chief, asked what stopped it, and Details: what was said, and its steps unfolded.
struct FailActionsView: View {
    let fail: FailOffer
    let onRetry: () -> Void
    let onFix: (String) -> Void
    let onSteps: () -> Void
    @State private var open = false

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Flow(spacing: 8, lineSpacing: 8) {
                if fail.retry { Button(tr("Try again"), action: onRetry).buttonStyle(.borderedProminent) }
                Button(tr("Ask the Chief to fix it")) { onFix(fail.ask) }.buttonStyle(.bordered)
                Button(tr("Details")) { open.toggle(); if open { onSteps() } }.buttonStyle(.borderless).foregroundStyle(.secondary)
                    .padding(.vertical, 7) // on one line with the buttons beside it
            }
            .font(.subheadline)
            if open, let detail = fail.detail {
                Text(detail).font(.caption.monospaced()).foregroundStyle(.secondary).textSelection(.enabled)
            }
        }
    }
}

/// A note the wake gate held for the bot's next run (ADR 083): it woke nothing.
struct LaterPill: View {
    var body: some View {
        Text(tr("Later")).font(.caption).foregroundStyle(.secondary)
            .padding(.horizontal, 8).padding(.vertical, 1)
            .background(.quaternary.opacity(0.5), in: .capsule)
    }
}

/// What the bot watches (ADR 248), at the end of its chat on its side: what, until when, and ✕ that stops it.
struct WatchChipsView: View {
    let watches: [Watch]
    let onStop: (String) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            ForEach(watches, id: \.id) { w in
                HStack(spacing: 8) {
                    Image(systemName: "eye").font(.caption).foregroundStyle(.secondary)
                    Text(w.name).font(.caption.weight(.semibold)).lineLimit(1)
                    Text(tr("until {time}", ["time": BotChatKt.chatClock(iso: w.until)])).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                    Button { onStop(w.id) } label: { Image(systemName: "xmark").font(.caption) }
                        .buttonStyle(.plain).foregroundStyle(.secondary)
                        .frame(width: 32, height: 32)
                        .accessibilityLabel(tr("Stop watching {name}", ["name": w.name]))
                }
                .padding(.leading, 12).padding(.trailing, 4)
                .background(.quaternary.opacity(0.5), in: .capsule)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// A message a run read while it worked (ADR 040): the owner's bubble with "Steered · 13:52" under it; a teammate's
/// (#1278) folded as "Message from Coder ›", the same words under it once open.
struct SteeredRow: View {
    let steered: SteeredView
    @State private var open = false

    var body: some View {
        VStack(alignment: .trailing, spacing: 4) {
            if let from = steered.from {
                Button { open.toggle() } label: { FoldHeading(lead: tr("Message from"), who: [from], open: open, peek: steered.peek) }
                    .buttonStyle(.plain)
                if open {
                    Mine(text: steered.text, files: steered.attachments, waiting: false, owners: false)
                    Text(steered.foot).font(.caption).foregroundStyle(.tertiary)
                }
            } else {
                Mine(text: steered.text, files: steered.attachments, waiting: false)
                Text(steered.foot).font(.caption).foregroundStyle(.tertiary)
            }
        }
        .frame(maxWidth: .infinity, alignment: .trailing)
        .padding(.leading, steered.from == nil ? 0 : 48)
    }
}

/// An empty chat (#727), as Android's EmptyChat: the bot's head and name in the middle, the message box right under
/// them and its jobs under it as chips, a tap runs one now.
struct EmptyChatView<Box: View>: View {
    let name: String
    let color: String?
    let state: String
    let outfit: Kotlinx_serialization_jsonJsonElement?
    let jobs: [JobChip]
    let onJob: (String) -> Void
    @ViewBuilder let box: () -> Box
    @Environment(\.chatFigure) private var figure

    var body: some View {
        VStack(spacing: 0) {
            Spacer()
            if let figure {
                BotFigureView(def: figure, color: color, state: state, outfit: outfit, dark: true)
                    .frame(width: 56, height: 56)
            }
            Text(name).font(.title3.weight(.semibold)).multilineTextAlignment(.center)
                .padding(.top, 16).padding(.bottom, 8).padding(.horizontal, 24)
            box()
            if !jobs.isEmpty {
                Flow(spacing: 8, lineSpacing: 8) {
                    ForEach(jobs, id: \.id) { j in
                        Button { onJob(j.id) } label: {
                            Text(j.name).font(.subheadline).lineLimit(1)
                                .padding(.horizontal, 12).padding(.vertical, 8)
                                .background(.quaternary.opacity(0.5), in: .capsule)
                        }
                        .buttonStyle(.plain)
                        .accessibilityIdentifier("empty-job-\(j.id)")
                    }
                }
                .frame(maxWidth: .infinity) // centred, as Android's
                .padding(.horizontal)
            }
            Spacer()
        }
    }
}
