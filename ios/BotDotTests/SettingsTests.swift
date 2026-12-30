import XCTest
import SwiftUI
import BotdotShared
@testable import BotDot

/// A bot's settings, the app's Settings, Apps and the status keypad on the iPhone draw the shared layer's state
/// (BotSettingsDesk, AppSettingsDesk, AppsDesk, Keypad) and get the Android app's answers.
@MainActor
final class SettingsTests: XCTestCase {
    private func home() -> HomeStore { HomeStore(api: unreachableApi()) }

    private func wait(_ done: () -> Bool) async throws {
        for _ in 0..<250 where !done() { try await Task.sleep(for: .milliseconds(20)) }
    }

    func testSettingsGetTheSharedStateOnTheMainThread() async throws {
        let model = SettingsModel(home: home())
        model.start()
        defer { model.stop() }
        try await wait { model.state != nil }
        let state = try XCTUnwrap(model.state)
        XCTAssertEqual(state.address, "127.0.0.1:9")
        XCTAssertNil(state.subscription, "no front door answered: no Subscription row")
        XCTAssertEqual(state.presets.count, 4, "Today, 7 days, 30 days and Custom, as Android")
    }

    /// Settings → Models (#2328): opening it with no botdot to answer says nothing is refreshing and lists no bots;
    /// its picker searches with Android's rules.
    func testModelsOpenWithoutABotdotAndSearchAsAndroids() async throws {
        let model = SettingsModel(home: home())
        model.start()
        defer { model.stop() }
        try await wait { model.state != nil }
        await model.openModels()
        let state = try XCTUnwrap(model.state)
        XCTAssertFalse(state.refreshing)
        XCTAssertEqual(state.modelsValue, "Claude Code's default", "a server not heard from counts as one before Advanced")
        XCTAssertTrue(state.ownModelBots.isEmpty)
        let options = [Option(id: "a", label: "GPT 5.4", group: "OpenAI"), Option(id: "b", label: "GPT 4.5", group: "OpenAI")]
        XCTAssertEqual(AppSettingsRules.shared.searchModels(options: options, query: "5.4").map(\.id), ["a"])
        XCTAssertTrue(AppSettingsRules.shared.searchesModels(count: 12))
    }

    func testABotThatCannotBeReadSaysSoAndSavesNothing() async throws {
        let model = BotSettingsModel(home: home(), botId: "gone")
        model.start()
        defer { model.stop() }
        try await wait { model.state?.error != nil }
        XCTAssertNotNil(model.state?.error)
        XCTAssertNil(model.state?.bot)
        model.edit { $0.withName(name: "Anything") } // no bot read: nothing to edit
        XCTAssertNotEqual(model.state?.draft.name, "Anything")
    }

    func testAppsSayWhyAKeyIsNeeded() {
        let none = ConnectorsInfo(configured: false, account: nil, keyHint: nil, machine: false, error: nil, keyRejected: false, connections: [], reconnect: [])
        XCTAssertEqual(Apps.shared.keyTitle(i: none), "Add your Composio key")
        XCTAssertTrue(Apps.shared.COMPOSIO_KEYS.hasPrefix("https://"))
    }

    /// A server the Chief proposed fills the form in (#2621); a reload keeps what was typed, and a refused add too.
    func testAProposedServerFillsTheFormAndTypingStays() async {
        let model = AppsModel(home: home(), opened: "a1")
        let linear = ServerProposal(ask: "a1", name: "Linear", url: "https://mcp.linear.example/mcp")
        model.offer(linear)
        XCTAssertTrue(model.form.open && model.form.onTop && model.form.suggested)
        XCTAssertEqual(model.form.url, linear.url)
        model.form = model.form.withKey(key: "k")
        model.offer(nil)
        XCTAssertEqual(model.form.name, "Linear")
        await model.addServer() // no botdot answers
        XCTAssertEqual(model.form.key, "k")
        XCTAssertFalse(model.adding)
    }

    func testAKeysPillIsAndroidsAndOnlyNeedsYouIsLoud() {
        let s = Keypad.shared.status(running: true, needs: false, unread: 0, last: nil, runs: 2, seen: false, watching: false, lastTime: "")
        XCTAssertEqual(s.text, "Working ×2")
        XCTAssertFalse(Keypad.shared.loud(kind: s.kind))
        XCTAssertTrue(Keypad.shared.loud(kind: .needs))
        XCTAssertEqual(AppSettingsRules.shared.address(baseUrl: "https://my.botdot.app/"), "my.botdot.app")
    }

