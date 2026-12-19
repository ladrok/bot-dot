import SwiftUI
import BotdotShared

/// The project's To-do (#692; Android's TodoPanel): what it holds is the shared ProjectTodo.panel. Its title and
/// number (its open items), the filters, the week's plan, the items (whom each is for, its chip, its tick and Delete),
/// and Add a task with whom and when. What waits for the owner is in Needs you, not here (#1833).
struct TodoPanelView: View {
    let panel: ProjectTodo.Panel
    let adding: Bool
    let figure: FigureDef?
    let model: ProjectModel
    /// On the canvas, where tiles move: its rows are not swiped (ProjectTodo.swipes).
    var canvas = false
    /// The project's folder, where a result's file opens; nil, a file is named only.
    let folder: String?
    let onResult: (ProjectTodo.Opens) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Text(panel.title).font(.headline)
                Spacer()
                if panel.count > 0 { Count(n: Int(panel.count)) }
                CardPencil(id: "todo", label: panel.title)
            }
            if panel.full {
                Picker(tr("Show"), selection: Binding(get: { panel.filter }, set: { model.todoFilter($0) })) {
                    ForEach(ProjectTodo.shared.FILTERS, id: \.self) { k in Text(TodoWords.filter(k)).tag(k) }
                }
                .pickerStyle(.segmented)
            }
            if let plan = panel.plan { PlanCardView(plan: plan, rows: panel.planRows, model: model) }
            ForEach(panel.rows, id: \.todo.id) { r in TodoRowView(row: r, full: panel.full, canvas: canvas, forBots: panel.forBots, figure: figure, model: model, folder: folder, onResult: onResult) }
            AddTodoRow(full: panel.full, forBots: panel.forBots, adding: adding, figure: figure, model: model)
            if let decisions = panel.decisions { DecisionsView(decisions: decisions, ongoing: panel.ongoing, model: model) }
        }
        .buttonStyle(.borderless)
        .cardRing("todo")
    }
}

/// The words of the To-do drawn on the phone: weekdays and days in the phone's language.
enum TodoWords {
    static func filter(_ k: String) -> String {
        switch k { case "you": tr("You"); case "bots": tr("Bots"); case "done": tr("Done"); default: tr("All") }
    }

    /// A weekday's short name, 0 Sunday.
    static func weekday(_ d: Int32) -> String { Calendar.current.shortWeekdaySymbols[Int(d) % 7] }

    /// A day as a date, "3 Nov".
    static func date(_ due: String) -> String {
        guard let d = ISODay.date(due) else { return due }
        return d.formatted(.dateTime.day().month(.abbreviated))
    }

    /// Today, Tomorrow, else "3 Nov".
    static func day(_ due: String) -> String {
        switch ProjectTodo.shared.dueToday(due: due) {
        case .today: return tr("Today")
        case .tomorrow: return tr("Tomorrow")
        default: return date(due)
        }
    }

    static func when(_ due: String?, _ repeat_: Repeat?) -> String? {
        if let r = repeat_ { return ProjectTodo.shared.rhythmLabel(r: r) { weekday($0.int32Value) } }
        return due.map(day)
    }

    /// The chip's words (ProjectTodo.chip, #1887): Working, Sent, "Late · 3 Dec" or the day; a repeat is its own mark (`repeatWords`).
    static func chip(_ r: ProjectTodo.Row) -> String? {
        guard let chip = r.chip else { return nil }
        return ProjectTodo.shared.chipWords(chip: chip, t: r.todo) { day($0) }
    }

    /// The name of the repeat mark: "Repeats Weekly".
    static func repeatWords(_ r: Repeat) -> String { ProjectTodo.shared.repeatWords(r: r) { weekday($0.int32Value) } }

    /// The × beside the day or rhythm read from the typed words: they stay text.
    static func keep(_ words: String) -> String { tr("Keep “{words}” as text", ["words": words]) }
}

/// "Done · Undo", "Deleted · Undo" or "Removed · Undo" (#1882): the line stands a few seconds, and Undo sends nothing the owner would lose.
struct UndoLine: View {
    let what: String
    let undo: () -> Void
    var body: some View {
        HStack(spacing: 4) {
            Text("\(what) ·").font(.subheadline).foregroundStyle(.secondary)
            Button(tr("Undo"), action: undo).font(.subheadline).underline().frame(minHeight: 44)
        }
    }
}

