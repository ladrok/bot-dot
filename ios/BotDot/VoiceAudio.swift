import AVFoundation
import Foundation
import BotdotShared

// The platform's part of a voice conversation (ADR 328, #2334), as Android's VoiceAudio.kt: the microphone, the
// connection to ElevenLabs' speech to text and the speaker. What a conversation does with them is the shared
// VoiceConversation's.

/// The phone's sound while a conversation goes: play and record, as a call is (the system's echo cancelling and noise
/// suppression), through the speaker. The owner's music or podcast pauses, and carries on after it (Android's
/// transient audio focus).
enum VoiceSession {
    static func begin() {
        let session = AVAudioSession.sharedInstance()
        try? session.setCategory(.playAndRecord, mode: .voiceChat, options: [.defaultToSpeaker, .allowBluetoothHFP])
        try? session.setActive(true)
    }

    static func end() {
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }
}

/// The microphone (AVAudioEngine): 16 kHz mono 16-bit PCM in pieces of 100 ms, the form ElevenLabs' realtime speech to
/// text takes (`audio_format=pcm_16000`), converted from the phone's own form on the engine's thread. Voice processing
/// is on, as a call's: its echo cancelling keeps the voice of the reply out of what is heard where the phone can.
final class PhoneVoiceMic: NSObject, PhoneMic, @unchecked Sendable {
    private let engine = AVAudioEngine()
    private let lock = NSLock()
    private var pending = Data()
    private var running = false
    private static let piece = 16000 / 10 * 2 // bytes in 100 ms

    func start(onPcm: @escaping (Data) -> Void) -> Bool {
        guard AVAudioApplication.shared.recordPermission == .granted else { return false }
        let input = engine.inputNode
        try? input.setVoiceProcessingEnabled(true)
        // Voice processing ducks the other sound of the phone, the reply's voice too: only as little as it can.
        input.voiceProcessingOtherAudioDuckingConfiguration = .init(enableAdvancedDucking: false, duckingLevel: .min)
        let from = input.outputFormat(forBus: 0)
        guard from.sampleRate > 0, from.channelCount > 0,
              let to = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: 16000, channels: 1, interleaved: true),
              let converter = AVAudioConverter(from: from, to: to) else { return false }
        input.installTap(onBus: 0, bufferSize: 4096, format: from) { [weak self] buffer, _ in
            guard let self, let pcm = Self.convert(buffer, converter, to) else { return }
            for piece in self.pieces(adding: pcm) { onPcm(piece) }
        }
        engine.prepare()
        do { try engine.start() } catch {
            input.removeTap(onBus: 0)
            return false // another app holds the microphone (a call)
        }
        lock.withLock { running = true; pending = Data() }
        return true
    }

    func stop() {
        lock.withLock { running = false; pending = Data() }
        engine.inputNode.removeTap(onBus: 0)
        engine.stop()
    }

    /// What was heard so far, cut into whole pieces of 100 ms; the rest waits for the next buffer.
    private func pieces(adding pcm: Data) -> [Data] {
        lock.withLock {
            guard running else { return [] }
            pending.append(pcm)
            var out: [Data] = []
            while pending.count >= Self.piece {
                out.append(pending.prefix(Self.piece))
                pending = Data(pending.dropFirst(Self.piece))
            }
            return out
        }
    }

    private static func convert(_ buffer: AVAudioPCMBuffer, _ converter: AVAudioConverter, _ to: AVAudioFormat) -> Data? {
        let frames = AVAudioFrameCount(Double(buffer.frameLength) * to.sampleRate / buffer.format.sampleRate) + 16
        guard let out = AVAudioPCMBuffer(pcmFormat: to, frameCapacity: frames) else { return nil }
        var given = false
        var error: NSError?
        converter.convert(to: out, error: &error) { _, status in
            if given { status.pointee = .noDataNow; return nil }
            given = true
            status.pointee = .haveData
            return buffer
        }
        guard error == nil, out.frameLength > 0, let samples = out.int16ChannelData else { return nil }
        return Data(bytes: samples[0], count: Int(out.frameLength) * 2)
    }
}

