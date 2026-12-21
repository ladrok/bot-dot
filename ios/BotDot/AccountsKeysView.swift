import SwiftUI
import Observation
import BotdotShared

/// The model connections of one botdot, for the first run's Setup and Settings → Accounts and keys (#2329): the shared
/// layer's ModelConnectionsStore and the state it pushes. What each connection says and sends is the shared layer's
/// (ModelConnectionsDesk), as on Android.
@MainActor
@Observable
final class ModelConnectionsModel {
    private(set) var state: ModelConnectionsState?
    let store: ModelConnectionsStore
    private var watching: Kotlinx_coroutines_coreJob?

    init(api: Api, zone: String?) {
        store = ModelConnectionsStore(api: api, zone: zone)
    }

    func start() {
        guard watching == nil else { return }
        watching = store.watch { [weak self] state in
            MainActor.assumeIsolated { self?.state = state }
        }
    }

    deinit {
        store.close()
    }

    /// Read the setup and the features again.
    func load() async { try? await store.load() }

    /// Setup opened: read, and the phone's time zone given to a botdot with none.
    func open() async { try? await store.open() }

    /// One call to botdot: true once it was done; what came of it is in the state, on its connection.
    func run(_ call: (ModelConnectionsStore) async throws -> KotlinBoolean) async -> Bool {
        (try? await call(store))?.boolValue ?? false
    }
}

/// Settings → Accounts and keys, as Android's (SettingsScreen under Models): Claude's subscription and its sign-in with
/// the pasted code, the Anthropic API key, ChatGPT (ChatgptControls) with the OpenAI project key, Mistral's API key, the
/// Google sign-in, other providers (ProvidersSection) and custom connections (CustomConnectionsSection). Each says what
/// came of a tap under it.
struct AccountsKeysView: View {
    /// Settings opens it on Home's botdot; Setup hands its own model, so both show the same.
    private let api: Api?
    private let given: ModelConnectionsModel?
    /// Called when the screen goes, for the screen under it to read what changed.
    private let onLeave: () -> Void
    @State private var own: ModelConnectionsModel?

    init(api: Api, onLeave: @escaping () -> Void) {
        self.api = api
        given = nil
        self.onLeave = onLeave
    }

    init(model: ModelConnectionsModel, onLeave: @escaping () -> Void) {
        api = nil
        given = model
        self.onLeave = onLeave
    }

    private var model: ModelConnectionsModel? { given ?? own }

    var body: some View {
        Form {
            if let model, let state = model.state, let setup = state.setup {
                ClaudeSection(model: model, state: state)
                // ChatGPT with the OpenAI project key under it, as Android's Settings (#2330).
                if setup.chatgpt != nil {
                    ChatgptControls(model: model, state: state, inSetup: false)
                }
                if setup.openaiProjectKey != nil {
                    KeyControls(model: model, state: state, account: .openaiKey, title: tr("OpenAI project key"), line: state.value(of: .openaiKey))
                }
                if setup.vibePlan != nil { VibeControls(model: model, state: state) }
                if setup.mistralApiKey != nil {
                    KeyControls(model: model, state: state, account: .mistral, title: "Mistral", line: state.value(of: .mistral))
                }
                if setup.agyGoogle != nil {
                    GoogleControls(model: model, state: state, line: state.value(of: .google))
                }
                if state.providersShown {
                    ProvidersSection(model: model, state: state)
                }
                if setup.customResponses != nil {
                    CustomConnectionsSection(model: model, state: state)
                }
            } else if let error = model?.state?.error, !error.isEmpty {
                Text(error).foregroundStyle(.red)
            } else {
                ProgressView().frame(maxWidth: .infinity)
            }
        }
        .navigationTitle(tr("Accounts and keys"))
        .navigationBarTitleDisplayMode(.inline)
        .task {
            if given == nil, own == nil, let api {
                let made = ModelConnectionsModel(api: api, zone: nil)
                made.start()
                own = made
            }
            await model?.load()
        }
        .onDisappear(perform: onLeave)
    }
}

