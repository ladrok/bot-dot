import SwiftUI
import UniformTypeIdentifiers
import BotdotShared

/// Needs you, opened from Home's Needs you card, as the Android app's screen: a card for each thing that waits, with its
/// buttons; what was answered here stays faded; pull down to refresh. After the last card it goes back by itself.
struct NeedsYouView: View {
    let home: HomeStore
    let figure: FigureDef?
    /// In Home's page on an iPad (#2415), the page's top (the Board, Today and its tabs) as its first rows, scrolled with the
    /// cards: no title of its own, Approve all over the cards where the bar would hold it, and no going back after the last.
    var top: AnyView? = nil
    private var inHome: Bool { top != nil }
    // Made when the screen opens, not each time Home draws its link: each one follows the live feed until it closes.
    @State private var model: NeedsYouModel?
    @Environment(\.dismiss) private var dismiss
    @Environment(\.openURL) private var openURL
    @Environment(\.openApps) private var openApps
    @Environment(\.scenePhase) private var phase
    @State private var asking: Asking?
    @State private var notice: String?

    /// A button whose question is on screen before its answer goes.
    struct Asking: Identifiable {
        let key: String
        let button: NeedsButton
        var id: String { key + "/" + button.id }
    }

    private func approveAll(_ label: String, _ model: NeedsYouModel, _ state: NeedsState) -> some View {
        Button(label) { Task { await model.approveAll() } }.buttonStyle(.borderedProminent).disabled(state.approving)
    }

    var body: some View {
        List {
            if let top { top.listRowSeparator(.hidden) }
            if let model, let state = model.state {
                if inHome, let label = state.approveAll {
                    approveAll(label, model, state).frame(maxWidth: .infinity, alignment: .trailing).listRowSeparator(.hidden)
                }
                if let line = state.approveAllLine {
                    Text(line).font(.caption).foregroundStyle(.secondary).frame(maxWidth: .infinity, alignment: .trailing)
                        .listRowSeparator(.hidden)
                }
                if let done = state.allDone {
                    Text(done).foregroundStyle(.secondary).listRowSeparator(.hidden)
                }
                ForEach(state.cards, id: \.key) { card in
                    NeedsCardView(card: card, figure: figure, model: model, tap: tap)
                        .padding(.leading, card.inner ? 12 : 0)
                        .listRowSeparator(.hidden)
                }
            } else {
                ProgressView().frame(maxWidth: .infinity).listRowSeparator(.hidden)
            }
        }
        .listStyle(.plain)
        .refreshable { await model?.refresh() }
        .navigationTitle(inHome ? "" : tr("Needs you"))
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if !inHome, let model, let state = model.state, let label = state.approveAll { approveAll(label, model, state) }
        }
        .overlay(alignment: .bottom) {
            if let notice {
                Text(notice).padding(12).background(.regularMaterial, in: .capsule).padding(.bottom, 16)
                    .accessibilityIdentifier("notice")
            }
        }
        .alert(asking?.button.ask?.title ?? "", isPresented: Binding(get: { asking != nil }, set: { if !$0 { asking = nil } }), presenting: asking) { a in
            if let q = a.button.ask {
                Button(q.yes) { send(a.key, a.button.id) }
                if let other = q.other { Button(other) { send(a.key, a.button.id + NeedsDesk.companion.OTHER) } }
                Button(tr("Cancel"), role: .cancel) {}
            }
        } message: { a in
            Text(a.button.ask?.text ?? "")
        }
        .task {
            if model == nil {
                let made = NeedsYouModel(home: home, openApps: openApps)
                made.start()
                model = made
            }
        }
        .onDisappear { model?.stop(); model = nil }
        // Out of the app switcher's preview, as Android's Secure: the screen of its own always, Home's page only while a
        // card that takes or shows a secret stands there (each card holds it itself, NeedsCardView).
        .keepsSecrets(!inHome)
        .onChange(of: model?.state?.leave) { _, leave in if leave == true, !inHome { dismiss() } }
        .onChange(of: phase) { _, now in if now == .active { Task { await model?.back() } } }
        .task(id: model?.state?.noticeId) {
            guard let text = model?.state?.notice else { return }
            notice = text
            try? await Task.sleep(for: .seconds(3))
            if notice == text { notice = nil }
        }
    }

    /// A tap: its question first where it asks one, then its answer.
    private func tap(_ key: String, _ button: NeedsButton) {
        if button.ask != nil { asking = Asking(key: key, button: button) } else { send(key, button.id) }
    }

    private func send(_ key: String, _ button: String) {
        guard let model else { return }
        Task {
            if let url = await model.press(key, button) { openURL(url) }
        }
    }
}

