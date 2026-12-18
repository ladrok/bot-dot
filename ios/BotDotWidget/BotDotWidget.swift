import SwiftUI
import WidgetKit
import BotdotShared

/// The home-screen widget (ADR 301, #2353), as Android's: the heads of the bots that wait in Needs you (four and a mark
/// for more when there are more than five), or with nothing waiting the Chief's head and its name, and under them the
/// first line of the Chief's latest unasked message. A window: every tap opens the app (WidgetModel.link). What it
/// shows is what the app keeps in the App Group (WidgetShelf); its own schedule reads it again four times a day.
@main
struct BotDotWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: WidgetShelf.kind, provider: WidgetTimeline()) { entry in
            WidgetFace(entry: entry)
        }
        .configurationDisplayName("botdot") // the picker's label is the app's name, as on Android
        .supportedFamilies([.systemMedium])
    }
}

/// What the widget draws at one moment: the kept state of the botdot the app is on, and its words.
struct WidgetEntry: TimelineEntry, @unchecked Sendable {
    let date: Date
    let state: WidgetState?
    let words: WidgetWords

    static func now() -> WidgetEntry {
        WidgetEntry(date: .now, state: WidgetShelf.state(SharedAddress.read()), words: WidgetShelf.words)
    }
}

struct WidgetTimeline: TimelineProvider {
    /// Four times a day, as Android's `updatePeriodMillis` (WidgetRead.EVERY_MS): the app redraws it whenever what it shows changes.
    private static let every = TimeInterval(WidgetRead.companion.EVERY_MS) / 1000

    func placeholder(in context: Context) -> WidgetEntry {
        WidgetEntry(date: .now, state: nil, words: WidgetShelf.words)
    }

    func getSnapshot(in context: Context, completion: @escaping (WidgetEntry) -> Void) {
        completion(.now())
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<WidgetEntry>) -> Void) {
        nonisolated(unsafe) let done = completion
        Task {
            await Self.read()
            done(Timeline(entries: [.now()], policy: .after(Date().addingTimeInterval(Self.every))))
        }
    }

    /// What waits and the Chief's line, read with nobody looking (WidgetRead), through the botdot the app is signed in
    /// to with the session it keeps in their shared Keychain group; only for the account the app keeps a state of, and
    /// only when it is due: a redraw the app asked for draws what it kept, without reading botdot again.
    private static func read() async {
        guard let server = SharedAddress.read(), WidgetShelf.readDue() else { return }
        let api = Api(baseUrl: server, session: Session(keep: KeychainSessions()), quietMs: Api.companion.QUIET_MS)
        _ = try? await WidgetRead(api: api, keep: WidgetShelf.keep).now()
    }
}

/// The widget's face. Light or dark as the phone is; the heads are drawn from the one figure definition (ADR 003).
struct WidgetFace: View {
    let entry: WidgetEntry
    @Environment(\.colorScheme) private var scheme

    private var state: WidgetState { entry.state ?? WidgetState(server: "", heads: [], more: false, line: nil, chief: nil) }

    var body: some View {
        let places = WidgetModel.shared.places(s: state)
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                ForEach(Array(places.enumerated()), id: \.offset) { _, place in
                    Link(destination: Self.url(WidgetModel.shared.opens(p: place))) {
                        WidgetHeadView(place: place, dark: scheme == .dark).frame(width: 40, height: 40)
                    }
                    .accessibilityLabel(WidgetModel.shared.says(p: place, w: entry.words))
                }
                if places.count == 1, case .chief(let chief) = onEnum(of: places[0]) {
                    Link(destination: Self.url(WidgetModel.shared.opens(p: chief))) {
                        Text(WidgetModel.shared.chiefName(p: chief, w: entry.words))
                            .font(.headline)
                            .lineLimit(1)
                    }
                    .tint(.primary)
                    .foregroundStyle(.primary)
                }
                Spacer(minLength: 0)
            }
            if let line = state.line {
                Link(destination: Self.url(line.chat)) {
                    // Text, never markup (rule 6): the shared layer kept its first line in plain words.
                    Text(verbatim: line.text)
                        .font(.subheadline)
                        .lineLimit(2)
                        .multilineTextAlignment(.leading)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
                .tint(.primary)
                .foregroundStyle(.primary)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
        .containerBackground(for: .widget) { Color(uiColor: .systemBackground) }
        .widgetURL(Self.url(nil))
    }

    private static func url(_ target: String?) -> URL {
        URL(string: WidgetModel.shared.link(target: target)) ?? URL(string: "botdot://widget")!
    }
}

/// One place of the row: a bot's head in its colour with its hat, the Chief's, or the mark for more (three dots, never a number).
struct WidgetHeadView: View {
    let place: WidgetPlace
    let dark: Bool

