import SwiftUI
import Observation
import BotdotShared

/// The app's Settings for one signed-in botdot: the shared layer's AppSettingsStore and the state it pushes. Which rows
/// show and what they say are the shared layer's (AppSettingsDesk), as on Android.
@MainActor
@Observable
final class SettingsModel {
    private(set) var state: AppSettingsState?
    let store: AppSettingsStore
    private var watching: Kotlinx_coroutines_coreJob?

    init(home: HomeStore) {
        store = AppSettingsStore(home: home)
    }

    func start() {
        guard watching == nil else { return }
        watching = store.watch { [weak self] state in
            MainActor.assumeIsolated { self?.state = state }
        }
        Task { try? await store.load() }
    }

    func stop() {
        watching?.cancel(cause: nil)
        watching = nil
    }

    deinit {
        store.close() // the screen is gone for good; a screen pushed over it keeps it
    }

    func setModel(_ id: String) async { try? await store.setModel(id: id) }
    func setEffort(_ id: String) async { try? await store.setEffort(id: id) }
    func setBackgroundModel(_ id: String) async { try? await store.setBackgroundModel(id: id) }
    func openModels() async { try? await store.openModels() }
    func refreshModels() async { try? await store.refreshModels() }
    func readBots() async { try? await store.readBots() }
    /// Everything read again: back from Accounts and keys, where a connection changes Claude's row and the models.
    func reload() async { try? await store.load() }
    func setAdvanced(_ on: Bool) async { try? await store.setAdvanced(on: on) }
    func setLanguage(_ to: String) async { try? await store.setLanguage(to: to) }
    func setAutoUpdate(_ on: Bool) async { try? await store.setAutoUpdate(on: on) }
    func pick(_ preset: Usage.Preset) async { try? await store.pickUsage(preset: preset) }
    func showUsage(_ from: String, _ to: String, _ changed: String) async { try? await store.showUsage(from: from, to: to, changed: changed) }
    func setUpdateWhen(_ to: String) async { try? await store.setUpdateWhen(updateWhen: to) }
    func updateNow() async { try? await store.updateNow() }
    func followUpdate() async { try? await store.followUpdate() }
    func setFeedbackToDevelopers(_ on: Bool) async { try? await store.setFeedbackToDevelopers(on: on) }
    /// Backups → Download: where to fetch it once, or nil (the state says why).
    func downloadBackup(_ passphrase: String, _ again: String) async -> BackupDownloadAsked? {
        try? await store.downloadBackup(passphrase: passphrase, again: again)
    }

    /// The backup's file, fetched with the session's cookie into a folder of its own, under its own name.
    nonisolated func fetchBackup(_ asked: BackupDownloadAsked) async throws -> URL {
        guard let url = URL(string: store.backupUrl(asked: asked)) else { throw URLError(.badURL) }
        var request = URLRequest(url: url)
        request.httpShouldHandleCookies = false
        if let cookie = store.cookie() { request.setValue(cookie, forHTTPHeaderField: "Cookie") }
        let (got, response) = try await URLSession.shared.download(for: request)
        guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw URLError(.badServerResponse) }
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let file = folder.appendingPathComponent(asked.name)
        try FileManager.default.moveItem(at: got, to: file)
        return file
    }
}

/// Settings, as Android's: one flat list, a row per setting and no helper text. Apps; with Advanced on Models
/// (ModelSettingsView) and Proxy (ProxyView); Appearance; the language; Computer (ComputerRow); Usage; Accounts and keys (AccountsKeysView); Voice conversation (VoiceRow); Backups; Updates
/// with When, Update now and what the waiting version brings; Notifications; the Subscription of a managed account (in
/// Safari); Feedback to the developers; Sign-ins; Advanced; with it Version; botdot's address; the privacy policy.
struct SettingsView: View {
    let app: AppModel
    let home: HomeStore
    /// The bots' figure, for a bot's settings opened from Models.
    var figure: FigureDef? = nil
    /// Delete account, where the front door offers it (#2413), and what follows a deletion.
    var deletion: AccountDeletion.Offer? = nil
    var deleted: (String) -> Void = { _ in }
    @State private var model: SettingsModel?
    @State private var computer: ComputerModel?
    @State private var saved = false
    @Environment(\.openURL) private var openURL