/// One card: whose it is, its title and line, its blocks, the fields it is answered with, its buttons, and why its
/// last answer did not go.
struct NeedsCardView: View {
    let card: NeedsCard
    let figure: FigureDef?
    let model: NeedsYouModel
    let tap: (String, NeedsButton) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if let who = card.who {
                HStack(spacing: 6) {
                    if let figure {
                        FigureView(drawing: FigurePaint.shared.small(def: figure, color: who.color, outfit: who.outfit, dark: Look.dark)).frame(width: 16, height: 16)
                    }
                    Text(who.name).font(.caption).foregroundStyle(.secondary)
                }
            }
            Text(card.title).font(.headline)
            if let meta = card.meta, !meta.isEmpty {
                Text(meta).font(.caption).foregroundStyle(.secondary)
            }
            if let busy = card.busy {
                HStack(spacing: 8) { ProgressView(); Text(busy).foregroundStyle(.secondary) }
            } else {
                ForEach(Array(card.blocks.enumerated()), id: \.offset) { _, b in NeedsBlockView(block: b) }
                // A bot's plan for the Chief: its chat, where it can be answered in the owner's own words too.
                if let chief = card.chief {
                    NavigationLink(value: ChiefRoute(chatId: chief)) { Text(tr("Open chat")).font(.subheadline) }
                        .foregroundStyle(.secondary)
                }
                if let form = card.unlock { UnlockForm(key: card.key, form: form, model: model) }
                if let form = card.login { LoginForm(key: card.key, form: form, wide: card.buttons, model: model, tap: tap) }
                if let form = card.answer { AnswerForm(key: card.key, form: form, model: model) }
                if let group = card.replyTo?.group, let button = card.buttons.first {
                    NavigationLink(value: GroupRoute(groupId: group.id, name: group.name)) { Text(button.label) }
                } else if card.login == nil, !card.buttons.isEmpty { NeedsButtons(key: card.key, buttons: card.buttons, tap: tap) }
            }
            if let failed = card.failed {
                Text(failed).font(.subheadline).foregroundStyle(.red).accessibilityIdentifier("failed")
            }
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(.quaternary.opacity(0.5), in: .rect(cornerRadius: 16))
        .opacity(card.done ? 0.4 : 1)
        // A password typed or a secret shown here: out of the app switcher's preview while it stands (#2462), on Needs
        // you, Home's page and in a chat alike.
        .keepsSecrets(card.secret)
    }
}

/// A block of a card's body, drawn as the shared layer says.
struct NeedsBlockView: View {
    let block: NeedsBlock

    var body: some View {
        switch block.look {
        case .text: Text(block.text).font(.subheadline)
        case .muted: Text(block.text).font(.subheadline).foregroundStyle(.secondary)
        case .faint: Text(block.text).font(.caption).foregroundStyle(.tertiary)
        case .box: Boxed { Text(block.text).font(.subheadline) }
        case .code:
            Boxed { ScrollView(.horizontal) { Text(block.text).font(.footnote.monospaced()) } }
        case .wasNow:
            Boxed {
                VStack(alignment: .leading, spacing: 8) {
                    if !block.label.isEmpty { Text(block.label).font(.caption).foregroundStyle(.tertiary) }
                    if !block.was.isEmpty { Text(block.was).font(.subheadline).foregroundStyle(.secondary).strikethrough() }
                    if !block.text.isEmpty { Text(block.text).font(.subheadline) }
                }
            }
        case .facts:
            Boxed {
                Grid(alignment: .topLeading, horizontalSpacing: 12, verticalSpacing: 2) {
                    ForEach(Array(block.rows.enumerated()), id: \.offset) { _, f in
                        GridRow {
                            Text(f.label).font(.subheadline).foregroundStyle(.tertiary)
                            Text(f.value).font(.subheadline)
                        }
                    }
                }
            }
        case .warning:
            Text("⚠️ " + block.text).font(.subheadline).padding(12).frame(maxWidth: .infinity, alignment: .leading)
                .background(.quaternary, in: .rect(cornerRadius: 8))
                .overlay(RoundedRectangle(cornerRadius: 8).stroke(.orange.opacity(0.6)))
        case .secret:
            HStack(spacing: 8) {
                Text(block.label).font(.caption).foregroundStyle(.secondary)
                Text(block.text).font(.subheadline.monospaced()).privacySensitive()
            }
        }
    }
}