/// An item: whom it is for, its text, its chip, its tick and Delete. Editing it (#1882) is its own pieces, no new buttons: a
/// long press on its text opens a field in the row, a tap on its chip (or the empty spot where it would be) the When
/// sheet with quick picks, a tap on its head the Who menu. Ticked a moment ago it reads "Done · Undo"; deleted, "Deleted · Undo".
private struct TodoRowView: View {
    let row: ProjectTodo.Row
    let full: Bool
    let canvas: Bool
    let forBots: [Bot]
    let figure: FigureDef?
    let model: ProjectModel
    let folder: String?
    let onResult: (ProjectTodo.Opens) -> Void
    @State private var editing = false
    @State private var typed = ""
    @State private var picking = false
    @State private var busy = false

    private var t: Todo { row.todo }
    private var canEdit: Bool { full && ProjectTodo.shared.editable(t: t) }

    var body: some View {
        if row.hold == .deleted {
            UndoLine(what: tr("Deleted")) { model.undoDeleteTodo(t.id) }.frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
        } else if editing && canEdit {
            HStack(spacing: 8) {
                head(size: 24)
                TextField(tr("Edit"), text: $typed)
                    .onChange(of: typed) { _, v in if v.count > 300 { typed = String(v.prefix(300)) } }
                    .onSubmit(save).disabled(busy)
                Button(tr("Save"), action: save).disabled(busy)
                Button(tr("Cancel")) { editing = false }
            }
        } else {
            HStack(spacing: 12) {
                if canEdit {
                    Menu {
                        Button(tr("You")) { Task { await model.editTodo(t.id, bot: "") } }
                        ForEach(forBots, id: \.id) { b in Button(b.name) { Task { await model.editTodo(t.id, bot: b.id) } } }
                    } label: { head(size: 24) }
                    .accessibilityLabel(row.forWords)
                } else {
                    head(size: 24).accessibilityLabel(row.forWords)
                }
                VStack(alignment: .leading, spacing: 2) {
                    Text(t.text).font(.subheadline).lineLimit(3).foregroundStyle(t.done ? .tertiary : .primary).strikethrough(t.done)
                        .contentShape(.rect)
                        .onLongPressGesture { if canEdit { typed = t.text; editing = true } }
                        .accessibilityAction(named: tr("Edit")) { if canEdit { typed = t.text; editing = true } }
                    // Who added, edited or ticked it, when that was not the owner (#1887).
                    if let by = row.by { Text(by).font(.caption).foregroundStyle(.tertiary).lineLimit(1) }
                    // What the bot or the Chief recorded (ADR 286): its note, plain text, and what came out of it as a tap target.
                    if !row.note.isEmpty { Text(row.note).font(.caption).foregroundStyle(.secondary).lineLimit(2) }
                    if let res = row.result { TodoResultView(result: res, opens: ProjectTodo.shared.opens(r: res, folder: folder), onOpen: onResult) }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                if row.hold == .done {
                    UndoLine(what: tr("Done")) { Task { await model.untickTodo(t.id) } }
                } else {
                    if full { chip }
                    if let r = t.`repeat` {
                        Image(systemName: "repeat").font(.caption).foregroundStyle(.tertiary).accessibilityLabel(TodoWords.repeatWords(r))
                    }
                    // The tick and Delete are named by their item: a list of twenty is not twenty "Done".
                    Button { Task { await model.tickTodo(t.id, !t.done) } } label: {
                        Image(systemName: t.done ? "checkmark.circle.fill" : "circle").imageScale(.large).frame(minWidth: 44, minHeight: 44)
                    }
                    .accessibilityLabel(t.text)
                    .accessibilityAddTraits(t.done ? .isSelected : [])
                    if full {
                        Button { Task { await model.deleteTodo(t.id) } } label: { Image(systemName: "xmark").foregroundStyle(.secondary).frame(minWidth: 44, minHeight: 44) }
                            .accessibilityLabel(row.deleteWords)
                    }
                }
            }
            .todoSwipe(ProjectTodo.shared.swipes(full: full, tilesMove: canvas, hold: row.hold), done: t.done,
                       tickWords: ProjectTodo.shared.tickWords(t: t), deleteWords: row.deleteWords,
                       onTick: { Task { await model.tickTodo(t.id, !t.done) } }, onDelete: { Task { await model.deleteTodo(t.id) } })
            .sheet(isPresented: $picking) { ItemWhenSheet(todo: t, model: model).presentationDetents([.medium]) }
        }
    }

    @ViewBuilder private var chip: some View {
        let text = TodoWords.chip(row)
        if text != nil || canEdit {
            Button { if canEdit { picking = true } } label: {
                if let text {
                    Text(text).font(.caption).lineLimit(1)
                        .foregroundStyle(row.chip == .working ? .green : row.chip == .late ? .orange : row.chip == .sent ? .gray : .secondary)
                        .padding(.horizontal, 8).padding(.vertical, 4)
                        .background(Color.secondary.opacity(0.12), in: .capsule)
                } else {
                    Image(systemName: "calendar").foregroundStyle(.secondary)
                }
            }
            .disabled(!canEdit)
            .accessibilityLabel(text ?? tr("Due"))
        }
    }

    @ViewBuilder private func head(size: CGFloat) -> some View {
        if let b = row.bot { ProjectHead(bot: b, figure: figure, size: size) } else { YouHead(size: size) }
    }

    private func save() {
        guard !busy else { return }
        busy = true
        let words = typed
        Task { if await model.editTodo(t.id, text: words) { editing = false }; busy = false }
    }
}

/// What came out of an item (ADR 286, Android's TodoResult): a file opens in Files over the project's folder, a run in the chat
/// of the bot that made it; a card, or what has nowhere to open, is named only.
private struct TodoResultView: View {
    let result: ProjectTodo.Result
    let opens: ProjectTodo.Opens?
    let onOpen: (ProjectTodo.Opens) -> Void

