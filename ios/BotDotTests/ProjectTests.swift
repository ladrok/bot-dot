import SwiftUI
import XCTest
import BotdotShared
@testable import BotDot

/// Projects on the iPhone (#1366): Swift reaches the shared ProjectDesk's rules and gets the Android app's answers, and
/// a project's board draws from what botdot sends.
@MainActor
final class ProjectTests: XCTestCase {
    private let kitchen = """
    {"id":"p1","name":"Kitchen","phase":"running","teams":[{"id":"t1","name":"Crew","bots":["b1"]}],
     "objectives":[{"id":"o1","name":"Quotes","target":3,"current":1,"color":"#34c759"}],
     "cards":[{"id":"k1","ask":"Quotes","state":"ready","body":{"show":"table","rows":[{"label":"Oakline","value":"6 Jan"}]}},
              {"id":"k3","ask":"Budget","state":"asking","questions":[{"q":"Which?","choices":["All","Kitchen"]}]},
              {"id":"k2","ask":"Tiles","state":"building","steps":2}]}
    """

    func testANewBotsWordsNameTheProjectAndTheTeam() {
        let c = CompanySetup.shared.of(answer: kitchen)
        XCTAssertEqual(ProjectRules.shared.doNewBotWords(c: c), "A new bot for Kitchen: ")
        XCTAssertEqual(ProjectRules.shared.doNewBotWords(c: c, t: c.teams[0]), "A new bot for the Crew team in Kitchen: ")
    }

    func testTheCardsRowIsTwoToALineAWideOneAlone() {
        let c = CompanySetup.shared.of(answer: kitchen)
        let slots = ProjectCards.shared.slots(cards: c.cards, open: nil, closing: [], removing: [])
        // the table alone, the questions alone, then the building card with New card
        XCTAssertEqual(ProjectCards.shared.lines(slots: slots).map { $0.count }, [1, 1, 2])
    }

    func testABoardsCardsAndGoalsDraw() {
        let c = CompanySetup.shared.of(answer: kitchen)
        for card in c.cards {
            let view = BoardCard(card: card, fresh: false, onChange: {}, onRefresh: {}, onRemove: {}).frame(width: 320)
            XCTAssertNotNil(ImageRenderer(content: view).cgImage, "card \(card.id) draws")
        }
        XCTAssertNotNil(ImageRenderer(content: Goals(goals: c.objectives).frame(width: 320)).cgImage)
        XCTAssertNotNil(ImageRenderer(content: QuestionsCard(card: c.cards[1], figure: nil, onClose: {}, onAnswer: { _ in true }).frame(width: 320)).cgImage)
    }

    /// The server sends the tones ok, bad and muted (lib/project-cards.js TONES) and never "good": ok is green.
    func testAGoodChangeIsGreenABadOneRedAndTheRestGrey() {
        XCTAssertEqual(CardBodyView.toneColor("ok"), .green)
        XCTAssertEqual(CardBodyView.toneColor("bad"), .red)
        XCTAssertEqual(CardBodyView.toneColor("muted"), .secondary)
        XCTAssertEqual(CardBodyView.toneColor(nil), .secondary)
        XCTAssertEqual(CardBodyView.toneColor("good"), .secondary, "a word botdot does not send is not green")
    }

    /// A card on the canvas shows the whole lines its height holds, one at least (Android's FitRows).
    func testACardOnTheCanvasShowsTheWholeLinesItsHeightHolds() {
        let rows: [CGFloat] = [20, 20, 20, 20]
        XCTAssertEqual(FitRows.shown(heights: rows, room: 100, spacing: 4), 4, "20 x 4 and three gaps is 92")
        XCTAssertEqual(FitRows.shown(heights: rows, room: 91, spacing: 4), 3, "the fourth would be cut: it is left out whole")
        XCTAssertEqual(FitRows.shown(heights: rows, room: 5, spacing: 4), 1, "one at least")
        XCTAssertEqual(FitRows.shown(heights: rows, room: nil, spacing: 4), 4, "no height to hold them: all")
        XCTAssertEqual(FitRows.shown(heights: rows, room: .infinity, spacing: 4), 4)
        XCTAssertEqual(FitRows.shown(heights: [], room: 50, spacing: 4), 0)
    }

