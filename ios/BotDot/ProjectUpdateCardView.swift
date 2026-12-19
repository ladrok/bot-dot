import SwiftUI
import Observation
import BotdotShared

/// Where a project update's rows open (Android's ProjectUpdateWays), given once by Home, where the screens are:
/// [open] takes a route ("bot/<id>", "group/<id>", "chief/<id>", "needs"), [project] a project's id (its page). [bots]
/// are the rows' heads; [cards] the cards that wait in Needs you now with where each opens (nil until read) and, with
/// [groups], what a Needs you row follows.
struct ProjectUpdateWays {
    let bots: [Bot]?
    let groups: [BotdotShared.Group]?
    let cards: [String: String]?
    /// How the bots' heads are drawn; nil until Home has it.
    let figure: FigureDef?
    let open: (String) -> Void
    let project: (String) -> Void
}

/// The chat a card is drawn in (Android's ChatHere): [route] as the rows' destinations are; a row that points to it
/// reads Reply, and [reply] takes the owner to its newest message and its box.
struct ChatHere {
    let route: String
    let reply: (String, String) -> Void
}

extension EnvironmentValues {
    @Entry var projectUpdateWays: ProjectUpdateWays? = nil
    @Entry var chatHere: ChatHere? = nil
}

/// A project update as one card of the block kit (Android's ProjectUpdateCardUi; #1755): the head, the status pills,
/// and, once unfolded, only the sections that have something and the one faint line for the rest. What each row says
/// and where it goes is the shared ProjectUpdateCard's; this only draws it.
struct ProjectUpdateCardView: View {
    let card: ProjectUpdateCard
    /// The update's delivery key: it keeps the card unfolded while the owner scrolls.
    let key: String
    @Environment(\.projectUpdateWays) private var ways
    @Environment(\.chatHere) private var here
    private let unfolded = UnfoldedUpdates.shared

