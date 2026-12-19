import SwiftUI
import XCTest
import BotdotShared
@testable import BotDot

/// The iPad's wide layout (#2415): which windows show the list beside the chat, and that its width and what its rows show
/// are the shared layer's rules, read from Swift as Android reads them. An iPhone keeps its Home.
@MainActor
final class WideLayoutTests: XCTestCase {
    func testAnIPhoneKeepsItsHomeInEveryOrientation() {
        XCTAssertEqual(WideLayout.home(width: 402, sizeClass: .compact, pad: false), .phone)
        XCTAssertEqual(WideLayout.home(width: 956, sizeClass: .regular, pad: false), .phone) // a Pro Max on its side is regular
    }

    func testAnIPadWindowShowsTheListBesideTheChatFrom600Points() {
        XCTAssertEqual(WideLayout.home(width: 0, sizeClass: .regular, pad: true), .phone) // not measured yet
        XCTAssertEqual(WideLayout.home(width: 599, sizeClass: .regular, pad: true), .phone) // Slide Over, a narrow Split View
        XCTAssertEqual(WideLayout.home(width: 744, sizeClass: .regular, pad: true), .list) // an iPad mini upright
        XCTAssertEqual(WideLayout.home(width: 1032, sizeClass: .regular, pad: true), .panel)
        XCTAssertEqual(WideLayout.home(width: 1032, sizeClass: nil, pad: true), .phone)
    }

    func testTheListsWidthIsTheSharedRule() {
        let w = ListWidth.shared
        XCTAssertEqual(w.fitting(wanted: nil, window: 1032), 300)
        XCTAssertEqual(w.fitting(wanted: KotlinInt(int: 20), window: 1032), 72)
        XCTAssertEqual(w.fitting(wanted: KotlinInt(int: 900), window: 1032), 480)
        XCTAssertEqual(w.fitting(wanted: KotlinInt(int: 480), window: 600), 319) // the chat keeps 280 and the line
        XCTAssertEqual(w.shows(width: 300), .all)
        XCTAssertEqual(w.shows(width: 200), .names)
        XCTAssertEqual(w.shows(width: 100), .figures)
    }

    func testTheRowBesideTheListIsTheChatOnShow() {
        XCTAssertEqual(WideLayout.row(of: AnyHashable(ChatRoute(botId: "b1", name: "Coder"))), "b1")
        XCTAssertEqual(WideLayout.row(of: AnyHashable(GroupRoute(groupId: "g1", name: "Team"))), "group:g1")
        XCTAssertEqual(WideLayout.row(of: AnyHashable(ChiefRoute(chatId: "c1"))), "chief")
        XCTAssertNil(WideLayout.row(of: AnyHashable(HomeView.Route.settings)))
    }
}

/// With WIDE_SHOTS set (TEST_RUNNER_WIDE_SHOTS for xcodebuild) and WIDE_BOTDOT the address of a botdot, the iPad's list
/// beside Home's page or the Chief's chat, the rail of spaces and a bot's settings beside its chat (WideSplit, ListColumn, HomePageView,
/// ChiefView, SpaceRail, SettingsPanelView, as HomeView puts them) drawn in the app's window, upright and
/// on its side, light and dark, to that folder. Skipped otherwise, and on an iPhone.
@MainActor
final class WideLayoutShots: XCTestCase {
    private final class Box { var state: HomeState? }

