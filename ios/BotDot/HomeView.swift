import SwiftUI
import BotdotShared

/// Home on the iPhone, as the Android app's on a phone (KeypadSections): what went wrong, Needs you, the Board's numbers
/// under it, Rooms, "All" or "Waiting on me", then the bots and groups as keys in sections in the owner's order: the
/// pinned ones first, then each category, which folds. A key that says Needs you opens what waits; press and hold a key to
/// drag it to its place; pull down to refresh. Under the keys the catch-up line and the Chief's field. Its ⋯ menu opens
/// each bot's computer screen, the Chief's and each bot's Files, Passwords (VaultView), Settings, Apps and each bot's settings.
struct HomeView: View {
    let model: AppModel
    let server: String
    @State private var home: HomeModel
    @State private var feedback = false
    @State private var sent: String?
    @State private var name = ""
    @State private var nameError: String?
    @State private var asking = false
    /// The bot whose computer screen is open, from the ⋯ menu.
    @State private var screen: ScreenOpen?
    /// What a bot's screen said as it closed ("I'm done" that did not go back), for a moment at the top.
    @State private var said: (text: String, count: Int) = ("", 0)
    /// Home's search: the Chief, bots and groups that match, then the messages botdot finds (HomeSearch).
    @State private var query = ""
    @State private var hits: [ChatHit] = []
    /// The search box has focus: Ctrl+K of a hardware keyboard puts the owner in it (HardwareKeys.swift).
    @FocusState private var searchFocused: Bool

    struct ScreenOpen: Hashable {
        let id: String
        let name: String
    }
    @Environment(\.scenePhase) private var phase
    @State private var vault = false
    /// The tiles-on-home sheet, from a long press on the Board's cards.
    @State private var choosingTiles = false
    /// A tile of the iPad's Home page that asks first, its question on screen (BoardKit.askTitle) before its tap goes.
    @State private var tileAsk: TileAskAlert.Ask?

    /// How wide Home's keys and the Board's numbers stand, measured.
    @State private var width: CGFloat = 0
    /// What the screen on show opens (a chat, Needs you): it ends the catch-up line that points to it, also one that comes on while it is open.
    @State private var showing: CatchUp.Opened?
    /// What is open over Home: a chat (ChatRoute, ChiefRoute, GroupRoute), Files, or what the menu opens (Route).
    @State private var path = NavigationPath()
    /// What holds the bots back, above every chat's message box (HeldLinesView).
    @State private var held = HeldLinesModel()
    /// The iPad's wide layout (#2415, WideHome.swift): from 600 points of a regular window the list stands beside the chat.
    @Environment(\.horizontalSizeClass) private var sizeClass
    @State private var window: CGFloat = 0
    /// The list's row whose chat stands beside it (WideLayout.row): the Chief's, below them all.
    @State private var active: String?
    /// What the iPad opened beside the list (show), nil for the screen below them all: across 840 points it is looked at again.
    @State private var beside: AnyHashable?
    /// The settings panel beside the chat (the shared SettingsPanel), on an iPad with room for it.
    @State private var panelKept: Panel?
    /// Between 600 and 840 points the list can be hidden, for a wider chat (Android's list button).
    @State private var listShown = true
    @Environment(\.openURL) private var openURL

    /// What Home's menu opens.
    enum Route: Hashable {
        case settings
        /// Apps, and the card whose Open Apps opens it.
        case apps(String?)
        case needs
        case bot(String)
        /// The Board and the shared rooms, which the iPad's list opens beside it.
        case board
        case rooms
        /// A new project's start, from the iPad's rail of spaces.
        case newProject
    }

    init(model: AppModel, server: String, api: Api) {
        self.model = model
        self.server = server
        _home = State(initialValue: HomeModel(api: api))
    }

    // The body in steps, each of a stated type: one long chain of modifiers is slow to type-check.
    var body: some View {
        withSheets
        // An iPad's hardware keyboard, from 840 points (#2437): digits open the list's keys, Esc the Chief's chat, Ctrl+K the search.
        .hardwareKeys(on: WideLayout.home(width: window, sizeClass: sizeClass) == .panel, state: home.state,
                      searching: !HomeSearch.shared.query(typed: query).isEmpty,
                      open: { key in if let state = home.state { open(key, state) } },
                      chief: { show(ChiefRoute(chatId: home.state?.chiefFresh)) }, search: { searchFocused = true })
        .environment(\.tileTicks, home.home.store.tileTicks)
        .environment(\.projectUpdateWays, updateWays)
        .environment(\.openApps, { show(Route.apps($0)) })
        .heldLines(held, home: home.home) // the lines above a chat's message box (HeldLinesView)
        .environment(\.appDesk, home.apps)
        .environment(\.sharedStore, home.home.store)
        // The first run's question for the Chief's name: Save, or Skip to keep "Chief of Staff".
        .alert(ChiefName.shared.question, isPresented: $asking) {
            TextField(ChiefName.shared.role, text: $name).onChange(of: name) { _, n in if n.count > Int(ChiefName.shared.MAX) { name = String(n.prefix(Int(ChiefName.shared.MAX))) } }
            Button(tr("Save")) { answerName(name) }
            Button(tr("Skip"), role: .cancel) { answerName("") }
        } message: {
            Text(nameError.map { ChiefName.shared.explain + "\n\n" + $0 } ?? ChiefName.shared.explain)
        }
        .onChange(of: home.askName) { _, ask in asking = ask }
        .modifier(TileAskAlert(ask: $tileAsk) { tapTile($0, asked: true) })
        // A notification's tap: its chat, once Home knows its bots and groups (AppModel.chatToOpen).
        .onChange(of: model.chatToOpen, initial: true) { openAsked() } // a cold start's tap too
        .onChange(of: home.state?.bots?.count) { openAsked() }
        .onChange(of: home.state?.groups?.count) { openAsked() }
        .onDisappear { home.stop() }
        // The live feed and the rooms' while the app is in front; back to front, it reconnects after the last event it saw.
        .onChange(of: phase) { _, now in
            home.home.live(on: now == .active)
            home.home.front(on: now != .background) // the catch-up line: when the app was last in front (CatchUp), as Android's onStart and onStop
            home.rooms.front(now == .active)
            if now == .active {
                home.widgetFront()
                // Back from a missing app's sign-in page: how its Connect stands, on Home's row and Needs you alike (Connects).
                Task { try? await home.home.checkConnects() }
            }
        }
        .onChange(of: home.state?.signInNeeded) { _, needed in if needed == true { model.signInNeeded(server) } }
        // Whatever way a chat is opened, the screen on show is what ends the catch-up line; asked again when the line turns on or its key comes (Android's MainActivity).
        .onChange(of: showing, initial: true) { endCatchUp() }
        .onChange(of: home.state?.kept.on) { endCatchUp() }
        .onChange(of: home.state?.catchUpLine?.key) { endCatchUp() }
    }

