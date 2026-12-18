import SwiftUI
import Observation
import BotdotShared

extension EnvironmentValues {
    /// What holds Home's botdot's bots back, for the lines above a chat's message box (HeldLinesAbove); nil outside Home.
    @Entry var heldLines: HeldLinesModel? = nil
}

/// The lines above a chat's message box, as the shared HeldLines has them for this botdot's `claude` now.
@MainActor
@Observable
final class HeldLinesModel {
    private(set) var lines: HeldLines
    /// Home's botdot: where Sign in and Change provider open; nil for lines given as they are.
    private(set) var home: HomeStore?
    private var watching: Kotlinx_coroutines_coreJob?

    init(lines: HeldLines = HeldLines.companion.NONE) {
        self.lines = lines
    }

    func start(_ home: HomeStore) {
        guard watching == nil else { return }
        self.home = home
        watching = home.watchHeld { [weak self] lines in
            MainActor.assumeIsolated { self?.lines = lines }
        }
    }

    func stop() {
        watching?.cancel(cause: nil)
        watching = nil
    }
}

extension View {
    /// Home's [model] for the chats' message boxes, following [home]'s `claude` while Home is up.
    func heldLines(_ model: HeldLinesModel, home: HomeStore) -> some View {
        environment(\.heldLines, model)
            .onAppear { model.start(home) }
            .onDisappear { model.stop() }
    }

    /// The message box with what holds the bots back above it (HeldLinesAbove).
    func heldLinesAbove() -> some View { modifier(HeldLinesAbove()) }
}

/// What holds the bots back, above the message box (Android's Composer, #1090, #1668): Claude signed out with
/// "Sign in", or a usage limit and when the bots carry on; a line for each other connection held; and "Change provider"
/// under a limit. Sign in opens Accounts and keys, where Claude signs in; Change provider opens Models.
struct HeldLinesAbove: ViewModifier {
    @Environment(\.heldLines) private var model
    @State private var signingIn = false
    @State private var changing = false

    func body(content: Content) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            if let held = model?.lines, !held.lines.isEmpty || held.changeProvider {
                VStack(alignment: .leading, spacing: 0) {
                    ForEach(Array(held.lines.enumerated()), id: \.offset) { _, line in row(line) }
                    if held.changeProvider {
                        Button(HeldLines.companion.changeProviderText) { changing = model?.home != nil }
                            .font(.footnote)
                            .frame(minHeight: 44)
                            .accessibilityIdentifier("change-provider")
                    }
                }
                .padding(.bottom, 6)
            }
            content
        }
        // A line without "Sign in" changes while the chat is open: read out, as Android's polite live region.
        .onChange(of: model?.lines.lines.filter { !$0.signIn }.map(\.text) ?? []) { _, now in
            if !now.isEmpty { AccessibilityNotification.Announcement(now.joined(separator: " ")).post() }
        }
        .navigationDestination(isPresented: $signingIn) { if let home = model?.home { AccountsKeysView(api: home.api) {} } }
        .navigationDestination(isPresented: $changing) { if let home = model?.home { HeldModelsView(home: home) } }
    }

    @ViewBuilder
    private func row(_ line: HeldLine) -> some View {
        if line.signIn {
            Button { signingIn = model?.home != nil } label: {
                Text("\(line.text) \(Text(HeldLines.companion.signInText).fontWeight(.semibold))")
                    .multilineTextAlignment(.leading)
                    .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                    .contentShape(.rect)
            }
            .buttonStyle(.plain)
            .font(.footnote).foregroundStyle(.orange)
            .accessibilityIdentifier("held-sign-in")
        } else {
            Text(line.text)
                .font(.footnote).foregroundStyle(.orange)
                .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
        }
    }
}

/// Settings → Models, opened from "Change provider": the settings it shows read for it.
private struct HeldModelsView: View {
    let home: HomeStore
    @State private var model: SettingsModel?

    var body: some View {
        Group {
            if let model { ModelSettingsView(home: home, model: model, figure: nil) } else { ProgressView() }
        }
        .task {
            if model == nil {
                let made = SettingsModel(home: home)
                made.start()
                model = made
            }
        }
    }
}
