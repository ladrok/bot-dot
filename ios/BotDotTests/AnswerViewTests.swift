import SwiftUI
import XCTest
import BotdotShared
@testable import BotDot

/// Answer views on the iPhone (ADR 264, #2335): a ```ui fence in a reply is read by the shared validator, from the catalog
/// the server hands out (lib/ui-catalog.json), and drawn in SwiftUI as Android draws it; without a catalog it stays code.
@MainActor
final class AnswerViewTests: XCTestCase {
    /// The repository, from this file's place in it (the simulator reads the Mac's files).
    private let repo = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()

    private func views() throws -> AnswerViews {
        let catalog = try String(contentsOf: repo.appendingPathComponent("lib/ui-catalog.json"), encoding: .utf8)
        return try XCTUnwrap(AnswerViews.companion.of(catalogJson: catalog, known: KotlinInt(int: AnswerViewShelf.shared.KNOWN)))
    }

    private func fence(_ alt: String, _ root: String) -> String { "```ui\n{\"alt\":\"\(alt)\",\"root\":\(root)}\n```" }

    /// A reply with every component this app draws so far: layout, text, data, charts and media.
    private var reply: String {
        let layout = fence("Weekly report", #"""
        {"type":"stack","children":[
          {"type":"hero","eyebrow":"Week 51","title":"Sales are up","lead":"Three things changed this week.","tags":["EU","Retail"]},
          {"type":"stat-row","children":[
            {"type":"kpi","label":"Revenue","value":"48.2","unit":"k€","points":[30,34,41,48],"good":"up","source":"Stripe"},
            {"type":"kpi","label":"Refunds","value":"3","points":[5,3],"good":"down","tone":"good"}]},
          {"type":"row","children":[{"type":"badge","text":"New"},{"type":"status","text":"On track","tone":"good"},{"type":"status","text":"Late","tone":"bad"}]},
          {"type":"progress","label":"Quarter goal","value":72},
          {"type":"callout","tone":"warn","title":"Heads up","text":"Stock of the blue model is low."},
          {"type":"card","title":"Next","children":[{"type":"list","ordered":true,"items":["Order stock","Call the supplier"]}]},
          {"type":"tabs","children":[{"type":"tab","label":"Done","children":[{"type":"checklist","items":[{"text":"Invoices","done":true},{"text":"Payroll"}]}]},{"type":"tab","label":"Plan","children":[{"type":"text","text":"Later"}]}]},
          {"type":"accordion","children":[{"type":"panel","title":"Details","open":true,"children":[{"type":"key-value","items":[{"key":"Owner","value":"Ana"},{"key":"Due","value":"Friday"}]}]}]},
          {"type":"divider","label":"Timeline"},
          {"type":"timeline","items":[{"when":"Mon","title":"Launch","tone":"good"},{"when":"Wed","title":"Review","text":"With the team"}]},
          {"type":"steps","items":[{"title":"Draft","state":"done"},{"title":"Review","state":"current"},{"title":"Ship"}]},
          {"type":"quote","text":"Best week yet.","by":"Ana"},
          {"type":"code","text":"total = 48.2"}
        ]}
        """#)
        let data = fence("Numbers", #"""
        {"type":"grid","columns":2,"children":[
          {"type":"chart","title":"Sales","labels":["Q1","Q2","Q3"],"series":[{"label":"EU","points":[3,5,8]},{"label":"US","points":[4,4,6]}],"source":"CRM"},
          {"type":"chart","style":"bar","labels":["Mon","Tue"],"series":[{"points":[2,5]}],"source":"CRM"},
          {"type":"chart","style":"hbar","labels":["A","B"],"series":[{"points":[2,4]}],"source":"CRM"},
          {"type":"pie","donut":true,"slices":[{"label":"Ads","value":3},{"label":"Search","value":5}],"source":"GA"},
          {"type":"scatter","xLabel":"Age","yLabel":"Pay","series":[{"points":[{"x":1,"y":2},{"x":3,"y":5}]}],"source":"HR"},
          {"type":"histogram","values":[1,2,2,3,5,8],"bins":3,"source":"Log"},
          {"type":"sparkline","label":"Visits","points":[1,3,2,5],"source":"GA"},
          {"type":"gauge","label":"Load","value":62,"unit":"%","source":"Server"},
          {"type":"table","title":"Stores","columns":[{"label":"Store"},{"label":"Sales","align":"right"}],"rows":[["Kraków","12"],["Gdańsk","9"]],"source":"POS"},
          {"type":"comparison","options":["A","B"],"pick":1,"rows":[{"label":"Price","values":["10","12"]}]}
        ]}
        """#)
        let media = fence("Links", #"""
        {"type":"stack","children":[
          {"type":"link-card","url":"https://example.com/post","title":"The post","text":"What happened"},
          {"type":"file","src":"out/report.pdf"},
          {"type":"image","src":"https://example.com/a.png","alt":"A chart","caption":"Last week"},
          {"type":"button","label":"Later"}
        ]}
        """#)
        return "Here is the week.\n\n\(layout)\n\n\(data)\n\n\(media)\n\nThat's all."
    }

    func testAReplysFencesAreReadAsViewsByTheSharedValidator() throws {
        let parts = try views().split(reply: reply, done: true)
        let kinds = parts.map { p -> String in
            switch onEnum(of: p) { case .text: "text"; case .view: "view"; case .code(let c): "code \(c.refused)"; case .drawing: "drawing" }
        }
        XCTAssertEqual(kinds, ["text", "view", "view", "view", "text"])
        XCTAssertEqual(try views().split(reply: "Looking.\n\n```ui\n{\"alt\":\"R", done: false).count, 2, "a fence still being written waits")
    }

    func testWhatIsDrawnIsWorkedOutByTheSharedLayer() throws {
        guard case .view(let v) = onEnum(of: try views().split(reply: fence("K", #"{"type":"kpi","label":"Revenue","value":"12","points":[3,8],"good":"up"}"#), done: true)[0]) else { return XCTFail("a view") }
        let k = ViewDraw.shared.kpi(n: v.root)
        XCTAssertEqual(k.arrow, "▲ 5")
        XCTAssertEqual(k.good?.boolValue, true)
        XCTAssertEqual(k.spoken, "Revenue, 12, Up 5, No source")
    }

    func testEveryComponentDrawsAndAFenceWithoutACatalogStaysCode() throws {
        let catalog = try views()
        let drawn = ImageRenderer(content: MarkdownView(text: reply).environment(\.answerViews, catalog).frame(width: 390))
        XCTAssertNotNil(drawn.cgImage, "every component of this ticket draws")
        let plain = ImageRenderer(content: MarkdownView(text: reply).frame(width: 390))
        XCTAssertNotNil(plain.cgImage, "an older botdot: the fence is code")
        try shots(catalog)
    }

    func testTheCatalogIsAskedOnlyOfABotdotThatHasOne() {
        XCTAssertTrue(AnswerViewShelf.shared.shows(features: ["ui-catalog"]))
        XCTAssertFalse(AnswerViewShelf.shared.shows(features: []))
        XCTAssertFalse(AnswerViewShelf.shared.shows(features: nil))
    }

    /// With ANSWER_SHOTS set (TEST_RUNNER_ANSWER_SHOTS for xcodebuild), the reply as the simulator draws it, light and dark, to that folder.
    private func shots(_ catalog: AnswerViews) throws {
        guard let dir = ProcessInfo.processInfo.environment["ANSWER_SHOTS"] else { return }
        let parts = catalog.split(reply: reply, done: true)
        for (i, part) in parts.enumerated() {
            guard case .view = onEnum(of: part) else { continue }
            for scheme in [ColorScheme.light, .dark] {
                let page = AnswerPart(part: part).padding(16).frame(width: 390).background(Color(.systemBackground))
                    .environment(\.colorScheme, scheme)
                let r = ImageRenderer(content: page)
                r.scale = 3
                let data = try XCTUnwrap(r.uiImage?.pngData())
                try data.write(to: URL(fileURLWithPath: dir).appendingPathComponent("answer-\(i)-\(scheme == .dark ? "dark" : "light").png"))
            }
        }
    }
}
