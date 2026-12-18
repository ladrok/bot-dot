import XCTest
import SwiftUI
import BotdotShared
@testable import BotDot

/// A bot's desktop on boat.dev on the iPhone draws the shared layer's state (BoatPage, BoatStore) and hands its taps
/// back to it. The rules are the shared layer's own tests' (BoatPageTest).
@MainActor
final class BoatTests: XCTestCase {
    func testAMachineThatCannotBeReachedSaysWhyAndOffersNoControl() async throws {
        let model = BoatModel(home: HomeStore(api: unreachableApi()), botId: "b")
        model.start()
        defer { model.stop() }
        for _ in 0..<250 where model.state?.error == nil { try await Task.sleep(for: .milliseconds(20)) }
        let state = try XCTUnwrap(model.state)
        XCTAssertNotNil(state.error)
        XCTAssertNil(state.url, "no stream while botdot cannot be reached")
        XCTAssertFalse(state.canControl)
        model.control()
        let done = await model.done()
        XCTAssertFalse(done, "nothing is handed back from a desktop that does not show")
    }

    func testABotHomeDoesNotKnowIsNotABoatDesktop() async throws {
        let opens = try await BoatStore.companion.opens(home: HomeStore(api: unreachableApi()), botId: "b")
        XCTAssertFalse(opens.boolValue)
        XCTAssertEqual(BoatPage.shared.title(name: " "), "Its screen")
        let boat = Api.companion.JSON.decodeFromString(deserializer: Bot.companion.serializer(), string: #"{"id":"b","name":"Ann","computer":"boat"}"#) as! Bot
        XCTAssertTrue(BoatPage.shared.opens(bot: boat, features: [BoatPage.shared.FEATURE]))
        XCTAssertTrue(ComputerScreen.shared.offers(bot: boat, features: [BoatPage.shared.FEATURE]))
    }
}

/// With BOAT_SHOTS set (TEST_RUNNER_BOAT_SHOTS for xcodebuild) and BOAT_BOTDOT the address of a botdot whose bot "b"
/// has a machine on boat.dev, the desktop as the simulator draws it, light and dark, to that folder; and what it says
/// when botdot cannot be reached. Skipped otherwise.
@MainActor
final class BoatShots: XCTestCase {
    func testShots() async throws {
        let env = ProcessInfo.processInfo.environment
        guard let dir = env["BOAT_SHOTS"], let botdot = env["BOAT_BOTDOT"] else { throw XCTSkip("no BOAT_SHOTS") }
        let home = HomeStore(api: Api(baseUrl: botdot, session: nil, quietMs: 1_000))
        try await shot(dir, "boat", NavigationStack { BoatView(home: home, botId: "b", name: "🛥 Ada", onSaid: { _ in }) })
        // The owner's own PC (own-pc-viewer) opens botdot's screen page: here its screen is off, with its start button.
        let pc = HomeStore(api: Api(baseUrl: botdot, session: nil, quietMs: 1_000))
        try await pc.refresh()
        try await shot(dir, "own-pc", NavigationStack { ScreenView(home: pc, botId: "o", name: "💻 Oli", onSaid: { _ in }) })
        let away = HomeStore(api: unreachableApi())
        try await shot(dir, "boat-error", NavigationStack { BoatView(home: away, botId: "b", name: "🛥 Ada", onSaid: { _ in }) })
    }

    private func shot<V: View>(_ dir: String, _ name: String, _ view: V) async throws {
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = try XCTUnwrap(scene.windows.first)
        for scheme in [UIUserInterfaceStyle.light, .dark] {
            window.overrideUserInterfaceStyle = scheme
            window.rootViewController = UIHostingController(rootView: view)
            window.makeKeyAndVisible()
            try await Task.sleep(for: .seconds(5))
            let image = UIGraphicsImageRenderer(bounds: window.bounds).image { _ in _ = window.drawHierarchy(in: window.bounds, afterScreenUpdates: true) }
            try XCTUnwrap(image.pngData()).write(to: URL(fileURLWithPath: dir).appendingPathComponent("\(name)-\(scheme == .dark ? "dark" : "light").png"))
        }
        window.rootViewController = nil
    }
}