    /// [keys] (the phone's sections, the iPad's list), or what the search finds in their place.
    private func list(_ keys: some View) -> some View {
        Group {
            if HomeSearch.shared.query(typed: query).isEmpty { keys } else { found }
        }
        .searchable(text: $query)
        .searchFocused($searchFocused)
        .task(id: HomeSearch.shared.query(typed: query)) {
            let q = HomeSearch.shared.query(typed: query)
            SearchMarks.shared.terms = SearchWords.shared.of(query: q) // marked in the chats opened from here
            hits = []
            guard q.count >= Int(HomeSearch.shared.MIN) else { return }
            try? await Task.sleep(for: .milliseconds(250))
            guard !Task.isCancelled else { return }
            // The members' turns in the groups too, where botdot finds them (Android's HomeScreen).
            let groups = GroupsKt.hasGroups(features: home.state?.version?.features)
            hits = (try? await HomeSearch.shared.hits(api: home.home.api, q: q, groups: groups)) ?? []
        }
    }

    /// While searching: the Chief, the bots and the groups that match, then the messages, each opening its chat.
    private var found: some View {
        let q = HomeSearch.shared.query(typed: query)
        let state = home.state
        let bots = state?.bots ?? []
        return List {
            if let state, HomeSearch.shared.chief(q: q, chiefName: state.chiefName) {
                found(ChiefRoute()) { Text(state.chiefName) }
            }
            ForEach(HomeSearch.shared.bots(q: q, bots: bots), id: \.id) { b in
                found(ChatRoute(botId: b.id, name: b.name)) { ContactRow(name: b.name, sub: state?.sub(b: b) ?? "", unread: 0, color: b.color, asks: false, drawing: nil) }
            }
            ForEach(HomeSearch.shared.groups(q: q, groups: state?.groups ?? [], bots: bots), id: \.id) { g in
                found(GroupRoute(groupId: g.id, name: g.name)) { Text(g.name) }
            }
            if !hits.isEmpty {
                Section(tr("Messages")) {
                    ForEach(Array(hits.enumerated()), id: \.offset) { _, h in hitRow(h, chiefName: state?.chiefName ?? "") }
                }
            }
        }
        .listStyle(.plain)
        .accessibilityIdentifier("search-results")
    }

    /// A row of what the search found: a link over Home on the iPhone; on the iPad, beside the list, which has no screens of its own.
    @ViewBuilder
    private func found(_ route: some Hashable, @ViewBuilder label: () -> some View) -> some View {
        if wide {
            Button { show(route) } label: { label().frame(maxWidth: .infinity, alignment: .leading).contentShape(.rect) }.buttonStyle(.plain)
        } else {
            NavigationLink(value: route, label: label)
        }
    }

    @ViewBuilder
    private func hitRow(_ h: ChatHit, chiefName: String) -> some View {
        let label = VStack(alignment: .leading, spacing: 2) {
            Text(HomeSearch.shared.who(h: h, chiefName: chiefName)).font(.caption).foregroundStyle(.secondary)
            HomeSearch.shared.snippet(h: h).reduce(Text("")) { t, p in t + Text(p.text).fontWeight(p.hit ? .semibold : .regular) }
                .font(.subheadline).lineLimit(2)
        }
        if let to = HomeSearch.shared.opens(h: h) {
            // The chat opens at the message found (ChatJump), as Android's app.jump.
            Button {
                home.home.jump.hit = h
                switch onEnum(of: to) {
                case .chief(let c): show(ChiefRoute(chatId: c.chatId))
                case .group(let g): show(GroupRoute(groupId: g.id, name: g.name))
                case .bot(let b): show(ChatRoute(botId: b.id, name: b.name))
                }
            } label: { label.frame(maxWidth: .infinity, alignment: .leading).contentShape(.rect) }
            .buttonStyle(.plain)
        } else {
            label
        }
    }

