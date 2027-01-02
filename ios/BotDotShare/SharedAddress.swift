import BotdotShared
import Foundation

/// The botdot address this phone is signed in to, kept in the App Group for the share extension (#1373), which can't
/// read the app's own settings. An address only: the session stays in the Keychain group they share.
enum SharedAddress {
    private static let key = "app.botdot.share.server"
    private static var group: UserDefaults? { UserDefaults(suiteName: "group.app.botdot") }

    static func read() -> String? { group?.string(forKey: key) }

    /// The accepted notice's version. The first version's flag, "app.botdot.ai-notice", is no longer read.
    private static let noticeKey = "app.botdot.ai-notice.version"

    /// This version of the notice about the AI providers was accepted on this phone, in the app or a share (AiNotice).
    static var noticeSeen: Bool {
        get { (group?.integer(forKey: noticeKey) ?? 0) >= Int(AiNotice.shared.VERSION) }
        set { group?.set(newValue ? Int(AiNotice.shared.VERSION) : 0, forKey: noticeKey) }
    }

    /// The address signed in to, or nil once none is (another address, a sign-out): a share then asks to sign in.
    static func write(_ server: String?) {
        if let server { group?.set(server, forKey: key) } else { group?.removeObject(forKey: key) }
    }
}