/// What a connection's last tap said: an error in red, else in grey.
struct ConnectionNoteText: View {
    let note: ConnectionNote?

    var body: some View {
        if let note {
            Text(note.text).font(.footnote).foregroundStyle(note.warn ? .red : .secondary)
                .accessibilityAddTraits(.updatesFrequently)
        }
    }
}

/// Claude, as Android's ClaudeSettings: the Subscription, its sign-in (the page in Safari, the code pasted back), who is
/// signed in with Use another account and Sign out, and the Anthropic API key from a server that takes one.
private struct ClaudeSection: View {
    let model: ModelConnectionsModel
    let state: ModelConnectionsState
    @State private var code = ""
    @State private var keyOpen = false
    @State private var apiKey = ""
    @State private var signingOut: Int32?
    @State private var removingKey = false
    @Environment(\.openURL) private var openURL

    var body: some View {
        let busy = state.busy(of: .claude)
        Section("Claude") {
            LabeledContent(tr("Subscription"), value: state.claudeSubscription)
            switch state.claudeSignIn {
            case .pasteCode:
                if let link = state.claudeLink, let url = URL(string: link) {
                    Button(tr("Open the sign-in page")) { openURL(url) }
                }
                TextField(tr("Code"), text: $code)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .accessibilityIdentifier("claude-code")
                Button(tr("Sign in")) {
                    let typed = code
                    code = ""
                    Task { _ = await model.run { try await $0.claudeCode(code: typed) } }
                }
                .disabled(busy || code.trimmingCharacters(in: .whitespaces).isEmpty)
                Button(tr("Cancel")) { code = ""; model.store.claudeCancel() }
            case .notInstalled:
                Text(tr("Claude Code isn't installed on this machine.")).foregroundStyle(.secondary)
            case .signIn:
                if let problem = state.claudeProblem { Text(problem).foregroundStyle(.secondary) }
                Button(tr("Sign in to Claude")) { Task { _ = await model.run { try await $0.claudeSignIn() } } }
                    .disabled(busy)
                    .accessibilityIdentifier("claude-sign-in")
            case .needsCheck:
                Text(tr("Connection needs a check")).foregroundStyle(.secondary)
            case .signedIn:
                if let line = state.claudeSignedInLine { Text(line).foregroundStyle(.secondary) }
                if state.claudeOffersSubscription {
                    Button(tr("Use the subscription instead")) { Task { _ = await model.run { try await $0.claudeUseSubscription() } } }
                        .disabled(busy)
                } else if state.claudeOffersSignOut {
                    Button(tr("Use another account")) { Task { _ = await model.run { try await $0.claudeSignIn() } } }
                        .disabled(busy)
                    // Asked with a fresh count of what is running, since signing out stops it.
                    Button(tr("Sign out"), role: .destructive) {
                        Task { signingOut = (try? await model.store.claudeRunning())?.int32Value ?? 0 }
                    }
                    .disabled(busy)
                }
            case nil:
                EmptyView()
            }
            ConnectionNoteText(note: state.note(of: .claude))
        }
        .alert(tr("Sign out of Claude?"), isPresented: Binding(get: { signingOut != nil }, set: { if !$0 { signingOut = nil } })) {
            Button(tr("Sign out"), role: .destructive) { Task { _ = await model.run { try await $0.claudeSignOut() } } }
            Button(tr("Cancel"), role: .cancel) {}
        } message: {
            Text(ModelConnectionsState.companion.signOutText(running: signingOut ?? 0))
        }
        if state.claudeShowsKey {
            Section {
                LabeledContent(tr("Anthropic API key"), value: state.claudeKeyValue)
                if keyOpen && state.claudeLink == nil {
                    SecureField(tr("Anthropic API key"), text: $apiKey)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                    Button(tr("Save")) {
                        let key = apiKey
                        Task { if await model.run({ try await $0.claudeSaveKey(key: key) }) { keyOpen = false; apiKey = "" } }
                    }
                    .disabled(busy || apiKey.trimmingCharacters(in: .whitespaces).isEmpty)
                    Button(tr("Cancel")) { keyOpen = false; apiKey = "" }
                } else if state.claudeLink == nil {
                    if let line = state.claudeKeyLine {
                        Text(line).foregroundStyle(.secondary)
                        Button(tr("Remove the key"), role: .destructive) { removingKey = true }.disabled(busy)
                    } else {
                        Button(state.claudeKeyOffer) {
                            if state.claudeKeySaved { Task { _ = await model.run { try await $0.claudeUseKey() } } } else { keyOpen = true }
                        }
                        .disabled(busy)
                    }
                }
            }
            .alert(tr("Remove the API key?"), isPresented: $removingKey) {
                Button(tr("Remove"), role: .destructive) { Task { _ = await model.run { try await $0.claudeRemoveKey() } } }
                Button(tr("Cancel"), role: .cancel) {}
            } message: {
                Text(state.claudeRemoveKeyText)
            }
        }
    }
}

