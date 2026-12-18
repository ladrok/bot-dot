import SwiftUI
import BotdotShared

// Live numbers in answer views (#1630, ADR 264 amendment, ADR 071; iOS #2336), as Android's AnswerLive.kt. A kpi, gauge,
// sparkline, chart or table that names a tile of the Board shows the tile's values over the ones the bot wrote: the written
// ones show first, and stay where the tile can't say, with nothing said. The server fills them in (POST /api/dashboard/live,
// announced as `ui-live`); the view asks once when it is drawn and again when the live feed says a tile it read changed
// (TileTicks). No polling of its own. Only in a chat of the owner's (a bot's, the Chief's, a group's): a room shows what was
// written. What is asked, how the answer is read and kept, and which change asks again are the shared AnswerViewLive's.

/// [n] drawn by [content] with the tile's live values over its written ones, or as written while they are not there.
struct LiveBlock<Content: View>: View {
    let n: ViewNode
    @ViewBuilder let content: (ViewNode) -> Content
    @Environment(\.viewReply) private var reply
    @Environment(\.answerViews) private var views
    @Environment(\.answerLiveApi) private var api
    @Environment(\.tileTicks) private var ticks
    /// The last answer, with the key it is for: a view drawn again for another node shows none of this one's.
    @State private var got: AnswerLiveMemory.Got?
    @State private var gotFor: String?

    var body: some View {
        let key = reply.map { AnswerViewLive.shared.key(bot: $0.bot, n: n) }
        let mine = gotFor == key ? got : nil
        content(key == nil ? n : (mine?.node ?? AnswerLiveMemory.shared.of(key: key!)?.node ?? n))
            .task(id: "\(key ?? "")|\(api?.baseUrl ?? "")") {
                guard let key else { return }
                got = AnswerLiveMemory.shared.of(key: key) // what this app run read before: at once
                gotFor = key
                guard let api, let views, let reply else { return }
                let live = AnswerViewLive.shared
                var since = ticks.map { live.ticked(ticks: $0) } ?? 0
                if let g = try? await live.ask(api: api, views: views, bot: reply.bot, n: n), !Task.isCancelled { got = g; gotFor = key }
                guard let ticks else { return }
                // The feed says a tile changed (none: the Board): a component that read it asks again, once the changes have come.
                while !Task.isCancelled {
                    guard let at = try? await live.changed(ticks: ticks, since: since, got: got).int64Value else { return }
                    try? await Task.sleep(for: .milliseconds(400))
                    since = max(at, live.ticked(ticks: ticks))
                    if Task.isCancelled { return }
                    if let g = try? await live.ask(api: api, views: views, bot: reply.bot, n: n), !Task.isCancelled { got = g; gotFor = key }
                }
            }
    }
}