    /// Home as Android's phone Home (KeypadSections): what went wrong, Needs you, the Board's numbers, Rooms, "Waiting on
    /// me", then the keys in sections; under them the catch-up line and the Chief's field.
    private var lists: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 8) {
                aboveKeys
                if let state = home.state {
                    if !state.keypad.isEmpty {
                        WaitingSwitch(on: state.waitingOnly, count: Int(state.waitingCount)) { on in Task { try? await home.home.setWaiting(on: on) } }
                            .padding(.horizontal, 12)
                    }
                    if state.nothingWaits { NothingWaits { Task { try? await home.home.setWaiting(on: false) } }.padding(.horizontal, 16) }
                    if let first = state.homeQuestion {
                        HomeQuestionCard(chat: first, chiefName: state.chiefName, figure: home.figure) { show(ChiefRoute(chatId: $0)) }.padding(16)
                    } else if state.bots != nil && state.keypad.isEmpty {
                        Text(tr("No bots yet. Ask the Chief of Staff to make one.")).foregroundStyle(.secondary).padding(16)
                    }
                    if width > 0 {
                        KeySections(state: state, figure: home.figure, width: width, open: { open($0, state) },
                                    fold: fold,
                                    drop: state.waitingOnly ? nil : { key, place in Task { await home.place(key, place) } })
                        .padding(12)
                    }
                } else {
                    ProgressView().frame(maxWidth: .infinity).padding()
                }
            }
            .padding(.bottom, 24)
        }
        .onGeometryChange(for: CGFloat.self) { $0.size.width - 24 } action: { width = $0 }
        .safeAreaInset(edge: .bottom, spacing: 0) {
            if let state = home.state {
                VStack(spacing: 0) {
                    if let line = state.catchUp {
                        CatchUpRow(line: line) { openCatchUp(line, state) }
                    }
                    ChiefField(name: state.chiefName, busy: state.chiefBusy, unread: Int(state.chiefUnread), figure: home.figure) { show(ChiefRoute()) }
                        .padding(.horizontal, 12).padding(.vertical, 8)
                }
                .background(.bar)
            }
        }
    }

    /// Over the keys: what went wrong, Needs you (the one thing that waits for the owner, #1187), the Board's numbers under it, and Rooms.
    @ViewBuilder
    private var aboveKeys: some View {
        if let line = home.state?.unreachableLine { UnreachableLine(text: line) }
        if let error = home.state?.error ?? home.error {
            Text(error).foregroundStyle(.red).padding(.horizontal, 16).accessibilityIdentifier("error")
        }
        if let state = home.state, NeedsDeskKt.needsYouOpens(waiting: state.waiting, bots: state.bots) {
            // A tap opens Needs you, where each card is answered.
            NavigationLink(value: Route.needs) {
                NeedsYou(waiting: state.needsRows, figure: home.figure, onAnswer: { id, yes in Task { await home.answer(id, yes: yes) } },
                         rows: NeedsYou.Rows(more: state.needsMore, act: { state.act(w: $0) }, onAct: connect,
                                             project: { state.projectOf(w: $0) }, onChat: { openNeeds($0, state) }))
            }
            .buttonStyle(.plain)
            .padding(.horizontal, 12)
            .accessibilityIdentifier("needs-you")
        }
        if let state = home.state, let board = state.board {
            // A tap opens the Board, where each tile does its thing.
            NavigationLink {
                BoardView(home: home.home, figure: home.figure)
            } label: {
                BoardCards(tiles: board, width: width)
            }
            .buttonStyle(.plain)
            // A long press picks the tiles on home (#447), on a botdot with home-tiles.
            .simultaneousGesture(LongPressGesture().onEnded { _ in
                if HomeTiles.shared.shows(features: state.version?.features) { choosingTiles = true }
            })
            // VoiceOver's way to it, as Android's long-click label (#2197).
            .accessibilityActions {
                if HomeTiles.shared.shows(features: state.version?.features) { Button(tr("Tiles on home")) { choosingTiles = true } }
            }
            .padding(.horizontal, 12)
            .accessibilityIdentifier("board")
        }
        if let rooms = home.rooms.state, rooms.on {
            // "Shared rooms" under Needs you and the Board, as on Android, with the invitations that wait.
            NavigationLink {
                RoomsView(rooms: home.rooms, figure: home.figure)
            } label: {
                Text("\(Text(RoomWords.shared.TITLE).bold())\(Text(rooms.row.map { " · " + $0 } ?? "").foregroundStyle(.orange))").lineLimit(1)
                    .frame(maxWidth: .infinity, alignment: .leading).contentShape(.rect)
            }
            .buttonStyle(.plain)
            .padding(.horizontal, 16).padding(.vertical, 8)
            .accessibilityIdentifier("rooms")
        }
    }

    /// A key's tap: a key that says Needs you opens what waits (HomeState.opens, the shared Keypad.waitTarget): the chat a
    /// question is in, the chat a card stands at the end of, or Needs you; any other its own chat.
    private func open(_ key: KeypadKey, _ state: HomeState) {
        home.home.jump.hit = nil
        if let to = state.opens(key: key) {
            switch onEnum(of: to) {
            case .question(let q):
                home.home.jump.question(q: q) // at the run that asks (ChatJump)
                if q.group { openGroup(q.id, state) } else { openBot(q.id, state) }
            case .card(let c):
                switch c.at {
                case .bot: openBot(c.id, state)
                case .group: openGroup(c.id, state)
                case .chief: show(ChiefRoute())
                case .needs: openNeeds()
                }
            }
            return
        }
        switch onEnum(of: key) {
        case .ofBot(let k): show(ChatRoute(botId: k.bot.id, name: k.bot.name))
        case .ofGroup(let k): show(GroupRoute(groupId: k.group.id, name: k.group.name))
        }
    }

    /// What every chat's Markdown links and shows (MarkdownExtras): a bot's name opens its chat, the Chief's its own.
    private var markdownHome: MarkdownHome {
        let state = home.state
        return MarkdownHome(api: home.home.api, features: state?.version?.features ?? [],
                            bots: (state?.bots ?? []).map { BotNames.Bot(id: $0.id, name: $0.name) }, chiefName: state?.chiefName ?? "",
                            open: { id in
                                if id == Mentions.shared.CHIEF { path.append(ChiefRoute()) } else if let state = home.state { openBot(id, state) }
                            })
    }

    /// The words of a Needs you row answered on Home: the chat its card stands in, at the question when it is one (Android's onChat).
    private func openNeeds(_ w: Waiting, _ state: HomeState) {
        home.home.jump.hit = w.question
        switch onEnum(of: NeedsRows.shared.opens(w: w)) {
        case .group(let g): openGroup(g.id, state)
        case .bot(let b): openBot(b.id, state)
        case .needs: show(Route.needs)
        }
    }

    /// A tap on a tile of the iPad's Home page, as Android's homeTap (ADR 283): a switch or a button acts in place
    /// (HomeTileTaps), a tile that waits opens Needs you, one that asks first asks, and any other opens the Board at it.
    private func tapTile(_ t: Tile, asked: Bool = false) {
        Task {
            do {
                let a = try await home.home.tileTaps.tap(id: t.id, asked: asked)
                switch onEnum(of: a) {
                case .needs: show(Route.needs)
                case .onBoard: show(Route.board)
                case .ask(let q): tileAsk = TileAskAlert.Ask(tile: t, on: q.on)
                case .send, .quiet: break
                }
            } catch {
                said = (error.localizedDescription, said.count + 1)
            }
        }
    }

    /// A missing app's button on its Needs you row: Apps, or its sign-in page in Safari (HomeStore.connect).
    private func connect(_ id: String) {
        Task {
            guard let press = try? await home.home.connect(id: id) else { return }
            switch onEnum(of: press) {
            case .apps: show(Route.apps(id))
            case .page(let p): if let url = URL(string: p.url) { openURL(url) }
            case .done: break
            }
        }
    }

    private func openBot(_ id: String, _ state: HomeState) {
        show(ChatRoute(botId: id, name: state.bot(id: id)?.name ?? ""))
    }

    private func openGroup(_ id: String, _ state: HomeState) {
        show(GroupRoute(groupId: id, name: state.groups?.first { $0.id == id }?.name ?? ""))
    }

    /// Where a project update's rows open (Android's ProjectUpdateWays): a route of the chats or Needs you, and a project's page.
    private var updateWays: ProjectUpdateWays {
        let state = home.state
        return ProjectUpdateWays(bots: state?.bots, groups: state?.groups, cards: state?.cards, figure: home.figure,
                                 open: { route in
                                     guard let state, let place = ProjectUpdateCard.companion.place(route: route) else { return }
                                     switch onEnum(of: place) {
                                     case .bot(let b): openBot(b.id, state)
                                     case .group(let g): openGroup(g.id, state)
                                     case .chief(let c): show(ChiefRoute(chatId: c.chatId))
                                     case .needs: openNeeds()
                                     }
                                 },
                                 project: { show(ProjectRoute(id: $0)) })
    }

    private func endCatchUp() {
        if let showing { home.home.opened(what: showing) }
    }

    /// The catch-up line's tap: what it points to (a bot's chat, Needs you), else the Chief's chat; opening it ends the line.
    private func openCatchUp(_ line: CatchUpLine, _ state: HomeState) {
        switch onEnum(of: state.catchUpOpens(line: line)) {
        case .bot(let b): openBot(b.id, state)
        case .needs: openNeeds()
        case .chief: show(ChiefRoute())
        }
    }

    private var routed: some View {
        routes(list(lists)
        .refreshable { await home.refresh() }
        .navigationTitle("botdot")
        .toolbar { toolbar }
        .projectSpaces(home: home.home, figure: home.figure)) // the switch of spaces, on a botdot with projects (#1366)
    }

    /// Opens a screen: on the iPhone over Home; on the iPad beside the list, in place of the one there (Android's openBeside),
    /// the Chief's latest chat being the one below them all.
    private func show(_ route: some Hashable) {
        guard wide else { path.append(route); return }
        // From 840 points Home's page is below them all, and the Chief's latest chat opens over it.
        if belowAll(AnyHashable(route)) { path = NavigationPath(); beside = nil; active = bottomRow; return }
        beside = AnyHashable(route)
        active = raised
        var opened = NavigationPath()
        opened.append(route)
        path = opened
    }

    /// Under 840 points the Chief's latest chat is the one below them all: it is not opened over itself.
    private func belowAll(_ route: AnyHashable) -> Bool {
        guard !panel, let chief = route.base as? ChiefRoute else { return false }
        return chief.chatId == nil && chief.words == nil
    }

    /// The list's row raised for what is beside it: a chat's; the Board's for its page from 840 points, as for Home's page;
    /// none for another screen; with nothing opened, the one below them all.
    private var raised: String? {
        guard let beside else { return bottomRow }
        return panel && beside == AnyHashable(Route.board) ? WideLayout.BOARD : WideLayout.row(of: beside)
    }

    /// A category's heading tapped: folded or unfolded, kept on this device.
    private func fold(_ page: Keypad.Page) {
        guard let name = Keypad.shared.foldName(page: page) else { return }
        Task { try? await home.home.toggleFolded(category: name) }
    }

    /// Home's page in the main panel (from 840 points), with Today at [tab]: the Board's row, and the list's Needs you there.
    private func showHome(_ tab: HomeTab? = nil) {
        if let tab { Task { try? await home.home.setHomeTab(tab: tab) } }
        if tab == .needs { home.home.opened(what: CatchUp.OpenedNeeds.shared) } // it ends the catch-up line that points there
        path = NavigationPath()
        beside = nil
        active = WideLayout.BOARD
    }

    /// Needs you: its screen, or from 840 points Home's page at its tab (Android's onNeedsYou in the main panel).
    private func openNeeds() {
        if panel { showHome(.needs) } else { show(Route.needs) }
    }

    /// The list stands beside the chat.
    private var wide: Bool { layout != .phone }
    /// From 840 points: the list and one main panel, Home's page or the chat that is open (ADR 283).
    private var panel: Bool { layout == .panel }
    private var layout: Keypad.Home { WideLayout.home(width: window, sizeClass: sizeClass) }
    /// The row below them all: the Board's beside Home's page, else the Chief's.
    private var bottomRow: String { panel ? WideLayout.BOARD : SettingsPanel.shared.CHIEF }

    /// The iPad's list, beside the chat: its own column with the title, search and the ⋯ menu.
    private func wideList(_ width: Int) -> some View {
        list(listColumn(ListWidth.shared.shows(width: Int32(width))))
            .refreshable { await home.refresh() }
            .navigationTitle("botdot")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { toolbar }
            .toolbar {
                if layout == .list {
                    ToolbarItem(placement: .topBarLeading) { ListToggle { listShown.toggle() } }
                }
            }
    }

    @ViewBuilder
    private func listColumn(_ shows: ListWidth.Shows) -> some View {
        if let state = home.state {
            ListColumn(state: state, figure: home.figure, shows: shows, active: active, error: state.error ?? home.error,
                       rooms: home.rooms.state.flatMap { $0.on ? ($0.row ?? "") : nil },
                       ways: ListColumn.Ways(
                           board: { if panel { showHome() } else { show(Route.board) } }, chief: { show(ChiefRoute(chatId: state.chiefFresh)) },
                           chiefChat: { show(ChiefRoute(chatId: $0)) }, needs: openNeeds, rooms: { show(Route.rooms) },
                           catchUp: { openCatchUp($0, state) }, open: { open($0, state) },
                           fold: fold,
                           drop: state.waitingOnly ? nil : { key, place in Task { await home.place(key, place) } },
                           waiting: { on in Task { try? await home.home.setWaiting(on: on) } }))
        } else {
            ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }

    /// Every screen Home opens, over Home on the iPhone, beside the list on the iPad.
    private func routes(_ root: some View) -> some View {
        root
        .navigationDestination(for: FilesPlace.self) { FilesView(api: home.home.api, at: $0) }
        .navigationDestination(for: DocumentView.Opening.self) { ViewerView(api: home.home.api, opening: $0) }
        .modifier(NoticeOverlay(notice: said.text.isEmpty ? nil : said.text, count: said.count))
        .navigationDestination(item: $screen) { s in ScreenView(home: home.home, botId: s.id, name: s.name) { said = ($0, said.count + 1) } }
        // Whatever way a chat is opened, the screen on show is what ends the catch-up line that points to it (CatchUp.opened).
        .navigationDestination(for: ChatRoute.self) { r in ChatView(home: home.home, botId: r.botId, name: r.name, figure: home.figure).catchUpOpened(CatchUp.OpenedBot(id: r.botId), showing: $showing) }
        .navigationDestination(for: Route.self) { route in
            switch route {
            case .settings: SettingsView(app: model, home: home.home, figure: home.figure, deletion: home.offers?.deletion) { words in model.accountDeleted(server, words) }
            case .apps(let ask): AppsView(home: home.home, opened: ask)
            case .needs: NeedsYouView(home: home.home, figure: home.figure).catchUpOpened(CatchUp.OpenedNeeds.shared, showing: $showing)
            case .bot(let id): BotSettingsView(home: home.home, botId: id, figure: home.figure)
            case .board: BoardView(home: home.home, figure: home.figure)
            case .rooms: RoomsView(rooms: home.rooms, figure: home.figure)
            case .newProject: CompanySetupView(home: home.home, figure: home.figure, fresh: true)
            }
        }
        .navigationDestination(for: ChiefRoute.self) { r in ChiefView(home: home.home, chatId: r.chatId).catchUpOpened(CatchUp.OpenedChief.shared, showing: $showing) }
        .navigationDestination(for: ProjectRoute.self) { r in ProjectView(home: home.home, id: r.id, figure: home.figure) }
        .navigationDestination(for: GroupRoute.self) { r in GroupChatView(home: home.home, groupId: r.groupId, name: r.name, figure: home.figure) }
        .navigationDestination(for: RoomChatRoute.self) { r in RoomChatView(rooms: home.rooms, id: r.id, figure: home.figure) }
        .navigationDestination(isPresented: $vault) { VaultView(api: home.home.api, settings: model.settings) }
    }

    @ToolbarContentBuilder
    private var toolbar: some ToolbarContent {
        ToolbarItem(placement: .topBarTrailing) {
            HomeNewMenu(newChat: { path.append(ChiefRoute.newChat) }, newBot: { path.append(ChiefRoute.newBot) })
        }
        ToolbarItem(placement: .topBarTrailing) {
            Menu { menu } label: {
                Image(systemName: "ellipsis.circle").accessibilityLabel(tr("More"))
            }
        }
    }

    /// Home's ⋯ menu.
    @ViewBuilder
    private var menu: some View {
        // Each bot's computer screen (as Android's "Its screen" in a bot's chat), until the iPhone has the chat.
        if let bots = home.state?.screens, !bots.isEmpty {
            Section(tr("Its screen")) {
                ForEach(bots, id: \.id) { b in
                    Button { screen = ScreenOpen(id: b.id, name: ComputerScreen.shared.title(bot: b)) } label: {
                        Label(b.name, systemImage: "desktopcomputer")
                    }
                    .accessibilityIdentifier("screen-\(b.id)")
                }
            }
        }
        let owners = filesOwners
        if !owners.isEmpty {
            Menu {
                ForEach(owners, id: \.owner) { o in Button(o.name) { show(o) } }
            } label: {
                Label(tr("Files"), systemImage: "folder")
            }
            .accessibilityIdentifier("files")
        }
        Button(tr("Settings")) { show(Route.settings) }
        Button(tr("Apps")) { show(Route.apps(nil)) }
        if let bots = home.state?.bots, !bots.isEmpty {
            Menu(tr("Bots")) {
                ForEach(bots, id: \.id) { b in Button(b.name) { show(Route.bot(b.id)) } }
            }
        }
        if home.offers?.feedback == true { Button(Feedback.shared.TITLE) { feedback = true } }
        Button(tr("Passwords")) { vault = true }
        Divider()
        Button(tr("Change botdot's address")) { model.otherAddress() }
        Button(tr("Sign out"), role: .destructive) { Task { await model.signOut(server) } }
    }

    private var whatsNewShown: Binding<Bool> {
        Binding(get: { home.showsWhatsNew && !feedback }, set: { if !$0 { home.whatsNewClosed() } })
    }

    /// Beside the list the Chief's latest chat, or from 840 points Home's page: below every chat the list opens in its
    /// place. With room, the chat's settings panel right of it ([list]: the list's width, 0 hidden).
    private func besideList(_ list: Int) -> some View {
        let room = SettingsPanel.shared.room(width: Int32(window), listShown: list > 0, list: Int32(list))
        let chat = besideChat
        let open = room && chat != nil ? panelKept : nil
        return HStack(spacing: 0) {
            NavigationStack(path: $path) {
                if panel {
                    routes(HomePageView(home: home.home, state: home.state, figure: home.figure, allTiles: { show(Route.board) }, onTile: { tapTile($0) },
                                        editTiles: home.state?.board != nil && HomeTiles.shared.shows(features: home.state?.version?.features) ? { choosingTiles = true } : nil,
                                        chiefChat: { show(ChiefRoute(chatId: $0)) }))
                } else {
                    routes(ChiefView(home: home.home, chatId: nil).catchUpOpened(CatchUp.OpenedChief.shared, showing: $showing)
                        .projectSpaces(home: home.home, figure: home.figure))
                }
            }
            .environment(\.settingsBeside, room ? SettingsBeside(
                toggle: { asked in take(asked, beside: chat) { SettingsPanel.shared.toggle(panel: open, chat: asked) } },
                jobs: { asked in take(asked, beside: chat) { SettingsPanel.shared.jobs(panel: open, chat: asked) } },
                settings: { asked, skill in take(asked, beside: chat) { SettingsPanel.shared.settings(chat: asked, skill: skill) } }) : nil)
            if let open {
                Divider()
                SettingsPanelView(panel: open, home: home.home, figure: home.figure, close: { panelKept = $0 },
                                  chief: { id in panelKept = SettingsPanel.shared.chosen(panel: panelKept, room: room); show(ChiefRoute(chatId: id)) })
                    .frame(width: CGFloat(SettingsPanel.shared.WIDTH))
                    .transition(.move(edge: .trailing))
            }
        }
        .animation(.snappy, value: open == nil)
        // Beside the chat the panel stays, on the settings of whichever chat is chosen (SettingsPanel.follow); without
        // room it makes way, and the chat opens its settings over itself.
        .onChange(of: chat) { panelKept = SettingsPanel.shared.follow(panel: panelKept, chat: chat, room: room) }
        .onChange(of: room) { if !room { panelKept = nil } }
        // A bot deleted from its settings beside its chat: both make way for the screen below them all (Android's onDeleted).
        .onChange(of: home.state?.bots?.map(\.id)) { _, ids in
            guard let ids, let kept = panelKept, kept.chat != SettingsPanel.shared.CHIEF, !ids.contains(kept.chat) else { return }
            panelKept = nil
            path = NavigationPath()
        }
    }

    /// A chat asked for its panel: taken, as [panel], when it is the chat beside the list; else it opens its own.
    private func take(_ asked: String, beside chat: String?, _ panel: () -> Panel?) -> Bool {
        guard asked == chat else { return false }
        panelKept = panel()
        return true
    }

    /// The chat beside the list (SettingsPanel.chatOf): a bot's, the Chief's; below them all under 840 points the Chief's
    /// latest; nil for Home's page and a screen that is no chat. A group's chat opens its panel over itself (GroupPanelView),
    /// so it is none here and keeps the panel for the way back.
    private var besideChat: String? {
        let (route, id): (String?, String?) = switch beside?.base {
        case let r as ChatRoute: ("bot/", r.botId)
        case is ChiefRoute: ("chief", nil)
        case nil: ("home", nil)
        default: (nil, nil)
        }
        return SettingsPanel.shared.chatOf(route: route, id: id, wide: !panel, docked: nil)
    }

    private var withSheets: some View {
        Group {
            if wide {
                HStack(spacing: 0) {
                    // From 840 points the rail of spaces, on a botdot with projects; the switch of spaces over the chat makes way.
                    if panel {
                        SpaceRail(home: home.home, here: (beside?.base as? ProjectRoute)?.id,
                                  pick: { id in if let id { show(ProjectRoute(id: id)) } else { showHome() } },
                                  newProject: { show(Route.newProject) }, settings: { show(Route.settings) })
                    }
                    WideSplit(settings: model.settings, window: window, shown: listShown || panel, show: { listShown = true }) { width in
                        NavigationStack { wideList(width) }
                    } detail: { list in
                        besideList(list)
                    }
                }
            } else {
                NavigationStack(path: $path) { routed }
            }
        }
        // The account's language changed (the feed's "hello", another app): every word is drawn again in it. What is open
        // stays open (path is Home's), but the screens under it start again, as they would after a restart.
        .id(home.state?.language ?? I18n.shared.language)
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { window = $0 }
        // Back to the chat below them all: the Chief's row.
        .onChange(of: path.count) { _, count in if count == 0 { beside = nil; active = bottomRow } }
        // Across 840 points (an iPad turned) the screen below them all changes: the Chief's latest chat opened over Home's
        // page is the one below them all under 840, and the Board's row stays raised only with Home's page beside it.
        .onChange(of: panel, initial: true) {
            if let beside, belowAll(beside) { path = NavigationPath(); self.beside = nil }
            active = raised
        }
        .answerViews(api: home.home.api, version: home.state?.version) // every chat's ```ui fences, from this botdot's catalog
        .environment(\.markdownHome, markdownHome) // what each chat adds to its Markdown (markdownChat)
        .task {
            home.home.keep(settings: model.settings) // the folded categories, kept on the phone
            home.start()
            home.home.live(on: true)
            home.home.front(on: true)
            home.widgetFront()
            await Notifications.shared.start(home.home.api) // asks and registers once this botdot sends to iPhones
        }
        .overlay(alignment: .bottom) {
            if let sent {
                Text(sent).padding(12).background(.regularMaterial, in: .capsule).padding(.bottom, 16).accessibilityIdentifier("notice")
                    .task { try? await Task.sleep(for: .seconds(3)); self.sent = nil }
            }
        }
        .sheet(isPresented: $choosingTiles) { HomeTilesView(home: home.home) }
        .sheet(isPresented: $feedback) {
            FeedbackView(api: home.home.api, shotsOn: home.offers?.shots == true, developers: home.offers?.developers == true,
                         reports: home.offers?.reports == true, moved: { home.feedbackGoesTo(developers: $0) }) { sent = tr("Sent") }
        }
        // What's new after an update, once, after the Chief's name; closed any way, its notes are seen.
        .sheet(isPresented: whatsNewShown) {
            WhatsNewSheet(entries: home.whatsNew) { home.whatsNewClosed() }
        }
        // The Fixed notice (#1569), once What's new and the form are closed; closed any way, it is seen in every app.
        .sheet(isPresented: Binding(get: { home.showsFixed && !feedback }, set: { if !$0 { home.fixedClosed() } })) {
            FixedNoticeSheet(reports: home.fixed) { home.fixedClosed() }
        }
    }

    /// The Chief's name, saved or skipped; a refusal keeps the question, saying why.
    private func answerName(_ given: String) {
        Task {
            nameError = await home.nameChief(given)
            // The alert closed with the tap: it asks again, saying why.
            if nameError != nil { asking = true }
        }
    }

    /// Opens the chat a notification asked for, as the shared layer decides (PushNotices.opening): a bot's or a group's
    /// once Home has read them, a Chief conversation and a shared room at once; what can't be opened is let go, so the same tap works again.
    private func openAsked() {
        switch onEnum(of: PushNotices.shared.opening(chat: model.chatToOpen, bots: home.state?.bots, groups: home.state?.groups)) {
        case .unasked, .wait:
            return
        case .botChat(let b):
            show(ChatRoute(botId: b.id, name: b.name))
        case .chiefChat(let c):
            show(ChiefRoute(chatId: c.chatId))
        case .chiefLatest:
            show(ChiefRoute()) // the home-screen widget's Chief: its latest conversation
        case .groupChat(let g):
            show(GroupRoute(groupId: g.id, name: g.name))
        case .roomChat(let r):
            show(RoomChatRoute(id: r.id))
        case .letGo:
            break
        }
        model.chatOpened()
    }

    /// Whose Files open from here: the Chief's, then each bot's in the list's order (FilesExplorer.opensFor).
    private var filesOwners: [FilesPlace] {
        guard let state = home.state else { return [] }
        let features = state.version?.features
        let chief = UploadedFiles.shared.CHIEF
        let bots = (state.bots ?? []).filter { FilesExplorer.shared.opensFor(ownerId: $0.id, features: features) }
        return (FilesExplorer.shared.opensFor(ownerId: chief, features: features) ? [FilesPlace(owner: chief, name: home.home.store.chiefName.value)] : [])
            + bots.map { FilesPlace(owner: $0.id, name: $0.name) }
    }
}

