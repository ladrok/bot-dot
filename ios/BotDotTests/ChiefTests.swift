import SwiftUI
import XCTest
import BotdotShared
@testable import BotDot

/// The Chief's chat on the iPhone: each kind of message the shared ChiefDesk hands it draws, thumbs and all.
@MainActor
final class ChiefTests: XCTestCase {
    private func line(role: String, text: String, team: String? = nil, rates: Bool = false, rating: String? = nil, from: String? = nil,
                      suggests: Bool = false, declined: Bool = false, questions: [String] = [], choices: [[String]] = [],
                      chips: [ChiefChip] = [], mail: MailView? = nil, pages: [PageRef] = []) -> ChiefLine {
        ChiefLine(index: 0, role: role, text: text, error: nil, files: [], from: from, team: team, teamColor: "#1d9e75",
                  project: team == nil ? nil : "Spring beds", rates: rates, rating: rating, pending: false, time: "09:00",
                  suggests: suggests, declined: declined, questions: questions, choices: choices, chips: chips, mail: mail, pages: pages, about: nil)
    }

    func testEveryKindOfMessageDraws() {
        for l in [line(role: "user", text: "Plan my week"),
                  line(role: "chief", text: "**Done**", team: "Garden", rates: true, rating: Ratings.shared.UP),
                  line(role: "report", text: "Restarted", from: "Message from Fleet Doctor")] {
            let renderer = ImageRenderer(content: ChiefRow(line: l, onRate: { _ in }).frame(width: 360))
            XCTAssertNotNil(renderer.cgImage, l.role)
        }
    }

    func testASuggestionsButtonsAndAQuestionsCardDraw() {
        for l in [line(role: "suggestion", text: "Add a cook", from: "Suggestion from Fleet Doctor", suggests: true),
                  line(role: "suggestion", text: "Add a cook", from: "Suggestion from Fleet Doctor", declined: true),
                  line(role: "chief", text: "Two things", questions: ["When?", "Where?"], choices: [["Mon", "Tue"], []])] {
            let row = ChiefRow(line: l, onRate: { _ in }, onApprove: { true }, onDecline: {}, onAnswer: { _ in true })
            XCTAssertNotNil(ImageRenderer(content: row.frame(width: 360)).cgImage, l.role)
        }
        XCTAssertEqual(NeedsDeskKt.questionsAnswer(questions: ["When?", "Where?"], answers: ["Mon", ""]), "When?\n→ Mon\n\nWhere?\n→ –",
                       "one message for all, as Android sends it")
    }

    /// A reply's page chips (the Chief's own and its bots'): drawn, and a tap opens that bot's page in the viewer.
    func testAReplysPageChipsDrawAndOpenTheirPage() {
        let pages = [PageRef(slug: "week", title: "Week", botId: Pages.shared.CHIEF, bot: ""), PageRef(slug: "menu", title: "Menu", botId: "b1", bot: "Cook")]
        let row = ChiefRow(line: line(role: "chief", text: "Done", pages: pages), onRate: { _ in }, chiefName: "Chief")
        XCTAssertNotNil(ImageRenderer(content: row.frame(width: 360)).cgImage)
        let own = ChiefRow.opening(pages[0], chiefName: "Chief")
        XCTAssertEqual(own.from, "Chief", "the Chief's own page: back to the Chief")
        XCTAssertEqual(own.botId, Pages.shared.CHIEF)
        XCTAssertEqual(own.slug, "week")
        let bots = ChiefRow.opening(pages[1], chiefName: "Chief")
        XCTAssertEqual(bots.from, "Cook", "a bot's page: back to that bot")
        XCTAssertEqual(bots.botId, "b1")
        XCTAssertEqual(bots.name, "Menu")
    }

