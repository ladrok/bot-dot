import Foundation
import Security
import BotdotShared

/// The front door's session for each botdot address (Session.Keep): in the Keychain, readable once the phone was
/// unlocked after its start, so the widget reads botdot on a locked phone too (#2635), and never leaving this device
/// (no backup, no iCloud Keychain). One item per address, so several addresses keep a session each, as on Android.
final class KeychainSessions: NSObject, SessionKeep {
    let service: String

    init(service: String = "app.botdot.session") {
        self.service = service
    }

    private static var accessible: CFString { kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly }

    func read(server: String) -> String? {
        var query = item(server)
        query[kSecReturnData] = true
        query[kSecReturnAttributes] = true
        query[kSecMatchLimit] = kSecMatchLimitOne
        var found: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &found) == errSecSuccess,
              let kept = found as? [CFString: Any], let data = kept[kSecValueData] as? Data else { return nil }
        // Kept by a version up to 1.0.1, readable only while unlocked: the item stays, and only when it can be read changes.
        if kept[kSecAttrAccessible] as? String != Self.accessible as String {
            SecItemUpdate(item(server) as CFDictionary, [kSecAttrAccessible: Self.accessible] as CFDictionary)
        }
        return String(data: data, encoding: .utf8)
    }

    func write(server: String, token: String?) {
        guard let token else {
            SecItemDelete(item(server) as CFDictionary)
            return
        }
        let value: [CFString: Any] = [kSecValueData: Data(token.utf8), kSecAttrAccessible: Self.accessible]
        let updated = SecItemUpdate(item(server) as CFDictionary, value as CFDictionary)
        if updated == errSecSuccess { return }
        // None kept yet, or one that can't be changed now: the new session takes its place.
        if updated != errSecItemNotFound { SecItemDelete(item(server) as CFDictionary) }
        SecItemAdd(item(server).merging(value) { $1 } as CFDictionary, nil)
    }

    /// Whether the phone is signed out of every botdot. False also when the Keychain doesn't answer (a locked phone):
    /// what depends on it is then left as it is.
    var isEmpty: Bool {
        let query: [CFString: Any] = [kSecClass: kSecClassGenericPassword, kSecAttrService: service, kSecMatchLimit: kSecMatchLimitOne]
        return SecItemCopyMatching(query as CFDictionary, nil) == errSecItemNotFound
    }

    private func item(_ server: String) -> [CFString: Any] {
        [kSecClass: kSecClassGenericPassword, kSecAttrService: service, kSecAttrAccount: server]
    }
}

/// The sign-in waiting for the browser (BrowserSignIn.Keep): its secret, until the sheet comes back.
final class WaitingSignIn: NSObject, BrowserSignInKeep {
    private let key = "app.botdot.sign-in"

    func read() -> String? { UserDefaults.standard.string(forKey: key) }

    func write(value: String?) { UserDefaults.standard.set(value, forKey: key) }
}
