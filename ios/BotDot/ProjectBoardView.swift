import SwiftUI
import UniformTypeIdentifiers
import BotdotShared

/// The cards made by Claude on a project's board (#776; Android's ProjectCardsRow, the rules are ProjectCards'): two to
/// a line, a table or a list on a line of its own; New card turns in place into the ask field, the Chief's questions
/// follow in the same place; a card building for the first time shows a shimmer, its live line and a bar; one built a
/// moment ago has a green outline. Each card's menu: its text's small and large A, Change, Refresh, Remove, and how often it updates as a line of text.
struct CardsRow: View {
    let model: ProjectModel
    let state: ProjectState
    let slots: [ProjectCardsSlot]
    let figure: FigureDef?
    /// The pieces to add under New card's ask: on an arranged board only under New card's own tile.
    var pieces = true
    /// Drawn as a tile of the canvas (#784): a card's lines are the whole ones its height holds.
    var canvas = false
    /// A failed card's Add login: the project's settings, where its logins are.
    var onLogin: () -> Void = {}

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            ForEach(Array(ProjectCards.shared.lines(slots: slots).enumerated()), id: \.offset) { _, line in
                HStack(alignment: .top, spacing: 12) {
                    ForEach(Array(line.enumerated()), id: \.offset) { _, s in
                        CardSlotView(model: model, state: state, slot: s, figure: figure, canvas: canvas, onLogin: onLogin).frame(maxWidth: .infinity, alignment: .topLeading)
                    }
                    if line.count == 1, !(line[0].wide) { Color.clear.frame(maxWidth: .infinity, maxHeight: 1) }
                }
            }
            if pieces { PiecePicks(model: model, state: state) }
        }
    }
}

/// One card, New card, the ask field or the Chief's questions at the full width it is given: a tile of an arranged board,
/// on the canvas and in the phone's reading order. (The flow's CardsRow puts two to a line, and pads a half one alone.)
struct CardTile: View {
    let model: ProjectModel
    let state: ProjectState
    let slot: ProjectCardsSlot
    let figure: FigureDef?
    var canvas = false
    /// The pieces under New card's own ask only.
    var pieces = false
    var onLogin: () -> Void = {}

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            CardSlotView(model: model, state: state, slot: slot, figure: figure, canvas: canvas, onLogin: onLogin)
                .frame(maxWidth: .infinity, alignment: .topLeading)
            if pieces { PiecePicks(model: model, state: state) }
        }
        .frame(maxWidth: .infinity, alignment: .topLeading)
    }
}

/// The board's pieces not on it yet, under New card's ask.
private struct PiecePicks: View {
    let model: ProjectModel
    let state: ProjectState

    var body: some View {
        if state.asking == ProjectCards.shared.NEW && !state.pieces.isEmpty {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack {
                    ForEach(state.pieces, id: \.self) { k in
                        Button { ProjectDrafts.shared[model.id, ProjectDrafts.card(nil)] = nil; Task { await model.putPiece(k) } } label: { Label(ProjectBoard.shared.label(k: k), systemImage: "plus") }
                            .buttonStyle(.bordered).font(.subheadline)
                    }
                }
            }
        }
    }
}

/// A slot of the cards row: New card, the ask field, the Chief's questions or a card.
struct CardSlotView: View {
    let model: ProjectModel
    let state: ProjectState
    let slot: ProjectCardsSlot
    let figure: FigureDef?
    var canvas = false
    var onLogin: () -> Void = {}

    var body: some View {
        switch onEnum(of: slot) {
        case .new:
            Button { model.openCard(ProjectCards.shared.NEW) } label: { Label(tr("New card"), systemImage: "plus") }
                .buttonStyle(.bordered).clipShape(.capsule)
                .accessibilityIdentifier("new-card")
        case .ask(let a):
            let project = model.id, field = ProjectDrafts.card(a.card?.id)
            AskCard(typed: ProjectDrafts.shared.field(project, field, start: state.refused ?? a.card?.name ?? "", most: Int(ProjectRules.shared.ASK_MAX)), figure: figure,
                    onClose: { ProjectDrafts.shared[project, field] = nil; model.closeCard() }) { text in
                ProjectDrafts.shared[project, field] = text // kept until botdot took it
                Task { if await model.ask(text) { ProjectDrafts.shared.sent(project, field, text) } }
            }
        case .questions(let q):
            let project = model.id, field = ProjectDrafts.answer(q.card.id, q.card.next?.q)
            QuestionsCard(card: q.card, other: ProjectDrafts.shared.field(project, field, most: 120), figure: figure,
                          onClose: { ProjectDrafts.shared[project, field] = nil; Task { await model.closeQuestions(q.card.id) } }) { text in
                let ok = await model.answer(q.card.id, text)
                if ok { ProjectDrafts.shared[project, field] = nil }
                return ok
            }
        case .removed(let r):
            UndoLine(what: tr("Removed")) { model.undoRemoveCard(r.card.id) }
                .frame(maxWidth: .infinity, minHeight: 44).background(.quaternary.opacity(0.5), in: .rect(cornerRadius: 14))
        case .card(let k):
            let id = k.card.id
            // Its size is the project's state: the one just picked, drawn at once until botdot answers (ProjectState.textSize).
            BoardCard(card: k.card, fresh: state.fresh.contains(id), size: state.textSize(k: k.card), figure: figure, canvas: canvas,
                      onChange: { model.openCard(id) },
                      onRefresh: { Task { await model.refreshCard(id) } },
                      onRemove: { Task { await model.removeCard(id) } },
                      onSize: state.sizes ? { to in await model.sizeCard(id, to) } : nil,
                      onLogin: state.addsLogin(k: k.card) ? onLogin : nil)
        }
    }
}

