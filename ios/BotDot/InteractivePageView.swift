import SwiftUI
import UIKit
import WebKit
import BotdotShared

extension ViewerView {
    /// A bot's interactive page (#399): the line that says it is isolated, Full screen, Versions and Download, a
    /// notice over an older version shown, then the page in its own frame.
    @ViewBuilder
    func interactive(_ site: InteractiveView) -> some View {
        VStack(spacing: 0) {
            if !full {
                VStack(alignment: .leading, spacing: 8) {
                    Label(InteractivePages.shared.ISOLATED, systemImage: "lock.fill").font(.caption).foregroundStyle(.secondary)
                    HStack {
                        Button(tr("Full screen")) { full = true }
                        Button(tr("Versions")) { versions = true }
                        Button(tr("Download")) { Task { if let url = await model.fetch() { sharing = SharedFile(url: url) } } }
                    }
                    .buttonStyle(.bordered).font(.subheadline)
                    if site.shown != site.current {
                        VStack(alignment: .leading, spacing: 8) {
                            Text(InteractivePages.shared.olderShown(shown: site.shown, current: site.current)).font(.subheadline)
                            HStack {
                                Button(tr("Go back to this version")) { Task { await model.setVersion(Int(site.shown)) } }.buttonStyle(.borderedProminent)
                                Button(tr("Show the current one")) { Task { await model.show(version: nil) } }
                            }
                        }
                        .padding(12).background(.orange.opacity(0.15), in: .rect(cornerRadius: 10))
                    }
                }
                .padding(.horizontal).padding(.vertical, 8)
            }
            if let frame = site.frame {
                ViewerAppFrame(frame: frame, values: site.values, site: site, opening: model.viewer.opening, go: { model.viewer.go(frame: frame, url: $0) })
                    .ignoresSafeArea(edges: .bottom)
                    .overlay(alignment: .topTrailing) {
                        if full {
                            Button { full = false } label: { Image(systemName: "arrow.down.right.and.arrow.up.left").padding(10) }
                                .buttonStyle(.bordered).clipShape(Circle()).padding()
                                .accessibilityLabel(tr("Full screen"))
                        }
                    }
            } else {
                ContentUnavailableView(tr("This machine can't show interactive pages yet"), systemImage: "lock.rectangle")
            }
        }
    }
}

/// An app's page in the viewer (ADR 353): the same app as its card, handed its data and its saves kept, where the
/// shared layer says it is held (a bot's page, the version it shows, a botdot with app-tiles); else the page alone.
/// What the app could not save is said over it.
private struct ViewerAppFrame: View {
    let frame: String
    let values: [String: Kotlinx_serialization_jsonJsonElement]?
    let site: InteractiveView
    let opening: DocumentView.Opening
    let go: (String) -> InteractivePagesGo
    @Environment(\.appDesk) private var desk
    @State private var said: String?

    var body: some View {
        // Another address, or the page held or let go, is a new web view, as Android keys it by its frame.
        InteractiveFrame(frame: frame, values: values, go: go, hold: hold)
            .id("\(frame) \(hold != nil)")
            .overlay(alignment: .bottom) {
                if let said { Text(said).padding(12).background(.regularMaterial, in: .capsule).padding(.bottom, 16) }
            }
            .task(id: hold == nil) {
                guard let desk, hold != nil else { return }
                for await e in desk.data.errors {
                    said = e
                    Task { try? await Task.sleep(for: .seconds(3)); if said == e { said = nil } }
                }
            }
    }

    private var hold: AppHold? {
        guard let desk, let botId = opening.botId, let slug = opening.slug, desk.holds(botId: botId, site: site) else { return nil }
        return AppHold(desk: desk, botId: botId, slug: slug, rev: nil)
    }
}

/// An interactive page held as an app (ADR 353, Android's AppHold): its frame is handed the data botdot keeps for the
/// page and what it saves goes to botdot ([AppDesk]'s AppData). [onHeight]: how high it says its content is, within limits.
struct AppHold {
    let desk: AppDesk
    let botId: String
    let slug: String
    let rev: String?
    var onHeight: (Int) -> Void = { _ in }
}

