import SwiftUI
import UniformTypeIdentifiers
import BotdotShared

/// Passwords, as the Android app's Vault: what it holds, Bitwarden's setup, unlock, or its line with Sync and Lock; the
/// entries without a category first, then a heading for each category that folds it, a search field once the list is
/// longer than eight, a login's editor (Add, or a tap on a login), who may use a card, an identity, an SSH key or a file
/// (a tap on it), and with Bitwarden open ＋ File and ＋ SSH key. Pull down to read it again.
struct VaultView: View {
    @State private var vault: VaultModel
    @State private var editing: Editing?
    @State private var master = ""
    @State private var unlocking = false
    @State private var unlockError: String?
    @State private var removing: SecretFilePlace?

    init(api: Api, settings: Settings) {
        _vault = State(initialValue: VaultModel(api: api, settings: settings))
    }

    /// The sheet that is open: a login's editor (new or saved), who may use an entry, a new SSH key or file, or the
    /// public key of the SSH key just added.
    enum Editing: Identifiable {
        case new
        case saved(VaultItem)
        case bots(VaultItem)
        case sshKey
        case file
        case publicKey(VaultItem)
        var id: String {
            switch self {
            case .new: "new"
            case .saved(let i): "saved:" + i.id
            case .bots(let i): "bots:" + i.id
            case .sshKey: "ssh-key"
            case .file: "file"
            case .publicKey(let i): "public:" + i.id
            }
        }
    }