    var body: some View {
        if let opens {
            Button { onOpen(opens) } label: { label.underline() }
                .tint(.primary).frame(minHeight: 44)
                .accessibilityLabel(ProjectTodo.shared.resultOpenWords(r: result))
        } else {
            label
        }
    }

    private var label: some View {
        Label { Text(ProjectTodo.shared.resultWords(r: result)).lineLimit(1) } icon: {
            Image(systemName: result.kind == "run" ? "play.fill" : "doc.text").foregroundStyle(.secondary)
        }
        .font(.caption)
    }
}

extension View {
    /// A swipe on a to-do row (#1890, Android's SwipeRow), where [ProjectTodo.swipes] offers it.
    func todoSwipe(_ swipes: ProjectTodo.Swipes, done: Bool, tickWords: String, deleteWords: String, onTick: @escaping () -> Void, onDelete: @escaping () -> Void) -> some View {
        modifier(TodoSwipe(swipes: swipes, done: done, tickWords: tickWords, deleteWords: deleteWords, onTick: onTick, onDelete: onDelete))
    }
}

/// Toward the end ticks (or unticks), toward the start deletes: the row springs back, and the "Done · Undo" or "Deleted · Undo"
/// line the desk holds stands in its place. The tick and Delete buttons stay; VoiceOver gets the two as actions of the row. The row
/// is a part of the To-do's tile, not a row of the List, so the swipe is drawn here: a horizontal drag only, the List still scrolls.
private struct TodoSwipe: ViewModifier {
    let swipes: ProjectTodo.Swipes
    let done: Bool
    let tickWords: String
    let deleteWords: String
    let onTick: () -> Void
    let onDelete: () -> Void
    @State private var dx: CGFloat = 0
    /// How far a row is dragged before letting go acts.
    private static let far: CGFloat = 80