    /// A card's text size steps through botdot's sizes; the menu has its row only on a botdot that has it.
    func testACardsTextSizeStepsThroughBotdotsSizes() {
        XCTAssertEqual(ProjectCards.shared.stepSize(now: 1.0, by: 1)?.doubleValue, 1.25)
        XCTAssertNil(ProjectCards.shared.stepSize(now: 1.0, by: -1))
        XCTAssertNil(ProjectCards.shared.stepSize(now: 2.0, by: 1))
    }

    /// Cards drawn as a tile of the canvas, larger, building, failed without a login, and a list with a ref, a link and a pill.
    func testACardDrawsLargerBuildingFailedAndAsAListWithAPill() {
        let json = """
        {"id":"p1","name":"Kitchen","phase":"running","cards":[
          {"id":"k1","ask":"Issues","state":"ready","textSize":1.5,"body":{"show":"list","list":[
            {"text":"Fix the sink","ref":"#12","tag":"Open","level":"warn","url":"https://example.com/12"},
            {"text":"Order tiles","tag":"Done","level":"ok","url":"http://example.com/13"},
            {"text":"Paint"}]}},
          {"id":"k2","ask":"Stars","state":"ready","body":{"show":"table","rows":[
            {"label":"Stars","value":"12","change":"+3","tone":"ok"},{"label":"Forks","value":"4","change":"-1","tone":"bad"},{"label":"Issues","value":"9"}]}},
          {"id":"k3","ask":"Visits","state":"ready","body":{"show":"spark","value":"9","sub":"up","tone":"ok","points":[1,3,2,5]}},
          {"id":"k4","ask":"Weekly","state":"ready","body":{"show":"bars","bars":[{"label":"Mon","value":2},{"label":"Tue","value":5}]}},
          {"id":"k5","ask":"Proxmox","state":"failed","needsLogin":"pve.lan"},
          {"id":"k6","ask":"Tiles","state":"building","steps":2},
          {"id":"k7","ask":"Tiles","state":"building","steps":2,"body":{"show":"number","value":"7"}}]}
        """
        let c = CompanySetup.shared.of(answer: json)
        XCTAssertEqual(c.cards.count, 7)
        for card in c.cards {
            for canvas in [false, true] {
                let view = BoardCard(card: card, fresh: false, canvas: canvas, onChange: {}, onRefresh: {}, onRemove: {},
                                     onSize: { _ in true }, onLogin: card.needsLogin == nil ? nil : {}).frame(width: 320, height: canvas ? 120 : nil)
                XCTAssertNotNil(ImageRenderer(content: view).cgImage, "card \(card.id) draws, on the canvas \(canvas)")
            }
        }
        XCTAssertEqual(c.cards[0].textSize, 1.5)
        XCTAssertEqual(c.cards[4].needsLogin, "pve.lan")
        XCTAssertTrue(c.cards[5].building && c.cards[5].body == nil, "the shimmer is for a card with no body yet")
        XCTAssertTrue(c.cards[6].building && c.cards[6].body != nil, "a refresh keeps the body and spins the icon")
    }

    /// A project's settings: the shared words and rules reach Swift (what each sends is the shared ProjectDeskTest's).
    func testTheSettingsWordsAndRulesReachSwift() async {
        XCTAssertEqual(ProjectSettingWords.shared.rhythms.map { $0.label }, ["Off", "Daily", "Twice a week", "Weekly"])
        XCTAssertTrue(ProjectSettingWords.shared.isTime(t: "07:45"))
        XCTAssertFalse(ProjectSettingWords.shared.isTime(t: "7:45"))
        let c = CompanySetup.shared.of(answer: kitchen)
        XCTAssertEqual(ProjectSettingWords.shared.deleteQuestion(c: c), "Delete the project Kitchen? Its bots stay.")
        let model = ProjectModel(home: HomeStore(api: unreachableApi()))
        let deleted = await model.delete(dropFolder: false)
        XCTAssertFalse(deleted, "no project shown: nothing deleted")
        let saved = await model.setStandupTime("25:00")
        XCTAssertFalse(saved)
    }

    /// A project's Overview: its words and where an entry opens come from the shared layer.
    func testTheOverviewSaysEachEntryAndWhereItOpens() {
        let e = OverviewEntry(id: "w1", botId: "b1", chatId: nil, groupId: nil, name: "Coder", state: "failed", text: "", at: "", index: nil)
        XCTAssertEqual(Overviews.shared.text(e: e), "Failed")
        XCTAssertEqual(Overviews.shared.meta(e: e), "Failed")
        XCTAssertNotNil(Overviews.shared.open(destination: "bot/b1"))
        XCTAssertEqual(OverviewState(snapshot: nil, files: nil, error: nil, filesError: nil).status, "Loading…")
    }