/// The Chief's small head, as the ask field and the questions show it.
struct ChiefHead: View {
    let figure: FigureDef?
    var size: CGFloat = 28
    var body: some View {
        if let figure {
            FigureView(drawing: FigurePaint.shared.small(def: figure, color: ChiefColorKt.CHIEF_COLOR, outfit: FigureDef.companion.CHIEF, dark: Look.dark)).frame(width: size, height: size)
        }
    }
}

private extension View {
    func cardBox(outline: Color? = nil) -> some View {
        padding(12)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(.quaternary.opacity(0.5), in: .rect(cornerRadius: 14))
            .overlay { if let outline { RoundedRectangle(cornerRadius: 14).stroke(outline, lineWidth: 1) } }
    }
}

/// The ask field: a new card's, or a card's Change with its title in it.
struct AskCard: View {
    @Binding var typed: String
    let figure: FigureDef?
    let onClose: () -> Void
    let onGo: (String) -> Void
    @FocusState private var focused: Bool

    var body: some View {
        HStack(spacing: 8) {
            ChiefHead(figure: figure)
            TextField(tr("New card"), text: $typed)
                .focused($focused)
                .submitLabel(.send)
                .onSubmit(go)
            Button(action: go) { Image(systemName: "arrow.up") }
                .buttonStyle(.borderedProminent).clipShape(Circle())
                .disabled(typed.trimmingCharacters(in: .whitespaces).isEmpty)
                .accessibilityLabel(tr("Send"))
            Button(action: onClose) { Image(systemName: "xmark") }.buttonStyle(.borderless).accessibilityLabel(tr("Close"))
        }
        .cardBox()
        .onAppear { focused = true }
    }

    private func go() {
        let text = typed.trimmingCharacters(in: .whitespacesAndNewlines)
        if !text.isEmpty { onGo(text) }
    }
}

/// The Chief's questions for a card, in its place on the board: the question that waits, its choices, and Other.
struct QuestionsCard: View {
    let card: ProjectCard
    /// The words typed under the choices.
    @Binding var other: String
    let figure: FigureDef?
    let onClose: () -> Void
    let onAnswer: (String) async -> Bool
    @State private var sent = false

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
                ChiefHead(figure: figure)
                Text(card.name).font(.headline).lineLimit(1)
                Spacer(minLength: 0)
                HStack(spacing: 4) {
                    ForEach(Array(ProjectCards.shared.dashes(k: card).enumerated()), id: \.offset) { _, d in
                        Capsule().fill(d == "done" ? Color.green : d == "now" ? Color.primary : Color.secondary.opacity(0.3)).frame(width: 18, height: 3)
                    }
                }
                Button(action: onClose) { Image(systemName: "xmark") }.buttonStyle(.borderless).accessibilityLabel(tr("Close"))
            }
            ForEach(card.answers, id: \.q) { a in
                Text("\(a.q) · \(a.a)").font(.caption).foregroundStyle(.secondary)
            }
            if let q = card.next {
                Text(q.q).font(.subheadline)
                ForEach(q.choices, id: \.self) { choice in
                    Button(choice) { answer(choice) }.buttonStyle(.bordered).disabled(sent)
                }
                HStack {
                    TextField(tr("Other"), text: $other).submitLabel(.send).onSubmit { answer(other) }
                    Button { answer(other) } label: { Image(systemName: "arrow.up") }
                        .buttonStyle(.borderedProminent).clipShape(Circle())
                        .disabled(sent || other.trimmingCharacters(in: .whitespaces).isEmpty)
                        .accessibilityLabel(tr("Send"))
                }
            } else if card.questions != nil, let line = ProjectCards.shared.queueLine(k: card) {
                // Every question answered: the card waits its turn in the line of builds (#1880).
                Text(line).font(.subheadline).foregroundStyle(.secondary)
            } else {
                ProgressView().frame(maxWidth: .infinity).accessibilityLabel(tr("Thinking of questions…"))
            }
        }
        .cardBox()
        .onChange(of: card.answers.count) { sent = false }
    }

    private func answer(_ text: String) {
        guard !sent, !text.trimmingCharacters(in: .whitespaces).isEmpty else { return }
        sent = true
        Task {
            // Taken or refused (said on the page), the buttons work again.
            _ = await onAnswer(text)
            sent = false
        }
    }
}

/// A card's text drawn [scale] times its normal size (card-text-size), still following the phone's Dynamic Type.
struct CardFont: ViewModifier {
    @ScaledMetric private var points: CGFloat
    private let scale: CGFloat
    private let weight: Font.Weight
    private let design: Font.Design

    init(_ style: Font.TextStyle, scale: Double, weight: Font.Weight, design: Font.Design) {
        _points = ScaledMetric(wrappedValue: Self.normal(style), relativeTo: style)
        self.scale = CGFloat(scale)
        self.weight = weight
        self.design = design
    }

    /// A style's size at the default Dynamic Type.
    private static func normal(_ style: Font.TextStyle) -> CGFloat {
        switch style {
        case .title2: return 22
        case .subheadline: return 15
        case .caption: return 12
        case .caption2: return 11
        default: return 17
        }
    }

