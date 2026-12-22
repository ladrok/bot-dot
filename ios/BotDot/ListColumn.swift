import SwiftUI
import BotdotShared

// The list beside the chat on the iPad (#2415), as the Android app's wide list (ListPanel.kt, ADR 283): the Board, the
// Chief of Staff and Needs you first, then the pages of Keypad.pages, each bot and group a row with its head, its name
// and its status line. How much of a row shows is ListWidth.shows of the list's width: everything, the names, or the
// heads alone. The rows' order, status and where a dropped row lands are the shared HomeState's.

struct ListColumn: View {
    let state: HomeState
    let figure: FigureDef?
    let shows: ListWidth.Shows
    /// The row whose chat stands beside the list: a key's id, or the Chief's (SettingsPanel.CHIEF).
    let active: String?
    let error: String?
    /// The shared rooms' row (its words after the title), nil where this botdot has none.
    let rooms: String?
    let ways: Ways
    /// A hardware keyboard's digits open the rows (HardwareKeys.swift): each row shows its own.
    @Environment(\.keypadDigits) private var digits

    /// What the list's taps lead to; Home opens each beside the list.
    struct Ways {
        let board: () -> Void
        let chief: () -> Void
        /// The Chief's chat of this id: the first question's card, on an empty Home.
        let chiefChat: (String) -> Void
        let needs: () -> Void
        let rooms: () -> Void
        let catchUp: (CatchUpLine) -> Void
        let open: (KeypadKey) -> Void
        let fold: (Keypad.Page) -> Void
        /// nil: nothing moves, as with "Waiting on me".
        let drop: ((KeypadKey, ListLayoutPlace) -> Void)?
        let waiting: (Bool) -> Void
    }

