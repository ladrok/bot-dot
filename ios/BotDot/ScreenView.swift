import SwiftUI
import WebKit
import BotdotShared

/// A bot's computer screen, as the Android app's: botdot's own screen page (noVNC) in a web view with the phone's
/// session. Watching only, unless you take control; then "I'm done" hands the screen back and the bot carries on.
/// Reset erases the account's computer after a question in the server's words; Update makes it again from a newer
/// desktop when one is offered; a bot's old computer of its own is shown above the screen, with Copy its files and Erase it.
/// "I'm done" always closes the screen (#1743); when it did not go back to the bot, [onSaid] gets botdot's words, for
/// the screen below to show once this one is gone. A bot with a machine of its own on boat.dev shows its desktop (BoatView).
struct ScreenView: View {
    let home: HomeStore
    let botId: String
    let name: String
    let onSaid: (String) -> Void
    /// Which page it is, decided once by the shared layer (BoatStore.opens); nil until then.
    @State private var boat: Bool?

    var body: some View {
        switch boat {
        case true?: BoatView(home: home, botId: botId, name: name, onSaid: onSaid)
        case false?: ComputerScreenView(home: home, botId: botId, name: name, onSaid: onSaid)
        case nil:
            ZStack { Color.black.ignoresSafeArea(edges: .bottom); ProgressView().tint(.white) }
                .navigationTitle(name).navigationBarTitleDisplayMode(.inline)
                .task { boat = (try? await BoatStore.companion.opens(home: home, botId: botId))?.boolValue ?? false }
        }
    }
}

/// A seat on the account's computer, or the owner's own PC (ADR 335): botdot's screen page.
struct ComputerScreenView: View {
    let home: HomeStore
    let botId: String
    let name: String
    let onSaid: (String) -> Void
    @State private var model: ScreenModel?
    @State private var askReset = false
    @State private var askUpdate = false
    @State private var askErase = false
    @State private var toast: String?
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        VStack(spacing: 0) {
            if let model, let state = model.state, let old = state.old { oldComputer(model, state, old) }
            ZStack {
                Color.black.ignoresSafeArea(edges: .bottom)
                if let model, let state = model.state {
                    content(model, state)
                } else {
                    ProgressView().tint(.white)
                }
            }
        }
        .overlay(alignment: .bottom) {
            if let toast {
                Text(toast).padding(12).background(.regularMaterial, in: .capsule).padding(.bottom, 16)
                    .accessibilityIdentifier("screen-toast")
            }
        }
        .navigationTitle(name)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if let model, let state = model.state {
                if state.handBack {
                    Button(state.doneLabel) { Task { _ = await model.done() } }
                        .accessibilityIdentifier("screen-done")
                }
                if state.canControl {
                    Button(state.controlLabel) { model.control() }
                        .tint(state.control ? .red : nil)
                        .accessibilityIdentifier("screen-control")
                }
                if let update = state.updateLabel {
                    Button(update) { askUpdate = true }.accessibilityIdentifier("screen-update")
                }
                if state.resets {
                    Button(tr("Reset")) { askReset = true }.tint(.red).accessibilityIdentifier("screen-reset")
                }
            }
        }
        // The question names the bots that work on the account's computer and what is lost: the server's words.
        .alert(resetWords?.title ?? "", isPresented: $askReset, presenting: resetWords) { words in
            Button(words.yes, role: .destructive) { Task { await model?.reset() } }
            Button(tr("Keep"), role: .cancel) {}
        } message: { words in
            Text(words.text)
        }
        .alert("", isPresented: $askUpdate) {
            Button(model?.state?.updateLabel ?? tr("Update")) { Task { await model?.update() } }
            Button(tr("Not now"), role: .cancel) {}
        } message: {
            Text(model?.state?.updateText ?? "")
        }
        .alert("", isPresented: $askErase) {
            Button(model?.state?.oldErase ?? tr("Erase it"), role: .destructive) { Task { await model?.eraseOld() } }
            Button(tr("Keep"), role: .cancel) {}
        } message: {
            Text(model?.state?.old?.confirm ?? "")
        }
        .task(id: model?.state?.toastId) {
            guard let text = model?.state?.toast else { return }
            toast = text
            try? await Task.sleep(for: .seconds(3))
            if toast == text { toast = nil }
        }
        .task {
            if model == nil {
                let made = ScreenModel(home: home, botId: botId)
                made.start()
                model = made
            }
        }
        .onDisappear { model?.stop(); model = nil }
        // "I'm done" closes the screen (ADR 225), handed back or not (#1743): what botdot said goes to the screen below.
        .onChange(of: model?.state?.closed) { _, closed in
            guard closed == true else { return }
            if let words = model?.state?.notice { onSaid(words) }
            dismiss()
        }
    }

    @ViewBuilder
    private func content(_ model: ScreenModel, _ state: ScreenState) -> some View {
        if let page = state.url.flatMap(URL.init(string:)) {
            ScreenPage(url: page, cookie: model.cookie(for: page)).ignoresSafeArea(edges: .bottom)
        } else if state.off {
            VStack(spacing: 12) {
                Text(state.offLine).foregroundStyle(.white).multilineTextAlignment(.center)
                Button(state.startLabel) { model.startScreen() }.tint(.white)
            }
            .padding(24)
        } else if state.failed {
            Text(state.errorLine).foregroundStyle(.white).padding(24).accessibilityIdentifier("screen-error")
        } else if state.state == ComputerScreen.shared.RESET {
            Text(state.resetLine).foregroundStyle(.white).multilineTextAlignment(.center).padding(24)
        } else {
            VStack(spacing: 12) {
                ProgressView().tint(.white)
                Text(state.waitLine).foregroundStyle(.white)
            }
        }
    }
}

