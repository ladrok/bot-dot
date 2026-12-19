import SwiftUI
import XCTest
import BotdotShared
@testable import BotDot

/// A bot's chat on the iPhone: its replies' Markdown is read by the shared layer as on Android and drawn, and a
/// message that failed comes back into the box in front of what was typed since.
@MainActor
final class ChatTests: XCTestCase {
    /// A reply's files: its picture drawn as itself, its other file a chip that opens it in the viewer.
    func testAReplysFilesOpenInTheViewerAndItsPicturesShow() {
        let photo = Attachment(name: "chart.png", file: "run-1/chart.png", size: 0, readable: nil)
        let report = Attachment(name: "report.pdf", file: "run-1/report.pdf", size: 0, readable: nil)
        XCTAssertEqual(ReplyFiles.shared.pictures(files: [photo, report]), [photo])
        let opening = ReplyFiles.shared.opening(f: report, from: "Scout")
        XCTAssertEqual(opening.src, "/files/run-1/report.pdf")
        let renderer = ImageRenderer(content: ReplyFilesView(files: [photo, report])
            .replyFiles(api: unreachableApi(), from: "Scout", opening: .constant(nil)).frame(width: 300))
        XCTAssertNotNil(renderer.cgImage)
    }

    func testAReplysMarkdownIsReadAsOnAndroidAndDrawn() {
        let reply = "# Good morning\n\n1. **Rail strike** called off\n- [x] done\n\n> quoted\n\n```\ncode\n```"
        let blocks = MarkdownKt.parseBlocks(src: reply)
        XCTAssertEqual(blocks.count, 5)
        let renderer = ImageRenderer(content: MarkdownView(text: reply).frame(width: 300))
        XCTAssertNotNil(renderer.cgImage, "every kind of block draws")
    }

    func testAFailedMessageComesBackInFrontOfWhatWasTypedSince() {
        XCTAssertEqual(OutboxKt.withFailed(failed: "Remind me in March", typedSince: ""), "Remind me in March")
        XCTAssertEqual(OutboxKt.withFailed(failed: "Remind me in March", typedSince: "and April"), "Remind me in March\nand April")
        XCTAssertEqual(OutboxKt.withFailed(failed: "", typedSince: "and April"), "and April")
    }

    func testLeavingAChatRestoresItsQuoteSeparatelyFromTheWords() {
        let home = HomeStore(api: unreachableApi())
        let ops = ChatModel(home: home, botId: "ops")
        let writer = ChatModel(home: home, botId: "writer")
        let draft = Quote.shared.message(text: "When?", refs: [Quote.Ref(source: "Ops", text: "Restart")])
        ops.leave(draft)
        XCTAssertEqual(writer.takeUnsent(), "")
        let restored = Quote.shared.split(raw: ops.takeUnsent())
        XCTAssertEqual(restored.text, "When?")
        XCTAssertEqual(restored.refs.first?.text, "Restart")
        XCTAssertEqual(ops.takeUnsent(), "")
    }

    func testAReferenceDrawsInTheBoxAndAboveTheSentWords() throws {
        let inbox = QuoteInbox()
        inbox.quote("Ship it", source: "Ops")
        inbox.quote("Ship it", source: "Ops")
        XCTAssertEqual(inbox.quoted?.count, 2)
        let ref = try XCTUnwrap(inbox.quoted?.ref)
        let sent = Quote.shared.message(text: "Why?", refs: [ref])
        XCTAssertEqual(sent, "Why?\n\n> ↩ Ops\n> Ship it")
        XCTAssertEqual(Quote.shared.split(raw: sent).text, "Why?")
        XCTAssertNotNil(ImageRenderer(content: MessageReference(source: ref.source, text: ref.text, remove: {}).frame(width: 350)).cgImage)
        XCTAssertNotNil(ImageRenderer(content: Mine(text: sent, files: [], waiting: true).frame(width: 350)).cgImage)
    }

    /// A bot's chat and the Chief's offer "@" (MentionBox); the group's box offers none yet.
    func testTheBotAndChiefBoxesOfferMentions() {
        let home = HomeStore(api: unreachableApi())
        XCTAssertNotNil(ChatModel(home: home, botId: "b1").mentions)
        XCTAssertNotNil(ChiefModel(home: home).mentions)
    }

    /// The mention cursor: a cursor in the middle of the text is where the "@" is read, counted as the shared layer counts.
    func testTheMentionCursorIsWhereTheCaretIs() {
        let text = "Ask @we today 👋"
        let caret = text.index(text.startIndex, offsetBy: 7)
        XCTAssertEqual(Cursor.offset(of: TextSelection(insertionPoint: caret), in: text), 7)
        XCTAssertEqual(Cursor.offset(of: nil, in: text), text.utf16.count, "none known: the end")
        XCTAssertEqual(Cursor.offset(of: Cursor.at(15, in: text), in: text), 15)
        XCTAssertEqual(Cursor.offset(of: Cursor.at(99, in: text), in: text), text.utf16.count, "past the end: the end")
    }