/// An interactive page's frame: JavaScript for the page and nothing else, nothing kept, no new windows, no bridge to
/// the app. Its own files load; a link out, or the page's own request for one, asks first and opens in the browser.
/// Held as an app ([hold]), its user agent says it is framed and what it saves and how high it is come in as
/// navigations of the page's own window that are never loaded (the shared InteractivePages.APP_LISTENER), as on Android.
struct InteractiveFrame: UIViewRepresentable {
    let frame: String
    let values: [String: Kotlinx_serialization_jsonJsonElement]?
    let go: (String) -> InteractivePagesGo
    var hold: AppHold? = nil

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.preferences.javaScriptCanOpenWindowsAutomatically = false
        config.mediaTypesRequiringUserActionForPlayback = .all
        // An app's page is its web view's top window: its user agent says it is framed (the kit waits for its data and reports its height).
        if hold != nil { config.applicationNameForUserAgent = "Mobile/15E148 " + InteractivePages.shared.USER_AGENT }
        let web = WKWebView(frame: .zero, configuration: config)
        web.navigationDelegate = context.coordinator
        if let hold {
            web.isOpaque = false
            web.backgroundColor = .clear
            web.scrollView.backgroundColor = .clear
            context.coordinator.held = hold.desk.hold(botId: hold.botId, slug: hold.slug, rev: hold.rev, post: { [weak web] data in
                web?.evaluateJavaScript(AppCards.shared.dataScript(data: data))
            }, onHeight: { px in hold.onHeight(px.intValue) })
        }
        if let url = URL(string: frame) { web.load(URLRequest(url: url)) }
        context.coordinator.loaded = frame
        return web
    }

    static func dismantleUIView(_ web: WKWebView, coordinator: Coordinator) {
        // The page left the screen: what it saves is no longer listened to.
        coordinator.held?.release()
        coordinator.held = nil
    }

    func updateUIView(_ web: WKWebView, context: Context) {
        context.coordinator.parent = self
        // Another version or a new publish is another address: loaded anew, so what it may load is checked against it.
        if context.coordinator.loaded != frame, let url = URL(string: frame) {
            context.coordinator.loaded = frame
            web.load(URLRequest(url: url))
        } else if let values {
            // The page's live values, handed to it once each time they change.
            let script = InteractivePages.shared.valuesScript(values: values)
            if context.coordinator.sent != script {
                context.coordinator.sent = script
                web.evaluateJavaScript(script)
            }
        }
    }

    @MainActor
    final class Coordinator: NSObject, WKNavigationDelegate {
        var parent: InteractiveFrame
        var loaded: String?
        var sent: String?
        /// The frame of an app, while it is held as one.
        var held: AppFrame?
        init(_ parent: InteractiveFrame) { self.parent = parent }

        func webView(_ web: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void) {
            guard let url = action.request.url?.absoluteString else { return decisionHandler(.cancel) }
            switch onEnum(of: parent.go(url)) {
            case .stay: decisionHandler(.allow)
            case .ask(let ask):
                decisionHandler(.cancel)
                askOut(ask.url, from: web)
            case .block: decisionHandler(.cancel)
            // What an app's frame saves and how high it is (ADR 353): only a frame held as an app is listened to, and only
            // the page's own window speaks for the app, not a frame inside it. Like every message, it is never loaded.
            case .save(let save):
                decisionHandler(.cancel)
                if action.targetFrame?.isMainFrame == true, action.sourceFrame.isMainFrame { held?.save(data: save.data) }
            case .height(let height):
                decisionHandler(.cancel)
                if action.targetFrame?.isMainFrame == true, action.sourceFrame.isMainFrame { held?.height(px: height.px) }
            }
        }

        func webView(_ web: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
            // A new document: what the frame was handed is gone, and it is handed again once it has loaded.
            held?.started()
        }

        func webView(_ web: WKWebView, didFinish navigation: WKNavigation!) {
            web.evaluateJavaScript(held != nil ? InteractivePages.shared.APP_LISTENER : InteractivePages.shared.LISTENER)
            defer { held?.loaded() }
            if let values = parent.values {
                let script = InteractivePages.shared.valuesScript(values: values)
                sent = script
                web.evaluateJavaScript(script)
            }
        }

        /// A link out of the page: where it leads, before it opens in the browser.
        private func askOut(_ link: String, from web: WKWebView) {
            guard let url = URL(string: link), let root = web.window?.rootViewController else { return }
            let alert = UIAlertController(title: tr("Open a link?"), message: tr("The page wants to open {host}:", ["host": url.host() ?? ""]) + "\n" + link, preferredStyle: .alert)
            alert.addAction(UIAlertAction(title: tr("Cancel"), style: .cancel))
            alert.addAction(UIAlertAction(title: tr("Open"), style: .default) { _ in UIApplication.shared.open(url) })
            var top = root
            while let shown = top.presentedViewController { top = shown }
            top.present(alert, animated: true)
        }
    }
}

/// The versions kept, newest first: show one, or make it the page again.
struct VersionsSheet: View {
    let title: String
    let site: InteractiveView
    let onShow: (Int) -> Void
    let onCurrent: (Int) -> Void

    var body: some View {
        NavigationStack {
            List(site.versions, id: \.n) { v in
                HStack {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(InteractivePages.shared.versionTitle(v: v, current: site.current)).foregroundStyle(v.n == site.current ? .green : .primary)
                        Text(InteractivePages.shared.versionLine(v: v)).font(.caption).foregroundStyle(.secondary)
                    }
                    Spacer()
                    Button(tr("Show")) { onShow(Int(v.n)) }.buttonStyle(.borderless)
                    if v.n != site.current { Button(tr("Go back to it")) { onCurrent(Int(v.n)) }.buttonStyle(.bordered) }
                }
            }
            .navigationTitle(tr("Versions of “{title}”", ["title": title]))
            .navigationBarTitleDisplayMode(.inline)
        }
        .presentationDetents([.medium, .large])
    }
}
