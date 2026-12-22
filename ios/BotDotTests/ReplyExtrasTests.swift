import SwiftUI
import XCTest
import BotdotShared
@testable import BotDot

/// What stands under a reply on the iPhone (#2408): the shared layer says what shows, and each of them draws.
@MainActor
final class ReplyExtrasTests: XCTestCase {
    /// A long reply opens as a document by the shared rule, titled by its heading; a short one does not.
    func testALongReplyOpensAsADocumentAndAShortOneDoesNot() {
        let long = "# Week\n\n" + String(repeating: "word ", count: 310)
        XCTAssertTrue(DocumentExport.shared.isDocument(text: long))
        XCTAssertFalse(DocumentExport.shared.isDocument(text: "Short answer: yes."))
        let opening = DocumentView.shared.ofDocument(text: long, from: "Ops")
        XCTAssertEqual(opening.name, "Week")
        XCTAssertEqual(opening.text, long)
        var opened: DocumentView.Opening?
        let button = OpenAsDocumentButton(text: long, from: "Ops").environment(\.openDocument) { opened = $0 }
        XCTAssertNotNil(ImageRenderer(content: button.frame(width: 320)).cgImage)
        XCTAssertNil(opened, "drawn, not tapped")
    }

    /// The Reconnect card, the plan folded, the screenshots' line and the quote over an answer all draw.
    func testEachExtraDraws() {
        let plan = Plan(steps: [Plan.Step(text: "Read", status: "done", doing: ""), Plan.Step(text: "Write", status: "todo", doing: "")])
        let extras = VStack {
            ReconnectCardView(card: ReconnectCard(app: "gmail", name: "Gmail"))
            PlanFoldView(plan: plan)
            RunScreenshotsView(runId: "r1")
        }
        .replyFiles(api: unreachableApi(), from: "Ops", opening: .constant(nil))
        XCTAssertNotNil(ImageRenderer(content: extras.frame(width: 360)).cgImage)
        let quote = AnswerQuoteLine(quote: AnswerQuote.Quote(runId: "r1", text: "Should I post both?"), onTap: { _ in })
        XCTAssertNotNil(ImageRenderer(content: quote.frame(width: 360)).cgImage)
        XCTAssertEqual(ReconnectStep.ready.button, tr("Reconnect"))
    }

    /// The chat's last run failed: what to do about it draws, with Try again only where botdot takes it.
    func testAFailedRunsButtonsDraw() {
        for retry in [true, false] {
            let actions = FailActionsView(fail: FailOffer(retry: retry, ask: "What stopped it?", detail: "df: /mnt"), onRetry: {}, onFix: { _ in }, onSteps: {})
            XCTAssertNotNil(ImageRenderer(content: actions.frame(width: 360)).cgImage)
        }
    }
}
