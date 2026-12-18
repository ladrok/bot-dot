import SwiftUI
import WebKit
import Observation
import BotdotShared

/// The desktop of a bot's machine of its own on boat.dev (#564), as Android's BoatScreen: boat.dev's stream in a web
/// view, from a new address botdot hands out when the screen opens and again every few minutes while it is open, which
/// keeps the machine on (the shared layer's BoatDesk). Watching only, unless you take control; then "I'm done" hands
/// the screen back and the bot carries on. "I'm done" always closes the screen (#1743); when it did not go back,
/// [onSaid] gets botdot's words, for the screen below to show once this one is gone.
struct BoatView: View {
    let home: HomeStore
    let botId: String
    let name: String
    let onSaid: (String) -> Void
    @State private var model: BoatModel?
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        ZStack {
            // Black under the stream only: the top bar keeps the app's own colours, as Android's.
            Color.black.ignoresSafeArea(edges: .bottom)
            if let state = model?.state {
                content(state)
            } else {
                ProgressView().tint(.white)
            }
        }
        .navigationTitle(BoatPage.shared.title(name: name))
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if let model, let state = model.state {
                if state.handBack {
                    Button(state.doneLabel) { Task { _ = await model.done() } }
                        .accessibilityIdentifier("boat-done")
                }
                if state.canControl {
                    Button(state.controlLabel) { model.control() }
                        .tint(state.control ? .red : nil)
                        .accessibilityIdentifier("boat-control")
                }
            }
        }
        .task {
            if model == nil {
                let made = BoatModel(home: home, botId: botId)
                made.start()
                model = made
            }
        }
        // Leaving ends the asking, so the machine is no longer kept on for this screen.
        .onDisappear { model?.stop(); model = nil }
        .onChange(of: model?.state?.closed) { _, closed in
            guard closed == true else { return }
            if let words = model?.state?.notice { onSaid(words) }
            dismiss()
        }
    }

    @ViewBuilder
    private func content(_ state: BoatState) -> some View {
        if let page = state.url.flatMap(URL.init(string:)) {
            BoatPageView(url: page)
                .ignoresSafeArea(edges: .bottom)
                // Watching: a shield over the stream keeps taps off the machine until you take control.
                .overlay { if !state.control { Color.clear.contentShape(Rectangle()).accessibilityHidden(true) } }
        } else if let error = state.error {
            Text(error).foregroundStyle(.white).multilineTextAlignment(.center).padding(24)
                .accessibilityIdentifier("boat-error")
        } else {
            VStack(spacing: 12) {
                ProgressView().tint(.white)
                Text(state.waitLine).foregroundStyle(.white)
            }
        }
    }
}

/// One bot's boat.dev desktop: the shared layer's BoatStore on Home's Store, and the state it pushes.
@MainActor
@Observable
final class BoatModel {
    private(set) var state: BoatState?
    let store: BoatStore
    private var watching: Kotlinx_coroutines_coreJob?

    init(home: HomeStore, botId: String) {
        store = BoatStore(home: home, botId: botId)
    }

    func start() {
        guard watching == nil else { return }
        watching = store.watch { [weak self] state in
            MainActor.assumeIsolated { self?.state = state }
        }
    }

    func stop() {
        watching?.cancel(cause: nil)
        watching = nil
        store.close()
    }

    func control() { store.control() }

    /// "I'm done": whether the screen went back to the bot.
    func done() async -> Bool { (try? await store.done())?.boolValue ?? false }
}

/// boat.dev's stream in a WKWebView that keeps nothing after it closes and plays at once, as Android's WebView.
/// A new address loads only after the one shown stopped showing (BoatDesk keeps the one it shows).
struct BoatPageView: UIViewRepresentable {
    let url: URL

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.allowsInlineMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []
        let view = WKWebView(frame: .zero, configuration: config)
        view.isOpaque = false
        view.backgroundColor = .black
        view.scrollView.backgroundColor = .black
        return view
    }

    func updateUIView(_ view: WKWebView, context: Context) {
        guard context.coordinator.loaded != url else { return }
        context.coordinator.loaded = url
        view.load(URLRequest(url: url))
    }

    func makeCoordinator() -> Coordinator { Coordinator() }

    final class Coordinator {
        var loaded: URL?
    }
}
