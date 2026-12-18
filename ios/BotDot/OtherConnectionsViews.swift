import SwiftUI
import BotdotShared

/// ChatGPT, as Android's ChatgptControls (#2330): each connection with its state, Continue with ChatGPT (or sign in
/// again), Check connection, Sign out and, in Settings, Allow background work; in Setup a ready connection's models to
/// use. The sign-in opens in Safari, and the address Safari is left on is pasted back: the iPhone can't listen for the
/// redirect while Safari is in front. While a sign-in waits, the shared layer reads the plan again until it ends.
struct ChatgptControls: View {
    let model: ModelConnectionsModel
    let state: ModelConnectionsState
    let inSetup: Bool
    @State private var address = ""
    @Environment(\.openURL) private var openURL

    var body: some View {
        let busy = state.busy(of: .chatgpt)
        let signingIn = state.chatgptSignInStep != nil
        Section {
            if inSetup { Text("ChatGPT") } else { LabeledContent(tr("Subscription"), value: state.chatgptSubscription) }
            ForEach(state.chatgptConnections, id: \.id) { connection in
                row(connection, busy)
            }
            signIn(busy)
            if busy { Text(tr("Checking…")).font(.footnote).foregroundStyle(.secondary) }
            ConnectionNoteText(note: state.note(of: .chatgpt))
            if let line = state.chatgptResultLine { Text(line).font(.footnote).foregroundStyle(.secondary) }
        } header: {
            // Settings' ChatGPT heading, as Claude's; Setup names it in its first row.
            if !inSetup { Text("ChatGPT") }
        }
        .task(id: signingIn) {
            if signingIn { try? await model.store.chatgptWait() }
        }
    }

    @ViewBuilder
    private func row(_ c: ChatgptConnection, _ busy: Bool) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(state.chatgptTitle(of: c))
            Text(state.chatgptStatus(of: c)).font(.footnote).foregroundStyle(.secondary)
        }
        if state.chatgptHeld(of: c), let url = URL(string: ModelConnectionsState.companion.CHATGPT_SETTINGS) {
            Button(tr("ChatGPT Settings")) { openURL(url) }
        }
        if state.chatgptOffersSignIn(of: c) {
            Button { startSignIn(c.id, consent: state.chatgptAsksConsent(of: c)) } label: { ChatgptSignInLabel() }.disabled(busy)
        } else if state.chatgptOffersCheck(of: c) {
            Button(tr("Check connection")) { Task { _ = await model.run { try await $0.chatgptCheck(id: c.id) } } }.disabled(busy)
        }
        if state.chatgptOffersSignOut(of: c) {
            Button(tr("Sign out"), role: .destructive) { Task { _ = await model.run { try await $0.chatgptSignOut(id: c.id) } } }.disabled(busy)
        }
        if state.chatgptOffersBackground(of: c, inSetup: inSetup) {
            Toggle(tr("Allow background work"), isOn: Binding(get: { c.background }, set: { allowed in
                Task { _ = await model.run { try await $0.chatgptBackground(id: c.id, allowed: allowed) } }
            }))
            .disabled(busy)
        }
        if inSetup {
            ForEach(state.chatgptSetupModels(of: c), id: \.id) { m in
                Button(m.label) { Task { _ = await model.run { try await $0.chatgptUse(model: m.id) } } }
                    .disabled(busy || m.chosen)
            }
        }
    }

    @ViewBuilder
    private func signIn(_ busy: Bool) -> some View {
        switch state.chatgptSignInStep {
        case .waiting:
            // An app of the owner's answers the redirect: nothing to paste, unless the owner wants to.
            Text(tr("Waiting for ChatGPT sign-in")).foregroundStyle(.secondary)
            openPage
            Button(tr("Paste the address instead")) { model.store.chatgptPasteInstead() }
            cancel(busy)
        case .paste:
            Text(tr("After you approve, your browser shows a page that does not load. Copy its address and paste it here."))
                .font(.footnote).foregroundStyle(.secondary)
            openPage
            TextField(tr("Paste the address from your browser's address bar"), text: $address)
                .keyboardType(.URL)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .disabled(busy)
                .accessibilityIdentifier("chatgpt-address")
            Button(tr("Finish sign-in")) {
                let typed = address
                Task { if await model.run({ try await $0.chatgptPaste(address: typed) }) { address = "" } }
            }
            .disabled(busy || address.trimmingCharacters(in: .whitespaces).isEmpty)
            cancel(busy)
        case .elsewhere:
            Text(tr("Open the sign-in link on the computer running botdot.")).font(.footnote).foregroundStyle(.secondary)
            if let link = state.chatgptLink, let url = URL(string: link) {
                ShareLink(tr("Share sign-in link"), item: url)
            }
            cancel(busy)
        case nil:
            Button { startSignIn(nil, consent: false) } label: { ChatgptSignInLabel() }
                .disabled(busy)
                .accessibilityIdentifier("chatgpt-sign-in")
        }
    }

    @ViewBuilder
    private var openPage: some View {
        if let link = state.chatgptLink, let url = URL(string: link) {
            Button(tr("Open the sign-in page")) { openURL(url) }
        }
    }

    private func cancel(_ busy: Bool) -> some View {
        Button(tr("Cancel")) { address = ""; Task { _ = await model.run { try await $0.chatgptCancel() } } }.disabled(busy)
    }

    /// Starts a sign-in; its page opens from "Open the sign-in page", as on Android.
    private func startSignIn(_ id: String?, consent: Bool) {
        Task { _ = await model.run { try await $0.chatgptSignIn(id: id, consent: consent) } }
    }
}

