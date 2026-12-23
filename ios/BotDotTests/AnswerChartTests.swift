import SwiftUI
import XCTest
import BotdotShared
@testable import BotDot

/// An answer's charts and histograms are drawn as the Board's (#2560, #2571), and both as the web page's and Android's
/// (test/browser/chart-gaps.cjs, ChartFillUiTest.kt): the faint area, gaps, a value alone between two, below zero.
@MainActor
final class AnswerChartTests: XCTestCase {
    /// The repository, from this file's place in it (the simulator reads the Mac's files).
    private let repo = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()

    private func node(_ json: String) throws -> ViewNode {
        let catalog = try String(contentsOf: repo.appendingPathComponent("lib/ui-catalog.json"), encoding: .utf8)
        let views = try XCTUnwrap(AnswerViews.companion.of(catalogJson: catalog, known: KotlinInt(int: AnswerViewShelf.shared.KNOWN)))
        let parts = views.split(reply: "```ui\n{\"alt\":\"A\",\"root\":\(json)}\n```", done: true)
        guard case .view(let v) = onEnum(of: parts[0]) else { throw NSError(domain: "not a view: \(json)", code: 1) }
        return v.root
    }

    private let charts: [(String, String)] = [
        ("area", #"{"type":"chart","style":"area","title":"Visits","labels":["Mon","Tue","Wed","Thu","Fri"],"series":[{"label":"Up","points":[1,3,2,5,4]},{"label":"Down","points":[4,2,3,1,2]}],"source":"Log"}"#),
        ("one", #"{"type":"chart","title":"Visits","unit":"k","labels":["Mon","Tue","Wed"],"series":[{"points":[10,20,15]}],"source":"Log"}"#),
        ("several", #"{"type":"chart","title":"Sales","labels":["Q1","Q2","Q3"],"series":[{"label":"EU","points":[3,5,8]},{"label":"US","points":[4,4,6]}],"source":"CRM"}"#),
        ("gap", #"{"type":"chart","style":"area","series":[{"points":[1,2,null,2,1]}],"source":"Log"}"#),
        ("alone", #"{"type":"chart","style":"area","series":[{"points":[0,null,1.4,null,2]}],"source":"Log"}"#),
        ("negative", #"{"type":"chart","series":[{"points":[-10,10]}],"source":"Log"}"#),
        ("bar", #"{"type":"chart","style":"bar","labels":["Mon","Tue"],"series":[{"label":"Done","points":[2,5]},{"label":"Failed","points":[1,-1]}],"source":"CRM"}"#),
        ("stacked", #"{"type":"chart","style":"stacked","labels":["Mon","Tue"],"series":[{"label":"Done","points":[2,5]},{"label":"Failed","points":[1,1]}],"source":"CRM"}"#),
        ("stacked-below", #"{"type":"chart","style":"stacked","title":"Cash","unit":"k","labels":["Mon","Fri"],"series":[{"label":"In","points":[2,5,3,0,-2]},{"label":"Out","points":[-3,1,-4,null,-1]},{"label":"Other","points":[1,0,-1,2,-3]}],"source":"CRM"}"#),
        ("bars-below", #"{"type":"chart","style":"bar","labels":["Mon","Wed"],"series":[{"points":[-2,-4,-1]}],"source":"CRM"}"#),
        ("hbar", #"{"type":"chart","style":"hbar","title":"Stores","unit":"k","labels":["Kraków","Warszawa","Gdynia"],"series":[{"points":[2,4,null]}],"source":"CRM"}"#),
        ("six", #"{"type":"chart","style":"stacked","title":"Six","labels":["Mon","Tue"],"series":[{"label":"A","points":[2,3]},{"label":"B","points":[2,2]},{"label":"C","points":[2,3]},{"label":"D","points":[2,2]},{"label":"E","points":[2,3]},{"label":"F","points":[2,2]}],"source":"CRM"}"#),
        ("histogram", #"{"type":"histogram","title":"Calls","unit":"min","values":[1,2,2,3,5,8],"bins":3,"source":"Log"}"#),
        ("missing", #"{"type":"chart","title":"Visits","series":[{"label":"EU","points":[null,null]},{"label":"US","points":[null,null]}],"source":"Log"}"#),
    ]

    private func chart(_ name: String) throws -> String { try XCTUnwrap(charts.first { $0.0 == name }).1 }

    /// A picture's pixels, [x] and [y] as fractions of it.
    private struct Pixels {
        let width: Int, height: Int, bytes: [UInt8]

        /// Drawn by the renderer, once it is: ImageRenderer hands out a picture with nothing in it when the graphics
        /// code of a chart's first drawing compiles too slowly ("image provider … timed out" in the log, as on GitHub's
        /// Mac). The background here is opaque, so a picture that is transparent all over is that one, and no other.
        @MainActor init(_ view: some View, _ scheme: ColorScheme) throws {
            let r = ImageRenderer(content: view.background(Color(.systemBackground)).environment(\.colorScheme, scheme))
            r.scale = 2
            let end = Date(timeIntervalSinceNow: 30)
            while true {
                let image = try XCTUnwrap(r.cgImage)
                let size = (image.width, image.height)
                var data = [UInt8](repeating: 0, count: size.0 * size.1 * 4)
                let context = try XCTUnwrap(CGContext(data: &data, width: size.0, height: size.1, bitsPerComponent: 8, bytesPerRow: size.0 * 4,
                                                      space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue))
                context.draw(image, in: CGRect(x: 0, y: 0, width: size.0, height: size.1))
                if stride(from: 3, to: data.count, by: 4).contains(where: { data[$0] != 0 }) {
                    (width, height, bytes) = (size.0, size.1, data)
                    return
                }
                guard Date() < end else { throw NSError(domain: "the renderer drew nothing in 30 seconds", code: 1) }
                RunLoop.current.run(until: Date(timeIntervalSinceNow: 0.2))
            }
        }

        func at(_ x: Double, _ y: Double) -> [Int] {
            let i = (Int(y * Double(height)) * width + Int(x * Double(width))) * 4
            return bytes[i..<i + 3].map(Int.init)
        }

        /// The first [rows] rows.
        func top(_ rows: Int) -> ArraySlice<UInt8> { bytes[0..<rows * width * 4] }
    }

    func testAnAnswersChartIsTheBoardsChart() throws {
        for (name, json) in charts {
            let n = try node(json)
            for scheme in [ColorScheme.light, .dark] {
                let board = try Pixels(ChartBlock(b: ViewDraw.shared.chart(n: n), color: .accentColor, axes: true).frame(width: 340), scheme)
                let answer = try Pixels(ViewChart(n: n).frame(width: 340), scheme)
                XCTAssertGreaterThan(answer.height, board.height, "\(name): the source and Data stand under it")
                XCTAssertTrue(answer.top(board.height) == board.top(board.height), "\(name), \(scheme): the same drawing")
            }
        }
    }

    private func plot(_ json: String, _ scheme: ColorScheme) throws -> Pixels {
        try Pixels(ChartBlock(b: ViewDraw.shared.chart(n: node(json)), color: Color(red: 1, green: 0, blue: 0), axes: false).frame(width: 200), scheme)
    }

    private func assertColor(_ got: [Int], _ want: [Int], _ what: String, line: UInt = #line) {
        XCTAssertTrue(zip(got, want).allSatisfy { abs($0 - $1) <= 3 }, "\(what): wanted \(want), got \(got)", line: line)
    }

    func testTheAreaTheGapsAndAValueAlone() throws {
        for scheme in [ColorScheme.light, .dark] {
            let paper = scheme == .dark ? [0, 0, 0] : [255, 255, 255]
            let red = [255, 0, 0]
            let faint = zip(red, paper).map { Int((Double($0) * 0.14 + Double($1) * 0.86).rounded()) }

            // The scale starts at the lowest value: the area reaches it, not zero.
            let one = try plot(#"{"type":"chart","series":[{"points":[10,20]}],"source":"s"}"#, scheme)
            assertColor(one.at(0.75, 0.6), faint, "\(scheme): under the line")
            assertColor(one.at(0.75, 0.95), faint, "\(scheme): just over the bottom")
            assertColor(one.at(0.25, 0.4), paper, "\(scheme): over the line")
            let below = try plot(chart("negative"), scheme)
            assertColor(below.at(0.25, 0.9), faint, "\(scheme): under a value below zero")
            assertColor(below.at(0.25, 0.6), paper, "\(scheme): between it and zero")

            let gap = try plot(chart("gap"), scheme)
            assertColor(gap.at(0.2, 0.8), faint, "\(scheme): the first stretch")
            assertColor(gap.at(0.4, 0.8), paper, "\(scheme): the gap")
            assertColor(gap.at(0.6, 0.8), paper, "\(scheme): the gap's other side")
            assertColor(gap.at(0.8, 0.8), faint, "\(scheme): the second stretch")

            let alone = try plot(chart("alone"), scheme)
            assertColor(alone.at(0.5, 0.3), red, "\(scheme): a value alone between two gaps")
            // 6 points wide (#2573), on a plot of 200 by 72.
            assertColor(alone.at(0.5, 0.3 + 2.0 / 72), red, "\(scheme): 2 points under its middle")
            assertColor(alone.at(0.5 + 2.0 / 200, 0.3), red, "\(scheme): 2 points beside it")
            assertColor(alone.at(0.5, 0.3 + 4.5 / 72), paper, "\(scheme): 4.5 points under it")
            assertColor(alone.at(0.5, 0.75), paper, "\(scheme): under it")

            let several = try plot(#"{"type":"chart","series":[{"points":[4,4]},{"points":[2,2]},{"points":[0,0]}],"source":"s"}"#, scheme)
            assertColor(several.at(0.5, 0.25), paper, "\(scheme): several lines have no area")
        }
    }

    /// #2572: from -3 to 6, so zero is two thirds down: 2 up and 3 down from it in the first band, 5 and 1 over it in the second.
    func testAStackedBarBelowZeroIsDrawnUnderIt() throws {
        for scheme in [ColorScheme.light, .dark] {
            let paper = scheme == .dark ? [0, 0, 0] : [255, 255, 255]
            let b = Api.companion.JSON.decodeFromString(deserializer: Block.companion.serializer(), string: ##"{"type":"chart","style":"stacked","series":[{"points":[2,5]},{"points":[-3,1],"color":"#0000ff"}]}"##) as! Block
            let p = try Pixels(ChartBlock(b: b, color: Color(red: 1, green: 0, blue: 0), axes: false).frame(width: 200), scheme)
            assertColor(p.at(0.25, 0.3), paper, "\(scheme): over the first bar")
            assertColor(p.at(0.25, 0.6), [255, 0, 0], "\(scheme): its value over zero")
            assertColor(p.at(0.25, 0.8), [0, 0, 255], "\(scheme): its value below zero")
            assertColor(p.at(0.25, 0.97), [0, 0, 255], "\(scheme): down to the bottom")
            assertColor(p.at(0.75, 0.05), [0, 0, 255], "\(scheme): the second bar's top")
            assertColor(p.at(0.75, 0.4), [255, 0, 0], "\(scheme): under it")
            assertColor(p.at(0.75, 0.8), paper, "\(scheme): nothing below zero")
            // The line at zero, in the space between the two bars: some row there is neither the paper nor a gridline's faint grey.
            let zero = stride(from: 0.65, through: 0.685, by: 0.005).map { p.at(0.5, $0) }
            XCTAssertTrue(zero.contains { abs($0[0] - paper[0]) > 60 }, "\(scheme): the line at zero, \(zero)")
        }
    }

    /// #2581: on a page, two stacked series without colours are two colours, the first 3 of 4 high and the second over it.
    func testTwoSeriesWithoutColoursAreToldApartOnAPage() throws {
        let b = Api.companion.JSON.decodeFromString(deserializer: Block.companion.serializer(), string: #"{"type":"chart","style":"stacked","series":[{"points":[3,3]},{"points":[1,1]}]}"#) as! Block
        for scheme in [ColorScheme.light, .dark] {
            let p = try Pixels(PageBlockView(b: b).frame(width: 340), scheme)
            // Down the middle of the first bar: blue is the strongest under, green over it.
            let column = stride(from: 0.02, to: 0.98, by: 0.01).map { p.at(0.35, $0) }.filter { ($0.max()! - $0.min()!) > 60 }
            let first = try XCTUnwrap(column.first), last = try XCTUnwrap(column.last)
            XCTAssertEqual(first.firstIndex(of: first.max()!), 1, "\(scheme): the second series is green, \(first)")
            XCTAssertEqual(last.firstIndex(of: last.max()!), 2, "\(scheme): the first is blue, \(last)")
        }
    }

    /// #2581: a tile in a bot's green, which is close to ok: its three series are the green, the mention blue and warn, a quarter, a quarter and a half high.
    func testATilesChartDoesNotTakeItsColourTwice() throws {
        let b = Api.companion.JSON.decodeFromString(deserializer: Block.companion.serializer(), string: #"{"type":"chart","style":"stacked","series":[{"points":[2]},{"points":[2]},{"points":[4]}]}"#) as! Block
        let model = BoardModel(home: HomeStore(api: unreachableApi()))
        defer { model.stop() }
        for scheme in [ColorScheme.light, .dark] {
            let p = try Pixels(BlockView(b: b, color: ContactRow.tint("#1d9e75"), where: "face", key: "t", model: model).frame(width: 200), scheme)
            assertColor(p.at(0.5, 0.9), [0x1d, 0x9e, 0x75], "\(scheme): the first, the tile's")
            assertColor(p.at(0.5, 0.65), [0x37, 0x8a, 0xdd], "\(scheme): the second")
            let third = p.at(0.5, 0.2)
            XCTAssertTrue(third[0] > third[1] && third[1] > third[2], "\(scheme): the third is orange, not green, \(third)")
        }
    }

    /// #2592: the series and slices take the web page's colours in turn (chart-cases.json, `answerColors`), and no two look alike.
    func testTheSixColoursOfTheSeriesAreTheSharedOnesAndToldApart() throws {
        let data = try Data(contentsOf: repo.appendingPathComponent("test/fixtures/chart-cases.json"))
        let names = try XCTUnwrap((JSONSerialization.jsonObject(with: data) as? [String: Any])?["answerColors"] as? [String])
        XCTAssertEqual(names.count, 6)
        XCTAssertEqual((0..<6).map { ViewDraw.shared.seriesColor(i: $0) ?? "mention" }, names)
        // The web page's --mention-text: its light value first, then the dark theme's.
        let css = try String(contentsOf: repo.appendingPathComponent("public/style.css"), encoding: .utf8)
        let blues = css.matches(of: /--mention-text: #([0-9a-f]{6});/).map { m in stride(from: 16, through: 0, by: -8).map { (Int(m.1, radix: 16)! >> $0) & 0xff } }
        XCTAssertGreaterThanOrEqual(blues.count, 2)
        for scheme in [ColorScheme.light, .dark] {
            let six = try (0..<6).map { i in try Pixels(seriesColor(i).frame(width: 4, height: 4), scheme).at(0.5, 0.5) }
            let named = try names.map { n in try Pixels(Board.tint(n == "mention" ? nil : n, .accentColor).frame(width: 4, height: 4), scheme).at(0.5, 0.5) }
            XCTAssertEqual(six, named, "\(scheme): each the colour of its name")
            let seventh = try Pixels(seriesColor(6).frame(width: 4, height: 4), scheme).at(0.5, 0.5)
            XCTAssertEqual(seventh, try Pixels(Color.accentColor.opacity(0.6).frame(width: 4, height: 4), scheme).at(0.5, 0.5), "\(scheme): the seventh is the first, fainter")
            XCTAssertGreaterThan(apart(seventh, six[0]), 11, "\(scheme): and told apart from it")
            assertColor(six[3], blues[scheme == .dark ? 1 : 0], "\(scheme): the fourth, the web page's")
            for i in 0..<6 {
                for j in 0..<i { XCTAssertGreaterThan(apart(six[i], six[j]), 11, "\(scheme): \(names[j]) and \(names[i]), \(six[j]) \(six[i])") }
            }
        }
    }

    /// How far apart two colours look: 100 times their distance in OKLab, as test/chart-plot.test.js measures it.
    private func apart(_ a: [Int], _ b: [Int]) -> Double {
        func lab(_ c: [Int]) -> [Double] {
            let v = c.map { Double($0) / 255 }.map { $0 <= 0.04045 ? $0 / 12.92 : pow(($0 + 0.055) / 1.055, 2.4) }
            let l = cbrt(0.4122214708 * v[0] + 0.5363325363 * v[1] + 0.0514459929 * v[2])
            let m = cbrt(0.2119034982 * v[0] + 0.6806995451 * v[1] + 0.1073969566 * v[2])
            let s = cbrt(0.0883024619 * v[0] + 0.2817188376 * v[1] + 0.6299787005 * v[2])
            return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s]
        }
        return 100 * zip(lab(a), lab(b)).map { ($0 - $1) * ($0 - $1) }.reduce(0, +).squareRoot()
    }

    /// With ANSWER_SHOTS set (TEST_RUNNER_ANSWER_SHOTS for xcodebuild), the charts as the simulator draws them in an answer, light and dark, to that folder.
    func testShots() throws {
        guard let dir = ProcessInfo.processInfo.environment["ANSWER_SHOTS"] else { throw XCTSkip("no ANSWER_SHOTS") }
        let pie = #"{"type":"pie","title":"Eight","slices":[\#((1...8).map { #"{"label":"S\#($0)","value":2}"# }.joined(separator: ","))],"source":"CRM"}"#
        let nodes = try (charts + [("pie", pie)]).map { ($0.0, try node($0.1)) }
        for scheme in [ColorScheme.light, .dark] {
            let page = LazyVGrid(columns: [GridItem(), GridItem()], spacing: 24) { ForEach(nodes, id: \.0) { ViewChart(n: $0.1) } }
                .padding().frame(width: 780).background(Color(.systemBackground)).environment(\.colorScheme, scheme)
            let r = ImageRenderer(content: page)
            r.scale = 2
            let data = try XCTUnwrap(r.uiImage?.pngData())
            try data.write(to: URL(fileURLWithPath: dir).appendingPathComponent("answer-charts-\(scheme == .dark ? "dark" : "light").png"))
        }
    }
}
