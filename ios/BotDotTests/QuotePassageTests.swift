import XCTest
import UIKit
import BotdotShared
@testable import BotDot

/// Quote a selected passage and the owner's own message (#2468), at their seams: the passage sheet's selection has
/// Quote first in its menu and hands on the selected words, which go into the box as Android's passage does; the
/// owner's message quotes its own words, without the passages it quoted, as "You".
@MainActor
final class QuotePassageTests: XCTestCase {
    func testTheSelectionMenuOfThePassageSheetHasQuoteFirst() throws {
        let markdown = SelectableMarkdown(markdown: "", action: tr("Quote"), symbol: "text.quote") { _ in }
        let coordinator = SelectableMarkdown.Coordinator()
        coordinator.action = (markdown.action, markdown.symbol)
        let view = UITextView()
        view.text = "Ship on Friday. Then rest."
        let copy = UIAction(title: tr("Copy")) { _ in }
        let menu = try XCTUnwrap(coordinator.textView(view, editMenuForTextIn: NSRange(location: 0, length: 15), suggestedActions: [copy]))
        XCTAssertEqual(menu.children.map(\.title), [tr("Quote"), tr("Copy")])
        // Nothing selected: the phone's own menu.
        XCTAssertNil(coordinator.textView(view, editMenuForTextIn: NSRange(location: 3, length: 0), suggestedActions: [copy]))
        // A file's paragraph keeps Comment there.
        XCTAssertEqual(SelectableMarkdown(markdown: "") { _ in }.action, tr("Comment"))
    }

    func testASelectedPassageGoesIntoTheBoxUnderItsSource() throws {
        let drawn = SelectableMarkdown.attributed("We ship **on Friday**.\n\n- then rest").string
        let selected = try XCTUnwrap(SelectableMarkdown.Coordinator.selected(drawn, NSRange(location: 8, length: 9)))
        XCTAssertEqual(selected, "on Friday")
        let inbox = QuoteInbox()
        inbox.quote(selected, source: "Scout")
        XCTAssertEqual(inbox.quoted?.ref.source, "Scout")
        XCTAssertEqual(inbox.quoted?.ref.text, "on Friday")
        XCTAssertEqual(Quote.shared.message(text: "Why then?", refs: [try XCTUnwrap(inbox.quoted?.ref)]), "Why then?\n\n> ↩ Scout\n> on Friday")
    }

    func testTheOwnersMessageQuotesItsOwnWordsAsYou() throws {
        let sent = Quote.shared.message(text: "Can we move it?", refs: [Quote.Ref(source: "Scout", text: "Ship on Friday")])
        XCTAssertEqual(QuoteMenu.ownWords(sent), "Can we move it?")
        let inbox = QuoteInbox()
        inbox.quote(QuoteMenu.ownWords(sent), source: tr("You"))
        XCTAssertEqual(inbox.quoted?.ref.source, tr("You"))
        XCTAssertEqual(inbox.quoted?.ref.text, "Can we move it?")
    }
}