    var body: some View {
        List {
            if let error = vault.state?.error ?? vault.error {
                Text(error).foregroundStyle(.red).accessibilityIdentifier("error")
            }
            if let state = vault.state, state.items != nil || state.bitwarden != nil {
                Section { Text(state.intro).font(.subheadline).foregroundStyle(.secondary) }
                if state.needsInstall {
                    Text(tr("To use Bitwarden, install its command-line tool on botdot's computer first (brew install bitwarden-cli)."))
                        .font(.subheadline).foregroundStyle(.secondary)
                }
                if state.needsSetup { BitwardenSetup(vault: vault) }
                if state.locked { unlock }
                if let line = state.bitwardenLine { bitwarden(line) }
                if let e = state.bitwardenError { Text(e).font(.footnote).foregroundStyle(.red) }
                if !state.locked { entries(state) }
            } else if vault.state?.error == nil {
                ProgressView().frame(maxWidth: .infinity)
            }
        }
        .modifier(Search(shows: vault.state?.showsSearch == true, query: $vault.query))
        .refreshable { await vault.refresh() }
        .navigationTitle(tr("Passwords"))
        .navigationBarTitleDisplayMode(.inline)
        .overlay(alignment: .bottom) { Notice(text: $vault.notice) }
        .task { await vault.start() }
        .onDisappear { vault.stop() }
        .sheet(item: $editing) { e in
            if let state = vault.state {
                switch e {
                case .new: LoginEditor(vault: vault, state: state, item: nil)
                case .saved(let i): LoginEditor(vault: vault, state: state, item: i)
                case .bots(let i): ItemBotsEditor(vault: vault, state: state, item: i)
                case .sshKey: SshKeyEditor(vault: vault, bots: state.bots) { editing = .publicKey($0) }
                case .file: FileEditor(vault: vault, bots: state.bots)
                case .publicKey(let i): PublicKeySheet(key: i)
                }
            }
        }
        .alert(tr("Remove the file?"), isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } }), presenting: removing) { f in
            Button(tr("Remove"), role: .destructive) { Task { await vault.removeFile(f) } }
            Button(tr("Cancel"), role: .cancel) {}
        } message: { f in
            Text(Vault.shared.removeFileWords(f: f))
        }
    }

    /// Bitwarden open: its account, how many entries and when it synced, with Sync and Lock.
    private func bitwarden(_ line: String) -> some View {
        HStack {
            Text(vault.working ?? line).font(.caption).foregroundStyle(.secondary)
            Spacer()
            Button(tr("Sync")) { Task { await vault.sync() } }.buttonStyle(.borderless)
            Button(tr("Lock")) { Task { await vault.lock() } }.buttonStyle(.borderless)
        }
        .disabled(vault.working != nil)
    }

    @ViewBuilder
    private func entries(_ state: VaultState) -> some View {
        ForEach(vault.sections, id: \.category) { s in
            if s.category.isEmpty {
                Section { rows(s.items, state) }
            } else {
                Section {
                    if s.open { rows(s.items, state) }
                } header: {
                    Button {
                        Task { await vault.toggle(s.category) }
                    } label: {
                        HStack {
                            Text(s.category).lineLimit(1)
                            Spacer()
                            Image(systemName: "chevron.right").rotationEffect(.degrees(s.open ? 90 : 0))
                        }
                        .contentShape(.rect)
                    }
                    .buttonStyle(.plain)
                    .accessibilityValue(s.open ? "" : tr("Folded"))
                }
            }
        }
        if state.noMatches(query: vault.query) {
            Text(tr("No matches")).foregroundStyle(.secondary).frame(maxWidth: .infinity)
        }
        if let empty = state.empty {
            Text(empty).font(.subheadline).foregroundStyle(.secondary)
        }
        Section {
            Button("＋ " + tr("Add")) { editing = .new }.accessibilityIdentifier("add")
            if state.addsFiles { Button("＋ " + tr("File")) { editing = .file }.accessibilityIdentifier("add-file") }
            if state.addsSshKeys { Button("＋ " + tr("SSH key")) { editing = .sshKey }.accessibilityIdentifier("add-ssh-key") }
        }
    }

    private func rows(_ items: [VaultItem], _ state: VaultState) -> some View {
        ForEach(items, id: \.id) { i in
            VStack(alignment: .leading, spacing: 4) {
                Button {
                    editing = state.picksBots(i: i) ? .bots(i) : .saved(i)
                } label: {
                    VaultRow(item: i, lines: state.lines(i: i), bots: state.botsLine(i: i))
                }
                .buttonStyle(.borderless).tint(.primary)
                // Where botdot keeps it in a file (#253), each with its own "Remove the file".
                ForEach(Array(zip(i.placedIn, state.placed(i: i))), id: \.0.id) { place, line in
                    HStack {
                        Text(line).font(.caption).foregroundStyle(.secondary)
                        Spacer()
                        Button(tr("Remove the file"), role: .destructive) { removing = place }.buttonStyle(.borderless).font(.caption)
                    }
                }
            }
        }
    }

    private var unlock: some View {
        Section {
            SecureField(tr("Master password"), text: $master).textContentType(.password)
            if let unlockError { Text(unlockError).foregroundStyle(.red) }
            Button(unlocking ? tr("Unlocking…") : tr("Unlock")) {
                let typed = master
                master = ""
                unlocking = true
                Task {
                    unlockError = await vault.unlock(typed)
                    unlocking = false
                }
            }
            .disabled(master.isEmpty || unlocking)
        } header: {
            Text("🛡 " + tr("Bitwarden is locked"))
        } footer: {
            Text(tr("The master password is only kept in botdot's memory, never saved."))
        }
    }

    /// The search field, only above a list longer than eight.
    private struct Search: ViewModifier {
        let shows: Bool
        @Binding var query: String
        func body(content: Content) -> some View {
            if shows { content.searchable(text: $query, prompt: tr("Search")) } else { content }
        }
    }
}

/// One entry: its kind's mark and its name, the lines the shared layer writes for it, that Bitwarden asks for the master
/// password again for it, and which bots may use it.
struct VaultRow: View {
    let item: VaultItem
    let lines: [String]
    let bots: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text("\(Vault.shared.icon(kind: item.kind, unknown: "🔑")) \(item.name)").font(.body)
            ForEach(Array(lines.enumerated()), id: \.offset) { _, l in
                Text(l).font(.subheadline).foregroundStyle(.secondary)
            }
            if item.reprompt {
                Text(tr("Asks for the master password again in Bitwarden, so bots can't use it.")).font(.caption).foregroundStyle(.tertiary)
            }
            if let bots { Text(bots).font(.caption).foregroundStyle(.tertiary) }
        }
        .multilineTextAlignment(.leading)
        .padding(.vertical, 2)
        .frame(maxWidth: .infinity, alignment: .leading)
        .contentShape(.rect)
        .accessibilityElement(children: .combine)
    }
}

/// Connects Bitwarden (its API key), as Android's BitwardenSetup: bitwarden.com, bitwarden.eu or a self-hosted one at
/// its address, client_id and client_secret. The secret is sent once and cleared at once.
private struct BitwardenSetup: View {
    let vault: VaultModel
    @State private var server = "us"
    @State private var url = ""
    @State private var clientId = ""
    @State private var secret = ""
    @State private var busy = false
    @State private var error: String?

