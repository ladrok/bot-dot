import SwiftUI
import BotdotShared

// Home's keys on the iPhone, as Android's phone Home (KeypadSections in KeypadView.kt, #498, #636): the list's own order
// cut into pages (HomeState.sections), the pinned keys first with no heading, then each category's name over its keys,
// side by side as they fit. A key is a head and a name with no frame, and a line under the name says its state. What a
// key says, which keys "Waiting on me" keeps and where a dropped key lands are the shared layer's.

/** The grid of a phone's keys (the shared KeyGrid): how wide each key is in a row [width] wide. */
enum KeyGrid {
    static let gap = CGFloat(BotdotShared.KeyGrid.shared.GAP)

    static func keyWidth(_ width: CGFloat) -> CGFloat {
        let grid = BotdotShared.KeyGrid.shared
        return CGFloat(grid.keyWidth(width: Float(width), gap: Float(gap), columns: grid.columns(width: Float(width))))
    }
}

/**
 * The sections of keys: Pinned's keys in the first row, then each page with its heading, which folds it (#171). A key opens
 * what it leads to ([open]); pressed, held and dragged onto another key or a heading, it takes that place ([drop]; nil:
 * nothing moves, as with "Waiting on me").
 */
struct KeySections: View {
    let state: HomeState
    let figure: FigureDef?
    let width: CGFloat
    let open: (KeypadKey) -> Void
    let fold: (Keypad.Page) -> Void
    let drop: ((KeypadKey, ListLayoutPlace) -> Void)?

    var body: some View {
        let pages = state.sections
        let keyWidth = KeyGrid.keyWidth(width)
        VStack(alignment: .leading, spacing: 16) {
            ForEach(Array(pages.enumerated()), id: \.offset) { i, page in
                if page.kind == .pinned { keys(page, i, keyWidth) }
            }
            Flow(spacing: KeyGrid.gap, lineSpacing: 16) {
                ForEach(Array(pages.enumerated()), id: \.offset) { i, page in
                    if page.kind != .pinned {
                        VStack(alignment: .leading, spacing: 4) {
                            heading(page, i)
                            if !state.isFolded(page: page) { keys(page, i, keyWidth) }
                        }
                    }
                }
            }
        }
        .frame(width: width, alignment: .leading)
    }

    private func keys(_ page: Keypad.Page, _ i: Int, _ keyWidth: CGFloat) -> some View {
        Flow(spacing: KeyGrid.gap, lineSpacing: 4) {
            ForEach(Array(page.keys.enumerated()), id: \.element.id) { n, key in
                let quiet = QuietKey(key: key, state: state, figure: figure, width: keyWidth) { open(key) }
                if let drop {
                    quiet
                        .draggable(key.id)
                        .dropDestination(for: String.self) { ids, _ in dropped(ids, on: i, at: n, drop) }
                } else {
                    quiet
                }
            }
        }
    }

    /** A page's name over its keys; a category's folds it, folded with a chevron and a green dot while one of its bots works. */
    @ViewBuilder
    private func heading(_ page: Keypad.Page, _ i: Int) -> some View {
        let folds = Keypad.shared.foldName(page: page) != nil
        let folded = state.isFolded(page: page)
        let label = HStack(spacing: 8) {
            if folds && folded { Image(systemName: "chevron.right").font(.caption2).foregroundStyle(.tertiary) }
            Text(page.name).font(.caption).foregroundStyle(.secondary).lineLimit(1)
            if state.foldedWorks(page: page) {
                Circle().fill(.green).frame(width: 6, height: 6).accessibilityLabel(tr("Working"))
            }
        }
        .padding(.horizontal, 4)
        .padding(.bottom, 4)
        .contentShape(.rect)
        Group {
            if folds {
                Button { fold(page) } label: { label }
                    .buttonStyle(.plain)
                    .accessibilityHint(folded ? tr("Show this category") : tr("Hide this category"))
            } else {
                label
            }
        }
        .dropDestination(for: String.self) { ids, _ in
            guard let drop else { return false }
            return dropped(ids, on: i, at: nil, drop)
        }
    }

    /** A key let go on the page [i], before its key [at] (nil: on its heading, last there): the shared layer says where it lands. */
    private func dropped(_ ids: [String], on i: Int, at: Int?, _ drop: (KeypadKey, ListLayoutPlace) -> Void) -> Bool {
        state.dropped(ids, on: i, at: at, drop)
    }
}

/**
 * A quiet key (#636): the head (a group's members' heads), the name under it on two lines, and under that its status line
 * (#664): a dot in its state's colour and the status's words, or what it does while it works. Working, it stands on a light
 * ground. Only Needs you is loud (#724): amber words of weight 600.
 */
struct QuietKey: View {
    let key: KeypadKey
    let state: HomeState
    let figure: FigureDef?
    let width: CGFloat
    let tap: () -> Void

