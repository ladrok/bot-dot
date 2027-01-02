import ImageIO
import PhotosUI
import SwiftUI
import BotdotShared

/// "Delete account", from Settings where the front door offers it, as the Android app's Settings: the confirmation
/// with the account's name typed, botdot.app's page that says how, or why the admin's account can't be.
struct AccountDeletionView: View {
    let offer: AccountDeletion.Offer
    let api: Api
    /// Deleted: what the phone says, before the sign-in follows.
    let deleted: (String) -> Void
    @State private var typed = ""
    @State private var deleting = false
    @State private var error: String?
    @Environment(\.dismiss) private var dismiss
    @Environment(\.openURL) private var openURL

    var body: some View {
        NavigationStack {
            Form {
                switch onEnum(of: offer) {
                case .delete(let d):
                    Section {
                        Text(d.warning)
                        Text(AccountDeletion.shared.backups).foregroundStyle(.secondary)
                    }
                    Section {
                        TextField(AccountDeletion.shared.typeToConfirm(account: d.account), text: $typed)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                            .keyboardType(.asciiCapable)
                            .accessibilityIdentifier("delete-name")
                        if let error { Text(error).foregroundStyle(.red).accessibilityIdentifier("error") }
                        Button(tr("Delete account"), role: .destructive) { delete(d.account) }
                            .disabled(deleting || !AccountDeletion.shared.matches(typed: typed, account: d.account))
                    }
                case .page(let p):
                    Section {
                        Text(p.text)
                        Button(tr("Delete account…"), role: .destructive) { if let url = URL(string: p.url) { openURL(url) } }
                    }
                case .adminNote(let note):
                    Section { Text(note.text) }
                }
            }
            .navigationTitle(tr("Delete your account?"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button(tr("Cancel")) { dismiss() }.disabled(deleting) } }
            .interactiveDismissDisabled(deleting)
        }
    }

    private func delete(_ account: String) {
        deleting = true
        error = nil
        Task {
            let answer = try? await FrontDoorDesk(api: api).delete(account: account, typed: typed)
            deleting = false
            guard let answer else { error = tr("Couldn't delete the account"); return }
            if answer.done { dismiss(); deleted(answer.words) } else { error = answer.words }
        }
    }
}

/// A Feedback form's send: the reader it names from when it is opened, and what the last send said. Refused because someone
/// else reads Feedback now, it names that one and asks; nothing more goes until the owner said yes ([Feedback.Reader]).
@MainActor
@Observable
final class FeedbackSend {
    private(set) var reader: Feedback.Reader
    private(set) var sending = false
    var error: String? { didSet { say(error) } }
    var canSend: Bool { !sending && reader.maySend }

    init(developers: Bool) { reader = Feedback.Reader(developers: developers, asks: false, agreed: false) }

    func agree(_ on: Bool) { reader = reader.agree(on: on) }

    /// Sends with [post], which is given the reader the form names; whether it went. A tap while it can't be sent does nothing.
    func send(_ post: @MainActor (Bool) async throws -> FrontDoorDesk.FeedbackNotSent?) async -> Bool {
        guard canSend else { return false }
        sending = true
        defer { sending = false }
        let named = reader.developers
        do {
            guard let not = try await post(named) else { return true }
            if not.developers != named {
                reader = reader.moved(developers: not.developers)
                error = nil
                say(reader.notice)
            } else { error = not.said }
        } catch { self.error = error.localizedDescription }
        return false
    }

    /// VoiceOver reads what comes up in the form.
    private func say(_ words: String?) { if let words { AccessibilityNotification.Announcement(words).post() } }
}

/// Feedback, from Home's ⋯ menu where the front door takes it: Bug or Feature request and the text, for the admin of this
/// machine or botdot's developers ([developers], #1566), and up to three screenshots where it takes them. A failed send
/// keeps everything and says why. Where the front door lists the owner's reports ([reports], #1568), My reports opens
/// them over the form, which keeps what was typed.
struct FeedbackView: View {
    let api: Api
    let shotsOn: Bool
    let reports: Bool
    /// Refused because Feedback goes to another reader now (the developers, else the admin): the form then names that one.
    let moved: (Bool) -> Void
    let sent: () -> Void
    @State private var form: FeedbackSend
    @State private var showReports = false
    @State private var kind = Feedback.Kind.bug
    @State private var text = ""
    @State private var picks: [PhotosPickerItem] = []
    @State private var shots: [Data] = []
    @Environment(\.dismiss) private var dismiss
    private var sending: Bool { form.sending }