extension View {
    /// This screen is on show as [what] (a chat, Needs you) while it is: Home ends the catch-up line that points to it (CatchUp.opened).
    func catchUpOpened(_ what: CatchUp.Opened, showing: Binding<CatchUp.Opened?>) -> some View {
        onAppear { showing.wrappedValue = what }
            .onDisappear { if showing.wrappedValue == what { showing.wrappedValue = nil } }
    }
}

/// The Chief's chat: one conversation, its latest.
struct ChiefRoute: Hashable {
    /// A notification's conversation; nil, the latest.
    var chatId: String? = nil
    /// A new chat that starts with these words in its box (a new bot, Change direction on a check-in); nil: the box as it was.
    var words: String? = nil
}

/// A bot's chat, opened from its row.
struct ChatRoute: Hashable {
    let botId: String
    let name: String
    /// What its box starts with (a standup's Reply); nil, the box as it was.
    var words: String? = nil
}

/// One row of the list: the mark, the name, what it says under it, and its new replies as dots in its colour (at most
/// three, never a number), as Android's UnreadDots.
struct ContactRow: View {
    let name: String
    let sub: String
    let unread: Int
    let color: String?
    let asks: Bool
    let drawing: FigurePaint.Drawing?

    var body: some View {
        HStack(spacing: 12) {
            if let drawing { FigureView(drawing: drawing).frame(width: 40, height: 40) }
            VStack(alignment: .leading, spacing: 2) {
                Text(name).font(.body).lineLimit(1)
                if !sub.isEmpty {
                    Text(sub).font(.subheadline).foregroundStyle(asks ? .orange : .secondary).lineLimit(1)
                }
            }
            Spacer(minLength: 0)
            let dots = Int(Unread.shared.dots(unread: Int32(unread)))
            if dots > 0 {
                HStack(spacing: 4) {
                    ForEach(0..<dots, id: \.self) { _ in Circle().fill(Self.tint(color)).frame(width: 7, height: 7) }
                }
                .accessibilityElement()
                .accessibilityLabel(dots == 1 ? tr("New reply") : tr("New replies"))
            }
        }
        .padding(.vertical, 4)
        .accessibilityElement(children: .combine)
    }