    var body: some View {
        let status = state.status(key: key)
        let loud = Keypad.shared.loud(kind: status.kind)
        Button(action: tap) {
            VStack(spacing: 0) {
                KeyHead(key: key, state: state, figure: figure, size: 40)
                Spacer().frame(height: 8)
                // Always two lines tall, so the status lines of a row stand level.
                Text(name).font(.caption).multilineTextAlignment(.center).lineLimit(2, reservesSpace: true)
                    .foregroundStyle(.primary)
                HStack(alignment: .top, spacing: 6) {
                    Circle().fill(Self.dot(status.kind)).frame(width: 6, height: 6).padding(.top, 4)
                    Text(state.keyState(key: key)).font(.caption.weight(loud ? .semibold : .regular))
                        .foregroundStyle(loud ? Color.orange : .secondary).lineLimit(2).multilineTextAlignment(.center)
                }
                .padding(.top, 4)
            }
            .padding(.horizontal, 6)
            .padding(.vertical, 12)
            .frame(width: width)
            .background(status.kind == .working ? AnyShapeStyle(.quaternary.opacity(0.6)) : AnyShapeStyle(.clear), in: .rect(cornerRadius: 12))
            .contentShape(.rect(cornerRadius: 12))
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(name)
        .accessibilityValue(state.keyState(key: key))
        .accessibilityAddTraits(.isButton)
        .accessibilityIdentifier("key-" + key.id)
    }

    private var name: String {
        switch onEnum(of: key) {
        case .ofBot(let k): k.bot.name
        case .ofGroup(let k): k.group.name
        }
    }

    /** The colour of the dot beside a status's words: green while it works or is done, amber when it needs the owner, blue with new replies, red when it failed, grey when idle. */
    static func dot(_ kind: Keypad.StatusKind) -> Color {
        switch kind {
        case .working, .done: .green
        case .needs: .orange
        case .unread: .blue
        case .failed: .red
        case .idle: Color(.systemGray4)
        }
    }
}

/** The head on a key: the bot's figure, or a group's first three members' heads, as Android's GroupPicture. */
struct KeyHead: View {
    let key: KeypadKey
    let state: HomeState
    let figure: FigureDef?
    let size: CGFloat

    var body: some View {
        Group {
            switch onEnum(of: key) {
            case .ofBot(let k):
                head(k.bot.color, k.bot.state, k.bot.outfit, size)
            case .ofGroup(let k):
                let members = Array(Groups.shared.members(g: k.group, bots: state.bots ?? []).prefix(3))
                ZStack {
                    switch members.count {
                    case 0: head(GroupLines.shared.GONE_COLOR, "idle", nil, size)
                    case 1: head(members[0].color, members[0].state, members[0].outfit, size)
                    case 2:
                        head(members[0].color, members[0].state, members[0].outfit, size * 2 / 3).frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
                        head(members[1].color, members[1].state, members[1].outfit, size * 2 / 3).frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottomTrailing)
                    default:
                        head(members[0].color, members[0].state, members[0].outfit, size * 4 / 7).frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
                        head(members[1].color, members[1].state, members[1].outfit, size * 4 / 7).frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottomLeading)
                        head(members[2].color, members[2].state, members[2].outfit, size * 4 / 7).frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottomTrailing)
                    }
                }
            }
        }
        .frame(width: size, height: size)
    }

    @ViewBuilder
    private func head(_ color: String?, _ figState: String, _ outfit: Kotlinx_serialization_jsonJsonElement?, _ side: CGFloat) -> some View {
        if let figure {
            FigureView(drawing: FigurePaint.shared.figure(def: figure, color: color, state: figState, outfit: outfit, dark: Look.dark)).frame(width: side, height: side)
        } else {
            Color.clear.frame(width: side, height: side)
        }
    }
}

/** "All" or "Waiting on me" (#2074), with how many keys wait: the keys of what waits on the owner, kept on this phone. */
struct WaitingSwitch: View {
    let on: Bool
    let count: Int
    let change: (Bool) -> Void

    var body: some View {
        HStack(spacing: 0) {
            ForEach([false, true], id: \.self) { waiting in
                let picked = waiting == on
                Button { change(waiting) } label: {
                    HStack(spacing: 4) {
                        Text(waiting ? tr("Waiting on me") : tr("All")).font(.caption.weight(picked ? .semibold : .regular)).lineLimit(1)
                            .foregroundStyle(picked ? .primary : .secondary)
                        if waiting && count > 0 { Text("\(count)").font(.caption).foregroundStyle(.blue) }
                    }
                    .frame(maxWidth: .infinity, minHeight: 36)
                    .background(picked ? AnyShapeStyle(.background) : AnyShapeStyle(.clear), in: .rect(cornerRadius: 8))
                    .contentShape(.rect)
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(picked ? .isSelected : [])
            }
        }
        .padding(4)
        .background(.quaternary.opacity(0.6), in: .rect(cornerRadius: 12))
        .accessibilityIdentifier("waiting-switch")
    }
}

/** Waiting on me, with nothing that waits: it says so, and Show all turns the switch off. */
struct NothingWaits: View {
    let showAll: () -> Void

