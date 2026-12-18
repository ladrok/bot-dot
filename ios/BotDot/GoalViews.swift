import SwiftUI
import BotdotShared

/// What a goal's card can send: its "Show as" (pace, bar or status), a tick of its index-th step (nil: Done of a goal
/// without steps), Change (asks the Chief, `objective-change`) and Remove (`objective-remove`). Nil: not offered.
struct GoalWays {
    var onShow: ((Objective, String) -> Void)? = nil
    var onTick: ((Objective, Int?, Bool) -> Void)? = nil
    var onChange: ((Objective) -> Void)? = nil
    var onRemove: ((Objective) -> Void)? = nil
}

/// One goal's card (#690, Android's GoalCard in CompanyGoals.kt): its dot and name, where its number comes from, its
/// steps x/y and a menu with Show as, Change and Remove; under it what the owner picked: a pace chart against the line
/// to its target, a bar with the number, or its status (a goal without a number: its steps to tick, or one Done). On
/// day 1 a number goal shows where it starts. Which of these is the shared ProjectFaces' (bodyOf).
struct GoalCard: View {
    let goal: Objective
    /// The project it is a goal of: its day, for the pace, the chart and day 1.
    let project: Company
    var ways = GoalWays()

    var body: some View {
        let o = goal
        let shown = CompanyFloor.shared.displayOf(o: o)
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 8) {
                Circle().fill(ContactRow.tint(o.color)).frame(width: 8, height: 8)
                Text(o.name).font(.headline).lineLimit(1)
                Spacer(minLength: 4)
                if let line = ProjectFaces.shared.sourceLine(o: o) {
                    Text(line).font(.caption).foregroundStyle(o.source?.failed != nil ? AnyShapeStyle(.orange) : AnyShapeStyle(.tertiary))
                        .lineLimit(1).frame(maxWidth: 140, alignment: .trailing)
                }
                if let steps = ProjectFaces.shared.stepsLine(o: o) {
                    Text(steps).font(.caption.monospaced()).foregroundStyle(.tertiary)
                }
                Menu {
                    if let onShow = ways.onShow {
                        Section {
                            ForEach(CompanyFloor.shared.DISPLAYS, id: \.self) { k in
                                Button { onShow(o, k) } label: {
                                    if k == shown { Label(ProjectFaces.shared.displayName(k: k), systemImage: "checkmark") } else { Text(ProjectFaces.shared.displayName(k: k)) }
                                }
                            }
                        }
                    }
                    if let onChange = ways.onChange { Button(tr("Change")) { onChange(o) } }
                    if let onRemove = ways.onRemove { Button(tr("Remove"), role: .destructive) { onRemove(o) } }
                } label: { Image(systemName: "ellipsis").frame(width: 28, height: 24) }
                .accessibilityLabel(tr("More"))
                .accessibilityIdentifier("goal-menu-\(o.id)")
                .disabled(ways.onShow == nil && ways.onChange == nil && ways.onRemove == nil)
            }
            GoalBodyView(goal: o, project: project, onTick: ways.onTick.map { tick in { i, done in tick(o, i, done) } })
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .topLeading)
        .background(.quaternary.opacity(0.5), in: .rect(cornerRadius: 12))
        .accessibilityIdentifier("goal-\(goal.id)")
    }
}

/// Under a goal's head: its steps, its status, where it starts, its bar or its pace chart.
private struct GoalBodyView: View {
    let goal: Objective
    let project: Company
    let onTick: ((Int?, Bool) -> Void)?