/// An API key's controls, as Android's ModelApiKeyControls (Mistral's and the OpenAI project key's): Connect or
/// Replace key opens a box that botdot checks before it keeps the key, then Verify key and Remove key.
struct KeyControls: View {
    let model: ModelConnectionsModel
    let state: ModelConnectionsState
    let account: ModelConnection
    let title: String
    /// Under the title: the key's state, or nothing while it is not used.
    let line: String?
    @State private var editing = false
    @State private var value = ""
    @State private var removing = false

    var body: some View {
        let busy = state.busy(of: account)
        Section {
            LabeledContent(title, value: line ?? "")
            rows(busy)
        }
        .alert(tr("Remove key"), isPresented: $removing) {
            Button(tr("Remove"), role: .destructive) { Task { _ = await model.run { try await $0.removeKey(of: account) } } }
            Button(tr("Cancel"), role: .cancel) {}
        } message: {
            Text(tr("Work on this key will wait until you connect a key or choose another model."))
        }
    }

    @ViewBuilder
    private func rows(_ busy: Bool) -> some View {
        if editing {
            SecureField(tr("API key"), text: $value)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .disabled(busy)
            Button(tr("Verify and save")) {
                let key = value
                value = ""
                Task { if await model.run({ try await $0.saveKey(of: account, key: key) }) { editing = false } }
            }
            .disabled(busy || value.trimmingCharacters(in: .whitespaces).isEmpty)
            Button(tr("Cancel")) { editing = false; value = "" }.disabled(busy)
        } else {
            Button(state.keyConnectLabel(of: account)) { editing = true }.disabled(busy)
            if state.keySaved(of: account) {
                Button(tr("Verify key")) { Task { _ = await model.run { try await $0.verifyKey(of: account) } } }.disabled(busy)
                Button(tr("Remove key"), role: .destructive) { removing = true }.disabled(busy)
            }
        }
        if busy { Text(tr("Checking…")).font(.footnote).foregroundStyle(.secondary) }
        ConnectionNoteText(note: state.note(of: account))
    }
}

/// The Google sign-in of the Antigravity CLI, as Android's GoogleSignInControls (ADR 356): Google's page opens in
/// Safari, and the code it shows (or the address of the page that does not load) is pasted back here. Where Google's
/// CLI can't run (ADR 359), the server's sentence and nothing to start.
struct GoogleControls: View {
    let model: ModelConnectionsModel
    let state: ModelConnectionsState
    /// Under the title: the sign-in's state, or nothing while it is not used.
    let line: String?
    @State private var code = ""
    @State private var signingOut = false
    @Environment(\.openURL) private var openURL