    func body(content: Content) -> some View {
        if !swipes.toEnd && !swipes.toStart {
            content
        } else {
            content
                .offset(x: dx)
                .background {
                    let toEnd = dx > 0
                    ZStack(alignment: toEnd ? .leading : .trailing) {
                        RoundedRectangle(cornerRadius: 8).fill(toEnd ? Color.green.opacity(0.18) : dx < 0 ? Color.red.opacity(0.18) : .clear)
                        if toEnd { Image(systemName: done ? "arrow.uturn.backward" : "checkmark").foregroundStyle(.green).padding(.horizontal, 16) }
                        if dx < 0 { Image(systemName: "trash").foregroundStyle(.red).padding(.horizontal, 16) }
                    }
                    .accessibilityHidden(true)
                }
                .simultaneousGesture(
                    DragGesture(minimumDistance: 20)
                        .onChanged { g in
                            let x = g.translation.width
                            // Only a drag that is more across than down, and only the ways that are offered.
                            guard abs(x) > abs(g.translation.height) * 1.5 else { dx = 0; return }
                            dx = x > 0 ? (swipes.toEnd ? x : 0) : (swipes.toStart ? x : 0)
                        }
                        .onEnded { _ in
                            if dx >= Self.far { onTick() } else if dx <= -Self.far { onDelete() }
                            withAnimation(.spring(duration: 0.25)) { dx = 0 }
                        }
                )
                .accessibilityActions {
                    if swipes.toEnd { Button(tickWords, action: onTick) }
                    if swipes.toStart { Button(deleteWords, action: onDelete) }
                }
        }
    }
}

/// An item's When sheet (#1882): the quick picks (Tomorrow, Next week, No date, Stop repeating), then the day and the rhythm as
/// when adding. Closing it sends only what changed.
private struct ItemWhenSheet: View {
    let todo: Todo
    let model: ProjectModel
    @Environment(\.dismiss) private var dismiss
    @State private var due: String?
    @State private var repeat_: Repeat?

    init(todo: Todo, model: ProjectModel) {
        self.todo = todo
        self.model = model
        _due = State(initialValue: todo.due)
        _repeat_ = State(initialValue: todo.`repeat`)
    }

    var body: some View {
        VStack(spacing: 0) {
            let picks = ProjectTodo.shared.quickPicks(t: todo, now: ISODay.string(.now))
            if !picks.isEmpty {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack {
                        ForEach(picks, id: \.name) { q in
                            Button(ProjectTodo.shared.quickWords(q: q)) { dismiss(); Task { await model.quickEditTodo(todo.id, q) } }
                                .buttonStyle(.bordered).clipShape(.capsule).frame(minHeight: 44)
                        }
                    }
                    .padding(.horizontal)
                }
                .padding(.top)
            }
            WhenSheet(due: $due, repeat_: $repeat_)
        }
        .onDisappear {
            let day = due ?? ""
            if day == (todo.due ?? "") && repeat_ == todo.`repeat` { return }
            Task { await model.editTodo(todo.id, due: day, repeat: repeat_, stopRepeat: repeat_ == nil) }
        }
    }
}

/// The owner's own head: a person on a filled circle.
struct YouHead: View {
    let size: CGFloat
    var body: some View {
        Image(systemName: "person.fill").font(.system(size: size * 0.5)).foregroundStyle(.white)
            .frame(width: size, height: size).background(Color.secondary, in: .circle)
            .accessibilityLabel(tr("You"))
    }
}

/// Add a task: whom it is for, its text, when it is due and how it repeats, Add. "@Bot text" gives it to that bot.
private struct AddTodoRow: View {
    let full: Bool
    let forBots: [Bot]
    let adding: Bool
    let figure: FigureDef?
    let model: ProjectModel
    @State private var typed = ""
    @State private var who: Bot?
    @State private var due: String?
    @State private var repeat_: Repeat?
    /// The words the owner kept as text with ×: they are not read again.
    @State private var dropped = ""
    @State private var picking = false

    /// What adding gives (#1890, ProjectTodo.preview): the day and rhythm picked, else those read at the end of the words, the
    /// words read, and what Add says.
    private var preview: ProjectTodo.Preview {
        ProjectTodo.shared.preview(typed: typed, bots: forBots, who: who?.id, due: due, repeat: repeat_, dropped: dropped, now: ISODay.string(.now)) { TodoWords.date($0) }
    }