    /// A bot's colour, or grey without one.
    static func tint(_ color: String?) -> Color {
        let rgb = FigurePaint.shared.colorOf(hex: color)?.int32Value ?? Int32(FigureDef.companion.GREY)
        return Color(red: Double((rgb >> 16) & 0xff) / 255, green: Double((rgb >> 8) & 0xff) / 255, blue: Double(rgb & 0xff) / 255)
    }
}

/// Needs you, above the Board: one line for each thing that waits, with the small mark of the bot it is about.
struct NeedsYou: View {
    let waiting: [Waiting]
    let figure: FigureDef?
    /// The account's bots, whose heads stand beside the questions (Overviews.head).
    var bots: [Bot]? = nil
    /// Allow or No on a row that asks for a permission, answered here as on Android; the rest open Needs you.
    var onAnswer: (String, Bool) -> Void = { _, _ in }
    /// On a project's board (overview-board, ADR 245): the questions in its chats, each opening its chat, and the cards
    /// asked in its Chief chat ([Overviews.needsYou]).
    var questions: [OverviewEntry] = []
    var asks: [Ask] = []
    var onQuestion: (OverviewEntry) -> Void = { _ in }
    /// A board card's question answered with one of its choices (card-asks-in-needs): the card's id and the choice.
    var onCardAnswer: ((String, String) async -> Bool)? = nil
    /// On Home: what its rows add (Android's NeedsRows); nil elsewhere.
    var rows: Rows? = nil