    func testTheBotColoursAreTheServersEight() {
        XCTAssertEqual(BotSettingsKt.BotColors.count, 8)
        XCTAssertEqual(BotSettingsKt.BotColors.first?.first as String?, "#1d9e75")
    }

    /// A bot's computer, skills, asking and rooms are edited through the shared draft.
    func testABotsDraftTakesItsComputerSkillsAndRooms() {
        let d = BotDraft.companion.empty().withComputer(on: true).withSkill(name: "mail", on: true).withAllowRooms(on: true)
        XCTAssertTrue(d.computer)
        XCTAssertTrue(d.skills.contains("mail"))
        XCTAssertTrue(d.rooms.allowRooms)
        XCTAssertFalse(d.withSkill(name: "mail", on: false).skills.contains("mail"))
    }

    /// A bot's scheduled jobs: the shared desk and words reach Swift (its rules are the shared JobsDeskTest's).
    func testTheJobsDeskReachesSwift() {
        let desk = home().jobs(botId: "b1")
        XCTAssertNil(desk.state.value.jobs, "the bots not read yet: nothing")
        XCTAssertEqual(Jobs.shared.CHANGE_WAITS, "A change waits for your OK")
    }
    /// Settings → Storage: the shared StorageDesk reaches Swift, and its colours and sizes are Android's.
    func testStorageIsTheSharedDesk() {
        let model = StorageModel(home: home())
        XCTAssertEqual(model.desk.state.value.title, "Storage")
        XCTAssertNil(model.desk.state.value.answer, "not read yet")
        XCTAssertFalse(model.desk.back(), "at the groups: the screen goes back")
        XCTAssertEqual(Storage.shared.size(bytes: 1_500_000), "1.5 MB")
        XCTAssertTrue(Storage.shared.shows(features: ["storage"]))
    }
    /// Storage follows the desk for as long as the screen is there, not only until its first read has ended (#2637).
    func testStorageShowsAFolderOpenedAfterItsFirstRead() async throws {
        let model = StorageModel(home: home())
        let screen = Task { await model.follow() }
        try await wait { model.state?.error != nil }
        XCTAssertNotNil(model.state?.error, "the first read has ended: no botdot answered it")
        try await Task.sleep(for: .milliseconds(200))
        model.desk.open(name: "bots")
        try await wait { model.state?.trail == ["bots"] }
        XCTAssertEqual(model.state?.trail, ["bots"], "the folder opened shows")
        XCTAssertTrue(model.desk.back())
        try await wait { model.state?.trail == [] }
        XCTAssertEqual(model.state?.trail, [], "Back shows the groups")
        try await model.desk.check()
        try await wait { model.state?.notice != nil }
        XCTAssertNotNil(model.state?.notice, "Check again says why it failed")

        screen.cancel()
        await screen.value
        model.desk.open(name: "bots")
        try await Task.sleep(for: .milliseconds(200))
        XCTAssertEqual(model.state?.trail, [], "closed, it follows no more")
    }

    /// Storage's Ask the Chief: the shared question, and a new Chief chat that starts with it in its box.
    func testStorageAsksTheChiefInANewChat() {
        let h = home()
        let model = StorageModel(home: h)
        let place = Storage.Place(bot: UploadedFiles.shared.CHIEF, root: nil, project: nil, gone: false)
        let r = StorageRow(key: "k", name: "reports", owner: nil, bytes: 1_500_000, dir: true, files: 3, opens: false, into: "reports",
                           `where`: Storage.Where(place: place, path: "reports"), share: 1)
        XCTAssertEqual(h.askChief(desk: model.desk, r: r), "What is reports (1.5 MB) in Chief of Staff’s files, and can it go?")
        let inbox = QuoteInbox()
        XCTAssertNil(inbox.filled)
        inbox.fill("What is reports?")
        XCTAssertEqual(inbox.filled?.text, "What is reports?")
        XCTAssertEqual(inbox.filled?.count, 1)
    }