    private var figures: Bool { shows == .figures }

    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 2) {
                if let error {
                    Text(error).font(figures ? .caption2 : .subheadline).foregroundStyle(.red).padding(figures ? 8 : 16).accessibilityIdentifier("error")
                }
                topGroup
                if let rooms, !figures {
                    Button(action: ways.rooms) {
                        Text("\(Text(RoomWords.shared.TITLE).bold())\(Text(rooms.isEmpty ? "" : " · " + rooms).foregroundStyle(.orange))").lineLimit(1)
                            .frame(maxWidth: .infinity, alignment: .leading).contentShape(.rect)
                    }
                    .buttonStyle(.plain)
                    .padding(.horizontal, 16).padding(.vertical, 8)
                    .accessibilityIdentifier("rooms")
                }
                if !state.keypad.isEmpty && !figures {
                    WaitingSwitch(on: state.waitingOnly, count: Int(state.waitingCount), change: ways.waiting).padding(.horizontal, 8).padding(.vertical, 4)
                }
                if state.nothingWaits(open: active) && !figures { NothingWaits { ways.waiting(false) }.padding(.horizontal, 16) }
                if let first = state.homeQuestion, !figures {
                    HomeQuestionCard(chat: first, chiefName: state.chiefName, figure: figure, open: ways.chiefChat).padding(16)
                } else if state.bots != nil && state.keypad.isEmpty && !figures {
                    Text(tr("No bots yet. Ask the Chief of Staff to make one.")).foregroundStyle(.secondary).padding(16)
                }
                pages
            }
            .padding(.vertical, 8)
        }
        .accessibilityIdentifier("panel-list")
    }

    /// The top group, as the web page's: the Board, the Chief and Needs you with how many wait; under it a line.
    @ViewBuilder
    private var topGroup: some View {
        NavRow(name: BoardWords.shared.NAME, active: active == WideLayout.BOARD, shows: shows, tag: "nav-board", action: ways.board) {
            Image(systemName: "square.grid.2x2").font(.title3).foregroundStyle(.secondary)
        } after: { EmptyView() }
        NavRow(name: state.chiefName, active: active == SettingsPanel.shared.CHIEF, shows: shows, tag: "nav-chief", action: ways.chief) {
            if let figure {
                BotFigureView(def: figure, color: ChiefColorKt.CHIEF_COLOR, state: state.chiefBusy ? "working" : "idle", outfit: FigureDef.companion.CHIEF, dark: Look.dark)
            }
        } after: { UnreadDots(unread: Int(state.chiefUnread), color: ChiefColorKt.CHIEF_COLOR) }
        if let line = state.catchUp, !figures {
            CatchUpRow(line: line) { ways.catchUp(line) }
        }
        NavRow(name: tr("Needs you"), active: false, shows: shows, tag: "nav-needs", action: ways.needs) {
            Image(systemName: "bell").font(.title3).foregroundStyle(.secondary)
        } after: {
            if !state.waiting.isEmpty { CountChip(count: state.waiting.count) }
        }
        Divider().padding(.horizontal, 16).padding(.vertical, 8)
    }

    /// The pages as headed groups of rows, Pinned first and without a heading; a category's heading folds it (#171).
    /// "Waiting on me" keeps the row whose chat stands beside the list: opening it read its replies.
    private var pages: some View {
        ForEach(Array(state.sections(open: active).enumerated()), id: \.offset) { i, page in
            if page.kind != .pinned { heading(page) }
            if !state.isFolded(page: page) {
                ForEach(Array(page.keys.enumerated()), id: \.element.id) { n, key in
                    let row = PanelRow(key: key, state: state, figure: figure, shows: shows, active: key.id == active,
                                       number: digits ? Int(state.digitOf(key: key)) : 0) { ways.open(key) }
                    if let drop = ways.drop {
                        row.draggable(key.id)
                            .dropDestination(for: String.self) { ids, _ in dropped(ids, on: i, at: n, drop) }
                    } else {
                        row
                    }
                }
            }
        }
    }

    /// A page's name, how many keys it holds and a chevron that folds it; folded, a green dot says one of its bots works.
    /// A list of heads has no room for a name: a line stands where the page begins.
    @ViewBuilder
    private func heading(_ page: Keypad.Page) -> some View {
        if figures {
            Divider().padding(.horizontal, 16).padding(.vertical, 8)
        } else {
            let folds = Keypad.shared.foldName(page: page) != nil
            let folded = state.isFolded(page: page)
            Button { if folds { ways.fold(page) } } label: {
                HStack(spacing: 8) {
                    Text(page.name).font(.subheadline).foregroundStyle(.secondary).lineLimit(1)
                    if folds {
                        Image(systemName: "chevron.down").font(.caption2).foregroundStyle(.tertiary).rotationEffect(.degrees(folded ? -90 : 0))
                    }
                    Text("\(page.keys.count)").font(.caption).foregroundStyle(.tertiary)
                    if state.foldedWorks(page: page) {
                        Circle().fill(.green).frame(width: 7, height: 7).accessibilityLabel(tr("Working"))
                    }
                    Spacer(minLength: 0)
                }
                .padding(.horizontal, 16).padding(.top, 12).padding(.bottom, 4)
                .contentShape(.rect)
            }
            .buttonStyle(.plain)
            .disabled(!folds)
            .accessibilityLabel(page.name)
            .accessibilityHint(folds ? (folded ? tr("Show this category") : tr("Hide this category")) : "")
            .dropDestination(for: String.self) { ids, _ in
                guard let drop = ways.drop, let i = state.sections(open: active).firstIndex(of: page) else { return false }
                return dropped(ids, on: i, at: nil, drop)
            }
        }
    }

    private func dropped(_ ids: [String], on i: Int, at: Int?, _ drop: (KeypadKey, ListLayoutPlace) -> Void) -> Bool {
        state.dropped(ids, on: i, at: at, drop)
    }
}

/// A row of the top group (Board, the Chief, Needs you): its mark, its name and what stands after it. [active]: its chat
/// stands beside the list, so the row is raised.
private struct NavRow<Mark: View, After: View>: View {
    let name: String
    let active: Bool
    let shows: ListWidth.Shows
    let tag: String
    let action: () -> Void
    @ViewBuilder let mark: () -> Mark
    @ViewBuilder let after: () -> After

    var body: some View {
        Button(action: action) {
            HStack(spacing: 10) {
                mark().frame(width: 40, height: 40)
                if shows != .figures {
                    Text(name).font(.body.weight(.semibold)).lineLimit(1)
                    Spacer(minLength: 0)
                    after()
                }
            }
            .frame(maxWidth: .infinity, alignment: shows == .figures ? .center : .leading)
            .padding(8)
            .background(active ? AnyShapeStyle(.quaternary) : AnyShapeStyle(.clear), in: .rect(cornerRadius: 12))
            .contentShape(.rect(cornerRadius: 12))
        }
        .buttonStyle(.plain)
        .padding(.horizontal, 8)
        .accessibilityLabel(name)
        .accessibilityAddTraits(active ? .isSelected : [])
        .accessibilityIdentifier(tag)
    }
}