    var body: some View {
        Form {
            if let model, let state = model.state {
                rows(model, state)
            } else {
                ProgressView().frame(maxWidth: .infinity)
            }
        }
        .navigationTitle(tr("Settings"))
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if saved { Text(tr("Saved")).font(.footnote).foregroundStyle(.secondary) }
        }
        .task {
            if model == nil {
                let made = SettingsModel(home: home)
                made.start()
                model = made
            }
            if computer == nil {
                let made = ComputerModel(home: home)
                made.start()
                computer = made
            }
        }
        .task(id: model?.state?.savedAt) {
            guard (model?.state?.savedAt ?? 0) > 0 else { return }
            saved = true
            try? await Task.sleep(for: .seconds(2))
            saved = false
        }
    }

    @ViewBuilder
    private func rows(_ model: SettingsModel, _ state: AppSettingsState) -> some View {
        if let error = state.error {
            Text(error).foregroundStyle(.red).accessibilityIdentifier("error")
        }
        Section {
            NavigationLink(tr("Apps")) { AppsView(home: home) }
            NavigationLink(tr("Skills")) { SkillsView(home: home) }
            if Pages.shared.shows(features: home.store.version.value.value?.features) {
                NavigationLink(tr("Pages")) { PagesView(home: home) }
            }
            // Passwords (VaultView), here as on Android, besides Home's ⋯ menu.
            NavigationLink(tr("Passwords")) { VaultView(api: home.api, settings: app.settings) }.accessibilityIdentifier("passwords")
            if Storage.shared.shows(features: home.store.version.value.value?.features) {
                NavigationLink(tr("Storage")) { StorageView(home: home) }
            }
        }
        Section {
            if let value = state.modelsValue {
                NavigationLink { ModelSettingsView(home: home, model: model, figure: figure) } label: { LabeledContent(tr("Models"), value: value) }
                    .accessibilityIdentifier("models")
            }
            // Proxy (ADR 171), with Advanced on, from a server that has proxies.
            if state.showsProxy { ProxyRow(home: home) }
            AppearanceRow()
            if state.showsLanguage {
                Picker(tr("Language"), selection: Binding(get: { state.language }, set: { v in Task { await model.setLanguage(v) } })) {
                    ForEach(state.languages, id: \.id) { Text($0.label).tag($0.id) }
                }
            }
        }
        // Computer (#2331): the account's own boat.dev key, Where, Size and the own PC, behind one row.
        if let computer { Section { ComputerRow(model: computer) } }
        if state.showsUsage {
            Section(tr("Usage")) {
                UsageRows(state: state, pick: { preset in Task { await model.pick(preset) } }, show: { f, t, c in Task { await model.showUsage(f, t, c) } })
            }
        }
        Section {
            // Accounts and keys (#2329): Claude's sign-in and key, Mistral, Google.
            if let claude = state.claude {
                NavigationLink { AccountsKeysView(api: home.api) { Task { await model.reload() } } } label: {
                    LabeledContent(tr("Accounts and keys"), value: claude)
                }
                .accessibilityIdentifier("accounts-keys")
            }
            // Voice conversation (ADR 328, #2334): the ElevenLabs key and the voice, from a botdot that offers it.
            VoiceRow(setup: home.voice)
            if state.showsBackups { BackupsRow(model: model, state: state) }
            if let update = state.update { UpdatesRow(model: model, state: state, update: update) }
            NotificationsRow()
            // "Subscription" (ADR 234): a managed machine's billing page, in Safari.
            if let page = state.subscription, let url = URL(string: page) {
                Button(tr("Subscription")) { openURL(url) }.accessibilityIdentifier("subscription")
            }
            if let on = state.feedbackToDevelopers { FeedbackSwitch(model: model, on: on.boolValue) }
            if state.showsSignIns { SignInsRow(app: app, server: home.api.baseUrl) }
            if state.showsAdvanced {
                Toggle(tr("Advanced"), isOn: Binding(get: { state.advanced }, set: { on in Task { await model.setAdvanced(on) } }))
            }
            if let line = state.versionLine(appVersion: VersionRow.app) { VersionRow(line: line) }
            Button { app.otherAddress() } label: {
                LabeledContent(tr("botdot's address"), value: state.address)
            }
            .foregroundStyle(.primary)
            // App Review 5.1.1(i): the privacy policy, linked inside the app too.
            Link(tr("Privacy policy"), destination: Legal.privacyPolicy).accessibilityIdentifier("privacy-policy")
        }
        if let deletion { Section(tr("Delete account")) { DeleteAccountRow(offer: deletion, api: home.api, deleted: deleted) } }
    }
}

/// What's new: each note's title and its points, as Android's WhatsNewEntries (the newest open, the rest by a tap).
struct WhatsNewNotes: View {
    let entries: [WhatsNew.Entry]

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            if let line = WhatsNew.shared.countLine(entries: entries) {
                Text(line).font(.footnote).foregroundStyle(.secondary)
            }
            ForEach(Array(entries.enumerated()), id: \.element.id) { i, e in
                if WhatsNew.shared.openAtFirst(index: Int32(i)) {
                    VStack(alignment: .leading, spacing: 4) {
                        Text(e.title).font(.subheadline.weight(.semibold))
                        ForEach(e.points, id: \.self) { Text("• " + $0).font(.subheadline) }
                    }
                } else {
                    DisclosureGroup(e.title) {
                        ForEach(e.points, id: \.self) { Text("• " + $0).font(.subheadline) }
                    }
                    .font(.subheadline.weight(.semibold))
                }
            }
        }
    }
}