    init(api: Api, shotsOn: Bool, developers: Bool, reports: Bool, moved: @escaping (Bool) -> Void, sent: @escaping () -> Void) {
        self.api = api
        self.shotsOn = shotsOn
        self.reports = reports
        self.moved = moved
        self.sent = sent
        _form = State(initialValue: FeedbackSend(developers: developers))
    }

    /// Someone else reads Feedback now: who, and a switch of its own that Send waits for. Above the form, so it is always in sight.
    private var question: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(form.reader.notice).foregroundStyle(.red).accessibilityIdentifier("feedback-moved")
            Toggle(form.reader.yes, isOn: Binding(get: { form.reader.agreed }, set: { form.agree($0) }))
                .disabled(sending).accessibilityIdentifier("feedback-yes")
        }
        .padding()
        .background(.bar)
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Text(Feedback.shared.intro(shotsOn: shotsOn, developers: form.reader.developers)).foregroundStyle(.secondary)
                    Picker("", selection: $kind) {
                        ForEach([Feedback.Kind.bug, Feedback.Kind.feature], id: \.self) { Text($0.label).tag($0) }
                    }
                    .pickerStyle(.segmented)
                    TextField(Feedback.shared.PLACEHOLDER, text: $text, axis: .vertical)
                        .lineLimit(5...12)
                        .onChange(of: text) { form.error = nil }
                        .accessibilityIdentifier("feedback-text")
                }
                if shotsOn {
                    Section {
                        if !shots.isEmpty {
                            ScrollView(.horizontal) {
                                HStack(spacing: 8) {
                                    ForEach(Array(shots.enumerated()), id: \.offset) { i, data in
                                        if let image = UIImage(data: data) {
                                            Image(uiImage: image).resizable().scaledToFill().frame(width: 72, height: 56).clipShape(.rect(cornerRadius: 6))
                                                .overlay(alignment: .topTrailing) {
                                                    Button { shots.remove(at: i); picks = [] } label: { Image(systemName: "xmark.circle.fill") }
                                                        .accessibilityLabel(tr("Remove screenshot {n}", ["n": String(i + 1)]))
                                                        .disabled(sending)
                                                }
                                                .accessibilityLabel(tr("Screenshot {n}", ["n": String(i + 1)]))
                                        }
                                    }
                                }
                            }
                        }
                        PhotosPicker(tr("Add screenshot"), selection: $picks, maxSelectionCount: Int(Feedback.shared.SHOTS_MAX) - shots.count, matching: .screenshots)
                            .disabled(sending || shots.count >= Int(Feedback.shared.SHOTS_MAX))
                    }
                }
                if let error = form.error { Text(error).foregroundStyle(.red).accessibilityIdentifier("error") }
                if reports {
                    Button(tr("My reports")) { showReports = true }.accessibilityIdentifier("my-reports")
                }
            }
            .safeAreaInset(edge: .top) { if form.reader.asks { question } }
            .sheet(isPresented: $showReports) { MyReportsView(api: api) }
            .navigationTitle(Feedback.shared.TITLE)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button(tr("Cancel")) { dismiss() }.disabled(sending) }
                ToolbarItem(placement: .confirmationAction) {
                    Button(tr("Send")) { send() }.disabled(!form.canSend || text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
            }
            .onChange(of: picks) { _, items in Task { await read(items) } }
        }
    }

    /// The picked screenshots, each checked by the shared layer's rule (a PNG, JPEG or WebP picture, at most 5 MB); a
    /// picture over 5 MB is first scaled down to 2560 px and made a JPEG, as Android's, so a large photo still goes; on
    /// the iPhone a photo in another format (HEIC, the camera's) is made a JPEG the same way, so it goes too.
    private func read(_ items: [PhotosPickerItem]) async {
        guard !items.isEmpty else { return }
        var refused: [String] = []
        let before = shots.count // numbered from the ones held before this pick: those accepted now count once
        for (i, item) in items.enumerated() {
            if shots.count >= Int(Feedback.shared.SHOTS_MAX) { refused.append(Feedback.shared.TOO_MANY); break }
            var data = try? await item.loadTransferable(type: Data.self)
            if let picked = data { data = await Task.detached { Self.shrunk(picked) }.value }
            let name = Feedback.shared.shotName(existing: Int32(before), index: Int32(i))
            if let no = Feedback.shared.refusal(name: name, bytes: data.map(bytes)) { refused.append(no) } else if let data { shots.append(data) }
        }
        picks = []
        form.error = refused.isEmpty ? nil : refused.joined(separator: " ")
    }

    private func send() {
        let all = shots.map(bytes)
        let named = form.reader.developers
        Task {
            if await form.send({ try await FrontDoorDesk(api: api).sendFeedback(kind: kind, text: text, developers: $0, shots: all) }) {
                dismiss()
                sent()
            } else if form.reader.developers != named { moved(form.reader.developers) }
        }
    }

    private func bytes(_ data: Data) -> KotlinByteArray { bytesOf(data: data) }

    /// The longest side a picture over the front door's limit is scaled down to before it is sent.
    nonisolated static let shotSide = 2560

    /// [data] as it is sent: itself when the shared rule takes it as it is, else at most [shotSide] on its longest
    /// side as a JPEG; itself again if that can't be made (the rule then says why).
    nonisolated static func shrunk(_ data: Data) -> Data {
        if data.count <= Int(Feedback.shared.SHOT_BYTES), Feedback.shared.pictureType(b: bytesOf(data: data)) != nil { return data }
        guard let source = CGImageSourceCreateWithData(data as CFData, nil) else { return data }
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: shotSide,
        ]
        guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary),
              let jpeg = UIImage(cgImage: image).jpegData(compressionQuality: 0.85) else { return data }
        return jpeg
    }
}

