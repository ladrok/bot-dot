import SwiftUI
import XCTest
import BotdotShared
@testable import BotDot

/// A project update as its card on the iPhone (#2343): the shared ProjectUpdateCard's data draws folded and unfolded,
/// in a bot's chat and the Chief's.
@MainActor
final class ProjectUpdateCardTests: XCTestCase {
    private let update = #"""
    {"project":{"id":"p1","name":"Qwotz Development"},"since":"2026-11-24T09:00:00.000Z","summary":"1 needs you",
     "pills":[{"level":"warn","text":"1 needs you"},{"level":"err","text":"1 blocker"},{"level":"info","text":"2 in progress"}],
     "needs":[{"botId":"infra","cardId":"ask9","name":"Infra Admin","text":"May I sign in?"}],
     "blockers":[{"botId":"infra","runId":"r5","name":"Infra Admin","text":"No **access**"}],
     "goals":[{"name":"Version 1.0","value":"4","of":"of 6 steps","ratio":0.66,"level":"ok"}],
     "done":[{"text":"Groq removed"}],"decisions":[{"text":"Mail goes through Brevo"}],
     "work":[{"chatId":"c1","name":"Chief","text":"","state":"working"},{"name":"Mail","text":"Decide on Brevo","state":"planned"}],
     "replies":[{"botId":"qa","runId":"r9","name":"QA Tester","text":"Three new issues","at":"2026-11-25T08:41:00.000Z"}],
     "quiet":"No new decisions."}
    """#

    private func message(_ json: String) -> ChiefMessage {
        Api.companion.JSON.decodeFromString(deserializer: ChiefMessage.companion.serializer(), string: json) as! ChiefMessage
    }

    func testTheCardDrawsFoldedAndUnfolded() throws {
        let m = message(#"{"role":"chief","text":"Project update","projectUpdate":"k1","update":\#(update)}"#)
        let card = try XCTUnwrap(m.update)
        XCTAssertTrue(card.hasBody)
        let ways = ProjectUpdateWays(bots: [], groups: [], cards: ["ask9": "bot/infra"], figure: nil, open: { _ in }, project: { _ in })
        let folded = ImageRenderer(content: ProjectUpdateCardView(card: card, key: "k1").environment(\.projectUpdateWays, ways).frame(width: 360))
        let shut = try XCTUnwrap(folded.cgImage)
        UnfoldedUpdates.shared.toggle("k1")
        defer { UnfoldedUpdates.shared.toggle("k1") }
        let unfolded = ImageRenderer(content: ProjectUpdateCardView(card: card, key: "k1").environment(\.projectUpdateWays, ways)
            .environment(\.chatHere, ChatHere(route: "bot/infra") { _, _ in }).frame(width: 360))
        let open = try XCTUnwrap(unfolded.cgImage)
        XCTAssertGreaterThan(open.height, shut.height, "unfolded, its sections show")
    }

    func testAnOlderServersUpdateIsItsText() {
        XCTAssertNil(message(#"{"role":"chief","text":"Project update","projectUpdate":"k1"}"#).update)
    }
}