    /// The plan dock: folded, open and stopped, each drawn; the fold kept in the app's defaults.
    func testThePlanDockIsDrawnFoldedOpenAndStopped() {
        let plan = Plan(steps: [Plan.Step(text: "Read", status: Plan.companion.DONE, doing: ""),
                                Plan.Step(text: "Write", status: Plan.companion.DOING, doing: "Writing"),
                                Plan.Step(text: "Send", status: Plan.companion.TODO, doing: "")])
        for (stopped, folded) in [(false, true), (false, false), (true, true)] {
            let dock = DockPlan(view: PlanView(plan: plan, stopped: stopped, id: "r1"), folded: folded)
            XCTAssertNotNil(ImageRenderer(content: ChatPlanDock(plan: dock, color: "#1d9e75").frame(width: 360)).cgImage)
        }
        let keep = PlanKeep()
        keep.write(key: "test", value: "a")
        XCTAssertEqual(keep.read(key: "test"), "a")
        UserDefaults.standard.removeObject(forKey: "plan.test")
    }

    /// Signed out (here, the account deleted): no picture of the account stays in the caches.
    func testSigningOutEmptiesTheReplyPictures() throws {
        let kept = ReplyPictures.cache.appendingPathComponent("0123456789abcdef")
        try FileManager.default.createDirectory(at: kept, withIntermediateDirectories: true)
        try Data("picture".utf8).write(to: kept.appendingPathComponent("run-1_chart.png"))
        try FileManager.default.createDirectory(at: BoardModel.pictures, withIntermediateDirectories: true)
        try Data("snapshot".utf8).write(to: BoardModel.pictures.appendingPathComponent("camera.jpg"))
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: dir) }
        let model = AppModel(directory: dir, sessions: KeychainSessions(service: "test-\(UUID().uuidString)"))
        model.accountDeleted("https://botdot.test", "Deleted")
        XCTAssertFalse(FileManager.default.fileExists(atPath: ReplyPictures.cache.path))
        XCTAssertFalse(FileManager.default.fileExists(atPath: BoardModel.pictures.path), "a Board tile's pictures go too")
    }

    /// A run's step line: its words are the shared RunSteps' (what it shows is RunStepsTest's).
    func testAStepLinesWordsAreAndroids() {
        XCTAssertEqual(RunSteps.companion.countWords(n: 3), "3 steps")
        XCTAssertEqual(RunSteps.companion.countWords(n: 0), "")
        XCTAssertEqual(RunSteps.companion.now(line: nil, held: false), "Working")
        XCTAssertEqual(RunSteps.companion.now(line: "Reading a.js", held: false), "Reading a.js")
    }

    /// A reply's page chips: shown on a botdot that opens pages (Pages.chips), a tap opens the page in the viewer.
    func testAReplysPageChipOpensItsPage() {
        let page = PageRef(slug: "menu", title: "Menu", botId: "b1", bot: "Ada")
        XCTAssertEqual(Pages.shared.chips(botId: "b1", pages: [page], features: ["pages", "document-viewer"]).map(\.slug), ["menu"])
        XCTAssertTrue(Pages.shared.chips(botId: "b1", pages: [page], features: ["pages"]).isEmpty)
        let opening = DocumentView.shared.ofPage(botId: page.botId, slug: page.slug, title: page.title, from: "Ada")
        XCTAssertEqual(opening.slug, "menu")
        XCTAssertNotNil(ImageRenderer(content: PageChip(page: page) {}.frame(width: 320)).cgImage)
    }

    /// A reply's "Learned" chips: the shared words, cut to Android's length from a server before memory-chips.
    func testALearnedChipIsCutAsAndroidsBeforeMemoryChips() {
        let long = String(repeating: "x", count: 120)
        XCTAssertEqual(LearnedChips.shared.shown(text: long, whole: false).count, Int(LearnedChips.shared.CHARS))
        XCTAssertEqual(LearnedChips.shared.shown(text: long, whole: true), long)
        XCTAssertNotNil(ImageRenderer(content: LearnedChipLabel(text: "🧠 Remembered: tiles").frame(width: 320)).cgImage)
    }

    /// A "Learned" chip's tap: a job's to the bot's jobs, a skill's to its settings on that skill, a note's nowhere.
    func testALearnedChipsTapGoesWhereAndroidsDoes() {
        let job = LearnedChips.shared.open(c: LearnedChip(text: "Made a job", opens: .jobs, skill: nil))
        XCTAssertTrue(job is LearnedChips.OpenJobs)
        let skill = LearnedChips.shared.open(c: LearnedChip(text: "Changed deploy", opens: .settings, skill: "deploy"))
        XCTAssertEqual((skill as? LearnedChips.OpenSettings)?.skill, "deploy")
        XCTAssertNil(LearnedChips.shared.open(c: LearnedChip(text: "Remembered", opens: nil, skill: nil)))
        // The settings scroll to the skill's row when it is in the library, else to the Skills section.
        XCTAssertEqual(BotSettingsView.focusRow("deploy", library: ["deploy", "review"]), "skill-deploy")
        XCTAssertNil(BotSettingsView.focusRow("gone", library: ["deploy"]))
        XCTAssertNil(BotSettingsView.focusRow("", library: ["deploy"]))
    }
}