    private var open: Bool { card.hasBody && unfolded.keys.contains(key) }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            head
            if !card.pills.isEmpty {
                Flow(spacing: 8, lineSpacing: 8) { ForEach(Array(card.pills.enumerated()), id: \.offset) { _, p in UpdatePill(level: p.level, text: p.text) } }
                    .padding(.horizontal, 16).padding(.bottom, 16)
            }
            if open { sections }
        }
        .background(Color(.secondarySystemBackground), in: .rect(cornerRadius: 16))
        .overlay(RoundedRectangle(cornerRadius: 16).stroke(Color(.separator), lineWidth: 0.5))
        .accessibilityIdentifier("project-update")
    }

    private var head: some View {
        HStack(spacing: 8) {
            Button { toggle() } label: {
                HStack(spacing: 12) {
                    Image(systemName: "chart.bar").font(.footnote).foregroundStyle(.secondary)
                        .frame(width: 32, height: 32).background(Color(.tertiarySystemFill), in: .rect(cornerRadius: 8))
                    VStack(alignment: .leading, spacing: 2) {
                        Text(card.projectName).fontWeight(.semibold).foregroundStyle(.primary).lineLimit(2)
                        Text(card.subtitle).font(.caption).foregroundStyle(.secondary)
                    }
                    Spacer(minLength: 0)
                    if card.hasBody {
                        Image(systemName: "chevron.down").foregroundStyle(.tertiary).rotationEffect(.degrees(open ? 180 : 0))
                    }
                }
                .frame(minHeight: 48).contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .allowsHitTesting(card.hasBody)
            .accessibilityRemoveTraits(card.hasBody ? [] : .isButton)
            .accessibilityValue(card.hasBody ? (open ? tr("Unfolded") : tr("Folded")) : "")
            if !card.projectId.isEmpty, let ways {
                Button { ways.project(card.projectId) } label: {
                    HStack(spacing: 2) { Text(tr("Board")).font(.subheadline); Image(systemName: "chevron.right").font(.caption) }
                        .foregroundStyle(.secondary).frame(minHeight: 48).padding(.horizontal, 8).contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            }
        }
        .padding(.leading, 16).padding(.trailing, 8).padding(.vertical, 12)
    }

    @ViewBuilder
    private var sections: some View {
        let route = here?.route
        if !card.needs.isEmpty {
            UpdateSection(title: tr("Needs you")) {
                ForEach(Array(card.needs.enumerated()), id: \.offset) { _, x in
                    let a = ProjectUpdateCard.companion.need(x: x, cards: ways?.cards, bots: ways?.bots, groups: ways?.groups, here: route)
                    UpdateCallout(level: "warn", title: tr("{name} asks", ["name": x.name]), text: x.text, act: a, primary: true, onTap: tap(a, x))
                }
            }
        }
        if !card.blockers.isEmpty {
            UpdateSection(title: tr("Blockers")) {
                ForEach(Array(card.blockers.enumerated()), id: \.offset) { _, x in
                    let a = ProjectUpdateCard.companion.blocker(x: x, here: route)
                    UpdateCallout(level: "err", title: tr("{name} failed", ["name": x.name]), text: x.text, act: a, primary: false, onTap: tap(a, x))
                }
            }
        }
        if !card.goals.isEmpty {
            UpdateSection(title: tr("Goals")) {
                ForEach(Array(card.goals.enumerated()), id: \.offset) { _, g in
                    VStack(alignment: .leading, spacing: 8) {
                        HStack(alignment: .lastTextBaseline, spacing: 4) {
                            Text(g.name)
                            Spacer(minLength: 8)
                            Text(g.value).fontWeight(.semibold)
                            if !g.of.isEmpty { Text(g.of).font(.caption).foregroundStyle(.tertiary) }
                        }
                        if let ratio = g.ratio { UpdateBar(ratio: CGFloat(ratio.floatValue), color: Board.level(ProjectUpdateCard.companion.barLevel(level: g.level))) }
                    }
                }
            }
        }
        if !card.done.isEmpty {
            UpdateSection(title: tr("Done"), count: card.done.count) {
                ForEach(Array(card.done.enumerated()), id: \.offset) { _, t in
                    HStack(alignment: .top, spacing: 12) {
                        Image(systemName: "checkmark").font(.caption2.weight(.bold)).foregroundStyle(.green)
                            .frame(width: 24, height: 24).background(Color.green.opacity(0.14), in: Circle())
                        UpdateText(text: t)
                    }
                }
            }
        }
        if !card.work.isEmpty {
            UpdateSection(title: tr("In progress"), count: card.work.count) {
                ForEach(Array(card.work.enumerated()), id: \.offset) { _, x in
                    let pill = ProjectUpdateCard.companion.statePill(state: x.state)
                    UpdateRow(row: x, head: ProjectUpdateCard.companion.head(x: x, bots: ways?.bots), figure: ways?.figure, onTap: tap(ProjectUpdateCard.companion.row(x: x, here: route), x)) {
                        UpdatePill(level: pill.level, text: pill.text)
                    }
                }
            }
        }
        if !card.decisions.isEmpty {
            UpdateSection(title: tr("Decisions")) {
                ForEach(Array(card.decisions.enumerated()), id: \.offset) { _, t in UpdateText(text: t) }
            }
        }
        if !card.replies.isEmpty {
            UpdateSection(title: tr("Latest replies"), count: card.replies.count) {
                ForEach(Array(card.replies.enumerated()), id: \.offset) { _, x in
                    UpdateRow(row: x, head: ProjectUpdateCard.companion.head(x: x, bots: ways?.bots), figure: ways?.figure, onTap: tap(ProjectUpdateCard.companion.row(x: x, here: route), x),
                              when: BotChatKt.chatClock(iso: x.at)) {
                        Image(systemName: "chevron.right").font(.caption).foregroundStyle(.tertiary)
                    }
                }
            }
        }
        ForEach(Array(([card.quiet].compactMap { $0 } + card.notes).enumerated()), id: \.offset) { _, line in
            Text(line).font(.caption).foregroundStyle(.tertiary).frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, 16).padding(.vertical, 12)
        }
    }

    /// What a row's tap does (the shared Act): this chat's newest message and box, the route it opens, or nothing.
    private func tap(_ a: ProjectUpdateCard.Act, _ row: ProjectUpdateCard.Row) -> (() -> Void)? {
        if a.reply, let here { return { here.reply(row.name, row.text) } }
        guard let to = a.opens, let ways else { return nil }
        return { ways.open(to) }
    }

    private func toggle() {
        withAnimation(.snappy) { unfolded.toggle(key) }
    }
}

/// The project updates the owner unfolded, by delivery key: kept while the app runs, so a card stays open as the chat
/// scrolls it out of sight and back (Android's rememberSaveable).
@MainActor
@Observable
final class UnfoldedUpdates {
    static let shared = UnfoldedUpdates()
    private(set) var keys: Set<String> = []

    func toggle(_ key: String) {
        if keys.contains(key) { keys.remove(key) } else { keys.insert(key) }
    }
}

/// The block kit's colours for a level: its words and its soft background (Android's levelColors).
private func levelColors(_ level: String) -> (Color, Color) {
    let c = Board.level(level)
    return BoardKit.shared.level(l: level) == "plan" ? (.secondary, Color(.tertiarySystemFill)) : (c, c.opacity(0.14))
}

/// A status pill: its words in the kit's level, with a dot (never colour alone).
private struct UpdatePill: View {
    let level: String
    let text: String

    var body: some View {
        let (fg, bg) = levelColors(level)
        HStack(spacing: 8) {
            Circle().fill(fg).frame(width: 6, height: 6)
            Text(text).font(.caption).foregroundStyle(fg).lineLimit(1)
        }
        .padding(.horizontal, 12).padding(.vertical, 4)
        .background(bg, in: Capsule())
    }
}

