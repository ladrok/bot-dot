import SwiftUI
import BotdotShared

// The long tail of the answer views (#1629; iOS #2337), as Android's AnswerTail.kt draws it: tree, calendar, kanban,
// heatmap, alert, empty state, countdown, poll and quiz. What each reads and counts is the shared ViewTail's (outline,
// month, agenda, shade, moment, countdown, verdict, choice); Swift only draws (ADR 242). A bot names a tone, never a
// colour. A poll's and a quiz's choices are buttons that post their own words, and nothing here runs, approves or changes
// anything. A countdown counts on the phone only, in the phone's own time zone.

/// Dates in the account's language (Android's I18n.locale), on the Gregorian calendar; [pattern] when given.
private func dayFormatter(_ pattern: String? = nil) -> DateFormatter {
    let f = DateFormatter()
    f.locale = Locale(identifier: I18n.shared.language)
    f.calendar = Calendar(identifier: .gregorian)
    f.timeZone = TimeZone.autoupdatingCurrent
    if let pattern { f.dateFormat = pattern }
    return f
}

// MARK: - tree

/// An outline: items in order, each as deep as the shared rule allows, with its note under it.
struct ViewTree: View {
    let n: ViewNode

    var body: some View {
        let rows = ViewTail.shared.tree(n: n)
        VStack(alignment: .leading, spacing: 4) {
            if let title = n.text(name: "title") { ViewTitle(text: title, font: .body.weight(.semibold)) }
            ForEach(Array(rows.enumerated()), id: \.offset) { _, row in
                let item = row.item
                let depth = Int(row.depth)
                let tone = ViewTone(item.text(name: "tone"))
                HStack(alignment: .top, spacing: 8) {
                    Circle().fill(tone.neutral ? Color.secondary : tone.accent).frame(width: 6, height: 6).padding(.top, 7)
                    VStack(alignment: .leading, spacing: 4) {
                        Text(item.text(name: "text") ?? "").font(.subheadline).foregroundStyle(tone.words())
                        if let note = item.text(name: "note") { Text(note).font(.caption).foregroundStyle(.secondary) }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
                .padding(.leading, CGFloat(depth * 16))
                .accessibilityElement(children: .combine)
                .accessibilityValue(tr("Level {n}", ["n": "\(depth + 1)"]))
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

// MARK: - calendar

/// One month as a grid (weeks start on Monday) with a mark on each day that has an event, and the events under it in date order.
struct ViewCalendar: View {
    let n: ViewNode

    var body: some View {
        let month = ViewTail.shared.month(text: n.text(name: "month"))
        let events = ViewTail.shared.events(n: n)
        VStack(alignment: .leading, spacing: 8) {
            if let title = n.text(name: "title") { ViewTitle(text: title, font: .body.weight(.semibold)) }
            if let month { MonthGrid(month: month, events: events) }
            if !events.isEmpty {
                VStack(alignment: .leading, spacing: 4) {
                    ForEach(Array(events.enumerated()), id: \.offset) { _, e in
                        let tone = ViewTone(e.text(name: "tone"))
                        HStack(alignment: .firstTextBaseline, spacing: 12) {
                            Text(Self.shown(e.text(name: "date") ?? "")).font(.subheadline).foregroundStyle(.secondary).frame(width: 64, alignment: .leading)
                            Text(e.text(name: "title") ?? "").font(.subheadline).foregroundStyle(tone.words())
                                .frame(maxWidth: .infinity, alignment: .leading)
                        }
                        .accessibilityElement(children: .combine)
                    }
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    /// An event's day in the language's short pattern ("26 Nov"); a date that is no real day as it was written.
    private static func shown(_ date: String) -> String {
        guard ViewTail.shared.realDay(text: date), let day = ISODay.date(date) else { return date }
        return dayFormatter(I18n.shared.shortDay).string(from: day)
    }
}

private struct MonthGrid: View {
    let month: ViewMonth
    let events: [ViewItem]

    var body: some View {
        let f = dayFormatter()
        let names = f.standaloneMonthSymbols ?? []
        let m = Int(month.month)
        let weekdays = f.shortStandaloneWeekdaySymbols.map { Array($0.dropFirst()) + $0.prefix(1) } ?? [] // Monday first
        let cells: [Int?] = Array(repeating: nil, count: Int(month.start)) + Array(1...Int(month.days)).map(Optional.some)
        let padded = cells + Array(repeating: nil, count: (7 - cells.count % 7) % 7)
        VStack(spacing: 0) {
            Text(verbatim: "\(m >= 1 && m <= names.count ? names[m - 1] : "") \(String(month.year))")
                .font(.subheadline).foregroundStyle(.secondary)
                .frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityAddTraits(.isHeader)
                .padding(.bottom, 8)
            HStack(spacing: 0) {
                ForEach(Array(weekdays.enumerated()), id: \.offset) { _, d in
                    Text(d).font(.caption).foregroundStyle(.tertiary).lineLimit(1).frame(maxWidth: .infinity)
                }
            }
            .accessibilityHidden(true)
            ForEach(0..<(padded.count / 7), id: \.self) { w in
                HStack(spacing: 0) {
                    ForEach(0..<7, id: \.self) { d in
                        if let day = padded[w * 7 + d] {
                            DayCell(day: day, here: events.filter { $0.text(name: "date") == ViewTail.shared.dayOf(month: month, day: Int32(day)) })
                        } else {
                            Color.clear.frame(maxWidth: .infinity, minHeight: 40).accessibilityHidden(true)
                        }
                    }
                }
            }
        }
    }
}

private struct DayCell: View {
    let day: Int
    let here: [ViewItem]

    var body: some View {
        let tone = ViewTone(here.first?.text(name: "tone"))
        let marked = !here.isEmpty
        ZStack(alignment: .bottom) {
            Text("\(day)").font(.subheadline.weight(marked ? .semibold : .regular))
                .foregroundStyle(marked ? tone.words() : .secondary)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            if marked { Circle().fill(tone.neutral ? Color.secondary : tone.accent).frame(width: 4, height: 4).padding(.bottom, 3) }
        }
        .frame(maxWidth: .infinity, minHeight: 40)
        .background(marked ? tone.soft : .clear, in: .rect(cornerRadius: 6))
        .padding(2)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(marked ? "\(day): " + here.map { $0.text(name: "title") ?? "" }.joined(separator: ", ") : "\(day)")
    }
}

// MARK: - kanban

/// Columns of cards, side by side where there is room and sideways to scroll on a phone; it only shows them.
struct ViewKanban: View {
    let n: ViewNode
    @State private var width: CGFloat = 0

    var body: some View {
        let columns = ViewTail.shared.columns(n: n)
        VStack(alignment: .leading, spacing: 8) {
            if let title = n.text(name: "title") { ViewTitle(text: title, font: .body.weight(.semibold)) }
            Group {
                if width >= 480 { // as Android: side by side where there is room
                    HStack(alignment: .top, spacing: 8) {
                        ForEach(Array(columns.enumerated()), id: \.offset) { _, c in KanbanColumn(col: c).frame(maxWidth: .infinity, alignment: .top) }
                    }
                } else {
                    ScrollView(.horizontal) {
                        HStack(alignment: .top, spacing: 8) {
                            ForEach(Array(columns.enumerated()), id: \.offset) { _, c in KanbanColumn(col: c).frame(width: 220, alignment: .top) }
                        }
                    }
                    .scrollEdgeEffectHidden(true, for: .all) // the column titles stay sharp at the edges
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .onGeometryChange(for: CGFloat.self, of: \.size.width) { width = $0 }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

private struct KanbanColumn: View {
    let col: ViewColumn

    var body: some View {
        let cards = col.cards
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 4) {
                Text(col.title).font(.subheadline.weight(.semibold))
                Text("\(cards.count)").font(.caption).foregroundStyle(.tertiary)
            }
            .accessibilityElement(children: .combine)
            .accessibilityAddTraits(.isHeader)
            ForEach(Array(cards.enumerated()), id: \.offset) { _, card in
                let tone = ViewTone(card.text(name: "tone"))
                VStack(alignment: .leading, spacing: 4) {
                    Text(card.text(name: "title") ?? "").font(.subheadline.weight(.semibold)).foregroundStyle(tone.words())
                    if let text = card.text(name: "text") { Text(text).font(.caption).foregroundStyle(.secondary) }
                }
                .padding(8)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(tone.neutral ? AnyShapeStyle(.background) : AnyShapeStyle(tone.soft), in: .rect(cornerRadius: 8))
                .overlay { if tone.neutral { RoundedRectangle(cornerRadius: 8).strokeBorder(Color.secondary.opacity(0.25)) } }
                .accessibilityElement(children: .combine)
            }
        }
        .padding(8)
        .background(.quaternary.opacity(0.5), in: .rect(cornerRadius: 12))
    }
}

// MARK: - heatmap

/// A grid of numbers, each cell shaded by its place between the smallest and the biggest and showing its number (shade is
/// never the only way to read it). Drawn in ViewChart, with its Data toggle.
struct HeatmapGrid: View {
    let n: ViewNode

    var body: some View {
        let rows = n.strings(name: "rows")
        let columns = n.strings(name: "columns")
        let heat = ViewTail.shared.heatGrid(n: n)
        ScrollView(.horizontal) {
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 2) {
                    Color.clear.frame(width: 72, height: 1)
                    ForEach(Array(columns.enumerated()), id: \.offset) { _, c in
                        Text(c).font(.caption).foregroundStyle(.secondary).lineLimit(1).frame(width: 48)
                    }
                }
                ForEach(Array(rows.enumerated()), id: \.offset) { i, r in
                    HStack(spacing: 2) {
                        Text(r).font(.caption).foregroundStyle(.secondary).lineLimit(1).frame(width: 72, alignment: .leading)
                        ForEach(0..<columns.count, id: \.self) { j in
                            HeatCell(value: Self.at(heat.values, i, j), shade: Self.at(heat.shades, i, j))
                        }
                    }
                }
            }
        }
    }

    private static func at(_ grid: [[KotlinDouble]], _ i: Int, _ j: Int) -> Double {
        i < grid.count && j < grid[i].count ? grid[i][j].doubleValue : .nan
    }
}

private struct HeatCell: View {
    let value: Double
    let shade: Double

    var body: some View {
        if value.isNaN || shade.isNaN {
            RoundedRectangle(cornerRadius: 6).fill(.quaternary.opacity(0.5)).frame(width: 48, height: 32)
        } else {
            Text(AnswerViewTextKt.viewNumber(d: value)).font(.caption).lineLimit(1)
                .foregroundStyle(shade > 0.55 ? Color.white : Color.primary)
                .frame(width: 48, height: 32)
                .background(Color.accentColor.opacity(0.12 + 0.78 * shade), in: .rect(cornerRadius: 6))
        }
    }
}

// MARK: - alert and empty state

/// A short bar with an icon and a word for its tone, so that it is not colour alone.
struct ViewAlert: View {
    let n: ViewNode

    var body: some View {
        let name = ViewTail.shared.alertTone(tone: n.text(name: "tone"))
        let tone = ViewTone(name)
        let word = switch name { case "good": tr("Done"); case "warn": tr("Warning"); case "bad": tr("Problem"); default: tr("Note") }
        let icon = switch name { case "good": "checkmark.circle"; case "warn": "exclamationmark.triangle"; case "bad": "exclamationmark.circle"; default: "info.circle" }
        HStack(alignment: .top, spacing: 12) {
            Image(systemName: icon).foregroundStyle(tone.words(.secondary))
            VStack(alignment: .leading, spacing: 4) {
                Text(word).font(.caption.weight(.semibold)).foregroundStyle(tone.words(.secondary))
                if let title = n.text(name: "title") { Text(title).font(.subheadline.weight(.semibold)).foregroundStyle(tone.words()) }
                Text(n.text(name: "text") ?? "").font(.subheadline)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(12)
        .background(tone.soft, in: .rect(cornerRadius: 12))
        .accessibilityElement(children: .combine)
    }
}

/// A quiet note for when there is nothing to show yet, with at most two buttons or links for what to do next.
struct ViewEmptyState: View {
    let n: ViewNode
    let alt: String
    let path: String

    var body: some View {
        VStack(spacing: 8) {
            ViewTitle(text: n.text(name: "title") ?? "", font: .body.weight(.semibold)).multilineTextAlignment(.center)
            if let text = n.text(name: "text") { Text(text).font(.subheadline).foregroundStyle(.secondary).multilineTextAlignment(.center) }
            if !(n.children ?? []).isEmpty { VStack(spacing: 8) { ViewBlock.children(n, alt: alt, path: path) } }
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 12)
    }
}

// MARK: - countdown

/// The time left to a moment, counted here on the phone and nowhere else; each second when it is under an hour away, else
/// each quarter minute. A moment with no zone is in the phone's own (TimeZone.current, its summer time of that day included).
struct CountdownView: View {
    let n: ViewNode
    @State private var now = Date()

    private static func left(_ to: String, _ now: Date) -> BotdotShared.ViewCountdown? {
        ViewTail.shared.countdown(to: to, now: Int64(now.timeIntervalSince1970 * 1000), offset: nil, offsetAt: { at in
            KotlinInt(int: Int32(TimeZone.current.secondsFromGMT(for: Date(timeIntervalSince1970: Double(at.int64Value) / 1000)) / 60))
        })
    }

    var body: some View {
        let to = n.text(name: "to") ?? ""
        let label = n.text(name: "label") ?? ""
        let tone = ViewTone(n.text(name: "tone"))
        let left = Self.left(to, now)
        let shown = left == nil ? to : left!.over ? tr("Time is up") : left!.shows
        VStack(alignment: .leading, spacing: 4) {
            Text(label).font(.caption).foregroundStyle(.secondary)
            Text(shown).font(.title2.weight(.semibold)).monospacedDigit().foregroundStyle(tone.words())
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(label): \(shown)")
        .task(id: to) {
            while !Task.isCancelled {
                now = Date()
                guard let l = Self.left(to, now), !l.over else { break }
                try? await Task.sleep(for: .milliseconds(l.ms < 3_600_000 ? 1000 : 15_000))
            }
        }
    }
}

// MARK: - poll and quiz

/// A question with a button for each choice; a choice posts its own words, and a quiz says after the send whether it was
/// right. In a view of several questions a choice is only picked, and the view's one Send sends them all.
struct ViewPoll: View {
    let n: ViewNode
    let path: String
    @Environment(\.viewForm) private var form
    @Environment(\.viewSaid) private var sent

    var body: some View {
        let question = n.text(name: "question") ?? ""
        let options = n.strings(name: "options")
        let picking = form?.picking == true
        // In a view of several picks, what was sent is a line for each question: this one's is the rest of its own line.
        let said = picking && sent != nil ? ViewForm.shared.pickOf(sent: sent, question: question, options: options) : sent
        let picked = picking && said == nil ? (form?.values[path] as? Kotlinx_serialization_jsonJsonPrimitive)?.content : nil
        let answer = n.num("answer").flatMap { $0.isFinite && abs($0) < 1e6 ? KotlinInt(int: Int32($0)) : nil }
        let verdict = n.type == "quiz" && said != nil ? ViewTail.shared.verdict(options: options, answer: answer, explain: n.text(name: "explain"), said: said!) : nil
        let right = verdict?.first?.boolValue == true
        let words = verdict?.second as String?
        let on = form?.live == true
        VStack(alignment: .leading, spacing: 8) {
            ViewTitle(text: question, font: .body.weight(.semibold))
            ForEach(Array(options.enumerated()), id: \.offset) { i, o in
                let went = said == o || picked == o
                let good = verdict != nil && (right && went || !right && answer?.intValue == i)
                let bad = verdict != nil && !right && went
                if good || bad {
                    let tone = ViewTone(good ? "good" : "bad")
                    Label(o, systemImage: good ? "checkmark.circle" : "exclamationmark.circle")
                        .frame(maxWidth: .infinity, minHeight: 44)
                        .foregroundStyle(tone.text)
                        .background(tone.soft, in: .rect(cornerRadius: 10))
                        .accessibilityAddTraits(went ? .isSelected : [])
                } else {
                    Button {
                        if picking { form?.set(path, ViewInputs.shared.text(v: o, maxLength: 0)) } else { form?.press(ViewTail.shared.choice(option: o)) }
                    } label: {
                        HStack(spacing: 8) {
                            if went { Image(systemName: "checkmark.circle") }
                            Text(o)
                        }
                        .frame(maxWidth: .infinity, minHeight: 32)
                    }
                    .buttonStyle(.bordered)
                    .disabled(!on)
                    .accessibilityAddTraits(went ? .isSelected : [])
                }
            }
            if let words { Text(words).font(.subheadline).foregroundStyle(ViewTone(right ? "good" : "bad").text) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .contain)
        .accessibilityLabel(question)
        // Whether it was right is said to VoiceOver when it changes, as Android's polite live region.
        .onChange(of: words) { _, w in if let w { AccessibilityNotification.Announcement(w).post() } }
    }
}
