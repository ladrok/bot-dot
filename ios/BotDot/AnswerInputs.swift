import SwiftUI
import UIKit
import BotdotShared

// The inputs and actions of answer views (#1628, ADR 265; iOS #2336), as Android's AnswerInputs.kt draws them. A form's
// Send and a button post one ordinary message of the owner's through the chat's own send, as a quick answer does; a view
// never approves, runs or changes anything. Inputs work only on the newest bot message of a chat that is whole; an older
// view is read-only and says "Sent: …" or "Not sent", read from the owner's next message. A room's views, and any a chat
// does not wire, are read-only. What the owner typed stays until it is sent. What each tap keeps, what a form sends and
// which message may be answered are the shared layer's (ViewForm, ViewInputs, ViewDrafts, ViewChats); Swift only draws.

typealias ViewRaw = Kotlinx_serialization_jsonJsonElement

/// One bot message as its views read it (Android's ViewReply): [newest] says it may be answered, [mine] are the owner's
/// messages after it, [send] posts the owner's message with its key. [bot] is the bot whose chat it is (nil in the Chief's
/// and a group's): of tiles of one title, a live number reads that bot's first.
struct ViewReply {
    let id: String
    let newest: Bool
    let mine: [String]
    let bot: String?
    let send: (String, String) async -> Bool

    /// The bot message [id] of a chat as [read] reads it.
    init(_ read: ViewChatRead, id: String, bot: String? = nil, send: @escaping (String, String) async -> Bool) {
        self.id = id
        newest = read.isNewest(id: id)
        mine = read.mine(id: id)
        self.bot = bot
        self.send = send
    }
}

/// The form of the view being drawn: what the owner set, whether its inputs are live, and how a button posts.
struct ViewFormContext {
    let viewKey: String
    let live: Bool
    let values: [String: ViewRaw]
    let set: (String, ViewRaw) -> Void
    let press: (String) -> Void
    /// A view of several quizzes and polls: a choice is only picked, and its one Send sends them all (ViewSendPlan.picking).
    var picking = false
}

extension EnvironmentValues {
    /// The bot message the views inside are in; nil where a view only shows (a room, a tile, a document).
    @Entry var viewReply: ViewReply? = nil
    /// The form of the view being drawn; nil outside one.
    @Entry var viewForm: ViewFormContext? = nil
    /// What the view being drawn sent, once it was sent: a poll or a quiz shows its choice by it.
    @Entry var viewSaid: String? = nil
}

extension View {
    /// The views inside are those of the bot message [reply] (nil: they only show).
    func viewReply(_ reply: ViewReply?) -> some View { environment(\.viewReply, reply) }
}

/// What views remember for as long as the app runs (Android's AnswerViewMemory): what was typed, what this phone posted
/// that its chat may not show yet (kept only until the chat shows it, so one the owner takes back opens its view again),
/// and the sends on their way.
@MainActor
@Observable
final class AnswerViewMemory {
    static let shared = AnswerViewMemory()
    let drafts = ViewDrafts()
    var pending: [String: String] = [:]
    var sending: Set<String> = []
}

// MARK: - inputs

/// A label over its control; a group of options reads it first, as a fieldset's legend.
private struct Labelled<Content: View>: View {
    let label: String
    var shown: String? = nil
    var group = false
    @ViewBuilder let content: Content

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(spacing: 8) {
                Text(label).font(.subheadline).foregroundStyle(.secondary)
                if let shown, !shown.isEmpty { Text(shown).font(.subheadline.weight(.semibold)) }
            }
            .accessibilityHidden(!group)
            .accessibilityAddTraits(group ? .isHeader : [])
            content
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// One input of a view, by its type, with its label for VoiceOver.
struct ViewInput: View {
    let n: ViewNode
    let path: String
    @Environment(\.viewForm) private var form

    private var label: String { n.text(name: "label") ?? "" }
    private var raw: ViewRaw? { form?.values[path] }
    private var on: Bool { form?.live == true }
    private func set(_ e: ViewRaw) { form?.set(path, e) }
    private var options: [String] { n.strings(name: "options") }

    var body: some View {
        let held = ViewForm.shared.start(n: n, raw: raw)
        Group {
            switch onEnum(of: held) {
            case .text(let t): textual(t.v)
            case .num(let v): numeric(v.v?.doubleValue)
            case .span(let s): ranged(s)
            case .picks(let p): multi(p.v)
            case .flag(let f): flagged(f.v)
            case .grade(let g): rating(Int(g.v))
            }
        }
        .disabled(!on)
    }

