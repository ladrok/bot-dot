import SwiftUI
import XCTest
import BotdotShared
@testable import BotDot

/// The Chief's first unanswered question on an empty Home (#2448), as Android's HomeScreen and HomeMain: the shared
/// HomeState.homeQuestion, read by the name Swift calls, and the card the iPhone's Home, the iPad's list and Home's page draw.
/// The rule itself is the shared layer's tests' (HomeQuestionTest, HomeStoreTest).
@MainActor
final class HomeQuestionTests: XCTestCase {
    private let chief = Api.companion.JSON.decodeFromString(deserializer: ChiefOverview.companion.serializer(), string: """
        {"chats":[{"id":"newer","unread":1},{"id":"c1","firstQuestion":"What do you do?"}]}
        """) as! ChiefOverview

    private func home(waiting: [Waiting] = []) -> HomeState {
        let state = HomeState(bots: [], groups: [], recent: [], dashboard: Api.companion.JSON.decodeFromString(deserializer: Dashboard.companion.serializer(), string: "{}") as? Dashboard, version: nil, waiting: waiting,
                              lines: [:], error: nil, signInNeeded: false, chiefName: "Chief", chiefUnread: 0, chiefBusy: false, folded: [],
                              projects: [], turnLines: [:], catchUpLine: nil, kept: CatchUp.Kept(front: nil, on: false, done: ""), waitingOnly: false, cards: nil)
        state.chief = chief
        return state
    }

    func testAnEmptyHomeShowsTheChatTheChiefAskedIn() throws {
        let first = try XCTUnwrap(home().homeQuestion)
        XCTAssertEqual(first.id, "c1", "the chat it asked in, which a tap opens, not the newer one")
        XCTAssertEqual(first.firstQuestion, "What do you do?")
        XCTAssertNil(home(waiting: [Waiting(color: nil, text: "Allow?", outfit: nil, bot: nil, permission: nil, group: nil, act: nil, actLabel: nil, chief: false, question: nil)]).homeQuestion,
                     "something waits: Home is not empty")
    }

    func testTheCardDraws() throws {
        let first = try XCTUnwrap(home().homeQuestion)
        let card = HomeQuestionCard(chat: first, chiefName: "Chief", figure: HomeModel.bundledFigure) { _ in }
        XCTAssertNotNil(ImageRenderer(content: card.frame(width: 360)).cgImage)
    }
}
