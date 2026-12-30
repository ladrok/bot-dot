import PhotosUI
import SwiftUI
import UniformTypeIdentifiers
import BotdotShared

/// What a chat's message box works with: a bot's chat (ChatModel) or the Chief's (ChiefModel). The rules behind each
/// call are the shared layer's.
@MainActor
protocol MessageBox: AnyObject, Observable {
    /// Why the last send failed, above the box; nil for none.
    var note: String? { get }
    /// Files picked for the next message, uploaded.
    var files: [Attachment] { get }
    var uploading: Bool { get }
    /// Stop takes Send's place: this botdot takes no message while one works.
    var boxStops: Bool { get }
    /// A failed message that waits to come back into the box.
    var back: FailedSend? { get }
    func send(_ text: String) async -> Bool
    func takeFailed(typed: String) -> String?
    func edited()
    /// Left with [typed] not sent: kept for when the chat opens again (#1068).
    func leave(_ typed: String)
    /// As leave, for the draft [draftKey] names: the one the box showed, where one chat has several.
    func leave(_ typed: String, draftKey: String)
    /// What was typed and not sent when the chat was last left, once.
    func takeUnsent() -> String
    func drop(_ file: Attachment)
    /// A file was picked, for the draft the box shows now: the box is uploading until it is attached or has failed.
    func picking() -> FilePick
    /// Send tapped while a picked file is still coming: true, and the chat says so; the words stay in the box.
    func waitsForFiles() -> Bool
    func stopFromBox()
    /// The "@" of this box (MentionBox): nil where the chat offers no mentions.
    var mentions: MentionBox? { get }
    /// Text quoted from the chat for the box, once (Quote); counted, so the same words quoted again come again.
    var quoted: (ref: Quote.Ref, count: Int)? { get }
    /// Words a new chat starts with (Storage's Ask the Chief), put in the box as they are, once.
    var filled: (text: String, count: Int)? { get }
    /// Those words, the first time they are asked for; nil after (they are in the box, maybe changed).
    func takeFilled() -> String?
    /// The tile of the project's board the next message points at (ADR 276): its name, for the chip above the box; nil for none.
    var pointedLabel: String? { get }
    var replyReference: Quote.Ref? { get }
    func clearReply()
    /// The chip's ✕: a plain message.
    func unpoint()
    /// The chip names a row of Current work (ADR 337): two lines, and the box waits for a tap rather than taking the focus.
    var pointsAtWork: Bool { get }
    /// The chat's voice conversation (ADR 328): nil where a chat has none.
    var voice: VoiceCallModel? { get }
    /// Names the draft the box shows, where one chat has several (the Chief's conversations, ChiefState.draftKey): when
    /// it changes, what was typed stays with the draft before and the box takes the new one's. "" where a chat has one.
    var draftKey: String { get }
}

extension MessageBox {
    var pointedLabel: String? { nil }
    var replyReference: Quote.Ref? { nil }
    func clearReply() {}
    func unpoint() {}
    var pointsAtWork: Bool { false }
    var voice: VoiceCallModel? { nil }
    var draftKey: String { "" }
    func leave(_ typed: String, draftKey: String) { leave(typed) }
    var mentions: MentionBox? { nil }
    var quoted: (ref: Quote.Ref, count: Int)? { nil }
    var filled: (text: String, count: Int)? { nil }
    func takeFilled() -> String? { nil }
}

extension FilePick {
    /// The phone has the file: it goes up.
    @MainActor
    func attach(_ url: URL, name: String) async {
        try? await attach(file: Files_iosKt.outgoingFile(path: url.path, name: name))
    }
}

/// The message box's cursor as the shared layer counts it (UTF-16, as Kotlin's strings), and back.
enum Cursor {
    /// The cursor's place in [text]: the end of a selection; the text's end when none is known.
    static func offset(of selection: TextSelection?, in text: String) -> Int {
        guard let selection, case .selection(let range) = selection.indices, range.upperBound <= text.endIndex else { return text.utf16.count }
        return text.utf16.distance(from: text.startIndex, to: range.upperBound)
    }

    /// A cursor at [offset] (UTF-16) in [text].
    static func at(_ offset: Int, in text: String) -> TextSelection {
        let i = text.utf16.index(text.startIndex, offsetBy: min(max(offset, 0), text.utf16.count))
        return TextSelection(insertionPoint: i)
    }
}

