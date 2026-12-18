import XCTest
import BotdotShared
@testable import BotDot

/// Settings' rows as Android's (#2333): Appearance kept on the phone and followed by the figures, Version only with
/// Advanced on, and Proxy's form from the shared layer.
@MainActor
final class SettingsRowsTests: XCTestCase {
    private func home() -> HomeStore { HomeStore(api: unreachableApi()) }

    override func tearDown() {
        Look.shared.choose("system")
        super.tearDown()
    }

    func testAppearanceIsKeptOnThePhoneAndTheFiguresFollowIt() {
        let look = Look.shared
        look.choose("system")
        XCTAssertNil(UserDefaults.standard.string(forKey: "appearance"), "System is kept as nothing saved")
        XCTAssertNil(look.scheme)
        look.phoneDark = false
        XCTAssertFalse(Look.dark, "System follows the phone")
        look.choose("dark")
        XCTAssertEqual(UserDefaults.standard.string(forKey: "appearance"), "dark")
        XCTAssertEqual(look.scheme, .dark)
        XCTAssertTrue(Look.dark)
        look.choose("light")
        XCTAssertEqual(look.scheme, .light)
        XCTAssertFalse(Look.dark)
        XCTAssertEqual(Appearance.companion.choices.map(\.label), ["System", "Light", "Dark"])
    }

    func testVersionShowsOnlyWithAdvancedOn() async throws {
        let model = SettingsModel(home: home())
        model.start()
        defer { model.stop() }
        for _ in 0..<250 where model.state == nil { try await Task.sleep(for: .milliseconds(20)) }
        let state = try XCTUnwrap(model.state)
        XCTAssertNil(state.versionLine(appVersion: VersionRow.app), "no server heard from: no Version row")
        XCTAssertFalse(state.showsSignIns)
        XCTAssertNil(state.feedbackToDevelopers)
        XCTAssertNil(state.backupValue)
        XCTAssertFalse(VersionRow.app.isEmpty)
    }

    func testTheProxyFormFillsFromAPastedAddress() {
        let form = ProxiesDesk.companion.typedHost(f: ProxiesDesk.companion.form(x: nil), typed: "socks5://me:secret@5.6.7.8:1081")
        XCTAssertEqual(form.host, "5.6.7.8")
        XCTAssertEqual(form.port, "1081")
        XCTAssertEqual(form.username, "me")
        XCTAssertTrue(ProxiesDesk.companion.ready(f: form))
    }
}