    var body: some View {
        Section {
            Picker(tr("Server"), selection: $server) {
                ForEach(Vault.shared.bitwardenServers(), id: \.first) { p in
                    Text(String(p.second ?? "")).tag(String(p.first ?? ""))
                }
            }
            .pickerStyle(.segmented)
            if server == "custom" {
                TextField(tr("Address"), text: $url, prompt: Text(verbatim: "https://vault.example.com"))
                    .keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
            }
            TextField(text: $clientId, prompt: Text(verbatim: "client_id")) { Text(verbatim: "client_id") }
                .textInputAutocapitalization(.never).autocorrectionDisabled()
            SecureField(text: $secret, prompt: Text(verbatim: "client_secret")) { Text(verbatim: "client_secret") }
            if let error { Text(error).foregroundStyle(.red) }
            Button(busy ? tr("Connecting…") : tr("Connect Bitwarden")) { connect() }
                .disabled(busy || !Vault.shared.canConnect(server: server, url: url, clientId: clientId, clientSecret: secret))
        } header: {
            Text(tr("Use your Bitwarden"))
        } footer: {
            Text(Vault.shared.SETUP_WORDS)
        }
    }

    private func connect() {
        let sent = secret
        secret = ""
        busy = true
        Task {
            error = await vault.setUp(server: server, url: url, clientId: clientId, secret: sent)
            busy = false
        }
    }
}

/// The bots of the account to tick, each with its emoji and name.
private struct BotTicks: View {
    let bots: [Bot]
    @Binding var chosen: Set<String>

    var body: some View {
        ForEach(bots, id: \.id) { b in
            Toggle("\(b.emoji) \(b.name)", isOn: Binding(get: { chosen.contains(b.id) }, set: { on in
                if on { chosen.insert(b.id) } else { chosen.remove(b.id) }
            }))
        }
    }
}

/// The Category field of an editor (ADR 213), with the categories in use that hold what is typed to pick from.
private struct CategoryField: View {
    let state: VaultState
    @Binding var category: String

    var body: some View {
        Labeled(tr("Category")) {
            TextField(tr("Category"), text: Binding(get: { category }, set: { category = VaultLogin.companion.of(item: nil).categorized(typed: $0).category }), prompt: Text(""))
        }
        let picks = state.suggestions(typed: category)
        if !picks.isEmpty {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack {
                    ForEach(picks, id: \.self) { c in
                        Button(c) { category = c }.buttonStyle(.bordered).buttonBorderShape(.capsule)
                    }
                }
            }
        }
    }
}

/// Which bots may use a card, an identity, an SSH key or a file, and its category; its details change in Bitwarden.
private struct ItemBotsEditor: View {
    let vault: VaultModel
    let state: VaultState
    let item: VaultItem
    @Environment(\.dismiss) private var dismiss
    @State private var chosen: Set<String>
    @State private var category: String
    @State private var error: String?
    @State private var busy = false

    init(vault: VaultModel, state: VaultState, item: VaultItem) {
        self.vault = vault
        self.state = state
        self.item = item
        _chosen = State(initialValue: Set(item.allowedBots))
        _category = State(initialValue: item.category)
    }

    var body: some View {
        NavigationStack {
            Form {
                Section { Text(state.botsHint(i: item)).font(.subheadline).foregroundStyle(.secondary) }
                if state.categories { Section { CategoryField(state: state, category: $category) } }
                Section { BotTicks(bots: state.bots, chosen: $chosen) }
                if let error { Text(error).foregroundStyle(.red).accessibilityIdentifier("error") }
            }
            .navigationTitle("\(Vault.shared.icon(kind: item.kind, unknown: "")) \(item.name)")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button(tr("Cancel")) { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button(busy ? tr("Saving…") : tr("Save")) { save() }.disabled(busy)
                }
            }
        }
    }

    private func save() {
        busy = true
        Task {
            if let refused = await vault.setBots(item, bots: Array(chosen), category: category) {
                error = refused
                busy = false
            } else {
                dismiss()
            }
        }
    }
}

