import SwiftUI
import Observation
import BotdotShared

/// Apps for one signed-in botdot: the shared layer's AppsStore and the state it pushes. Every rule and word is the
/// shared layer's (Apps, AppsDesk), as on Android's Connectors.
@MainActor
@Observable
final class AppsModel {
    private(set) var state: AppsState?
    /// "Add by address" as it stands: filled in with a server the Chief proposed, unless the owner typed in it.
    var form = ServerForm.companion.empty()
    private(set) var adding = false
    let store: AppsStore
    private var watching: [Kotlinx_coroutines_coreJob] = []

    /// [opened]: the card whose Open Apps opened the screen; its server is the one filled in.
    init(home: HomeStore, opened: String? = nil) {
        store = AppsStore(home: home, opened: opened)
    }

    func start() {
        guard watching.isEmpty else { return }
        watching = [
            store.watch { [weak self] state in MainActor.assumeIsolated { self?.state = state } },
            store.watchProposal { [weak self] proposal in MainActor.assumeIsolated { self?.offer(proposal) } },
        ]
        Task { await load() }
    }

    func stop() {
        watching.forEach { $0.cancel(cause: nil) }
        watching = []
    }

    func offer(_ proposal: ServerProposal?) { form = form.offered(proposal: proposal) }

    deinit {
        store.close() // the screen is gone for good; a screen pushed over it keeps it
    }

    func load() async { try? await store.load() }
    func search(_ query: String) async { try? await store.search(query: query) }

    /// Connect: the app's sign-in page to open in Safari; nil when it connected at once, or could not.
    func connect(_ slug: String, another: Bool = false) async -> URL? {
        guard let page = try? await store.connect(slug: slug, another: another) else { return nil }
        return URL(string: page)
    }

    func remove(_ id: String) async { try? await store.remove(id: id) }
    func forget(_ slug: String) async { try? await store.forget(slug: slug) }
    func revoke(_ action: String) async { try? await store.revoke(action: action) }
    func saveKey(_ key: String) async -> Bool { (try? await store.saveKey(key: key))?.boolValue ?? false }
    func removeKey() async { try? await store.removeKey() }
    /// Kept by botdot: the form is empty again; refused, it keeps what was typed and the notice says why.
    func addServer() async {
        adding = true
        let sent = form
        if (try? await store.addServer(form: sent))?.boolValue == true { form = form.added(sent: sent, proposal: store.proposal) }
        adding = false
    }
    func removeServer(_ id: String) async { try? await store.removeServer(id: id) }
    func setServerBots(_ id: String, _ bots: [String]) async { try? await store.setServerBots(id: id, bots: bots) }
}

/// Apps, as Android's Connectors: the Composio key at the top, the connected apps with which bots use them ("used by all
/// bots" when every bot does), what every bot may do without asking, the owner's own MCP servers (ADR 266, also without
/// a Composio key), and a search. Connect opens the app's sign-in in Safari; back in the app, the list is read again.
struct AppsView: View {
    let home: HomeStore
    /// The card whose Open Apps opened it: its MCP server is the one filled in.
    var opened: String? = nil
    @State private var model: AppsModel?
    @State private var query = ""
    @State private var key = ""
    @State private var replacing = false
    @State private var askRemove: String?
    @State private var askRemoveKey = false
    @State private var askRemoveServer: CustomServer?
    @State private var serverBots: CustomServer?
    @State private var notice: String?
    @Environment(\.openURL) private var openURL
    @Environment(\.scenePhase) private var phase

    var body: some View {
        List {
            if let model, let state = model.state, let info = state.info {
                rows(model, state, info)
            } else {
                ProgressView().frame(maxWidth: .infinity)
            }
        }
        .navigationTitle(tr("Apps"))
        .navigationBarTitleDisplayMode(.inline)
        .refreshable { await model?.load() }
        .overlay(alignment: .bottom) {
            if let notice {
                Text(notice).padding(12).background(.regularMaterial, in: .capsule).padding(.bottom, 16)
                    .accessibilityIdentifier("notice")
            }
        }
        .alert(tr("Remove this app?"), isPresented: Binding(get: { askRemove != nil }, set: { if !$0 { askRemove = nil } }), presenting: askRemove) { id in
            Button(tr("Remove"), role: .destructive) { Task { await model?.remove(id) } }
            Button(tr("Keep"), role: .cancel) {}
        } message: { _ in
            Text(tr("Bots lose access to it, unless you connect it again."))
        }
        .alert(askRemoveServer.map { tr("Remove {name}?", ["name": $0.name]) } ?? "",
               isPresented: Binding(get: { askRemoveServer != nil }, set: { if !$0 { askRemoveServer = nil } }), presenting: askRemoveServer) { s in
            Button(tr("Remove"), role: .destructive) { Task { await model?.removeServer(s.id) } }
            Button(tr("Keep"), role: .cancel) {}
        } message: { _ in
            Text(tr("Bots and your Chief of Staff lose its tools."))
        }
        .sheet(item: Binding(get: { serverBots.map(ServerPick.init) }, set: { if $0 == nil { serverBots = nil } })) { pick in
            if let model, let bots = model.state?.bots {
                ServerBotsSheet(server: pick.server, bots: bots) { picked in Task { await model.setServerBots(pick.server.id, picked) } }
            }
        }
        .alert(tr("Remove your Composio key?"), isPresented: $askRemoveKey) {
            Button(tr("Remove"), role: .destructive) { Task { await model?.removeKey() } }
            Button(tr("Keep"), role: .cancel) {}
        } message: {
            Text(tr("Apps stop working until you add another."))
        }
        .task {
            if model == nil {
                let made = AppsModel(home: home, opened: opened)
                made.start()
                model = made
            }
        }
        // Back from signing in to an app in Safari: the new connection shows.
        .onChange(of: phase) { _, now in if now == .active { Task { await model?.load() } } }
        .task(id: model?.state?.noticeId) {
            guard let text = model?.state?.notice else { return }
            notice = text
            try? await Task.sleep(for: .seconds(3))
            if notice == text { notice = nil }
        }
    }