/// A grey box for what a card will do: the task, the script, the note.
struct Boxed<Content: View>: View {
    @ViewBuilder let content: Content

    var body: some View {
        content.padding(12).frame(maxWidth: .infinity, alignment: .leading).background(.quaternary, in: .rect(cornerRadius: 8))
    }
}

/// A card's buttons at its right edge, the no first and the yes last; a row of its own for a wide one. A card that says what each
/// answer does (`line` on its buttons, from `answers`) has them full width in the server's order, each label over its line.
struct NeedsButtons: View {
    let key: String
    let buttons: [NeedsButton]
    let tap: (String, NeedsButton) -> Void

    var body: some View {
        if buttons.contains(where: { $0.line != nil }) {
            VStack(spacing: 8) { ForEach(buttons.filter { $0.look == .primary || $0.look == .secondary }, id: \.id) { answer($0) } }
        } else {
            let wide = buttons.filter { $0.look == .wide }
            let row = buttons.filter { $0.look != .wide }
            ForEach(wide, id: \.id) { b in
                Button { tap(key, b) } label: { Text(b.label).frame(maxWidth: .infinity) }
                    .buttonStyle(.bordered).disabled(!b.enabled)
            }
            if !row.isEmpty {
                ViewThatFits {
                    HStack(spacing: 8) { Spacer(minLength: 0); ForEach(row, id: \.id) { button($0) } }
                    VStack(alignment: .trailing, spacing: 8) { ForEach(row, id: \.id) { button($0) } }.frame(maxWidth: .infinity, alignment: .trailing)
                }
            }
        }
    }

