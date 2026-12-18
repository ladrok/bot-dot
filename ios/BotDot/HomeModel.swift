import Foundation
import Observation
import WidgetKit
import BotdotShared

/// Home for one signed-in botdot: the shared Store's state (HomeStore), the figure definition its bots are drawn from,
/// and a key dropped in its place. What it shows and saves is the shared layer's, as on Android.
@MainActor
@Observable
final class HomeModel {
    private(set) var state: HomeState?
    private(set) var figure: FigureDef?
    var error: String?
    /// Home's first reads, as the shared layer keeps them (FirstRunDesk): the front door's offers, What's new, the name.
    private(set) var firstRun: FirstRunState?
    /// What the front door offers this account (deleting it, Feedback); nil while not read.
    var offers: FrontDoorOffers? { firstRun?.offers }
    /// The notes of the releases this person has not seen (What's new), shown once.
    var whatsNew: [WhatsNew.Entry] { firstRun?.whatsNew ?? [] }
    /// The first run's question for the Chief's name (ChiefName.firstRun); What's new waits for it.
    var askName: Bool { firstRun?.askName ?? false }
    var showsWhatsNew: Bool { firstRun?.showsWhatsNew ?? false }
    /// The owner's reports fixed in the version this account runs (#1569), said once after What's new.
    var fixed: [Feedback.Report] { firstRun?.fixed ?? [] }
    var showsFixed: Bool { firstRun?.showsFixed ?? false }
    private let firstRunDesk: FirstRunDesk
    private var firstRunWatch: Kotlinx_coroutines_coreJob?

    let home: HomeStore
    /// Shared rooms, where the front door has them on for this account: Home's row, and the screens it opens.
    let rooms: RoomsModel
    /// The apps on the Board (ADR 353), for an app's page in the viewer to be the same app as its card.
    let apps: AppDesk
    private var watching: Kotlinx_coroutines_coreJob?
    private var figureKey: String??
    private var figureTask: Task<Void, Never>?
    /// What keeps the home-screen widget while Home is up (ADR 301): the shared layer's WidgetFollow, as Android's.
    private let widget: WidgetFollow
    private var widgetTask: Task<Void, Never>?
    /// A botdot widget is on a home screen, as WidgetKit last said: until then nothing is read or kept for it. Read by
    /// the follower's `placed` on the shared Store's main-thread scope (HomeStore's MainScope), written on the main actor.
    nonisolated(unsafe) private static var widgetPlaced = false

    init(api: Api, bundled: FigureDef? = HomeModel.bundledFigure) {
        home = HomeStore(api: api)
        home.plans = PlanMemory(keep: PlanKeep())
        rooms = RoomsModel(home: home)
        apps = AppDesk(store: home.store, api: home.api)
        firstRunDesk = home.firstRun(zone: TimeZone.current.identifier)
        figure = bundled
        widget = home.widget(keep: WidgetShelf.keep, placed: { KotlinBoolean(value: HomeModel.widgetPlaced) }, drawn: { WidgetShelf.drawn() })
    }

    /// Follows the Store: each change of a part draws Home again.
    func start() {
        guard watching == nil else { return }
        rooms.start()
        watching = home.watch { [weak self] state in
            MainActor.assumeIsolated { self?.show(state) }
        }
        firstRunWatch = firstRunDesk.watch { [weak self] run in
            MainActor.assumeIsolated { self?.firstRun = run }
        }
        WidgetShelf.follower = widget
        widgetTask = Task { [widget] in try? await widget.follow() }
    }

    /// The app came to front: whether a widget is on a home screen, then what it shows read again (the Chief's line,
    /// what waits), as Android reads the line when the app comes to front. The last widget taken away: nothing is kept.
    func widgetFront() {
        Task { [widget] in
            // WidgetKit not answering says nothing about the widgets: what is kept stays.
            guard let configurations = try? await WidgetCenter.shared.currentConfigurations() else { return }
            let placed = configurations.contains { $0.kind == WidgetShelf.kind }
            HomeModel.widgetPlaced = placed
            guard placed else { widget.removed(); return }
            widget.look()
            try? await widget.refreshLine()
        }
    }

    func stop() {
        watching?.cancel(cause: nil)
        watching = nil
        firstRunWatch?.cancel(cause: nil)
        firstRunWatch = nil
        widgetTask?.cancel()
        widgetTask = nil
        if WidgetShelf.follower === widget { WidgetShelf.follower = nil }
        figureTask?.cancel()
        figureTask = nil
        figureKey = nil
    }

    deinit {
        home.close() // Home left for good: another botdot, or signed out
    }

    /// Pull to refresh: everything Home shows, at once, and what the front door offers if it wasn't read yet.
    func refresh() async {
        firstRunDesk.refresh(features: state?.version?.features)
        try? await home.refresh()
    }

    /// A key let go at its new place (HomeState.drop): saved as Android's Home saves it, then the list is read again.
    func place(_ key: KeypadKey, _ place: ListLayoutPlace) async {
        do {
            // A key and a place are the shared layer's values, read only: KeypadKey is a protocol, which SharedSendable cannot mark.
            nonisolated(unsafe) let key = key, place = place
            if let failed = try await home.place(key: key, place: place) { error = failed }
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func show(_ s: HomeState) {
        state = s
        // Once the features are known, the first reads; a front door not reached yet is asked again (FirstRunDesk).
        firstRunDesk.saw(features: s.version?.features)
        let key = s.version?.figureKey
        if s.version != nil, figureKey != .some(key) {
            // Another server version: the definition is asked anew, and an answer for the one before is dropped.
            figureKey = .some(key)
            figureTask?.cancel()
            let bundled = Self.bundledFigure
            figureTask = Task { [home] in
                let def = try? await Figures.shared.of(api: home.api, key: key, bundled: bundled)
                guard !Task.isCancelled, self.figureKey == .some(key) else { return }
                guard let def else { self.figureKey = nil; return } // asked again on the next change
                self.figure = def
            }
        }
    }

    /// What's new closed, any way: its notes are seen, here and in every other app.
    func whatsNewClosed() { firstRunDesk.whatsNewClosed() }

    /// The Fixed notice closed, any way: its reports are seen, here and in every other app.
    func fixedClosed() { firstRunDesk.fixedClosed() }

    /// Allow or No on a Needs you row that asks for a permission; why not, when it didn't go.
    func answer(_ permission: String, yes: Bool) async {
        do {
            if let failed = try await home.answer(permission: permission, yes: yes) { error = failed }
        } catch {
            self.error = error.localizedDescription
        }
    }

    /// Save or Skip on the Chief's name: nil once it was kept, else why not, and the question stays.
    func nameChief(_ given: String) async -> String? {
        let failed: String?
        do { failed = try await firstRunDesk.nameChief(given: given) } catch { failed = tr("Couldn't save the name") }
        if failed == nil { await refresh() }
        return failed
    }

    /// The definition the app was built with (lib/figure.json, a copy in the app), until the server hands out its own.
    static let bundledFigure: FigureDef? = {
        guard let url = Bundle.main.url(forResource: "figure", withExtension: "json"), let text = try? String(contentsOf: url, encoding: .utf8) else { return nil }
        return Figures.shared.parse(text: text)
    }()
}