    @ViewBuilder
    private func textual(_ v: String) -> some View {
        switch n.type {
        case "text-input", "textarea":
            Labelled(label: label) {
                TextField(n.text(name: "placeholder") ?? "", text: Binding(get: { v }, set: { set(ViewInputs.shared.typed(n: n, v: $0)) }),
                          axis: n.type == "textarea" ? .vertical : .horizontal)
                    .lineLimit(n.type == "textarea" ? 3...8 : 1...1)
                    .textFieldStyle(.roundedBorder)
                    .accessibilityLabel(label)
            }
        case "select": ViewSelect(label: label, options: options, chosen: v, on: on) { set(ViewInputs.shared.text(v: $0, maxLength: 0)) }
        case "radio":
            Labelled(label: label, group: true) {
                VStack(alignment: .leading, spacing: 0) {
                    ForEach(options, id: \.self) { o in
                        Choice(text: o, on: o == v, radio: true, enabled: on) { set(ViewInputs.shared.text(v: o, maxLength: 0)) }
                    }
                }
            }
        case "segmented":
            Labelled(label: label, group: true) {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 4) {
                        ForEach(options, id: \.self) { o in
                            Button { set(ViewInputs.shared.text(v: o, maxLength: 0)) } label: {
                                Text(o).font(.subheadline).lineLimit(1).padding(.horizontal, 16).frame(minHeight: 44)
                                    .foregroundStyle(o == v ? Color(uiColor: .systemBackground) : on ? .primary : .secondary)
                                    .background(o == v ? Color.primary : Color.secondary.opacity(0.12), in: Capsule())
                            }
                            .buttonStyle(.plain)
                            .accessibilityAddTraits(o == v ? [.isSelected] : [])
                        }
                    }
                }
            }
        case "date": ViewDate(label: label, chosen: v, min: n.text(name: "min"), max: n.text(name: "max"), on: on) { set(ViewInputs.shared.text(v: $0, maxLength: 0)) }
        case "time": ViewTime(label: label, chosen: v, on: on) { set(ViewInputs.shared.text(v: $0, maxLength: 0)) }
        default: EmptyView()
        }
    }

    @ViewBuilder
    private func numeric(_ v: Double?) -> some View {
        if n.type == "slider" {
            let (lo, hi) = ends
            let step = ViewInputs.shared.step(n: n)?.doubleValue
            let shown = ViewForm.shared.valueOf(n: n, raw: raw)
            Labelled(label: label, shown: shown) {
                Slider(value: Binding(get: { v ?? lo }, set: { set(ViewInputs.shared.number(v: snap($0, lo, hi, step))) }), in: lo...hi)
                    .accessibilityLabel(label)
                    .accessibilityValue(shown)
            }
        } else { // a number box: what is typed stays as typed ("1." on the way to "1.5"); the form reads it as a number
            Labelled(label: label) {
                HStack(spacing: 8) {
                    TextField(n.text(name: "placeholder") ?? "", text: Binding(get: { ViewInputs.shared.numberBox(n: n, raw: raw) }, set: { set(ViewInputs.shared.numberTyped(v: $0)) }))
                        .keyboardType(.decimalPad)
                        .textFieldStyle(.roundedBorder)
                        .frame(maxWidth: 240)
                        .accessibilityLabel(label)
                    if let unit = n.text(name: "unit"), !unit.isEmpty { Text(unit).font(.subheadline).foregroundStyle(.secondary) }
                }
            }
        }
    }

    private func ranged(_ span: HeldSpan) -> some View {
        let (lo, hi) = ends
        let step = ViewInputs.shared.step(n: n)?.doubleValue
        return Labelled(label: label, shown: ViewForm.shared.valueOf(n: n, raw: raw)) {
            Slider(value: Binding(get: { span.low }, set: { set(ViewInputs.shared.spanFrom(span: span, low: snap($0, lo, hi, step))) }), in: lo...hi)
                .accessibilityLabel(tr("{label}, from", ["label": label]))
                .accessibilityValue(AnswerViewTextKt.viewNumber(d: span.low))
            Slider(value: Binding(get: { span.high }, set: { set(ViewInputs.shared.spanTo(span: span, high: snap($0, lo, hi, step))) }), in: lo...hi)
                .accessibilityLabel(tr("{label}, to", ["label": label]))
                .accessibilityValue(AnswerViewTextKt.viewNumber(d: span.high))
        }
    }

    private func multi(_ picked: [String]) -> some View {
        Labelled(label: label, group: true) {
            VStack(alignment: .leading, spacing: 0) {
                ForEach(options, id: \.self) { o in
                    let ticked = picked.contains(o)
                    Choice(text: o, on: ticked, radio: false, enabled: on) { set(ViewInputs.shared.toggled(n: n, picked: picked, option: o, on: !ticked)) }
                }
            }
        }
    }

    @ViewBuilder
    private func flagged(_ flag: Bool) -> some View {
        if n.type == "toggle" {
            Toggle(label, isOn: Binding(get: { flag }, set: { set(ViewInputs.shared.flag(v: $0)) }))
                .frame(minHeight: 44)
        } else {
            Choice(text: label, on: flag, radio: false, enabled: on) { set(ViewInputs.shared.flag(v: !flag)) }
        }
    }

    private func rating(_ grade: Int) -> some View {
        let max = Int(ViewForm.shared.stars(n: n))
        return Labelled(label: label, group: true) {
            HStack(spacing: 0) {
                ForEach(1...max, id: \.self) { i in
                    Button { set(ViewInputs.shared.grade(v: Int32(i))) } label: {
                        Image(systemName: i <= grade ? "star.fill" : "star")
                            .font(.title3)
                            .foregroundStyle(i <= grade && on ? Color.orange : Color.secondary)
                            .frame(width: 44, height: 44)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(tr("{n} of {max}", ["n": "\(i)", "max": "\(max)"]))
                    .accessibilityAddTraits(i == grade ? [.isSelected] : [])
                }
            }
        }
    }

    /// The slider's ends (ViewForm.ends: the bot's, else 0 and 100).
    private var ends: (Double, Double) {
        let e = ViewForm.shared.ends(n: n)
        return (e.first!.doubleValue, e.second!.doubleValue)
    }

    /// The slider's value moved to its step and kept between the ends (ViewInputs.snap).
    private func snap(_ v: Double, _ lo: Double, _ hi: Double, _ step: Double?) -> Double {
        ViewInputs.shared.snap(v: v, lo: lo, hi: hi, step: step.map { KotlinDouble(value: $0) })
    }
}