    func body(content: Content) -> some View { content.font(.system(size: points * scale, weight: weight, design: design)) }
}

extension View {
    func cardFont(_ style: Font.TextStyle, scale: Double = 1, weight: Font.Weight = .regular, design: Font.Design = .default) -> some View {
        modifier(CardFont(style, scale: scale, weight: weight, design: design))
    }
}

/// A card on the board: its title, refresh and menu; then what it shows, or while it is built for the first time its
/// shimmer, live line and bar; failed, why. [canvas]: a tile of the arranged board, its lines the whole ones that fit.
struct BoardCard: View {
    let card: ProjectCard
    let fresh: Bool
    /// The size its text is drawn at (ProjectState.textSize): the one just picked in its menu, else botdot's.
    let size: Double
    var figure: FigureDef? = nil
    var canvas = false
    let onChange: () -> Void
    let onRefresh: () -> Void
    let onRemove: () -> Void
    /// A step of its text size, from a botdot with `card-text-size`: whether botdot took it (a refusal puts the size back, ProjectDesk.sizeCard). Nil: no size row.
    var onSize: ((Double) async -> Bool)? = nil
    /// A failed card that needs a login the project has none of: Add login. Nil otherwise.
    var onLogin: (() -> Void)? = nil
    @State private var spinning = false

    private var scale: Double { size }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text(card.name).cardFont(.subheadline, scale: scale, weight: .semibold).lineLimit(2)
                Spacer(minLength: 0)
                // The pencil points the project's chat at this card (ADR 276); a card still being built has no title of its own yet.
                CardPencil(id: "card:\(card.id)", label: card.name)
                Button { if !card.building && !card.waiting { onRefresh() } } label: {
                    Image(systemName: "arrow.clockwise")
                        .rotationEffect(.degrees(spinning ? 360 : 0))
                        .animation(spinning ? .linear(duration: 1).repeatForever(autoreverses: false) : .default, value: spinning)
                        .frame(width: 28, height: 28)
                }
                .buttonStyle(.borderless)
                // Each card's buttons name the card, so a screen of cards is not a list of buttons called Refresh (#1888).
                .accessibilityLabel(tr("Refresh {name}", ["name": card.name]))
                .accessibilityIdentifier("card-refresh-\(card.id)")
                Menu {
                    if onSize != nil { sizeRow }
                    Button(tr("Change"), action: onChange)
                    Button(tr("Refresh"), action: onRefresh).disabled(card.building || card.waiting)
                    Button(tr("Remove"), role: .destructive, action: onRemove)
                    // How often it updates (#1886): a line of text from the shared logic, not a control.
                    if let every = ProjectCards.shared.everyLine(k: card) { Divider(); Text(every) }
                } label: { Image(systemName: "ellipsis").frame(width: 28, height: 28) }
                .accessibilityLabel(tr("More for {name}", ["name": card.name]))
            }
            if card.building, card.body == nil {
                BuildingCard(card: card, figure: figure, scale: scale)
            } else {
                if let content = card.body { CardBodyView(content: content, scale: scale, canvas: canvas) }
                AgeLine(card: card, scale: scale, login: onLogin != nil)
                if card.failed { failure(why: card.body == nil || ProjectCards.shared.age(k: card).isEmpty) }
                // In the line of builds, one at a time (#1880): where it stands; its Refresh waits, as while it builds.
                if let line = ProjectCards.shared.queueLine(k: card) { Text(line).cardFont(.caption, scale: scale).foregroundStyle(.secondary) }
            }
        }
        .cardBox(outline: fresh ? .green : nil)
        .cardRing("card:\(card.id)")
        .accessibilityIdentifier("card-\(card.id)")
        .onChange(of: card.building, initial: true) { _, now in spinning = now }
    }

    /// A small A and a large A at the top of the menu: its text a step smaller or larger; the menu stays open.
    @ViewBuilder
    private var sizeRow: some View {
        ControlGroup {
            sizeStep(-1, tr("Smaller text"), "textformat.size.smaller")
            sizeStep(1, tr("Larger text"), "textformat.size.larger")
        }
    }

    private func sizeStep(_ by: Int, _ label: String, _ icon: String) -> some View {
        let to = ProjectCards.shared.stepSize(now: scale, by: Int32(by))?.doubleValue
        return Button { if let to, let onSize { Task { _ = await onSize(to) } } } label: { Label(label, systemImage: icon) }
            .disabled(to == nil)
            .menuActionDismissBehavior(.disabled)
            .accessibilityIdentifier("card-size-\(by < 0 ? "smaller" : "larger")")
    }

    /// Why a failed card failed, or that it needs a login of the project's (#804) with Add login. Over a body kept from before, quieter.
    @ViewBuilder
    private func failure(why: Bool) -> some View {
        let said = onLogin != nil ? tr("No login for {host}", ["host": card.needsLogin ?? ""]) : card.error ?? tr("Could not build it")
        // A card with a body says why in its age line (#1881): its text only when there is none; Add login stays either way.
        if why { Text(said).cardFont(.caption, scale: scale).foregroundStyle(card.body != nil ? Color.secondary : .red).lineLimit(2) }
        // A button keeps its size: only the card's text grows.
        if let onLogin { Button(tr("Add login"), action: onLogin).buttonStyle(.bordered).controlSize(.small) }
    }
}

