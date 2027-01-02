import XCTest
import SwiftUI
import BotdotShared
@testable import BotDot

/// The small screens of #2352 reach the shared layer by the names Swift calls: the owner's MCP servers' line, a login's
/// other saved logins and their search, and what a bot's screen offers. The rules are the shared layer's own tests'.
@MainActor
final class SmallScreensTests: XCTestCase {
    func testTheLoginFormsOtherLoginsAreSearchedOnlyWhenTheListIsLong() {
        func other(_ i: Int) -> NeedsOtherLogin {
            let login = OtherLogin(id: "o\(i)", name: "Login \(i)", username: i == 1 ? "me" : "", site: "site\(i).example")
            let confirm = OtherLogins.Confirm(lead: "", login: login.name, savedFor: "", on: "", host: "", warning: "", yes: "")
            return NeedsOtherLogin(login: login, confirm: confirm, press: NeedsDesk.companion.OTHER_LOGIN + login.id)
        }
        func form(_ others: [NeedsOtherLogin]) -> NeedsLoginForm {
            NeedsLoginForm(types: [], typeLabel: "", type: "login", username: nil, typed: "", secret: "", multiline: false, master: nil,
                           save: "", decline: "", busy: false, others: others, usingOther: false, lead: "")
        }
        let few = form([other(1), other(2)])
        XCTAssertFalse(few.searches)
        XCTAssertEqual(few.shown(typed: "nothing like it").map(\.id), ["o1", "o2"], "a short list is never filtered")
        XCTAssertEqual(few.others.first?.label, "Login 1 · me")
        let many = form((1...8).map(other))
        XCTAssertTrue(many.searches)
        XCTAssertEqual(many.shown(typed: "site3").map(\.id), ["o3"])
        XCTAssertEqual(many.others.first?.press, "other:o1")
    }
}

/// With SMALL_SHOTS set (TEST_RUNNER_SMALL_SHOTS for xcodebuild) and SMALL_BOTDOT the address of a botdot, the screens
/// of #2352 as the simulator draws them in the app's window, light and dark, to that folder. Skipped otherwise.
@MainActor
final class SmallScreensShots: XCTestCase {
    func testShots() async throws {
        let env = ProcessInfo.processInfo.environment
        guard let dir = env["SMALL_SHOTS"], let botdot = env["SMALL_BOTDOT"] else { throw XCTSkip("no SMALL_SHOTS") }
        let api = Api(baseUrl: botdot, session: nil, quietMs: 1_000)
        let home = HomeStore(api: api)
        try await home.refresh()
        try await shot(dir, "apps", NavigationStack { AppsView(home: home) })
        try await shot(dir, "screen", NavigationStack { ScreenView(home: home, botId: "a", name: "Ada", onSaid: { _ in }) })
        try await shot(dir, "needs", NavigationStack { NeedsYouView(home: home, figure: nil) })
        let needs = NeedsYouModel(home: home)
        needs.start()
        for _ in 0..<250 where needs.state?.cards.first(where: { $0.login != nil }) == nil { try await Task.sleep(for: .milliseconds(20)) }
        if let other = needs.state?.cards.compactMap(\.login).first?.others.first {
            try await shot(dir, "needs-other-login", NavigationStack {
                List { OtherLoginConfirm(confirm: other.confirm, back: {}, yes: {}) }.navigationTitle(tr("Needs you")).navigationBarTitleDisplayMode(.inline)
            })
        }
        needs.stop()
        try await shot(dir, "feedback", FeedbackView(api: api, shotsOn: false, developers: true, reports: true, moved: { _ in }, sent: {}))
        try await shot(dir, "my-reports", MyReportsView(api: api))
        let fixed = try await FrontDoorDesk(api: api).fixedNotices()
        try await shot(dir, "fixed", FixedNoticeSheet(reports: fixed, close: {}))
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