/// A row with a tick or a round mark and its words: an option of a radio group or a multi-select, or a checkbox.
private struct Choice: View {
    let text: String
    let on: Bool
    let radio: Bool
    let enabled: Bool
    let tap: () -> Void

    var body: some View {
        Button(action: tap) {
            HStack(spacing: 10) {
                Image(systemName: radio ? (on ? "largecircle.fill.circle" : "circle") : (on ? "checkmark.square.fill" : "square"))
                    .foregroundStyle(on && enabled ? Color.accentColor : .secondary)
                Text(text).foregroundStyle(enabled ? .primary : .secondary)
                Spacer(minLength: 0)
            }
            .frame(minHeight: 44)
            .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(on ? [.isSelected] : [])
    }
}

/// A list that drops down: the option picked, or "Choose".
private struct ViewSelect: View {
    let label: String
    let options: [String]
    let chosen: String
    let on: Bool
    let pick: (String) -> Void

    var body: some View {
        Labelled(label: label) {
            Menu {
                Button(tr("Choose")) { pick("") }
                ForEach(options, id: \.self) { o in Button(o) { pick(o) } }
            } label: {
                HStack {
                    Text(chosen.isEmpty ? tr("Choose") : chosen).foregroundStyle(!on || chosen.isEmpty ? .secondary : .primary)
                    Spacer()
                    Image(systemName: "chevron.up.chevron.down").font(.caption).foregroundStyle(.secondary)
                }
                .padding(.horizontal, 12).frame(minHeight: 44)
                .background(.quaternary.opacity(0.5), in: .rect(cornerRadius: 8))
            }
            .accessibilityLabel(label)
            .accessibilityValue(chosen.isEmpty ? tr("Choose") : chosen)
        }
    }
}

/// A box that shows what was picked, or "Choose", and opens a picker.
private struct PickerBox: View {
    let label: String
    let chosen: String
    let on: Bool
    let open: () -> Void

    var body: some View {
        Labelled(label: label) {
            Button(action: open) {
                Text(chosen.isEmpty ? tr("Choose") : chosen)
                    .foregroundStyle(!on || chosen.isEmpty ? .secondary : .primary)
                    .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                    .padding(.horizontal, 12)
                    .background(.quaternary.opacity(0.5), in: .rect(cornerRadius: 8))
            }
            .buttonStyle(.plain)
            .accessibilityLabel(label)
            .accessibilityValue(chosen.isEmpty ? tr("Choose") : chosen)
        }
    }
}

/// A day: the one picked (YYYY-MM-DD) or "Choose", and the phone's own date picker, kept between `min` and `max`.
private struct ViewDate: View {
    let label: String
    let chosen: String
    let min: String?
    let max: String?
    let on: Bool
    let pick: (String) -> Void
    @State private var picking = false
    @State private var day = Date()

    var body: some View {
        PickerBox(label: label, chosen: chosen, on: on) {
            day = ISODay.date(chosen) ?? Date()
            picking = true
        }
        .sheet(isPresented: $picking) {
            NavigationStack {
                DatePicker(label, selection: $day, in: range, displayedComponents: .date)
                    .datePickerStyle(.graphical)
                    .padding()
                    .toolbar {
                        ToolbarItem(placement: .cancellationAction) { Button(tr("Cancel")) { picking = false } }
                        ToolbarItem(placement: .confirmationAction) { Button(tr("Save")) { pick(ISODay.string(day)); picking = false } }
                    }
            }
            .presentationDetents([.medium, .large])
        }
    }