/// Adds an SSH key (#160): an OpenSSH private key pasted or read from its file, or none, and botdot makes a new one.
/// The key goes to botdot once and is never shown again; its public key is shown next.
private struct SshKeyEditor: View {
    let vault: VaultModel
    let bots: [Bot]
    let added: (VaultItem) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var name = ""
    @State private var key = ""
    @State private var chosen: Set<String> = []
    @State private var error: String?
    @State private var busy = false
    @State private var picking = false
    @State private var generating = false
    /// A pasted key was refused and cleared: Add waits for the key again, never generating one in its place.
    @State private var keyRefused = false

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Labeled(tr("Name")) {
                        TextField(tr("Name"), text: Binding(get: { name }, set: { name = String($0.prefix(100)) }), prompt: Text(tr("Home servers")))
                    }
                    Labeled(tr("Private key")) {
                        TextField(tr("Private key"), text: $key, prompt: Text(verbatim: "-----BEGIN OPENSSH PRIVATE KEY-----"), axis: .vertical)
                            .lineLimit(3...6).font(.body.monospaced()).privacySensitive()
                            .textInputAutocapitalization(.never).autocorrectionDisabled()
                    }
                    Button(tr("Pick its file")) { picking = true }
                } footer: {
                    Text(tr("OpenSSH format, without a passphrase. Leave it empty to generate a new key. It is saved in your Bitwarden's bot-dot folder: bots use it for SSH from the account's computer and never see it."))
                }
                Section(tr("Bots that may use it")) { BotTicks(bots: bots, chosen: $chosen) }
                if let error { Text(error).foregroundStyle(.red).accessibilityIdentifier("error") }
            }
            .navigationTitle("🗝️ " + tr("Add an SSH key"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button(tr("Cancel")) { key = ""; dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    let given = keyRefused || !key.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                    Button(busy ? (generating ? tr("Generating a key…") : tr("Adding the key…")) : given ? tr("Add key") : tr("Generate new key")) { add() }
                        .disabled(busy || name.trimmingCharacters(in: .whitespaces).isEmpty || (keyRefused && key.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty))
                }
            }
            .fileImporter(isPresented: $picking, allowedContentTypes: [.item]) { read($0) }
        }
    }

    private func add() {
        let sent = key
        key = "" // the private key is in this send only: refused, it is pasted or picked again
        generating = sent.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        busy = true
        Task {
            switch await vault.addSshKey(name: name, key: sent, bots: Array(chosen)) {
            case .success(let made):
                vault.notice = generating ? tr("Key made") : tr("Key added")
                added(made)
            case .failure(let refused):
                error = refused.localizedDescription
                keyRefused = !generating
                busy = false
            }
        }
    }

    /// The key read from the file the owner picked: at most 64 KB, its text as it is; its name names the key when empty.
    private func read(_ picked: Result<URL, Error>) {
        guard case .success(let url) = picked else { return }
        let open = url.startAccessingSecurityScopedResource()
        defer { if open { url.stopAccessingSecurityScopedResource() } }
        if let size = try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize, let big = Vault.shared.sshKeyFileError(bytes: Int64(size)) {
            error = big
            return
        }
        guard let data = try? Data(contentsOf: url) else {
            error = tr("Couldn't read that file.")
            return
        }
        if let big = Vault.shared.sshKeyFileError(bytes: Int64(data.count)) {
            error = big
            return
        }
        key = String(decoding: data, as: UTF8.self)
        if name.trimmingCharacters(in: .whitespaces).isEmpty { name = String(url.lastPathComponent.prefix(100)) }
        error = nil
    }
}