    /// The new Chief chat Ask the Chief opens: the box gets the words once. Back in the chat after a chip (the box
    /// shown again), what was typed over them stays; a new Ask comes in again.
    @MainActor
    func testTheAskedWordsGoInTheBoxOnceAndAnEditStays() {
        let chief = ChiefModel(home: home())
        chief.open(nil)
        XCTAssertNil(chief.takeFilled(), "nothing asked yet")
        chief.fill("What is reports (1.5 MB) in Chief of Staff’s files, and can it go?")
        XCTAssertEqual(chief.filled?.text, "What is reports (1.5 MB) in Chief of Staff’s files, and can it go?")
        XCTAssertEqual(chief.takeFilled(), "What is reports (1.5 MB) in Chief of Staff’s files, and can it go?", "the box takes them")
        XCTAssertNil(chief.takeFilled(), "shown again: the owner's edit isn't overwritten")
        chief.fill("What is uploads?")
        XCTAssertEqual(chief.takeFilled(), "What is uploads?", "a new Ask comes in")
        chief.stop()
    }
    /// Settings → Skills: the shared SkillsDesk and words reach Swift.
    func testSkillsAreTheSharedDeskAndWords() {
        let model = SkillsModel(home: home())
        XCTAssertFalse(model.desk.state.value.loaded, "not read yet")
        let k = Api.companion.JSON.decodeFromString(deserializer: Skill.companion.serializer(), string: #"{"name":"deploy","usedBy":["chief"],"createdBy":"chief"}"#) as! Skill
        XCTAssertEqual(SkillWords.shared.usedLine(k: k), "Used by the Chief")
        XCTAssertEqual(model.desk.madeBy(k: k), "Made by the Chief")
    }

    /// A bot's Apps: one row per app and per account of one with two or more, ticked as the shared rules say.
    func testABotsAppsAreTheSharedRows() {
        func conn(_ json: String) -> Connection { Api.companion.JSON.decodeFromString(deserializer: Connection.companion.serializer(), string: json) as! Connection }
        let gmail = conn(#"{"id":"c1","toolkit":"gmail","status":"ACTIVE","app":{"name":"Gmail"}}"#)
        let work = conn(#"{"id":"c2","toolkit":"slack","status":"ACTIVE","accounts":2,"label":"Work","app":{"name":"Slack"}}"#)
        XCTAssertEqual(BotSettings.shared.appName(c: work), "Slack · Work")
        let on = BotSettings.shared.appToggled(c: work, on: true, connectors: [], accounts: [:])
        let connectors = on.first as? Set<String> ?? []
        let accounts = on.second as? [String: String] ?? [:]
        XCTAssertEqual(accounts["slack"], "c2", "the account of an app with two")
        XCTAssertTrue(BotSettings.shared.appPicked(c: work, connectors: connectors, accounts: accounts, botId: "b1"))
        XCTAssertFalse(BotSettings.shared.appPicked(c: gmail, connectors: connectors, accounts: accounts, botId: "b1"), "not ticked")
    }

    /// Always approved and the rules lifted: the shared words reach Swift.
    func testAlwaysApprovedIsTheSharedWords() {
        XCTAssertEqual(BotSettings.shared.JOB_REVOKED, "Revoked: its next change waits for your OK")
        XCTAssertEqual(BotSettings.shared.REVOKED, "Revoked: it asks you again")
        XCTAssertEqual(BotSettings.shared.grantName(g: AlwaysAllowed(action: "post", label: "")), "post")
        XCTAssertEqual(BotSettings.shared.overrideLine(o: BotOverride(id: "o1", rule: "ask first", action: "delete", at: "")), "Its rule: ask first")
    }

    /// The Chief's settings: the shared ChiefSettingsDesk reaches Swift; before it is read, nothing shows.
    func testTheChiefsSettingsAreTheSharedDesk() {
        let model = ChiefSettingsModel(home: home())
        let s = model.desk.state.value
        XCTAssertFalse(s.loaded)
        XCTAssertNil(s.name, "no chief-name read yet: no Name field")
        XCTAssertNil(s.skills)
        XCTAssertNil(s.jobs)
        XCTAssertEqual(ChiefSettingsDesk.companion.SAVE_MS, 800)
        model.stop()
    }
    /// Where its computer is and its proxy: the shared rules reach Swift.
    func testComputerAndProxyAreTheSharedRules() {
        XCTAssertEqual(BotSettings.shared.moveQuestion(to: "linux"), "Copy its files to this machine?")
        XCTAssertNil(BotSettings.shared.proxyChoices(advanced: false, features: ["proxies"], b: Api.companion.JSON.decodeFromString(deserializer: Bot.companion.serializer(), string: #"{"id":"a","name":"A","computer":"linux"}"#) as! Bot, list: nil))
    }

    /// Its place, its own machine, a move's line, May message and its skills (#2332): the shared rules reach Swift.
    func testPlacesMachinesMovesAndSkillsAreTheSharedRules() {
        let bot = Api.companion.JSON.decodeFromString(deserializer: Bot.companion.serializer(), string: #"{"id":"a","name":"A","computer":"linux","computerMove":{"state":"failed"}}"#) as! Bot
        let places = BotSettings.shared.placeChoices(advanced: true, features: ["bot-computer-place", "bot-own-pc"], boat: false, b: bot, account: "linux", ownPc: true)
        XCTAssertEqual(places?.map(\.id), ["", "linux", "own"])
        XCTAssertEqual(places?.first?.label, "Account's (This machine)")
        XCTAssertEqual(BotSettings.shared.ownMachineQuestion(own: false), "Copy its files to the account's machine?")
        XCTAssertEqual(BotSettings.shared.moveLine(move: bot.computerMove), "Files not copied")
        XCTAssertNil(BotSettings.shared.moveLine(move: nil))
        let d = BotDraft.companion.empty().withMayMessage(id: "b", on: true)
        XCTAssertTrue(d.mayMessage.contains("b"))
        let builtin = SkillRow(name: "review", description: "", more: "", group: SkillRow.companion.BUILTIN, on: true)
        XCTAssertTrue(d.withSkillRow(row: builtin, on: false).disabled.contains("review"))
        XCTAssertTrue(d.withSkillRow(row: SkillRow(name: "mail", description: "", more: "", group: SkillRow.companion.LIBRARY, on: false), on: true).skills.contains("mail"))
        XCTAssertEqual(BotSettings.shared.skillGroupHead(group: SkillRow.companion.LIBRARY), "Your skills")
    }

    /// Duplicate: the shared desk and words reach Swift.
    func testDuplicateIsTheSharedDesk() {
        let desk = BotSettingsStore(home: home(), botId: "b1").duplicate(name: "Coder")
        XCTAssertNil(desk.state.value.plan, "not asked yet")
        XCTAssertFalse(desk.state.value.canGo)
        XCTAssertEqual(Duplicate.shared.made(name: "Coder 2"), "Coder 2 made")
        XCTAssertTrue(Duplicate.shared.shows(features: ["duplicate-bot"]))
    }

    /// The Chief's settings open its files in Files only from a botdot that has both (FilesExplorer.opensFor).
    func testTheChiefsFilesOpenInFilesWithBothFeatures() {
        XCTAssertTrue(FilesExplorer.shared.opensFor(ownerId: UploadedFiles.shared.CHIEF, features: [UploadedFiles.shared.CHIEF_FEATURE, FilesExplorer.shared.FEATURE]))
        XCTAssertFalse(FilesExplorer.shared.opensFor(ownerId: UploadedFiles.shared.CHIEF, features: [FilesExplorer.shared.FEATURE]))
    }
}

/// Screenshots of a bot's settings for a pull request (#2332): the real view in the app's window against a fake botdot
/// given in BOT_SETTINGS_BOTDOT, written to BOT_SETTINGS_SHOTS (light and dark). Skipped without them.
@MainActor
final class BotSettingsShots: XCTestCase {
    func testShots() async throws {
        let env = ProcessInfo.processInfo.environment
        guard let dir = env["BOT_SETTINGS_SHOTS"], let botdot = env["BOT_SETTINGS_BOTDOT"] else { throw XCTSkip("no BOT_SETTINGS_SHOTS") }
        let home = HomeStore(api: Api(baseUrl: botdot, session: nil, quietMs: 1_000))
        for id in ["scout", "coder"] {
            try await shot(dir, "\(id)-top", NavigationStack { BotSettingsView(home: home, botId: id, figure: nil) })
            try await shot(dir, "\(id)-computer", NavigationStack { BotSettingsView(home: home, botId: id, figure: nil, focusSkill: "") })
        }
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
