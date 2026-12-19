import SwiftUI
import XCTest
import BotdotShared
@testable import BotDot

/// The iPhone draws its bots from the definition every app draws from (lib/figure.json, ADR 003), and takes the
/// definitions every renderer must take alike (test/fixtures/figure-cases.json) as the web page and Android do.
@MainActor
final class FigureTests: XCTestCase {
    /// The repository, from this file's place in it (the simulator reads the Mac's files).
    private let repo = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()

    private func text(_ path: String) throws -> String {
        try String(contentsOf: repo.appendingPathComponent(path), encoding: .utf8)
    }

    func testTheAppCarriesTheDefinitionAndDrawsFromIt() throws {
        let bundled = try XCTUnwrap(HomeModel.bundledFigure, "lib/figure.json is in the app")
        XCTAssertEqual(bundled.box.first?.floatValue, Figures.shared.parse(text: try text("lib/figure.json"))?.box.first?.floatValue)
        for state in ["idle", "working", "waiting", "needs_you", "failed", "paused"] {
            XCTAssertTrue(painted(FigurePaint.shared.figure(def: bundled, color: "#1d9e75", state: state, outfit: nil, dark: true)), state)
        }
        XCTAssertTrue(painted(FigurePaint.shared.small(def: bundled, color: nil, outfit: FigureDef.companion.CHIEF, dark: true)), "the Chief's small mark")
    }

