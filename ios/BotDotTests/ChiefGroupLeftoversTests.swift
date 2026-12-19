import SwiftUI
import XCTest
import BotdotShared
@testable import BotDot

/// The Chief's and a group's leftovers of the parity audit (#2410): a new version's note as its card, the empty Chief
/// chat with its own jobs, a Stop on each member's line where several work, and the "Asked" fold. What each says is the
/// shared layer's; these check that the iPhone draws it.
@MainActor
final class ChiefGroupLeftoversTests: XCTestCase {
    private let note = #"""
    {"role":"chief","text":"A new version of botdot is ready","at":"2026-12-18T09:00:00Z",
     "versionUpdate":{"head":"A new version of botdot is ready","version":"1.4.0","body":"Your account moves to it tonight at 3:00.",
       "heading":"What's new","notes":[{"title":"Groups hand the work on"},{"title":"The Chief's own jobs"}],"cardId":"abcd1234"}}
    """#

    private func versionCard() throws -> VersionUpdateCard {
        let m = Api.companion.JSON.decodeFromString(deserializer: ChiefMessage.companion.serializer(), string: note) as! ChiefMessage
        return try XCTUnwrap(m.versionUpdate)
    }

    private func line(_ version: VersionUpdateCard, opens: Bool) -> ChiefLine {
        ChiefLine(index: 0, role: "chief", text: "A new version of botdot is ready", error: nil, files: [], from: nil, team: nil, teamColor: nil,
                  project: nil, rates: false, rating: nil, pending: false, time: "09:00", suggests: false, declined: false, questions: [], choices: [],
                  questionsOf: nil, chips: [], mail: nil, pages: [], about: nil, steered: [], prepared: nil, facts: nil, quickAnswers: [], yes: -1,
                  canDismiss: false, dismissed: false, cards: [], update: nil, updateKey: "", version: version, versionOpens: opens, plan: nil, document: nil)
    }

    private var ways: ProjectUpdateWays {
        ProjectUpdateWays(bots: [], groups: [], cards: [:], figure: nil, open: { _ in }, project: { _ in })
    }

    private var turns: [GroupTurnView] {
        [GroupTurnView(runId: "r5", botId: "b1", bot: nil, name: "Coder", color: "#7f77dd", line: "Coder · Running the tests…", held: false, stops: true, stopLabel: "Stop Coder"),
         GroupTurnView(runId: "r6", botId: "b2", bot: nil, name: "Reviewer", color: "#d4537e", line: "Reviewer · Reading the diff…", held: false, stops: true, stopLabel: "Stop Reviewer")]
    }

    private var asked: [GroupAskedView] {
        [GroupAskedView(key: "b9|1", who: ChatWho(id: "b9", name: "Mail Steward", color: "#1d9e75", outfit: nil, chief: false, head: true),
                        text: "Did the **invoice** from Acme come?", reply: "Yes, this morning: 1,240 EUR, due on 2 January.",
                        peek: "Yes, this morning: 1,240 EUR, due on 2 January."),
         GroupAskedView(key: "b8|1", who: ChatWho(id: "b8", name: "Calendar", color: "#ba7517", outfit: nil, chief: false, head: true),
                        text: "Is Friday free?", reply: nil, peek: "Is Friday free?")]
    }

    private func reply(asked: [GroupAskedView]) throws -> GroupReplyView {
        let page = GroupChatPage.companion.of(answer: """
        {"items":[{"type":"reply","id":"r1","at":"2026-12-18T09:01:00Z","run":{"id":"r1","botId":"b1","status":"success","result":"Paid it.","startedAt":"2026-12-18T09:00:00Z"}}],"more":false}
        """)
        let r = try XCTUnwrap(page.items.first as? GroupItemReply)
        return GroupReplyView(id: r.id, run: r.run, bot: nil, name: "Coder", color: "#7f77dd", figureState: "idle", reply: "Paid it.", ended: nil, problem: false,
                              files: [], choices: [], yes: -1, canDismiss: false, dismissed: false, questions: [], questionChoices: [], questionsOf: nil,
                              noTurn: [], opens: nil, steps: nil, footer: "09:01", asked: asked, plan: nil, screenshots: false, document: false, paths: false)
    }

    func testANewVersionsNoteIsItsCardWithOpenCardWhileItsCardWaits() throws {
        let card = try versionCard()
        XCTAssertEqual(card.cardId, "abcd1234")
        func height(_ opens: Bool) throws -> Int {
            let r = ImageRenderer(content: ChiefRow(line: line(card, opens: opens), onRate: { _ in }).environment(\.projectUpdateWays, ways).frame(width: 360))
            return try XCTUnwrap(r.cgImage).height
        }
        XCTAssertGreaterThan(try height(true), try height(false), "Open card stands under it while its card waits, and only then")
    }

    func testTheEmptyChiefChatDrawsItsOwnJobs() {
        let empty = EmptyChatView(name: "Chief of Staff", color: ChiefColorKt.CHIEF_COLOR, state: "idle", outfit: FigureDef.companion.CHIEF,
                                  jobs: [JobChip(id: "j1", name: "Morning brief")], onJob: { _ in }) { Text("box") }
            .environment(\.chatFigure, HomeModel.bundledFigure)
        XCTAssertNotNil(ImageRenderer(content: empty.frame(width: 360, height: 640)).cgImage)
    }

    func testEachMembersLineHasItsStopAndAnAskedFoldOpens() throws {
        let lines = VStack { ForEach(Array(turns.enumerated()), id: \.offset) { i, t in TurnLine(turn: t, stopsAll: i == 1, onStop: {}, onStopAll: {}) } }
        XCTAssertNotNil(ImageRenderer(content: lines.frame(width: 360)).cgImage)
        let figure = HomeModel.bundledFigure
        let shut = try XCTUnwrap(ImageRenderer(content: AskedFold(asked: asked[0], figure: figure).frame(width: 320)).cgImage)
        let open = try XCTUnwrap(ImageRenderer(content: AskedFold(asked: asked[0], figure: figure, startOpen: true).frame(width: 320)).cgImage)
        XCTAssertGreaterThan(open.height, shut.height, "open, the question and the answer show")
        XCTAssertNotNil(ImageRenderer(content: GroupReplyRow(view: try reply(asked: asked), figure: figure, onAnswer: { _ in }).frame(width: 320)).cgImage)
    }

    /// With PARITY_SHOTS set (TEST_RUNNER_PARITY_SHOTS for xcodebuild), each of them as the simulator draws it, light and dark.
    func testShots() throws {
        guard let dir = ProcessInfo.processInfo.environment["PARITY_SHOTS"] else { throw XCTSkip("no PARITY_SHOTS") }
        let figure = HomeModel.bundledFigure
        let card = try versionCard()
        let group = try reply(asked: asked)
        let parts: [(String, AnyView)] = [
            ("chief-version", AnyView(ChiefRow(line: line(card, opens: true), onRate: { _ in }).environment(\.projectUpdateWays, ways))),
            ("chief-empty", AnyView(EmptyChatView(name: "Chief of Staff", color: ChiefColorKt.CHIEF_COLOR, state: "idle", outfit: FigureDef.companion.CHIEF,
                                                  jobs: [JobChip(id: "j1", name: "Morning brief"), JobChip(id: "j2", name: "Weekly review")], onJob: { _ in }) {
                Text("Message the Chief…").foregroundStyle(.secondary).frame(maxWidth: .infinity, minHeight: 44)
                    .background(Color(.secondarySystemBackground), in: .capsule).padding()
            }.environment(\.chatFigure, figure).frame(height: 420))),
            ("group-stop-asked", AnyView(VStack(alignment: .leading, spacing: 14) {
                GroupReplyRow(view: group, figure: figure, onAnswer: { _ in })
                AskedFold(asked: asked[0], figure: figure, startOpen: true).padding(.leading, 36)
                ForEach(Array(turns.enumerated()), id: \.offset) { i, t in TurnLine(turn: t, stopsAll: i == 1, onStop: {}, onStopAll: {}) }
            })),
        ]
        for (name, view) in parts {
            for scheme in [ColorScheme.light, .dark] {
                let page = view.padding().frame(width: 390).background(Color(.systemBackground)).environment(\.colorScheme, scheme)
                let r = ImageRenderer(content: page)
                r.scale = 3
                let data = try XCTUnwrap(r.uiImage?.pngData())
                try data.write(to: URL(fileURLWithPath: dir).appendingPathComponent("\(name)-\(scheme == .dark ? "dark" : "light").png"))
            }
        }
    }
}
