import AuthenticationServices
import XCTest
import BotdotShared
@testable import BotDot

/// The app's model at its seams (#1359): one check or sign-in at a time, the sheet's way out, and a sign-out that
/// leaves another address's screen alone.
@MainActor
final class AppModelTests: XCTestCase {
    private let sessions = KeychainSessions(service: "app.botdot.session.model-tests")
    private var dirs: [URL] = []

    private func model() -> AppModel {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        dirs.append(dir)
        return AppModel(directory: dir, sessions: sessions)
    }

    override func tearDown() async throws {
        sessions.write(server: "https://hq.example.com", token: nil)
        for d in dirs { try? FileManager.default.removeItem(at: d) }
    }

    /// A valid code reaches both Swift callbacks on Kotlin's worker before the handoff request (#2661).
    func testPasskeyReturnCanRetryWhenTheServerIsUnreachable() async {
        let m = model()
        await m.signIn(unreachable) { _ in
            URL(string: "botdot://signed-in?code=" + String(repeating: "a", count: 43))!
        }
        XCTAssertNotNil(m.error)
        XCTAssertNotEqual(m.error, tr("The sign-in didn't come back from the browser. Sign in again."))
        XCTAssertNotEqual(m.error, tr("That sign-in has ended. Sign in again."))
        XCTAssertNotEqual(m.error, tr("That sign-in was for another botdot. Sign in again."))
        XCTAssertNil(sessions.read(server: unreachable))

        var reopened = false
        await m.signIn(unreachable) { _ in
            reopened = true
            throw ASWebAuthenticationSessionError(.canceledLogin)
        }
        XCTAssertTrue(reopened)
        XCTAssertNil(m.error)
        XCTAssertFalse(m.busy)
    }

    func testASecondSignInWaitsForTheFirst() async {
        let m = model()
        var opened = 0
        await m.signIn("https://hq.example.com") { _ in
            opened += 1
            await m.signIn("https://hq.example.com") { _ in opened += 1; return URL(string: "botdot://signed-in")! }
            throw ASWebAuthenticationSessionError(.canceledLogin)
        }
        XCTAssertEqual(opened, 1, "the second sign-in opened no sheet")
        XCTAssertFalse(m.busy)
    }

    func testClosingTheSheetSaysNothingAndAFailureSaysSo() async {
        let m = model()
        await m.signIn("https://hq.example.com") { _ in throw ASWebAuthenticationSessionError(.canceledLogin) }
        XCTAssertNil(m.error)
        await m.signIn("https://hq.example.com") { _ in throw ASWebAuthenticationSessionError(.presentationContextInvalid) }
        XCTAssertEqual(m.error, "The sign-in didn't come back from the browser. Sign in again.")
        XCTAssertFalse(m.busy, "Sign in can be tapped again")
    }

    func testASecondConnectWaitsForTheFirst() async {
        let m = model()
        let first = Task { await m.connect("192.0.2.1") } // TEST-NET: answers nothing while the test runs
        while !m.busy { await Task.yield() }
        m.error = "kept"
        await m.connect("other.example.com")
        XCTAssertEqual(m.error, "kept", "the second tap did nothing")
        first.cancel()
    }

    func testADeletedAccountLeavesItsPausedScreenForTheSignIn() async throws {
        let m = model()
        let server = "https://hq.example.com"
        try await m.settings.setServer(url: server)
        sessions.write(server: server, token: "s3cret")
        await m.start()
        XCTAssertEqual(m.screen, .signedIn(server))
        m.session.answered(server: server, api: true, sent: nil, code: 503, setCookies: [], body: { #"{"error":"Paused.","paused":true}"# })
        for _ in 0..<50 where m.screen != .paused(server) { try await Task.sleep(for: .milliseconds(20)) }
        XCTAssertEqual(m.screen, .paused(server))
        XCTAssertEqual(SharedAddress.read(), server, "paused, a share still goes to botdot, which says it is paused")
        m.accountDeleted(server, "Your account was deleted.")
        XCTAssertEqual(m.screen, .signIn(server), "no session: the paused screen's watch stops with it")
        XCTAssertNil(SharedAddress.read(), "signed out: a share says so")
        XCTAssertEqual(m.notice, "Your account was deleted.")
        XCTAssertNil(sessions.read(server: server))
    }

    func testHomeAsksNothingAndShowsNothingBeforeBotdotAnswers() {
        let home = HomeModel(api: unreachableApi(), bundled: nil)
        XCTAssertNil(home.offers, "not read: Feedback and Delete account wait")
        XCTAssertFalse(home.askName)
        XCTAssertFalse(home.showsWhatsNew)
    }

    func testSigningOutLeavesAnotherAddressOnScreen() async {
        let m = model()
        sessions.write(server: "https://hq.example.com", token: "s3cret")
        m.otherAddress()
        await m.signOut("https://hq.example.com")
        XCTAssertEqual(m.screen, .address)
        XCTAssertNil(m.session.token(server: "https://hq.example.com"), "its session is forgotten all the same")
    }

    func testSigningOutForgetsTheNotificationKeyAndTheNextSignInMakesAnother() async throws {
        let m = model()
        let server = "https://hq.example.com" // doesn't answer: botdot is never told of the sign-out
        sessions.write(server: server, token: "s3cret")
        let key = try XCTUnwrap(PushKey.readOrMake())
        await m.signOut(server)
        XCTAssertNil(PushKey.read(), "a push that still comes stays \"New notification\"")
        let next = try XCTUnwrap(PushKey.readOrMake())
        XCTAssertNotEqual(next, key, "what is sealed for the old key never opens again")
        // Ended from elsewhere, or the account deleted: the same.
        m.signInNeeded(server)
        XCTAssertNil(PushKey.read())
        XCTAssertNotNil(PushKey.readOrMake())
        m.accountDeleted(server, "Your account was deleted.")
        XCTAssertNil(PushKey.read())
    }

    func testTheNotificationKeyStaysWhileAnotherBotdotIsSignedIn() async throws {
        let m = model()
        let server = "https://hq.example.com", other = "https://home.example.com"
        defer { sessions.write(server: other, token: nil) }
        sessions.write(server: server, token: "s3cret")
        sessions.write(server: other, token: "0ther")
        let key = try XCTUnwrap(PushKey.readOrMake())
        await m.signOut(server)
        XCTAssertNil(sessions.read(server: server))
        XCTAssertEqual(PushKey.read(), key, "the other botdot seals with it")
        await m.signOut(other)
        XCTAssertNil(PushKey.read(), "signed out of the last one")
    }

    func testASignOutEverywhereThatFailedKeepsTheKey() async throws {
        let m = model()
        let server = "https://hq.example.com"
        sessions.write(server: server, token: "s3cret")
        let key = try XCTUnwrap(PushKey.readOrMake())
        let why = await m.signOutEverywhere(server)
        XCTAssertNotNil(why)
        XCTAssertEqual(PushKey.read(), key, "still signed in")
    }

    func testWhileASignOutWaitsNothingElseStarts() async {
        let m = model()
        let server = "https://192.0.2.1" // TEST-NET: the sign-out waits for an answer while the test runs
        let first = Task { await m.signOut(server) }
        while !m.busy { await Task.yield() }
        await m.signOut(server) // returns at once: it did nothing
        var opened = false
        await m.signIn(server) { _ in opened = true; return URL(string: "botdot://signed-in")! }
        XCTAssertFalse(opened, "no sign-in starts while signing out")
        XCTAssertTrue(m.busy, "the first sign-out is still waiting")
        first.cancel()
    }
}