/// Adds a file (#157): any file the owner picks, at most 64 KB, sent once; only its name and size are shown again.
private struct FileEditor: View {
    let vault: VaultModel
    let bots: [Bot]
    @Environment(\.dismiss) private var dismiss
    @State private var name = ""
    @State private var picked: (name: String, data: Data)?
    @State private var chosen: Set<String> = []
    @State private var error: String?
    @State private var busy = false
    @State private var picking = false

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Button(picked.map { "\($0.name) · \(VaultTypes.shared.fileSize(bytes: Int64($0.data.count)))" } ?? tr("Pick the file")) { picking = true }
                    Labeled(tr("Name (optional)")) {
                        TextField(tr("Name (optional)"), text: Binding(get: { name }, set: { name = String($0.prefix(100)) }), prompt: Text(tr("GitHub App key")))
                    }
                } footer: {
                    Text(tr("Any file, at most 64 KB. Saved in your Bitwarden's bot-dot folder: bots never see what is in it, and you can't see it here again."))
                }
                Section {
                    BotTicks(bots: bots, chosen: $chosen)
                } header: {
                    Text(tr("Bots that may use it"))
                } footer: {
                    Text(VaultTypes.shared.FILE_SHARE_NOTE)
                }
                if let error { Text(error).foregroundStyle(.red).accessibilityIdentifier("error") }
            }
            .navigationTitle("📄 " + tr("Add a file"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button(tr("Cancel")) { picked = nil; dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button(busy ? tr("Adding the file…") : tr("Add file")) { add() }.disabled(busy || picked == nil)
                }
            }
            .fileImporter(isPresented: $picking, allowedContentTypes: [.item]) { read($0) }
        }
    }

    private func add() {
        guard let file = picked else { return }
        picked = nil // its bytes are in this send only: refused, it is picked again
        busy = true
        Task {
            if let refused = await vault.addFile(name: name, fileName: file.name, data: file.data, bots: Array(chosen)) {
                error = refused
                busy = false
            } else {
                dismiss()
            }
        }
    }

    /// The file the owner picked, read here: at most 64 KB.
    private func read(_ result: Result<URL, Error>) {
        guard case .success(let url) = result else { return }
        let open = url.startAccessingSecurityScopedResource()
        defer { if open { url.stopAccessingSecurityScopedResource() } }
        if let size = try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize, let big = Vault.shared.addedFileError(bytes: Int64(size)) {
            picked = nil
            error = big
            return
        }
        guard let data = try? Data(contentsOf: url) else {
            error = tr("Couldn't read that file.")
            return
        }
        if let big = Vault.shared.addedFileError(bytes: Int64(data.count)) {
            picked = nil
            error = big
            return
        }
        picked = (url.lastPathComponent, data)
        error = nil
    }
}

/// The public key of the SSH key just added, to copy into a server's authorized_keys.
private struct PublicKeySheet: View {
    let key: VaultItem
    @Environment(\.dismiss) private var dismiss
    @State private var copied = false

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Text(key.publicKey ?? "").font(.footnote.monospaced()).textSelection(.enabled)
                    if let f = key.fingerprint { Text(f).font(.caption).foregroundStyle(.secondary) }
                    Button(copied ? tr("Copied") : tr("Copy public key")) {
                        UIPasteboard.general.string = key.publicKey ?? ""
                        copied = true
                    }
                } footer: {
                    Text(tr("Saved in Bitwarden. To let it in, add its public key to ~/.ssh/authorized_keys on the server."))
                }
            }
            .navigationTitle("🗝️ " + key.name)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button(tr("Done")) { dismiss() } }
            }
        }
    }
}

/// Adds a login or changes one: its Type first, then the fields of that type, its category and its additional hosts.
/// No switch and no bots: every login is usable in its computer (ADR 177), and a bot gets one by asking (ADR 192).
struct LoginEditor: View {
    let vault: VaultModel
    let state: VaultState
    let item: VaultItem?
    @Environment(\.dismiss) private var dismiss
    @State private var name: String
    @State private var site: String
    @State private var type: String
    @State private var username: String
    @State private var secret = ""
    @State private var hosts: String
    @State private var category: String
    @State private var error: String?
    @State private var busy = false
    @State private var askDelete = false
    @State private var picking = false

    init(vault: VaultModel, state: VaultState, item: VaultItem?) {
        self.vault = vault
        self.state = state
        self.item = item
        let f = VaultLogin.companion.of(item: item)
        _name = State(initialValue: f.name)
        _site = State(initialValue: f.site)
        _type = State(initialValue: f.type)
        _username = State(initialValue: f.username)
        _hosts = State(initialValue: f.hosts)
        _category = State(initialValue: f.category)
    }

    private var form: VaultLogin {
        VaultLogin(name: name, site: site, type: type, username: username, secret: secret, hosts: hosts, category: category)
    }