    /// Home's rows: "{n} more" under them, a missing app's button and its tap (its card's id), the small square of the
    /// project a row's bot is in, and the chat a row answered on Home opens from its words.
    struct Rows {
        let more: String?
        let act: (Waiting) -> NeedsRows.Act?
        let onAct: (String) -> Void
        let project: (Waiting) -> Spaces.Space?
        let onChat: (Waiting) -> Void
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(tr("Needs you")).font(.headline)
            if !questions.isEmpty { OverviewRows(items: questions, bots: bots, figure: figure, empty: nil, onOpen: onQuestion, onAnswer: onCardAnswer) }
            ForEach(asks, id: \.id) { a in Text(Overviews.shared.askText(a: a)).font(.subheadline).lineLimit(2) }
            ForEach(Array(waiting.enumerated()), id: \.offset) { _, w in
                HStack(spacing: 8) {
                    if let figure {
                        FigureView(drawing: FigurePaint.shared.small(def: figure, color: w.color ?? ChiefColorKt.CHIEF_COLOR, outfit: w.color == nil ? FigureDef.companion.CHIEF : w.outfit, dark: Look.dark))
                            .frame(width: 20, height: 20)
                    }
                    if let rows {
                        // Home's row (Android's NeedsRows): its words take the room, then the project's square and its buttons.
                        if NeedsRows.shared.opensChat(w: w) {
                            // Borderless: its words open the chat its card stands in, not the row's link to Needs you.
                            Button { rows.onChat(w) } label: { Text(w.text).font(.subheadline).lineLimit(2).multilineTextAlignment(.leading) }
                                .buttonStyle(.borderless).foregroundStyle(.primary)
                                .frame(maxWidth: .infinity, alignment: .leading)
                        } else {
                            Text(w.text).font(.subheadline).lineLimit(2).frame(maxWidth: .infinity, alignment: .leading)
                        }
                        if let s = rows.project(w) {
                            SpaceSquare(name: s.name, color: s.color, size: 18).accessibilityElement(children: .ignore).accessibilityLabel(s.name)
                        }
                    } else {
                        Text(w.text).font(.subheadline).lineLimit(2)
                    }
                    if let id = w.permission {
                        if rows == nil { Spacer(minLength: 4) }
                        // Borderless: a tap on the button is the answer, not the row's link to Needs you.
                        Button(tr("No")) { onAnswer(id, false) }.buttonStyle(.borderless).foregroundStyle(.secondary)
                        Button(tr("Allow")) { onAnswer(id, true) }.buttonStyle(.borderedProminent).controlSize(.small)
                    }
                    if let rows, let a = rows.act(w) {
                        Button(a.label) { rows.onAct(a.id) }.buttonStyle(.borderedProminent).controlSize(.small).disabled(!a.enabled)
                    }
                }
            }
            if let more = rows?.more {
                Text(more).font(.subheadline).foregroundStyle(.orange)
            }
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(.orange.opacity(0.15), in: .rect(cornerRadius: 12))
        .listRowSeparator(.hidden)
    }
}

