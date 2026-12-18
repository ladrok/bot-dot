import SwiftUI
import XCTest
import BotdotShared
@testable import BotDot

/// The "New" line and a jump to a message on the iPhone (#2339): where a chat opens is the shared layer's (ChatJump),
/// as Android's app.jump, and the line is drawn as Android's NewLine.
@MainActor
final class NewLineTests: XCTestCase {
    func testAQuestionsKeyOpensItsChatAtTheRunThatAsks() {
        let jump = ChatJump()
        jump.question(q: KeypadWaitQuestion(group: false, id: "b1", runId: "r1"))
        XCTAssertNil(jump.group(groupId: "b1"), "a bot's chat, not a group's")
        XCTAssertEqual(jump.bot(botId: "b1"), "r1")
        XCTAssertNil(jump.bot(botId: "b1"), "taken once")
        jump.question(q: KeypadWaitQuestion(group: true, id: "g1", runId: "r2"))
        XCTAssertEqual(jump.group(groupId: "g1"), "r2")
    }

    func testTheLineIsDrawn() {
        let host = UIHostingController(rootView: NewLineView(color: "#7f77dd").frame(width: 320))
        host.view.layoutIfNeeded()
        XCTAssertGreaterThan(host.sizeThatFits(in: CGSize(width: 320, height: 200)).height, 0)
    }
}

/// Screenshots for a pull request (#2339): the real chats in the app's window against a fake botdot given in
/// NEWLINE_BOTDOT, written to NEWLINE_SHOTS: a bot's and the Chief's "New" line, and a group's chat opened at a member's
/// turn folded under its team's answer. Skipped without them.
@MainActor
final class NewLineShots: XCTestCase {
    func testShots() async throws {
        let env = ProcessInfo.processInfo.environment
        guard let dir = env["NEWLINE_SHOTS"], let botdot = env["NEWLINE_BOTDOT"] else { throw XCTSkip("no NEWLINE_SHOTS") }
        let home = HomeStore(api: Api(baseUrl: botdot, session: nil, quietMs: 1_000))
        func bot(_ json: String) -> Bot { Api.companion.JSON.decodeFromString(deserializer: Bot.companion.serializer(), string: json) as! Bot }
        // The store's parts start again once it takes its botdot: what the test sets comes after.
        try await Task.sleep(for: .milliseconds(300))
        home.store.version.set(v: VersionInfo(app: "", version: "", revision: nil, short: nil, apiVersion: 0, features: ["unread", "groups"],
                                              frontDoor: false, docker: false, boat: false, android: nil))
        home.store.bots.set(v: [bot(##"{"id":"b1","name":"Coder","color":"#7f77dd","unread":2,"firstUnread":"r4"}"##), bot(##"{"id":"b2","name":"Reviewer","color":"#d4537e"}"##)])
        home.store.groups.set(v: Group.companion.list(answer: #"[{"id":"g1","name":"Dev","members":["b1","b2"],"unread":1,"firstUnread":"g3"}]"#) as NSArray)
        try await shot(dir, "bot-new-line", at: [3]) { NavigationStack { ChatView(home: home, botId: "b1", name: "Coder") } }
        try await shot(dir, "chief-new-line", at: [3]) { NavigationStack { ChiefView(home: home) } }
        try await shot(dir, "group-new-line", at: [3]) { NavigationStack { GroupChatView(home: home, groupId: "g1", name: "Dev", figure: nil) } }
        try await shot(dir, "group-jump", at: [0.8, 1.2]) {
            home.jump.hit = GroupJump.At(groupId: "g1", runId: "g1").hit() // a member's turn, folded under the team's answer
            return NavigationStack { GroupChatView(home: home, groupId: "g1", name: "Dev", figure: nil) }
        }
    }

    /// The view made by [make] in the app's window, light and dark, taken [at] these seconds after it shows.
    private func shot<V: View>(_ dir: String, _ name: String, at: [Double], _ make: () -> V) async throws {
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = try XCTUnwrap(scene.windows.first)
        for scheme in [UIUserInterfaceStyle.light, .dark] {
            window.overrideUserInterfaceStyle = scheme
            // In the app a chat is in its window's scene, which is active; here the window has none.
            window.rootViewController = UIHostingController(rootView: make().environment(\.scenePhase, .active))
            window.makeKeyAndVisible()
            var waited = 0.0
            for (i, s) in at.enumerated() {
                try await Task.sleep(for: .seconds(s - waited))
                waited = s
                let image = UIGraphicsImageRenderer(bounds: window.bounds).image { _ in _ = window.drawHierarchy(in: window.bounds, afterScreenUpdates: true) }
                let suffix = at.count > 1 ? "-\(i)" : ""
                try XCTUnwrap(image.pngData()).write(to: URL(fileURLWithPath: dir).appendingPathComponent("\(name)\(suffix)-\(scheme == .dark ? "dark" : "light").png"))
            }
            window.rootViewController = nil
            try await Task.sleep(for: .milliseconds(300)) // the chat left: its report and its line end
        }
    }
}
