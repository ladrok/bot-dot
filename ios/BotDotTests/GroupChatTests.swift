import SwiftUI
import XCTest
import BotdotShared
@testable import BotDot

/// A group's chat on the iPhone: its words are the shared layer's, as on Android, and a member's reply is drawn under
/// its name with its answer buttons, a tapped answer with its question above it.
@MainActor
final class GroupChatTests: XCTestCase {
    func testAMembersLineAndWhoIsNamedAreTheSharedLayersWords() {
        XCTAssertEqual(GroupChat.companion.workingWords(name: "Coder", line: nil, opening: "Running the tests"), "Coder · Running the tests…")
        XCTAssertEqual(GroupChat.companion.workingWords(name: "Coder", line: nil, opening: nil), "Coder · Working…")
        XCTAssertEqual(GroupChat.companion.namesList(names: ["Coder", "Reviewer", "Writer"]), "Coder, Reviewer and Writer")
    }

    func testAReplyAndATappedAnswerAreDrawn() throws {
        let page = GroupChatPage.companion.of(answer: """
        {"items":[
          {"type":"reply","id":"r1","at":"2026-11-14T09:01:00Z","run":{"id":"r1","botId":"b1","status":"success","result":"Ship it **now** or wait?","choices":["Now","Wait"],"yes":0,"startedAt":"2026-11-14T09:01:00Z"}},
          {"type":"message","id":"m2","text":"Now","at":"2026-11-14T09:03:00Z","question":{"runId":"r1","botId":"b1","botName":"Coder","text":"Ship it now or wait?"}}
        ],"more":false}
        """)
        XCTAssertEqual(page.items.count, 2)
        let reply = try XCTUnwrap(page.items[0] as? GroupItemReply)
        let message = try XCTUnwrap(page.items[1] as? GroupItemMessage)
        XCTAssertEqual(message.message.question?.text, "Ship it now or wait?")

        let view = GroupReplyView(id: reply.id, run: reply.run, bot: nil, name: "Coder", color: "#7f77dd", figureState: "idle", reply: reply.run.result, ended: nil, problem: false,
                                  files: [], choices: reply.run.choices ?? [], yes: 0, canDismiss: true, dismissed: false,
                                  questions: ["When?", "Where?"], questionChoices: [["Mon", "Tue"], []], questionsOf: reply.run.id, noTurn: [], opens: nil, steps: nil, footer: "", asked: [], plan: nil, screenshots: false, document: false, paths: false, learned: ["🧠 Remembered: the deploy is on Fridays"])
        let figure = HomeModel.bundledFigure
        let drawn = ImageRenderer(content: GroupReplyRow(view: view, figure: figure, onAnswer: { _ in }).frame(width: 320))
        XCTAssertNotNil(drawn.cgImage, "a reply under its name, with its answer buttons, its questions and what it learned, draws")
        // The small × after the answers, put away, and Undo: both draw, and the shared layer reads the flag.
        let away = GroupReplyView(id: reply.id, run: reply.run, bot: nil, name: "Coder", color: "#7f77dd", figureState: "idle", reply: reply.run.result, ended: nil, problem: false,
                                  files: [], choices: reply.run.choices ?? [], yes: 0, canDismiss: true, dismissed: true,
                                  questions: [], questionChoices: [], questionsOf: nil, noTurn: [], opens: nil, steps: nil, footer: "", asked: [], plan: nil, screenshots: false, document: false, paths: false, learned: [])
        XCTAssertNotNil(ImageRenderer(content: GroupReplyRow(view: away, figure: HomeModel.bundledFigure, onAnswer: { _ in }).frame(width: 320)).cgImage, "a reply whose answers were put away draws")
        XCTAssertNotNil(ImageRenderer(content: AnswersHidden {}.frame(width: 320)).cgImage, "Answers hidden · Undo draws")
        XCTAssertNotNil(ImageRenderer(content: Choices(choices: ["Yes", "No"], yes: 0, color: "#7f77dd", canDismiss: true, onAnswer: { _ in true }).frame(width: 320)).cgImage, "answers with the × after them draw")
        XCTAssertTrue(QuickAnswers.shared.away(put: [:], key: "r1", flag: true))

        let asked = GroupMessageView(message: message.message, question: message.message.question, questionColor: "#7f77dd", questionBot: nil,
                                     byName: nil, byColor: nil, byBot: nil, byOutfit: nil, waits: "", silent: "", noTurn: [])
        let answer = ImageRenderer(content: GroupMessageRow(view: asked, figure: figure, onQuestion: { _ in }).frame(width: 320))
        XCTAssertNotNil(answer.cgImage, "a tapped answer with its question above it draws")
    }

