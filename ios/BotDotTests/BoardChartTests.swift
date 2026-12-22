import XCTest
import SwiftUI
import BotdotShared
@testable import BotDot

/// The Board's and a page's chart blocks (#2472): line, area, bar, stacked and horizontal bars with several series,
/// a legend, axes and a tooltip, as Android's KitChart, from the shared BoardChart.
@MainActor
final class BoardChartTests: XCTestCase {
    private func block(_ json: String) -> Block {
        Api.companion.JSON.decodeFromString(deserializer: Block.companion.serializer(), string: json) as! Block
    }

    private let week = #""labels":["Mon","Tue","Wed","Thu","Fri"],"unit":"°C""#
    private let days = #""labels":["Mon","Tue","Wed","Thu","Fri"]"#
    private let two = #""series":[{"label":"Inside","points":[20,21.5,null,22,21]},{"label":"Outside","points":[5,7,6,4,8],"color":"warn"}]"#
    private var styles: [(String, Block)] {
        [
            ("line", block(#"{"type":"chart","text":"Temperature",\#(week),\#(two)}"#)),
            ("area", block(#"{"type":"chart","style":"area","text":"Temperature",\#(week),\#(two)}"#)),
            ("bar", block(#"{"type":"chart","style":"bar","text":"Runs",\#(days),"series":[{"label":"Done","points":[3,5,2,6,4]},{"label":"Failed","points":[1,0,2,1,0]}]}"#)),
            ("stacked", block(#"{"type":"chart","style":"stacked","text":"Runs",\#(days),"series":[{"label":"Done","points":[3,5,2,6,4]},{"label":"Failed","points":[1,0,2,1,null]}]}"#)),
            ("hbar", block(#"{"type":"chart","style":"hbar","text":"Disk","bars":[{"label":"Photos","text":"120 GB","ratio":0.6},{"label":"Mail","text":"20 GB","ratio":0.1}]}"#)),
            ("older", block(#"{"type":"chart","points":[1,3,2,5]}"#)),
            ("gaps", block(#"{"type":"chart","series":[{"label":"Up","points":[1,null,3,null,2,4]},{"label":"Down","points":[4,3,null,1,null,0]}]}"#)),
        ]
    }

    func testEveryStyleDrawsWithAndWithoutItsAxes() {
        for (name, b) in styles {
            for axes in [true, false] {
                XCTAssertNotNil(ImageRenderer(content: ChartBlock(b: b, color: .blue, axes: axes).frame(width: 340)).cgImage, name)
            }
            XCTAssertNotNil(ImageRenderer(content: ChartBlock(b: b, color: .blue, axes: true, picked: 1).frame(width: 340)).cgImage, "\(name), its tooltip")
        }
        XCTAssertNotNil(ImageRenderer(content: ChartBlock(b: block(#"{"type":"chart","points":[1]}"#), color: .blue, axes: true).frame(width: 340)).cgImage, "one point: ·")
    }

    func testTheSeriesTakeTheirOwnColourOrThePalettesInTurn() throws {
        let b = block(#"{"type":"chart",\#(two)}"#)
        XCTAssertEqual(ChartBlock(b: b, color: .gray, axes: true).colors, [.gray, .orange], "the chart's own, and a series' own by its name")
        let (mention, violet) = (ContactRow.tint("#378add"), ContactRow.tint("#8b7cf6"))
        let four = block(#"{"type":"chart","series":[{"points":[1,2]},{"points":[2,1]},{"points":[3,1]},{"points":[4,1]}]}"#)
        XCTAssertEqual(ChartBlock(b: four, color: .accentColor, axes: true).colors, [.accentColor, .green, .orange, violet], "a page's: no second blue (#2581)")
        XCTAssertEqual(ChartBlock(b: four, color: .gray, axes: true, tile: "#888780").colors, [.gray, mention, .green, .orange], "a grey tile's")
        XCTAssertEqual(Board.hex(ContactRow.tint("#1d9e75")), "#1d9e75", "a tile's colour, as the shared layer reads it")
        let older = block(#"{"type":"chart","points":[1,2],"color":"ok"}"#)
        XCTAssertEqual(ChartBlock(b: older, color: .purple, axes: true).colors, [.purple], "the block's colour is already the chart's")
    }

    func testATapPicksAPointAndTheTooltipSaysEverySeries() throws {
        let plot = try XCTUnwrap(BoardChart.shared.plot(b: styles[0].1, clock: { BoardKit.shared.clock(ms: $0.int64Value) }))
        XCTAssertEqual(plot.index(fraction: 0.5), 2)
        XCTAssertEqual(plot.tip(i: 1), "Inside 21.5 °C · Outside 7 °C")
        XCTAssertEqual(plot.tip(i: 2), "Outside 6 °C", "a gap in a line says nothing")
        XCTAssertEqual(plot.axisHi, "22 °C")
        XCTAssertEqual(plot.first, "Mon")
        XCTAssertEqual(plot.last, "Fri")
        XCTAssertTrue(ChartBlock.spoken(plot).hasPrefix("Mon: Inside 20 °C · Outside 5 °C; Tue: "))
        let bars = try XCTUnwrap(BoardChart.shared.plot(b: styles[3].1, clock: { BoardKit.shared.clock(ms: $0.int64Value) }))
        XCTAssertEqual(bars.hi, 7, "stacked: the tallest sum")
        XCTAssertEqual(bars.index(fraction: 0.99), 4)
        XCTAssertNil(BoardChart.shared.plot(b: styles[4].1, clock: { BoardKit.shared.clock(ms: $0.int64Value) }), "bars across are drawn from their bars")
    }

    /// With PARITY_SHOTS set (TEST_RUNNER_PARITY_SHOTS for xcodebuild), each style as the simulator draws it, light and dark.
    func testShots() throws {
        guard let dir = ProcessInfo.processInfo.environment["PARITY_SHOTS"] else { throw XCTSkip("no PARITY_SHOTS") }
        for (name, b) in styles {
            let view = VStack(alignment: .leading, spacing: 24) {
                ChartBlock(b: b, color: .accentColor, axes: true, picked: b.style == "hbar" ? nil : 1)
                ChartBlock(b: b, color: .accentColor, axes: false).frame(width: 170)
            }
            for scheme in [ColorScheme.light, .dark] {
                let page = view.padding().frame(width: 390, alignment: .leading).background(Color(.systemBackground)).environment(\.colorScheme, scheme)
                let r = ImageRenderer(content: page)
                r.scale = 3
                let data = try XCTUnwrap(r.uiImage?.pngData())
                try data.write(to: URL(fileURLWithPath: dir).appendingPathComponent("chart-\(name)-\(scheme == .dark ? "dark" : "light").png"))
            }
        }
    }
}
