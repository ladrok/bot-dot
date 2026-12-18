import Foundation
import Synchronization
import WidgetKit
import BotdotShared

/// Where the home-screen widget's state is kept (ADR 301, #2353): in the App Group the app and the widget share, so the
/// widget draws it without the app running. What is kept and when is the shared layer's (WidgetKeep, WidgetFollow);
/// this is the disk under it, the words the widget says, and the call that has WidgetKit draw it again.
enum WidgetShelf {
    /// The widget's kind, as BotDotWidget declares it.
    static let kind = "app.botdot.widget"
    private static let stateKey = "app.botdot.widget.state"
    private static let wordsKey = "app.botdot.widget.words"
    private static let readKey = "app.botdot.widget.read"
    private static var group: UserDefaults? { UserDefaults(suiteName: "group.app.botdot") }

    /// The App Group's copy, read and written by the shared layer's keep, under its lock.
    private final class Disk: NSObject, WidgetKeepDisk {
        func read() -> String? { WidgetShelf.group?.string(forKey: WidgetShelf.stateKey) }
        func write(value: String?) {
            if let value { WidgetShelf.group?.set(value, forKey: WidgetShelf.stateKey) } else { WidgetShelf.group?.removeObject(forKey: WidgetShelf.stateKey) }
        }
    }

    /// The one keep of this process: every change is one step under its lock (WidgetKeep).
    static let keep = WidgetKeep(disk: Disk())

    /// What the widget shows now, of the botdot [server]: nothing of another's.
    static func state(_ server: String?) -> WidgetState? {
        guard let server else { return nil }
        return WidgetModel.shared.forServer(held: keep.read(), server: server)
    }

    /// The words the widget says, in the account's language as the app last knew it (the widget has no dictionary of its own).
    static var words: WidgetWords { WidgetModel.shared.decodeWords(text: group?.string(forKey: wordsKey)) }

    /// What was kept changed: the words in the app's language now, and WidgetKit draws the widget again.
    static func drawn() {
        group?.set(WidgetModel.shared.encodeWords(w: WidgetModel.shared.words()), forKey: wordsKey)
        WidgetCenter.shared.reloadTimelines(ofKind: kind)
    }

    /// The widget's own read is due (WidgetRead.due): when it is, it is noted as made now.
    static func readDue() -> Bool {
        let now = Int64(Date().timeIntervalSince1970 * 1000)
        guard WidgetRead.companion.due(last: Int64(group?.double(forKey: readKey) ?? 0), now: now) else { return false }
        group?.set(Double(now), forKey: readKey)
        return true
    }

    /// A botdot widget is on a home screen, as WidgetKit last said: until then nothing is read or kept for it.
    private static let isPlaced = Atomic<Bool>(false)

    /// What WidgetKit said: a widget is on a home screen, or none is.
    static func found(placed: Bool) { isPlaced.store(placed, ordering: .relaxed) }

    /// What keeps the widget while Home is up (ADR 301): the shared layer's WidgetFollow on [home]'s Store and feed.
    /// Its hooks are called on the shared layer's threads, not only the main one (#2418): they are nonisolated and
    /// touch nothing of the main actor.
    static func follow(_ home: HomeStore) -> WidgetFollow {
        home.widget(keep: keep, placed: { @Sendable in KotlinBoolean(value: isPlaced.load(ordering: .relaxed)) }, drawn: { @Sendable in drawn() })
    }

    /// What keeps the widget while Home is up (HomeModel): an account change goes through it, so a step it is making
    /// for the account left changes nothing (WidgetFollow.account). Only the main actor reads and writes it (HomeModel,
    /// AppModel): the shared layer never does.
    nonisolated(unsafe) static weak var follower: WidgetFollow?

    /// The account the app is on: another botdot's, and a signed-out or paused one's, are not kept or shown.
    static func account(_ server: String?, blocked: Bool) {
        if let follower { follower.account(server: server, blocked: blocked) } else if keep.account(server: server, blocked: blocked) { drawn() }
    }
}
