import SwiftUI
import BotdotShared

/// The first run's model setup, as Android's ModelSetupScreen (#2329): shown in Home's place while botdot asks for it
/// (SetupInfo.opensModelSetup). "Choose one model connection" (or "Model connected"), the connections to make, the
/// unused ones folded under Other connections once one works, those this botdot can't offer under Unavailable
/// connections, and the Chief's name with Meet your Chief of Staff. Claude's settings open Accounts and keys. Which
/// connections show, and where, is the shared layer's (ModelConnectionsState.setupChoices).
struct ModelSetupView: View {
    let app: AppModel
    let server: String
    let api: Api
    @State private var model: ModelConnectionsModel?
    @State private var name = ""
    @State private var claudeOpen = false
    @State private var otherOpen = false

    var body: some View {
        NavigationStack {
            Form {
                if let model, let state = model.state {
                    content(model, state)
                } else {
                    ProgressView().frame(maxWidth: .infinity)
                }
            }
            .navigationTitle(tr("Setup"))
            .navigationBarTitleDisplayMode(.inline)
            .navigationDestination(isPresented: $claudeOpen) {
                if let model { AccountsKeysView(model: model) { Task { await model.load() } } }
            }
        }
        .task {
            guard model == nil else { return }
            let made = ModelConnectionsModel(api: api, zone: TimeZone.current.identifier)
            made.start()
            model = made
            await made.open()
            // Only connections this app can't draw yet (#2330): Home, as before, rather than a setup with nothing to tap.
            if let state = made.state, !state.connected, state.setupChoices?.offersAny(drawn: Self.drawn) == false {
                app.modelSetupDone(server)
            }
        }
    }

    @ViewBuilder
    private func content(_ model: ModelConnectionsModel, _ state: ModelConnectionsState) -> some View {
        if !state.error.isEmpty {
            Section {
                Text(state.error).foregroundStyle(.red).accessibilityIdentifier("error")
                if state.showsRetry { Button(tr("Try again")) { Task { await model.load() } } }
            }
        }
        if let title = state.setupTitle, let choices = state.setupChoices {
            Section {
                Text(title).font(.headline).accessibilityAddTraits(.updatesFrequently)
                if state.connected { finish(model, state) }
            }
            ForEach(choices.main, id: \.self) { choice(model, state, $0) }
            if !choices.other.isEmpty {
                Section {
                    Button { otherOpen.toggle() } label: {
                        HStack {
                            Text(tr("Other connections"))
                            Spacer()
                            Image(systemName: otherOpen ? "chevron.up" : "chevron.down").foregroundStyle(.secondary)
                        }
                    }
                    .foregroundStyle(.primary)
                }
                if otherOpen { ForEach(choices.other, id: \.self) { choice(model, state, $0) } }
            }
            if !choices.unavailable.isEmpty {
                Section {
                    DisclosureGroup(tr("Unavailable connections")) {
                        ForEach(Array(choices.unavailable.enumerated()), id: \.offset) { _, u in
                            VStack(alignment: .leading, spacing: 4) {
                                if let t = u.title { Text(t) }
                                Text(u.reason).font(.footnote).foregroundStyle(.secondary)
                            }
                        }
                    }
                }
            }
            if !state.connected { Section { finish(model, state) } }
        }
    }

    /// The connections the iPhone has controls for.
    static let drawn: [ModelConnection] = [.mistral, .google, .claude]

    /// One connection; those with controls on the iPhone. ChatGPT, the OpenAI project key and custom connections come
    /// with #2330.
    @ViewBuilder
    private func choice(_ model: ModelConnectionsModel, _ state: ModelConnectionsState, _ account: ModelConnection) -> some View {
        switch account {
        case .mistral:
            KeyControls(model: model, state: state, account: .mistral, title: "Mistral", line: state.hint(of: .mistral))
        case .google:
            GoogleControls(model: model, state: state, line: state.hint(of: .google))
        case .claude:
            Section {
                Text("Claude")
                if let error = state.setup?.claude.error, !error.isEmpty { Text(error).foregroundStyle(.red) }
                Button(tr("Claude settings")) { claudeOpen = true }.accessibilityIdentifier("claude-settings")
            }
        case .openaiKey, .chatgpt, .custom:
            EmptyView()
        }
    }

    /// The Chief's name on the first run, and the button that ends Setup.
    @ViewBuilder
    private func finish(_ model: ModelConnectionsModel, _ state: ModelConnectionsState) -> some View {
        if state.asksName {
            TextField(tr("Chief of Staff name (optional)"), text: $name, prompt: Text(ChiefName.shared.role))
                .onChange(of: name) { _, now in if now.count > Int(ChiefName.shared.MAX) { name = String(now.prefix(Int(ChiefName.shared.MAX))) } }
                .accessibilityIdentifier("chief-name")
        }
        Button {
            let given = name
            Task { if await model.run({ try await $0.finish(name: given) }) { app.modelSetupDone(server) } }
        } label: {
            Text(state.finishLabel).frame(maxWidth: .infinity)
        }
        .buttonStyle(.borderedProminent)
        .disabled(!state.canFinish)
        .accessibilityIdentifier("finish-setup")
    }
}
