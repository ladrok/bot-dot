import AuthenticationServices
import Foundation
import Observation
import BotdotShared

/// What the app is showing, and the calls behind it: everything it decides is the shared layer's (Connect, Session,
/// BrowserSignIn, Settings), as the Android app's.
@MainActor
@Observable
final class AppModel {
    enum Screen: Equatable {
        case starting
        case address
        case signIn(String)
        case signedIn(String)
        /// Its account is paused by the admin (Session.paused): the paused screen, until botdot answers otherwise.
        case paused(String)
    }

    private(set) var screen: Screen = .starting {
        // The share extension sends through the botdot signed in to; paused, it still does, and botdot says it is
        // paused. Another address, or a sign-in: none.
        // The home-screen widget (ADR 301) shows the account signed in to, and nothing of a paused or signed-out one.
        didSet {
            switch screen {
            case .signedIn(let server):
                SharedAddress.write(server)
                WidgetShelf.account(server, blocked: false)
            case .paused(let server):
                SharedAddress.write(server)
                WidgetShelf.account(server, blocked: true)
            case .signIn(let server):
                SharedAddress.write(nil)
                WidgetShelf.account(server, blocked: true)
            case .address:
                SharedAddress.write(nil)
                WidgetShelf.account(nil, blocked: false)
            case .starting: break
            }
        }
    }
    var error: String?
    /// What the sign-in says without it being wrong: that the account was deleted.
    var notice: String?
    private(set) var busy = false
    /// The notice about the AI providers was accepted on this phone (AiNotice): until it is, the
    /// signed-in screen is the notice.
    private(set) var noticeSeen = false

    /// Signed in, and the notice not accepted yet: the notice in Home's place.
    var showsNotice: Bool {
        if case .signedIn = screen { return !noticeSeen }
        return false
    }

    let session: Session
    private let sessions: KeychainSessions
    let settings: Settings
    private let paused: PausedWatch

    init(directory: URL? = nil, sessions: KeychainSessions = KeychainSessions()) {
        self.sessions = sessions
        session = Session(keep: sessions)
        let dir = directory ?? FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        settings = settingsIn(directory: dir.path)
        paused = PausedWatch(session: session)
        _ = paused.watch { [weak self] server in
            MainActor.assumeIsolated { self?.pausedNow(server) }
        }
    }

    /// The admin paused [server]'s account, or resumed it (nil, or another botdot's).
    /// Home for [server], or its paused screen when its account is paused already.
    private func home(_ server: String) -> Screen { paused.now() == server ? .paused(server) : .signedIn(server) }

    private func pausedNow(_ server: String?) {
        switch screen {
        case .signedIn(let s) where s == server: screen = .paused(s)
        case .paused(let s) where s != server: screen = .signedIn(s)
        default: break
        }
    }

    /// The botdot this phone was set to: Home, until its front door asks for a sign-in ([signInNeeded]), as on Android.
    func start() async {
        // Accepted in the app or in a share: both know, so it shows no more until the notice itself changes.
        noticeSeen = !((try? await AiNotice.shared.asks(settings: settings))?.boolValue ?? true)
        if noticeSeen { SharedAddress.noticeSeen = true } else if SharedAddress.noticeSeen { await acceptNotice() }
        let server = (try? await settings.serverNow()) ?? nil
        screen = server.map { home($0) } ?? .address
    }

    /// Continue on the notice: kept, so it shows no more until the notice itself changes, and Home shows.
    func acceptNotice() async {
        try? await settings.setAiNoticeSeen()
        SharedAddress.noticeSeen = true
        noticeSeen = true
    }

    /// An address typed in: refused at once, asked whether it is a botdot, then kept.
    func connect(_ typed: String) async {
        guard !busy else { return } // one check at a time: a second tap waits for the first
        error = nil
        busy = true
        defer { busy = false }
        do {
            switch onEnum(of: try await Connect.shared.connect(typed: typed)) {
            case .refused(let refused):
                error = refused.words
            case .connected(let connected):
                _ = try await settings.setServer(url: connected.url)
                CardPointer.shared.forget() // another botdot: no chat is about the last one's rows and tiles
                ProjectDrafts.shared.clear() // nor what was half-typed on its projects' pages
                // A front door without this phone's session asks for the sign-in first; a botdot without one doesn't.
                screen = connected.frontDoor && session.token(server: connected.url) == nil ? .signIn(connected.url) : home(connected.url)
            }
        } catch {
            self.error = error.localizedDescription
        }
    }

