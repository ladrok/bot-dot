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
        var files: [Attachment] = []
        var draft = ""
        var uploading: Bool { false }
        var boxStops: Bool { false }
        var back: FailedSend? { nil }
        func send(_ text: String) async -> Bool { true }
        func takeFailed(typed: String) -> String? { nil }
        func edited() {}
        func leave(_ typed: String) {}
        func takeUnsent() -> String { draft }
        func drop(_ file: Attachment) {}
        func picking() -> FilePick { fatalError("nothing is picked here") }
        func waitsForFiles() -> Bool { false }
        func stopFromBox() {}
    }

    private struct Chat: View {
        var box = Box()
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

    func testOneFieldEnclosesAttachAndSend() throws {
        for scheme in [ColorScheme.light, .dark] {
            let image = try shot(Chat(), scheme: scheme)
            let attachment = XCTAttachment(image: image)
            attachment.name = scheme == .light ? "light" : "dark"
            attachment.lifetime = .keepAlways
            add(attachment)
            // Compare the clear space beside each button with the middle of the field and the chat outside it.
            let besideButton: CGFloat = 58 // inside the 44-point tap target, outside the symbol or circle
            let field = try color(image, x: image.size.width / 2)
            // The simulator can dither a flat fill by a couple of levels per channel.
            func difference(at x: CGFloat) throws -> Int {
                let sample = try color(image, x: x)
                return zip(field, sample).map { abs(Int($0) - Int($1)) }.max() ?? 0
            }
            XCTAssertGreaterThan(try difference(at: 4), 8)
            XCTAssertLessThanOrEqual(try difference(at: besideButton), 4)
            XCTAssertLessThanOrEqual(try difference(at: image.size.width - besideButton), 4)
        }
    }

    func testSendTurnsBlueForADraftOrJustAFile() throws {
        let report = Attachment(name: "report.pdf", file: "r1/report.pdf", size: 0, readable: nil)
        let cases: [(name: String, text: String, files: [Attachment], enabled: Bool)] = [
            ("empty", "", [], false),
            ("draft", "What’s using the most RAM?", [], true),
            ("multiline", "Check my server.\nWhat’s using the most RAM?", [], true),
            ("file", "", [report], true),
        ]
        for (name, text, files, enabled) in cases {
            let box = Box()
            box.draft = text
            box.files = files
            let image = try shot(Chat(box: box), scheme: .dark)
            // Inside the send circle, clear of the white arrow. Extra lines and files sit above it.
            let center = CGPoint(x: image.size.width - 38, y: 34) // 12 and 8 pt margins, plus half the field
            let rgb = try color(image, x: center.x - 8, fromBottom: center.y)
            let isBlue = Int(rgb[2]) - Int(rgb[0]) > 80
            XCTAssertEqual(isBlue, enabled, name)
            let attachment = XCTAttachment(image: image)
            attachment.name = name
            attachment.lifetime = .keepAlways
            add(attachment)
        }
    }

    private let context = CIContext()

    private func color(_ image: UIImage, x: CGFloat, fromBottom: CGFloat? = nil) throws -> [UInt8] {
        let source = CIImage(cgImage: try XCTUnwrap(image.cgImage))
        var pixel = [UInt8](repeating: 0, count: 4)
        let point = CGRect(x: x * image.scale, y: (fromBottom ?? image.size.height / 2) * image.scale, width: 1, height: 1)
        context.render(source, toBitmap: &pixel, rowBytes: 4, bounds: point, format: .RGBA8, colorSpace: CGColorSpaceCreateDeviceRGB())
        return pixel
    }

    /// [view] drawn in a window of its own, as the screen draws it (the text box is UIKit's, which an ImageRenderer leaves out).
    private func shot(_ view: some View, scheme: ColorScheme) throws -> UIImage {
        // Render away from the window edges, where iOS shades scrollable text under the status bar.
        let margin: CGFloat = 120
        let host = UIHostingController(rootView: view.frame(width: 390).padding(.vertical, margin).background(Color(.systemBackground)))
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
        // A restored draft arrives after the first layout and may take more than one line.
        let fitted = host.sizeThatFits(in: CGSize(width: frame.width, height: .greatestFiniteMagnitude))
        window.frame.size.height = ceil(fitted.height)
        host.view.frame = window.bounds
        host.view.layoutIfNeeded()
        let format = UIGraphicsImageRendererFormat()
        format.scale = 3
        let image = UIGraphicsImageRenderer(bounds: window.bounds.insetBy(dx: 0, dy: margin), format: format).image { _ in
            _ = window.drawHierarchy(in: window.bounds, afterScreenUpdates: true)
        }
        window.isHidden = true
        return image
    }
}
