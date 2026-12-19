import SwiftUI
import XCTest
import BotdotShared
@testable import BotDot

/// The App Store screenshots (docs/app-store/README.md, step 7), driven by scripts/ios-store-screenshots.sh: with
/// STORE_SHOTS a folder (TEST_RUNNER_STORE_SHOTS for xcodebuild) and STORE_SCENE the scene.json the Play screenshots'
/// scene wrote (docs/google-play/screenshots/scene.cjs: a botdot on this computer with made-up bots and chats), each
/// screen is the app's own view in the app's window, dark, and the script takes the simulator's picture of it, status
/// bar included. For each picture this test writes `<folder>/ready` holding its name and waits until the script has
/// removed it. An iPhone gets 8 pictures, an iPad 7, its list beside each chat. Skipped otherwise.
@MainActor
final class StoreShots: XCTestCase {
    /// What scene.cjs wrote: its address and the ids of what is pictured.
    private struct Scene: Decodable {
        struct Bots: Decodable { let watch: String; let money: String }
        let base: String
        let bots: Bots
        let chief: String
        let group: String
        let project: String
        private enum CodingKeys: String, CodingKey { case base, bots, chief, group = "team", project }
    }

    func testShots() async throws {
        let env = ProcessInfo.processInfo.environment
        guard let dir = env["STORE_SHOTS"], let scenePath = env["STORE_SCENE"] else { throw XCTSkip("no STORE_SHOTS") }
        let scene = try JSONDecoder().decode(Scene.self, from: Data(contentsOf: URL(fileURLWithPath: scenePath)))
        let windowScene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = try XCTUnwrap(windowScene.windows.first)
        window.overrideUserInterfaceStyle = .dark
        let api = { Api(baseUrl: scene.base, session: nil, quietMs: Api.companion.QUIET_MS) } // as AppModel.api makes it
        let pad = UIDevice.current.userInterfaceIdiom == .pad

        // Home, with a chat opened from it as a notification's tap opens one (AppModel.chatToOpen, a PushNotices
        // target): the iPad's list stays beside it.
        func homeOpening(_ chat: String?) -> AnyView {
            let app = AppModel(directory: FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString))
            if let chat { app.open(PushNotices.shared.opens(target: chat, thread: nil)) }
            return AnyView(HomeView(model: app, server: scene.base, api: api()))
        }
        // A screen Home pushes, drawn without Home under it.
        let model = HomeModel(api: api())
        await model.refresh()
        func alone(_ view: some View) -> AnyView { AnyView(NavigationStack { view }) }

        // Make one screen at a time. Keeping the Home views in the list also keeps their live feeds open.
        var shots: [(String, () -> AnyView)] = [
            ("home", { homeOpening(nil) }),
            ("chief", { homeOpening("chief:\(scene.chief)") }),
        ]
        // The iPad's Home shows Needs you's cards beside its list already.
        if !pad { shots.append(("needs-you", { alone(NeedsYouView(home: model.home, figure: model.figure)) })) }
        shots += [
            ("server", { homeOpening("bot:\(scene.bots.watch)") }),
            ("spending", { homeOpening("bot:\(scene.bots.money)") }),
            ("group", { homeOpening("group:\(scene.group)") }),
            ("project", { alone(ProjectView(home: model.home, id: scene.project, figure: model.figure)) }),
            ("board", { alone(BoardView(home: model.home, figure: model.figure)) }),
        ]
        let ready = URL(fileURLWithPath: dir).appendingPathComponent("ready")
        for (i, (subject, view)) in shots.enumerated() {
            let name = "\(i + 1)-\(subject)"
            window.rootViewController = UIHostingController(rootView: view())
            window.makeKeyAndVisible()
            try await Task.sleep(for: .seconds(6))
            try Data(name.utf8).write(to: ready, options: .atomic)
            var waited = 0
            while FileManager.default.fileExists(atPath: ready.path), waited < 600 {
                try await Task.sleep(for: .milliseconds(100))
                waited += 1
            }
            XCTAssertFalse(FileManager.default.fileExists(atPath: ready.path), "the picture of \(name) was not taken")
        }
        window.rootViewController = UIHostingController(rootView: Color.clear)
    }
}
