import XCTest
import SwiftUI
import BotdotShared
@testable import BotDot

/// Home's keys on the iPhone (#2345): Swift reaches the shared layer's sections, "Waiting on me", where a key leads and
/// the catch-up line, and the keys, the switch and a note tile draw.
@MainActor
final class HomeKeysTests: XCTestCase {
    private func bot(_ json: String) -> Bot { Api.companion.JSON.decodeFromString(deserializer: Bot.companion.serializer(), string: json) as! Bot }

    private func state(waitingOnly: Bool, folded: Set<String> = [], kept: CatchUp.Kept = CatchUp.Kept(front: nil, on: false, done: ""), line: CatchUpLine? = nil) -> HomeState {
        let bots = [
            bot(#"{"id":"p","name":"Pip","pinned":1}"#),
            bot(#"{"id":"a","name":"Ada","group":"Work","asks":{"text":"Which one?","runId":"r7"}}"#),
            bot(#"{"id":"q","name":"Quin","group":"Work","running":true}"#),
            bot(#"{"id":"u","name":"Una","group":"Home","unread":2}"#),
        ]
        return HomeState(bots: bots, groups: [], recent: [], dashboard: nil, version: nil, waiting: [], lines: [:], error: nil, signInNeeded: false,
                         chiefName: "Chief of Staff", chiefUnread: 1, chiefBusy: false, folded: folded, projects: [], turnLines: [:], catchUpLine: line, kept: kept,
                         waitingOnly: waitingOnly, cards: nil)
    }

    func testWaitingOnMeKeepsTheKeysThatWait() {
        let all = state(waitingOnly: false)
        XCTAssertEqual(all.waitingCount, 2)
        XCTAssertEqual(all.sections.flatMap { $0.keys.map(\.id) }, ["p", "u", "a", "q"])
        let only = state(waitingOnly: true)
        XCTAssertEqual(only.sections.flatMap { $0.keys.map(\.id) }, ["p", "u", "a"], "Quin works and waits for nothing; Pinned stays whole")
        XCTAssertFalse(only.nothingWaits)
    }

    func testAKeyThatAsksOpensItsQuestion() {
        let s = state(waitingOnly: false)
        let ada = s.keypad.flatMap(\.keys).first { $0.id == "a" }!
        guard let to = s.opens(key: ada), case .question(let q) = onEnum(of: to) else { return XCTFail("Ada asks: her question") }
        XCTAssertEqual(q.id, "a")
        XCTAssertFalse(q.group)
        let una = s.keypad.flatMap(\.keys).first { $0.id == "u" }!
        XCTAssertNil(s.opens(key: una), "unread opens its own chat")
    }

    func testTheCatchUpLineShowsWhileItIsOn() {
        let line = CatchUpLine(key: "k1", text: "Ada finished the report", target: CatchUpTarget(kind: "needs", id: ""))
        XCTAssertNil(state(waitingOnly: false, line: line).catchUp)
        XCTAssertEqual(state(waitingOnly: false, kept: CatchUp.Kept(front: 1, on: true, done: ""), line: line).catchUp?.text, "Ada finished the report")
    }

    func testTheKeysDraw() {
        let s = state(waitingOnly: false, folded: ["Home"])
        let keys = KeySections(state: s, figure: nil, width: 366, open: { _ in }, fold: { _ in }, drop: nil).frame(width: 366)
        XCTAssertNotNil(ImageRenderer(content: keys).cgImage)
        XCTAssertNotNil(ImageRenderer(content: WaitingSwitch(on: true, count: 2) { _ in }.frame(width: 366)).cgImage)
        XCTAssertNotNil(ImageRenderer(content: NothingWaits {}.frame(width: 366)).cgImage)
    }

    func testANoteTileTakesTheWholeRowOnAPhone() {
        let json = #"{"id":"n","title":"Notes","look":{"face":[{"type":"text","markdown":true,"text":"Buy milk\nCall Ann\nBook the train\nPack"}]}}"#
        let note = Api.companion.JSON.decodeFromString(deserializer: Tile.companion.serializer(), string: json) as! Tile
        XCTAssertNotNil(HomeListKt.stripNote(t: note))
        XCTAssertEqual(BoardGrid.shared.spanOf(t: note, cols: 3, width: 366), 3)
        XCTAssertNotNil(ImageRenderer(content: BoardCards(tiles: [note], width: 366).frame(width: 366)).cgImage)
    }
}
