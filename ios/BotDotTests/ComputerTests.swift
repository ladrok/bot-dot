import XCTest
import SwiftUI
import BotdotShared
@testable import BotDot

/// Settings → Computer on the iPhone (#2331) draws the shared layer's ComputerDesk and ComputerSection, with Android's rules.
@MainActor
final class ComputerTests: XCTestCase {
    func testABotdotThatAnswersNothingShowsNoComputerRow() async throws {
        let model = ComputerModel(home: HomeStore(api: unreachableApi()))
        model.start()
        try await model.store.load() // the reads, refused at once, are over
        for _ in 0..<250 where model.state == nil { try await Task.sleep(for: .milliseconds(20)) }
        XCTAssertNil(model.state?.features, "nothing answered")
        let section = try XCTUnwrap(model.section)
        XCTAssertEqual(section.kind, .none)
    }

    func testTheSectionAndWhatAMoveAsksAreTheSharedLayers() {
        let place = ComputerPlace(place: "linux", boat: true, ownKey: false, ownPc: false)
        let s = ComputerSection.companion.of(features: ["account-computer"], advanced: true, place: place, sizes: nil, ownPc: nil, boatKey: nil)
        XCTAssertEqual(s.kind, .section)
        XCTAssertEqual(s.value, "This machine")
        XCTAssertEqual(s.where?.place, "linux")
        XCTAssertEqual(ComputerSection.companion.ask(pcWhere: false, bots: [], features: [], from: "linux", to: "boat"), .none)
        XCTAssertTrue(ComputerSection.companion.cancels(from: "own", to: "linux"))
        XCTAssertEqual(OwnPcRules.shared.doCopyQuestion(to: "boat"), "Copy the bots' files to the Boat PC?")
    }
}

/// With COMPUTER_SHOTS set (TEST_RUNNER_COMPUTER_SHOTS for xcodebuild) and COMPUTER_BOTDOT the address of a botdot,
/// Settings → Computer as the simulator draws it in the app's window, to that folder. Skipped otherwise.
@MainActor
final class ComputerShots: XCTestCase {
    func testShots() async throws {
        let env = ProcessInfo.processInfo.environment
        guard let dir = env["COMPUTER_SHOTS"], let botdot = env["COMPUTER_BOTDOT"] else { throw XCTSkip("no COMPUTER_SHOTS") }
        let name = env["COMPUTER_SHOT_NAME"] ?? "computer"
        let home = HomeStore(api: Api(baseUrl: botdot, session: nil, quietMs: 1_000))
        let model = ComputerModel(home: home)
        model.start()
        for _ in 0..<250 where model.state?.ownPc == nil { try await Task.sleep(for: .milliseconds(20)) }
        let app = AppModel()
        try await shot(dir, "\(name)-settings", NavigationStack { SettingsView(app: app, home: home) })
        try await shot(dir, name, NavigationStack { ComputerSettingsView(model: model) })
        if model.state?.ownPc?.linked == false {
            try await model.store.makeLine()
            try await shot(dir, "\(name)-line", NavigationStack { ComputerSettingsView(model: model) })
        }
    }

    private func shot<V: View>(_ dir: String, _ name: String, _ view: V) async throws {
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = try XCTUnwrap(scene.windows.first)
        for scheme in [UIUserInterfaceStyle.light, .dark] {
            window.overrideUserInterfaceStyle = scheme
            window.rootViewController = UIHostingController(rootView: view)
            window.makeKeyAndVisible()
            try await Task.sleep(for: .seconds(3))
            let image = UIGraphicsImageRenderer(bounds: window.bounds).image { _ in _ = window.drawHierarchy(in: window.bounds, afterScreenUpdates: true) }
            try XCTUnwrap(image.pngData()).write(to: URL(fileURLWithPath: dir).appendingPathComponent("\(name)-\(scheme == .dark ? "dark" : "light").png"))
        }
    }
}
