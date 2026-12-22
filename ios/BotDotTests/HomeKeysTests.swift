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
        XCTAssertEqual(only.sections(open: "q").flatMap { $0.keys.map(\.id) }, ["p", "u", "a", "q"], "the iPad's list keeps the row of the chat that is open")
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

    /// An iPad's hardware keyboard (#2437): Swift reaches the shared digits and what each press does, and a row draws its digit.
    func testAHardwareKeyboardsPressesAreTheSharedRule() {
        let s = state(waitingOnly: false)
        XCTAssertEqual((1...4).compactMap { s.digits[KotlinInt(int: Int32($0))]?.id }, ["p", "u", "a", "q"])
        guard case .open(let o) = onEnum(of: s.press(key: "3", ctrl: false, typing: false, searching: false)) else { return XCTFail("3 opens Ada") }
        XCTAssertEqual(o.number, 3)
        guard case .none = onEnum(of: s.press(key: "3", ctrl: false, typing: true, searching: false)) else { return XCTFail("a text field keeps 3") }
        guard case .chief = onEnum(of: s.press(key: "Escape", ctrl: false, typing: true, searching: false)) else { return XCTFail("Esc: the Chief") }
        guard case .search = onEnum(of: s.press(key: "K", ctrl: true, typing: false, searching: false)) else { return XCTFail("Ctrl+K: the search") }
        XCTAssertEqual(s.digits.count, 4)
        let ada = s.keypad.flatMap(\.keys).first { $0.id == "a" }!
        XCTAssertEqual(s.digitOf(key: ada), 3)
        let row = PanelRow(key: ada, state: s, figure: nil, shows: .all, active: false, number: 3) {}.frame(width: 300)
        XCTAssertNotNil(ImageRenderer(content: row).cgImage)
        let list = ListColumn(state: s, figure: nil, shows: .all, active: nil, error: nil, rooms: nil,
                              ways: .init(board: {}, chief: {}, chiefChat: { _ in }, needs: {}, rooms: {}, catchUp: { _ in }, open: { _ in }, fold: { _ in }, drop: nil, waiting: { _ in }))
            .hardwareKeys(on: true, state: s, searching: false, open: { _ in }, chief: {}, search: {})
            .frame(width: 300, height: 600)
        XCTAssertNotNil(ImageRenderer(content: list).cgImage)
    }
}

/// With KEYS_SHOTS set (TEST_RUNNER_KEYS_SHOTS for xcodebuild), the iPad's list with a hardware keyboard attached (#2437):
/// each row with its digit, light and dark, to that folder. Skipped otherwise.
@MainActor
final class HardwareKeysShots: XCTestCase {
    private func bot(_ json: String) -> Bot { Api.companion.JSON.decodeFromString(deserializer: Bot.companion.serializer(), string: json) as! Bot }

    func testShots() async throws {
        guard let dir = ProcessInfo.processInfo.environment["KEYS_SHOTS"] else { throw XCTSkip("no KEYS_SHOTS") }
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = try XCTUnwrap(scene.windows.first)
        let bots = [
            bot(##"{"id":"p","name":"Pip","color":"#e0803a","pinned":1}"##),
            bot(##"{"id":"a","name":"Ada","color":"#4a7bd0","group":"Work","asks":{"text":"Which one?","runId":"r7"}}"##),
            bot(##"{"id":"q","name":"Quin","color":"#3aa676","group":"Work","running":true}"##),
            bot(##"{"id":"u","name":"Una","color":"#b45cc8","group":"Home","unread":2}"##),
            bot(##"{"id":"h","name":"Hal","color":"#c9a227","group":"Home","hotkey":9}"##),
        ]
        let state = HomeState(bots: bots, groups: [], recent: [], dashboard: nil, version: nil, waiting: [], lines: [:], error: nil, signInNeeded: false,
                              chiefName: "Chief of Staff", chiefUnread: 0, chiefBusy: false, folded: [], projects: [], turnLines: [:], catchUpLine: nil,
                              kept: CatchUp.Kept(front: nil, on: false, done: ""), waitingOnly: false, cards: nil)
        let none = ListColumn.Ways(board: {}, chief: {}, chiefChat: { _ in }, needs: {}, rooms: {}, catchUp: { _ in }, open: { _ in }, fold: { _ in }, drop: nil, waiting: { _ in })
        for scheme in [UIUserInterfaceStyle.light, .dark] {
            window.overrideUserInterfaceStyle = scheme
            window.rootViewController = UIHostingController(rootView: NavigationStack {
                ListColumn(state: state, figure: HomeModel.bundledFigure, shows: .all, active: "a", error: nil, rooms: nil, ways: none)
                    .environment(\.keypadDigits, true)
                    .frame(width: 320)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .navigationTitle("botdot").navigationBarTitleDisplayMode(.inline)
            })
            window.makeKeyAndVisible()
            try await Task.sleep(for: .seconds(2))
            let image = UIGraphicsImageRenderer(bounds: window.bounds).image { _ in _ = window.drawHierarchy(in: window.bounds, afterScreenUpdates: true) }
            try XCTUnwrap(image.pngData()).write(to: URL(fileURLWithPath: dir).appendingPathComponent("keys-\(scheme == .dark ? "dark" : "light").png"))
        }
    }
}