    func testTheDefinitionsEveryAppMustTakeAlikeAreTakenSoHere() throws {
        let definition = try text("lib/figure.json")
        let table = try text("test/fixtures/figure-cases.json")
        let cases = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(table.utf8)) as? [String: Any])["cases"] as? [[String: Any]]
        let states = rawStates(table)
        XCTAssertEqual(cases?.count, states.count)
        XCTAssertGreaterThanOrEqual(states.count, 15)
        for (c, raw) in zip(cases ?? [], states) {
            let what = c["what"] as? String ?? "?"
            // The state as the table writes it (0.0, 1e0 and -0 reach the app as they stand), as one more state.
            let top = "\n  \"states\": {" // the definition's own states, not the tile's
            let changed = definition.replacingOccurrences(of: top, with: top + " \"extra\": \(raw),", options: [], range: definition.range(of: top))
            let read = Figures.shared.parse(text: changed)
            guard c["accepted"] as? Bool == true else {
                XCTAssertNil(read, what)
                continue
            }
            let def = try XCTUnwrap(read, what)
            XCTAssertEqual(def.stateName(state: "extra"), "extra", what)
            XCTAssertEqual(def.nextMove(state: "extra", seconds: 0) != nil, c["moves"] as? Bool, what)
            XCTAssertTrue(painted(FigurePaint.shared.figure(def: def, color: "#378add", state: "extra", outfit: nil, dark: true)), what)
        }
    }

    /// The definition without its tile: the head, as a server from before the tile sends it.
    private func headDefinition() throws -> FigureDef {
        var full = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(try text("lib/figure.json").utf8)) as? [String: Any])
        full.removeValue(forKey: "tile")
        let raw = String(decoding: try JSONSerialization.data(withJSONObject: full), as: UTF8.self)
        return try XCTUnwrap(Figures.shared.parse(text: raw))
    }

    /// The places a drawing moves its layers to, as (a, b, c, d, e, f) each.
    private func pushes(_ d: FigurePaint.Drawing) -> [[Float]] {
        d.ops.compactMap { op in
            if case .push(let m) = onEnum(of: op) { return [m.a, m.b, m.c, m.d, m.e, m.f] }
            return nil
        }
    }

    func testAHeadBlinksWithTheClockAndHoldsStillWithReduceMotion() throws {
        let head = try headDefinition()
        let next = try XCTUnwrap(head.nextMove(state: "idle", seconds: 0), "an idle head blinks")
        let t = (next.first?.doubleValue ?? 0) + (next.second?.doubleValue ?? 0) / 2 // part of the way through a blink
        let still = FigurePaint.shared.figure(def: head, color: "#1d9e75", state: "idle", outfit: nil, dark: true)
        let blinking = BotFigureView.drawing(def: head, color: "#1d9e75", state: "idle", outfit: nil, dark: true, seconds: t, change: nil, still: false)
        XCTAssertNotEqual(pushes(blinking), pushes(still), "mid-blink the layers are not where they rest")
        let calm = BotFigureView.drawing(def: head, color: "#1d9e75", state: "idle", outfit: nil, dark: true, seconds: t, change: nil, still: true)
        XCTAssertEqual(pushes(calm), pushes(still), "Reduce Motion: the still pose")
        XCTAssertTrue(FigurePaint.shared.moves(def: head, state: "working"), "a working face moves")
        XCTAssertFalse(FigurePaint.shared.moves(def: head, state: "paused"), "a paused head asks for no frames")
        XCTAssertTrue(painted(blinking))
    }

    func testATileMovesOnceWhenItsStateChangesAndOnlyFadesWithReduceMotion() throws {
        let def = try XCTUnwrap(HomeModel.bundledFigure)
        XCTAssertFalse(FigurePaint.shared.moves(def: def, state: "working"), "lib/figure.json gives working no ring: the tile stands still")
        let change = BotFigureView.Change(from: "idle", at: 100)
        func strokes(_ d: FigurePaint.Drawing) -> Int {
            d.ops.filter { op in if case .circle(let c) = onEnum(of: op) { return c.stroke != nil }; return false }.count
        }
        let needs = BotFigureView.drawing(def: def, color: "#1d9e75", state: "needs_you", outfit: nil, dark: true, seconds: 100.5, change: change, still: false)
        XCTAssertEqual(strokes(needs), 1, "needs you sends one pulse out of its dot")
        let calm = BotFigureView.drawing(def: def, color: "#1d9e75", state: "needs_you", outfit: nil, dark: true, seconds: 100.5, change: change, still: true)
        XCTAssertEqual(strokes(calm), 0, "Reduce Motion: no pulse")
        let over = BotFigureView.drawing(def: def, color: "#1d9e75", state: "needs_you", outfit: nil, dark: true, seconds: 100 + FigurePaint.shared.changeSeconds(def: def), change: change, still: false)
        XCTAssertEqual(over.ops.count, FigurePaint.shared.figure(def: def, color: "#1d9e75", state: "needs_you", outfit: nil, dark: true).ops.count, "after the move, drawn as it stands")
        let done = BotFigureView.drawing(def: def, color: "#1d9e75", state: "idle", outfit: nil, dark: true, seconds: 100.6,
                                         change: BotFigureView.Change(from: "working", at: 100), still: false)
        XCTAssertTrue(done.ops.contains { op in if case .shape(let s) = onEnum(of: op) { return s.trim > 0 && s.stroke != nil }; return false }, "a run that ended well draws its check")
        XCTAssertTrue(painted(needs))
        XCTAssertTrue(painted(done))
    }

    func testWhatHasFadedAwayPaintsNothing() {
        func circle(alpha: Float) -> FigurePaint.Drawing {
            FigurePaint.Drawing(view: [0, 0, 24, 24].map { KotlinFloat(value: $0) }, opacity: 1,
                                ops: [FigurePaintOpCircle(x: 12, y: 12, r: 10, color: 0xffffff, stroke: nil, cut: false, alpha: alpha)])
        }
        XCTAssertTrue(painted(circle(alpha: 1)))
        XCTAssertFalse(painted(circle(alpha: 0)))
    }

    /// Each case's "state" as it is written in the table, by the braces that hold it.
    private func rawStates(_ table: String) -> [String] {
        var out: [String] = []
        var rest = table[...]
        while let key = rest.range(of: "\"state\": ") {
            var depth = 0
            var end = key.upperBound
            for i in rest[key.upperBound...].indices {
                if rest[i] == "{" { depth += 1 }
                if rest[i] == "}" { depth -= 1; if depth == 0 { end = rest.index(after: i); break } }
            }
            out.append(String(rest[key.upperBound..<end]))
            rest = rest[end...]
        }
        return out
    }

    /// Whether painting [drawing] leaves something on a transparent canvas.
    private func painted(_ drawing: FigurePaint.Drawing) -> Bool {
        let renderer = ImageRenderer(content: FigureView(drawing: drawing).frame(width: 44, height: 44))
        renderer.scale = 1
        guard let image = renderer.cgImage, let data = image.dataProvider?.data, let bytes = CFDataGetBytePtr(data) else { return false }
        let alpha = image.alphaInfo
        let alphaFirst = alpha == .premultipliedFirst || alpha == .first || alpha == .noneSkipFirst
        for i in stride(from: 0, to: CFDataGetLength(data), by: 4) where bytes[i + (alphaFirst ? 0 : 3)] > 0 {
            return true
        }
        return false
    }
}
