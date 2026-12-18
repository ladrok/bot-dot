import AVFoundation
import Observation
import SwiftUI
import BotdotShared

/// A chat's voice conversation on screen (ADR 328, #2334), a bot's or the Chief's: the shared VoiceCallDesk's bar, what
/// it tells the owner, and whether the voice button is drawn (botdot offers it and an ElevenLabs key is saved). What the
/// conversation does is the shared layer's; this asks for the microphone and gives it the phone's audio.
@MainActor
@Observable
final class VoiceCallModel {
    /// The bar while a conversation goes; nil when none does.
    private(set) var bar: VoiceBar?
    /// The voice button is drawn.
    private(set) var offered = false
    /// A line the conversation tells the owner, counted so the same line said again shows again.
    private(set) var notice: (text: String?, count: Int) = (nil, 0)
    /// The microphone was refused: the owner is told where to allow it.
    var refused = false
    private let desk: VoiceCallDesk
    private let setup: VoiceSetup
    private var watching: [Kotlinx_coroutines_coreJob] = []
    private var sounding = false

    init(desk: VoiceCallDesk, setup: VoiceSetup) {
        self.desk = desk
        self.setup = setup
    }

    func watch() {
        guard watching.isEmpty else { return }
        watching = [
            desk.watch { [weak self] bar in MainActor.assumeIsolated { self?.show(bar) } },
            desk.notices { [weak self] line in MainActor.assumeIsolated { self?.tell(line) } },
            desk.ended { [weak self] in MainActor.assumeIsolated { self?.ended() } },
            setup.watch { [weak self] _ in MainActor.assumeIsolated { self?.offered = self?.setup.available() == true } },
        ]
    }

    /// The chat left the screen: the conversation ends, as on Android.
    func unwatch() {
        hangUp()
        watching.forEach { $0.cancel(cause: nil) }
        watching = []
    }

    /// The voice button: the microphone is asked for at the tap, and the owner told where to allow it when refused.
    func start() {
        switch AVAudioApplication.shared.recordPermission {
        case .granted: begin()
        case .undetermined:
            AVAudioApplication.requestRecordPermission { ok in
                Task { @MainActor [weak self] in if ok { self?.begin() } else { self?.refused = true } }
            }
        default: refused = true
        }
    }

    func mute() { desk.mute() }
    func hangUp() { desk.hangUp() }

    private func begin() {
        guard !desk.on else { return }
        VoiceSession.begin()
        sounding = true
        desk.start(mic: PhoneVoiceMic(), sockets: PhoneVoiceSockets(), speaker: PhoneVoiceSpeaker())
    }

    private func show(_ bar: VoiceBar?) { self.bar = bar }

    /// The conversation ended (hung up, or by itself): the phone's other sound carries on.
    private func ended() {
        guard sounding else { return }
        sounding = false
        VoiceSession.end()
    }

    private func tell(_ line: String) { notice = (line, notice.count + 1) }
}

/// The bar of a voice conversation above the message box, as Android's VoiceBarRow and the web page's `.voice-bar`: what
/// the conversation is doing (Listening, Working, Speaking, or Muted), the words heard so far, the microphone's switch and
/// Hang up.
struct VoiceBarView: View {
    let bar: VoiceBar
    let onMute: () -> Void
    let onHangUp: () -> Void

    var body: some View {
        HStack(spacing: 8) {
            // The mode is read out when it changes; the words heard so far are not (they change every moment).
            Text(bar.label).font(.subheadline.weight(.semibold)).lineLimit(1)
                .accessibilityAddTraits(.updatesFrequently)
            Text(bar.caption).font(.subheadline).foregroundStyle(.secondary).lineLimit(1).truncationMode(.head)
                .frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityHidden(true)
            Button(action: onMute) {
                Image(systemName: bar.muted ? "mic.slash.fill" : "mic.fill")
                    .foregroundStyle(bar.muted ? .red : .primary)
                    .frame(width: 44, height: 44)
            }
            .accessibilityLabel(bar.muted ? tr("Unmute") : tr("Mute"))
            Button(action: onHangUp) {
                Image(systemName: "phone.down.fill").foregroundStyle(.red).frame(width: 44, height: 44)
            }
            .accessibilityLabel(tr("Hang up"))
        }
        .buttonStyle(.plain)
        .padding(.leading, 12).padding(.trailing, 4)
        .background(.quaternary, in: .rect(cornerRadius: 14))
        .accessibilityIdentifier("voice-bar")
    }
}

