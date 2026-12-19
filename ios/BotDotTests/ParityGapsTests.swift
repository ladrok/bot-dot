import SwiftUI
import XCTest
import BotdotShared
@testable import BotDot

/// The parity gaps of #2435: a long plan folds its done steps, a Chief chip of a skill opens Skills, and a group's chat
/// quotes a member's reply into its box.
@MainActor
final class ParityGapsTests: XCTestCase {
    private func plan(done: Int, total: Int) -> Plan {
        Plan(steps: (1...total).map { i in
            Plan.Step(text: "Step \(i)", status: i <= done ? Plan.companion.DONE : i == done + 1 ? Plan.companion.DOING : Plan.companion.TODO,
                      doing: i == done + 1 ? "Working on step \(i)" : "")
        })
    }

    /// Over six steps the open dock lists what is left under one "4 steps done · show" row, in a bot's chat and a group's.
    func testALongPlanFoldsItsDoneStepsIntoOneRow() throws {
        let long = plan(done: 4, total: 7)
        let dock = DockPlan(view: PlanView(plan: long, stopped: false, id: "r1"), folded: false)
        XCTAssertEqual(dock.doneRow(showDone: false), "4 steps done · show")
        XCTAssertEqual(dock.shown(showDone: false).map(\.text), ["Step 5", "Step 6", "Step 7"])
        XCTAssertNil(dock.doneRow(showDone: true))
        XCTAssertNil(DockPlan(view: PlanView(plan: plan(done: 4, total: 6), stopped: false, id: "r1"), folded: false).doneRow(showDone: false), "six steps: all listed")
        let group = GroupPlanView(name: "Coder", color: "#7f77dd", stepLine: "", doneLine: "", now: "", steps: long.steps)
        XCTAssertEqual(group.shown(showDone: false).count, 3)
        XCTAssertNotNil(ImageRenderer(content: PlanDock(plan: group).frame(width: 360)).cgImage)

        for scheme in [ColorScheme.light, .dark] {
            let image = shot(ChatPlanDock(plan: dock, color: "#1d9e75"), scheme: scheme)
            XCTAssertGreaterThan(image.size.height, 100)
            if let dir = ProcessInfo.processInfo.environment["ANSWER_SHOTS"], let data = image.pngData() {
                try data.write(to: URL(fileURLWithPath: dir).appendingPathComponent("plan-fold-\(scheme == .dark ? "dark" : "light").png"))
            }
        }
    }

    /// A chip of a skill the Chief changed is tappable and opens Skills, as Android's; a chip of nothing opens nothing.
    func testASkillChipOpensSkills() {
        let skill = ChiefChip(text: "✦ Changed the skill weekly-report", waits: nil, after: "", kind: "skill", botId: nil, runId: nil)
        XCTAssertTrue(skill.opensSkills)
        XCTAssertTrue(skill.opens)
        let note = ChiefChip(text: "Remembered it", waits: nil, after: "", kind: "note", botId: nil, runId: nil)
        XCTAssertFalse(note.opens)
        XCTAssertNotNil(ImageRenderer(content: ChiefChips(chips: [skill, note]).frame(width: 360)).cgImage)
    }

    /// Quote on a member's reply puts its words into the group's box, counted so the same words quoted again come again.
    func testAGroupQuotesAMembersReplyIntoItsBox() {
        let model = GroupChatModel(home: HomeStore(api: unreachableApi()), groupId: "g1")
        XCTAssertNil(model.quoted)
        model.quote("Ship it now")
        XCTAssertEqual(model.quoted?.ref.text, "Ship it now")
        model.quote("Ship it now")
        XCTAssertEqual(model.quoted?.count, 2)
    }

    /// [view] drawn in a window of its own, as the screen draws it.
    private func shot(_ view: some View, scheme: ColorScheme) -> UIImage {
        let host = UIHostingController(rootView: view.padding(16).frame(width: 390, alignment: .topLeading).background(Color(.systemBackground)))
        host.overrideUserInterfaceStyle = scheme == .dark ? .dark : .light
        host.safeAreaRegions = []
        let size = host.sizeThatFits(in: CGSize(width: 390, height: CGFloat.greatestFiniteMagnitude))
        let frame = CGRect(origin: .zero, size: CGSize(width: 390, height: ceil(size.height)))
        let scene = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first
        let window = scene.map { UIWindow(windowScene: $0) } ?? UIWindow(frame: frame)
        window.frame = frame
        window.overrideUserInterfaceStyle = host.overrideUserInterfaceStyle
        window.rootViewController = host
        window.isHidden = false
        host.view.frame = window.bounds
        host.view.layoutIfNeeded()
        RunLoop.main.run(until: Date().addingTimeInterval(0.5))
        let format = UIGraphicsImageRendererFormat()
        format.scale = 3
        let image = UIGraphicsImageRenderer(bounds: window.bounds, format: format).image { _ in
            _ = window.drawHierarchy(in: window.bounds, afterScreenUpdates: true)
        }
        window.isHidden = true
        return image
    }
}
