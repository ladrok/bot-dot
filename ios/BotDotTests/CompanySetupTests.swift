import SwiftUI
import XCTest
import BotdotShared
@testable import BotDot

/// A project's setup on the iPhone (#1366): the start screen before botdot answers, and the source chips and the
/// conversation's page drawing from what the shared layer holds.
@MainActor
final class CompanySetupTests: XCTestCase {
    private func home() -> HomeStore { HomeStore(api: Api(baseUrl: "https://botdot.invalid", session: nil, quietMs: 1_000)) }

    func testTheSetupStartsWithNothingMadeAndNothingSent() async throws {
        let model = CompanySetupModel(home: home())
        model.start(fresh: true)
        defer { model.stop() }
        for _ in 0..<50 where model.state == nil { try await Task.sleep(for: .milliseconds(20)) }
        let s = try XCTUnwrap(model.state)
        XCTAssertTrue(s.sources.isEmpty)
        XCTAssertFalse(s.going)
        let made = await model.go("   ")
        XCTAssertFalse(made, "nothing typed: nothing is made")
        XCTAssertFalse(model.addLink("   "), "nothing typed: no link")
        XCTAssertTrue(model.addLink("kitchen.example"), "the rest is botdot's to read, as on Android")
    }

    private let proposed = """
    {"id":"p1","name":"Kitchen","phase":"setup","start":"A kitchen app","conversation":true,"creationSent":true,"chiefChat":"c1",
     "firstStep":"Draft the menu","creationReview":"r1","never":["Pay"],
     "proposal":[{"key":"a","name":"Ada","description":"Writes the menu","color":"#7f77dd"},{"key":"b","name":"Bo","description":"Checks prices"}]}
    """

    /// A review of the first step, as CompanySetupDesk hands it: the Chief's proposal of two bots, Approve on.
    private func review(made: [MadeBot] = []) -> SetupState {
        let c = CompanySetup.shared.of(answer: proposed)
        return SetupState(phase: .review, company: c, name: "Kitchen", error: nil, conversation: true, scratch: false,
                          sources: [], going: false, start: c.start, firstStep: c.firstStep, review: true, proposed: c.proposed() ?? [],
                          teamChat: [], canUndo: false, starter: [], never: c.never, facts: 0, approve: "Approve first step", approveOn: true,
                          creating: false, sending: false, folder: false, made: made, steps: nil, bar: [], notice: nil, noticeId: 0)
    }

    func testASourceChipAndTheConversationDraw() async throws {
        let link = SourceDraft(id: "s1", kind: "link", name: "kitchen.example", url: "https://kitchen.example", size: 0, upload: nil, failed: false)
        XCTAssertNotNil(ImageRenderer(content: SourceChip(source: link) {}.frame(width: 320)).cgImage)
        let model = CompanySetupModel(home: home())
        model.start(fresh: true)
        defer { model.stop() }
        for _ in 0..<50 where model.state == nil { try await Task.sleep(for: .milliseconds(20)) }
        let s = try XCTUnwrap(model.state)
        let page = SetupConversation(state: s, chief: "Chief of Staff", onChief: {}, onReview: {}).frame(width: 390, height: 600)
        XCTAssertNotNil(ImageRenderer(content: page).cgImage)
    }