/// OpenAI's Sign in with ChatGPT mark and words, as Android's ChatgptSignInLabel.
private struct ChatgptSignInLabel: View {
    var body: some View {
        Label {
            Text(tr("Continue with ChatGPT"))
        } icon: {
            Image("ChatGPTSignIn").renderingMode(.template).resizable().frame(width: 20, height: 20)
        }
    }
}

/// Other providers for Claude Code to run on, as Android's ProviderSettings (ADR 255, ADR 267): each one saved with its
/// Remove and Connect another provider, or on an older server the one saved with Change and Remove; the box that connects
/// one is ProviderFormView.
struct ProvidersSection: View {
    let model: ModelConnectionsModel
    let state: ModelConnectionsState
    @State private var key = ""
    @State private var address = ""
    @State private var removing: String?

    var body: some View {
        let busy = state.busy(of: .providers)
        Section {
            LabeledContent(tr("Providers"), value: state.providersValue)
            if let form = state.providerForm {
                ProviderFormView(model: model, form: form, key: $key, address: $address)
            } else {
                switch state.providerMode {
                case .several:
                    ForEach(state.providerRemovals, id: \.preset) { saved in
                        Button(tr("Remove {name}", ["name": saved.name]), role: .destructive) { removing = saved.preset }.disabled(busy)
                    }
                    if let label = state.providerConnectLabel { Button(label) { open() }.disabled(busy) }
                case .onOne:
                    Button(state.providerChangeLabel) { open() }.disabled(busy)
                    Button(tr("Remove the provider"), role: .destructive) { removing = "" }.disabled(busy)
                case .offer:
                    if let label = state.providerUseLabel {
                        Button(label) { Task { _ = await model.run { try await $0.providerUse() } } }.disabled(busy)
                    }
                    Button(state.providerChangeLabel) { open() }.disabled(busy)
                case nil:
                    EmptyView()
                }
            }
            ConnectionNoteText(note: state.note(of: .providers))
        }
        .alert(state.removeProviderTitle(preset: removing ?? ""), isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } })) {
            Button(tr("Remove"), role: .destructive) {
                let preset = removing ?? ""
                Task { _ = await model.run { try await $0.providerRemove(preset: preset) } }
            }
            Button(tr("Cancel"), role: .cancel) {}
        } message: {
            Text(state.removeProviderText(preset: removing ?? ""))
        }
    }

    private func open() {
        key = ""
        address = model.store.providerOpen()
    }
}