/// What a chat quotes into its box: the words, and a count that tells a new quote of the same words.
@MainActor
@Observable
final class QuoteInbox {
    private(set) var quoted: (ref: Quote.Ref, count: Int)?
    func quote(_ text: String, source: String) {
        guard let ref = Quote.shared.passage(source: source, selection: text) else { return }
        quoted = (ref, (quoted?.count ?? 0) + 1)
    }
    private(set) var filled: (text: String, count: Int)?
    func fill(_ text: String) { filled = (text, (filled?.count ?? 0) + 1) }
    /// The fill not yet put in the box.
    @ObservationIgnored private var taken = 0
    func takeFilled() -> String? {
        guard let f = filled, f.count > taken else { return nil }
        taken = f.count
        return f.text
    }
}

/// Shared by the message field, sent messages and the file viewer. A file comment always needs its passage.
struct MessageReference: View {
    let source: String
    let text: String
    var removeLabel: String? = nil
    var remove: (() -> Void)? = nil
    var jump: (() -> Void)? = nil
    @State private var expanded = false

    var body: some View {
        HStack(alignment: .top, spacing: 8) {
            Button { if let jump { jump() } else { expanded.toggle() } } label: {
                HStack(alignment: .top, spacing: 8) {
                    Image(systemName: "arrowshape.turn.up.left").font(.caption)
                    VStack(alignment: .leading, spacing: 4) {
                        Text(verbatim: source).font(.caption.weight(.semibold)).lineLimit(1)
                        Text(verbatim: text).font(remove == nil ? .caption : .subheadline)
                            .foregroundStyle(.secondary).lineLimit(expanded ? nil : 2)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
                .multilineTextAlignment(.leading)
                .padding(.vertical, 8)
            }
            if let remove {
                Spacer(minLength: 0)
                Button(action: remove) { Image(systemName: "xmark").font(.subheadline).frame(width: 44, height: 44).contentShape(.rect) }
                    .accessibilityLabel(removeLabel ?? tr("Remove {name} from this message", ["name": source]))
            }
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("message-reference")
    }
}

/// A chat's message box, as Android's: the system's text input (dictation, the keyboard's own behaviour), files from
/// Photos and Files, Send, and Stop in Send's place while a botdot that takes no message meanwhile works. A failed
/// send keeps the message: it comes back into the box, with the line above it saying why.
struct Composer<Box: MessageBox>: View {
    let box: Box
    let placeholder: String
    @FocusState.Binding var focused: Bool
    /// One's own message left: the chat goes to its end.
    let onSent: () -> Void
    @State private var typed = ""
    // Two identical selections are still independently expandable and removable.
    private struct Passage: Identifiable {
        let id = UUID()
        let ref: Quote.Ref
    }
    @State private var refs: [Passage] = []
    /// Where the cursor is: the "@" suggestions are for the word before it.
    @State private var selection: TextSelection?
    @State private var restored: String?
    /// The draft the box shows (MessageBox.draftKey), from when it took its words: what is typed is left with it. Nil
    /// while the box is off screen: its words are with their draft then, not here.
    @State private var shownKey: String?
    @State private var photos: [PhotosPickerItem] = []
    @State private var importing = false
    @State private var picking = false
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.openURL) private var openURL
    /// The bot's files for the "@" being typed (#604, FileMentions): found, or a folder opened; nil while none.
    @State private var files: FileMentions.View?

    private var references: some View {
        VStack(alignment: .leading, spacing: 0) {
            if let label = box.pointedLabel {
                MessageReference(source: box.pointsAtWork ? tr("Current work") : tr("Board"), text: label,
                                 removeLabel: tr("Remove {name} from this message", ["name": label]), remove: box.unpoint)
            }
            if let reply = box.replyReference {
                MessageReference(source: reply.source, text: reply.text, removeLabel: tr("Don't reply to it"), remove: box.clearReply)
            }
            ForEach(refs) { passage in
                MessageReference(source: passage.ref.source, text: passage.ref.text, remove: {
                    refs.removeAll { $0.id == passage.id }
                    box.edited()
                    focused = true
                })
            }
        }
        .padding(.leading, 12)
    }

    private var input: some View {
        HStack(alignment: .bottom, spacing: 0) {
            Menu {
                Button { picking = true } label: { Label(tr("Photos"), systemImage: "photo") }
                Button { importing = true } label: { Label(tr("Files"), systemImage: "folder") }
            } label: {
                Image(systemName: box.uploading ? "hourglass" : "paperclip")
                    .font(.system(size: 19))
                    .foregroundStyle(.primary)
                    .frame(width: 44, height: 44)
                    .contentShape(.rect)
            }
            .accessibilityLabel(tr("Attach"))
            TextField(placeholder, text: $typed, selection: $selection, prompt: Text(placeholder).foregroundColor(Color(.secondaryLabel)), axis: .vertical)
                .textFieldStyle(.plain)
                .lineLimit(1...6)
                .focused($focused)
                .background(alignment: .topLeading) { marks }
                .padding(.vertical, 8)
                .frame(minHeight: 44)
                .padding(.horizontal, 4)
                .onChange(of: typed) { _, now in
                    if now == restored { restored = nil } else { box.edited() } // the box taking a message back is no edit
                }
            // Talk instead of typing (ADR 328): while a conversation goes, its bar above has the way to end it.
            if let voice = box.voice, voice.offered, voice.bar == nil {
                Button { voice.start() } label: { Image(systemName: "mic").frame(width: 44, height: 44).contentShape(.rect) }
                    .foregroundStyle(.secondary)
                    .accessibilityLabel(tr("Voice conversation"))
                    .accessibilityIdentifier("voice-start")
            }
            if box.boxStops {
                Button { box.stopFromBox() } label: { Image(systemName: "stop.fill").frame(width: 44, height: 44).contentShape(.rect) }
                    .foregroundStyle(.tint)
                    .accessibilityLabel(tr("Stop"))
            } else {
                let canSend = !message.isEmpty || !box.files.isEmpty
                Button(action: send) {
                    Image(systemName: "arrow.up")
                        .font(.system(size: 16, weight: .semibold))
                        .foregroundStyle(canSend ? Color.white : Color.primary)
                        .frame(width: 34, height: 34)
                        .background(canSend ? Color.accentColor : Color(.systemGray3), in: .circle)
                        .frame(width: 44, height: 44)
                        .contentShape(.rect)
                }
                .disabled(!canSend && !box.uploading) // while a file is still coming, a tap says so (waitsForFiles)
                .accessibilityLabel(tr("Send"))
            }
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            if let note = box.note { Text(note).font(.footnote).foregroundStyle(.red) }
            suggestions
            if !box.files.isEmpty {
                ScrollView(.horizontal) {
                    HStack {
                        ForEach(box.files, id: \.file) { f in
                            Button { box.drop(f) } label: { Label(f.name, systemImage: "xmark.circle.fill") }
                                .buttonStyle(.bordered).font(.caption)
                        }
                    }
                }
            }
            if let voice = box.voice, let bar = voice.bar {
                VoiceBarView(bar: bar, onMute: voice.mute, onHangUp: voice.hangUp)
            }
            let hasReferences = !refs.isEmpty || box.pointedLabel != nil || box.replyReference != nil
            let field = RoundedRectangle(cornerRadius: hasReferences ? 16 : 26)
            VStack(spacing: 0) {
                if hasReferences {
                    ViewThatFits(in: .vertical) {
                        references.fixedSize(horizontal: false, vertical: true)
                        ScrollView { references }
                    }
                    .frame(maxHeight: 160)
                    .fixedSize(horizontal: false, vertical: true)
                    Divider().padding(.horizontal, 8)
                }
                input
            }
            .buttonStyle(.plain)
            .padding(4)
            .background(Color(.secondarySystemBackground), in: field)
            .overlay { field.strokeBorder(Color(.separator)).allowsHitTesting(false) }
        }
        .heldLinesAbove() // Claude signed out, a usage limit, the other connections held (HeldLinesView)
        .padding(.horizontal, 12).padding(.vertical, 8)
        .background(Color(.systemBackground))
        .onChange(of: box.back) { take() }
        .onChange(of: box.quoted?.count) { quote() }
        .onChange(of: box.filled?.count) { fill() }
        .task { try? await box.mentions?.load() }
        // The files for what is typed, a moment after the last key (a later key cancels the look).
        .task(id: "\(typed)\u{0}\(Cursor.offset(of: selection, in: typed))") {
            let cursor = Cursor.offset(of: selection, in: typed)
            let before = String(typed.utf16.prefix(cursor)) ?? typed
            let found = try? await box.mentions?.lookFiles(typed: before)
            if !Task.isCancelled { files = found }
        }
        .onChange(of: photos) { pick(photos) }
        // A picker presented from the menu's button: one placed in a Menu doesn't open reliably.
        .photosPicker(isPresented: $picking, selection: $photos, matching: .any(of: [.images, .videos]))
        .fileImporter(isPresented: $importing, allowedContentTypes: [.item], allowsMultipleSelection: true) { result in
            if case .success(let urls) = result {
                for url in urls {
                    let pick = box.picking()
                    Task { await importFile(url, pick) }
                }
            }
        }
        .task { shownKey = box.draftKey; unsent(); take(); fill(); if box.pointedLabel != nil && !box.pointsAtWork { focused = true } }
        // The pencil on a board's tile opened this chat: the box takes the focus.
        .onChange(of: box.pointedLabel) { _, label in if label != nil && !box.pointsAtWork { focused = true } }
        // Left, or covered by a file or the settings: the words are with their draft, and come back with .task.
        .onDisappear {
            guard let key = shownKey else { return }
            shownKey = nil
            putAway(with: key)
        }
        // Another of the Chief's conversations: what is typed is kept with the one it was typed in (#2449).
        .onChange(of: box.draftKey) { _, now in switchDraft(to: now) }
        // The phone lets no app in the background listen, and a voice with nobody listening would be a mistake.
        .onChange(of: scenePhase) { _, phase in if phase == .background { box.voice?.hangUp() } }
        .alert(tr("Allow the microphone to talk to botdot."), isPresented: refused) {
            Button(tr("Settings")) { if let url = URL(string: UIApplication.openSettingsURLString) { openURL(url) } }
            Button(tr("Cancel"), role: .cancel) {}
        }
    }

    /// The microphone was refused: where to allow it (the app's page of the iPhone's Settings).
    private var refused: Binding<Bool> {
        Binding(get: { box.voice?.refused == true }, set: { box.voice?.refused = $0 })
    }

    /// What the box marks behind its words (Android's CommandChips): what the message runs, a file mentioned and, in a
    /// group's chat, each "@all" (MentionBox.marks); the words themselves stay as typed, drawn by the field over it.
    @ViewBuilder
    private var marks: some View {
        let found = box.mentions?.marks(text: typed) ?? []
        if !found.isEmpty {
            Text(Composer.washes(typed, found)).accessibilityHidden(true).allowsHitTesting(false)
        }
    }

    /// [text] in no ink, with a wash of the accent under each of [marks]: the layer behind the field's own words.
    static func washes(_ text: String, _ marks: [MentionBox.Marked]) -> AttributedString {
        var out = Mine.marked(text, marks, wash: Color.accentColor.opacity(0.26))
        out.foregroundColor = .clear
        out.inlinePresentationIntent = nil // the same widths as the field's words: no bold
        return out
    }

    /// The "@" suggestions for what is typed (MentionBox): a tap puts the mention in place of the "@…". In a bot's chat
    /// its files come first (Android's FileMentionList): a folder opens in the list, with a header to go back up.
    @ViewBuilder
    private var suggestions: some View {
        let cursor = Cursor.offset(of: selection, in: typed)
        let all = box.mentions?.suggest(text: typed, cursor: Int32(cursor)) ?? []
        let found = files.flatMap { $0.empty ? nil : $0 }
        let rows = found.map { FileMentions.companion.under(view: $0, rows: all) } ?? all
        if found != nil || !rows.isEmpty {
            VStack(alignment: .leading, spacing: 0) {
                if let found {
                    if let dir = found.dir { folderHeader(dir, cursor: cursor) }
                    ForEach(Array(found.rows.enumerated()), id: \.offset) { _, r in fileRow(r, cursor: cursor) }
                }
                ForEach(Array(rows.enumerated()), id: \.offset) { _, row in
                    Button {
                        guard let picked = box.mentions?.pick(text: typed, cursor: Int32(cursor), row: row) else { return }
                        typed = picked.text
                        selection = Cursor.at(Int(picked.cursor), in: picked.text)
                    } label: {
                        HStack(spacing: 8) {
                            Text(row.text).font(.subheadline.monospaced())
                            Text(row.label).font(.subheadline).foregroundStyle(.secondary).lineLimit(1)
                            Spacer(minLength: 0)
                        }
                        .padding(.vertical, 8).contentShape(.rect)
                    }
                    .buttonStyle(.plain)
                }
            }
            .padding(.horizontal, 12)
            .background(.quaternary, in: .rect(cornerRadius: 12))
            .accessibilityIdentifier("mention-suggestions")
        }
    }

    /// A folder opened in the "@" list: back up, then its place and the folders on the way; a tap on them mentions the
    /// folder itself.
    private func folderHeader(_ d: FileMentions.Dir, cursor: Int) -> some View {
        let trail = [FileMentions.companion.placeName(root: d.root, project: d.project)] + d.path.split(separator: "/").map(String.init)
        return HStack(spacing: 6) {
            Button { put(box.mentions?.backFolder(text: typed, cursor: Int32(cursor))) } label: {
                Image(systemName: "chevron.left").frame(width: 32, height: 36)
            }
            .buttonStyle(.plain).foregroundStyle(.secondary)
            .accessibilityLabel(tr("Back"))
            Image(systemName: Self.placeIcon(d.root)).font(.caption).foregroundStyle(.tertiary)
            Button {
                if let m = box.mentions?.folderSelf() { put(box.mentions?.putFile(text: typed, cursor: Int32(cursor), mention: m)) }
            } label: {
                (Text(trail.dropLast().map { $0 + "  /  " }.joined()).foregroundStyle(.secondary) + Text(trail.last ?? "").bold())
                    .font(.subheadline).lineLimit(1).truncationMode(.head)
            }
            .buttonStyle(.plain)
            .disabled(d.path.isEmpty)
            .accessibilityHint(tr("Mention this folder"))
            Spacer(minLength: 0)
        }
    }

    /// One file or folder of the "@" list: a folder opens, a file goes in the message as its mention.
    private func fileRow(_ r: FileMentions.Row, cursor: Int) -> some View {
        let kind = FileMentions.companion.kindOf(name: r.name, type: r.type)
        return Button {
            if r.folder { put(box.mentions?.enterFolder(text: typed, cursor: Int32(cursor), row: r)) }
            else { put(box.mentions?.putFile(text: typed, cursor: Int32(cursor), mention: r.text)) }
        } label: {
            HStack(spacing: 10) {
                Image(systemName: MentionedFile.icon(kind)).foregroundStyle(MentionedFile.tint(kind)).frame(width: 20)
                Text(Self.lit(r.name, r.q)).font(.subheadline).lineLimit(1)
                Spacer(minLength: 0)
                if !r.inFolder {
                    Label(FileMentions.companion.whereOf(ref: r.ref), systemImage: Self.placeIcon(r.ref.root))
                        .font(.caption).foregroundStyle(.tertiary).lineLimit(1).frame(maxWidth: 140, alignment: .trailing)
                }
                if r.folder { Image(systemName: "chevron.right").font(.caption).foregroundStyle(.tertiary) }
            }
            .padding(.vertical, 8).contentShape(.rect)
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("file-mention")
    }

    /// The text and cursor a pick in the "@" list leaves.
    private func put(_ picked: Mentions.Picked?) {
        guard let picked else { return }
        typed = picked.text
        selection = Cursor.at(Int(picked.cursor), in: picked.text)
    }

    /// [name] with what was typed in it in bold.
    private static func lit(_ name: String, _ q: String) -> AttributedString {
        var out = AttributedString(name)
        if !q.isEmpty, let r = out.range(of: q, options: .caseInsensitive) { out[r].inlinePresentationIntent = .stronglyEmphasized }
        return out
    }

    private static func placeIcon(_ root: String) -> String {
        switch root {
        case "server": "externaldrive"
        case "computer": "desktopcomputer"
        default: "folder.badge.person.crop"
        }
    }

    /// Words the chat starts with, in place of what is typed, the cursor at their end: taken once, so coming back to
    /// the chat (a chip opened and closed) keeps what was typed over them.
    private func fill() {
        guard let words = box.takeFilled(), !words.isEmpty else { return }
        typed = words
        selection = Cursor.at(words.utf16.count, in: words)
    }

    private func quote() {
        guard let ref = box.quoted?.ref else { return }
        refs.append(Passage(ref: ref))
        box.edited()
        focused = true
    }

    private var message: String { typed.trimmingCharacters(in: .whitespacesAndNewlines) }

    private func send() {
        guard !box.waitsForFiles() else { return }
        let text = Quote.shared.message(text: message, refs: refs.map(\.ref))
        refs = []
        if !typed.isEmpty { restored = "" } // emptied by Send, not edited: a retry keeps the failed message's key
        typed = ""
        onSent()
        Task { _ = await box.send(text) } // a failed one comes back through `back`
    }

    /// The box shows another draft: what is typed is left with the one before, and the new one's failed and unsent words come in.
    private func switchDraft(to now: String) {
        guard let before = shownKey, before != now else { return } // not on screen: its .task takes the draft
        putAway(with: before)
        shownKey = now
        unsent()
        take()
    }

    /// Moves what is typed to the draft [key]: out of the box, so that it is in one place and comes back once (#2636).
    private func putAway(with key: String) {
        // Words left there meanwhile, by a box of the same chat that went off screen after this one came on, stay in front.
        let waiting = key == box.draftKey ? box.takeUnsent() : ""
        box.leave(OutboxKt.withFailed(failed: waiting, typedSince: Quote.shared.message(text: typed, refs: refs.map(\.ref))), draftKey: key)
        refs = []
        if !typed.isEmpty { restored = "" } // emptied here, not edited
        typed = ""
    }

    /// What was typed and not sent when the chat was last left comes back once, in front of what is in the box.
    private func unsent() {
        let left = box.takeUnsent()
        guard !left.isEmpty else { return }
        restore(left)
    }

    private func restore(_ raw: String) {
        let parts = Quote.shared.split(raw: raw)
        refs = parts.refs.map { Passage(ref: $0) } + refs
        let now = OutboxKt.withFailed(failed: parts.text, typedSince: typed)
        restored = now
        typed = now
    }

    /// A failed message waits: into the box, in front of what was typed since.
    private func take() {
        // Off screen, .task takes it. Until the box has switched to the draft open now, it is that draft's, not the one typed in.
        guard shownKey == box.draftKey else { return }
        if let back = box.takeFailed(typed: "") { restore(back) }
    }

    private func pick(_ items: [PhotosPickerItem]) {
        guard !items.isEmpty else { return }
        photos = []
        for item in items {
            let pick = box.picking() // from now on, also while the phone still fetches it from iCloud
            Task {
                let name = PickedFile.name(of: item.supportedContentTypes.first)
                // A photo or video that can't be read or kept says so: the owner would send thinking it went along.
                guard let picked = try? await item.loadTransferable(type: PickedFile.self) else { return pick.failed(name: name) }
                defer { try? FileManager.default.removeItem(at: picked.folder) } // uploaded or not, the copy goes
                await pick.attach(picked.url, name: name)
            }
        }
    }

    private func importFile(_ url: URL, _ pick: FilePick) async {
        let name = url.lastPathComponent
        guard url.startAccessingSecurityScopedResource() else { return pick.failed(name: name) }
        defer { url.stopAccessingSecurityScopedResource() }
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: folder) } // uploaded or not, the copy goes
        let copy = folder.appendingPathComponent(name)
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        guard (try? FileManager.default.copyItem(at: url, to: copy)) != nil else { return pick.failed(name: name) }
        await pick.attach(copy, name: name)
    }
}

/// A notice over a chat for three seconds ("Stopping…", a file that didn't upload); each new one its full three.
struct NoticeOverlay: ViewModifier {
    let notice: String?
    let count: Int
    @State private var shown: String?
    @State private var timer: Task<Void, Never>?

    func body(content: Content) -> some View {
        content
            .overlay(alignment: .top) {
                if let shown { Text(shown).font(.callout).padding(10).background(.thinMaterial, in: .capsule).padding(.top, 8) }
            }
            .onChange(of: count) {
                shown = notice
                timer?.cancel()
                timer = Task { try? await Task.sleep(for: .seconds(3)); if !Task.isCancelled { shown = nil } }
            }
    }
}

/// A file or folder mentioned with "@": its icon by its kind (FileMentions.kindOf), in the "@" list and on the owner's
/// bubble's chip.
enum MentionedFile {
    static func icon(_ kind: String) -> String {
        switch kind {
        case "folder": "folder.fill"
        case "table": "tablecells"
        case "image": "photo"
        default: "doc.text"
        }
    }

    /// As Files' icons: folders amber, tables green, pictures blue; the system's colours, for light and dark.
    static func tint(_ kind: String) -> AnyShapeStyle {
        switch kind {
        case "folder": AnyShapeStyle(Color.orange)
        case "table": AnyShapeStyle(Color.green)
        case "image": AnyShapeStyle(Color.blue)
        default: AnyShapeStyle(.secondary)
        }
    }
}