    var body: some View {
        HStack {
            Text(tr("No bot waits on you.")).font(.subheadline).foregroundStyle(.secondary)
            Button(tr("Show all"), action: showAll).font(.subheadline.weight(.semibold)).buttonStyle(.plain).frame(minHeight: 44)
            Spacer(minLength: 0)
        }
        .accessibilityIdentifier("nothing-waits")
    }
}

/**
 * The catch-up line (CatchUp, ADR 299): one quiet line over the Chief's field, in the server's words; a tap opens what it
 * points to. It is botdot's state line, not a message: no dot, no sound, in no chat.
 */
struct CatchUpRow: View {
    let line: CatchUpLine
    let tap: () -> Void

    var body: some View {
        Button(action: tap) {
            Text(line.text).font(.caption).foregroundStyle(.secondary).lineLimit(1).truncationMode(.tail)
                .frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 16).padding(.vertical, 4).contentShape(.rect)
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("catch-up")
    }
}

/** The Chief's field at the foot of Home: its head and name, and its new replies; a tap opens its chat. */
struct ChiefField: View {
    let name: String
    let busy: Bool
    let unread: Int
    let figure: FigureDef?
    let tap: () -> Void

    var body: some View {
        Button(action: tap) {
            HStack(spacing: 12) {
                if let figure {
                    FigureView(drawing: FigurePaint.shared.figure(def: figure, color: ChiefColorKt.CHIEF_COLOR, state: busy ? "working" : "idle", outfit: FigureDef.companion.CHIEF, dark: Look.dark))
                        .frame(width: 28, height: 28)
                }
                Text(name).foregroundStyle(.tertiary).lineLimit(1)
                Spacer(minLength: 0)
                let dots = Int(Unread.shared.dots(unread: Int32(unread)))
                if dots > 0 {
                    HStack(spacing: 4) {
                        ForEach(0..<dots, id: \.self) { _ in Circle().fill(ContactRow.tint(ChiefColorKt.CHIEF_COLOR)).frame(width: 7, height: 7) }
                    }
                    .accessibilityElement()
                    .accessibilityLabel(dots == 1 ? tr("New reply") : tr("New replies"))
                }
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 8)
            .background(.regularMaterial, in: .capsule)
            .contentShape(.capsule)
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("chief-field")
    }
}

/** Its children in rows, as many to a row as fit, each row starting at the leading edge: Android's FlowRow. Its width is that of its widest row. */
struct Flow: Layout {
    var spacing: CGFloat
    var lineSpacing: CGFloat

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let rows = arrange(proposal.width ?? .infinity, subviews)
        let width = rows.map { $0.width }.max() ?? 0
        let height = rows.map { $0.height }.reduce(0, +) + lineSpacing * CGFloat(max(0, rows.count - 1))
        return CGSize(width: width, height: height)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var y = bounds.minY
        for row in arrange(bounds.width, subviews) {
            var x = bounds.minX
            for i in row.items {
                let size = subviews[i].sizeThatFits(ProposedViewSize(width: bounds.width, height: nil))
                subviews[i].place(at: CGPoint(x: x, y: y), proposal: ProposedViewSize(size))
                x += size.width + spacing
            }
            y += row.height + lineSpacing
        }
    }

    private struct Row { var items: [Int] = []; var width: CGFloat = 0; var height: CGFloat = 0 }

    private func arrange(_ width: CGFloat, _ subviews: Subviews) -> [Row] {
        var rows: [Row] = []
        var row = Row()
        for i in subviews.indices {
            let size = subviews[i].sizeThatFits(ProposedViewSize(width: width, height: nil))
            if size.width == 0 && size.height == 0 { continue } // an empty child (a page drawn elsewhere) takes no room
            let at = row.items.isEmpty ? 0 : row.width + spacing
            if !row.items.isEmpty && at + size.width > width {
                rows.append(row)
                row = Row()
            }
            row.width = (row.items.isEmpty ? 0 : row.width + spacing) + size.width
            row.height = max(row.height, size.height)
            row.items.append(i)
        }
        if !row.items.isEmpty { rows.append(row) }
        return rows
    }
}

extension HomeState {
    /// A key or a row dropped on the page [i], before the one at [at] (nil: last): where it lands is the shared rule's
    /// (HomeState.drop); nil there, it stays.
    func dropped(_ ids: [String], on i: Int, at: Int?, _ drop: (KeypadKey, ListLayoutPlace) -> Void) -> Bool {
        guard let id = ids.first, let key = sections.flatMap({ $0.keys }).first(where: { $0.id == id }) else { return false }
        guard let place = self.drop(key: key, to: Int32(i), at: at.map { KotlinInt(int: Int32($0)) }) else { return false }
        drop(key, place)
        return true
    }
}