    /// The front door's sign-in page in [open] (the Safari sheet), and its code turned into this phone's session.
    func signIn(_ server: String, open: (URL) async throws -> URL) async {
        guard !busy else { return } // one sign-in at a time
        busy = true
        defer { busy = false }
        error = nil
        notice = nil
        let api = Api(baseUrl: server, session: session, quietMs: Api.companion.QUIET_MS)
        // BrowserSignIn.back calls both closures on a Kotlin worker after Safari returns.
        let flow = BrowserSignIn(
            keep: WaitingSignIn(),
            now: { @Sendable in KotlinLong(value: Int64(Date().timeIntervalSince1970 * 1000)) },
            api: { @Sendable in api }
        )
        guard let page = flow.start(), let url = URL(string: page) else { return }
        let back: URL
        do {
            back = try await open(url)
        } catch let e as ASWebAuthenticationSessionError where e.code == .canceledLogin {
            flow.couldNotOpen(words: "") // closed by the owner: nothing to say
            return
        } catch {
            // The sheet couldn't open, or ended otherwise: said, and Sign in can be tapped again.
            let words = tr("The sign-in didn't come back from the browser. Sign in again.")
            flow.couldNotOpen(words: words)
            self.error = words
            return
        }
        do {
            try await flow.back(uri: back.absoluteString)
        } catch {
            self.error = error.localizedDescription
            return
        }
        switch onEnum(of: flow.state.value) {
        case .done:
            ReplyPictures.forgetAll() // another account may be signing in: none of the last one's pictures
            setupChecked = nil // another account's model setup may still be to do
            CardPointer.shared.forget() // nor the rows and tiles its chats were about
            ProjectDrafts.shared.clear() // nor what was half-typed on its projects' pages
            screen = home(server)
        case .failed(let failed): error = failed.words
        default: break
        }
    }

    /// Signs this phone out of [server]: the front door clears its session, and the Keychain forgets it.
    func signOut(_ server: String) async {
        guard !busy else { return } // nothing else starts while it signs out
        busy = true
        defer { busy = false }
        let api = Api(baseUrl: server, session: session, quietMs: Api.companion.QUIET_MS)
        await Notifications.shared.signOut(api) // while the session still lets it in
        try? await api.signOut()
        sessions.write(server: server, token: nil)
        forgetPushKey()
        ReplyPictures.forgetAll() // signed out: none of this account's pictures stay
        CardPointer.shared.forget() // nor the rows and tiles its chats were about
        ProjectDrafts.shared.clear() // nor what was half-typed on its projects' pages
        // Another address may have been chosen meanwhile: its screen stays.
        if screen == .signedIn(server) || screen == .paused(server) { screen = .signIn(server) }
    }

    /// Settings → Sign-ins → "Sign out everywhere" (ADR 028): every session of the account ends, this phone's too, and
    /// its sign-in follows. Nil once done, else why not (the phone stays signed in).
    func signOutEverywhere(_ server: String) async -> String? {
        guard !busy else { return nil }
        busy = true
        defer { busy = false }
        let api = Api(baseUrl: server, session: session, quietMs: Api.companion.QUIET_MS)
        await Notifications.shared.signOut(api) // while the session still lets it in
        do {
            try await api.signOutEverywhere()
        } catch {
            await Notifications.shared.start(api) // still signed in: this phone gets its notifications again
            return error.localizedDescription
        }
        sessions.write(server: server, token: nil)
        forgetPushKey()
        ReplyPictures.forgetAll() // signed out: none of this account's pictures stay
        CardPointer.shared.forget() // nor the rows and tiles its chats were about
        ProjectDrafts.shared.clear() // nor what was half-typed on its projects' pages
        if screen == .signedIn(server) || screen == .paused(server) { screen = .signIn(server) }
        return nil
    }

