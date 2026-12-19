import SwiftUI
import BotdotShared

// Home's page in the iPad's main panel (#2415), as the Android app's from 840 dp (HomeMain.kt, ADR 283): the Board's
// tiles, then "Today" with its tabs, Needs you (its cards, answered here as on the Needs you screen) and Activity (today's
// runs, the shared TodayRuns). The tab picked is kept on this device (Settings.homeTab). An empty Home shows the Chief's first
// question in the empty Board's place (HomeQuestionCard).

struct HomePageView: View {
    let home: HomeStore
    let state: HomeState?
    let figure: FigureDef?
    /// The Board's own page, from "All tiles".
    let allTiles: () -> Void
    /// A tap on a tile, acting in place as Android's homeTap (HomeTileTaps).
    let onTile: (Tile) -> Void
    /// The sheet of the tiles on home, on a botdot with home-tiles; nil: none.
    let editTiles: (() -> Void)?
    /// The Chief's chat of this id: the first question's card, on an empty Home.
    let chiefChat: (String) -> Void
    @State private var width: CGFloat = 0

    var body: some View {
        // One page that scrolls, as Android's: the Board, Today and its tabs are the first rows of the tab's list.
        Group {
            switch tab {
            case .needs: NeedsYouView(home: home, figure: figure, top: AnyView(top))
            case .activity: activity
            }
        }
        // The grid's width is the page's less the top's margins, not its own, which is drawn from it.
        .onGeometryChange(for: CGFloat.self) { $0.size.width - 2 * Self.MARGIN } action: { width = $0 }
        .toolbar(.hidden, for: .navigationBar) // as Android's: the page has no bar
        .accessibilityIdentifier("home-page")
    }

    private var tab: HomeTab { state?.homeTab ?? .needs }

    /// The Board, then "Today" with its tabs and the line under them.
    private var top: some View {
        VStack(alignment: .leading, spacing: 0) {
            board
            Text(tr("Today")).font(.title2.bold()).padding(.top, 24)
            tabs
            Divider()
        }
        .listRowInsets(EdgeInsets(top: 0, leading: Self.MARGIN, bottom: 0, trailing: Self.MARGIN))
    }

    private static let MARGIN: CGFloat = 20

    /// The Board's heading with its tools, then its tiles, each tap its own (ADR 283).
    private var board: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 8) {
                Text(BoardWords.shared.NAME).font(.largeTitle.bold())
                Spacer(minLength: 0)
                if let editTiles {
                    Button(action: editTiles) { Image(systemName: "pencil") }
                        .buttonStyle(.bordered).buttonBorderShape(.circle)
                        .accessibilityLabel(tr("Tiles on home"))
                }
                Button(tr("All tiles"), action: allTiles).buttonStyle(.bordered)
            }
            if let tiles = state?.board {
                if tiles.isEmpty, let state, let first = state.homeQuestion {
                    HomeQuestionCard(chat: first, chiefName: state.chiefName, figure: figure, open: chiefChat)
                } else if tiles.isEmpty {
                    Text(tr("Nothing on it yet")).foregroundStyle(.secondary) // the heading already says Board
                } else {
                    BoardCards(tiles: tiles, width: width, taps: BoardCards.Taps(tap: onTile, state: state))
                        .accessibilityIdentifier("board")
                }
            }
        }
        .padding(.top, 16)
    }

    /// Needs you, with how many wait, and Activity: the picked one heavier, a line under it.
    private var tabs: some View {
        HStack(spacing: 32) {
            ForEach(HomeTab.allCases, id: \.self) { t in
                let on = t == tab
                Button { Task { try? await home.setHomeTab(tab: t) } } label: {
                    HStack(spacing: 8) {
                        Text(t.label).foregroundStyle(on ? .primary : .secondary)
                        if t == .needs, let count = state?.waiting.count, count > 0 { CountChip(count: count) }
                    }
                    .padding(.top, 8).padding(.bottom, 12)
                    .overlay(alignment: .bottom) {
                        if on { Capsule().fill(.primary.opacity(0.7)).frame(height: 3) }
                    }
                    .contentShape(.rect)
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(on ? [.isSelected] : [])
                .accessibilityIdentifier("home-tab-" + t.id)
            }
        }
        .padding(.top, 8)
    }

    /// Today's runs, newest first: the bot's small head, its name and what it did, the time after. With none, one plain line.
    private var activity: some View {
        let runs = state?.today ?? []
        return List {
            top.listRowSeparator(.hidden)
            if runs.isEmpty {
                Text(tr("No runs today yet.")).foregroundStyle(.secondary).listRowSeparator(.hidden)
            }
            ForEach(runs, id: \.id) { r in
                let bot = state?.bot(id: r.botId)
                HStack(spacing: 12) {
                    if let figure {
                        FigureView(drawing: FigurePaint.shared.figure(def: figure, color: bot?.color, state: TodayRuns.shared.figureState(r: r), outfit: bot?.outfit, dark: Look.dark))
                            .frame(width: 24, height: 24)
                    }
                    (Text(bot?.name ?? r.botName).bold().foregroundStyle(.primary) + Text("  " + TodayRuns.shared.said(r: r)).foregroundStyle(.secondary))
                        .lineLimit(1)
                    Spacer(minLength: 0)
                    Text(BotChatKt.chatClock(iso: r.startedAt)).font(.caption).foregroundStyle(.tertiary).lineLimit(1)
                }
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier("activity-line")
            }
        }
        .listStyle(.plain)
    }
}

/// The Chief's first unanswered question, in the place of an empty Home (HomeState.homeQuestion), on the iPhone's Home,
/// the iPad's list and Home's page, as Android's HomeQuestion: the Chief's head, its name and the question; a tap opens that chat.
struct HomeQuestionCard: View {
    let chat: ChiefChatSummary
    let chiefName: String
    let figure: FigureDef?
    let open: (String) -> Void

    var body: some View {
        if let question = chat.firstQuestion {
            Button { open(chat.id) } label: {
                HStack(spacing: 12) {
                    if let figure {
                        FigureView(drawing: FigurePaint.shared.figure(def: figure, color: ChiefColorKt.CHIEF_COLOR, state: "idle", outfit: FigureDef.companion.CHIEF, dark: Look.dark))
                            .frame(width: 48, height: 48)
                    }
                    VStack(alignment: .leading, spacing: 2) {
                        Text(chiefName).foregroundStyle(.secondary)
                        Text(question).fontWeight(.semibold).foregroundStyle(.primary).multilineTextAlignment(.leading)
                    }
                    Spacer(minLength: 0)
                    Image(systemName: "chevron.right").foregroundStyle(.secondary)
                }
                .padding(16)
                .frame(maxWidth: 480, alignment: .leading)
                .background(.background.secondary, in: RoundedRectangle(cornerRadius: 16))
                .overlay(RoundedRectangle(cornerRadius: 16).strokeBorder(Color(.separator), lineWidth: 0.5))
                .contentShape(RoundedRectangle(cornerRadius: 16))
            }
            .buttonStyle(.plain)
            .accessibilityElement(children: .combine)
            .accessibilityAddTraits(.isButton)
            .accessibilityIdentifier("home-question")
        }
    }
}
