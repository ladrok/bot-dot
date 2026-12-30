import SwiftUI
import XCTest
import BotdotShared
@testable import BotDot

/// The Chief's chat on the iPhone: each kind of message the shared ChiefDesk hands it draws, thumbs and all.
@MainActor
final class ChiefTests: XCTestCase {
    private func line(role: String, text: String, team: String? = nil, rates: Bool = false, rating: String? = nil, from: String? = nil,
                      suggests: Bool = false, declined: Bool = false, questions: [String] = [], choices: [[String]] = [],
                      chips: [ChiefChip] = [], mail: MailView? = nil, pages: [PageRef] = [], steered: [ChiefSteered] = [],
                      prepared: ChiefPreparedCard? = nil, facts: Facts? = nil, quickAnswers: [String] = [], yes: Int32 = -1,
                      canDismiss: Bool = false, cards: [String] = []) -> ChiefLine {
        ChiefLine(index: 0, role: role, text: text, error: nil, files: [], from: from, topic: team.map { ChiefTopic(name: $0, color: "#1d9e75", project: "Spring beds", teamId: "t1", projectId: nil) },
                  rates: rates, rating: rating, pending: false, time: "09:00",
                  suggests: suggests, declined: declined, questions: questions, choices: choices, questionsOf: nil, chips: chips, mail: mail, pages: pages, about: nil,
                  steered: steered, prepared: prepared, facts: facts, quickAnswers: quickAnswers, yes: yes, canDismiss: canDismiss,
                  dismissed: false, cards: cards, update: nil, updateKey: "", version: nil, versionOpens: false, plan: nil, document: nil)
    }

    private func mail(state: String, error: String? = nil, actions: [String] = ["Send now", "Not now"], from: String? = nil,
                      sent: Bool = false, folded: Bool = false, prepared: Bool = true) -> MailView {
        MailView(to: "ann@example.test", subject: "Dinner", text: "Friday?", sent: sent, state: state, earlier: false, actions: actions,
                 files: [], bot: nil, botId: nil, runId: nil, screen: false, from: from, error: error, folded: folded, prepared: prepared)
    }

    private var invitation: ChiefPreparedCard {
        ChiefPreparedCard(title: "Invitation", lines: ["Dinner on Friday at 19:00", "From Ann"], status: "Waiting for your answer", done: false,
                          error: nil, buttons: [PreparedButton(answer: "accept", label: "Accept", primary: true),
                                                PreparedButton(answer: "decline", label: "Decline", primary: false),
                                                PreparedButton(answer: "no", label: "Not now", primary: false)])
    }

    /// Each of the Chief's conversations keeps its own draft (#2449), as on Android: what the box was left with in one
    /// comes back there and not in another, also in the Chief's chat opened again; another botdot's Home has none of it.
    func testEachConversationKeepsItsOwnDraft() {
        let home = HomeStore(api: unreachableApi())
        let chief = ChiefModel(home: home, chatId: "c1")
        let first = chief.draftKey // the box shows c1
        chief.open("c2")
        XCTAssertNotEqual(chief.draftKey, first)
        chief.leave("For the first", draftKey: first) // what the Composer does as the box's draft changes
        XCTAssertEqual(chief.takeUnsent(), "", "nothing of c1 in c2")
        chief.leave("For the second")
        chief.open("c1")
        XCTAssertEqual(chief.takeUnsent(), "For the first")
        chief.leave("Still the first")
        XCTAssertEqual(ChiefModel(home: home, chatId: "c2").takeUnsent(), "For the second", "the Chief's chat opened again")
        XCTAssertEqual(ChiefModel(home: HomeStore(api: unreachableApi()), chatId: "c1").takeUnsent(), "", "another botdot's Home")
    }

    /// An earlier chat opened in the settings, which cover the chat (#2636): the box must hear of it before the chat's
    /// state moves again, or it takes the words of one conversation for the other's.
    func testAConversationOpenedWhileTheChatIsCoveredIsTheBoxsDraftAtOnce() async throws {
        let home = HomeStore(api: unreachableApi())
        let chief = ChiefModel(home: home, chatId: "c1")
        let first = chief.draftKey
        chief.start()
        for _ in 0..<250 where chief.state == nil { try await Task.sleep(for: .milliseconds(20)) }
        XCTAssertNotNil(chief.state)
        chief.stop() // covered
        chief.open("c2")
        XCTAssertNotEqual(chief.draftKey, first)
        XCTAssertEqual(chief.state?.draftKey, first, "the state still stands")
    }

