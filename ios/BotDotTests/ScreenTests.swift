import XCTest
import Observation
import BotdotShared
@testable import BotDot

/// A bot's computer screen on the iPhone draws the shared layer's state (ComputerScreen, ScreenStore) and hands its taps
/// back to it.
@MainActor
final class ScreenTests: XCTestCase {
    /// [server]: the cookie tests read the session kept for an address, and ask botdot nothing.
    private func model(session: Session? = nil, server: String? = nil) -> ScreenModel {
        let api = server.map { Api(baseUrl: $0, session: session, quietMs: 1_000) } ?? unreachableApi(session: session, port: 1)
        return ScreenModel(home: HomeStore(api: api), botId: "b")
    }

    /// Waits for the change to [wanted] itself. The timeout only ends a screen that never gets there: the two requests it
    /// makes are refused at once.
    private func reaches(_ wanted: String, _ model: ScreenModel) async {
        let reached = expectation(description: "the screen is \(wanted)")
        @MainActor func look() {
            guard model.state?.state != wanted else { return reached.fulfill() }
            withObservationTracking { _ = model.state } onChange: { Task { @MainActor in look() } }
        }
        look()
        await fulfillment(of: [reached], timeout: 30)
    }

    func testAComputerThatCannotBeReachedSaysWhyAndOffersNoDone() async throws {
        let model = model()
        model.start()
        defer { model.stop() }
        await reaches(ComputerScreen.shared.ERROR, model)
        let state = try XCTUnwrap(model.state)
        XCTAssertEqual(state.state, ComputerScreen.shared.ERROR)
        XCTAssertNil(state.url, "no page while its computer is not running")
        XCTAssertFalse(state.handBack)
        XCTAssertFalse(state.errorLine.isEmpty)
        model.control()
        let done = await model.done()
        XCTAssertFalse(done, "nothing is handed back from a screen that is not running")
    }

    func testThePageCarriesThePhonesSessionAsWKWebViewTakesIt() throws {
        let sessions = KeychainSessions(service: "app.botdot.tests.screen")
        sessions.write(server: "https://botdot.invalid", token: "abc")
        defer { sessions.write(server: "https://botdot.invalid", token: nil) }
        let model = model(session: Session(keep: sessions), server: "https://botdot.invalid")
        defer { model.stop() }
        let cookie = try XCTUnwrap(model.cookie(for: URL(string: "https://botdot.invalid/computer/b/vnc.html")!))
        XCTAssertEqual(cookie.name, "botdot_session")
        XCTAssertEqual(cookie.value, "abc")
        XCTAssertEqual(cookie.domain, "botdot.invalid")
        XCTAssertTrue(cookie.isSecure)
    }

    func testNoSessionNoCookie() {
        let model = model(server: "https://botdot.invalid")
        defer { model.stop() }
        XCTAssertNil(model.cookie(for: URL(string: "https://botdot.invalid/computer/b/vnc.html")!))
    }
}

/// TEMPORARY, never merged: the failure made on purpose. Requests left for the shared address stand before the screen's.
@MainActor
final class ScreenProof: XCTestCase {
    private static var left = 0
    private func backlog(_ n: Int) {
        let api = unreachableApi()
        Self.left += n
        for _ in 0..<n { Task { _ = try? await api.version(); Self.left -= 1 } }
    }

    func testOldWay() async throws {
        backlog(3000)
        try await Task.sleep(for: .milliseconds(500))
        let model = ScreenModel(home: HomeStore(api: unreachableApi()), botId: "b")
        model.start()
        defer { model.stop() }
        for _ in 0..<250 where model.state?.state != ComputerScreen.shared.ERROR { try await Task.sleep(for: .milliseconds(20)) }
        print("PROOF old way: \(model.state?.state ?? "nil"), \(Self.left) requests still waiting")
        XCTAssertEqual(model.state?.state, ComputerScreen.shared.ERROR)
    }

    func testNewWay() async throws {
        if Self.left < 1500 { backlog(3000) }
        try await Task.sleep(for: .milliseconds(500))
        let began = ContinuousClock.now
        try await ScreenTests().testAComputerThatCannotBeReachedSaysWhyAndOffersNoDone()
        print("PROOF new way: done after \(ContinuousClock.now - began), \(Self.left) requests still waiting")
        XCTAssertGreaterThan(Self.left, 0, "the backlog was gone: this proved nothing")
    }
}