/// The box that connects a provider, as Android's ProviderSetupForm: the provider, its address where it asks for one,
/// its key (a saved one reused when none is typed), Load models, then the main and helper models and Use it.
private struct ProviderFormView: View {
    let model: ModelConnectionsModel
    let form: ProviderForm
    @Binding var key: String
    @Binding var address: String

    var body: some View {
        Picker(tr("Provider"), selection: Binding(get: { form.preset.id }, set: { id in
            key = ""
            address = model.store.providerChoose(id: id)
        })) {
            ForEach(form.presets, id: \.id) { p in Text(form.presetLabel(of: p)).tag(p.id) }
        }
        .disabled(form.busy)
        if form.asksAddress {
            TextField(tr("Server address"), text: $address, prompt: Text(form.addressPlaceholder))
                .keyboardType(.URL)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .disabled(form.busy)
                .onChange(of: address) { model.store.providerEdited() }
        }
        if form.asksKey {
            SecureField(tr("API key"), text: $key, prompt: form.keyPlaceholder(address: address).map { Text($0) })
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .disabled(form.busy)
                .onChange(of: key) { model.store.providerEdited() }
        }
        if !form.mainOptions.isEmpty {
            NavigationLink {
                ModelPickerList(title: tr("Main model"), selected: form.main, options: form.mainOptions) { model.store.providerMain(id: $0) }
            } label: {
                LabeledContent(tr("Main model"), value: form.mainLabel)
            }
            .disabled(form.busy)
            NavigationLink {
                ModelPickerList(title: tr("Helper model"), selected: form.helper, options: form.helperOptions) { model.store.providerHelper(id: $0) }
            } label: {
                LabeledContent(tr("Helper model"), value: form.helperLabel)
            }
            .disabled(form.busy)
        }
        if !form.error.isEmpty { Text(form.error).font(.footnote).foregroundStyle(.secondary) }
        Button(form.goLabel) {
            let k = key, a = address
            Task { if await model.run({ try await $0.providerGo(key: k, address: a) }) { key = ""; address = "" } }
        }
        .disabled(!form.canGo(key: key, address: address))
        .accessibilityIdentifier("provider-go")
        Button(tr("Cancel")) { key = ""; model.store.providerClose() }.disabled(form.saving)
    }
}

/// Custom model connections, as Android's CustomResponsesControls (ADR 341, ADR 343): each one with its model, its API
/// and its state, Edit (or Reconnect) and Remove, and Add connection; the box that adds or edits one is CustomFormView.
struct CustomConnectionsSection: View {
    let model: ModelConnectionsModel
    let state: ModelConnectionsState
    @State private var removing: CustomResponsesConnection?

    var body: some View {
        let busy = state.busy(of: .custom)
        let form = state.customForm
        Section(state.customTitle) {
            ForEach(state.customConnections, id: \.id) { entry in
                VStack(alignment: .leading, spacing: 2) {
                    Text(entry.name)
                    ForEach(Array(state.customLines(of: entry).enumerated()), id: \.offset) { _, line in
                        Text(line).font(.footnote).foregroundStyle(.secondary)
                    }
                }
                if let form, form.id == entry.id {
                    CustomFormView(model: model, state: state, form: form, entry: entry)
                } else {
                    Button(state.customEditLabel(of: entry)) { model.store.customOpen(id: entry.id) }.disabled(form != nil || busy)
                    Button(tr("Remove"), role: .destructive) { removing = entry }.disabled(form != nil || busy)
                }
            }
            if let form, form.id == nil {
                CustomFormView(model: model, state: state, form: form, entry: nil)
            } else if form == nil {
                Button(tr("Add connection")) { model.store.customOpen(id: nil) }.disabled(busy).accessibilityIdentifier("custom-add")
            }
            if busy { Text(tr("Checking…")).font(.footnote).foregroundStyle(.secondary) }
            ConnectionNoteText(note: state.note(of: .custom))
        }
        .alert(removing?.name ?? "", isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } })) {
            Button(tr("Remove"), role: .destructive) {
                if let id = removing?.id { Task { _ = await model.run { try await $0.customRemove(id: id) } } }
            }
            Button(tr("Cancel"), role: .cancel) {}
        } message: {
            Text(tr("Work on this connection will wait until you choose another model."))
        }
    }
}

