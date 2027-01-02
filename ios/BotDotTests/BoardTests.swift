import XCTest
import BotdotShared
@testable import BotDot

/// The Board on the iPhone draws the shared layer's cells (BoardDesk) and hands its taps back to it.
@MainActor
final class BoardTests: XCTestCase {
    private func home() -> HomeStore { HomeStore(api: unreachableApi()) }

    func testTheScreenGetsTheSharedStateOnTheMainThread() async throws {
        let model = BoardModel(home: home())
        model.start()
        defer { model.stop() }
        for _ in 0..<50 where model.state == nil { try await Task.sleep(for: .milliseconds(20)) }
        let state = try XCTUnwrap(model.state)
        XCTAssertFalse(state.loaded, "no botdot answered: no Board is drawn as empty")
        XCTAssertEqual(state.columns, 2)
    }

    func testABoardStartedOnAWideScreenHasItsColumnsAtOnce() async throws {
        let model = BoardModel(home: home())
        model.start(width: 700)
        defer { model.stop() }
        for _ in 0..<50 where model.state?.columns != 3 { try await Task.sleep(for: .milliseconds(20)) }
        XCTAssertEqual(model.state?.columns, 3, "an iPad's or a landscape Board: three columns from its first frame")
    }

    func testATapOnATileThatIsNotThereDoesNothing() async throws {
        let model = BoardModel(home: home())
        defer { model.stop() }
        let answer = await model.tap("gone")
        let tap = try XCTUnwrap(answer)
        if case .quiet = onEnum(of: tap) {} else { XCTFail("a tile that is not there: \(tap)") }
    }

    func testAPhoneIsTwoColumnsAndATabletThree() async throws {
        XCTAssertEqual(BoardKit.shared.columns(widthDp: 390), 2)
        XCTAssertEqual(BoardKit.shared.columns(widthDp: 700), 3)
    }

    func testAgesAndColoursComeFromTheSharedWords() {
        let now = Date(timeIntervalSince1970: 1_000)
        XCTAssertEqual(Board.age(Int64(1_000_000 - 65_000), now), "1 min ago")
        XCTAssertEqual(Board.tint("ok", .gray), .green)
        XCTAssertEqual(Board.tint(nil, .gray), .gray)
        XCTAssertEqual(Board.tint("not a colour", .gray), .gray)
    }

    /// The tiles on home (#447): the shared HomeTilesDesk's rows reach Swift.
    func testTheTilesOnHomeSheetReachesSwift() async throws {
        let home = HomeStore(api: unreachableApi())
        let model = HomeTilesModel(home: home)
        model.start()
        defer { model.stop() }
        try await Task.sleep(for: .milliseconds(300))
        let json = #"{"tiles":[{"id":"led","title":"LED strip"},{"id":"cpu","title":"CPU"},{"id":"g","title":"Servers"},{"id":"w","title":"Disk","approved":false}],"home":["led","cpu"]}"#
        let dash = Api.companion.JSON.decodeFromString(deserializer: Dashboard.companion.serializer(), string: json) as! Dashboard
        home.store.dashboard.set(v: dash)
        for _ in 0..<250 where model.state?.on.isEmpty != false { try await Task.sleep(for: .milliseconds(20)) }
        XCTAssertEqual(model.state?.on.map(\.title), ["LED strip", "CPU"], "on home first, in their order")
        XCTAssertEqual(model.state?.rest.map(\.title), ["Servers"], "then the other approved tiles")
        // VoiceOver's "Move up" and "Move down" (#2197), as Android's TalkBack: none past an end.
        XCTAssertEqual(model.steps("led").map(\.by), [1])
        XCTAssertEqual(model.steps("cpu").map(\.by), [-1])
        XCTAssertEqual(model.steps("g").map(\.by), [], "not on home")
        XCTAssertFalse(HomeTiles.shared.shows(features: []), "a botdot without home-tiles: no long press")
        XCTAssertTrue(HomeTiles.shared.shows(features: ["home-tiles"]))
    }

