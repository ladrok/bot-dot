import SwiftUI
import UIKit
import Observation

/// Android's `Secure` on Needs you (NeedsYouScreen.kt, FLAG_SECURE), as far as iOS allows (#2462): while a place that takes
/// or shows a secret stands on screen (Needs you, a card with Bitwarden's master password, a login's password or a secret
/// behind Show), the app switcher's preview shows a blank cover instead. iOS can't keep a screenshot out; the switcher
/// shows the window once it is no longer active, and a window of its own is raised over everything then, sheets included.
@MainActor @Observable
final class Secrets {
    static let shared = Secrets()
    /// How many places on screen hold a secret now: the cover stays until the last of them goes.
    private(set) var held = 0

    func hold() { held += 1 }
    func release() { held -= 1 }
}

extension View {
    /// While this view stands on screen and [on] holds, the app switcher's preview is covered.
    func keepsSecrets(_ on: Bool) -> some View { modifier(SecretHold(on: on)) }

    /// The cover itself, over this window's scene, while it is not active and a secret is held.
    func secretsCover() -> some View { modifier(SecretsCover()) }
}

private struct SecretHold: ViewModifier {
    let on: Bool
    @State private var holding = false

    func body(content: Content) -> some View {
        content
            .onAppear { set(on) }
            .onChange(of: on) { _, now in set(now) }
            .onDisappear { set(false) }
    }

    private func set(_ now: Bool) {
        guard now != holding else { return }
        holding = now
        if now { Secrets.shared.hold() } else { Secrets.shared.release() }
    }
}

private struct SecretsCover: ViewModifier {
    @Environment(\.scenePhase) private var phase
    @State private var cover = CoverWindow()

    func body(content: Content) -> some View {
        content
            .background(SceneReader(cover: cover).allowsHitTesting(false))
            .onChange(of: phase != .active && Secrets.shared.held > 0, initial: true) { _, on in cover.show(on) }
    }
}

/// A blank window over this scene's own, sheets and alerts included: what the app switcher shows while it stands.
@MainActor
final class CoverWindow {
    weak var scene: UIWindowScene?
    private var window: UIWindow?

    func show(_ on: Bool) {
        if on, window == nil, let scene {
            let w = UIWindow(windowScene: scene)
            w.windowLevel = .alert + 1
            let blank = UIViewController()
            blank.view.backgroundColor = .systemBackground
            w.rootViewController = blank
            w.isHidden = false
            window = w
        } else if !on, let w = window {
            w.isHidden = true
            window = nil
        }
    }
}

/// Finds the scene the screen is drawn in, for its cover.
private struct SceneReader: UIViewRepresentable {
    let cover: CoverWindow

    func makeUIView(context: Context) -> UIView { Reader(cover: cover) }
    func updateUIView(_ view: UIView, context: Context) {}

    final class Reader: UIView {
        let cover: CoverWindow
        init(cover: CoverWindow) { self.cover = cover; super.init(frame: .zero) }
        required init?(coder: NSCoder) { nil }
        override func didMoveToWindow() {
            super.didMoveToWindow()
            if let scene = window?.windowScene { cover.scene = scene }
        }
    }
}
