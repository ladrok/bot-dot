import XCTest
import BotdotShared
@testable import BotDot

/// The home-screen widget (#2353, ADR 301) at the app's seams: what the app keeps for it in the App Group, nothing of
/// an account it left, and a tap on it opening what it names, as a notification's tap does.
@MainActor
final class WidgetTests: XCTestCase {
    private let server = "https://hq.example.com"

    override func tearDown() async throws {
        _ = WidgetShelf.keep.change { _ in nil }
    }

    func testWhatIsKeptIsTheBotdotsAndNothingOfAnAccountLeft() {
        _ = WidgetShelf.keep.change { _ in WidgetState(server: self.server, heads: [WidgetHead(bot: "news", color: "#1d9e75", outfit: nil, name: "News")], more: false, line: nil, chief: "Alfred") }
        XCTAssertEqual(WidgetShelf.state(server)?.heads.map { $0.bot }, ["news"])
        XCTAssertNil(WidgetShelf.state("https://other.example"), "another botdot's is never shown")
        XCTAssertNil(WidgetShelf.state(nil))
        WidgetShelf.account(server, blocked: false)
        XCTAssertNotNil(WidgetShelf.state(server), "still the account signed in to")
        WidgetShelf.account(server, blocked: true)
        XCTAssertNil(WidgetShelf.keep.read(), "a paused or signed-out account's is deleted")
    }

    func testTheWidgetsWordsAreKeptForIt() {
        WidgetShelf.drawn()
        XCTAssertEqual(WidgetShelf.words, WidgetModel.shared.words())
    }

    func testATapOnTheWidgetOpensWhatItNames() {
        let m = AppModel(directory: FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString), sessions: KeychainSessions(service: "app.botdot.session.widget-tests"))
        m.open(URL(string: WidgetModel.shared.link(target: "bot:news"))!)
        XCTAssertEqual(m.chatToOpen, "bot:news")
        m.chatOpened()
        m.open(URL(string: WidgetModel.shared.link(target: "chief:"))!)
        XCTAssertEqual(m.chatToOpen, "chief:", "the Chief's head: its latest conversation")
        if case .chiefLatest = onEnum(of: PushNotices.shared.opening(chat: m.chatToOpen, bots: nil, groups: nil)) {} else { XCTFail("opens the Chief's latest") }
        m.open(URL(string: WidgetModel.shared.link(target: "needs"))!)
        XCTAssertNil(m.chatToOpen, "Needs you is at the top of Home")
        m.open(URL(string: "botdot://signed-in?code=1")!)
        XCTAssertNil(m.chatToOpen, "not the widget's link")
    }

    /// #2418: the shared layer calls the widget's hooks on its own threads (WidgetFollow.look from its follow's
    /// combine), never only on the main one. A hook isolated to the main actor trapped there.
    /// Home's own follower is driven: a hook made in the main-actor HomeModel again would trap the test host here.
    func testTheWidgetsHooksMayBeCalledOffTheMainThread() async {
        let model = HomeModel(api: Api(baseUrl: server, session: Session(keep: KeychainSessions(service: "app.botdot.session.widget-tests")), quietMs: Api.companion.QUIET_MS))
        let follow = model.widget
        WidgetShelf.found(placed: true)
        defer { WidgetShelf.found(placed: false) }
        await withCheckedContinuation { (done: CheckedContinuation<Void, Never>) in
            DispatchQueue.global().async {
                follow.look() // asks `placed`, keeps the state and calls `drawn`, all on this thread
                done.resume()
            }
        }
        XCTAssertEqual(WidgetShelf.keep.read()?.server, server, "kept, and drawn, from there")
    }
}