/// How fresh a card's value is, one muted line under its body (#1881, the words are ProjectCards.age's): "Updated 3h ago",
/// after a refresh that failed, in orange, "Couldn't refresh · from 2d ago"; a tap says why, and VoiceOver reads it with the line.
private struct AgeLine: View {
    let card: ProjectCard
    let scale: Double
    let login: Bool
    @State private var shown = false

    var body: some View {
        // The age moves on every half minute.
        TimelineView(.periodic(from: .now, by: 30)) { _ in
            let age = ProjectCards.shared.age(k: card)
            let why = ProjectCards.shared.staleWhy(k: card, login: login)
            if !age.isEmpty {
                VStack(alignment: .leading, spacing: 2) {
                    Text(age).cardFont(.caption, scale: scale).foregroundStyle(why == nil ? Color.secondary : .orange).lineLimit(1)
                    if shown, let why { Text(why).cardFont(.caption, scale: scale).foregroundStyle(.secondary).lineLimit(3) }
                }
                .contentShape(Rectangle())
                .onTapGesture { if why != nil { shown.toggle() } }
                .accessibilityElement(children: .combine)
                .accessibilityLabel(why.map { "\(age). \($0)" } ?? age)
            }
        }
    }
}

/// A card built for the first time: a shimmer, the run's line beside the Chief's head, and a bar.
private struct BuildingCard: View {
    let card: ProjectCard
    let figure: FigureDef?
    let scale: Double
    @State private var glow = false

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            VStack(alignment: .leading, spacing: 8) {
                RoundedRectangle(cornerRadius: 6).frame(width: 56, height: 28)
                Capsule().frame(height: 8)
                Capsule().frame(height: 8).padding(.trailing, 60)
            }
            .foregroundStyle(Color.secondary.opacity(0.25))
            .opacity(glow ? 1 : 0.45)
            .animation(.easeInOut(duration: 0.9).repeatForever(autoreverses: true), value: glow)
            .accessibilityHidden(true)
            HStack(spacing: 8) {
                ChiefHead(figure: figure, size: 20)
                Text(ProjectCards.shared.stepText(s: card.step)).cardFont(.subheadline, scale: scale).lineLimit(1)
            }
            ProgressView(value: Double(ProjectCards.shared.progress(steps: Int32(card.steps)))).tint(.green)
        }
        .onAppear { glow = true }
    }
}

/// How many lines [FitLines] shows, and what it says of the rest.
enum FitCount {
    /// How many of the lines of [heights] to show in [room] beside the line of [more] height: all when they fit or there is no room to measure.
    static func shown(heights: [CGFloat], more: CGFloat, room: CGFloat?) -> Int {
        guard let room, room.isFinite else { return heights.count }
        let h = heights.map { KotlinInt(int: Int32($0.rounded(.up))) }
        return Int(Overviews.shared.fit(heights: h, moreHeight: Int32(more.rounded(.up)), available: Int32(max(0, room).rounded(.down))))
    }

    /// The muted line under the lines shown: "2 more".
    static func moreWords(_ n: Int) -> String { tr("{n} more", ["n": "\(n)"]) }
}

/// The whole lines a height holds, one at least, then a muted "{n} more" for the rest (Android's FitRows and
/// OverviewRowsFit, web's ProjectCards.fit; the count is the shared Overviews.fit, #1888): a card or an overview tile on
/// the canvas, taller, shows more. Every line is measured as a hidden probe, which is nothing for VoiceOver or a tap;
/// only the lines that fit are drawn as themselves.
struct FitLines<Line: View, More: View>: View {
    let count: Int
    var spacing: CGFloat = 4
    let more: (Int) -> More
    @ViewBuilder let line: (Int) -> Line
    @State private var heights: [Int: CGFloat] = [:]
    @State private var moreHeight: CGFloat = 0
    @State private var room: CGFloat?

    var body: some View {
        let measured = (0..<count).compactMap { heights[$0] }
        let n = measured.count == count ? FitCount.shown(heights: measured, more: moreHeight, room: room) : count
        VStack(alignment: .leading, spacing: 0) {
            ForEach(0..<n, id: \.self) { i in line(i).padding(.top, i > 0 ? spacing : 0) }
            if n < count { more(count - n).padding(.top, 4) }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { room = $0 }
        .background(alignment: .topLeading) { probes }
        .clipped()
    }

    /// Each line at its own height, and the more line, hidden: what [shown] counts with.
    private var probes: some View {
        VStack(alignment: .leading, spacing: 0) {
            ForEach(0..<count, id: \.self) { i in
                line(i).padding(.top, i > 0 ? spacing : 0).fixedSize(horizontal: false, vertical: true)
                    .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { heights[i] = $0 }
            }
            more(max(1, count - 1)).padding(.top, 4).fixedSize(horizontal: false, vertical: true)
                .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { moreHeight = $0 }
        }
        .hidden()
        .allowsHitTesting(false)
    }
}

/// What a built card shows, plain text drawn as text (ADR 004): a number, a list, a table, bars or a line, its text
/// [scale] times its normal size. [canvas]: on an arranged board the lines are the whole ones the tile's height holds.
struct CardBodyView: View {
    let content: CardBody
    var scale: Double = 1
    var canvas = false
    @Environment(\.openURL) private var openURL

    /// A change's or note's colour: green when it is "ok", red when "bad", else grey (botdot sends only those three).
    static func toneColor(_ tone: String?) -> Color {
        switch ProjectCards.shared.tone(t: tone) {
        case "ok": return .green
        case "bad": return .red
        default: return .secondary
        }
    }