    func testEverySetupNotRunningOpensInPlaceOfThePage() {
        let talking = CompanySetup.shared.of(answer: proposed)
        XCTAssertTrue(CompanySetupDesk.companion.opensSetup(c: talking), "ProjectView draws its setup")
        let steps = CompanySetup.shared.of(answer: proposed.replacingOccurrences(of: #""conversation":true"#, with: #""conversation":false"#))
        XCTAssertTrue(CompanySetupDesk.companion.opensSetup(c: steps), "About and Team steps: its setup too, as Android's")
        let running = CompanySetup.shared.of(answer: proposed.replacingOccurrences(of: #""phase":"setup""#, with: #""phase":"running""#))
        XCTAssertFalse(CompanySetupDesk.companion.opensSetup(c: running), "running: its page")
    }

    func testTheReviewAndCreatingDrawFromAReview() {
        let s = review()
        XCTAssertEqual(s.proposed.map(\.name), ["Ada", "Bo"], "the team's cards")
        XCTAssertEqual(s.approve, "Approve first step")
        XCTAssertEqual(s.firstStep, "Draft the menu")
        let model = CompanySetupModel(home: home())
        XCTAssertNotNil(ImageRenderer(content: SetupReview(model: model, state: s, figure: nil).frame(width: 390, height: 800)).cgImage)
        let made = [MadeBot(name: "Ada", color: "#7f77dd", lead: false), MadeBot(name: "Bo", color: nil, lead: false)]
        XCTAssertNotNil(ImageRenderer(content: SetupCreating(state: review(made: made), figure: nil).frame(width: 390, height: 600)).cgImage)
    }

    /// The About step's screens and the Team step's cards draw from what the shared layer hands them.
    func testTheAboutAndTeamStepsDraw() {
        let model = CompanySetupModel(home: home())
        let chips = [SetupChip(text: "Kids", label: "Kids", on: true), SetupChip(text: "Gardeners", label: "Gardeners", on: false)]
        let delivery = [DeliveryChip(key: "month", label: "In 1 month", on: false, day: nil),
                        DeliveryChip(key: ProjectDelivery.shared.PICK, label: "Pick a date", on: true, day: "2027-03-04"),
                        DeliveryChip(key: ProjectDelivery.shared.NONE, label: "Indefinite", on: false, day: nil)]
        let row = ReviewLine(key: "deliverBy", label: "Delivery", value: nil, day: "2027-03-04", wanted: false, open: true, editor: "delivery",
                             chips: [], multi: false, delivery: delivery, question: "", answer: "", waiting: false)
        let goal = ReviewLine(key: "goal", label: "Goal", value: nil, day: nil, wanted: true, open: true, editor: "chips",
                              chips: chips, multi: false, delivery: [], question: "", answer: "", waiting: true)
        for screen in ["reading", "question", "stories", "delivery", "review"] {
            let about = AboutStepState(screen: screen, ticks: 8, tick: 2, back: true, title: "Who is it for?", start: "A garden app", sources: [],
                                       readFailed: screen == "reading", previous: "Kids", titleWaiting: false, chipsWaiting: false, chips: chips,
                                       nextOn: true, who: "users", whoLabel: "users", choosingWho: true, whoChips: chips, ideas: ["Plant seeds"],
                                       stories: [StoryGroupView(who: "users", label: "users", items: [Story(text: "Plant seeds", start: true)])],
                                       delivery: delivery, swot: Swot(strengths: ["Fresh"], weaknesses: [], opportunities: [], threats: [], firstTest: "Ask"),
                                       swotShown: true, rows: [goal, row])
            let page = AboutStepView(model: model, about: about).frame(width: 390, height: 800)
            XCTAssertNotNil(ImageRenderer(content: page).cgImage, screen)
        }
        let ada = SetupBotCard(key: "a", existing: false, name: "Ada", description: "Plans beds", color: "#7f77dd", owns: ["Beds"],
                               connects: [SetupTag(text: "Notion", off: true)], routines: "Every morning", routinesOn: true,
                               access: [SetupTag(text: "Seed shop", off: true)], computer: true, asksFirst: "rules", previewLabel: "Week one",
                               preview: "Drafted the beds", previewShown: true, connect: [SetupOption(key: "notion", label: "Connect Notion")],
                               gaps: [SetupGap(kind: "logins", need: "Seed shop", label: "Login for Seed shop")])
        let team = TeamStepState(proposing: false, wait: "", failed: "", cards: [ada],
                                 asks: [SetupOption(key: "rules", label: "Project rules"), SetupOption(key: "every", label: "Every action")],
                                 adding: true, existing: [ExistingBot(id: "b9", name: "Bo", description: "Checks", color: nil, added: true)], facts: "2 facts")
        let s = review()
        XCTAssertNotNil(ImageRenderer(content: TeamStepView(model: model, state: s, team: team, figure: nil).frame(width: 390, height: 1200)).cgImage)
        XCTAssertNotNil(ImageRenderer(content: StepBar(tabs: [StepTab(key: "about", label: "About", done: true, on: false, tappable: true),
                                                                 StepTab(key: "team", label: "Team", done: true, on: true, tappable: true),
                                                                 StepTab(key: "start", label: "Start", done: false, on: false, tappable: false)]) { _ in }.frame(width: 390)).cgImage)
    }
}
