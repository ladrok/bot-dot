import SwiftUI
import XCTest
import BotdotShared
@testable import BotDot

/// The lines above a chat's message box (#2407): what they say is the shared HeldLines', drawn by the Composer of every
/// chat from Home's HeldLinesModel, as Android's Composer draws them.
@MainActor
final class HeldLinesTests: XCTestCase {
    /// A message box that sends nothing: the Composer around the lines.
    @Observable
    final class Box: MessageBox {
        var note: String? { nil }
        var files: [Attachment] { [] }
        var uploading: Bool { false }
        var boxStops: Bool { false }
        var back: FailedSend? { nil }
        func send(_ text: String) async -> Bool { true }
        func takeFailed(typed: String) -> String? { nil }
        func edited() {}
        func leave(_ typed: String) {}
        func takeUnsent() -> String { "" }
        func drop(_ file: Attachment) {}
        func attach(_ url: URL, name: String) async {}
        func attachFailed(_ name: String) {}
        func stopFromBox() {}
    }

    private struct Chat: View {
        let box = Box()
        @FocusState var focused: Bool
        var body: some View { Composer(box: box, placeholder: tr("Message"), focused: $focused) {} }
    }

    private let at = "2030-01-02T15:30:00Z"

    func testTheSharedLinesAreWhatTheModelHolds() {
        XCTAssertEqual(HeldLinesModel().lines.lines.count, 0, "nothing holds the bots back until botdot says so")
        let lines = HeldLines.companion.of(signedOut: true, backAt: nil, backAtName: nil, held: [])
        XCTAssertEqual(HeldLinesModel(lines: lines).lines.lines.map(\.text), [HeldLines.companion.signedOutText])
        XCTAssertTrue(lines.lines.first?.signIn == true)
    }

    func testTheBoxDrawsTheLinesAboveItAndShotsAreTakenWhenAsked() throws {
        let cases: [(String, HeldLines)] = [
            ("none", HeldLines.companion.NONE),
            ("signed-out", HeldLines.companion.of(signedOut: true, backAt: nil, backAtName: nil, held: [])),
            ("limit", HeldLines.companion.of(signedOut: false, backAt: at, backAtName: nil, held: [
                ClaudeHeld(name: "Mistral", signedOut: false, backAt: at, disconnected: false, problem: nil),
                ClaudeHeld(name: "OpenAI", signedOut: false, backAt: nil, disconnected: true, problem: nil),
            ])),
        ]
        var heights: [String: CGFloat] = [:]
        for (name, lines) in cases {
            for scheme in [ColorScheme.light, .dark] {
                let image = try shot(Chat().environment(\.heldLines, HeldLinesModel(lines: lines)), scheme: scheme)
                heights[name] = image.size.height
                if let dir = ProcessInfo.processInfo.environment["HELD_SHOTS"], let data = image.pngData() {
                    try? data.write(to: URL(fileURLWithPath: dir).appendingPathComponent("held-\(name)-\(scheme == .dark ? "dark" : "light").png"))
                }
            }
        }
        XCTAssertGreaterThan(heights["signed-out"] ?? 0, heights["none"] ?? 0, "a sign-out's line stands above the box")
        XCTAssertGreaterThan(heights["limit"] ?? 0, heights["signed-out"] ?? 0, "a line per connection held, and Change provider")
    }

    /// [view] drawn in a window of its own, as the screen draws it (the text box is UIKit's, which an ImageRenderer leaves out).
    private func shot(_ view: some View, scheme: ColorScheme) throws -> UIImage {
        let host = UIHostingController(rootView: view.frame(width: 390).background(Color(.systemBackground)))
        host.overrideUserInterfaceStyle = scheme == .dark ? .dark : .light
        host.safeAreaRegions = []
        let size = host.sizeThatFits(in: CGSize(width: 390, height: CGFloat.greatestFiniteMagnitude))
        let frame = CGRect(origin: .zero, size: CGSize(width: 390, height: ceil(size.height)))
        // A window of the app's own scene: one without a scene is never drawn.
        let window = UIWindow(windowScene: try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first))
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
