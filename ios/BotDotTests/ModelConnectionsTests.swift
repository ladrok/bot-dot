import XCTest
import SwiftUI
import BotdotShared
@testable import BotDot

/// The first run's model setup and Accounts and keys on the iPhone (#2329, #2330) draw the shared layer's ModelConnectionsDesk.
@MainActor
final class ModelConnectionsTests: XCTestCase {
    func testASetupThatCannotBeReadSaysWhyAndOffersTryAgain() async throws {
        let model = ModelConnectionsModel(api: unreachableApi(), zone: nil)
        model.start()
        await model.load()
        for _ in 0..<250 where (model.state?.error ?? "").isEmpty { try await Task.sleep(for: .milliseconds(20)) }
        let state = try XCTUnwrap(model.state)
        XCTAssertFalse(state.error.isEmpty)
        XCTAssertTrue(state.showsRetry)
        XCTAssertNil(state.setupTitle)
        XCTAssertNil(state.setupChoices)
        XCTAssertFalse(state.canFinish)
        let finished = await model.run { try await $0.finish(name: "") }
        XCTAssertFalse(finished, "nothing to finish before a model is connected")
    }

    /// ChatGPT, providers and custom connections (#2330): the boxes open and close in the shared layer, which names the API types.
    func testTheBoxesOfTheOtherConnectionsAreTheSharedLayers() async throws {
        let model = ModelConnectionsModel(api: unreachableApi(), zone: nil)
        model.start()
        model.store.customOpen(id: nil)
        for _ in 0..<100 where model.state?.customForm == nil { try await Task.sleep(for: .milliseconds(20)) }
        let form = try XCTUnwrap(model.state?.customForm)
        XCTAssertNil(form.id, "a new connection")
        XCTAssertFalse(form.canSave(name: "Lab", url: "https://lab/v1", model: ""))
        XCTAssertTrue(form.canSave(name: "Lab", url: "https://lab/v1", model: "m"))
        model.store.customCancel()
        for _ in 0..<100 where model.state?.customForm != nil { try await Task.sleep(for: .milliseconds(20)) }
        XCTAssertNil(model.state?.customForm)
        XCTAssertEqual(CustomForm.companion.protocols.map { CustomForm.companion.protocolLabel(of: $0) }, ["Responses", "Chat Completions"])
        XCTAssertEqual(model.store.providerOpen(), "", "no setup read: no provider to connect")
        XCTAssertNil(model.state?.providerForm)
        XCTAssertNil(model.state?.chatgptSignInStep)
    }

    func testSigningOutOfClaudeSaysWhatStops() {
        XCTAssertEqual(ModelConnectionsState.companion.signOutText(running: 0), "Bots can't run until you sign in again.")
        XCTAssertEqual(ModelConnectionsState.companion.signOutText(running: 1),
                       "Bots can't run until you sign in again.\n\nA bot is working right now; it will be stopped.")
    }
}

/// With ACCOUNTS_SHOTS set (TEST_RUNNER_ACCOUNTS_SHOTS for xcodebuild) and ACCOUNTS_BOTDOTS a comma-separated list of
/// `name=address` of fake botdots, each one's Setup and Accounts and keys as the simulator draws them in the app's window,
/// to that folder. Skipped otherwise.
@MainActor
final class ModelConnectionsShots: XCTestCase {
    func testShots() async throws {
        let env = ProcessInfo.processInfo.environment
        guard let dir = env["ACCOUNTS_SHOTS"], let botdots = env["ACCOUNTS_BOTDOTS"] else { throw XCTSkip("no ACCOUNTS_SHOTS") }
        for pair in botdots.split(separator: ",") {
            let parts = pair.split(separator: "=", maxSplits: 1).map(String.init)
            let (name, botdot) = (parts[0], parts[1])
            let api = Api(baseUrl: botdot, session: nil, quietMs: 1_000)
            let app = AppModel()
            try await shot(dir, "\(name)-setup", ModelSetupView(app: app, server: botdot, api: api))
            try await shot(dir, "\(name)-accounts", NavigationStack { AccountsKeysView(api: api) {} })
            if name == "settings" {
                try await shot(dir, "\(name)-settings", NavigationStack { SettingsView(app: app, home: HomeStore(api: api)) })
            }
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
