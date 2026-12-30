import SwiftUI
import XCTest
import BotdotShared
@testable import BotDot

/// The message box's words while its chat is covered by another screen (#2636): they are in one place at a time, with
/// their draft while the box is off screen and in the box while it is on.
@MainActor
final class ComposerTests: XCTestCase {
    /// A message box that keeps each draft's unsent words, as an Outbox does.
    @Observable
    final class Box: MessageBox {
        var draftKey = "a"
        @ObservationIgnored var unsent: [String: String] = [:]
        var note: String? { nil }
        var files: [Attachment] { [] }
        var uploading: Bool { false }
        var boxStops: Bool { false }
        var failed: String?
        var back: FailedSend? { failed.map { FailedSend(text: $0, attachments: []) } }
        func send(_ text: String) async -> Bool { true }
        func takeFailed(typed: String) -> String? { defer { failed = nil }; return failed }
        func edited() {}
        func leave(_ typed: String) { leave(typed, draftKey: draftKey) }
        func leave(_ typed: String, draftKey: String) { unsent[draftKey] = typed }
        func takeUnsent() -> String { unsent.removeValue(forKey: draftKey) ?? "" }
        func drop(_ file: Attachment) {}
        func picking() -> FilePick { fatalError("nothing is picked here") }
        func waitsForFiles() -> Bool { false }
        func stopFromBox() {}
    }

    @Observable
    final class Screens { var path: [String] = [] }

    private struct Chat: View {
        let box: Box
        @Bindable var screens: Screens
        @FocusState private var focused: Bool
        var body: some View {
            NavigationStack(path: $screens.path) {
                Composer(box: box, placeholder: "Message", focused: $focused) {}
                    .navigationDestination(for: String.self) { Text($0) }
            }
        }
    }

    private var window: UIWindow?

    override func tearDown() async throws {
        window?.isHidden = true
        window = nil
    }

    private func show(_ box: Box) throws -> Screens {
        let screens = Screens()
        let window = UIWindow(windowScene: try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first))
        window.rootViewController = UIHostingController(rootView: Chat(box: box, screens: screens))
        window.isHidden = false
        self.window = window
        return screens
    }

    private func wait(_ what: String, _ done: () -> Bool) async throws {
        for _ in 0..<250 where !done() { try await Task.sleep(for: .milliseconds(20)) }
        XCTAssertTrue(done(), what)
    }

    func testUnsentWordsAreThereOnceAfterAnyNumberOfVisitsToAnotherScreen() async throws {
        let box = Box()
        box.unsent["a"] = "Half a thought"
        let screens = try show(box)
        try await wait("the box took them") { box.unsent["a"] == nil }
        for visit in 1...3 {
            screens.path = ["A file"]
            try await wait("visit \(visit): left with the chat") { box.unsent["a"] != nil }
            XCTAssertEqual(box.unsent["a"], "Half a thought", "visit \(visit)")
            screens.path = []
            try await wait("visit \(visit): back in the box") { box.unsent["a"] == nil }
        }
    }

    func testAMessageThatFailedWhileTheChatWasCoveredComesBackOnceAndIsKept() async throws {
        let box = Box()
        box.unsent["a"] = "Typed since"
        let screens = try show(box)
        try await wait("the box took them") { box.unsent["a"] == nil }
        screens.path = ["A file"]
        try await wait("left with the chat") { box.unsent["a"] != nil }
        box.failed = "Not sent"
        screens.path = []
        try await wait("the failed message is back in the box") { box.failed == nil }
        screens.path = ["A file"]
        try await wait("left with the chat again") { box.unsent["a"] != nil }
        XCTAssertEqual(box.unsent["a"], "Not sent\nTyped since")
    }

    func testWordsLeftInTheChatByAnotherBoxAreNotErased() async throws {
        let box = Box()
        box.unsent["a"] = "Mine"
        let screens = try show(box)
        try await wait("the box took them") { box.unsent["a"] == nil }
        box.unsent["a"] = "Left by a box that went later"
        screens.path = ["A file"]
        try await wait("both are kept") { box.unsent["a"] == "Left by a box that went later\nMine" }
    }

    func testAnotherConversationOpenedFromTheScreenOverItMixesNoWords() async throws {
        let box = Box()
        box.unsent = ["a": "For the first", "b": "For the second"]
        let screens = try show(box)
        try await wait("the box took the first's") { box.unsent["a"] == nil }
        screens.path = ["Settings"]
        try await wait("left with the first") { box.unsent["a"] == "For the first" }
        box.draftKey = "b" // an earlier chat picked in the settings
        try await Task.sleep(for: .milliseconds(200))
        screens.path = []
        try await wait("the box took the second's") { box.unsent["b"] == nil }
        XCTAssertEqual(box.unsent["a"], "For the first", "still with its own chat")
        screens.path = ["Settings"]
        try await wait("left with the second") { box.unsent["b"] != nil }
        XCTAssertEqual(box.unsent["b"], "For the second")
        XCTAssertEqual(box.unsent["a"], "For the first")
    }
}