/// The Board's numbers under Needs you (#397, #636): each tile on home as its title over its number, or its dot, or a
/// note's text folded to its lines (#1505), in columns of one grid (the shared BoardGrid): a value in words two of them
/// wide, a long one and a note the whole row on a phone. With no tile it says so.
struct BoardCards: View {
    let tiles: [Tile]
    /// How wide the grid stands: it decides the columns and a note's span.
    let width: CGFloat
    /// The iPad's Home page (ADR 283): each tile its own button, its tap acting in place; nil: the strip is one link to the Board.
    var taps: Taps? = nil

    /// A tile's tap on the iPad's Home page, and what it draws from Home's state: the line under the tile (that it
    /// waits, what a tap just said), whether it waits (faded), whether a button just worked (it pops), and whether it
    /// is a switch.
    struct Taps {
        let tap: (Tile) -> Void
        let state: HomeState?
    }

    var body: some View {
        if tiles.isEmpty {
            (Text(tr("Board")).bold() + Text(" · " + tr("Nothing on it yet"))).foregroundStyle(.secondary)
                .frame(maxWidth: .infinity, alignment: .leading).padding(.vertical, 8).contentShape(.rect)
        } else {
            let w = max(width, 1)
            let cols = Int(BoardGrid.shared.columns(width: Float(w)))
            let spans = tiles.map { Int(BoardGrid.shared.spanOf(t: $0, cols: Int32(cols), width: Float(w))) }
            let rows = BoardGrid.shared.rows(spans: spans.map { KotlinInt(int: Int32($0)) }, cols: Int32(cols)).map { $0.map { $0.intValue } }
            VStack(alignment: .leading, spacing: 12) {
                ForEach(Array(rows.enumerated()), id: \.offset) { _, row in
                    HStack(alignment: .top, spacing: 0) {
                        ForEach(row, id: \.self) { n in
                            tapped(tiles[n]).frame(width: w * CGFloat(spans[n]) / CGFloat(cols), alignment: .topLeading)
                        }
                        Spacer(minLength: 0)
                    }
                }
            }
            .contentShape(.rect)
        }
    }