/// Opens the connection to ElevenLabs' realtime speech to text (URLSessionWebSocketTask).
final class PhoneVoiceSockets: NSObject, VoiceSockets, @unchecked Sendable {
    func open(url: String, listener: any VoiceSocketsListener) -> any VoiceSocket {
        PhoneVoiceSocket(url: url, listener: listener)
    }
}

/// One connection. It is quiet while the owner is, so nothing times it out, and a ping every 20 s tells a connection that
/// only looks open (as Android's). The listener hears its end once, however it ended.
private final class PhoneVoiceSocket: NSObject, VoiceSocket, URLSessionWebSocketDelegate, @unchecked Sendable {
    private let listener: any VoiceSocketsListener
    private let lock = NSLock()
    private var session: URLSession?
    private var task: URLSessionWebSocketTask?
    private var ended = false
    private var pinging: Task<Void, Never>?

    init(url: String, listener: any VoiceSocketsListener) {
        self.listener = listener
        super.init()
        guard let address = URL(string: url) else { end(); return }
        let config = URLSessionConfiguration.default
        config.timeoutIntervalForRequest = .infinity
        let session = URLSession(configuration: config, delegate: self, delegateQueue: nil)
        let task = session.webSocketTask(with: address)
        lock.withLock { self.session = session; self.task = task }
        let ping = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(20))
                guard let self, !Task.isCancelled else { return }
                task.sendPing { [weak self] error in if error != nil { self?.end() } }
            }
        }
        lock.withLock { pinging = ping }
        task.resume()
        receive(task)
    }

    private func receive(_ task: URLSessionWebSocketTask) {
        task.receive { [weak self] result in
            guard let self else { return }
            switch result {
            case .success(.string(let text)):
                self.listener.onMessage(text: text)
                self.receive(task)
            case .success:
                self.receive(task)
            case .failure:
                self.end()
            }
        }
    }

    func send(text: String) {
        lock.withLock { task }?.send(.string(text)) { _ in }
    }

    func close() {
        let task = lock.withLock { self.task }
        task?.cancel(with: .normalClosure, reason: nil)
        end()
    }

    private func end() {
        let (first, ping, session): (Bool, Task<Void, Never>?, URLSession?) = lock.withLock {
            if ended { return (false, nil, nil) }
            ended = true
            return (true, pinging, self.session)
        }
        guard first else { return }
        ping?.cancel()
        session?.invalidateAndCancel() // the session holds its delegate (this) until then
        listener.onClosed()
    }

    func urlSession(_ session: URLSession, webSocketTask: URLSessionWebSocketTask, didOpenWithProtocol protocol: String?) {
        listener.onOpen()
    }

    func urlSession(_ session: URLSession, webSocketTask: URLSessionWebSocketTask, didCloseWith closeCode: URLSessionWebSocketTask.CloseCode, reason: Data?) {
        end()
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: (any Error)?) {
        end()
    }
}

/// Plays the speech botdot makes (mp3), a piece at a time (AVAudioPlayer), as Android's MediaVoiceOut. Called on the main
/// thread, as the shared layer runs a conversation there.
@MainActor
final class PhoneVoiceSpeaker: NSObject, @preconcurrency PhoneSpeaker, AVAudioPlayerDelegate {
    private var player: AVAudioPlayer?
    private var done: (() -> Void)?

    func play(audio: Data, started: @escaping () -> Void, done: @escaping () -> Void) {
        release()
        guard let p = try? AVAudioPlayer(data: audio) else { done(); return }
        p.delegate = self
        player = p
        self.done = done
        if p.play() { started() } else { finish(p) }
    }

    func pause() { player?.pause() }
    func resume() { player?.play() }
    func stop() { release() }

    private func finish(_ p: AVAudioPlayer) {
        guard player === p, let done else { return }
        release()
        done()
    }

    private func release() {
        done = nil
        player?.delegate = nil
        player?.stop()
        player = nil
    }

    func audioPlayerDidFinishPlaying(_ player: AVAudioPlayer, successfully flag: Bool) { finish(player) }
    func audioPlayerDecodeErrorDidOccur(_ player: AVAudioPlayer, error: (any Error)?) { finish(player) }
}