    @ViewBuilder
    private func answer(_ b: NeedsButton) -> some View {
        let content = VStack(alignment: .leading, spacing: 4) {
            Text(b.label).font(.body.weight(.semibold))
            if let line = b.line { Text(line).font(.subheadline).opacity(0.8).multilineTextAlignment(.leading) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        if b.look == .primary {
            Button { tap(key, b) } label: { content }.buttonStyle(.borderedProminent).disabled(!b.enabled)
        } else {
            Button { tap(key, b) } label: { content }.buttonStyle(.bordered).disabled(!b.enabled)
        }
    }

    @ViewBuilder
    private func button(_ b: NeedsButton) -> some View {
        let label = Text(b.label).lineLimit(1)
        switch b.look {
        case .primary:
            if let tint = b.tint {
                Button { tap(key, b) } label: { label }.buttonStyle(.borderedProminent).tint(ContactRow.tint(tint)).disabled(!b.enabled)
            } else {
                Button { tap(key, b) } label: { label }.buttonStyle(.borderedProminent).disabled(!b.enabled)
            }
        case .link: Button { tap(key, b) } label: { label }.buttonStyle(.borderless).disabled(!b.enabled)
        default: Button { tap(key, b) } label: { label }.buttonStyle(.bordered).disabled(!b.enabled)
        }
    }
}

/// A locked Bitwarden's master password and Unlock.
struct UnlockForm: View {
    let key: String
    let form: NeedsUnlockForm
    let model: NeedsYouModel

    var body: some View {
        // Kept by the model until it unlocks: a wrong master password stays typed.
        let master = Binding(get: { model.typed[key]?.master ?? "" }, set: { model.typed[key, default: .init()].master = $0 })
        SecureField(form.label, text: master).textContentType(.password).textFieldStyle(.roundedBorder).privacySensitive()
        HStack {
            Spacer()
            Button(form.button) {
                let typed = master.wrappedValue
                Task { await model.unlock(key, typed) }
            }
            .buttonStyle(.borderedProminent).disabled(master.wrappedValue.isEmpty)
        }
    }
}

/// A login's card: the saved logins it may use, the logins saved for other websites (each used only after a second
/// question), then a new one's fields as its type asks, with what a save replaces, Save and Decline.
struct LoginForm: View {
    let key: String
    let form: NeedsLoginForm
    let wide: [NeedsButton]
    let model: NeedsYouModel
    let tap: (String, NeedsButton) -> Void
    @State private var username: String?
    @State private var othersOpen = false
    @State private var search = ""
    /// The login of another website picked from the list, by its id: gone from the list, the question is gone too.
    @State private var picked: String?
    @State private var picking = false
    @State private var fileError: String?

    var body: some View {
        if let other = form.others.first(where: { $0.id == picked }) {
            OtherLoginConfirm(confirm: other.confirm, back: { picked = nil }) {
                picked = nil
                Task { _ = await model.press(key, other.press) }
            }
        } else {
            fields
        }
    }

    @ViewBuilder
    private var fields: some View {
        // The secret and the master password are kept by the model until the login is saved: a failed save loses neither.
        let secret = Binding(get: { model.typed[key]?.secret ?? "" }, set: { model.typed[key, default: .init()].secret = $0 })
        let master = Binding(get: { model.typed[key]?.master ?? "" }, set: { model.typed[key, default: .init()].master = $0 })
        NeedsButtons(key: key, buttons: wide, tap: tap)
        if form.usingOther {
            HStack(spacing: 8) { ProgressView(); Text(OtherLogins.shared.SENDING).font(.subheadline).foregroundStyle(.secondary) }
        } else if !form.others.isEmpty {
            Button(OtherLogins.shared.OPEN) { othersOpen.toggle() }
                .buttonStyle(.borderless).font(.subheadline).foregroundStyle(.secondary)
                .accessibilityHint(othersOpen ? tr("Hide the list") : tr("Show the list"))
            if othersOpen { otherLogins }
        }
        if let line = model.replacesLine(key, type: form.type, username: username ?? form.typed) {
            Text(line).font(.subheadline).foregroundStyle(.secondary)
        }
        Text(form.lead).font(.subheadline).foregroundStyle(.secondary)
        if !form.types.isEmpty {
            Picker(form.typeLabel, selection: Binding(get: { form.type }, set: { model.choose(key, $0) })) {
                ForEach(form.types, id: \.id) { Text($0.label).tag($0.id) }
            }
        }
        if let label = form.username {
            TextField(label, text: Binding(get: { username ?? form.typed }, set: { username = $0 }))
                .textContentType(.username).textInputAutocapitalization(.never).autocorrectionDisabled().textFieldStyle(.roundedBorder)
        }
        if form.multiline {
            TextEditor(text: secret).font(.footnote.monospaced()).frame(minHeight: 72)
                .overlay(alignment: .topLeading) { if secret.wrappedValue.isEmpty { Text(form.secret).foregroundStyle(.tertiary).padding(6).allowsHitTesting(false) } }
                .background(.quaternary, in: .rect(cornerRadius: 8))
                .textInputAutocapitalization(.never).autocorrectionDisabled().privacySensitive()
            Button(tr("Pick its file")) { picking = true }.buttonStyle(.borderless)
                .fileImporter(isPresented: $picking, allowedContentTypes: [.item]) { picked in read(picked, into: secret) }
            if let fileError { Text(fileError).font(.subheadline).foregroundStyle(.red) }
        } else {
            SecureField(form.secret, text: secret).textContentType(.password).textFieldStyle(.roundedBorder).privacySensitive()
        }
        if let label = form.master {
            SecureField(label, text: master).textContentType(.password).textFieldStyle(.roundedBorder).privacySensitive()
        }
        HStack(spacing: 8) {
            Spacer()
            Button(form.decline) { Task { _ = await model.press(key, NeedsDesk.companion.NO) } }
                .buttonStyle(.bordered).disabled(form.busy)
            Button(form.save) {
                let (u, s, m) = (username ?? form.typed, secret.wrappedValue, master.wrappedValue)
                Task { await model.saveLogin(key, type: form.type, username: u, secret: s, master: m) }
            }
            .buttonStyle(.borderedProminent).disabled(secret.wrappedValue.isEmpty || form.busy)
        }
    }
}

extension LoginForm {
    /// The logins saved for other websites: a row each, with its name, username and website. A long list has a search
    /// field above it and scrolls inside the card, so the new-login fields below stay near (OtherLogins).
    @ViewBuilder
    fileprivate var otherLogins: some View {
        let rows = form.shown(typed: search)
        Text(OtherLogins.shared.HEADING).font(.subheadline).foregroundStyle(.secondary)
        if form.searches {
            TextField(OtherLogins.shared.SEARCH, text: $search)
                .textInputAutocapitalization(.never).autocorrectionDisabled().textFieldStyle(.roundedBorder)
        }
        if rows.isEmpty {
            Text(OtherLogins.shared.NO_MATCH).font(.subheadline).foregroundStyle(.secondary)
        } else {
            let list = VStack(spacing: 8) {
                ForEach(rows, id: \.id) { e in
                    Button { picked = e.id } label: {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(e.label).font(.subheadline).foregroundStyle(.primary).lineLimit(1)
                            if !e.site.isEmpty { Text(e.site).font(.caption).foregroundStyle(.secondary).lineLimit(1) }
                        }
                        .padding(.horizontal, 12).padding(.vertical, 8)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(.quaternary, in: .rect(cornerRadius: 8))
                    }
                    .buttonStyle(.plain)
                    .accessibilityHint(OtherLogins.shared.USE)
                }
            }
            if form.searches { ScrollView { list }.frame(maxHeight: 240) } else { list }
        }
    }

    /// The secret read from the file the owner picked (a private key): at most 64 KB, its text as it is.
    fileprivate func read(_ picked: Result<URL, Error>, into secret: Binding<String>) {
        guard case .success(let url) = picked else { return }
        let open = url.startAccessingSecurityScopedResource()
        defer { if open { url.stopAccessingSecurityScopedResource() } }
        if let size = try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize, let big = Vault.shared.secretFileError(bytes: Int64(size)) {
            fileError = big
            return
        }
        guard let data = try? Data(contentsOf: url) else {
            fileError = tr("Couldn't read that file.")
            return
        }
        if let big = Vault.shared.secretFileError(bytes: Int64(data.count)) {
            fileError = big
            return
        }
        secret.wrappedValue = String(decoding: data, as: UTF8.self)
        fileError = nil
    }
}

/// The second question before a login of another website is used, in the card's place: only its button sends the answer,
/// Back returns to the card. The button takes a tap only after a moment, so that a second tap on the list's row, which
/// stood where it now is, answers nothing.
struct OtherLoginConfirm: View {
    let confirm: OtherLogins.Confirm
    let back: () -> Void
    let yes: () -> Void
    @State private var armed = false

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(confirm.lead).font(.subheadline).foregroundStyle(.secondary)
            Text(confirm.login).font(.headline)
            Text(confirm.savedFor).font(.subheadline).foregroundStyle(.secondary)
            Text(confirm.on).font(.subheadline).foregroundStyle(.secondary)
            Text(confirm.host).font(.headline)
            Text("⚠️ " + confirm.warning).font(.subheadline).padding(12).frame(maxWidth: .infinity, alignment: .leading)
                .background(.quaternary, in: .rect(cornerRadius: 8))
                .overlay(RoundedRectangle(cornerRadius: 8).stroke(.orange.opacity(0.6)))
            HStack(spacing: 8) {
                Spacer()
                Button(OtherLogins.shared.BACK, action: back).buttonStyle(.bordered)
                Button(confirm.yes, action: yes).buttonStyle(.borderedProminent).disabled(!armed)
                    .accessibilityIdentifier("use-other-login")
            }
        }
        .task {
            try? await Task.sleep(for: .milliseconds(OtherLogins.shared.CONFIRM_AFTER_MS))
            armed = true
        }
    }
}