    @ViewBuilder
    private func rows(_ model: AppsModel, _ state: AppsState, _ info: ConnectorsInfo) -> some View {
        if state.servers != nil, model.form.onTop { Section { serverForm(model) } }
        if let title = state.keyTitle {
            // No key yet, or Composio refuses it (#409): botdot makes no Composio account, so the owner pastes one.
            Section(title) { keyField(model) }
            servers(model, state)
        } else {
            Section {
                if replacing {
                    keyField(model)
                } else {
                    HStack {
                        Text(state.keyLine ?? "")
                        Spacer()
                        if state.keyChanges {
                            Button(tr("Replace")) { replacing = true }.buttonStyle(.borderless)
                            Button(tr("Remove"), role: .destructive) { askRemoveKey = true }.buttonStyle(.borderless)
                        }
                    }
                }
                if let error = info.error, !error.isEmpty { Text(error).foregroundStyle(.red) }
            }
            Section(tr("Connected")) {
                if info.connections.isEmpty && info.reconnect.isEmpty {
                    Text(tr("No apps yet. Search for one below.")).foregroundStyle(.secondary)
                }
                ForEach(info.reconnect, id: \.slug) { a in
                    HStack {
                        Text(a.name.isEmpty ? a.slug : a.name)
                        Spacer()
                        Button(tr("Connect again")) { connect(a.slug) }.buttonStyle(.borderless)
                        Button(tr("Remove")) { Task { await model.forget(a.slug) } }.buttonStyle(.borderless).foregroundStyle(.secondary)
                    }
                }
                ForEach(info.connections, id: \.id) { c in
                    HStack {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(c.app?.name ?? c.toolkit)
                            if let label = c.label { Text(label).font(.subheadline) }
                            Text(state.line(c: c)).font(.caption).foregroundStyle(state.warns(c: c) ? .orange : .secondary)
                        }
                        Spacer()
                        if state.addsAccount(c: c) {
                            Button(tr("Add account")) { connect(c.toolkit, another: true) }.buttonStyle(.borderless)
                        }
                        Button(tr("Remove"), role: .destructive) { askRemove = c.id }.buttonStyle(.borderless)
                    }
                }
            }
            if !state.everyBot.isEmpty {
                Section(tr("Always allowed for all bots")) {
                    ForEach(state.everyBot, id: \.action) { g in
                        HStack {
                            Text(g.label.isEmpty ? g.action : g.label)
                            Spacer()
                            Button(tr("Revoke")) { Task { await model.revoke(g.action) } }.buttonStyle(.borderless)
                        }
                    }
                }
            }
            servers(model, state)
            Section {
                TextField(tr("Find an app: Gmail, Notion, Slack…"), text: $query)
                    .submitLabel(.search)
                    .autocorrectionDisabled()
                    .onSubmit { Task { await model.search(query) } }
                    .accessibilityIdentifier("find")
                ForEach(state.found, id: \.slug) { a in
                    Button { connect(a.slug) } label: {
                        HStack {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(a.name.isEmpty ? a.slug : a.name).foregroundStyle(.primary)
                                if let d = a.description_, !d.isEmpty { Text(d).font(.caption).foregroundStyle(.secondary).lineLimit(2) }
                            }
                            Spacer()
                            Text(tr("Connect")).font(.callout)
                        }
                    }
                }
            }
        }
    }

    /// The owner's own MCP servers (ADR 266): each with the bots that have it, Bots… and Remove, then the form that adds one
    /// unless it stands first on the page. Nothing on a botdot that has none of it.
    @ViewBuilder
    private func servers(_ model: AppsModel, _ state: AppsState) -> some View {
        if let servers = state.servers, !(servers.isEmpty && model.form.onTop) {
            Section(tr("Your MCP servers")) {
                if servers.isEmpty {
                    Text(tr("No MCP servers yet. Add one below: a remote server whose address starts with https://."))
                        .font(.subheadline).foregroundStyle(.secondary)
                }
                ForEach(servers, id: \.id) { s in
                    HStack {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(s.name)
                            Text(s.url).font(.caption).foregroundStyle(.secondary).lineLimit(2)
                            Text(state.serverLine(s: s)).font(.caption).foregroundStyle(.secondary)
                        }
                        Spacer()
                        Button(tr("Bots…")) { serverBots = s }.buttonStyle(.borderless)
                        Button(tr("Remove"), role: .destructive) { askRemoveServer = s }.buttonStyle(.borderless)
                    }
                }
                if !model.form.onTop { serverForm(model) }
            }
        }
    }

    /// "Add by address": its row, and the form under it (ServerForm, shared with Android). Filled in with a server the Chief
    /// proposed it says so, and stands first on the page.
    @ViewBuilder
    private func serverForm(_ model: AppsModel) -> some View {
        let form = model.form
        DisclosureGroup(tr("Add by address"), isExpanded: Binding(get: { model.form.open }, set: { if $0 != model.form.open { model.form = model.form.toggled() } })) {
            if form.suggested {
                Text(tr("Your Chief of Staff suggested this one. Check the address, add its key if it needs one, then press Add."))
                    .font(.subheadline).foregroundStyle(.secondary)
            }
            TextField(tr("Name, e.g. Linear"), text: Binding(get: { model.form.name }, set: { model.form = model.form.withName(name: $0) })).autocorrectionDisabled()
            TextField("https://…/mcp", text: Binding(get: { model.form.url }, set: { model.form = model.form.withUrl(url: $0) }))
                .keyboardType(.URL).textContentType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
                .accessibilityIdentifier("server-url")
            SecureField(tr("Key, if it needs one"), text: Binding(get: { model.form.key }, set: { model.form = model.form.withKey(key: $0) })).textContentType(.password)
            HStack {
                Spacer()
                Button(tr("Add")) { Task { await model.addServer() } }
                    .buttonStyle(.borderless)
                    .disabled(model.adding || !form.canAdd)
            }
        }
    }

    /// The Composio key field: Save checks it with Composio; the link opens composio.dev in Safari.
    @ViewBuilder
    private func keyField(_ model: AppsModel) -> some View {
        SecureField(tr("Composio API key"), text: $key).textContentType(.password)
        HStack {
            Button(tr("Get a key at composio.dev")) { if let url = URL(string: Apps.shared.COMPOSIO_KEYS) { openURL(url) } }
                .buttonStyle(.borderless).foregroundStyle(.secondary)
            Spacer()
            if replacing { Button(tr("Cancel")) { replacing = false; key = "" }.buttonStyle(.borderless) }
            Button(tr("Save")) {
                let typed = key
                Task {
                    if await model.saveKey(typed) { key = ""; replacing = false }
                }
            }
            .buttonStyle(.borderless)
            .disabled(key.trimmingCharacters(in: .whitespaces).isEmpty)
        }
    }

    /// Connect: its sign-in page in Safari, or connected at once.
    private func connect(_ slug: String, another: Bool = false) {
        Task {
            if let url = await model?.connect(slug, another: another) { openURL(url) }
        }
    }
}

