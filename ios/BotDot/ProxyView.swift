import SwiftUI
import Observation
import BotdotShared

extension ProxiesStore: @retroactive @unchecked Sendable {}
extension ProxiesState: @retroactive @unchecked Sendable {}
extension ProxyForm: @retroactive @unchecked Sendable {}
extension ProxyTest: @retroactive @unchecked Sendable {}

/// Settings → Proxy (ADR 171): the shared layer's ProxiesStore and the state it pushes.
@MainActor
@Observable
final class ProxyModel {
    private(set) var state = ProxiesState(list: nil, testing: [], savedAt: 0, error: nil)
    let store: ProxiesStore
    private var watching: Kotlinx_coroutines_coreJob?

    init(home: HomeStore) {
        store = ProxiesStore(home: home)
        watching = store.watch { [weak self] state in
            MainActor.assumeIsolated { self?.state = state }
        }
        Task { try? await store.load() }
    }

    deinit {
        store.close()
    }

    func setDefault(_ id: String) async { try? await store.setDefault(id: id) }
    func test(_ id: String) async { try? await store.test(id: id) }
    func testForm(_ form: ProxyForm, _ id: String?) async -> ProxyTest? { try? await store.testForm(form: form, id: id) }
    func save(_ form: ProxyForm, _ id: String?) async -> Bool { (try? await store.save(form: form, id: id))?.boolValue ?? false }
    func remove(_ id: String) async -> Bool { (try? await store.remove(id: id))?.boolValue ?? false }
}

/// The Proxy row of Settings, with Advanced on: the proxy the bots use, opening the account's proxies.
struct ProxyRow: View {
    let home: HomeStore
    @State private var model: ProxyModel?

    var body: some View {
        NavigationLink {
            if let model { ProxyView(model: model) }
        } label: {
            LabeledContent(tr("Proxy"), value: model?.state.list == nil ? "" : model?.state.value ?? "")
        }
        .accessibilityIdentifier("proxy")
        .task { if model == nil { model = ProxyModel(home: home) } }
    }
}

/// The account's proxies, as Android's ProxySection: Bots use, each proxy with its last test and Test, a tap to change
/// one, and Add proxy.
struct ProxyView: View {
    let model: ProxyModel
    @State private var editing: Editing?

    /// The form open: for a new proxy (`proxy` nil) or for one to change.
    struct Editing: Identifiable {
        let id = UUID()
        let proxy: Proxy?
    }

    var body: some View {
        Form {
            if let error = model.state.error { Text(error).foregroundStyle(.red) }
            if let list = model.state.list, !list.proxies.isEmpty {
                Section {
                    Picker(tr("Bots use"), selection: Binding(get: { list.`default` }, set: { to in Task { await model.setDefault(to) } })) {
                        ForEach(model.state.choices, id: \.id) { Text($0.label).tag($0.id) }
                    }
                }
                Section {
                    ForEach(list.proxies, id: \.id) { x in
                        HStack(spacing: 12) {
                            Circle().fill(dot(x.lastTest)).frame(width: 8, height: 8)
                            Button { editing = Editing(proxy: x) } label: {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(x.name).lineLimit(1)
                                    Text(ProxiesDesk.companion.line(x: x)).font(.footnote)
                                        .foregroundStyle(x.lastTest.map { $0.ok } == false ? .red : .secondary).lineLimit(1)
                                }
                                .frame(maxWidth: .infinity, alignment: .leading)
                            }
                            .foregroundStyle(.primary)
                            .accessibilityHint(tr("Edit"))
                            Button(tr("Test")) { Task { await model.test(x.id) } }
                                .buttonStyle(.bordered)
                                .disabled(model.state.isTesting(id: x.id))
                        }
                    }
                }
            }
            Section {
                Button(tr("Add proxy")) { editing = Editing(proxy: nil) }.accessibilityIdentifier("add-proxy")
            }
        }
        .navigationTitle(tr("Proxy"))
        .navigationBarTitleDisplayMode(.inline)
        .sheet(item: $editing) { e in ProxyFormView(model: model, proxy: e.proxy) }
    }
}

/// A test's dot: grey untested, green working, red not.
private func dot(_ t: ProxyTest?) -> Color {
    guard let t else { return .secondary }
    return t.ok ? .green : .red
}

/// Add a proxy or change one: a pasted address in Host fills the rest; Test tries it as typed; Remove asks first.
private struct ProxyFormView: View {
    let model: ProxyModel
    let proxy: Proxy?
    @State private var form: ProxyForm
    @State private var result: ProxyTest?
    @State private var busy = false
    @State private var askRemove = false
    @Environment(\.dismiss) private var dismiss

    init(model: ProxyModel, proxy: Proxy?) {
        self.model = model
        self.proxy = proxy
        _form = State(initialValue: ProxiesDesk.companion.form(x: proxy))
        _result = State(initialValue: proxy?.lastTest)
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField(tr("Name"), text: Binding(get: { form.name }, set: { form = ProxiesDesk.companion.typedName(f: form, typed: $0) }))
                    Picker(tr("Proxy"), selection: Binding(get: { form.type }, set: { form = ProxiesDesk.companion.typedType(f: form, type: $0) })) {
                        ForEach(ProxiesDesk.companion.TYPES, id: \.id) { Text($0.label).tag($0.id) }
                    }
                    .pickerStyle(.segmented)
                    TextField(tr("Host"), text: Binding(get: { form.host }, set: { form = ProxiesDesk.companion.typedHost(f: form, typed: $0) }))
                        .keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
                    TextField(tr("Port"), text: Binding(get: { form.port }, set: { form = ProxiesDesk.companion.typedPort(f: form, typed: $0) }))
                        .keyboardType(.numberPad)
                    TextField(tr("Login"), text: Binding(get: { form.username }, set: { form = ProxiesDesk.companion.typedLogin(f: form, typed: $0) }))
                        .textInputAutocapitalization(.never).autocorrectionDisabled()
                    SecureField(tr("Password"), text: Binding(get: { form.password }, set: { form = ProxiesDesk.companion.typedPassword(f: form, typed: $0) }),
                                prompt: proxy?.hasPassword == true ? Text("••••••••") : nil)
                }
                Section {
                    if let result {
                        HStack(spacing: 8) {
                            Circle().fill(dot(result)).frame(width: 8, height: 8)
                            Text(ProxiesDesk.companion.testLine(t: result)).font(.footnote)
                        }
                    }
                    Button(tr("Test")) {
                        busy = true
                        Task { result = await model.testForm(form, proxy?.id); busy = false }
                    }
                    .disabled(!ProxiesDesk.companion.ready(f: form) || busy)
                    if proxy != nil {
                        Button(tr("Remove"), role: .destructive) { askRemove = true }
                    }
                }
                if let error = model.state.error { Text(error).foregroundStyle(.red) }
            }
            .navigationTitle(proxy == nil ? tr("Add proxy") : tr("Edit proxy"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button(tr("Cancel")) { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button(tr("Save")) {
                        busy = true
                        Task {
                            if await model.save(form, proxy?.id) { dismiss() }
                            busy = false
                        }
                    }
                    .disabled(!ProxiesDesk.companion.ready(f: form) || busy)
                }
            }
            .alert(tr("Remove {name}?", ["name": proxy?.name ?? ""]), isPresented: $askRemove) {
                Button(tr("Remove"), role: .destructive) {
                    Task { if let id = proxy?.id, await model.remove(id) { dismiss() } }
                }
                Button(tr("Cancel"), role: .cancel) {}
            }
        }
    }
}
