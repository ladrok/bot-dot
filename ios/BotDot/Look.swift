import SwiftUI
import Observation
import BotdotShared

/// How the app looks on this phone (#2333), as Android's Appearance: the phone's own light or dark (System, the
/// default), or Light or Dark whatever the phone says. Kept on the phone only, not in the account. RootView applies it
/// and says whether the phone is dark; `Look.dark` is what the bots' figures are drawn for, and a view that reads it
/// draws again when it changes.
@MainActor
@Observable
final class Look {
    static let shared = Look()
    private static let key = "appearance"

    private(set) var choice: Appearance
    /// Whether the phone itself is dark now, as RootView last saw it.
    var phoneDark = true

    private init() {
        choice = Appearance.companion.of(id: UserDefaults.standard.string(forKey: Self.key))
    }

    func choose(_ id: String) {
        let next = Appearance.companion.of(id: id)
        guard next.id != choice.id else { return }
        choice = next
        // System is kept as nothing saved, as Android keeps it.
        if next.id == "system" { UserDefaults.standard.removeObject(forKey: Self.key) } else { UserDefaults.standard.set(next.id, forKey: Self.key) }
    }

    /// The scheme the app asks for: nil follows the phone.
    var scheme: ColorScheme? {
        switch choice.id {
        case "light": .light
        case "dark": .dark
        default: nil
        }
    }

    /// Whether the dark paper shows: the choice, or the phone's own with System.
    var isDark: Bool { scheme.map { $0 == .dark } ?? phoneDark }

    /// What the bots' figures are drawn for (FigurePaint's `dark`).
    static var dark: Bool { shared.isDark }
}