    var body: some View {
        switch onEnum(of: place) {
        case .head(let h):
            if h.head.bot == nil { head(ChiefColorKt.CHIEF_COLOR, FigureDef.companion.CHIEF) } else { head(h.head.color, h.head.outfit) }
        case .chief:
            head(ChiefColorKt.CHIEF_COLOR, FigureDef.companion.CHIEF)
        case .more:
            more
        }
    }

    @ViewBuilder private func head(_ color: String?, _ outfit: Kotlinx_serialization_jsonJsonElement?) -> some View {
        if let def = WidgetHeadView.figure {
            FigureView(drawing: FigurePaint.shared.portrait(def: def, color: color, outfit: outfit, dark: dark))
        } else {
            // Without a definition: a coloured circle, as a notification has.
            Circle().fill(Self.color(color) ?? Self.color(ChiefColorKt.CHIEF_COLOR) ?? .gray)
        }
    }

    private var more: some View {
        ZStack {
            Circle().fill(dark ? Color(red: 0x3A / 255, green: 0x3A / 255, blue: 0x3C / 255) : Color(red: 0xD1 / 255, green: 0xD1 / 255, blue: 0xD6 / 255))
            HStack(spacing: 4) {
                ForEach(0..<3, id: \.self) { _ in
                    Circle().fill(dark ? Color(red: 0xF2 / 255, green: 0xF2 / 255, blue: 0xF4 / 255) : Color(red: 0x1C / 255, green: 0x1C / 255, blue: 0x1E / 255))
                        .frame(width: 6, height: 6)
                }
            }
        }
    }

    private static func color(_ hex: String?) -> Color? {
        guard let rgb = FigurePaint.shared.colorOf(hex: hex)?.int32Value else { return nil }
        return Color(red: Double((rgb >> 16) & 0xff) / 255, green: Double((rgb >> 8) & 0xff) / 255, blue: Double(rgb & 0xff) / 255)
    }

    /// The definition the app was built with (lib/figure.json, a copy in the widget).
    nonisolated(unsafe) static let figure: FigureDef? = {
        guard let url = Bundle.main.url(forResource: "figure", withExtension: "json"), let text = try? String(contentsOf: url, encoding: .utf8) else { return nil }
        return Figures.shared.parse(text: text)
    }()
}

#Preview(as: .systemMedium) {
    BotDotWidget()
} timeline: {
    let words = WidgetWords(chief: "Chief of Staff", more: "More bots wait for you", bot: "A bot")
    WidgetEntry(date: .now, state: WidgetState(server: "https://botdot.example", heads: [
        WidgetHead(bot: "news", color: "#1d9e75", outfit: nil, name: "News"),
        WidgetHead(bot: "mail", color: "#378add", outfit: nil, name: "Mail"),
        WidgetHead(bot: nil, color: nil, outfit: nil, name: nil),
    ], more: false, line: WidgetLine(text: "Your brief for Tuesday is ready", chat: "chief:c1", at: 0, heard: 0), chief: nil), words: words)
    WidgetEntry(date: .now, state: nil, words: words)
}