    /// The apps the Chief builds (ADR 354, ADR 360) and a tile's alert bell (ADR 303) reach Swift as the shared layer's
    /// cards and cells; a ✕ botdot can't be reached for is refused and the card stays.
    func testBuildingCardsAndTheAlertBellReachSwift() async throws {
        let home = HomeStore(api: unreachableApi())
        let model = BoardModel(home: home)
        model.start()
        defer { model.stop() }
        try await Task.sleep(for: .milliseconds(300)) // as the tiles on home's test: the Store set up first
        let json = """
        {"tiles":[{"id":"t","kind":"value","title":"Heat","alert":{"text":"Alerts above 30","passed":true}}],
         "building":[{"id":"b","title":"Habit tracker","state":"building","now":{"kind":"write","what":"app.js"},"steps":[{"kind":"read"}]}]}
        """
        let dash = Api.companion.JSON.decodeFromString(deserializer: Dashboard.companion.serializer(), string: json) as! Dashboard
        home.store.dashboard.set(v: dash)
        for _ in 0..<250 where model.state?.building.isEmpty != false { try await Task.sleep(for: .milliseconds(20)) }
        let b = try XCTUnwrap(model.state?.building.first)
        XCTAssertEqual(b.build.name, "Habit tracker")
        XCTAssertEqual(b.badge, "Building")
        XCTAssertEqual(b.endWords, "Stop")
        XCTAssertEqual(b.doing, "Writing app.js")
        XCTAssertEqual(b.steps.map(\.text), ["Reading the files"])
        XCTAssertEqual(model.state?.rows.flatMap { $0 }.first { $0.key == "t" }?.alert?.text, "Alerts above 30")
        let ended = await model.endBuild("b")
        XCTAssertFalse(ended, "no botdot answered")
        XCTAssertEqual(model.state?.building.count, 1)
    }

    /// The colour wheel: the shared BoardKit's colours and marks, and a swatch's own block found on a tile's face.
    func testTheColourWheelIsTheSharedOne() {
        XCTAssertEqual(BoardKit.shared.wheelHex(x: 1, y: 0.5), "#ff0000")
        XCTAssertEqual(BoardKit.shared.wheelHex(x: 0.5, y: 0.5), "#ffffff")
        XCTAssertEqual(BoardKit.shared.wheelAt(hex: "#ff0000")?.first?.doubleValue ?? 0, 1, accuracy: 1e-9)
        XCTAssertNil(BoardKit.shared.wheelAt(hex: "warm"))
        let json = """
        {"id":"l","kind":"light","title":"Lamp","look":{"face":[{"type":"row","blocks":[{"type":"color","key":"c","value":"#00ff00"}]}]}}
        """
        let t = Api.companion.JSON.decodeFromString(deserializer: Tile.companion.serializer(), string: json) as! Tile
        XCTAssertEqual(BoardKit.shared.faceBlock(look: t.look, key: "c")?.type, "color")
    }

    /// Drag to move: where a tile let go lands is the shared BoardKit's rule.
    func testWhereADroppedTileGoesIsTheSharedRule() {
        let rows = ["h:Home", "t1", "t2", "h:Garden", "t3"]
        let next = BoardKit.shared.moved(rows: rows, from: "t3", to: "t1", tiles: [])
        XCTAssertEqual(next, ["h:Home", "t3", "t1", "t2", "h:Garden"])
        XCTAssertEqual(BoardKit.shared.placeOf(rows: next ?? [], id: "t3"), TilePlace(section: "Home", parent: nil, before: "t1"))
    }

    /// A table block: the shared KitTable sorts, filters and pages it, as on Android.
    func testATableIsTheSharedKitTable() {
        let json = """
        {"type":"table","text":"Features","pageSize":2,"head":[{"label":"Feature"},{"label":"State","type":"status"},{"label":"Runs","type":"number"}],
         "rows":[[{"text":"Copy"},{"text":"Done","level":"ok"},{"text":"3","n":3}],[{"text":"Rooms"},{"text":"Open"},{"text":"12","n":12}],[{"text":"Kit"},{"text":"Done"},{"text":""}]],
         "filter":{"column":1,"options":["Done","Open"]}}
        """
        let b = Api.companion.JSON.decodeFromString(deserializer: Block.companion.serializer(), string: json) as! Block
        let v = KitTable.shared.view(b: b, sort: TableSort(column: 2, dir: "desc"), query: "", filter: "", page: 0)
        XCTAssertEqual(v.rows.map { $0[0].text }, ["Rooms", "Copy"])
        XCTAssertEqual(v.pages, 2)
        XCTAssertEqual(KitTable.shared.count(v: KitTable.shared.view(b: b, sort: nil, query: "", filter: "done", page: 0)), "2 of 2 · 3 in all")
        XCTAssertEqual(KitTable.shared.next(now: TableSort(column: 1, dir: "asc"), column: 1), TableSort(column: 1, dir: "desc"))
    }
}