    func testShots() async throws {
        let env = ProcessInfo.processInfo.environment
        guard let dir = env["WIDE_SHOTS"], let botdot = env["WIDE_BOTDOT"] else { throw XCTSkip("no WIDE_SHOTS") }
        guard UIDevice.current.userInterfaceIdiom == .pad else { throw XCTSkip("not an iPad") }
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = try XCTUnwrap(scene.windows.first)
        let store = HomeStore(api: Api(baseUrl: botdot, session: nil, quietMs: 1_000))
        let box = Box()
        let watching = store.watch { box.state = $0 }
        defer { watching.cancel(cause: nil) }
        try await store.refresh()
        for _ in 0..<250 where box.state?.bots == nil || box.state?.chiefName.isEmpty == true { try await Task.sleep(for: .milliseconds(20)) }
        let state = try XCTUnwrap(box.state)
        let settings = settingsIn(directory: FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString).path)
        let none = ListColumn.Ways(board: {}, chief: {}, chiefChat: { _ in }, needs: {}, rooms: {}, catchUp: { _ in }, open: { _ in }, fold: { _ in }, drop: nil, waiting: { _ in })
        // iPadOS's windowing mode turns down a rotation asked by the app: each view is drawn in a window of its own size.
        let shown = UIWindow(windowScene: scene)
        let bot = try XCTUnwrap(state.bots?.first)
        // (name, window, list shown, a bot's chat with its settings beside it)
        let sizes: [(String, CGSize, Bool, Bool)] = [
            ("portrait", CGSize(width: 1032, height: 1376), true, false), ("landscape", CGSize(width: 1376, height: 1032), true, false), // an iPad Pro 13": Home's page
            ("settings", CGSize(width: 1376, height: 1032), true, true), // a bot's chat with its settings beside it
            ("mini", CGSize(width: 744, height: 1133), true, false), ("mini-hidden", CGSize(width: 744, height: 1133), false, false), // an iPad mini: the Chief's chat
        ]
        for (name, size, listShown, beside) in sizes {
            shown.frame = CGRect(origin: .zero, size: size)
            let panel = WideLayout.home(width: size.width, sizeClass: .regular, pad: true) == .panel
            for scheme in [UIUserInterfaceStyle.light, .dark] {
                shown.overrideUserInterfaceStyle = scheme
                shown.rootViewController = UIHostingController(rootView: HStack(spacing: 0) {
                    if panel { SpaceRail(home: store, here: nil, pick: { _ in }, newProject: {}, settings: {}) }
                    WideSplit(settings: settings, window: size.width, shown: listShown, show: {}) { w in
                    NavigationStack {
                        ListColumn(state: state, figure: HomeModel.bundledFigure, shows: ListWidth.shared.shows(width: Int32(w)),
                                   active: beside ? bot.id : panel ? WideLayout.BOARD : SettingsPanel.shared.CHIEF, error: nil, rooms: nil, ways: none)
                            .navigationTitle("botdot").navigationBarTitleDisplayMode(.inline)
                            .toolbar { if !panel { ToolbarItem(placement: .topBarLeading) { ListToggle {} } } }
                    }
                } detail: { _ in
                    if beside {
                        HStack(spacing: 0) {
                            NavigationStack { ChatView(home: store, botId: bot.id, name: bot.name, figure: HomeModel.bundledFigure) }
                            Divider()
                            SettingsPanelView(panel: SettingsPanel.shared.settings(chat: bot.id, skill: nil), home: store, figure: HomeModel.bundledFigure,
                                              close: { _ in }, chief: { _ in })
                                .frame(width: CGFloat(SettingsPanel.shared.WIDTH))
                        }
                    } else {
                        NavigationStack {
                            if panel {
                                HomePageView(home: store, state: state, figure: HomeModel.bundledFigure, allTiles: {}, onTile: { _ in }, editTiles: {}, chiefChat: { _ in })
                            } else {
                                ChiefView(home: store)
                            }
                        }
                    }
                }
                })
                shown.makeKeyAndVisible()
                try await Task.sleep(for: .seconds(5))
                let image = UIGraphicsImageRenderer(bounds: shown.bounds).image { _ in _ = shown.drawHierarchy(in: shown.bounds, afterScreenUpdates: true) }
                try XCTUnwrap(image.pngData()).write(to: URL(fileURLWithPath: dir).appendingPathComponent("ipad-\(name)-\(scheme == .dark ? "dark" : "light").png"))
            }
        }
        shown.isHidden = true
        window.makeKeyAndVisible()
    }
}