/// A section under a hairline: its heading, its count, its rows.
private struct UpdateSection<Content: View>: View {
    let title: String
    var count: Int? = nil
    @ViewBuilder let content: Content

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 8) {
                Text(title).font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                if let count { Text("\(count)").font(.caption).foregroundStyle(.tertiary) }
            }
            .accessibilityAddTraits(.isHeader)
            content
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 16).padding(.top, 12).padding(.bottom, 16)
        .overlay(alignment: .top) { Rectangle().fill(Color(.separator)).frame(height: 0.5) }
    }
}

/// The kit's callout with its button: Needs you (warn, Open card) and Blockers (err, Open chat); one that no longer
/// waits is faded, says so, and has no button.
private struct UpdateCallout: View {
    let level: String
    let title: String
    let text: String
    let act: ProjectUpdateCard.Act
    let primary: Bool
    let onTap: (() -> Void)?

    var body: some View {
        let (fg, bg) = levelColors(level)
        HStack(spacing: 12) {
            VStack(alignment: .leading, spacing: 4) {
                Text(title).fontWeight(.semibold).foregroundStyle(fg)
                UpdateText(text: text, lines: nil)
                if let gone = act.gone { Text(gone).font(.caption).foregroundStyle(.secondary) }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            if let onTap {
                Button(action: onTap) {
                    Text(act.button).font(.subheadline.weight(.semibold)).lineLimit(1)
                        .padding(.horizontal, 16).frame(minHeight: 48)
                        .foregroundStyle(primary ? Color(.systemBackground) : .primary)
                        .background(primary ? Color.primary : Color(.tertiarySystemFill), in: Capsule())
                }
                .buttonStyle(.plain)
            }
        }
        .padding(.horizontal, 16).padding(.vertical, 12)
        .background(bg, in: .rect(cornerRadius: 16))
        .opacity(act.gone != nil ? 0.5 : 1)
    }
}

/// A goal's bar: [ratio] of the width in [color] on the sunk track.
private struct UpdateBar: View {
    let ratio: CGFloat
    let color: Color

    var body: some View {
        Capsule().fill(Color(.tertiarySystemFill)).frame(height: 6)
            .overlay(alignment: .leading) {
                GeometryReader { g in Capsule().fill(color).frame(width: g.size.width * min(max(ratio, 0), 1)) }
            }
    }
}

/// Markdown as a reply's preview is drawn (the shared previewLines): its lines styled, at most [lines] of them; never markup.
private struct UpdateText: View {
    let text: String
    var lines: Int? = 2
    var secondary = false

    var body: some View {
        let shown = MarkdownKt.previewLines(src: text).enumerated().reduce(into: AttributedString()) { out, l in
            if l.offset > 0 { out += AttributedString("\n") }
            out += MarkdownView.inline(l.element)
        }
        Text(shown).foregroundStyle(secondary ? .secondary : .primary).lineLimit(lines).frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// A row of In progress or Latest replies: its head, its name, its words, and [trailing]; a tap opens its chat.
private struct UpdateRow<Trailing: View>: View {
    let row: ProjectUpdateCard.Row
    let head: Overviews.Head?
    let figure: FigureDef?
    let onTap: (() -> Void)?
    var when: String = ""
    @ViewBuilder let trailing: Trailing

    var body: some View {
        Button { onTap?() } label: {
            HStack(alignment: .top, spacing: 12) {
                face.frame(width: 24, height: 24)
                VStack(alignment: .leading, spacing: 2) {
                    HStack(alignment: .lastTextBaseline, spacing: 8) {
                        Text(row.name).fontWeight(.semibold).foregroundStyle(.primary)
                        if !when.isEmpty { Text(when).font(.caption).foregroundStyle(.tertiary) }
                    }
                    if row.text.isEmpty {
                        Text(ProjectUpdateCard.companion.statePill(state: row.state).text).foregroundStyle(.secondary)
                    } else {
                        UpdateText(text: row.text, secondary: true)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                trailing
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .allowsHitTesting(onTap != nil)
        .accessibilityRemoveTraits(onTap != nil ? [] : .isButton)
    }

    @ViewBuilder
    private var face: some View {
        if let head {
            switch onEnum(of: head) {
            case .of(let h): ProjectHead(bot: h.bot, figure: figure, size: 24)
            case .chief: figure.map { FigureView(drawing: FigurePaint.shared.small(def: $0, color: ChiefColorKt.CHIEF_COLOR, outfit: FigureDef.companion.CHIEF, dark: Look.dark)) }
            case .you: YouHead(size: 24)
            case .unknown: Color.clear
            }
        } else {
            Circle().fill(Color(.tertiarySystemFill))
        }
    }
}