    private var range: ClosedRange<Date> {
        (min.flatMap(ISODay.date) ?? .distantPast)...(max.flatMap(ISODay.date) ?? .distantFuture)
    }
}

/// A time of day: the one picked (HH:MM) or "Choose", and the phone's own time picker.
private struct ViewTime: View {
    let label: String
    let chosen: String
    let on: Bool
    let pick: (String) -> Void
    @State private var picking = false
    @State private var time = Date()

    private static let formatter: DateFormatter = {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.calendar = Calendar(identifier: .gregorian)
        f.dateFormat = "HH:mm"
        return f
    }()

    var body: some View {
        PickerBox(label: label, chosen: chosen, on: on) {
            time = Self.formatter.date(from: chosen) ?? Self.formatter.date(from: "12:00") ?? Date()
            picking = true
        }
        .sheet(isPresented: $picking) {
            NavigationStack {
                DatePicker(label, selection: $time, displayedComponents: .hourAndMinute)
                    .datePickerStyle(.wheel)
                    .labelsHidden()
                    .environment(\.locale, Locale(identifier: "en_GB")) // 24 hours, as the time is written
                    .padding()
                    .toolbar {
                        ToolbarItem(placement: .cancellationAction) { Button(tr("Cancel")) { picking = false } }
                        ToolbarItem(placement: .confirmationAction) { Button(tr("Save")) { pick(Self.formatter.string(from: time)); picking = false } }
                    }
            }
            .presentationDetents([.medium])
        }
    }
}

// MARK: - actions

/// A button: it posts its `send` text (or its label) as the owner's message, and does nothing else. What it posts, when that
/// is more than its label, is written under the label: the owner sees exactly what is sent, and VoiceOver reads it too.
struct ViewButton: View {
    let n: ViewNode
    @Environment(\.viewForm) private var form

    var body: some View {
        let label = n.text(name: "label") ?? ""
        let say = ViewForm.shared.press(n: n)
        let shown = ViewForm.shared.shows(n: n)
        let tone = n.text(name: "tone")
        let on = form?.live == true
        let face = VStack(spacing: 2) {
            Text(label)
            if !shown.isEmpty { Text(tr("Sends: {text}", ["text": shown])).font(.caption) }
        }
        .frame(minHeight: 32)
        Group {
            if tone == "accent" {
                Button { form?.press(say) } label: { face }.buttonStyle(.borderedProminent)
            } else if tone == nil || tone == "neutral" {
                Button { form?.press(say) } label: { face }.buttonStyle(.bordered)
            } else {
                Button { form?.press(say) } label: { face }.buttonStyle(.bordered).tint(ViewTone(tone).accent)
            }
        }
        .disabled(!on)
    }
}

/// A link: it opens an https address in the browser, and works in an older view too.
struct ViewLink: View {
    let n: ViewNode

    var body: some View {
        let label = n.text(name: "label") ?? ""
        if let url = ViewInputs.shared.linkUrl(n: n), let u = URL(string: url) {
            // The system's openURL: a chat's own handler opens files, and an https address is no file of a bot's.
            Button { UIApplication.shared.open(u) } label: {
                HStack(spacing: 6) {
                    Text(label)
                    Image(systemName: "arrow.up.forward.square").font(.caption)
                }
                .frame(minHeight: 32)
            }
            .buttonStyle(.bordered)
            .accessibilityLabel(tr("{label}, opens in the browser", ["label": label]))
        }
    }
}

/// Copy: its text goes to the clipboard on the owner's tap, and nothing is sent. It works in an older view too.
struct ViewCopy: View {
    let n: ViewNode
    @State private var done = false

    var body: some View {
        Button {
            UIPasteboard.general.string = n.text(name: "text") ?? ""
            done = true
        } label: {
            Text(done ? tr("Copied") : (n.text(name: "label") ?? "")).frame(minHeight: 32)
        }
        .buttonStyle(.bordered)
        .task(id: done) {
            guard done else { return }
            try? await Task.sleep(for: .milliseconds(1500))
            done = false
        }
    }
}

/// Buttons side by side, onto the next line where they don't fit.
struct ViewButtons: View {
    let n: ViewNode
    let alt: String
    let path: String

    var body: some View {
        WrapLayout(spacing: 8) { ViewBlock.children(n, alt: alt, path: path) }
            .accessibilityElement(children: .contain)
            .accessibilityLabel(n.text(name: "label") ?? "")
    }
}