    var body: some View {
        let o = goal
        let kind = ProjectFaces.shared.bodyOf(c: project, o: o)
        let pace = CompanyFloor.shared.pace(o: o, day: project.day)
        switch kind {
        case .steps:
            GoalSteps(goal: o, onTick: onTick)
        case .status:
            HStack(spacing: 12) {
                PacePill(pace: ProjectFaces.shared.statusPace(c: project, o: o))
                Text(numbers(o)).font(.subheadline.monospaced()).foregroundStyle(.secondary)
            }
        case .start:
            VStack(alignment: .leading, spacing: 8) {
                GoalNumber(goal: o)
                HStack(spacing: 8) {
                    ForEach(ProjectFaces.shared.startFacts(c: project), id: \.self) { f in
                        Text(f).font(.caption.monospaced()).foregroundStyle(.secondary)
                            .padding(.horizontal, 12).padding(.vertical, 4).background(.quaternary, in: .capsule)
                    }
                }
            }
        default:
            VStack(alignment: .leading, spacing: 12) {
                HStack(spacing: 12) {
                    GoalNumber(goal: o)
                    if let pace { PacePill(pace: pace) }
                }
                if kind == .bar {
                    // Drawn by hand, not a ProgressView, so it renders in a test too.
                    Capsule().fill(.quaternary).frame(height: 8)
                        .overlay(alignment: .leading) {
                            GeometryReader { g in Capsule().fill(ContactRow.tint(o.color)).frame(width: g.size.width * CGFloat(CompanyFloor.shared.ratio(o: o))) }
                        }
                        .accessibilityElement()
                        .accessibilityLabel(numbers(o))
                } else {
                    PaceChart(goal: o, day: project.day)
                }
            }
        }
    }
}

/// "current / target" of a goal, as its status, its bar and its chart say it.
private func numbers(_ o: Objective) -> String { CompanyFloor.shared.num(d: o.current) + " / " + CompanyFloor.shared.num(d: o.target) }

/// The number now, and the one aimed at.
private struct GoalNumber: View {
    let goal: Objective
    var body: some View {
        (Text(CompanyFloor.shared.num(d: goal.current)).font(.largeTitle.weight(.semibold)) + Text(" / " + CompanyFloor.shared.num(d: goal.target)).font(.subheadline).foregroundStyle(.tertiary))
    }
}

/// Ahead, On track or Behind, in a pill.
struct PacePill: View {
    let pace: CompanyFloor.Pace
    var body: some View {
        let behind = pace == .behind
        Text(ProjectFaces.shared.paceWords(p: pace)).font(.caption)
            .foregroundStyle(behind ? Color.orange : Color.green)
            .padding(.horizontal, 12).padding(.vertical, 4)
            .background((behind ? Color.orange : Color.green).opacity(0.15), in: .capsule)
    }
}

/// The pace chart: the dashed line from 0 on day 1 to the target on day 90, the goal's days, a dot for today, and days
/// 1, 30, 60 and 90 under it (CompanyFloor.chart).
private struct PaceChart: View {
    let goal: Objective
    let day: KotlinInt?

    var body: some View {
        let k = CompanyFloor.shared.chart(o: goal, day: day)
        let color = ContactRow.tint(goal.color)
        let ticks: [(day: Int, x: CGFloat)] = k.ticks.compactMap { t in
            guard let d = t.first, let x = t.second else { return nil }
            return (d.intValue, CGFloat(x.floatValue))
        }
        let points = k.actual.map { CGPoint(x: CGFloat($0.x), y: CGFloat($0.y)) }
        let from = (k.line.first as CompanyFloor.Point?).map { CGPoint(x: CGFloat($0.x), y: CGFloat($0.y)) } ?? .zero
        let to = (k.line.second as CompanyFloor.Point?).map { CGPoint(x: CGFloat($0.x), y: CGFloat($0.y)) } ?? .zero
        VStack(spacing: 8) {
            Canvas { ctx, size in
                func at(_ p: CGPoint) -> CGPoint { CGPoint(x: p.x * size.width, y: p.y * size.height) }
                for t in ticks.prefix(2) {
                    var v = Path(); v.move(to: CGPoint(x: t.x * size.width, y: 0)); v.addLine(to: CGPoint(x: t.x * size.width, y: size.height))
                    ctx.stroke(v, with: .color(.secondary.opacity(0.25)), lineWidth: 1)
                }
                var base = Path(); base.move(to: CGPoint(x: 0, y: size.height)); base.addLine(to: CGPoint(x: size.width, y: size.height))
                ctx.stroke(base, with: .color(.secondary.opacity(0.4)), lineWidth: 1)
                var line = Path(); line.move(to: at(from)); line.addLine(to: at(to))
                ctx.stroke(line, with: .color(.secondary), style: StrokeStyle(lineWidth: 1.5, dash: [5, 5]))
                if points.count > 1 {
                    var actual = Path()
                    for (i, p) in points.enumerated() { if i == 0 { actual.move(to: at(p)) } else { actual.addLine(to: at(p)) } }
                    ctx.stroke(actual, with: .color(color), style: StrokeStyle(lineWidth: 2.5, lineCap: .round, lineJoin: .round))
                }
                if let last = points.last {
                    let now = at(last)
                    ctx.fill(Path(ellipseIn: CGRect(x: now.x - 9, y: now.y - 9, width: 18, height: 18)), with: .color(color.opacity(0.3)))
                    ctx.fill(Path(ellipseIn: CGRect(x: now.x - 6, y: now.y - 6, width: 12, height: 12)), with: .color(Color(.systemBackground)))
                    ctx.fill(Path(ellipseIn: CGRect(x: now.x - 3, y: now.y - 3, width: 6, height: 6)), with: .color(color))
                }
            }
            .frame(height: 96)
            .accessibilityElement()
            .accessibilityLabel(numbers(goal))
            GeometryReader { g in
                Text(tr("Day {n}", ["n": "1"])).font(.caption2.monospaced()).lineLimit(1).fixedSize()
                ForEach(ticks, id: \.day) { t in
                    let last = t.day == Int(CompanyFloor.shared.DAYS_ALL)
                    Text(tr("Day {n}", ["n": "\(t.day)"])).font(.caption2.monospaced()).foregroundStyle(.tertiary).lineLimit(1)
                        .frame(width: 64, alignment: last ? .trailing : .center)
                        .offset(x: last ? g.size.width - 64 : g.size.width * t.x - 32)
                }
            }
            .frame(height: 16)
        }
    }
}