    var body: some View {
        let body = content
        switch body.show {
        case "list":
            lines(body.list.count, flow: Int(ProjectCards.shared.FLOW_LIST)) { i in listLine(body.list[i]) }
        case "table":
            lines(body.rows.count, flow: Int(ProjectCards.shared.FLOW_ROWS)) { i in
                let r = body.rows[i]
                HStack {
                    Text(r.label).cardFont(.subheadline, scale: scale).lineLimit(1)
                    Spacer(minLength: 8)
                    Text(r.value).cardFont(.subheadline, scale: scale).monospacedDigit()
                    if let change = r.change { Text(change).cardFont(.caption, scale: scale).foregroundStyle(Self.toneColor(r.tone)) }
                }
            }
        case "bars":
            let heights = ProjectCards.shared.barHeights(bars: body.bars)
            HStack(alignment: .bottom, spacing: 4) {
                ForEach(Array(body.bars.enumerated()), id: \.offset) { i, b in
                    VStack(spacing: 2) {
                        // The last bar, the newest, takes the card's tone (green, red, or grey), as its spark does.
                        RoundedRectangle(cornerRadius: 2).fill(i == body.bars.count - 1 ? Self.toneColor(ProjectCards.shared.lastBarTone(tone: body.tone)) : Color.secondary.opacity(0.3)).frame(height: 48 * CGFloat(heights[i].floatValue))
                        Text(b.label).cardFont(.caption2, scale: scale).foregroundStyle(.secondary).lineLimit(1)
                    }
                    .frame(maxWidth: .infinity)
                    // One thing for VoiceOver: its label and value, said by the shared rule (#1888).
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel(ProjectCards.shared.barLabel(b: b))
                }
            }
            .frame(height: 64, alignment: .bottom)
        default:
            VStack(alignment: .leading, spacing: 4) {
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    Text(body.value).cardFont(.title2, scale: scale, weight: .semibold).lineLimit(1)
                    if let sub = body.sub { Text(sub).cardFont(.caption, scale: scale).foregroundStyle(Self.toneColor(body.tone)) }
                }
                if body.show == "spark", body.points.count > 1 {
                    Spark(points: body.points.map { $0.doubleValue }).foregroundStyle(body.tone == "bad" ? Color.red : .green).frame(height: 28)
                        // The line in words, from the shared rule (#1888).
                        .accessibilityElement(children: .ignore)
                        .accessibilityLabel(ProjectCards.shared.sparkSummary(points: body.points) ?? "")
                }
            }
        }
    }

    /// A card's lines one under another: the first [flow] in the row of cards; on an arranged board as many whole ones as its
    /// height holds and "{n} more" for the rest.
    @ViewBuilder
    private func lines<Row: View>(_ count: Int, flow: Int, @ViewBuilder line: @escaping (Int) -> Row) -> some View {
        let n = Int(ProjectCards.shared.shownLines(n: Int32(count), flow: Int32(flow), fit: canvas))
        if canvas {
            FitLines(count: n, more: { k in Text(FitCount.moreWords(k)).cardFont(.caption, scale: scale).foregroundStyle(.tertiary) }, line: line)
        } else {
            VStack(spacing: 4) { ForEach(0..<n, id: \.self) { i in line(i) } }
        }
    }