    var body: some View {
        let pv = preview
        HStack(spacing: 8) {
            if full {
                Menu {
                    Button(tr("You")) { who = nil }
                    ForEach(forBots, id: \.id) { b in Button(b.name) { who = b } }
                } label: {
                    if let who { ProjectHead(bot: who, figure: figure, size: 28) } else { YouHead(size: 28) }
                }
            }
            TextField(tr("Add a task"), text: $typed)
                .onChange(of: typed) { _, t in if t.count > 300 { typed = String(t.prefix(300)) } }
                .onSubmit(go)
                .disabled(adding)
            if full {
                Button(action: openWhen) {
                    if let w = TodoWords.when(pv.due, pv.repeat) { Text(w).font(.caption).lineLimit(1) } else { Image(systemName: "calendar") }
                }
                .accessibilityLabel(tr("Due"))
                // The words it understood stay text if the owner says so: a misread day would delay a bot's start.
                if !pv.read.isEmpty {
                    Button { dropped = pv.read } label: { Image(systemName: "xmark").foregroundStyle(.secondary).frame(minWidth: 44, minHeight: 44) }
                        .accessibilityLabel(TodoWords.keep(pv.read))
                }
            }
            // Says that adding sends the bot to work, or starts it on a day (ADR 190): "Send to Ada", "Add · starts Ada on Fri".
            Button(pv.addWords, action: go).lineLimit(1).disabled(typed.trimmingCharacters(in: .whitespaces).isEmpty || adding)
        }
        .sheet(isPresented: $picking) { WhenSheet(due: $due, repeat_: $repeat_).presentationDetents([.medium]) }
    }

    /// Opening When over typed words takes them over (ProjectTodo.takeOver): what was read becomes the pick and leaves the text.
    private func openWhen() {
        let t = ProjectTodo.shared.takeOver(typed: typed, bots: forBots, due: due, repeat: repeat_, dropped: dropped, now: ISODay.string(.now))
        typed = t.typed
        due = t.due
        repeat_ = t.repeat
        picking = true
    }

    private func go() {
        let text = typed
        Task {
            if await model.addTyped(text, who: who?.id, due: due, repeat: repeat_, dropped: dropped) { typed = ""; who = nil; due = nil; repeat_ = nil; dropped = "" }
        }
    }
}

/// When: a day (or none) and how it repeats; a weekly one on its weekdays, a custom one every N days (ProjectTodo).
private struct WhenSheet: View {
    @Binding var due: String?
    @Binding var repeat_: Repeat?

    var body: some View {
        Form {
            Section {
                Toggle(tr("Due"), isOn: Binding(get: { due != nil }, set: { due = $0 ? ISODay.string(.now) : nil }))
                if let d = due, let date = ISODay.date(d) {
                    DatePicker(tr("Due"), selection: Binding(get: { date }, set: { due = ISODay.string($0) }), displayedComponents: .date)
                }
            }
            Section {
                Picker(tr("Repeat"), selection: Binding(get: { repeat_?.every ?? "" }, set: { repeat_ = ProjectTodo.shared.rhythmToday(every: $0, due: due) })) {
                    ForEach(ProjectTodo.shared.RHYTHMS, id: \.self) { k in Text(Self.rhythmWord(k)).tag(k) }
                }
                .pickerStyle(.segmented)
                if let r = repeat_, r.every == "week" {
                    HStack {
                        ForEach([1, 2, 3, 4, 5, 6, 0] as [Int32], id: \.self) { d in
                            let on = (r.days ?? []).contains { $0.int32Value == d }
                            Button(TodoWords.weekday(d)) { repeat_ = ProjectTodo.shared.flipDay(r: r, day: d) }
                                .buttonStyle(.borderless).font(.caption)
                                .padding(.horizontal, 8).padding(.vertical, 6)
                                .background(on ? Color.primary : Color.secondary.opacity(0.15), in: .capsule)
                                .foregroundStyle(on ? Color(.systemBackground) : .primary)
                        }
                    }
                }
                if let r = repeat_, r.every == "days" {
                    Stepper(tr("Every {n} days", ["n": "\(r.n?.intValue ?? 2)"]), value: Binding(get: { Int(r.n?.intValue ?? 2) }, set: { repeat_ = ProjectTodo.shared.everyN(r: r, n: Int32($0)) }), in: 2...365)
                }
            }
        }
    }

