import XCTest
import BotdotShared
@testable import BotDot

/// Comments on a Markdown file in the viewer (#2349) at their seams: a paragraph is drawn as selectable text with its
/// list marks, and a passage selected in it is the words the shared layer finds in that paragraph.
@MainActor
final class FileCommentsTests: XCTestCase {
    func testAParagraphIsDrawnAsTextWithItsListsMarks() {
        XCTAssertEqual(SelectableMarkdown.attributed("- one\n- **two**").string, "• one\n• two")
        XCTAssertEqual(SelectableMarkdown.attributed("1. first\n2. second").string, "1. first\n2. second")
        XCTAssertEqual(SelectableMarkdown.attributed("We ship [on Friday](https://x.test).").string, "We ship on Friday.")
    }

    func testAPassageSelectedInADrawnListIsFoundInItsParagraph() {
        let chunks = FileComments.shared.chunks(text: "# Plan\n\n- one\n- two\n\nLast words.")
        let drawn = SelectableMarkdown.attributed(chunks[1].text).string
        let quote = FileComments.shared.selected(text: drawn)
        XCTAssertEqual(quote, "one two")
        XCTAssertEqual(FileComments.shared.placeOf(chunks: chunks, quote: quote), 1)
    }

    func testTheCardsAreLaidOutByTheSharedLayer() {
        let draft = FileComment(id: "c1", file: "a.md", root: "", project: "", quote: "Last words.", before: "", after: "", text: "Say more",
                                state: "draft", at: "", sentAt: nil, reply: nil, repliedAt: nil, changed: true)
        let state = FileCommentsState(comments: [draft], editing: nil, sending: false, error: nil)
        let layout = FileComments.shared.layout(text: "# Plan\n\nLast words.", state: state)
        XCTAssertEqual(layout.under(i: 1).map(\.id), ["c1"])
        XCTAssertEqual(state.drafts.count, 1)
        XCTAssertEqual(FileComments.shared.sendTo(n: 1, name: "Scout"), "Send to Scout")
    }
}