    /// A line of a list card: its ref, its words, its pill; a link (https only) opens in the browser.
    @ViewBuilder
    private func listLine(_ x: CardItem) -> some View {
        let row = HStack(alignment: .firstTextBaseline, spacing: 8) {
            if let ref = x.ref { Text(ref).cardFont(.caption, scale: scale, design: .monospaced).foregroundStyle(.secondary).lineLimit(1) }
            Text(x.text).cardFont(.subheadline, scale: scale).lineLimit(2)
            Spacer(minLength: 0)
            if let tag = x.tag { StatusPill(text: tag, level: x.level, scale: scale) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        if let link = x.url, link.hasPrefix("https://"), let url = URL(string: link) {
            Button { openURL(url) } label: { row.contentShape(.rect) }.buttonStyle(.plain)
        } else {
            row
        }
    }
}

/// A spark line of a card's points.
private struct Spark: Shape {
    let points: [Double]
    func path(in r: CGRect) -> Path {
        let lo = points.min() ?? 0, hi = max((points.max() ?? 1), lo + 1e-9)
        var p = Path()
        for (i, v) in points.enumerated() {
            let pt = CGPoint(x: r.minX + r.width * CGFloat(i) / CGFloat(points.count - 1), y: r.maxY - r.height * CGFloat((v - lo) / (hi - lo)))
            if i == 0 { p.move(to: pt) } else { p.addLine(to: pt) }
        }
        return p.strokedPath(.init(lineWidth: 2, lineCap: .round))
    }
}

/// A project's settings behind the gear (Android's ProjectSettings): its name, its colour, its Project Manager, its
/// teams and its own bots with ✕ and Add bot, and Archive.
struct ProjectSettingsView: View {
    let model: ProjectModel
    let figure: FigureDef?
    /// Once the project is deleted: off its page.
    var onDeleted: () -> Void = {}
    /// Open, beside the project's folder: the folder in Files.
    var onFolder: (() -> Void)? = nil
    /// New bot in Add bot's picker: a Chief chat starting with these words.
    var onNewBot: ((String) -> Void)? = nil
    @State private var name = ""
    @State private var start = ""
    @State private var link = ""
    @State private var never = ""
    @State private var time = ""
    @State private var standupTime = ""
    @State private var adding = false
    @State private var deleting = false
    @State private var importing = false
    @State private var logins: [VaultItem]?
    @State private var team: TeamDraft?

    var body: some View {
        Form {
            if let s = model.state, let c = s.project {
                Section(tr("Name")) {
                    TextField(tr("Name"), text: $name)
                        .submitLabel(.done)
                        .onSubmit {
                            let typed = name
                            // Refused: the name botdot keeps comes back in the field, and the notice says why.
                            Task { if !(await model.rename(typed)) { name = model.state?.project?.name ?? "" } }
                        }
                        .accessibilityIdentifier("project-name")
                }
                Section(tr("Color")) {
                    LazyVGrid(columns: Array(repeating: GridItem(.fixed(40)), count: 6), alignment: .leading) {
                        ForEach(ManyProjects.shared.COLORS, id: \.self) { col in
                            let on = col.caseInsensitiveCompare(c.color ?? "") == .orderedSame
                            Button { Task { await model.setColor(col) } } label: {
                                RoundedRectangle(cornerRadius: 8).fill(ContactRow.tint(col)).frame(width: 36, height: 36)
                                    .overlay { if on { RoundedRectangle(cornerRadius: 8).stroke(.primary, lineWidth: 2) } }
                            }
                            .buttonStyle(.plain)
                            .accessibilityLabel(col)
                            .accessibilityAddTraits(on ? .isSelected : [])
                        }
                    }
                }
                Section(tr("Site or idea")) {
                    TextField(tr("Site or idea"), text: $start, axis: .vertical)
                        .submitLabel(.done)
                        .onSubmit { let typed = start; Task { if !(await model.setStart(typed)) { start = model.state?.project?.start ?? "" } } }
                        .accessibilityIdentifier("project-start")
                }
                Section(tr("Sources")) {
                    ForEach(c.sources, id: \.id) { src in
                        HStack {
                            Text(src.name).lineLimit(1)
                            Spacer()
                            Button { Task { await model.removeSource(src.id) } } label: { Image(systemName: "xmark") }
                                .buttonStyle(.borderless)
                                .accessibilityLabel(tr("Remove"))
                        }
                    }
                    TextField(tr("Add a link"), text: $link)
                        .keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
                        .submitLabel(.done)
                        .onSubmit { let typed = link; Task { if await model.addLink(typed) { link = "" } } }
                    if c.sources.count < Int(CompanySetup.shared.MAX_SOURCES) { Button(tr("Add files")) { importing = true } }
                    if let uploading = s.uploading {
                        HStack(spacing: 8) { ProgressView(); Text(uploading).foregroundStyle(.secondary) }
                            .accessibilityIdentifier("project-uploading")
                    }
                }
                if let folder = c.folder, let onFolder {
                    Section(tr("Folder")) {
                        HStack {
                            Text(folder.path).font(.callout.monospaced()).lineLimit(1).truncationMode(.middle)
                            Spacer()
                            Button(tr("Open"), action: onFolder).buttonStyle(.borderless)
                        }
                    }
                }
                if s.logins {
                    Section(tr("Logins")) {
                        ForEach(c.logins, id: \.id) { l in
                            HStack {
                                Text(l.name ?? l.id).lineLimit(1)
                                Spacer()
                                Button { Task { await model.removeLogin(l.id) } } label: { Image(systemName: "xmark") }
                                    .buttonStyle(.borderless)
                                    .accessibilityLabel(tr("Remove"))
                            }
                        }
                        if c.logins.count < Int(ProjectLogins.shared.MAX) {
                            Button(tr("Add")) { Task { logins = await model.addableLogins() } }
                        }
                    }
                }
                TeamSection(model: model, state: s, project: c, team: $team, adding: $adding)
                if s.updates {
                    Section(tr("Project updates")) {
                        Picker(tr("Project updates"), selection: Binding(get: { c.updates?.every ?? "existing" }, set: { v in Task { await model.setUpdates(v) } })) {
                            ForEach(ProjectSettingWords.shared.updateChoices(setting: c.updates), id: \.id) { o in Text(o.label).tag(o.id) }
                        }
                        ProjectUpdateNotes(project: c)
                    }
                } else if s.rhythms || s.standup {
                    Section(tr("Reports")) {
                        if s.rhythms {
                            ForEach(c.teams, id: \.id) { t in
                                Picker(t.name, selection: Binding(get: { t.report ?? "" }, set: { v in Task { await model.setReportRhythm(t.id, v) } })) {
                                    ForEach(ProjectSettingWords.shared.rhythms, id: \.id) { o in Text(o.label).tag(o.id) }
                                }
                            }
                        }
                        if s.standup {
                            let st = c.standup ?? StandupSetting(on: true, time: "09:00")
                            Toggle(tr("Morning standup"), isOn: Binding(get: { st.on }, set: { on in Task { await model.setStandupOn(on) } }))
                            if st.on {
                                TextField(tr("Standup time"), text: $standupTime)
                                    .keyboardType(.numbersAndPunctuation)
                                    .submitLabel(.done)
                                    .onSubmit { let typed = standupTime; Task { if !(await model.setStandupTime(typed)) { standupTime = model.state?.project?.standup?.time ?? st.time } } }
                                    .accessibilityIdentifier("project-standup-time")
                            }
                        }
                    }
                }
                Section(tr("Never without asking")) {
                    ForEach(Array(c.never.enumerated()), id: \.offset) { i, n in
                        HStack {
                            Text(n)
                            Spacer()
                            Button { Task { await model.removeNever(i) } } label: { Image(systemName: "xmark") }
                                .buttonStyle(.borderless)
                                .accessibilityLabel(tr("Remove"))
                        }
                    }
                    if c.never.count < Int(ManyProjects.shared.MAX_NEVER) {
                        TextField(tr("Never without asking"), text: $never)
                            .submitLabel(.done)
                            .onSubmit { let typed = never; Task { if await model.addNever(typed) { never = "" } } }
                    }
                }
                Section(tr("Time")) {
                    TextField(tr("Time"), text: $time)
                        .submitLabel(.done)
                        .onSubmit { let typed = time; Task { if !(await model.setTime(typed)) { time = model.state?.project?.time ?? "" } } }
                }
                Section {
                    Button(c.archived ? tr("Unarchive") : tr("Archive")) { Task { await model.setArchived(!c.archived) } }
                    Button(tr("Delete project"), role: .destructive) { deleting = true }
                }
                .confirmationDialog(ProjectSettingWords.shared.deleteQuestion(c: c), isPresented: $deleting, titleVisibility: .visible) {
                    if c.folder != nil {
                        Button(tr("Delete its folder too"), role: .destructive) { delete(true) }
                        Button(tr("Keep its folder")) { delete(false) }
                    } else {
                        Button(tr("Delete"), role: .destructive) { delete(false) }
                    }
                    Button(tr("Cancel"), role: .cancel) {}
                }
            }
        }
        .navigationTitle(tr("Project settings"))
        .navigationBarTitleDisplayMode(.inline)
        .onAppear {
            let c = model.state?.project
            name = c?.name ?? ""
            start = c?.start ?? ""
            time = c?.time ?? ""
            standupTime = c?.standup?.time ?? "09:00"
        }
        .modifier(ProjectNotice(model: model))
        .sheet(isPresented: $adding) {
            BotPickerView(title: tr("Add bot"), bots: model.state?.addable ?? [], figure: figure, onNewBot: onNewBot.map { go in { go(model.newBotWords(nil)) } }) { ids in Task { await model.addOwn(ids) } }
                .modifier(ProjectNotice(model: model))
        }
        .sheet(item: $team) { d in
            TeamEditorView(draft: d, bots: model.state?.bots ?? [], model: model)
                .modifier(ProjectNotice(model: model))
        }
        .fileImporter(isPresented: $importing, allowedContentTypes: [.item], allowsMultipleSelection: true) { result in
            if case .success(let urls) = result, let id = model.state?.project?.id { Task { await model.addFiles(urls, to: id) } }
        }
        .confirmationDialog(tr("Logins"), isPresented: Binding(get: { logins != nil }, set: { if !$0 { logins = nil } })) {
            ForEach(logins ?? [], id: \.id) { l in Button(l.name) { Task { await model.addLogin(l.id) } } }
            Button(tr("Cancel"), role: .cancel) {}
        }
    }

    private func delete(_ dropFolder: Bool) {
        Task { if await model.delete(dropFolder: dropFolder) { onDeleted() } }
    }
}

/// A team's editor as it opens: a new team when [id] is nil.
struct TeamDraft: Identifiable {
    let id: String?
    var name: String
    var bots: [String]
    var lead: String?
}

/// A team's editor (Android's TeamEditor): its name, which bots are in it, its lead, and Delete team for one that is
/// there; opened from the dashed New team ([picker]) it searches its bots past eight of them, as Android's New team
/// (its BotPicker). What is saved is the shared ProjectDesk's ([ManyProjects.teamBody]).
struct TeamEditorView: View {
    @State var draft: TeamDraft
    let bots: [Bot]
    let model: ProjectModel
    /// Opened from the dashed New team, Android's BotPicker; elsewhere (Team's New team, Edit) Android's TeamEditor.
    var picker = false
    @State private var deleting = false
    @State private var query = ""
    @Environment(\.dismiss) private var dismiss

    /// Whether the editor has a search field: the dashed New team's past eight bots (the shared GroupMaker.searches);
    /// Team's New team and Edit have none, as Android's TeamEditor.
    var searches: Bool { picker && GroupMaker.shared.searches(count: Int32(bots.count)) }

    /// The rows for [query]: the bots whose name holds it, in any case (the shared GroupMaker.matching).
    func rows(_ query: String) -> [Bot] { GroupMaker.shared.matching(bots: bots, query: query) }

    var body: some View {
        NavigationStack {
            Form {
                Section(tr("Name")) {
                    TextField(tr("Name"), text: Binding(get: { draft.name }, set: { draft.name = String($0.prefix(60)) }))
                        .accessibilityIdentifier("team-name")
                }
                Section(tr("Bots")) {
                    ForEach(rows(query), id: \.id) { b in
                        Button { draft.bots = ManyProjects.shared.toggle(bots: draft.bots, id: b.id) } label: {
                            HStack {
                                Text(b.name)
                                Spacer()
                                if draft.bots.contains(b.id) { Image(systemName: "checkmark").foregroundStyle(.tint) }
                            }
                        }
                        .tint(.primary)
                    }
                }
                let members = draft.bots.compactMap { id in bots.first { $0.id == id } }
                if members.count > 1 {
                    Picker(tr("Lead"), selection: Binding(get: { draft.lead.flatMap { draft.bots.contains($0) ? $0 : nil } ?? draft.bots[0] }, set: { draft.lead = $0 })) {
                        ForEach(members, id: \.id) { b in Text(b.name).tag(b.id) }
                    }
                }
                if draft.id != nil {
                    Section { Button(tr("Delete team"), role: .destructive) { deleting = true } }
                }
            }
            .modifier(PickerSearch(shows: searches, query: $query))
            .navigationTitle(draft.id == nil ? tr("New team") : draft.name)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button(tr("Cancel")) { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button(tr("Save")) {
                        let d = draft
                        Task { if await model.saveTeam(d.id, name: d.name, bots: d.bots, lead: d.lead) { dismiss() } }
                    }
                    .disabled(!ManyProjects.shared.canSaveTeam(name: draft.name, bots: draft.bots))
                }
            }
            .confirmationDialog(deleteQuestion, isPresented: $deleting, titleVisibility: .visible) {
                Button(tr("Delete team"), role: .destructive) {
                    guard let id = draft.id else { return }
                    Task { if await model.deleteTeam(id) { dismiss() } }
                }
                Button(tr("Cancel"), role: .cancel) {}
            }
        }
    }

    private var deleteQuestion: String {
        guard let id = draft.id, let t = model.state?.project?.teams.first(where: { $0.id == id }) else { return tr("Delete team") }
        return ProjectSettingWords.shared.deleteTeamQuestion(t: t)
    }
}

/// A project's Team (Android's ProjectTeamSettings): its Project Manager, each team with Edit and New team, its own
/// bots with ✕ and Add bot. In its settings, and with overview-board behind the page's Team (ADR 238).
struct TeamSection: View {
    let model: ProjectModel
    let state: ProjectState
    let project: Company
    @Binding var team: TeamDraft?
    @Binding var adding: Bool