    /// The Chief's cards (#2341): a mail card the server keeps in each of its states, a prepared card as data, the
    /// "Remember these" card open and saved, a steered message and the quick answers: each draws, in light and dark.
    func testTheChiefsCardsDraw() throws {
        let facts = Facts(lines: ["You live in Gdańsk", "You have a dog called Burek", "You play tennis on Thursdays"], state: "open", kept: [], saved: 0, already: 0)
        let saved = Facts(lines: facts.lines, state: "saved", kept: [KotlinInt(int: 0), KotlinInt(int: 1)], saved: 2, already: 0)
        XCTAssertEqual(FactsCard.shared.keep(f: facts, struck: [KotlinInt(int: 1)]).map(\.intValue), [0, 2], "the lines not struck")
        XCTAssertTrue(FactsCard.shared.open(f: facts))
        XCTAssertFalse(FactsCard.shared.open(f: saved))
        let rows = [
            line(role: "chief", text: "I drafted it.", mail: mail(state: "In Drafts · not sent", from: "me@example.test")),
            line(role: "chief", text: "Sending.", mail: mail(state: "Sending…", actions: [])),
            line(role: "chief", text: "It failed.", mail: mail(state: "In Drafts · not sent", error: "Gmail refused the send: the address is not valid.")),
            line(role: "chief", text: "It may have gone.", mail: mail(state: "Maybe sent", error: "The connection dropped. Look in Sent mail.", actions: [])),
            line(role: "chief", text: "Put away.", mail: mail(state: "Not sent", actions: [], folded: true)),
            line(role: "chief", text: "Ann invited you.", prepared: invitation),
            line(role: "chief", text: "From your mail I learned:", facts: facts, quickAnswers: ["Yes, go on", "Later"], yes: 0, canDismiss: true),
            line(role: "chief", text: "Saved.", facts: saved),
            line(role: "chief", text: "Faster then.", steered: [ChiefSteered(text: "Make it quicker", attachments: [], foot: "Steered · 09:02")]),
        ]
        for l in rows {
            XCTAssertNotNil(ImageRenderer(content: ChiefRow(line: l, onRate: { _ in }).frame(width: 360)).cgImage, l.text)
        }
        try cardShots(rows)
    }

    /// With CARD_SHOTS set (TEST_RUNNER_CARD_SHOTS for xcodebuild), the Chief's cards as the simulator draws them, light and dark.
    private func cardShots(_ rows: [ChiefLine]) throws {
        guard let dir = ProcessInfo.processInfo.environment["CARD_SHOTS"] else { return }
        let parts = [("mail", Array(rows[0..<5])), ("prepared-facts", Array(rows[5..<9]))]
        for (name, part) in parts {
            for scheme in [ColorScheme.light, .dark] {
                let page = VStack(alignment: .leading, spacing: 14) {
                    ForEach(Array(part.enumerated()), id: \.offset) { _, l in ChiefRow(line: l, onRate: { _ in }) }
                }
                .padding().frame(width: 390).background(Color(.systemBackground)).environment(\.colorScheme, scheme)
                let r = ImageRenderer(content: page)
                r.scale = 3
                let data = try XCTUnwrap(r.uiImage?.pngData())
                try data.write(to: URL(fileURLWithPath: dir).appendingPathComponent("chief-\(name)-\(scheme == .dark ? "dark" : "light").png"))
            }
        }
    }

    func testEveryKindOfMessageDraws() {
        for l in [line(role: "user", text: "Plan my week"),
                  line(role: "chief", text: "**Done**", team: "Garden", rates: true, rating: Ratings.shared.UP),
                  line(role: "report", text: "Restarted", from: "Message from Fleet Doctor")] {
            let renderer = ImageRenderer(content: ChiefRow(line: l, onRate: { _ in }).frame(width: 360))
            XCTAssertNotNil(renderer.cgImage, l.role)
        }
    }

    /// The line of what a message is about (Android's AboutLine): a team's with its project, a project's alone, each a button.
    func testTheAboutLineDrawsATeamOrAProjectAndOpensIt() {
        var opened: [String] = []
        for topic in [ChiefTopic(name: "Garden", color: "#1d9e75", project: "Spring beds", teamId: "t1", projectId: nil),
                      ChiefTopic(name: "Spring beds", color: "#c1440e", project: nil, teamId: nil, projectId: "p1")] {
            let line = AboutLine(topic: topic) { opened.append(topic.teamId ?? topic.projectId ?? "") }
            XCTAssertNotNil(ImageRenderer(content: line.frame(width: 360)).cgImage, topic.name)
            line.open()
        }
        XCTAssertEqual(opened, ["t1", "p1"])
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

    /// A reply with what the Chief did as chips and a mail draft's card under it: drawn, the chips that name a bot or a skill tappable.
    func testAMailDraftsCardAndTheChiefsChipsAreDrawn() {
        let chips = [ChiefChip(text: "→ Started Coder", waits: nil, after: " · View live screen", kind: "run", botId: "b1", runId: nil),
                     ChiefChip(text: "✦ Learned a skill", waits: "waits for your OK", after: "", kind: "skill", botId: nil, runId: nil)]
        XCTAssertEqual(chips.map(\.opens), [true, true], "a chip opens its bot, or the Skills for a skill (#2435)")
        let mail = MailView(to: "ann@example.test", subject: "Dinner", text: "Friday?", sent: false, state: "In Drafts · not sent",
                            earlier: false, actions: ["Send now", "Not now"], files: [Attachment(name: "menu.pdf", file: "r1/menu.pdf", size: 0, readable: nil)],
                            bot: "Mailer", botId: "b3", runId: nil, screen: true, from: nil, error: nil, folded: false, prepared: false)
        let l = line(role: "chief", text: "Drafted it", chips: chips, mail: mail)
        XCTAssertNotNil(ImageRenderer(content: ChiefRow(line: l, onRate: { _ in }).frame(width: 360)).cgImage)
        let sent = MailView(to: "ann@example.test", subject: "Dinner", text: "Friday?", sent: true, state: "Sent 09:30",
                            earlier: false, actions: [], files: [], bot: nil, botId: nil, runId: nil, screen: false, from: nil, error: nil, folded: true, prepared: false)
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