/// A goal without a number: its steps to tick, or one tick, Done, without steps. A tick sends the steps whole.
private struct GoalSteps: View {
    let goal: Objective
    let onTick: ((Int?, Bool) -> Void)?

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if goal.steps.isEmpty {
                row(tr("Done"), goal.done, nil)
            } else {
                ForEach(Array(goal.steps.enumerated()), id: \.offset) { i, s in row(s.text, s.done, i) }
            }
        }
    }

    private func row(_ text: String, _ done: Bool, _ index: Int?) -> some View {
        Button { onTick?(index, !done) } label: {
            HStack(spacing: 10) {
                Image(systemName: done ? "checkmark.square.fill" : "square")
                    .foregroundStyle(done ? ContactRow.tint(goal.color) : Color.secondary)
                Text(text).font(.subheadline).strikethrough(done).foregroundStyle(done ? .tertiary : .primary)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            .frame(minHeight: 40)
            .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .disabled(onTick == nil)
        .accessibilityAddTraits(done ? .isSelected : [])
        .accessibilityIdentifier("goal-step-\(goal.id)-\(index.map(String.init) ?? "done")")
    }
}

/// The objectives of a board never arranged: one card each, one under the other, as Android's Goals.
struct Goals: View {
    let goals: [Objective]
    let project: Company
    var ways = GoalWays()

    var body: some View {
        VStack(spacing: 12) {
            ForEach(goals, id: \.id) { o in GoalCard(goal: o, project: project, ways: ways) }
        }
    }
}

/// What should change in a goal, sent to the Chief (#820; Android's GoalAskSheet): its name over a field, and Send. The
/// id of the Chief chat it started opens.
struct GoalAskSheet: View {
    let goal: Objective
    /// The text sent: the id of the Chief chat it started, "" when it did not go (the page says why).
    let onSend: (String) async -> String
    let onOpen: (String) -> Void
    @State private var text = ""
    @State private var sending = false
    @FocusState private var focused: Bool
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            VStack(alignment: .leading, spacing: 12) {
                Text(goal.name).font(.headline).lineLimit(1)
                TextField(TileAsk.shared.PLACEHOLDER, text: $text, axis: .vertical)
                    .lineLimit(3...8)
                    .focused($focused)
                    .accessibilityIdentifier("goal-ask-text")
                Spacer(minLength: 0)
            }
            .padding()
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button(tr("Cancel")) { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button(tr("Send"), action: send)
                        .disabled(text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || sending)
                        .accessibilityIdentifier("goal-ask-send")
                }
            }
            .navigationBarTitleDisplayMode(.inline)
        }
        .onAppear { focused = true }
        .presentationDetents([.medium])
    }

    private func send() {
        sending = true
        Task {
            let chat = await onSend(text)
            sending = false
            if !chat.isEmpty { dismiss(); onOpen(chat) }
        }
    }
}