    var body: some View {
        let s = state
        let c = project
        Section(tr("Team")) {
            Picker(tr("Project Manager"), selection: Binding(get: { c.lead ?? "" }, set: { v in Task { await model.setLead(v.isEmpty ? nil : v) } })) {
                Text(s.chiefName).tag("")
                ForEach(s.leadChoices, id: \.id) { b in Text(b.name).tag(b.id) }
            }
            ForEach(s.teams, id: \.team.id) { t in
                HStack {
                    Text(t.team.name)
                    Spacer()
                    Text(t.keys.map { $0.bot.name }.joined(separator: ", ")).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                    Button(tr("Edit")) { team = TeamDraft(id: t.team.id, name: t.team.name, bots: t.team.bots, lead: t.team.lead) }
                        .buttonStyle(.borderless)
                }
            }
            Button(tr("New team")) { team = TeamDraft(id: nil, name: "", bots: [], lead: nil) }
            if s.ownBots {
                ForEach(s.own, id: \.bot.id) { k in
                    HStack {
                        Text(k.bot.name)
                        Spacer()
                        Button { Task { await model.removeOwn(k.bot.id) } } label: { Image(systemName: "xmark") }
                            .buttonStyle(.borderless).disabled(s.ownSaving)
                            .accessibilityLabel(tr("Remove {name}", ["name": k.bot.name]))
                    }
                }
                Button(tr("Add bot")) { adding = true }.disabled(s.ownSaving)
            }
        }
    }
}

/// A project's Team page (ADR 238): with overview-board its team rows and own bots leave the board for here, each
/// opening a team's panel and chat or a bot's chat from this page, over the Team editor its settings have.
struct ProjectTeamView: View {
    let home: HomeStore
    let model: ProjectModel
    let figure: FigureDef?
    @State private var team: TeamDraft?
    @State private var adding = false
    // Its rows' routes are its own (TeamRoutes): a panel, a picker or a chat presents from this page, on top.
    @State private var unfolded: Set<String> = []
    @State private var picking: ProjectPage.Picking?
    @State private var panel: ProjectPage.TeamRoute?
    @State private var chat: ChatRoute?
    @State private var group: GroupRoute?
    @State private var chief: ChiefRoute?