/// My reports (#1568, ADR 259): what the owner sent to the developers and where each report stands (Sent, Seen, Fixed,
/// Won't fix), a fixed one with its public issue as a link, and the developers' one line, drawn as text.
struct MyReportsView: View {
    let api: Api
    @State private var mine: Feedback.MyReports?
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            List {
                if let mine {
                    if let said = mine.said {
                        Text(said).foregroundStyle(.red).accessibilityIdentifier("reports-error")
                    } else if mine.reports.isEmpty {
                        Text(tr("You have not sent any report yet.")).foregroundStyle(.secondary)
                    } else {
                        ForEach(mine.reports, id: \.id) { r in
                            VStack(alignment: .leading, spacing: 4) {
                                HStack(spacing: 8) {
                                    Text(r.status.label).fontWeight(.semibold)
                                    Text(r.sub).foregroundStyle(.secondary)
                                }
                                Text(r.text).lineLimit(4)
                                if let note = r.note { Text(note).foregroundStyle(.secondary) }
                                if let link = r.issueLink.flatMap(URL.init(string:)) {
                                    Link(r.issueLabel ?? "", destination: link)
                                }
                            }
                        }
                    }
                } else {
                    Text(tr("Loading…")).foregroundStyle(.secondary)
                }
            }
            .navigationTitle(tr("My reports"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { Button(tr("Close")) { dismiss() } }
            .task { mine = try? await FrontDoorDesk(api: api).myReports() }
        }
    }
}

/// The Fixed notice (#1569, ADR 259): once the account runs the update that fixed a report, once per report, as What's new
/// is: "Fixed: your report from 3 Nov" and the first words of what the owner wrote, drawn as text. Closed any way, the
/// notices are seen in every app of the account.
struct FixedNoticeSheet: View {
    let reports: [Feedback.Report]
    let close: () -> Void

    var body: some View {
        NavigationStack {
            List(reports, id: \.id) { r in
                VStack(alignment: .leading, spacing: 4) {
                    Text(r.fixedLine).fontWeight(.semibold)
                    Text(r.firstWords).foregroundStyle(.secondary)
                }
            }
            .navigationTitle(tr("Fixed"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { Button(tr("Got it"), action: close).accessibilityIdentifier("fixed-got-it") }
        }
        .presentationDetents([.medium, .large])
    }
}

/// An account the admin paused: the front door's one sentence and its one way out. "Use another account" signs this
/// phone out, and the sign-in follows. botdot is asked again every minute, so a resumed account opens by itself.
struct PausedView: View {
    let model: AppModel
    let server: String
    @State private var watch: PausedWatch?

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text("botdot").font(.largeTitle.bold())
            Text(tr("Your account is paused by the admin.")).foregroundStyle(.secondary).accessibilityIdentifier("paused")
            if let error = model.error { Text(error).foregroundStyle(.red).accessibilityIdentifier("error") }
            Button {
                Task { await model.signOut(server) }
            } label: {
                Text(tr("Use another account")).frame(maxWidth: .infinity)
            }
            .buttonStyle(.borderedProminent)
            .controlSize(.large)
            .disabled(model.busy)
        }
        .padding(24)
        .frame(maxHeight: .infinity)
        .task {
            let w = PausedWatch(session: model.session)
            watch = w
            _ = w.poll(api: model.api(server))
        }
        .onDisappear { watch?.close(); watch = nil }
    }
}
