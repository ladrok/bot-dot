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
        let slots = ProjectCards.shared.slots(cards: c.cards, open: nil, closing: [], removing: [], held: [])
        // the table alone, the questions alone, then the building card with New card
        XCTAssertEqual(ProjectCards.shared.lines(slots: slots).map { $0.count }, [1, 1, 2])
    }

    func testABoardsCardsAndGoalsDraw() {
        let c = CompanySetup.shared.of(answer: kitchen)
        for card in c.cards {
            let view = BoardCard(card: card, fresh: false, size: card.textSize, onChange: {}, onRefresh: {}, onRemove: {}).frame(width: 320)
            XCTAssertNotNil(ImageRenderer(content: view).cgImage, "card \(card.id) draws")
        }
        XCTAssertNotNil(ImageRenderer(content: Goals(goals: c.objectives, project: c).frame(width: 320)).cgImage)
        XCTAssertNotNil(ImageRenderer(content: QuestionsCard(card: c.cards[1], other: .constant(""), figure: nil, onClose: {}, onAnswer: { _ in true }).frame(width: 320)).cgImage)
    }

    /// The server sends the tones ok, bad and muted (lib/project-cards.js TONES) and never "good": ok is green.
    func testAGoodChangeIsGreenABadOneRedAndTheRestGrey() {
        XCTAssertEqual(CardBodyView.toneColor("ok"), .green)
        XCTAssertEqual(CardBodyView.toneColor("bad"), .red)
        XCTAssertEqual(CardBodyView.toneColor("muted"), .secondary)
        XCTAssertEqual(CardBodyView.toneColor(nil), .secondary)
        XCTAssertEqual(CardBodyView.toneColor("good"), .secondary, "a word botdot does not send is not green")
    }

    /// A card on the canvas shows the whole lines its height holds, one at least, and says how many more it hides (Android's
    /// FitRows, counted by the shared Overviews.fit, #1888).
    func testACardOnTheCanvasShowsTheWholeLinesItsHeightHoldsAndHowManyMore() {
        let rows: [CGFloat] = [20, 20, 20, 20]
        XCTAssertEqual(FitCount.shown(heights: rows, more: 16, room: 80), 4, "all four fit: no more line")
        XCTAssertEqual(FitCount.shown(heights: rows, more: 16, room: 60), 2, "two and the more line are 56")
        XCTAssertEqual(FitCount.shown(heights: rows, more: 16, room: 5), 1, "one at least")
        XCTAssertEqual(FitCount.shown(heights: rows, more: 16, room: nil), 4, "no height to hold them: all")
        XCTAssertEqual(FitCount.shown(heights: rows, more: 16, room: .infinity), 4)
        XCTAssertEqual(FitCount.shown(heights: [], more: 16, room: 50), 0)
        XCTAssertEqual(FitCount.moreWords(2), "2 more")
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
                let view = BoardCard(card: card, fresh: false, size: card.textSize, canvas: canvas, onChange: {}, onRefresh: {}, onRemove: {},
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
        let e = OverviewEntry(id: "w1", botId: "b1", chatId: nil, groupId: nil, name: "Coder", state: "failed", text: "", at: "", index: nil, cardId: nil, choices: [], kind: nil, note: nil)
        XCTAssertEqual(Overviews.shared.text(e: e), "Failed")
        XCTAssertEqual(Overviews.shared.meta(e: e), "Failed")
        XCTAssertNotNil(Overviews.shared.open(destination: "bot/b1"))
        XCTAssertEqual(OverviewState(snapshot: nil, files: nil, error: nil, filesError: nil).status, "Loading…")
    }

    /// A board card's question in Needs you (card-asks-in-needs, #1885): its row is the Chief's, opens no chat, and draws with its choices.
    func testACardsQuestionIsARowWithChoicesThatOpensNoChat() {
        let row = OverviewEntry(id: "card:k1", botId: nil, chatId: nil, groupId: nil, name: "Open PRs", state: "asks", text: "Which repository?", at: "", index: nil, cardId: "k1", choices: ["acme/api", "acme/web"], kind: nil, note: nil)
        XCTAssertEqual(row.choices, ["acme/api", "acme/web"])
        XCTAssertNil(Overviews.shared.open(destination: nil), "a tap on the row opens no chat")
        let rows = OverviewRows(items: [row], bots: nil, figure: nil, empty: nil, onOpen: { _ in }, onAnswer: { _, _ in true })
        XCTAssertNotNil(ImageRenderer(content: rows.frame(width: 320)).cgImage, "the row draws with its choices")
    }

    /// With overview-board (ADR 245) the Overview is the board's tiles, not a page: the shared rules and the tile reach Swift.
    func testTheOverviewIsTheBoardsTilesOnABotdotWithOverviewBoard() {
        XCTAssertTrue(Overviews.shared.page(features: ["project-overview"]))
        XCTAssertFalse(Overviews.shared.page(features: ["project-overview", "overview-board"]))
        let work = OverviewEntry(id: "w1", botId: "b1", chatId: nil, groupId: nil, name: "Coder", state: "working", text: "Writing **the page**", at: "", index: nil, cardId: nil, choices: [], kind: nil, note: nil)
        let d = ProjectOverview(projectId: "p1", at: "2026-11-15T09:00:00Z", work: [work], blockers: [], replies: [])
        let s = OverviewState(snapshot: d, files: nil, error: nil, filesError: nil)
        for k in ["work", "blockers", "replies"] {
            XCTAssertNotNil(ImageRenderer(content: OverviewTile(key: k, state: s, bots: nil, figure: nil, onOpen: { _ in }).frame(width: 320)).cgImage, "\(k) draws")
            XCTAssertNotNil(ImageRenderer(content: OverviewTile(key: k, state: s, bots: nil, figure: nil, fixed: true, onOpen: { _ in }).frame(width: 320, height: 120)).cgImage, "\(k) draws on the canvas")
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
    private func loaded(_ features: [String], company: String = #"{"id":"p1","name":"Kitchen","phase":"running","teams":[{"id":"t1","name":"Crew","bots":["b1"]}],"bots":["b3"]}"#) async throws -> (ProjectModel, ProjectState) {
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
        store.company.set(v: CompanyHeld(company: CompanySetup.shared.of(answer: company)))
        for _ in 0..<250 where model.state?.project == nil || model.state?.project?.name != CompanySetup.shared.of(answer: company).name { try await Task.sleep(for: .milliseconds(20)) }
        try await Task.sleep(for: .milliseconds(100))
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
                                routes: TeamRoutes.Routes(picking: .constant(nil), panel: .constant(nil), chat: .constant(nil), group: .constant(nil), chief: .constant(nil)))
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

    /// The Files tile is no blank tile (#1889): before botdot answers it has the shared "Loading…" line, and the tile draws a line,
    /// a failed read's problem with the saved files, or the files.
    func testTheFilesTileSaysWhyItHasNoList() async throws {
        let (model, s) = try await loaded(["company", "project-files"], company: #"{"id":"p1","name":"Kitchen","phase":"running","folder":{"name":"kitchen","path":"/h/kitchen"}}"#)
        defer { model.stop() }
        XCTAssertTrue(s.filesTile)
        XCTAssertNil(s.files, "no answer yet")
        XCTAssertEqual(s.filesLine, "Loading…")
        XCTAssertNil(s.filesProblem)
        let off = RecentFiles(state: "off", files: [])
        XCTAssertEqual(ProjectFiles.shared.line(files: off, error: nil), "Files are unavailable while the computer is off.")
        XCTAssertEqual(ProjectFiles.shared.problem(files: off, error: "no answer"), "Couldn't load files: no answer · Showing saved information")
        let file = RecentFile(name: "plan.md", path: "plan.md", size: 1, at: 1)
        let tile = FilesTile(files: [file], line: nil, problem: "Couldn't load files: no answer · Showing saved information") { _ in }
        XCTAssertNotNil(ImageRenderer(content: tile.frame(width: 320)).cgImage)
        XCTAssertNotNil(ImageRenderer(content: FilesTile(files: [], line: "Loading…", problem: nil) { _ in }.frame(width: 320)).cgImage)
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

    /// The To-do's words on the phone: a repeating item says its late day in words and its repeat is a mark named "Repeats …", a bot
    /// started from the item says it works, and the controls are named by their item (#1887).
    func testTheToDosChipsAreTheSharedOnesInThePhonesWords() {
        let today = ISODay.string(.now)
        let c = CompanySetup.shared.of(answer: #"{"id":"c1","phase":"running","todos":[{"id":"r","text":"Report","due":"2020-01-01","repeat":{"every":"day"},"by":"you"},{"id":"w","text":"Fix","bot":"a","by":"you","started":"\#(today)"},{"id":"n","text":"Plain","by":"chief"}]}"#)
        let bots = [Api.companion.JSON.decodeFromString(deserializer: Bot.companion.serializer(), string: #"{"id":"a","name":"Ada","running":true}"#) as! Bot]
        let panel = ProjectTodo.shared.panel(c: c, bots: bots, filter: "all", features: [ProjectTodo.shared.FEATURE], held: ProjectTodo.Held(done: [], reopening: [], deleted: [], sent: []))
        let words = panel.rows.map { TodoWords.chip($0) }
        XCTAssertTrue(words[0]?.hasPrefix("Late · ") == true, "a repeating item that is late says so in words, not its rhythm")
        XCTAssertEqual(Array(words.dropFirst()), ["Working", nil])
        XCTAssertEqual(panel.rows.map { $0.repeats }, [true, false, false])
        XCTAssertEqual(TodoWords.repeatWords(panel.rows[0].todo.`repeat`!), "Repeats Daily")
        XCTAssertEqual(panel.rows.map { $0.forWords }, ["For you", "For Ada", "For you"])
        XCTAssertEqual(panel.rows.map { $0.deleteWords }, ["Delete Report", "Delete Fix", "Delete Plain"])
        XCTAssertEqual(panel.rows.map { $0.by }, [nil, nil, "Added by the Chief"])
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
    // ---------- the arranged board (#1877) ----------

    /// A running 90-day project with a goal, three cards (a number, a table, New card's neighbour), a check-in due and a file.
    private let ninety = #"""
    {"id":"p1","name":"Kitchen","phase":"running","day":30,"folder":{"name":"kitchen","path":"/home/projects/kitchen"},
     "checkin":{"day":30,"objectives":[{"id":"o1","name":"Quotes","target":3,"current":1,"color":"#34c759","onTrack":true}]},
     "objectives":[{"id":"o1","name":"Quotes","target":3,"current":3,"color":"#34c759"}],
     "cards":[{"id":"k1","ask":"Visits","state":"ready","body":{"show":"number","value":"9"}},
              {"id":"k2","ask":"Quotes","state":"ready","body":{"show":"table","rows":[{"label":"Oakline","value":"6 Jan"}]}}]}
    """#

    /// An ongoing project (no days): its monthly review stands in the `days` tile.
    private let ongoing = #"""
    {"id":"p1","name":"Home","phase":"running","ongoing":true,"checkin":{"day":0,"objectives":[]},
     "objectives":[{"id":"o1","name":"Tidy","target":3,"current":1,"color":"#34c759"}],
     "cards":[{"id":"k1","ask":"Visits","state":"ready","body":{"show":"number","value":"9"}}]}
    """#
    private let boardFeatures = ["company", "company-display", "project-cards", "project-files", "project-layout", "overview-board", "project-overview", "objective-change", "objective-remove"]

    /// Every tile BoardCanvas.tiles lists for a board has something to draw: the 90-day one's `days` tile (the line and its
    /// check-in), an ongoing project's `days` tile (its monthly review, which was blank), each goal, each card and New card.
    func testEveryTileOfAnArrangedBoardHasSomethingToDraw() async throws {
        for (json, days) in [(ninety, "the 90 days"), (ongoing, "the monthly review")] {
            let (model, s) = try await loaded(boardFeatures + ["calendar"], company: json)
            defer { model.stop() }
            let c = try XCTUnwrap(s.project)
            let ids = BoardCanvas.shared.tiles(f: boardFeatures, c: c, needsYou: s.needsYou != nil, overviewBoard: s.board, cards: s.cards, files: s.filesTile)
            XCTAssertTrue(ids.contains("days"), "\(days): its days tile")
            XCTAssertTrue(ids.contains("goal:o1") && ids.contains("card:k1") && ids.contains("new-card"), "\(ids)")
            for id in ids { XCTAssertTrue(BoardTiles.draws(id, s), "\(days): tile \(id) is not blank") }
            XCTAssertFalse(BoardTiles.draws("goal:gone", s))
            XCTAssertNotNil(s.checkin, "\(days): the check-in that waits")
            XCTAssertEqual(s.monthly, json == ongoing)
        }
    }

    /// A tile's card or goal fills the width its tile gives it: a card is not a half beside a clear filler (the flow's
    /// CardsRow), and a goal's bar runs its card's width. Read in the pixels, on the right of the drawn view.
    func testASingleCardAndASingleGoalTakeTheFullWidthOfTheirTile() async throws {
        let (model, s) = try await loaded(boardFeatures, company: ninety)
        defer { model.stop() }
        let slots = try XCTUnwrap(s.cards)
        let number = try XCTUnwrap(slots.first { ProjectCards.shared.tileOf(s: $0) == "card:k1" })
        XCTAssertFalse(number.wide, "a number card is not a wide one")
        let tile = CardTile(model: model, state: s, slot: number, figure: nil)
        let row = CardsRow(model: model, state: s, slots: [number], figure: nil, pieces: false)
        XCTAssertGreaterThan(reach(of: tile), 300, "the card fills its tile")
        XCTAssertLessThan(reach(of: row), 200, "the flow's row leaves the other half of its line clear")
        // Shown as a bar, so its green runs as far as the card does.
        let bar = CompanySetup.shared.of(answer: ninety.replacingOccurrences(of: #""current":3,"#, with: #""current":3,"display":"bar","#))
        let o = try XCTUnwrap(bar.objectives.first)
        XCTAssertGreaterThan(reach(of: GoalCard(goal: o, project: bar), green: true), 290, "the goal's bar runs the tile's width")
        XCTAssertGreaterThan(reach(of: Goals(goals: [o], project: bar), green: true), 290, "the flow's goals are one under the other, each the full width, as Android's")
    }

    /// How far right, in points of the 320 a view is proposed, it draws something [counting] (any visible pixel, or its goal's green).
    private func reach(of view: some View, green: Bool = false) -> Int {
        let r = ImageRenderer(content: view.environment(\.colorScheme, .light))
        r.proposedSize = ProposedViewSize(width: 320, height: nil)
        r.scale = 1
        guard let image = r.cgImage else { return 0 }
        let w = image.width, h = image.height
        var px = [UInt8](repeating: 0, count: w * h * 4)
        guard let ctx = CGContext(data: &px, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4, space: CGColorSpaceCreateDeviceRGB(),
                                  bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return 0 }
        ctx.draw(image, in: CGRect(x: 0, y: 0, width: w, height: h))
        var far = 0
        for y in 0..<h {
            for x in stride(from: w - 1, to: far, by: -1) {
                let i = (y * w + x) * 4
                let (red, grn, blue, a) = (Int(px[i]), Int(px[i + 1]), Int(px[i + 2]), Int(px[i + 3]))
                if green ? (a > 200 && grn > red + 40 && grn > blue + 40) : a > 0 { far = x; break }
            }
        }
        return far
    }

    /// The check-in's card draws for the 90 days and for the monthly review, with its three answers.
    func testTheCheckinCardDrawsForBothReviews() async throws {
        for json in [ninety, ongoing] {
            let (model, s) = try await loaded(boardFeatures, company: json)
            defer { model.stop() }
            let k = try XCTUnwrap(s.checkin)
            XCTAssertFalse(s.answeringCheckin, "nothing on its way: the answers wait for nothing")
            for busy in [false, true] {
                let card = CheckinCard(checkin: k, monthly: s.monthly, figure: nil, chiefName: s.chiefName, busy: busy) { _ in }.frame(width: 320)
                XCTAssertNotNil(ImageRenderer(content: card).cgImage)
            }
        }
        XCTAssertEqual(ProjectRules.shared.checkinWords(c: CompanySetup.shared.of(answer: ninety), day: 30, monthly: false), "Day 30 check-in of Kitchen: I want to change direction. ")
    }

    /// Each row of the Overview has its head on the left (#1460, Android's OverviewRow): its bot's, the Chief's for a Chief chat
    /// or a card's question, the owner's for their own to-do, and an empty place for a bot the phone does not know.
    func testEachOverviewRowHasTheHeadTheSharedLayerPicks() {
        func entry(_ id: String, bot: String? = nil, chat: String? = nil, card: String? = nil) -> OverviewEntry {
            OverviewEntry(id: id, botId: bot, chatId: chat, groupId: nil, name: id, state: "working", text: "", at: "", index: nil, cardId: card, choices: [], kind: nil, note: nil)
        }
        let ada = Api.companion.JSON.decodeFromString(deserializer: Bot.companion.serializer(), string: #"{"id":"b1","name":"Ada"}"#) as! Bot
        let rows = [entry("bot", bot: "b1"), entry("chief", chat: "c1"), entry("card", card: "k1"), entry("you"), entry("gone", bot: "b9")]
        let heads = rows.map { e -> String in
            switch onEnum(of: Overviews.shared.head(e: e, bots: [ada])) {
            case .of(let o): return o.bot.name
            case .chief: return "chief"
            case .you: return "you"
            case .unknown: return "unknown"
            }
        }
        XCTAssertEqual(heads, ["Ada", "chief", "chief", "you", "unknown"])
        let view = OverviewRows(items: rows, bots: [ada], figure: nil, empty: nil, onOpen: { _ in })
        XCTAssertNotNil(ImageRenderer(content: view.frame(width: 320)).cgImage, "the rows draw with their heads")
    }

    /// A card's text size and Add login are the project's state (Android's cards row on the shared ProjectDesk, #1904): the size picked
    /// in its menu is drawn at once and comes back when botdot refuses it; a failed card's login only on a botdot with project logins.
    func testACardsSizeAndLoginAreTheProjectsState() async throws {
        let json = #"{"id":"p1","name":"Kitchen","phase":"running","cards":[{"id":"k5","ask":"Proxmox","state":"failed","needsLogin":"pve.lan"},{"id":"k1","ask":"Quotes","state":"ready","textSize":1.25,"body":{"show":"number","value":"3"}}]}"#
        let (model, s) = try await loaded(["company", "project-cards", "card-text-size", "project-logins"], company: json)
        defer { model.stop() }
        let cards = try XCTUnwrap(s.project?.cards)
        XCTAssertTrue(s.addsLogin(k: cards[0]), "a failed card that needs a login")
        XCTAssertFalse(s.addsLogin(k: cards[1]))
        XCTAssertEqual(s.textSize(k: cards[1]), 1.25)
        let took = await model.sizeCard("k1", 1.5)
        XCTAssertFalse(took, "botdot can't be reached")
        for _ in 0..<100 where model.state?.textSize(k: cards[1]) != 1.25 { try await Task.sleep(for: .milliseconds(20)) }
        XCTAssertEqual(model.state?.textSize(k: cards[1]), 1.25, "refused: the card's own size is back")
        XCTAssertNil(s.asking, "no ask open")
        model.openCard(ProjectCards.shared.NEW)
        for _ in 0..<50 where model.state?.asking == nil { try await Task.sleep(for: .milliseconds(20)) }
        XCTAssertEqual(model.state?.asking, ProjectCards.shared.NEW)
    }

    /// A to-do row is swiped as on Android (#1890): toward the end ticks, toward the start deletes on the full To-do; neither on the
    /// canvas, where tiles move, nor on a row held for Undo. VoiceOver gets the two as actions named by the shared words.
    func testAToDoRowIsSwipedWhereTheSharedRuleOffersIt() {
        let flow = ProjectTodo.shared.swipes(full: true, tilesMove: false, hold: .none)
        XCTAssertTrue(flow.toEnd && flow.toStart)
        let small = ProjectTodo.shared.swipes(full: false, tilesMove: false, hold: .none)
        XCTAssertTrue(small.toEnd && !small.toStart, "no Delete without the full To-do")
        let canvas = ProjectTodo.shared.swipes(full: true, tilesMove: true, hold: .none)
        XCTAssertFalse(canvas.toEnd || canvas.toStart)
        XCTAssertFalse(ProjectTodo.shared.swipes(full: true, tilesMove: false, hold: .done).toEnd)
        let c = CompanySetup.shared.of(answer: #"{"id":"c1","phase":"running","todos":[{"id":"r","text":"Report","by":"you"},{"id":"d","text":"Done one","done":true,"by":"you"}]}"#)
        let panel = ProjectTodo.shared.panel(c: c, bots: [], filter: "all", features: [ProjectTodo.shared.FEATURE], held: ProjectTodo.Held(done: [], reopening: [], deleted: [], sent: []))
        XCTAssertEqual(c.todos.map { ProjectTodo.shared.tickWords(t: $0) }, ["Done", "Not done"])
        let model = ProjectModel(home: HomeStore(api: unreachableApi()))
        for canvasOn in [false, true] {
            let view = TodoPanelView(panel: panel, adding: false, figure: nil, model: model, canvas: canvasOn, folder: nil, onResult: { _ in }).frame(width: 360)
            XCTAssertNotNil(ImageRenderer(content: view).cgImage, "the To-do draws, on the canvas \(canvasOn)")
        }
    }

    /// What is half-typed on a project's page stays that project's, and is back with it (#2638).
    func testHalfTypedWordsStayWithTheirProject() {
        let drafts = ProjectDrafts()
        drafts[adding: "garden"] = ProjectDrafts.Adding(typed: "Water the roses", who: "ada", due: "2026-12-31")
        drafts.field("garden", ProjectDrafts.decide, most: 10).wrappedValue = "No plastic pots"
        XCTAssertEqual(drafts[adding: "taxes"].typed, "")
        XCTAssertNil(drafts[adding: "taxes"].who)
        XCTAssertNil(drafts[adding: "taxes"].due)
        XCTAssertNil(drafts["taxes", ProjectDrafts.decide])
        XCTAssertEqual(drafts[adding: "garden"].typed, "Water the roses")
        XCTAssertEqual(drafts[adding: "garden"].who, "ada")
        XCTAssertEqual(drafts["garden", ProjectDrafts.decide], "No plastic", "cut at its length")
    }

    /// A field opens with the words of its own to-do or card, and sent words leave it unless others were typed meanwhile.
    func testTwoToDosAndTwoCardsHoldTheirOwnWords() {
        let drafts = ProjectDrafts()
        drafts["garden", ProjectDrafts.todo("t1")] = "Buy seeds"
        XCTAssertNil(drafts["garden", ProjectDrafts.todo("t2")])
        let first = drafts.field("garden", ProjectDrafts.card("k1"), start: "Rain", most: 200)
        first.wrappedValue = "Rain this week"
        XCTAssertEqual(drafts.field("garden", ProjectDrafts.card("k2"), start: "Sun", most: 200).wrappedValue, "Sun")
        drafts.sent("garden", ProjectDrafts.card("k1"), "Rain")
        XCTAssertEqual(first.wrappedValue, "Rain this week")
        drafts.sent("garden", ProjectDrafts.card("k1"), "Rain this week")
        XCTAssertEqual(first.wrappedValue, "Rain")
    }

    /// An ask left half-typed is found again in its own project, and a field closed on purpose stays closed.
    func testAHalfTypedAskIsFoundInItsProjectOnly() {
        let drafts = ProjectDrafts()
        drafts["garden", ProjectDrafts.card("k2")] = "Sun this week"
        XCTAssertEqual(drafts.ask("garden", cards: ["k1", "k2"]), "k2")
        XCTAssertNil(drafts.ask("garden", cards: ["k1"]), "its card is gone")
        XCTAssertNil(drafts.ask("taxes", cards: ["k1", "k2"]))
        drafts["taxes", ProjectDrafts.card(nil)] = "Refunds"
        XCTAssertEqual(drafts.ask("taxes", cards: []), ProjectCards.shared.NEW)
        drafts.field("garden", ProjectDrafts.todo("t1"), most: 300, opened: true).wrappedValue = "late"
        XCTAssertNil(drafts["garden", ProjectDrafts.todo("t1")])
    }

    /// Add a task reads a day or a rhythm at the end of the words (#1890): the row shows it in When with × to keep the words as text,
    /// and Add sends them through the shared addTyped.
    func testAddATaskReadsADayAtTheEndOfTheWords() async {
        let today = ISODay.string(.now)
        let pv = ProjectTodo.shared.preview(typed: "Call the bank tomorrow", bots: [], who: nil, due: nil, repeat: nil, dropped: "", now: today) { $0 }
        XCTAssertEqual(pv.read, "tomorrow")
        XCTAssertNotNil(pv.due)
        XCTAssertEqual(TodoWords.when(pv.due, pv.repeat), tr("Tomorrow"))
        let kept = ProjectTodo.shared.preview(typed: "Call the bank tomorrow", bots: [], who: nil, due: nil, repeat: nil, dropped: pv.read, now: today) { $0 }
        XCTAssertEqual(kept.read, "", "× keeps the words as text")
        XCTAssertNil(kept.due)
        XCTAssertEqual(TodoWords.keep(pv.read), "Keep “tomorrow” as text")
        let model = ProjectModel(home: HomeStore(api: unreachableApi()))
        let added = await model.addTyped("Call the bank tomorrow", who: nil, due: nil, repeat: nil, dropped: "")
        XCTAssertFalse(added, "no project shown: nothing added")
    }

    /// The canvas is drawn by the width the board has, never by the size class: the shared rule, at the widths of an iPad.
    func testTheCanvasIsDrawnByTheBoardsWidth() {
        XCTAssertTrue(BoardCanvas.shared.column(width: 834), "an iPad in portrait is under 960")
        XCTAssertTrue(BoardCanvas.shared.column(width: 507), "a Split View")
        XCTAssertFalse(BoardCanvas.shared.column(width: 960))
        XCTAssertFalse(BoardCanvas.shared.column(width: 1194), "an iPad in landscape")
        XCTAssertFalse(BoardCanvas.shared.column(width: 0), "no width known: the canvas")
    }

    /// The pencil points at one tile for the chat that tile's project opens, and only there; sending clears it.
    func testThePencilsTileStandsInTheProjectsChatOnly() {
        let chief = ProjectChats.Open(kind: ProjectChats.shared.CHIEF, id: "cc1")
        let bot = ProjectChats.Open(kind: ProjectChats.shared.BOT, id: "b1")
        let pointer = CardPointer()
        XCTAssertNil(pointer.pointed(in: chief))
        let t = CardEdit.Target(project: "p1", id: "replies", label: "Latest replies", chat: chief)
        pointer.target = t
        XCTAssertEqual(pointer.pointed(in: chief)?.id, "replies")
        XCTAssertNil(pointer.pointed(in: bot), "another chat carries nothing")
        pointer.target = CardEdit.Target(project: "p1", id: "todo", label: "To-do", chat: chief)
        pointer.sent(t)
        XCTAssertEqual(pointer.target?.id, "todo", "a send of the tile before does not clear the tile pointed at since")
        pointer.sent(pointer.target!)
        XCTAssertNil(pointer.target)
        XCTAssertEqual(CardEdit.shared.about(ref: TileRef(id: "replies", label: "x")), "Latest replies", "a piece is named in the owner's words")
    }

    /// A bot's chat and the Chief's show the chip while their own chat is the one pointed at, and a plain message after the chip's ✕.
    func testTheChatBoxShowsTheChipOfItsOwnChatAndTheCrossTakesItOff() {
        let model = ChatModel(home: HomeStore(api: unreachableApi()), botId: "b1")
        CardPointer.shared.target = CardEdit.Target(project: "p1", id: "card:k1", label: "Budget", chat: ProjectChats.Open(kind: ProjectChats.shared.BOT, id: "b1"))
        defer { CardPointer.shared.target = nil }
        XCTAssertEqual(model.pointedLabel, "Budget")
        XCTAssertNil(ChatModel(home: HomeStore(api: unreachableApi()), botId: "b2").pointedLabel)
        model.unpoint()
        XCTAssertNil(model.pointedLabel)
    }

    /// A Current work row (ADR 337) opens its bot's chat with "About …" above the box; it stays with that bot while
    /// the owner moves between chats, ✕ or a reply takes it off, and the board's pencil on that chat replaces it.
    func testACurrentWorkRowStandsAboveItsBotsBoxUntilSentOrTakenOff() throws {
        defer { CardPointer.shared.forget() }
        let row = OverviewEntry(id: "todo", botId: "b1", chatId: nil, groupId: nil, name: "Writer", state: "planned", text: "Review\nthe copy", at: "", index: nil, cardId: nil, choices: [], kind: nil, note: nil)
        XCTAssertNil(CardEdit.shared.workTarget(project: "p1", row: row, features: []), "an older botdot has no work-chat")
        let work = try XCTUnwrap(CardEdit.shared.workTarget(project: "p1", row: row, features: ["work-chat"]))
        CardPointer.shared.target = CardEdit.Target(project: "p1", id: "replies", label: "Latest replies", chat: ProjectChats.Open(kind: ProjectChats.shared.CHIEF, id: "cc1"))
        CardPointer.shared.point(work: work)
        XCTAssertNil(CardPointer.shared.target, "the row replaces the pencil's tile")
        let model = ChatModel(home: HomeStore(api: unreachableApi()), botId: "b1")
        XCTAssertEqual(model.pointedLabel, "About Review the copy")
        XCTAssertTrue(model.pointsAtWork)
        let other = ChatModel(home: HomeStore(api: unreachableApi()), botId: "b2")
        XCTAssertNil(other.pointedLabel, "another bot's chat carries nothing")
        XCTAssertFalse(other.pointsAtWork)
        XCTAssertEqual(ChatModel(home: HomeStore(api: unreachableApi()), botId: "b1").pointedLabel, "About Review the copy", "it stays with the bot's draft")
        model.unpoint()
        XCTAssertNil(model.pointedLabel)
        CardPointer.shared.point(work: work)
        model.replyTo("r1")
        XCTAssertNil(model.pointedLabel, "Reply to a task takes the row off")
        CardPointer.shared.point(work: work)
        CardPointer.shared.sent(work)
        XCTAssertNil(model.pointedLabel, "a send that went takes it off")
        CardPointer.shared.point(work: work)
        CardPointer.shared.point(card: CardEdit.Target(project: "p1", id: "card:k1", label: "Budget", chat: ProjectChats.Open(kind: ProjectChats.shared.BOT, id: "b1")))
        XCTAssertEqual(model.pointedLabel, "Budget", "the pencil on that bot's chat replaces the row")
        XCTAssertFalse(model.pointsAtWork)
        CardPointer.shared.point(work: work)
        CardPointer.shared.forget()
        XCTAssertNil(model.pointedLabel, "signing out forgets it")
        XCTAssertNotNil(ImageRenderer(content: MessageReference(source: "Current work", text: "About Review the copy", remove: {}).frame(width: 320)).cgImage)
    }

    /// Change and Remove are on a goal's menu only where botdot has them; the team chips draw one per team.
    func testGoalMenusAndTeamChipsFollowTheirFeatures() async throws {
        let (model, s) = try await loaded(boardFeatures + ["team-chats"], company: ninety)
        defer { model.stop() }
        XCTAssertTrue(s.goalChange && s.goalRemove)
        let o = try XCTUnwrap(s.goals.first)
        XCTAssertNotNil(ImageRenderer(content: GoalCard(goal: o, project: try XCTUnwrap(s.project), ways: GoalWays(onChange: { _ in }, onRemove: { _ in })).frame(width: 320)).cgImage)
        XCTAssertNotNil(ImageRenderer(content: GoalAskSheet(goal: o, onSend: { _ in "" }, onOpen: { _ in }).frame(width: 320, height: 300)).cgImage)
        let (plain, p) = try await loaded(["company", "project-cards"], company: ninety)
        defer { plain.stop() }
        XCTAssertFalse(p.goalChange || p.goalRemove)
        let c = CompanySetup.shared.of(answer: #"{"id":"p1","name":"K","phase":"running","teams":[{"id":"t1","name":"Crew","bots":["b1"]}]}"#)
        let bot = Api.companion.JSON.decodeFromString(deserializer: Bot.companion.serializer(), string: #"{"id":"b1","name":"Ada"}"#) as! Bot
        let group = Api.companion.JSON.decodeFromString(deserializer: BotdotShared.Group.companion.serializer(), string: #"{"id":"g1","name":"Crew","team":"t1"}"#) as! BotdotShared.Group
        let chips = ProjectRules.shared.teamChips(c: c, bots: [bot], features: ["team-chats"], groups: [group], waits: [:])
        XCTAssertNotNil(ImageRenderer(content: TeamChipsRow(chips: chips, figure: nil, onOpen: { _ in }).frame(width: 320)).cgImage)
        XCTAssertEqual(chips.map { $0.chat }, ["g1"])
    }

    // ---------- the dispatch plan and the goals' cards (#2411) ----------

    private let dispatched = #"""
    {"id":"p1","name":"Kitchen","phase":"running","day":40,"startedAt":"2026-01-01T12:00:00Z","teams":[{"id":"t1","name":"Crew","bots":["b1"]}],
     "checkins":[{"day":30,"decision":"keep"}],"lastUpdate":{"key":"k","at":"2026-02-01T08:00:00Z","error":"no chat"},
     "dispatch":{"id":"r1","steps":[{"bot":"b1","team":"t1","task":"Call the tilers","tools":["web"],"status":"queued",
       "available":{"tools":["web"],"connections":[],"computer":true}}]},
     "objectives":[{"id":"a","name":"Quotes","target":10,"current":1,"color":"#34c759","history":[{"day":20,"value":1}]},
                   {"id":"b","name":"Visits","target":10,"current":9,"display":"bar","color":"#34c759"},
                   {"id":"c","name":"Calls","target":10,"current":2,"display":"status","source":{"app":"hubspot","readAt":"2026-02-01T08:00:00Z"}},
                   {"id":"d","name":"Launch","steps":[{"text":"Site","done":true},{"text":"Ads"}]},{"id":"e","name":"Sign"}]}
    """#

    /// The plan card says each step as Android's and offers Approve before it is approved; each goal's card draws as
    /// the owner picked it; the days line and the settings' failed update draw.
    func testTheDispatchPlanGoalsAndDaysLineDraw() async throws {
        let (model, s) = try await loaded(boardFeatures + [ProjectFaces.shared.DISPATCH, "project-updates"], company: dispatched)
        defer { model.stop() }
        let plan = try XCTUnwrap(s.dispatch, "the plan, from a botdot with project-dispatch")
        XCTAssertEqual(plan.rows.first?.status, "Planned")
        XCTAssertTrue(plan.approve && !plan.stop)
        XCTAssertNotNil(ImageRenderer(content: DispatchCard(plan: plan, busy: false) { _ in }.frame(width: 320)).cgImage)
        let c = try XCTUnwrap(s.project)
        XCTAssertEqual(c.objectives.map { ProjectFaces.shared.bodyOf(c: c, o: $0) }, [.chart, .bar, .status, .steps, .steps])
        for o in c.objectives {
            let card = GoalCard(goal: o, project: c, ways: GoalWays(onShow: { _, _ in }, onTick: { _, _, _ in })).frame(width: 320)
            XCTAssertNotNil(ImageRenderer(content: card).cgImage, "goal \(o.id) draws")
        }
        XCTAssertNotNil(ProjectFaces.shared.sourceLine(o: c.objectives[2]))
        XCTAssertNotNil(ImageRenderer(content: GoalCard(goal: c.objectives[0], project: CompanySetup.shared.of(answer: dispatched.replacingOccurrences(of: #""day":40"#, with: #""day":1"#))).frame(width: 320)).cgImage, "day 1: where it starts")
        XCTAssertNotNil(ImageRenderer(content: DaysLine(project: c, day: 40).frame(width: 320)).cgImage)
        XCTAssertNotNil(ImageRenderer(content: VStack { ProjectUpdateNotes(project: c) }.frame(width: 320)).cgImage)
        let (plain, p) = try await loaded(boardFeatures, company: dispatched)
        defer { plain.stop() }
        XCTAssertNil(p.dispatch, "no plan without project-dispatch")
    }

    /// Add bot's and a team's picker searches past eight bots by name in any case, as the group pickers (#2479, the
    /// shared GroupMaker.searches and matching, as #2485).
    func testTheProjectsBotPickerSearchesPastEightBotsByName() {
        let names = ["Coder", "Writer", "Reader", "Tester", "Mailer", "Planner", "Booker", "Seller", "Wedder"]
        let bots = names.enumerated().map { i, n in
            Api.companion.JSON.decodeFromString(deserializer: Bot.companion.serializer(), string: #"{"id":"b\#(i)","name":"\#(n)"}"#) as! Bot
        }
        let eight = BotPickerView(title: "Add bot", bots: Array(bots.prefix(8)), figure: nil) { _ in }
        XCTAssertFalse(eight.searches, "eight bots: no search")
        let nine = BotPickerView(title: "Add bot", bots: bots, figure: nil) { _ in }
        XCTAssertTrue(nine.searches)
        XCTAssertEqual(nine.rows(" wE ").map(\.name), ["Wedder"])
        XCTAssertEqual(nine.rows("  ").count, 9, "a blank search shows them all")
    }

    /// The dashed New team's editor searches past eight bots by name in any case, as Android's New team (its BotPicker,
    /// #2501, the shared GroupMaker.searches and matching); Team's New team and Edit list them all, as Android's TeamEditor.
    func testNewTeamSearchesPastEightBotsByName() {
        let names = ["Coder", "Writer", "Reader", "Tester", "Mailer", "Planner", "Booker", "Seller", "Wedder"]
        let bots = names.enumerated().map { i, n in
            Api.companion.JSON.decodeFromString(deserializer: Bot.companion.serializer(), string: #"{"id":"b\#(i)","name":"\#(n)"}"#) as! Bot
        }
        let model = ProjectModel(home: HomeStore(api: unreachableApi()))
        defer { model.stop() }
        let fresh = TeamDraft(id: nil, name: "", bots: [], lead: nil)
        XCTAssertFalse(TeamEditorView(draft: fresh, bots: Array(bots.prefix(8)), model: model, picker: true).searches, "eight bots: no search")
        let nine = TeamEditorView(draft: fresh, bots: bots, model: model, picker: true)
        XCTAssertTrue(nine.searches)
        XCTAssertEqual(nine.rows(" wE ").map(\.name), ["Wedder"])
        XCTAssertEqual(nine.rows("  ").count, 9, "a blank search shows them all")
        XCTAssertFalse(TeamEditorView(draft: fresh, bots: bots, model: model).searches, "Team's New team has no search, as Android's TeamEditor")
        XCTAssertFalse(TeamEditorView(draft: TeamDraft(id: "t1", name: "Crew", bots: [], lead: nil), bots: bots, model: model).searches,
                       "a team's Edit has no search, as Android's TeamEditor")
    }
}