    static func rhythmWord(_ k: String) -> String {
        switch k { case "day": tr("Daily"); case "week": tr("Weekly"); case "month": tr("Monthly"); case "days": tr("Custom"); default: tr("None") }
    }
}

/// The week's plan the Chief drafts (#673; Android's PlanCard): its items with their team and objective's colour; while
/// it waits, Approve, or Change, which asks the Chief for another.
private struct PlanCardView: View {
    let plan: WeekPlan
    let rows: [ProjectPlan.Row]
    let model: ProjectModel
    @State private var changing = false
    @State private var typed = ""
    @State private var busy = false

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(tr("This week")).font(.subheadline.weight(.semibold))
            ForEach(Array(rows.enumerated()), id: \.offset) { i, x in
                HStack(alignment: .top, spacing: 8) {
                    Text("\(i + 1).").font(.subheadline).foregroundStyle(.tertiary).frame(width: 22, alignment: .leading)
                    Text(x.text).font(.subheadline).foregroundStyle(plan.approved ? .secondary : .primary).frame(maxWidth: .infinity, alignment: .leading)
                    if let t = x.team {
                        Text(t.name).font(.caption).lineLimit(1).foregroundStyle(ContactRow.tint(t.color))
                            .padding(.horizontal, 8).padding(.vertical, 4).background(ContactRow.tint(t.color).opacity(0.16), in: .capsule)
                    }
                    if let c = x.color { Circle().fill(ContactRow.tint(c)).frame(width: 8, height: 8).padding(.top, 6) }
                }
            }
            if !plan.approved {
                if changing {
                    HStack {
                        TextField(tr("Change"), text: $typed, axis: .vertical).onChange(of: typed) { _, t in if t.count > 1000 { typed = String(t.prefix(1000)) } }
                        Button(tr("Send")) { send() }.disabled(typed.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || busy)
                    }
                } else {
                    HStack {
                        Spacer()
                        Button(tr("Change")) { changing = true }
                        Button(tr("Approve")) { busy = true; Task { await model.approvePlan(); busy = false } }.buttonStyle(.borderedProminent).disabled(busy)
                    }
                }
            }
        }
        .padding(12)
        .background(Color.secondary.opacity(0.1), in: .rect(cornerRadius: 12))
    }

    private func send() {
        busy = true
        let text = typed
        Task { if await model.changePlan(text) { typed = ""; changing = false }; busy = false }
    }
}

/// The owner's decisions (#694; Android's Decisions): the last five, newest first, the reason under each and its day,
/// Remove; Add a decision under them ("… because …" gives its reason).
private struct DecisionsView: View {
    let decisions: [Decision]
    let ongoing: Bool
    let model: ProjectModel
    @State private var typed = ""
    @State private var busy = false

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(tr("Decisions")).font(.subheadline.weight(.semibold)).padding(.top, 8)
            ForEach(decisions, id: \.id) { d in
                HStack(alignment: .top, spacing: 8) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(ProjectDecisions.shared.textOf(d: d, ongoing: ongoing)).font(.subheadline)
                        if let why = d.why, !why.isEmpty { Text(why).font(.caption).foregroundStyle(.secondary) }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    if let day = ProjectDecisions.shared.dayOf(d: d) { Text(TodoWords.day(day)).font(.caption.monospaced()).foregroundStyle(.tertiary) }
                    Button { Task { await model.deleteDecision(d.id) } } label: { Image(systemName: "xmark").foregroundStyle(.secondary) }
                        .accessibilityLabel(tr("Remove"))
                }
            }
            HStack {
                TextField(tr("Add a decision"), text: $typed).onChange(of: typed) { _, t in if t.count > 600 { typed = String(t.prefix(600)) } }
                    .onSubmit(add).disabled(busy)
                Button(tr("Add"), action: add).disabled(typed.trimmingCharacters(in: .whitespaces).isEmpty || busy)
            }
        }
    }

    private func add() {
        busy = true
        let text = typed
        Task { if await model.addDecision(text) { typed = "" }; busy = false }
    }
}
