import Foundation
import UIKit
import UserNotifications
import BotdotShared

/// What iOS hands the app alone: its device token, and a notification's tap or button, also while the app is closed.
/// The app's model lives here, so a button pressed on a locked phone reaches the botdot it is signed in to.
final class AppDelegate: NSObject, UIApplicationDelegate {
    let model = AppModel()

    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        if !BotDotApp.hostsTests { I18n.shared.start(k: KeptWords()) } // the account's language, kept from the last start (#645)
        Notifications.shared.model = model
        UNUserNotificationCenter.current().delegate = Notifications.shared
        return true
    }

    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        let hex = deviceToken.map { String(format: "%02x", $0) }.joined()
        Notifications.shared.registered(token: hex)
    }

    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
        // No token (no Apple account on this build, or no network): nothing rings, and the app works as before.
        Notifications.shared.registered(token: nil)
    }
}

/// This iPhone's notifications (ADR 150, docs/api.md "Notifications on this device"): it asks for the permission once
/// its botdot sends to iPhones, registers its token and its key there, clears what was delivered when the app opens,
/// and hands a tap or a button to the shared layer (PushNotices), which says what it opens and what it sends.
@MainActor
final class Notifications: NSObject, UNUserNotificationCenterDelegate {
    static let shared = Notifications()

    weak var model: AppModel?
    /// The APNs device token in hex, once iOS gave it.
    private(set) var token: String?
    /// The botdot the token goes to: the one Home shows.
    private var api: Api?

    /// Home of a botdot appeared: from one that sends to iPhones (`apns-push`), the permission is asked (once: iOS
    /// remembers the answer) and the phone registers.
    func start(_ api: Api) async {
        self.api = api
        guard let features = try? await api.version().features, PushNotices.shared.sendsToPhones(features: features) else { return }
        guard (try? await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge])) == true else { return }
        UIApplication.shared.registerForRemoteNotifications() // iOS hands the token again each time: registered(token:) sends it
    }

    /// The token iOS gave (it may change, so it is sent on every start), or nil when it gave none.
    func registered(token: String?) {
        self.token = token
        Task { await send() }
    }

    private func send() async {
        guard let token, let api, let key = PushKey.readOrMake() else { return }
        let environment = PushNotices.shared.environment(fromXcode: Self.fromXcode)
        try? await api.addApnsDevice(token: token, key: Seal.base64url(key), environment: environment, device: UIDevice.current.model)
    }

    /// Signing out of [api]'s botdot: it sends this phone nothing more.
    func signOut(_ api: Api) async {
        if let token { try? await api.removeApnsDevice(token: token) }
        if self.api?.baseUrl == api.baseUrl { self.api = nil } // a token that comes later goes nowhere
    }

    /// A build from Xcode has a token of Apple's development environment; TestFlight and the App Store, production.
    static var fromXcode: Bool {
        #if DEBUG
        true
        #else
        false
        #endif
    }

    /// The app is in front: what it delivered is seen here now. iOS can't take back a delivered notification by a push
    /// (ADR 150), so they all go when the app opens.
    func appOpened() {
        let center = UNUserNotificationCenter.current()
        center.removeAllDeliveredNotifications()
        center.setBadgeCount(0)
    }

    // ---------- UNUserNotificationCenterDelegate ----------

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification) async -> UNNotificationPresentationOptions {
        [.banner, .list, .sound] // the server rings nothing for a chat on screen, so what comes now is news
    }

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse) async {
        let content = response.notification.request.content
        let tapped = Tapped(
            action: response.actionIdentifier,
            target: content.userInfo["target"] as? String,
            tag: content.userInfo["tag"] as? String,
            thread: content.threadIdentifier,
            title: content.title,
            text: (response as? UNTextInputNotificationResponse)?.userText,
            answers: content.userInfo["answers"] as? [String] ?? [],
            answerKey: content.userInfo["answerKey"] as? String
        )
        await handle(tapped)
    }

    /// What was tapped, as plain values (a response is not Sendable).
    struct Tapped: Sendable {
        let action: String
        let target: String?
        let tag: String?
        let thread: String
        let title: String
        let text: String?
        /// An unasked Chief message's answers and the key they are sent with (ADR 300), kept from its seal.
        var answers: [String] = []
        var answerKey: String?
    }

    /// What a button says while the notice is not accepted (AiNotice), as after an update that asks again: nothing goes to
    /// the bots from a notification either.
    private static var noticeFirst: String { tr("Not sent. Open botdot and tap Continue on the notice first.") }

    /// Nil, or why a button's answer did not go, which a notification says in its place.
    @discardableResult
    func handle(_ t: Tapped) async -> String? {
        let failed: String?
        switch t.action {
        case UNNotificationDefaultActionIdentifier:
            model?.open(PushNotices.shared.opens(target: t.target, thread: t.thread))
            return nil
        case PushNotices.shared.REPLY, PushNotices.shared.YES, PushNotices.shared.NO:
            failed = await SharedAddress.noticeSeen ? answer(t) : Self.noticeFirst
        default:
            // An answer of an unasked Chief message: the chat's own send, with the message's key (ADR 300).
            guard let i = PushNotices.shared.answerIndex(action: t.action)?.intValue else { return nil } // dismissed
            failed = await SharedAddress.noticeSeen ? answer(t, at: i) : Self.noticeFirst
        }
        if let failed { say(failed, t) }
        return failed
    }

    /// Reply, Approve or Decline, sent to the botdot this phone is set to. Returns why it did not go.
    private func answer(_ t: Tapped) async -> String? {
        guard let tag = t.tag, let api = await model?.apiNow() else { return tr("Not connected to botdot") }
        do {
            if t.action == PushNotices.shared.REPLY {
                try await PushNotices.shared.reply(api: api, chat: tag, text: t.text ?? "", key: UUID().uuidString.lowercased())
            } else {
                try await PushNotices.shared.answer(api: api, tag: tag, yes: t.action == PushNotices.shared.YES)
            }
            return nil
        } catch {
            return tr("That didn't work: {why}", ["why": error.localizedDescription])
        }
    }

    /// An answer tapped in the notification of a Chief message: sent as its chat's own button sends it, with the message's key, so a tap here and one there send once.
    private func answer(_ t: Tapped, at i: Int) async -> String? {
        guard let chat = t.tag, t.answers.indices.contains(i), let key = t.answerKey, let api = await model?.apiNow() else { return tr("Not connected to botdot") }
        do {
            try await PushNotices.shared.sendAnswer(api: api, chat: chat, text: t.answers[i], key: key)
            return nil
        } catch {
            return tr("That didn't work: {why}", ["why": error.localizedDescription])
        }
    }

    /// A notification of its own in the same thread: why an answer from a notification did not go.
    private func say(_ words: String, _ t: Tapped) {
        let content = UNMutableNotificationContent()
        content.title = t.title
        content.body = words
        content.threadIdentifier = t.thread
        content.userInfo = ["target": t.target ?? t.thread]
        UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: "failed:\(t.tag ?? t.thread)", content: content, trigger: nil))
    }
}