/// A bot's questions with a box under each and their choices under it, or one box for the answer, and Send.
struct AnswerForm: View {
    let key: String
    let form: NeedsAnswerForm
    let model: NeedsYouModel
    @State private var answers: [String] = []

    var body: some View {
        let count = form.reply ? 1 : form.questions.count
        VStack(alignment: .leading, spacing: 12) {
            ForEach(0..<count, id: \.self) { i in
                VStack(alignment: .leading, spacing: 6) {
                    if !form.reply { Text(form.questions[i]).font(.subheadline) }
                    TextField("", text: binding(i, count), axis: .vertical).lineLimit(1...6).textFieldStyle(.roundedBorder)
                    if i < form.picks.count, !form.picks[i].isEmpty {
                        HStack(spacing: 8) {
                            ForEach(form.picks[i], id: \.self) { c in
                                if value(i).trimmingCharacters(in: .whitespaces) == c {
                                    Button(c) { set(i, count, c) }.buttonStyle(.borderedProminent)
                                } else {
                                    Button(c) { set(i, count, c) }.buttonStyle(.bordered)
                                }
                            }
                        }
                    }
                }
            }
            HStack {
                Spacer()
                Button(form.send) {
                    let sent = (0..<count).map(value)
                    Task { await model.answer(key, sent) }
                }
                .buttonStyle(.borderedProminent)
                .disabled((0..<count).allSatisfy { value($0).trimmingCharacters(in: .whitespacesAndNewlines).isEmpty })
            }
        }
    }

    private func value(_ i: Int) -> String { i < answers.count ? answers[i] : "" }

    private func set(_ i: Int, _ count: Int, _ text: String) {
        if answers.count < count { answers += Array(repeating: "", count: count - answers.count) }
        answers[i] = text
    }

    private func binding(_ i: Int, _ count: Int) -> Binding<String> {
        Binding(get: { value(i) }, set: { set(i, count, $0) })
    }
}