extension ComputerScreenView {
    /// Reset's question for this bot: the server's words, or the words for its own computer on a server from before.
    fileprivate var resetWords: ComputerWords? { model?.state?.resetWords(botName: name) }

    /// The bot's old computer of its own, kept and stopped until its files are copied and it is erased (#107).
    @ViewBuilder
    fileprivate func oldComputer(_ model: ScreenModel, _ state: ScreenState, _ old: OldComputer) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(old.text).font(.subheadline)
            HStack {
                Spacer()
                Button(state.oldCopy) { Task { await model.copyOld() } }.buttonStyle(.borderless)
                Button(state.oldErase, role: .destructive) { askErase = true }.buttonStyle(.borderless)
            }
        }
        .padding(.horizontal, 16).padding(.vertical, 12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(.bar)
    }
}

/// The screen's page in a WKWebView that keeps nothing after it closes. The session's cookie is set before the page
/// loads, so the page and its WebSocket pass the front door (ADR 028), as Android's WebView does.
struct ScreenPage: UIViewRepresentable {
    let url: URL
    let cookie: HTTPCookie?

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        let view = WKWebView(frame: .zero, configuration: config)
        view.isOpaque = false
        view.backgroundColor = .black
        view.scrollView.backgroundColor = .black
        #if DEBUG
        view.isInspectable = true
        #endif
        return view
    }

    func updateUIView(_ view: WKWebView, context: Context) {
        // Taking or giving up control is another address: the page loads again, as on Android.
        guard view.url != url, context.coordinator.loading != url else { return }
        context.coordinator.loading = url
        let request = URLRequest(url: url)
        // Only the latest address loads: a quick second toggle cancels the first before its page loads.
        context.coordinator.task?.cancel()
        context.coordinator.task = Task { @MainActor in
            if let cookie { await view.configuration.websiteDataStore.httpCookieStore.setCookie(cookie) }
            guard !Task.isCancelled else { return }
            view.load(request)
        }
    }

    func makeCoordinator() -> Coordinator { Coordinator() }

    final class Coordinator {
        var loading: URL?
        var task: Task<Void, Never>?
    }
}
