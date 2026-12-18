import XCTest
import SwiftUI
import BotdotShared
@testable import BotDot

/// An empty Home, with the live feed trying again or not.
private func home(unreachable: Bool) -> HomeState {
    let state = HomeState(bots: nil, groups: nil, recent: nil, dashboard: nil, version: nil, waiting: [], lines: [:], error: nil,
                          signInNeeded: false, chiefName: "", chiefUnread: 0, chiefBusy: false, folded: [], projects: [], turnLines: [:],
                          catchUpLine: nil, kept: CatchUp.Kept(front: nil, on: false, done: ""), waitingOnly: false, cards: nil)
    state.unreachable = unreachable
    return state
}

/// The leftovers of #2413 reach the shared layer by the names Swift calls: Home's New chat and New bot, "Can't reach
/// botdot", a bot's Scheduled jobs line and the shared rooms' hints. The rules are the shared layer's own tests'.
@MainActor
final class SmallParityTests: XCTestCase {
    func testNewChatOpensANewConversationAndNewBotStartsTheChiefsBox() {
        XCTAssertEqual(ChiefRoute.newChat.words, "", "any words open a new conversation; none are filled")
        XCTAssertNil(ChiefRoute.newChat.chatId)
        XCTAssertEqual(ChiefRoute.newBot.words, "A new bot that ")
    }

    func testHomeSaysItCantReachBotdotOnlyWhileTheFeedRetries() {
        XCTAssertEqual(home(unreachable: true).unreachableLine, "Can't reach botdot")
        XCTAssertNil(home(unreachable: false).unreachableLine)
    }

    func testTheRoomsListSaysTheyAreOff() {
        XCTAssertEqual(RoomsState(on: false, links: false, loaded: true, invites: [], rooms: [], row: nil).off, RoomWords.shared.OFF)
        XCTAssertNil(RoomsState(on: true, links: false, loaded: true, invites: [], rooms: [], row: nil).off)
    }
}

/// With SMALL_SHOTS set (TEST_RUNNER_SMALL_SHOTS for xcodebuild), SMALL_BOTDOT the address of a botdot with shared rooms
/// on and SMALL_BOTDOT_OFF one with them off, the parts of #2413 as the simulator draws them in the app's window, light
/// and dark, to that folder. Skipped otherwise.
@MainActor
final class SmallParityShots: XCTestCase {
    func testShots() async throws {
        let env = ProcessInfo.processInfo.environment
        guard let dir = env["SMALL_SHOTS"], let botdot = env["SMALL_BOTDOT"], let off = env["SMALL_BOTDOT_OFF"] else { throw XCTSkip("no SMALL_SHOTS") }
        let app = AppModel(directory: FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString),
                           sessions: KeychainSessions(service: "shots-\(UUID().uuidString)"))
        // Home's top as HomeView draws it: "Can't reach botdot" over the keys, and the "+" beside the ⋯ menu.
        let unreachable = home(unreachable: true)
        try await shot(dir, "home", NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 8) {
                    if let line = unreachable.unreachableLine { UnreachableLine(text: line) }
                    Text(tr("No bots yet. Ask the Chief of Staff to make one.")).foregroundStyle(.secondary).padding(16)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .navigationTitle("botdot")
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) { HomeNewMenu(newChat: {}, newBot: {}) }
                ToolbarItem(placement: .topBarTrailing) { Image(systemName: "ellipsis.circle") }
            }
        })
        let api = Api(baseUrl: botdot, session: nil, quietMs: 1_000)
        let home = HomeStore(api: api)
        try await home.refresh()
        // The "+" menu's two rows, as the menu shows them.
        try await shot(dir, "home-new", NavigationStack {
            List {
                Button {} label: { Label(tr("New chat"), systemImage: "square.and.pencil") }
                Button {} label: { Label(tr("New bot"), systemImage: "plus") }
            }
            .navigationTitle(tr("New")).navigationBarTitleDisplayMode(.inline)
        })
        try await shot(dir, "settings", NavigationStack {
            SettingsView(app: app, home: home, deletion: AccountDeletion.OfferDelete(account: "ann", warning: "")) { _ in }
        }, wait: 5)
        let bots = try await api.bots()
        try await shot(dir, "jobs", NavigationStack {
            Form {
                ForEach(bots, id: \.id) { b in
                    Section(b.name) { NavigationLink {} label: { JobsRowLabel(line: BotSettings.shared.jobsLine(b: b)) } }
                }
            }
            .navigationTitle(tr("Scheduled jobs")).navigationBarTitleDisplayMode(.inline)
        })
        let rooms = RoomsModel(home: home)
        rooms.start()
        try await shot(dir, "room-settings", NavigationStack { RoomSettingsView(rooms: rooms, id: "r1", figure: nil) }, wait: 5)
        let offHome = HomeStore(api: Api(baseUrl: off, session: nil, quietMs: 1_000))
        let offRooms = RoomsModel(home: offHome)
        offRooms.start()
        try await shot(dir, "rooms-off", NavigationStack { RoomsView(rooms: offRooms, figure: nil) }, wait: 5)
    }

    private func shot<V: View>(_ dir: String, _ name: String, _ view: V, wait: Int = 3) async throws {
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = try XCTUnwrap(scene.windows.first)
        for scheme in [UIUserInterfaceStyle.light, .dark] {
            window.overrideUserInterfaceStyle = scheme
            window.rootViewController = UIHostingController(rootView: view)
            window.makeKeyAndVisible()
            try await Task.sleep(for: .seconds(wait))
            let image = UIGraphicsImageRenderer(bounds: window.bounds).image { _ in _ = window.drawHierarchy(in: window.bounds, afterScreenUpdates: true) }
            try XCTUnwrap(image.pngData()).write(to: URL(fileURLWithPath: dir).appendingPathComponent("\(name)-\(scheme == .dark ? "dark" : "light").png"))
        }
    }
}