/// Settings → Voice conversation (ADR 328), as Android's VoiceSection and the web page's voice card: the owner's
/// ElevenLabs key, saved and removed here and shown by its last four, and the voice a conversation speaks with. Shown
/// only from a botdot that offers voice conversations; what it saves is the shared VoiceSetup's, so the voice button
/// comes and goes with the key.
struct VoiceSettingsView: View {
    let setup: VoiceSetup
    @State private var info: VoiceInfo?
    @State private var voices: VoiceList?
    @State private var voicesError: String?
    @State private var failed: String?
    @State private var key = ""
    @State private var busy = false
    @State private var askRemove = false
    @State private var said: (text: String?, count: Int) = (nil, 0)

    var body: some View {
        Form {
            if let info {
                if let last = info.key {
                    Section {
                        Text(tr("ElevenLabs key {key}", ["key": last]))
                        if let list = voices {
                            Picker(tr("Voice"), selection: Binding(get: { list.voice?.id ?? "" }, set: { choose($0, list) })) {
                                Text(tr("Default voice")).tag("")
                                ForEach(list.voices, id: \.id) { Text($0.name).tag($0.id) }
                            }
                            .accessibilityIdentifier("voice-choice")
                        } else {
                            Text(voicesError ?? tr("Checking…")).foregroundStyle(.secondary)
                        }
                        Button(tr("Remove the key"), role: .destructive) { askRemove = true }
                    }
                } else {
                    Section {
                        SecureField(tr("ElevenLabs API key"), text: $key)
                            .textInputAutocapitalization(.never).autocorrectionDisabled()
                            .accessibilityIdentifier("voice-key")
                        Button(busy ? tr("Checking…") : tr("Save")) { save() }
                            .disabled(key.trimmingCharacters(in: .whitespaces).isEmpty || busy)
                    }
                }
            } else if let failed {
                Text(failed).foregroundStyle(.red)
            } else {
                ProgressView().frame(maxWidth: .infinity)
            }
        }
        .navigationTitle(tr("Voice conversation"))
        .navigationBarTitleDisplayMode(.inline)
        .modifier(NoticeOverlay(notice: said.text, count: said.count))
        .alert(tr("Remove the ElevenLabs key? Voice conversations stop until you save a key again."), isPresented: $askRemove) {
            Button(tr("Remove"), role: .destructive) { remove() }
            Button(tr("Cancel"), role: .cancel) {}
        }
        .task {
            do { info = try await setup.load() } catch { failed = error.localizedDescription }
        }
        // The account's voices, once there is a key to ask with.
        .task(id: info?.key) {
            voices = nil
            voicesError = nil
            guard info?.key != nil else { return }
            do { voices = try await setup.voices() } catch { voicesError = error.localizedDescription }
        }
    }

    private func tell(_ line: String) { said = (line, said.count + 1) }

    private func save() {
        busy = true
        Task {
            // ElevenLabs checks it first; why it was refused comes back in the error.
            do { info = try await setup.saveKey(key: key); key = ""; tell(tr("Voice key saved")) } catch { tell(error.localizedDescription) }
            busy = false
        }
    }

    private func choose(_ id: String, _ list: VoiceList) {
        Task {
            do {
                let now = try await setup.choose(id: id)
                info = now
                voices = VoiceList(voices: list.voices, voice: now.voice)
                tell(tr("Saved"))
            } catch { tell(error.localizedDescription) }
        }
    }

    private func remove() {
        Task {
            do { info = try await setup.removeKey(); tell(tr("Voice key removed")) } catch { tell(error.localizedDescription) }
        }
    }
}

/// Settings' Voice conversation row: the key by its last four once one is saved, and the section behind it.
struct VoiceRow: View {
    let setup: VoiceSetup
    @State private var info: VoiceInfo?
    @State private var offered = false
    @State private var watching: [Kotlinx_coroutines_coreJob] = []

    var body: some View {
        Group {
            if offered {
                NavigationLink { VoiceSettingsView(setup: setup) } label: {
                    LabeledContent(tr("Voice conversation"), value: info?.key.map { tr("ElevenLabs key {key}", ["key": $0]) } ?? "")
                }
                .accessibilityIdentifier("voice-conversation")
            }
        }
        .onAppear {
            guard watching.isEmpty else { return }
            watching = [
                setup.watch { now in MainActor.assumeIsolated { info = now } },
                // botdot's features may come after Settings opened: the row comes with them.
                setup.watchOffered { on in MainActor.assumeIsolated { offered = on.boolValue } },
            ]
        }
        .onDisappear { watching.forEach { $0.cancel(cause: nil) }; watching = [] }
    }
}