    /// The front door of [server] ended this phone's session (signed out everywhere, or never signed in): its sign-in.
    func signInNeeded(_ server: String) {
        CardPointer.shared.forget() // whoever signs in next sees nothing the chats were about
        ProjectDrafts.shared.clear() // nor what was half-typed on its projects' pages
        forgetPushKey()
        if screen == .signedIn(server) || screen == .paused(server) { screen = .signIn(server) }
    }

    /// Signed out: what its botdot still sends (it could not be told, say) shows no text any more. Another botdot this
    /// phone is signed in to seals with the same key, so with one the key stays (ADR 364).
    private func forgetPushKey() {
        if sessions.isEmpty { PushKey.forget() }
    }

    /// The account was deleted: the sign-in, saying so, from Home or from its paused screen.
    func accountDeleted(_ server: String, _ words: String) {
        sessions.write(server: server, token: nil)
        forgetPushKey()
        ReplyPictures.forgetAll() // signed out: none of this account's pictures stay
        CardPointer.shared.forget() // nor the rows and tiles its chats were about
        ProjectDrafts.shared.clear() // nor what was half-typed on its projects' pages
        notice = words
        if screen == .signedIn(server) || screen == .paused(server) { screen = .signIn(server) }
    }

    /// This phone's API for [server], with its session.
    func api(_ server: String) -> Api {
        Api(baseUrl: server, session: session, quietMs: Api.companion.QUIET_MS)
    }

    /// Another address: this one's session stays for when the phone comes back to it.
    func otherAddress() {
        error = nil
        notice = nil
        screen = .address
    }

    /// The API of the botdot this phone is set to, also when the app was started just for a notification's button.
    func apiNow() async -> Api? {
        guard let server = (try? await settings.serverNow()) ?? nil else { return nil }
        return api(server)
    }

    /// The chat a notification's tap asked for (`"bot:<id>"`, `"chief:<chatId>"`, `"group:<id>"`, `"room:<id>"`), until a chat
    /// screen takes it. The hook for the bot chat (#1390): it opens this chat when it is set and calls [chatOpened].
    /// Until then a tap opens Home, where the chat's bot is in the list.
    private(set) var chatToOpen: String?

    /// A tap on a notification (PushNotices.opens): a chat, Needs you or the app. Needs you is at the top of Home,
    /// so it and the app open Home: the screen signed in to shows it; a sign-in or the address shows as it is.
    func open(_ opens: PushNotices.Opens) {
        switch onEnum(of: opens) {
        case .chat(let chat): chatToOpen = chat.chat
        case .needsYou, .app: chatToOpen = nil
        }
    }

    /// A tap on the home-screen widget (WidgetModel.link): what it names opens as a notification's tap does; the
    /// mark for more opens Needs you, at the top of Home. Any other link is not the widget's.
    func open(_ url: URL) {
        guard let target = WidgetModel.shared.opened(url: url.absoluteString) else { return }
        open(PushNotices.shared.opens(target: target.isEmpty ? nil : target, thread: nil))
    }

    /// The chat screen showed [chatToOpen].
    func chatOpened() {
        chatToOpen = nil
    }

    /// The botdot whose first-run model setup shows in Home's place (#2329): asked once per botdot while the app runs,
    /// as Android asks once per API, when Home first shows; nil while botdot doesn't ask for it (SetupInfo.opensModelSetup).
    private(set) var modelSetup: String?
    private var setupChecked: String?

    /// Asks [server] whether its model setup is still to do; a botdot that doesn't answer is asked again next time.
    func checkModelSetup(_ server: String) async {
        guard setupChecked != server, let setup = try? await api(server).setup() else { return }
        setupChecked = server
        modelSetup = setup.opensModelSetup ? server : nil
    }

    /// Setup is done: Home shows.
    func modelSetupDone(_ server: String) {
        if modelSetup == server { modelSetup = nil }
    }

}