    var body: some View {
        let busy = state.busy(of: .google)
        Section {
            LabeledContent("Google", value: line ?? "")
            rows(busy)
        }
        .alert(tr("Sign out"), isPresented: $signingOut) {
            Button(tr("Sign out"), role: .destructive) { Task { _ = await model.run { try await $0.googleSignOut() } } }
            Button(tr("Cancel"), role: .cancel) {}
        } message: {
            Text(tr("Work on Google models will wait until you sign in again or choose another model."))
        }
    }

    @ViewBuilder
    private func rows(_ busy: Bool) -> some View {
        if let reason = state.googleReason {
            Text(reason).foregroundStyle(.secondary)
        } else if let link = state.googleLink {
            if let url = URL(string: link) {
                Button(tr("Open Google's sign-in page")) { openURL(url) }
            }
            Text(tr("Sign in and allow access. Google then shows a code, or a page that does not load. Copy the code or the address of that page."))
                .font(.footnote).foregroundStyle(.secondary)
            Text(tr("Come back here and paste it.")).font(.footnote).foregroundStyle(.secondary)
            TextField(tr("The code or the page address"), text: $code)
                .keyboardType(.URL)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .disabled(busy)
            Button(tr("Finish sign-in")) {
                let text = code
                code = ""
                Task { _ = await model.run { try await $0.googlePaste(code: text) } }
            }
            .disabled(busy || code.trimmingCharacters(in: .whitespaces).isEmpty)
            Button(tr("Cancel")) { code = ""; Task { _ = await model.run { try await $0.googleCancel() } } }.disabled(busy)
        } else {
            Button(state.googleSignInLabel) { Task { _ = await model.run { try await $0.googleStart() } } }.disabled(busy)
            if state.googleChecks {
                Button(tr("Check connection")) { Task { _ = await model.run { try await $0.googleCheck() } } }.disabled(busy)
            }
            if state.googleSignedIn {
                Button(tr("Sign out"), role: .destructive) { signingOut = true }.disabled(busy)
            }
        }
        if busy { Text(tr("Checking…")).font(.footnote).foregroundStyle(.secondary) }
        ConnectionNoteText(note: state.note(of: .google))
    }
}

struct VibeControls: View {
    let model: ModelConnectionsModel
    let state: ModelConnectionsState
    @State private var signingOut = false
    @Environment(\.openURL) private var openURL

    var body: some View {
        let busy = state.busy(of: .vibe)
        if let plan = state.setup?.vibePlan {
            Section {
                LabeledContent("Mistral Vibe", value: plan.label)
                if let login = plan.login {
                    if let link = login.url, let url = URL(string: link) {
                        Button(tr("Open the sign-in page")) { openURL(url) }
                    }
                    if let code = login.code { Text(code).monospaced().textSelection(.enabled) }
                    if login.checking { Text(tr("Checking…")) }
                    Button(tr("Cancel")) { Task { _ = await model.run { try await $0.vibeCancel() } } }
                } else {
                    Button(plan.status == "ready" ? tr("Sign in again") : tr("Sign in with Mistral")) {
                        Task {
                            if await model.run({ try await $0.vibeStart() }),
                               let link = model.state?.setup?.vibePlan?.login?.url, let url = URL(string: link) {
                                openURL(url)
                            }
                        }
                    }
                    if plan.status == "ready" {
                        Button(tr("Sign out"), role: .destructive) { signingOut = true }
                    }
                }
                if busy { ProgressView() }
                if let error = plan.error { Text(error).foregroundStyle(.red) }
                ConnectionNoteText(note: state.note(of: .vibe))
            }
            .disabled(busy)
            .task(id: plan.login != nil) {
                if plan.login != nil { try? await model.store.waitForVibe() }
            }
            .alert(tr("Sign out"), isPresented: $signingOut) {
                Button(tr("Sign out"), role: .destructive) { Task { _ = await model.run { try await $0.vibeSignOut() } } }
                Button(tr("Cancel"), role: .cancel) {}
            } message: {
                Text(tr("Work on Mistral Vibe will wait until you sign in again or choose another model."))
            }
        }
    }
}