    var body: some View {
        let fields = state.fields(form: form, isNew: item == nil)
        NavigationStack {
            Form {
                if state.showsType {
                    Picker(VaultTypes.shared.CONTROL, selection: Binding(get: { type }, set: { id in
                        let next = form.typed(id: id)
                        type = next.type
                        site = next.site
                    })) {
                        ForEach(state.typeIds(current: item?.type), id: \.self) { Text(state.typeLabel(id: $0)).tag($0) }
                    }
                }
                Labeled(tr("Name")) { TextField(tr("Name"), text: $name, prompt: Text("")) }
                Labeled(tr("Website or server")) {
                    TextField(tr("Website or server"), text: $site, prompt: Text("pve.example.ts.net"))
                        .keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
                }
                if let label = fields.username {
                    Labeled(label) {
                        TextField(label, text: $username, prompt: Text(""))
                            .keyboardType(.emailAddress).textInputAutocapitalization(.never).autocorrectionDisabled()
                    }
                    if type == VaultTypes.shared.GITHUB_APP {
                        Text(VaultTypes.shared.GITHUB_APP_HINT).font(.caption).foregroundStyle(.secondary)
                    }
                }
                if fields.multiline {
                    // A secret of several lines (a private key): as it is, line breaks too, or read from its file.
                    Labeled(fields.secret) {
                        TextField(fields.secret, text: $secret, prompt: Text(""), axis: .vertical)
                            .lineLimit(3...6).font(.body.monospaced()).privacySensitive()
                            .textInputAutocapitalization(.never).autocorrectionDisabled()
                    }
                    Button(tr("Pick its file")) { picking = true }
                } else {
                    Labeled(fields.secret) { SecureField(fields.secret, text: $secret, prompt: Text("")).textContentType(.password) }
                }
                if state.categories { CategoryField(state: state, category: $category) }
                Labeled(tr("Additional exact hosts")) {
                    TextField(tr("Additional exact hosts"), text: $hosts, prompt: Text("api.example.com, auth.example.com"))
                        .keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
                }
                Text(tr("Only these hosts may also receive it. Subdomains are not included automatically.")).font(.caption).foregroundStyle(.secondary)
                if let error { Text(error).foregroundStyle(.red).accessibilityIdentifier("error") }
                if item != nil {
                    Button(tr("Delete"), role: .destructive) { askDelete = true }.disabled(busy)
                }
            }
            .navigationTitle(item.map { tr("Edit {name}", ["name": $0.name]) } ?? tr("Add to Passwords"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button(tr("Cancel")) { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button(busy ? tr("Saving…") : tr("Save")) { save() }.disabled(busy || !form.canSave(isNew: item == nil))
                }
            }
            .confirmationDialog(item.map { tr("Delete {name}?", ["name": $0.name]) } ?? "", isPresented: $askDelete, titleVisibility: .visible) {
                Button(tr("Delete"), role: .destructive) { delete() }
                Button(tr("Keep"), role: .cancel) {}
            } message: {
                Text(Vault.shared.deleteWords(bitwarden: state.inBitwarden))
            }
            .fileImporter(isPresented: $picking, allowedContentTypes: [.item]) { picked in read(picked) }
        }
        .presentationDetents([.large])
    }

    private func save() {
        let sent = form
        busy = true
        Task {
            // A refused save: the server's sentence, the form as it was typed, the secret cleared (docs/api.md).
            if let refused = await vault.save(item, sent) {
                error = refused
                secret = ""
                busy = false
            } else {
                dismiss()
            }
        }
    }

    private func delete() {
        guard let item else { return }
        busy = true
        Task {
            if let refused = await vault.delete(item) {
                error = refused
                busy = false
            } else {
                dismiss()
            }
        }
    }

    /// The secret read from the file the owner picked: at most 64 KB, its text as it is.
    private func read(_ picked: Result<URL, Error>) {
        guard case .success(let url) = picked else { return }
        let open = url.startAccessingSecurityScopedResource()
        defer { if open { url.stopAccessingSecurityScopedResource() } }
        // Its size before it is read, then what was read: a file may grow meanwhile.
        if let size = try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize, let big = Vault.shared.secretFileError(bytes: Int64(size)) {
            error = big
            return
        }
        guard let data = try? Data(contentsOf: url) else {
            error = tr("Couldn't read that file.")
            return
        }
        if let big = Vault.shared.secretFileError(bytes: Int64(data.count)) {
            error = big
            return
        }
        secret = String(decoding: data, as: UTF8.self)
        error = nil
    }
}

/// A field of the editor with its label above it, which stays when the field is filled.
private struct Labeled<Field: View>: View {
    let label: String
    @ViewBuilder let field: () -> Field

    init(_ label: String, @ViewBuilder field: @escaping () -> Field) {
        self.label = label
        self.field = field
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(label).font(.caption).foregroundStyle(.secondary).accessibilityHidden(true)
            field()
        }
    }
}