    /// A tile with its own tap on the iPad's Home page; else as it is, the strip's link taking the tap.
    @ViewBuilder
    private func tapped(_ t: Tile) -> some View {
        if let taps {
            let state = taps.state
            Button { taps.tap(t) } label: {
                VStack(alignment: .leading, spacing: 4) {
                    cell(t)
                    if let line = state?.tileNote(t: t) { Text(line).font(.caption).foregroundStyle(.secondary).lineLimit(2) }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .contentShape(.rect)
            }
            .buttonStyle(.plain)
            .opacity(state?.tileWaits(t: t) == true ? 0.55 : 1)
            .scaleEffect(state?.tilePopped(t: t) == true ? 1.05 : 1)
            .animation(.easeOut(duration: 0.18), value: state?.tilePopped(t: t) == true)
            .accessibilityAddTraits(state?.tileToggles(t: t) == true ? .isToggle : [])
            .accessibilityIdentifier("home-tile")
        } else {
            cell(t)
        }
    }

    @ViewBuilder
    private func cell(_ t: Tile) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(t.title).font(.caption).foregroundStyle(.secondary).lineLimit(1)
            if let kpi = HomeListKt.stripKpi(t: t) {
                Text(kpi.text ?? "").font(.title3.weight(.semibold)).lineLimit(1)
            } else if let note = HomeListKt.stripNote(t: t) {
                NoteText(text: BoardKit.shared.plain(md: note.text ?? ""), lines: note.lines?.intValue ?? Int(HomeListKt.NOTE_LINES))
            } else if let dot = t.look?.dot {
                Text(dot.filled?.boolValue == true ? tr("On") : dot.filled?.boolValue == false ? tr("Off") : "·")
                    .font(.title3.weight(.semibold))
            }
        }
        .padding(.trailing, 8)
    }
}

/// The question of a Home tile that asks first (BoardKit.askTitle), its yes the tap again ([yes]).
struct TileAskAlert: ViewModifier {
    struct Ask: Identifiable {
        let tile: Tile
        let on: KotlinBoolean?
        var id: String { tile.id }
    }

    @Binding var ask: Ask?
    let yes: (Tile) -> Void

    func body(content: Content) -> some View {
        content.alert(ask.map { BoardKit.shared.askTitle(t: $0.tile, on: $0.on) } ?? "",
                      isPresented: Binding(get: { ask != nil }, set: { if !$0 { ask = nil } }), presenting: ask) { (a: Ask) in
            Button(BoardKit.shared.askYes(on: a.on), role: a.on?.boolValue == false ? .destructive : nil) { yes(a.tile) }
            Button(tr("Cancel"), role: .cancel) {}
        }
    }
}

/// A note's text on the Board's numbers (#1505): plain, folded to its block's lines, fading at the bottom when there is more.
struct NoteText: View {
    let text: String
    let lines: Int
    @State private var full: CGFloat = 0
    @State private var shown: CGFloat = 0

    var body: some View {
        let more = full > shown + 1
        Text(text).font(.caption).lineLimit(lines).frame(maxWidth: .infinity, alignment: .leading)
            .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { shown = $0 }
            // The whole text, unseen, measured at the same width: taller than the shown lines, there is more.
            .background(alignment: .topLeading) {
                Text(text).font(.caption).fixedSize(horizontal: false, vertical: true).hidden()
                    .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { full = $0 }
            }
            .mask {
                LinearGradient(stops: [.init(color: .black, location: 0), .init(color: .black, location: more ? 0.5 : 1), .init(color: more ? .clear : .black, location: 1)],
                               startPoint: .top, endPoint: .bottom)
            }
            .accessibilityIdentifier(more ? "board-note-fades" : "board-note")
    }
}

/// What's new (#219), once after an update, as Android's dialog: the notes not seen yet and one button. Closed any way,
/// they are seen, here and on the web page.
struct WhatsNewSheet: View {
    let entries: [WhatsNew.Entry]
    let close: () -> Void

    var body: some View {
        NavigationStack {
            ScrollView { WhatsNewNotes(entries: entries).padding().frame(maxWidth: .infinity, alignment: .leading) }
                .navigationTitle(WhatsNew.shared.TITLE)
                .navigationBarTitleDisplayMode(.inline)
                .toolbar { Button(WhatsNew.shared.GOT_IT, action: close).accessibilityIdentifier("got-it") }
        }
        .presentationDetents([.medium, .large])
    }
}