    /// With overview-board (ADR 245) the Overview is the board's tiles, not a page: the shared rules and the tile reach Swift.
    func testTheOverviewIsTheBoardsTilesOnABotdotWithOverviewBoard() {
        XCTAssertTrue(Overviews.shared.page(features: ["project-overview"]))
        XCTAssertFalse(Overviews.shared.page(features: ["project-overview", "overview-board"]))
        let work = OverviewEntry(id: "w1", botId: "b1", chatId: nil, groupId: nil, name: "Coder", state: "working", text: "Writing **the page**", at: "", index: nil)
        let d = ProjectOverview(projectId: "p1", at: "2026-11-15T09:00:00Z", work: [work], blockers: [], replies: [])
        let s = OverviewState(snapshot: d, files: nil, error: nil, filesError: nil)
        for k in ["work", "blockers", "replies"] {
            XCTAssertNotNil(ImageRenderer(content: OverviewTile(key: k, state: s, onOpen: { _ in }).frame(width: 320)).cgImage, "\(k) draws")
        }
        XCTAssertEqual(ProjectBoard.shared.label(k: "replies"), "Latest replies")
    }

    /// A team's editor, logins and files as sources: the shared rules reach Swift (what each sends is ProjectDeskTest's).
    func testTheTeamEditorAndLoginsReachSwift() async {
        XCTAssertFalse(ManyProjects.shared.canSaveTeam(name: " ", bots: ["b1"]), "no name: Save waits")
        XCTAssertFalse(ManyProjects.shared.canSaveTeam(name: "Crew", bots: []), "no bot: Save waits")
        XCTAssertTrue(ManyProjects.shared.canSaveTeam(name: "Crew", bots: ["b1"]))
        XCTAssertEqual(ManyProjects.shared.toggle(bots: ["b1"], id: "b1"), [])
        let c = CompanySetup.shared.of(answer: kitchen)
        XCTAssertEqual(ProjectSettingWords.shared.deleteTeamQuestion(t: c.teams[0]), "Delete the team Crew? Its bots stay.")
        let model = ProjectModel(home: HomeStore(api: unreachableApi()))
        let logins = await model.addableLogins()
        XCTAssertNil(logins, "no project shown: no Vault read")
        let saved = await model.saveTeam(nil, name: "Crew", bots: [], lead: nil)
        XCTAssertFalse(saved)
    }