/// A server whose bots are being picked, as a sheet's item.
private struct ServerPick: Identifiable {
    let server: CustomServer
    var id: String { server.id }
}

/// Bots that have one of the owner's MCP servers: a row per bot, ticked when it has it; Save sends the ticked ones.
private struct ServerBotsSheet: View {
    let server: CustomServer
    let bots: [Bot]
    let save: ([String]) -> Void
    @State private var picked: Set<String>
    @Environment(\.dismiss) private var dismiss

    init(server: CustomServer, bots: [Bot], save: @escaping ([String]) -> Void) {
        self.server = server
        self.bots = bots
        self.save = save
        _picked = State(initialValue: Set(server.usedBy))
    }

    var body: some View {
        NavigationStack {
            List(bots, id: \.id) { b in
                Button {
                    if picked.contains(b.id) { picked.remove(b.id) } else { picked.insert(b.id) }
                } label: {
                    HStack {
                        Text(b.name).foregroundStyle(.primary)
                        Spacer()
                        if picked.contains(b.id) { Image(systemName: "checkmark").foregroundStyle(.tint) }
                    }
                }
                .accessibilityAddTraits(picked.contains(b.id) ? .isSelected : [])
            }
            .navigationTitle(tr("Bots that have {name}", ["name": server.name]))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button(tr("Cancel")) { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button(tr("Save")) { save(bots.map(\.id).filter(picked.contains)); dismiss() }
                }
            }
        }
        .presentationDetents([.medium, .large])
    }
}
