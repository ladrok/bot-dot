import SwiftUI
import XCTest
import BotdotShared
@testable import BotDot

/// The gaps of the parity re-audit (#2436): Add on the Board, a tile's chat block, Home's Needs you rows as Android's
/// (the action button, the project's square, three rows and "{n} more"), a team lead's latest report, and the iPad Home
/// page's tiles, each its own tap. What each
/// says is the shared layer's; these check that the iPhone draws it.
@MainActor
final class BoardHomeGapsTests: XCTestCase {
    private func bot(_ json: String) -> Bot { Api.companion.JSON.decodeFromString(deserializer: Bot.companion.serializer(), string: json) as! Bot }
    private func block(_ json: String) -> Block { Api.companion.JSON.decodeFromString(deserializer: Block.companion.serializer(), string: json) as! Block }

    private func waiting(_ text: String, bot: String? = nil, color: String? = nil, permission: String? = nil, act: String? = nil, label: String? = nil) -> Waiting {
        Waiting(color: color, text: text, outfit: nil, bot: bot, permission: permission, group: nil, act: act, actLabel: label, chief: false, question: nil)
    }

    private var rows: [Waiting] {
        [waiting("Scout wants to run a command", bot: "b1", color: "#1d9e75", permission: "p1"),
         waiting("Gmail is signed out", bot: "b2", color: "#d4537e", act: "a1", label: "Connect"),
         waiting("Coder: approve the deploy job", bot: "b3", color: "#7f77dd"),
         waiting("Bitwarden is locked"), waiting("Writer: a new tile")]
    }

    private func needs(_ all: [Waiting]) -> BotDot.NeedsYou {
        let more = NeedsRows.shared.more(waiting: all)
        return BotDot.NeedsYou(waiting: NeedsRows.shared.shown(waiting: all), figure: HomeModel.bundledFigure,
                        rows: BotDot.NeedsYou.Rows(more: more, act: { w in w.act.map { NeedsRows.Act(id: $0, label: w.actLabel ?? "", enabled: true) } }, onAct: { _ in },
                                            project: { $0.bot == "b2" ? Spaces.Space(id: "c1", name: "Launch", color: "#378add", asks: 0) : nil },
                                            onChat: { _ in }))
    }

    private var report: LatestReport {
        LatestReport(text: "Three calls booked for Monday; the pricing page is live.", time: "09:30",
                     bot: bot(##"{"id":"b1","name":"Scout","color":"#1d9e75"}"##))
    }

    private var chat: some View {
        ChatBlock(b: block(##"{"type":"chat"}"##), bot: bot(##"{"id":"b1","name":"Scout","color":"#1d9e75"}"##)).environment(\.tileFigure, HomeModel.bundledFigure)
    }

    /// The iPad Home page's tiles (ADR 283): each its own button, a waiting one faded with its line.
    private var homeTiles: some View {
        let d = Api.companion.JSON.decodeFromString(deserializer: Dashboard.companion.serializer(), string: ##"""
        {"tiles":[{"id":"t1","kind":"switch","title":"Lamp","look":{"dot":{"filled":true,"big":true},"tap":"toggle"}},
          {"id":"t2","kind":"button","title":"Doorbell","look":{"tap":"act"}},
          {"id":"t3","kind":"value","title":"Temperature","look":{"face":[{"type":"value","text":"21.5"}]}}],
         "pending":[{"id":"t2","kind":"button","title":"Doorbell"}]}
        """##) as! Dashboard
        let state = HomeState(bots: [], groups: [], recent: [], dashboard: d, version: nil, waiting: [], lines: [:], error: nil, signInNeeded: false,
                              chiefName: "", chiefUnread: 0, chiefBusy: false, folded: [], projects: [], turnLines: [:], catchUpLine: nil,
                              kept: CatchUp.Kept(front: nil, on: false, done: ""), waitingOnly: false, cards: nil)
        return BoardCards(tiles: d.tiles, width: 340, taps: BoardCards.Taps(tap: { _ in }, state: state))
    }

    func testTheyDraw() {
        XCTAssertNotNil(ImageRenderer(content: homeTiles.frame(width: 360)).cgImage)
        XCTAssertNotNil(ImageRenderer(content: needs(rows).frame(width: 360)).cgImage)
        XCTAssertNotNil(ImageRenderer(content: BoardEmpty(onAdd: {}).frame(width: 360)).cgImage)
        XCTAssertNotNil(ImageRenderer(content: chat.frame(width: 200)).cgImage)
        XCTAssertNotNil(ImageRenderer(content: TeamReportRow(report: report, figure: HomeModel.bundledFigure).frame(width: 360)).cgImage)
        XCTAssertEqual(NeedsRows.shared.more(waiting: rows), "2 more")
    }

    /// With PARITY_SHOTS set (TEST_RUNNER_PARITY_SHOTS for xcodebuild), each of them as the simulator draws it, light and dark.
    func testShots() throws {
        guard let dir = ProcessInfo.processInfo.environment["PARITY_SHOTS"] else { throw XCTSkip("no PARITY_SHOTS") }
        let parts: [(String, AnyView)] = [
            ("home-needs", AnyView(needs(rows))),
            ("board-empty", AnyView(BoardEmpty(onAdd: {}))),
            ("board-chat", AnyView(VStack(alignment: .leading, spacing: 8) {
                Text("Inbox").font(.subheadline.weight(.semibold))
                Text("3 unread, 1 from the bank").font(.subheadline)
                chat
            }.padding(12).frame(width: 220, alignment: .leading).background(Color(.secondarySystemBackground), in: .rect(cornerRadius: 12)))),
            ("team-report", AnyView(TeamReportRow(report: report, figure: HomeModel.bundledFigure))),
            ("ipad-home-tiles", AnyView(homeTiles)),
        ]
        for (name, view) in parts {
            for scheme in [ColorScheme.light, .dark] {
                let page = view.padding().frame(width: 390, alignment: .leading).background(Color(.systemBackground)).environment(\.colorScheme, scheme)
                let r = ImageRenderer(content: page)
                r.scale = 3
                let data = try XCTUnwrap(r.uiImage?.pngData())
                try data.write(to: URL(fileURLWithPath: dir).appendingPathComponent("\(name)-\(scheme == .dark ? "dark" : "light").png"))
            }
        }
    }
}