    /// A project loaded as botdot would send it (one team, Crew, and one own bot, Cy), on a botdot with [features].
    private func loaded(_ features: [String]) async throws -> (ProjectModel, ProjectState) {
        let home = HomeStore(api: unreachableApi())
        let store = home.store
        func bot(_ json: String) -> Bot { Api.companion.JSON.decodeFromString(deserializer: Bot.companion.serializer(), string: json) as! Bot }
        let model = ProjectModel(home: home)
        model.start()
        // The store's parts start again once it takes its botdot: what the test sets comes after.
        try await Task.sleep(for: .milliseconds(300))
        store.version.set(v: VersionInfo(app: "", version: "", revision: nil, short: nil, apiVersion: 0, features: features,
                                         frontDoor: false, docker: false, boat: false, android: nil))
        store.bots.set(v: [bot(#"{"id":"b1","name":"Ada"}"#), bot(#"{"id":"b3","name":"Cy"}"#)])
        store.company.set(v: CompanyHeld(company: CompanySetup.shared.of(answer: #"{"id":"p1","name":"Kitchen","phase":"running","teams":[{"id":"t1","name":"Crew","bots":["b1"]}],"bots":["b3"]}"#)))
        for _ in 0..<250 where model.state?.teams.isEmpty != false || model.state?.own.isEmpty != false { try await Task.sleep(for: .milliseconds(20)) }
        return (model, try XCTUnwrap(model.state))
    }

    /// With overview-board the teams are behind Team (ADR 238): the board hides a loaded project's teams and own bots
    /// (teamsOnBoard), Team stands beside the gear (teamEntry), and its page draws them with the board's own rows.
    func testWithOverviewBoardTheTeamPageListsTheTeamsAndOwnBotsTheBoardHides() async throws {
        let (model, s) = try await loaded(["company", "project-bots", "project-overview", "overview-board"])
        defer { model.stop() }
        XCTAssertTrue(s.board)
        XCTAssertFalse(s.teamsOnBoard, "the board hides its teams and own bots")
        XCTAssertTrue(s.teamEntry, "Team is beside the gear")
        var unfolded: Set<String> = ["t1"]
        let rows = TeamKeysView(model: model, state: s, figure: nil, unfolded: Binding(get: { unfolded }, set: { unfolded = $0 }),
                                routes: TeamRoutes.Routes(picking: .constant(nil), panel: .constant(nil), chat: .constant(nil), group: .constant(nil)))
        XCTAssertEqual(rows.state.teams.map { $0.team.name }, ["Crew"], "the Team page's rows are the team")
        XCTAssertEqual(rows.state.own.map { $0.bot.name }, ["Cy"], "and the own bot")
        XCTAssertNotNil(ImageRenderer(content: VStack { rows }.frame(width: 320)).cgImage)
    }

    /// Without overview-board the teams stay on the board and there is no Team entry.
    func testWithoutOverviewBoardTheTeamsStayOnTheBoard() async throws {
        let (model, s) = try await loaded(["company", "project-bots", "project-overview"])
        defer { model.stop() }
        XCTAssertFalse(s.board)
        XCTAssertTrue(s.teamsOnBoard)
        XCTAssertFalse(s.teamEntry)
    }

    /// An arranged board (#784): the shared canvas reads its tiles from the top, left to right where two start level.
    func testAnArrangedBoardReadsInItsCanvasOrder() {
        let tiles = ["days", "card:k1", "files"]
        let places: [String: [Double]] = ["card:k1": [0, 0, 392, 220], "days": [0, 236, 1200, 140], "files": [408, 0, 392, 260]]
        let layout = places.mapValues { $0.map { KotlinDouble(value: $0) } }
        XCTAssertEqual(BoardCanvas.shared.readOrder(f: [BoardCanvas.shared.FEATURE], layout: layout, tiles: tiles), ["card:k1", "files", "days"])
        XCTAssertNil(BoardCanvas.shared.readOrder(f: [], layout: layout, tiles: tiles), "without project-layout")
        XCTAssertNil(BoardCanvas.shared.readOrder(f: [BoardCanvas.shared.FEATURE], layout: nil, tiles: tiles), "never arranged")
    }

    /// The To-do's words on the phone: a repeating item says its rhythm, a working bot's says so, a late one its day.
    func testTheToDosChipsAreTheSharedOnesInThePhonesWords() {
        let c = CompanySetup.shared.of(answer: #"{"id":"c1","phase":"running","todos":[{"id":"r","text":"Report","repeat":{"every":"day"}},{"id":"w","text":"Fix","bot":"a"}]}"#)
        let bots = [Api.companion.JSON.decodeFromString(deserializer: Bot.companion.serializer(), string: #"{"id":"a","name":"Ada","running":true}"#) as! Bot]
        let panel = ProjectTodo.shared.panel(c: c, bots: bots, filter: "all", features: [ProjectTodo.shared.FEATURE])
        XCTAssertEqual(panel.rows.map { TodoWords.chip($0) }, ["Daily", "Working"])
        XCTAssertEqual(TodoWords.day(ISODay.string(.now)), "Today")
        XCTAssertEqual(TodoWords.filter("bots"), "Bots")
    }

    /// On a wide screen: a held tile moves, or resizes from near its edge, and what it would cover slides down.
    func testAHeldTileMovesOrResizesOnTheSharedCanvas() {
        let l: [String: BoardCanvas.R] = ["goal:a": BoardCanvas.R(x: 0, y: 0, w: 592, h: 260), "files": BoardCanvas.R(x: 0, y: 276, w: 392, h: 260)]
        XCTAssertEqual(BoardCanvas.shared.held(layout: l, x: 300, y: 100)?.first, "goal:a")
        XCTAssertNil(BoardCanvas.shared.held(layout: l, x: 300, y: 100)?.second)
        XCTAssertEqual(BoardCanvas.shared.held(layout: l, x: 300, y: 250)?.second, "s")
        let taller = BoardCanvas.shared.drag(layout: l, id: "goal:a", edge: "s", dx: 0, dy: 100)
        XCTAssertEqual(taller["goal:a"]?.h, 360)
        XCTAssertGreaterThanOrEqual(taller["files"]?.y ?? 0, 376, "what it would cover slides down")
    }

    /// The calendar: the shared desk's words and colours, and the month in the phone's words.
    func testTheCalendarIsTheSharedOne() {
        let job = Api.companion.JSON.decodeFromString(deserializer: CalendarItem.companion.serializer(), string: #"{"kind":"checkin","day":"2026-11-20","n":30}"#) as! CalendarItem
        XCTAssertEqual(ProjectCalendar.shared.titleOf(x: job), "Day 30 check-in")
        XCTAssertEqual(ProjectCalendar.shared.colorOf(x: job, bots: []), ProjectCalendar.shared.CHECKIN_COLOR)
        XCTAssertEqual(ProjectCalendar.shared.whenOf(x: job, today: "2026-11-19"), "Tomorrow")
        XCTAssertNil(ProjectCalendar.shared.whenOf(x: job, today: "2026-11-01"), "a later day: the phone names it")
        XCTAssertFalse(CalendarWords.month("2026-11").isEmpty)
        XCTAssertEqual(ProjectCalendar.shared.time(typed: "930"), "09:30")
    }

    /// Two fingers zoom the canvas 1 to 4 times, its edges held inside (the shared rule).
    func testTheCanvasZoomsOneToFourTimes() {
        XCTAssertEqual(BoardCanvas.shared.zoomIn(z: 9), 4)
        XCTAssertEqual(BoardCanvas.shared.panIn(z: 2, w: 800, h: 600, x: -2000, y: 10).first?.doubleValue, -800)
        XCTAssertEqual(BoardCanvas.shared.panIn(z: 2, w: 800, h: 600, x: -2000, y: 10).second?.doubleValue, 0)
    }

    /// botdot's days read the same on any calendar the phone is set to: POSIX and Gregorian, not the phone's own.
    func testADayReadsTheSameOnABuddhistCalendar() {
        XCTAssertEqual(ISODay.formatter.calendar.identifier, .gregorian)
        XCTAssertEqual(ISODay.formatter.locale.identifier, "en_US_POSIX")
        let d = ISODay.date("2026-11-16")
        XCTAssertNotNil(d)
        XCTAssertEqual(Calendar(identifier: .gregorian).component(.year, from: d!), 2026)
        XCTAssertEqual(ISODay.string(d!), "2026-11-16")
        var buddhist = Calendar(identifier: .buddhist); buddhist.timeZone = .current
        XCTAssertEqual(buddhist.component(.year, from: d!), 2569, "the same day, in a Buddhist year")
    }

    /// The suggested bot's colour and New team's bots are the shared rules.
    func testTheTeamsTilesAreTheSharedRules() {
        let c = CompanySetup.shared.of(answer: ##"{"id":"c1","phase":"running","teams":[{"id":"t1","name":"Crew","color":"#ff9500","bots":["a"]}]}"##)
        let bots = ["a", "z"].map { Api.companion.JSON.decodeFromString(deserializer: Bot.companion.serializer(), string: "{\"id\":\"\($0)\",\"name\":\"\($0)\"}") as! Bot }
        XCTAssertEqual(ManyProjects.shared.teamCandidates(c: c, bots: bots).map(\.id), ["z", "a"])
        XCTAssertEqual(ManyProjects.shared.suggestedColor(c: c, s: Suggested(name: "Cook", description: "", why: "", team: "t1")), "#ff9500")
        XCTAssertEqual(ManyProjects.shared.suggestedColor(c: c, s: Suggested(name: "Cook", description: "", why: "", team: nil)), ManyProjects.shared.ACCENT)
    }

    /// The To-do's decisions and standup in the shared words.
    func testTheDecisionsAndStandupAreTheSharedWords() {
        let d = Api.companion.JSON.decodeFromString(deserializer: Decision.companion.serializer(), string: #"{"id":"d2","by":"checkin","day":30,"decision":"keep","at":"2026-11-16T10:00:00Z"}"#) as! Decision
        XCTAssertEqual(ProjectDecisions.shared.textOf(d: d, ongoing: false), "Day 30 check-in: Keep going")
        XCTAssertEqual(ProjectDecisions.shared.textOf(d: d, ongoing: true), "Monthly review: Keep going")
        XCTAssertNotNil(ProjectDecisions.shared.dayOf(d: d))
    }
}