/// The account's parts on the iPhone: what the front door offers, What's new, the paused account.
@MainActor
final class AccountTests: XCTestCase {
    private let api = unreachableApi()

    func testABotdotWithoutAFrontDoorOffersNothing() async throws {
        let read = try await FrontDoorDesk(api: api).read(features: ["whats-new"])
        let offers = try XCTUnwrap(read)
        XCTAssertNil(offers.deletion)
        XCTAssertFalse(offers.feedback)
    }

    func testAFrontDoorNotReachedIsUnknownSoHomeAsksAgain() async throws {
        let offers = try await FrontDoorDesk(api: api).read(features: ["accounts"])
        XCTAssertNil(offers, "not read: Feedback and Delete account aren't hidden for good")
    }

    /// The readers each send of a Feedback form named.
    private final class Readers { var readers: [Bool] = [] }

    func testFeedbackGoesToAReaderTheFormDidNotNameOnlyAfterAYesOfItsOwn() async throws {
        for named in [false, true] {
            let form = FeedbackSend(developers: named)
            let heard = Readers()
            let moved: @MainActor (Bool) async throws -> FrontDoorDesk.FeedbackNotSent? = { heard.readers.append($0); await Task.yield(); return FrontDoorDesk.FeedbackNotSent(said: "Not sent yet", developers: !named) }
            // A double tap: the second while the first is on its way, a third after the refusal.
            let first = Task { await form.send(moved) }, second = Task { await form.send(moved) }
            let went = [await first.value, await second.value]
            XCTAssertEqual(went, [false, false])
            let third = await form.send(moved)
            XCTAssertFalse(third)
            XCTAssertEqual(heard.readers, [named], "only the refused one")
            XCTAssertEqual(form.reader.developers, !named)
            XCTAssertTrue(form.reader.asks)
            XCTAssertFalse(form.canSend)
            form.agree(true)
            let yes = await form.send { heard.readers.append($0); return nil }
            XCTAssertTrue(yes)
            XCTAssertEqual(heard.readers, [named, !named])
        }
    }

    func testDeleteSendsNothingUntilTheNameIsTyped() async throws {
        let d = try await FrontDoorDesk(api: api).delete(account: "ann", typed: "an")
        XCTAssertFalse(d.done)
        XCTAssertEqual(d.words, "Type your account name, ann, to confirm")
    }

    func testWhatsNewIsNotAskedOfAServerThatDoesNotAnnounceIt() async throws {
        let notes = try await WhatsNew.shared.unseen(api: api, features: ["accounts"])
        XCTAssertTrue(notes.isEmpty)
    }

    func testAScreenshotsBytesReachTheSharedRule() {
        let png = Data([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0])
        XCTAssertEqual(Feedback.shared.pictureType(b: bytesOf(data: png)), "image/png")
        XCTAssertNotNil(Feedback.shared.refusal(name: "a.txt", bytes: bytesOf(data: Data("hello".utf8))))
    }

    func testAPausedAnswerIsSaidToTheApp() async throws {
        let session = Session(keep: KeychainSessions(service: "app.botdot.session.paused-tests"))
        let watch = PausedWatch(session: session)
        defer { watch.close() }
        var seen: String??
        _ = watch.watch { server in MainActor.assumeIsolated { seen = .some(server) } }
        session.answered(server: "https://hq.example.com", api: true, sent: nil, code: 503, setCookies: [], body: { #"{"error":"Paused.","paused":true}"# })
        for _ in 0..<50 where seen != .some("https://hq.example.com") { try await Task.sleep(for: .milliseconds(20)) }
        XCTAssertEqual(seen, .some("https://hq.example.com"))
    }
}