/// The box that adds or edits a custom connection, as Android's CustomResponsesForm: name, base URL, the API type where
/// botdot offers Chat Completions, an optional key (or the saved one removed), the model ID with Load models, and Verify
/// and save.
private struct CustomFormView: View {
    let model: ModelConnectionsModel
    let state: ModelConnectionsState
    let form: CustomForm
    @State private var name: String
    @State private var url: String
    @State private var modelID: String
    @State private var apiType: String
    @State private var key = ""
    @State private var clearKey = false

    init(model: ModelConnectionsModel, state: ModelConnectionsState, form: CustomForm, entry: CustomResponsesConnection?) {
        self.model = model
        self.state = state
        self.form = form
        _name = State(initialValue: entry?.name ?? "")
        _url = State(initialValue: entry?.baseUrl ?? "")
        _modelID = State(initialValue: entry?.model ?? "")
        _apiType = State(initialValue: entry?.protocol ?? "responses")
    }

    var body: some View {
        let idle = form.idle
        TextField(tr("Name"), text: $name).disabled(!idle)
        TextField(tr("Base URL"), text: $url)
            .keyboardType(.URL)
            .textInputAutocapitalization(.never)
            .autocorrectionDisabled()
            .disabled(!idle)
            .onChange(of: url) { model.store.customEdited() }
        if state.allowsCustomChat {
            Picker(tr("API type"), selection: $apiType) {
                ForEach(CustomForm.companion.protocols, id: \.self) { p in Text(CustomForm.companion.protocolLabel(of: p)).tag(p) }
            }
            .disabled(!idle)
        }
        SecureField(tr("API key (optional)"), text: $key)
            .textInputAutocapitalization(.never)
            .autocorrectionDisabled()
            .disabled(!idle || clearKey)
            .onChange(of: key) { model.store.customEdited() }
        if form.hasKey {
            Toggle(tr("Remove key"), isOn: $clearKey).disabled(!idle).onChange(of: clearKey) { model.store.customEdited() }
        }
        TextField(tr("Model ID"), text: $modelID)
            .textInputAutocapitalization(.never)
            .autocorrectionDisabled()
            .disabled(!idle)
        Button(tr("Load models")) {
            let u = url, k = key, c = clearKey, t = apiType
            Task { try? await model.store.customLoadModels(url: u, key: k, clearKey: c, apiType: t) }
        }
        .disabled(!form.canLoad(url: url))
        if !form.choiceOptions.isEmpty && idle {
            NavigationLink {
                ModelPickerList(title: tr("Model ID"), selected: modelID, options: form.choiceOptions) {
                    // Picked: the list closes, as on Android.
                    modelID = $0
                    model.store.customEdited()
                }
            } label: {
                LabeledContent(tr("Choose a model"), value: modelID)
            }
        }
        if form.noModels { Text(tr("No model list. Enter a model ID.")).font(.footnote).foregroundStyle(.secondary) }
        Button(tr("Verify and save")) {
            let n = name, u = url, m = modelID, k = key, c = clearKey, t = apiType
            key = ""
            Task { _ = await model.run { try await $0.customSave(name: n, url: u, model: m, key: k, clearKey: c, apiType: t) } }
        }
        .disabled(!form.canSave(name: name, url: url, model: modelID))
        .accessibilityIdentifier("custom-save")
        Button(tr("Cancel")) { model.store.customCancel() }.disabled(!idle)
        if !idle { Text(form.working).font(.footnote).foregroundStyle(.secondary).accessibilityAddTraits(.updatesFrequently) }
        if !form.error.isEmpty { Text(form.error).font(.footnote).foregroundStyle(.red).accessibilityAddTraits(.updatesFrequently) }
    }
}
