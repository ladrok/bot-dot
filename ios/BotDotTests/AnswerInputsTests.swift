import SwiftUI
import XCTest
import BotdotShared
@testable import BotDot

/// The inputs, buttons and Send of answer views on the iPhone (ADR 265, #2336): what a tap keeps and what Send posts are the
/// shared layer's, read from Swift as Android reads them; a newest reply's view takes input, an older one says what was sent.
@MainActor
final class AnswerInputsTests: XCTestCase {
    private let repo = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()

    private func views() throws -> AnswerViews {
        let catalog = try String(contentsOf: repo.appendingPathComponent("lib/ui-catalog.json"), encoding: .utf8)
        return try XCTUnwrap(AnswerViews.companion.of(catalogJson: catalog, known: KotlinInt(int: AnswerViewShelf.shared.KNOWN)))
    }

    private func root(_ views: AnswerViews, _ json: String) throws -> ViewNode {
        let result = views.validate(source: "{\"alt\":\"A trip\",\"root\":\(json)}")
        guard case .drawn(let d) = onEnum(of: result) else { XCTFail("not drawn: \(result)"); throw CancellationError() }
        return d.root
    }

    private let form = #"""
    {"type":"card","title":"Your trip","children":[
      {"type":"text-input","label":"Name","placeholder":"Who travels"},
      {"type":"number","label":"Budget","unit":"EUR","value":500},
      {"type":"slider","label":"Pace","min":0,"max":10,"step":1,"value":4},
      {"type":"range","label":"Nights","min":1,"max":14,"low":3,"high":7},
      {"type":"select","label":"City","options":["Rome","Oslo","Lisbon"],"value":"Oslo"},
      {"type":"multi-select","label":"Food","options":["Pasta","Fish","Salad"],"values":["Fish"]},
      {"type":"radio","label":"Room","options":["Single","Double"],"value":"Double"},
      {"type":"segmented","label":"Class","options":["Economy","Business"],"value":"Economy"},
      {"type":"checkbox","label":"Travel insurance","checked":true},
      {"type":"toggle","label":"Window seat","on":false},
      {"type":"date","label":"Leave on","value":"2026-12-20"},
      {"type":"time","label":"Leave at","value":"09:30"},
      {"type":"rating","label":"How sure are you?","value":4}
    ]}
    """#

    private let actions = #"""
    {"type":"stack","children":[
      {"type":"text","text":"Which plan do you want?"},
      {"type":"button-group","label":"Plans","children":[
        {"type":"button","label":"Cheap","tone":"accent"},
        {"type":"button","label":"Fast","send":"The fast plan, please"},
        {"type":"button","label":"Skip","tone":"bad"}]},
      {"type":"row","children":[
        {"type":"link","label":"Flights","url":"https://example.com/flights"},
        {"type":"copy","label":"Copy the code","text":"TRIP-51"}]}
    ]}
    """#

    func testWhatTheControlsGiveIsWhatTheFormSends() throws {
        let n = try root(views(), form)
        let fields = ViewForm.shared.fields(root: n)
        XCTAssertEqual(fields.count, 13)
        let values: [String: ViewRaw] = [
            fields[0].path: ViewInputs.shared.typed(n: fields[0].node, v: "Ada"),
            fields[5].path: ViewInputs.shared.toggled(n: fields[5].node, picked: ["Fish"], option: "Pasta", on: true),
            fields[9].path: ViewInputs.shared.flag(v: true),
        ]
        let sent = ViewForm.shared.form(root: n, values: values)
        XCTAssertTrue(sent.hasPrefix("Name: Ada\nBudget: 500 EUR\nPace: 4\nNights: 3 to 7\nCity: Oslo\nFood: Pasta, Fish\n"), sent)
        XCTAssertTrue(sent.hasSuffix("Window seat: yes\nLeave on: 2026-12-20\nLeave at: 09:30\nHow sure are you? 4/5"), sent)
    }

    func testAViewReadsTheChatItIsIn() {
        let runs = [run("r2", prompt: "Plan", minute: 2), run("r1", prompt: "Hi", minute: 1)]
        let read = ViewChatRead(bubbles: ViewChats.shared.bot(runs: runs, later: ["Budget: 500"]))
        let newest = ViewReply(read, id: "r2", bot: "b1") { _, _ in true }
        let older = ViewReply(read, id: "r1") { _, _ in true }
        XCTAssertTrue(newest.newest)
        XCTAssertEqual(newest.mine, ["Budget: 500"])
        XCTAssertFalse(older.newest)
        XCTAssertEqual(older.mine, ["Plan"])
        // The older reply's view said "Plan"? No: it is no button's words and no form's lines, so it was not sent.
        let state = ViewForm.shared.state(newest: older.newest, sent: ViewForm.shared.sendOf(mine: older.mine, says: ["Yes"], labels: [], pending: nil).sent)
        guard case .closed = onEnum(of: state) else { return XCTFail("an older view that sent nothing is closed: \(state)") }
    }

    func testEveryInputAndActionDrawsAndShotsAreTakenWhenAsked() throws {
        let catalog = try views()
        let formRoot = try root(catalog, form)
        let actionsRoot = try root(catalog, actions)
        let runs = [run("new", prompt: "Plan it", minute: 2), run("old", prompt: "Hi", minute: 1)]
        let open = ViewChatRead(bubbles: ViewChats.shared.bot(runs: runs, later: []))
        let sent = ViewChatRead(bubbles: ViewChats.shared.bot(runs: runs, later: ["The fast plan, please"]))
        let pages: [(String, AnyView)] = [
            ("form", AnyView(AnswerView(alt: "A trip", root: formRoot).viewReply(ViewReply(open, id: "new") { _, _ in true }))),
            ("buttons", AnyView(AnswerView(alt: "Plans", root: actionsRoot).viewReply(ViewReply(open, id: "new") { _, _ in true }))),
            ("sent", AnyView(AnswerView(alt: "Plans", root: actionsRoot).viewReply(ViewReply(sent, id: "new") { _, _ in true }))),
            ("older", AnyView(AnswerView(alt: "A trip", root: formRoot).viewReply(ViewReply(open, id: "old") { _, _ in true }))),
        ]
        for (name, page) in pages {
            for scheme in [ColorScheme.light, .dark] {
                let image = shot(page.environment(\.answerViews, catalog), scheme: scheme)
                XCTAssertGreaterThan(image.size.height, 100, "\(name) draws")
                XCTAssertLessThan(image.size.height, 3000, "\(name) is as tall as it draws")
                if let dir = ProcessInfo.processInfo.environment["ANSWER_SHOTS"], let data = image.pngData() {
                    try data.write(to: URL(fileURLWithPath: dir).appendingPathComponent("inputs-\(name)-\(scheme == .dark ? "dark" : "light").png"))
                }
            }
        }
    }

    /// [view] drawn in a window of its own, as the screen draws it: its text boxes, sliders and switches are UIKit's, which an
    /// ImageRenderer leaves out.
    private func shot(_ view: some View, scheme: ColorScheme) -> UIImage {
        let host = UIHostingController(rootView: view.padding(16).frame(width: 390, alignment: .topLeading).background(Color(.systemBackground)))
        host.overrideUserInterfaceStyle = scheme == .dark ? .dark : .light
        host.safeAreaRegions = [] // drawn from its top, as in a chat's list
        let size = host.sizeThatFits(in: CGSize(width: 390, height: CGFloat.greatestFiniteMagnitude))
        let frame = CGRect(origin: .zero, size: CGSize(width: 390, height: ceil(size.height)))
        // A window of the app's own scene: one without a scene is never drawn.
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