    /// A reply with what the Chief did as chips and a mail draft's card under it: drawn, the chips that name a bot tappable.
    func testAMailDraftsCardAndTheChiefsChipsAreDrawn() {
        let chips = [ChiefChip(text: "→ Started Coder", waits: nil, after: " · View live screen", kind: "run", botId: "b1", runId: nil),
                     ChiefChip(text: "✦ Learned a skill", waits: "waits for your OK", after: "", kind: "skill", botId: nil, runId: nil)]
        XCTAssertEqual(chips.map(\.opens), [true, false], "a chip opens only a bot")
        let mail = MailView(to: "ann@example.test", subject: "Dinner", text: "Friday?", sent: false, state: "In Drafts · not sent",
                            earlier: false, actions: ["Send now", "Not now"], files: [Attachment(name: "menu.pdf", file: "r1/menu.pdf", size: 0, readable: nil)],
                            bot: "Mailer", botId: "b3", runId: nil, screen: true)
        let l = line(role: "chief", text: "Drafted it", chips: chips, mail: mail)
        XCTAssertNotNil(ImageRenderer(content: ChiefRow(line: l, onRate: { _ in }).frame(width: 360)).cgImage)
        let sent = MailView(to: "ann@example.test", subject: "Dinner", text: "Friday?", sent: true, state: "Sent 09:30",
                            earlier: false, actions: [], files: [], bot: nil, botId: nil, runId: nil, screen: false)
        XCTAssertNotNil(ImageRenderer(content: MailCardView(mail: sent).frame(width: 360)).cgImage)
    }

    /// The row under the header (Android's RecentChatsRow): the latest earlier chats but the open one, a mark on one with new replies.
    func testTheRecentChatsRowShowsTheLatestEarlierChats() throws {
        func chat(_ id: String, _ title: String, unread: Int32 = 0) -> ChiefChatSummary {
            ChiefChatSummary(id: id, title: title, updatedAt: "2026-12-18T09:30:00Z", waiting: nil, unread: unread, firstUnread: nil, openingLine: nil, firstQuestion: nil)
        }
        let all = [chat("c1", "Week plan"), chat("c2", "Trip to Lisbon and Porto in the spring", unread: 2), chat("c3", "Garden"), chat("c4", "Taxes"), chat("c5", "Old")]
        let shown = RecentChats.shared.of(chats: all, openId: "c1")
        XCTAssertEqual(shown.map(\.id), ["c2", "c3", "c4"], "the open chat is not in it, three at most")
        XCTAssertEqual(shown.map { RecentChats.shared.marked(chat: $0) }, [true, false, false])
        XCTAssertNotNil(ImageRenderer(content: RecentChatsRow(chats: shown) { _ in }.frame(width: 390)).cgImage)
        for phone in [true, false] { // a phone drops the times; wider shows them
            XCTAssertNotNil(ImageRenderer(content: RecentChatChips(chats: shown, phone: phone) { _ in }).cgImage)
        }
        try shots(shown)
    }

    /// With RECENT_SHOTS set (TEST_RUNNER_RECENT_SHOTS for xcodebuild), the row over the Chief's chat as the simulator draws it.
    private func shots(_ chats: [ChiefChatSummary]) throws {
        guard let dir = ProcessInfo.processInfo.environment["RECENT_SHOTS"] else { return }
        let reply = line(role: "chief", text: "Here is your week: **Monday** the dentist, **Wednesday** the garden.", rates: true)
        for scheme in [ColorScheme.light, .dark] {
            let page = VStack(spacing: 0) {
                // The row's chips as its ScrollView holds them (ImageRenderer draws no ScrollView).
                RecentChatChips(chats: chats, phone: true) { _ in }
                    .frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal).padding(.vertical, 6)
                VStack(alignment: .leading, spacing: 14) {
                    ChiefRow(line: line(role: "user", text: "Plan my week"), onRate: { _ in })
                    ChiefRow(line: reply, onRate: { _ in })
                }
                .padding()
            }
            .frame(width: 390).background(Color(.systemBackground)).environment(\.colorScheme, scheme)
            let r = ImageRenderer(content: page)
            r.scale = 3
            let data = try XCTUnwrap(r.uiImage?.pngData())
            try data.write(to: URL(fileURLWithPath: dir).appendingPathComponent("recent-chats-\(scheme == .dark ? "dark" : "light").png"))
        }
    }

    /// Not now keeps the draft: its Send now comes back, as the card's buttons change from two to one.
    func testAKeptDraftsSendNowComesBackAfterNotNow() {
        let two = ["Send now", "Not now"]
        XCTAssertTrue(MailCardView.showsButtons(two, usedFor: nil))
        XCTAssertFalse(MailCardView.showsButtons(two, usedFor: two), "tapped: gone while the same buttons stand")
        XCTAssertTrue(MailCardView.showsButtons(["Send now"], usedFor: two), "kept: Send now again")
        XCTAssertFalse(MailCardView.showsButtons([], usedFor: nil), "sent: none")
    }
}
