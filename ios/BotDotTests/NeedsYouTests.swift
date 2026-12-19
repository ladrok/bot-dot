import SwiftUI
import XCTest
import BotdotShared
@testable import BotDot

/// Needs you on the iPhone draws the shared layer's cards (NeedsDesk) and hands its taps back to it.
@MainActor
final class NeedsYouTests: XCTestCase {
    func testTheScreenGetsTheSharedStateOnTheMainThread() async throws {
        let model = NeedsYouModel(home: HomeStore(api: unreachableApi()))
        model.start()
        defer { model.stop() }
        for _ in 0..<50 where model.state == nil { try await Task.sleep(for: .milliseconds(20)) }
        let state = try XCTUnwrap(model.state)
        XCTAssertFalse(state.loaded, "no botdot answered: nothing is drawn as done")
        XCTAssertNil(state.allDone)
    }

    func testATapOnACardThatIsNotThereSendsNothing() async {
        let model = NeedsYouModel(home: HomeStore(api: unreachableApi()))
        defer { model.stop() }
        let url = await model.press("a:gone", NeedsDesk.companion.YES)
        XCTAssertNil(url)
    }

    /// The app switcher's cover (#2462) stays while any place holds a secret, until the last lets go.
    func testTheSecretsCoverCountsEachPlaceThatHoldsASecret() {
        let secrets = Secrets()
        secrets.hold()
        secrets.hold()
        XCTAssertEqual(secrets.held, 2)
        secrets.release()
        XCTAssertEqual(secrets.held, 1, "one place still holds one")
        secrets.release()
        XCTAssertEqual(secrets.held, 0)
    }

    /// The cover is a window of its own over the scene, raised and taken down again.
    func testTheCoverIsAWindowOverTheScene() throws {
        let cover = CoverWindow()
        cover.show(true) // no scene yet: nothing to cover
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let before = scene.windows.count
        cover.scene = scene
        cover.show(true)
        XCTAssertEqual(scene.windows.count, before + 1)
        let raised = try XCTUnwrap(scene.windows.last)
        XCTAssertGreaterThan(raised.windowLevel, .alert)
        XCTAssertFalse(raised.isHidden)
        cover.show(false)
        XCTAssertTrue(raised.isHidden, "active again: the cover goes")
    }

    func testSeveralQuestionsAreOneMessageAsOnAndroid() {
        XCTAssertEqual(NeedsDeskKt.questionsAnswer(questions: ["Which day?"], answers: [""]), "Which day?\n→ –")
    }

    /// A chat's cards (ChatNeedsView) come from the same shared desk, for that chat: nothing waits yet, and no Approve all.
    func testAChatGetsItsOwnCardsFromTheSharedLayer() async throws {
        let model = NeedsYouModel(home: HomeStore(api: unreachableApi()), chat: "coder")
        model.namedHere([["0a1b2c3d"]])
        model.start()
        defer { model.stop() }
        for _ in 0..<50 where model.state == nil { try await Task.sleep(for: .milliseconds(20)) }
        let state = try XCTUnwrap(model.state)
        XCTAssertTrue(state.cards.isEmpty)
        XCTAssertNil(state.approveAll)
    }

    /// The cards a reply names: only a reply that ended well names them, and a card named twice stands under the newest.
    func testARepliesNamedCardsAreItsOwnAndTheNewestTakesARepeat() {
        let runs = ["""
            {"id":"r1","status":"success","startedAt":"2026-12-18T10:00:00Z","cards":["0a1b2c3d"]}
            """, """
            {"id":"r2","status":"success","startedAt":"2026-12-18T11:00:00Z","cards":["0a1b2c3d","11112222"]}
            """, """
            {"id":"r3","status":"error","startedAt":"2026-12-18T12:00:00Z","cards":["33334444"]}
            """].map { Api.companion.JSON.decodeFromString(deserializer: Run.companion.serializer(), string: $0) as! Run }
        let named = NamedCards.shared.ofRuns(runs: runs)
        XCTAssertEqual(named["r1"], [])
        XCTAssertEqual(named["r2"], ["0a1b2c3d", "11112222"])
        XCTAssertEqual(named["r3"], [])
    }
}

/// Screenshots for a pull request (#2396): what waits inside a bot's chat, the Chief's and a group's, in the app's window
/// against a fake botdot given in CHATNEEDS_BOTDOT, written to CHATNEEDS_SHOTS. Skipped without them.
@MainActor
final class ChatNeedsShots: XCTestCase {
    func testShots() async throws {
        let env = ProcessInfo.processInfo.environment
        guard let dir = env["CHATNEEDS_SHOTS"], let botdot = env["CHATNEEDS_BOTDOT"] else { throw XCTSkip("no CHATNEEDS_SHOTS") }
        let home = HomeStore(api: Api(baseUrl: botdot, session: nil, quietMs: 1_000))
        try await Task.sleep(for: .milliseconds(300))
        try await shot(dir, "bot-chat") { NavigationStack { ChatView(home: home, botId: "b1", name: "Coder") } }
        try await shot(dir, "bot-empty") { NavigationStack { ChatView(home: home, botId: "b3", name: "Writer") } }
        try await shot(dir, "chief-chat") { NavigationStack { ChiefView(home: home, chatId: "c1") } }
        try await shot(dir, "group-chat") { NavigationStack { GroupChatView(home: home, groupId: "g1", name: "Dev", figure: HomeModel.bundledFigure) } }
    }

    /// The view made by [make] in the app's window, light and dark, a few seconds after it shows.
    private func shot<V: View>(_ dir: String, _ name: String, _ make: () -> V) async throws {
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = try XCTUnwrap(scene.windows.first)
        for scheme in [UIUserInterfaceStyle.light, .dark] {
            window.overrideUserInterfaceStyle = scheme
            window.rootViewController = UIHostingController(rootView: make().environment(\.scenePhase, .active))
            window.makeKeyAndVisible()
            try await Task.sleep(for: .seconds(4))
            let image = UIGraphicsImageRenderer(bounds: window.bounds).image { _ in _ = window.drawHierarchy(in: window.bounds, afterScreenUpdates: true) }
            try XCTUnwrap(image.pngData()).write(to: URL(fileURLWithPath: dir).appendingPathComponent("\(name)-\(scheme == .dark ? "dark" : "light").png"))
            window.rootViewController = nil
            try await Task.sleep(for: .milliseconds(300))
        }
    }
}
