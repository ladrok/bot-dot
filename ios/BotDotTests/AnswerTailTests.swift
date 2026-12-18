import SwiftUI
import XCTest
import BotdotShared
@testable import BotDot

/// The long tail of answer views on the iPhone (#1629, iOS #2337): tree, calendar, kanban, heatmap, alert, empty state,
/// countdown, poll and quiz. What they read and count is the shared ViewTail's, called from Swift as AnswerTail calls it.
@MainActor
final class AnswerTailTests: XCTestCase {
    private let repo = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()

    private func views() throws -> AnswerViews {
        let catalog = try String(contentsOf: repo.appendingPathComponent("lib/ui-catalog.json"), encoding: .utf8)
        return try XCTUnwrap(AnswerViews.companion.of(catalogJson: catalog, known: KotlinInt(int: AnswerViewShelf.shared.KNOWN)))
    }

    private func root(_ views: AnswerViews, _ json: String) throws -> ViewNode {
        let result = views.validate(source: "{\"alt\":\"Plans\",\"root\":\(json)}")
        guard case .drawn(let d) = onEnum(of: result) else { XCTFail("not drawn: \(result)"); throw CancellationError() }
        return d.root
    }

    private let plan = #"""
    {"type":"stack","children":[
      {"type":"tree","title":"Launch","items":[
        {"text":"Website","tone":"good"},
        {"text":"Pages","depth":1,"note":"Five of six written"},
        {"text":"Pricing","depth":3,"tone":"warn"},
        {"text":"Mail","tone":"bad","note":"Waits for the list"}]},
      {"type":"calendar","title":"December","month":"2026-12","events":[
        {"date":"2026-12-24","title":"Office closed","tone":"bad"},
        {"date":"2026-12-03","title":"Board review","tone":"accent"},
        {"date":"2026-12-18","title":"Launch"}]}
    ]}
    """#

    private let board = #"""
    {"type":"stack","children":[
      {"type":"kanban","title":"This week","columns":[
        {"title":"To do","cards":[{"title":"Pricing page"},{"title":"Mail","text":"Waits for the list","tone":"warn"}]},
        {"title":"Doing","cards":[{"title":"Pages","tone":"accent"}]},
        {"title":"Done","cards":[{"title":"Domain","tone":"good"}]}]},
      {"type":"heatmap","title":"Visits","rows":["Mon","Tue","Wed"],"columns":["9","12","15","18"],
       "values":[[3,12,8,null],[5,20,14,2],[1,9,30,6]],"source":"site stats"}
    ]}
    """#

    private let notes = #"""
    {"type":"stack","children":[
      {"type":"alert","tone":"warn","title":"Card expires","text":"The card on file ends this month."},
      {"type":"alert","tone":"good","text":"Every page is live."},
      {"type":"countdown","label":"Until the launch","to":"2027-03-01T09:00","tone":"accent"},
      {"type":"empty-state","title":"No orders yet","text":"They show here once the shop is open.","children":[
        {"type":"button","label":"Open the shop"}]}
    ]}
    """#

    private let quiz = #"""
    {"type":"stack","children":[
      {"type":"quiz","question":"What is the capital of Poland?","options":["Kraków","Warsaw","Gdańsk"],"answer":1,"explain":"Since 1596."}
    ]}
    """#

    private let poll = #"""
    {"type":"poll","question":"Which day suits you?","options":["Monday","Tuesday","Friday"]}
    """#

    func testACountdownCountsInThePhonesOwnZone() {
        // A moment with no zone is in TimeZone.current, as CountdownView passes it.
        let zone: (KotlinLong) -> KotlinInt = { at in
            KotlinInt(int: Int32(TimeZone.current.secondsFromGMT(for: Date(timeIntervalSince1970: Double(at.int64Value) / 1000)) / 60))
        }
        let local = ViewTail.shared.moment(to: "2026-07-01T10:00", offset: nil, offsetAt: zone)?.int64Value
        var c = Calendar(identifier: .gregorian)
        c.timeZone = .current
        let want = c.date(from: DateComponents(year: 2026, month: 7, day: 1, hour: 10))!
        XCTAssertEqual(local, Int64(want.timeIntervalSince1970 * 1000))
        // A zone written in the moment wins over the phone's.
        let at = ViewTail.shared.moment(to: "2026-07-01T10:00Z", offset: nil, offsetAt: nil)!.int64Value
        let left = ViewTail.shared.countdown(to: "2026-07-01T10:00Z", now: at - 90_000, offset: nil, offsetAt: zone)
        XCTAssertEqual(left?.over, false)
        XCTAssertEqual(left?.shows, "1 min 30 s")
    }

    func testAChoicePostsItsOwnWordsAndAQuizSaysWhetherItWasRight() {
        XCTAssertEqual(ViewTail.shared.choice(option: "Tuesday"), "Tuesday")
        let v = ViewTail.shared.verdict(options: ["Kraków", "Warsaw"], answer: KotlinInt(int: 1), explain: nil, said: "Kraków")
        XCTAssertEqual(v?.first?.boolValue, false)
        XCTAssertEqual(v?.second as String?, "Not quite. The answer is Warsaw.")
    }

    func testEveryComponentOfTheTailDrawsAndShotsAreTakenWhenAsked() throws {
        let catalog = try views()
        let runs = [run("new", prompt: "Plan it", minute: 2), run("old", prompt: "Hi", minute: 1)]
        let open = ViewChatRead(bubbles: ViewChats.shared.bot(runs: runs, later: []))
        let answered = ViewChatRead(bubbles: ViewChats.shared.bot(runs: runs, later: ["Kraków"]))
        let pages: [(String, AnyView)] = [
            ("plan", AnyView(AnswerView(alt: "Plans", root: try root(catalog, plan)))),
            ("board", AnyView(AnswerView(alt: "Plans", root: try root(catalog, board)))),
            ("notes", AnyView(AnswerView(alt: "Plans", root: try root(catalog, notes)).viewReply(ViewReply(open, id: "new") { _, _ in true }))),
            ("poll", AnyView(AnswerView(alt: "Plans", root: try root(catalog, poll)).viewReply(ViewReply(open, id: "new") { _, _ in true }))),
            ("quiz", AnyView(AnswerView(alt: "Plans", root: try root(catalog, quiz)).viewReply(ViewReply(answered, id: "new") { _, _ in true }))),
        ]
        for (name, page) in pages {
            for scheme in [ColorScheme.light, .dark] {
                let image = shot(page.environment(\.answerViews, catalog), scheme: scheme)
                XCTAssertGreaterThan(image.size.height, 100, "\(name) draws")
                XCTAssertLessThan(image.size.height, 3000, "\(name) is as tall as it draws")
                if let dir = ProcessInfo.processInfo.environment["ANSWER_SHOTS"], let data = image.pngData() {
                    try data.write(to: URL(fileURLWithPath: dir).appendingPathComponent("tail-\(name)-\(scheme == .dark ? "dark" : "light").png"))
                }
            }
        }
    }

    /// [view] drawn in a window of its own, as the screen draws it.
    private func shot(_ view: some View, scheme: ColorScheme) -> UIImage {
        let host = UIHostingController(rootView: view.padding(16).frame(width: 390, alignment: .topLeading).background(Color(.systemBackground)))
        host.overrideUserInterfaceStyle = scheme == .dark ? .dark : .light
        host.safeAreaRegions = []
        let size = host.sizeThatFits(in: CGSize(width: 390, height: CGFloat.greatestFiniteMagnitude))
        let frame = CGRect(origin: .zero, size: CGSize(width: 390, height: ceil(size.height)))
        let scene = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first
        let window = scene.map { UIWindow(windowScene: $0) } ?? UIWindow(frame: frame)
        window.frame = frame
        window.overrideUserInterfaceStyle = host.overrideUserInterfaceStyle
        window.rootViewController = host
        window.isHidden = false
        host.view.frame = window.bounds
        host.view.layoutIfNeeded()
        RunLoop.main.run(until: Date().addingTimeInterval(0.5))
        let format = UIGraphicsImageRendererFormat()
        format.scale = 3
        let image = UIGraphicsImageRenderer(bounds: window.bounds, format: format).image { _ in
            _ = window.drawHierarchy(in: window.bounds, afterScreenUpdates: true)
        }
        window.isHidden = true
        return image
    }

    private func run(_ id: String, prompt: String, minute: Int) -> Run {
        let json = "{\"id\":\"\(id)\",\"botId\":\"b1\",\"status\":\"success\",\"prompt\":\"\(prompt)\",\"customPrompt\":true,\"result\":\"ok\",\"startedAt\":\"2026-12-18T09:0\(minute):00Z\"}"
        return Api.companion.JSON.decodeFromString(deserializer: Run.companion.serializer(), string: json) as! Run
    }
}