    /// The catch-up of #2344: a member's name that opens its chat, its step line and footer, the faint lines under a
    /// reply and under the owner's message, "@all" marked in the bubble and the box, and the rules behind them shared.
    func testTheNameStepsFooterAndFaintLinesDraw() throws {
        let page = GroupChatPage.companion.of(answer: """
        {"items":[
          {"type":"reply","id":"r1","at":"2026-11-14T09:01:00Z","run":{"id":"r1","botId":"b1","status":"success","result":"Reviewed.","startedAt":"2026-11-14T09:00:00Z","endedAt":"2026-11-14T09:07:37Z","steps":{"count":4,"rows":[{"at":"2026-11-14T09:01:00Z","text":"Read the diff"}]}}},
          {"type":"message","id":"m1","text":"@all ship it","at":"2026-11-14T09:08:00Z"}
        ],"more":false}
        """)
        let reply = try XCTUnwrap(page.items[0] as? GroupItemReply)
        let footer = GroupChat.companion.replyFooter(r: reply.run, stepLine: false)
        XCTAssertTrue(footer.hasSuffix(" · 7m 37s"), footer)
        XCTAssertFalse(GroupChat.companion.replyFooter(r: reply.run, stepLine: true).contains("7m 37s"), "the step line says how long")
        let bot = Api.companion.JSON.decodeFromString(deserializer: Bot.companion.serializer(), string: #"{"id":"b1","name":"Coder"}"#) as! Bot
        XCTAssertEqual(GroupChat.companion.replyNameOpens(bots: [bot], botId: "b1"), "b1")
        XCTAssertNil(GroupChat.companion.replyNameOpens(bots: [bot], botId: "gone"))

        let steps = StepLine(label: "4 steps · 7m 37s", now: "", count: 4, held: false, timeline: [])
        let view = GroupReplyView(id: reply.id, run: reply.run, bot: nil, name: "Coder", color: "#7f77dd", figureState: "idle", reply: "Reviewed.", ended: nil, problem: false,
                                  files: [], choices: [], yes: -1, canDismiss: false, dismissed: false, questions: [], questionChoices: [], questionsOf: nil,
                                  noTurn: ["Reviewer is paused and got no turn."], opens: "b1", steps: steps, footer: "09:07", asked: [],
                                  plan: Plan(steps: [Plan.Step(text: "Read", status: "done", doing: "")]), screenshots: true, document: true, paths: true, learned: [])
        XCTAssertNotNil(ImageRenderer(content: GroupReplyRow(view: view, figure: HomeModel.bundledFigure, onAnswer: { _ in }, onName: {}).frame(width: 320)).cgImage,
                        "a reply with its name to tap, its step line, its footer and a no-turn line draws")

        let message = try XCTUnwrap(page.items[1] as? GroupItemMessage).message
        let mine = GroupMessageView(message: message, question: nil, questionColor: "#7f77dd", questionBot: nil, byName: nil, byColor: nil, byBot: nil, byOutfit: nil,
                                    waits: "", silent: "Coder had nothing to add", noTurn: ["Writer is not in this group."])
        XCTAssertEqual(mine.under, "Coder had nothing to add", "nothing waits: who had nothing to add")
        let tints = [MentionBox.Marked(start: 0, end: 4)]
        XCTAssertNotNil(ImageRenderer(content: GroupMessageRow(view: mine, figure: nil, onQuestion: { _ in }).frame(width: 320)).cgImage,
                        "the owner's message, who had nothing to add and who got no turn draws")
        let marked = Mine.marked("@all ship it", tints)
        XCTAssertEqual(String(marked.characters), "@all ship it", "the words stay as typed")
        XCTAssertNotNil(marked.runs.first { $0.backgroundColor != nil }, "\"@all\" is marked")
        XCTAssertNotNil(Composer<GroupChatModel>.washes("@all ship it", tints).runs.first { $0.backgroundColor != nil }, "and marked in the box")
    }

    func testASentBubbleDrawsAFileAsAChipThatOpens() {
        let open = DocumentView.Opening(src: "/bots/b1/workspace/file?root=server&path=a.md", name: "a.md", from: "", botId: "b1", path: nil, slug: nil, text: nil)
        let pieces = [MentionBox.Piece(text: "See ", marked: false, file: nil),
                      MentionBox.Piece(text: "@[botdot:a.md]", marked: true, file: MentionBox.FileChip(name: "a.md", kind: "doc", open: open)),
                      MentionBox.Piece(text: " and ", marked: false, file: nil),
                      MentionBox.Piece(text: "@[botdot:docs]", marked: true, file: MentionBox.FileChip(name: "docs", kind: "folder", open: nil))]
        XCTAssertNotNil(ImageRenderer(content: Mine.drawn(pieces).frame(width: 320)).cgImage, "a bubble with a file's chip and a folder's draws")
        XCTAssertEqual(Mine.chipIndex(URL(string: "botdot-chip:1")!), 1, "a chip's link names its piece")
        XCTAssertNil(Mine.chipIndex(URL(string: "https://botdot.app")!), "another link is none")
    }

    func testAFoldAndAPlanDraw() {
        let figure = HomeModel.bundledFigure
        let fold = GroupFoldView(messageId: "m1", heads: [GroupFoldHead(bot: nil, color: "#7f77dd"), GroupFoldHead(bot: nil, color: "#d4537e")],
                                 words: "Coder and Reviewer · 2", open: false)
        XCTAssertNotNil(ImageRenderer(content: FoldRow(fold: fold, figure: figure) {}.frame(width: 320)).cgImage)
        let plan = GroupPlanView(name: "Coder", color: "#7f77dd", stepLine: "step 2 of 3", doneLine: "1 of 3", now: "Fixing the test",
                                 steps: [Plan.Step(text: "Read the issue", status: Plan.companion.DONE, doing: ""),
                                         Plan.Step(text: "Write the fix", status: Plan.companion.DOING, doing: "Fixing the test")])
        XCTAssertNotNil(ImageRenderer(content: PlanDock(plan: plan).frame(width: 360)).cgImage)
    }

    /// The "+" in a bot's chat and Home's search reach the shared rules: the picker's hint, a hit's line and snippet.
    func testGroupMakingAndSearchReachTheSharedRules() {
        XCTAssertEqual(GroupMaker.shared.hint(n: 2, bot: "Coder"), "3 bots in the group, with Coder.")
        XCTAssertFalse(GroupMaker.shared.canMake(features: nil, otherBots: 1))
        let hit = ChatHit(runId: nil, bot: nil, fromBot: nil, group: nil, chatId: "c1", index: nil, title: "Week", at: nil, snippet: "the «web» page")
        XCTAssertEqual(HomeSearch.shared.who(h: hit, chiefName: "Alfred"), "Alfred · Week")
        XCTAssertEqual(HomeSearch.shared.snippet(h: hit).map(\.hit), [false, true, false])
    }
}
