import SwiftUI
import AuthenticationServices
import BotdotShared

/// The app's screens: the address, the sign-in, and Home once signed in. Light or dark as Settings → Appearance says
/// (#2333), the phone's own by default, as the Android app.
struct RootView: View {
    let model: AppModel
    @Environment(\.scenePhase) private var phase
    @Environment(\.colorScheme) private var phoneScheme
    private let look = Look.shared

    var body: some View {
        Group {
            switch model.screen {
            case .starting: ProgressView()
            case .address: AddressView(model: model)
            case .signIn(let server): SignInView(model: model, server: server)
            case .signedIn(let server):
                // Nothing goes to the bots before the notice that it goes to Anthropic (and a voice conversation to ElevenLabs) was accepted (AiNotice).
                if model.showsNotice {
                    AiNoticeView { Task { await model.acceptNotice() } }
                } else if model.modelSetup == server {
                    ModelSetupView(app: model, server: server, api: model.api(server)).id(server)
                } else {
                    HomeView(model: model, server: server, api: model.api(server)).id(server)
                }
            case .paused(let server): PausedView(model: model, server: server)
            }
        }
        .preferredColorScheme(look.scheme)
        // Under a chosen Light or Dark, this view's scheme is the choice; with System it is the phone's.
        .onChange(of: phoneScheme, initial: true) { _, now in if look.scheme == nil { look.phoneDark = now == .dark } }
        .onChange(of: look.scheme) { _, now in if now == nil { look.phoneDark = phoneScheme == .dark } }
        .task { await model.start() }
        .task(id: model.screen) {
            if case .signedIn(let server) = model.screen { await model.checkModelSetup(server) }
        }
        .onChange(of: phase, initial: true) { _, now in if now == .active { Notifications.shared.appOpened() } }
        .onOpenURL { model.open($0) } // a tap on the home-screen widget
        .secretsCover()
    }
}

/// The privacy policy (App Review 5.1.1(i)): the site's page, the address App Store Connect and Play Console name too.
/// Linked on the address screen, before any sign-in, and in Settings.
enum Legal {
    static let privacyPolicy = URL(string: "https://botdot.app/privacy")!
}

/// Where's your botdot? HTTPS only; a botdot on a computer itself is explained, not tried. The privacy policy under it.
struct AddressView: View {
    let model: AppModel
    @State private var typed = ""

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text("botdot").font(.largeTitle.bold())
            Text(tr("Your botdot's address, the one you open in the browser. On a tailnet, keep Tailscale on in the phone."))
                .foregroundStyle(.secondary)
            TextField("my-vm.my-tailnet.ts.net", text: $typed)
                .textContentType(.URL)
                .keyboardType(.URL)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .submitLabel(.go)
                .onSubmit(connect)
                .padding(12)
                .background(.quaternary, in: .rect(cornerRadius: 12))
                .accessibilityLabel(tr("Address"))
                .accessibilityIdentifier("address")
            if let error = model.error {
                Text(error).foregroundStyle(.red).accessibilityIdentifier("error")
            }
            Button(action: connect) {
                Text(model.busy ? tr("Connecting…") : tr("Connect")).frame(maxWidth: .infinity)
            }
            .buttonStyle(.borderedProminent)
            .controlSize(.large)
            .disabled(model.busy || typed.trimmingCharacters(in: .whitespaces).isEmpty)
            Link(tr("Privacy policy"), destination: Legal.privacyPolicy)
                .font(.footnote)
                .frame(maxWidth: .infinity)
                .accessibilityIdentifier("privacy-policy")
        }
        .padding(24)
        .frame(maxHeight: .infinity)
    }

    private func connect() {
        Task { await model.connect(typed) }
    }
}

/// The passkey, in the front door's own page in the Safari sheet (the system's passkeys and password managers answer it).
struct SignInView: View {
    let model: AppModel
    let server: String
    @Environment(\.webAuthenticationSession) private var web

    var body: some View {
        VStack(spacing: 16) {
            Text("botdot").font(.largeTitle.bold())
            Text(server).font(.body.monospaced()).foregroundStyle(.secondary)
            if let notice = model.notice {
                Text(notice).foregroundStyle(.secondary).accessibilityIdentifier("notice")
            }
            if let error = model.error {
                Text(error).foregroundStyle(.red).accessibilityIdentifier("error")
            }
            Button {
                Task {
                    await model.signIn(server) { url in
                        try await web.authenticate(using: url, callbackURLScheme: "botdot", preferredBrowserSession: .shared)
                    }
                }
            } label: {
                Text(model.busy ? tr("Signing in…") : tr("Sign in with your passkey")).frame(maxWidth: .infinity)
            }
            .buttonStyle(.borderedProminent)
            .controlSize(.large)
            .disabled(model.busy)
            Button(tr("Change botdot's address")) { model.otherAddress() }
        }
        .padding(24)
    }
}
