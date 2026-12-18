import XCTest
import SwiftUI
@testable import BotDot
import BotdotShared

/// A reply with everything a chat adds to its Markdown (#2409): Copy, "Open on web", site icons, a bot's name, a file
/// path, a column of numbers, a searched word and product cards.
private let reply = """
    Asked **Reviewer** about `~/notes/plan.md`: see ~/notes/plan.md and news.example.com/today.

    | Item | Price |
    | --- | --- |
    | Kettle | 39,99 |
    | Toaster | 129 |

    ```mermaid
    graph LR
      A --> B
    ```

    ```products
    [{"name":"Kettle 1.7 l","price":"€39.99","was":"€49.99","store":"shop.example","rating":4.6,"reviews":2140,"url":"https://shop.example/k","why":"Quiet, and it keeps warm."},
     {"name":"Toaster","price":"€129","store":"shop.example","url":"https://shop.example/t","arrives":"Tomorrow"}]
    ```
    """

@MainActor
private func chat(_ api: Api, opened: @escaping (String) -> Void = { _ in }) -> MarkdownChat {
    MarkdownChat(api: api, web: ReplyExtrasKt.chatOnWeb(baseUrl: api.baseUrl, kind: "bot", id: "b1"), sites: true, cards: true,
                 bots: [BotNames.Bot(id: "b2", name: "Reviewer")], open: opened)
}

@MainActor
final class MarkdownExtrasTests: XCTestCase {
    func testAReplyWithEveryExtraIsDrawn() {
        let api = Api(baseUrl: "http://127.0.0.1:9", session: nil, quietMs: 1_000)
        let view = MarkdownView(text: reply, paths: true).environment(\.markdownChat, chat(api)).frame(width: 360)
        let host = UIHostingController(rootView: view)
        host.view.layoutIfNeeded()
        XCTAssertGreaterThan(host.sizeThatFits(in: CGSize(width: 360, height: 4000)).height, 400)
    }

    func testAProductsFenceIsReadAndANumberColumnFound() {
        let blocks = MarkdownKt.parseBlocks(src: reply)
        XCTAssertEqual(Products.shared.of(b: blocks.last!)?.count, 2)
        XCTAssertEqual(ReplyExtrasKt.numericColumns(rows: [["Item", "Price"], ["Kettle", "39,99"]]).get(index: 1), true)
    }
}

/// Screenshots for a pull request (#2409): the reply above in the app's window, light and dark, written to MARKDOWN_SHOTS
/// (TEST_RUNNER_MARKDOWN_SHOTS for xcodebuild). Skipped without it.
@MainActor
final class MarkdownExtrasShots: XCTestCase {
    func testShots() async throws {
        guard let dir = ProcessInfo.processInfo.environment["MARKDOWN_SHOTS"] else { throw XCTSkip("no MARKDOWN_SHOTS") }
        let api = Api(baseUrl: "http://127.0.0.1:9", session: nil, quietMs: 1_000)
        SearchMarks.shared.terms = SearchWords.shared.of(query: "kettle")
        defer { SearchMarks.shared.terms = [] }
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = try XCTUnwrap(scene.windows.first)
        for scheme in [UIUserInterfaceStyle.light, .dark] {
            window.overrideUserInterfaceStyle = scheme
            let page = NavigationStack {
                ScrollView { MarkdownView(text: reply, paths: true).padding() }.navigationTitle("Coder").navigationBarTitleDisplayMode(.inline)
            }
            .environment(\.markdownChat, chat(api))
            .environment(\.answerBot, "b1")
            window.rootViewController = UIHostingController(rootView: page)
            window.makeKeyAndVisible()
            try await Task.sleep(for: .seconds(1))
            let image = UIGraphicsImageRenderer(bounds: window.bounds).image { _ in _ = window.drawHierarchy(in: window.bounds, afterScreenUpdates: true) }
            try XCTUnwrap(image.pngData()).write(to: URL(fileURLWithPath: dir).appendingPathComponent("markdown-\(scheme == .dark ? "dark" : "light").png"))
            window.rootViewController = nil
        }
    }
}