/// A bot's or a group's row: its head, its name with the dots of its new replies, and under the name its status line (a
/// dot in the state's colour and the status's words, or while it works what it does). Names only: no status line. Heads
/// only: the head in the middle, the dots under it. [active]: its chat stands beside the list.
struct PanelRow: View {
    let key: KeypadKey
    let state: HomeState
    let figure: FigureDef?
    let shows: ListWidth.Shows
    let active: Bool
    /// Its digit (1 to 9), shown while a hardware keyboard opens the rows by it (#2437); 0: none.
    var number = 0
    let tap: () -> Void

    var body: some View {
        let status = state.status(key: key)
        let loud = Keypad.shared.loud(kind: status.kind)
        Button(action: tap) {
            Group {
                if shows == .figures {
                    VStack(spacing: 2) {
                        KeyHead(key: key, state: state, figure: figure, size: 40)
                        UnreadDots(unread: status.kind == .needs ? 0 : unread, color: color).frame(height: 9)
                    }
                    .frame(maxWidth: .infinity)
                    .padding(.top, 8).padding(.bottom, 4)
                } else {
                    HStack(spacing: 10) {
                        KeyHead(key: key, state: state, figure: figure, size: 40)
                        VStack(alignment: .leading, spacing: 4) {
                            HStack(spacing: 8) {
                                Text(name).font(.body.weight(.semibold)).lineLimit(1)
                                // What asks the owner says so in its status line: the dots are for what is only new.
                                if status.kind != .needs { UnreadDots(unread: unread, color: color) }
                                if number > 0 {
                                    Spacer(minLength: 0)
                                    Text("\(number)").font(.caption.monospaced()).foregroundStyle(.tertiary)
                                }
                            }
                            if shows == .all {
                                HStack(spacing: 8) {
                                    Circle().fill(QuietKey.dot(status.kind)).frame(width: 6, height: 6)
                                    Text(state.keyState(key: key)).font(.caption.weight(loud ? .semibold : .regular))
                                        .foregroundStyle(loud ? Color.orange : .secondary).lineLimit(1)
                                }
                            }
                        }
                        Spacer(minLength: 0)
                    }
                    .padding(8)
                }
            }
            .background(active ? AnyShapeStyle(.quaternary) : AnyShapeStyle(.clear), in: .rect(cornerRadius: 12))
            .contentShape(.rect(cornerRadius: 12))
        }
        .buttonStyle(.plain)
        .padding(.horizontal, shows == .figures ? 4 : 8)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(name)
        .accessibilityValue(state.keyState(key: key))
        .accessibilityAddTraits(active ? [.isButton, .isSelected] : .isButton)
        .accessibilityIdentifier("row-" + key.id)
    }

    private var name: String { KeypadKeyName.of(key) }

    private var unread: Int {
        switch onEnum(of: key) {
        case .ofBot(let k): Int(k.bot.unread)
        case .ofGroup(let k): Int(k.group.unread)
        }
    }

    private var color: String? {
        switch onEnum(of: key) {
        case .ofBot(let k): k.bot.color
        case .ofGroup(let k): state.groupLine(g: k.group).color
        }
    }
}

/// The dots of new replies (Unread.dots), in the bot's colour.
struct UnreadDots: View {
    let unread: Int
    let color: String?

    var body: some View {
        let dots = Int(Unread.shared.dots(unread: Int32(unread)))
        if dots > 0 {
            HStack(spacing: 4) {
                ForEach(0..<dots, id: \.self) { _ in Circle().fill(ContactRow.tint(color)).frame(width: 7, height: 7) }
            }
            .accessibilityElement()
            .accessibilityLabel(dots == 1 ? tr("New reply") : tr("New replies"))
        }
    }
}

/// How many wait, in an orange capsule (Android's CountChip): the list's Needs you and Home's Needs you tab.
struct CountChip: View {
    let count: Int

    var body: some View {
        Text("\(count)").font(.caption.weight(.semibold)).padding(.horizontal, 8).padding(.vertical, 2)
            .background(.orange.opacity(0.2), in: .capsule).foregroundStyle(.orange)
    }
}