    /// Where its team rows and keys go: this page's own sheets and chats.
    var routes: TeamRoutes.Routes { TeamRoutes.Routes(picking: $picking, panel: $panel, chat: $chat, group: $group, chief: $chief) }

    var body: some View {
        Form {
            if let s = model.state, let c = s.project {
                if !s.teams.isEmpty || !s.own.isEmpty {
                    Section { TeamKeysView(model: model, state: s, figure: figure, unfolded: $unfolded, routes: routes) }
                }
                TeamSection(model: model, state: s, project: c, team: $team, adding: $adding)
            }
        }
        .modifier(TeamRoutes(home: home, model: model, figure: figure, routes: routes))
        .navigationTitle(tr("Team"))
        .navigationBarTitleDisplayMode(.inline)
        .modifier(ProjectNotice(model: model))
        .sheet(isPresented: $adding) {
            BotPickerView(title: tr("Add bot"), bots: model.state?.addable ?? [], figure: figure, onNewBot: { chief = ChiefRoute(words: model.newBotWords(nil)) }) { ids in Task { await model.addOwn(ids) } }
                .modifier(ProjectNotice(model: model))
        }
        .sheet(item: $team) { d in
            TeamEditorView(draft: d, bots: model.state?.bots ?? [], model: model)
                .modifier(ProjectNotice(model: model))
        }
    }
}
