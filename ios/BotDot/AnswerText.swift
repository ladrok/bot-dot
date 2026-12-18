import SwiftUI
import BotdotShared

// The words of an answer view (Android's AnswerViewUi.kt, "text"): heading, text, list, quote, code, badge, status,
// key-value, steps, hero, timeline, comparison, checklist and callout. Every word a bot wrote is drawn as plain text.

struct ViewText: View {
    let n: ViewNode

    var body: some View {
        switch n.type {
        case "heading":
            let level = Int(n.num("level") ?? 2)
            ViewTitle(text: n.text(name: "text") ?? "", font: level == 1 ? .title3.weight(.semibold) : level == 2 ? .body.weight(.semibold) : .subheadline.weight(.semibold))
        case "text":
            Text(n.text(name: "text") ?? "").foregroundStyle(ViewTone(n.text(name: "tone")).words())
        case "list": ViewListView(n: n)
        case "quote":
            VStack(alignment: .leading, spacing: 4) {
                Text(n.text(name: "text") ?? "").foregroundStyle(.secondary)
                if let by = n.text(name: "by") { Text(by).font(.caption).foregroundStyle(.tertiary) }
            }
            .padding(.leading, 12)
        case "code":
            let code = Text(n.text(name: "text") ?? "").font(.caption.monospaced()).padding(12)
            ViewThatFits(in: .horizontal) { code.fixedSize(); ScrollView(.horizontal) { code } }
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(.quaternary, in: .rect(cornerRadius: 8))
        case "badge": TonePill(text: n.text(name: "text") ?? "", tone: n.text(name: "tone"), dot: false)
        case "status": TonePill(text: n.text(name: "text") ?? "", tone: n.text(name: "tone"), dot: true)
        case "key-value": ViewKeyValue(n: n)
        case "steps": ViewSteps(n: n)
        case "hero": ViewHero(n: n)
        case "timeline": ViewTimeline(n: n)
        case "comparison": ViewComparison(n: n)
        case "checklist": ViewChecklist(n: n)
        case "callout": ViewCallout(n: n)
        default: EmptyView()
        }
    }
}

private struct ViewListView: View {
    let n: ViewNode

    var body: some View {
        let ordered = n.flagged("ordered")
        VStack(alignment: .leading, spacing: 4) {
            ForEach(Array(n.strings(name: "items").enumerated()), id: \.offset) { i, item in
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    Text(ordered ? "\(i + 1)." : "•").foregroundStyle(.secondary).monospacedDigit()
                    Text(item)
                }
            }
        }
    }
}

/// A pill: a tone's word on its soft background; a status has a dot before it, so it isn't colour alone.
struct TonePill: View {
    let text: String
    let tone: String?
    let dot: Bool

    var body: some View {
        let c = ViewTone(tone)
        HStack(spacing: 6) {
            if dot { Circle().fill(c.accent).frame(width: 6, height: 6) }
            Text(text).font(.caption).foregroundStyle(c.words()).lineLimit(1)
        }
        .padding(.horizontal, 12).padding(.vertical, 4)
        .background(c.soft, in: .capsule)
    }
}

private struct ViewKeyValue: View {
    let n: ViewNode

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if let title = n.text(name: "title") { ViewTitle(text: title) }
            ForEach(Array(ViewDraw.shared.items(n: n, name: "items").enumerated()), id: \.offset) { _, item in
                KeyValueLayout {
                    Text(item.text(name: "key") ?? "").foregroundStyle(.secondary).frame(maxWidth: .infinity, alignment: .leading)
                    Text(item.text(name: "value") ?? "").frame(maxWidth: .infinity, alignment: .leading)
                }
                .font(.subheadline)
                .accessibilityElement(children: .combine)
            }
        }
    }
}

private struct ViewSteps: View {
    let n: ViewNode

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            ForEach(Array(ViewDraw.shared.items(n: n, name: "items").enumerated()), id: \.offset) { i, step in
                let state = step.text(name: "state") ?? "todo"
                HStack(alignment: .top, spacing: 12) {
                    switch state {
                    case "done": Image(systemName: "checkmark.circle").foregroundStyle(.green).frame(width: 20, height: 20)
                    case "current":
                        Text("\(i + 1)").font(.caption.weight(.semibold)).foregroundStyle(Color(.systemBackground))
                            .frame(width: 20, height: 20).background(Color.accentColor, in: .circle)
                    default: Image(systemName: "circle").foregroundStyle(.tertiary).frame(width: 20, height: 20)
                    }
                    VStack(alignment: .leading, spacing: 4) {
                        Text(step.text(name: "title") ?? "").font(.subheadline.weight(.semibold)).foregroundStyle(state == "todo" ? .secondary : .primary)
                        if let text = step.text(name: "text") { Text(text).font(.subheadline).foregroundStyle(.secondary) }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
                .accessibilityElement(children: .combine)
                .accessibilityValue(ViewDraw.shared.stepState(state: state))
            }
        }
    }
}

private struct ViewHero: View {
    let n: ViewNode

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if let eyebrow = n.text(name: "eyebrow") { Text(eyebrow).font(.caption).foregroundStyle(.secondary) }
            ViewTitle(text: n.text(name: "title") ?? "", font: .title2.weight(.semibold))
            if let lead = n.text(name: "lead") { Text(lead).foregroundStyle(.secondary) }
            let tags = n.strings(name: "tags")
            if !tags.isEmpty {
                WrapLayout(spacing: 8) { ForEach(tags, id: \.self) { TonePill(text: $0, tone: nil, dot: false) } }
            }
        }
    }
}

private struct ViewTimeline: View {
    let n: ViewNode

    var body: some View {
        let items = ViewDraw.shared.items(n: n, name: "items")
        VStack(alignment: .leading, spacing: 0) {
            ForEach(Array(items.enumerated()), id: \.offset) { i, e in
                let tone = ViewTone(e.text(name: "tone"))
                let last = i == items.count - 1
                HStack(alignment: .top, spacing: 12) {
                    VStack(spacing: 0) {
                        Circle().fill(tone.neutral ? Color.secondary : tone.accent).frame(width: 8, height: 8).padding(.top, 5)
                        if !last { Rectangle().fill(Color.secondary.opacity(0.3)).frame(width: 1).frame(maxHeight: .infinity) }
                    }
                    .frame(width: 12)
                    VStack(alignment: .leading, spacing: 4) {
                        if let when = e.text(name: "when") { Text(when).font(.caption).foregroundStyle(.tertiary) }
                        Text(e.text(name: "title") ?? "").font(.subheadline.weight(.semibold))
                        if let text = e.text(name: "text") { Text(text).font(.subheadline).foregroundStyle(.secondary) }
                    }
                    .padding(.bottom, last ? 0 : 12)
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityElement(children: .combine)
            }
        }
    }
}

private struct ViewComparison: View {
    let n: ViewNode

    var body: some View {
        let options = n.strings(name: "options")
        let pick = n.num("pick").map { Int($0) }
        VStack(alignment: .leading, spacing: 8) {
            if let title = n.text(name: "title") { ViewTitle(text: title) }
            HStack(alignment: .top, spacing: 8) {
                ForEach(Array(options.enumerated()), id: \.offset) { i, o in
                    VStack(alignment: .leading, spacing: 4) {
                        Text(o).font(.subheadline.weight(.semibold))
                        if pick == i { Text(tr("Recommended")).font(.caption).foregroundStyle(.green) }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
            }
            ForEach(Array(ViewDraw.shared.items(n: n, name: "rows").enumerated()), id: \.offset) { _, row in
                let values = row.cells(name: "values")
                let label = row.text(name: "label") ?? ""
                VStack(alignment: .leading, spacing: 4) {
                    Divider()
                    Text(label).font(.caption).foregroundStyle(.secondary)
                    HStack(alignment: .top, spacing: 8) {
                        ForEach(options.indices, id: \.self) { i in
                            Text(i < values.count ? values[i] : "").font(.subheadline).frame(maxWidth: .infinity, alignment: .leading)
                        }
                    }
                }
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(ViewDraw.shared.comparisonSpoken(options: options, row: row))
            }
        }
    }
}

private struct ViewChecklist: View {
    let n: ViewNode

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if let title = n.text(name: "title") { ViewTitle(text: title) }
            ForEach(Array(ViewDraw.shared.items(n: n, name: "items").enumerated()), id: \.offset) { _, item in
                let done = item.flag(name: "done")
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Image(systemName: done ? "checkmark.square" : "square").foregroundStyle(done ? Color.green : .secondary)
                    Text(item.text(name: "text") ?? "").font(.subheadline).foregroundStyle(done ? .secondary : .primary).strikethrough(done)
                }
                .accessibilityElement(children: .combine)
                .accessibilityValue(ViewDraw.shared.doneState(done: done))
            }
        }
    }
}

private struct ViewCallout: View {
    let n: ViewNode

    var body: some View {
        let toneName = n.text(name: "tone")
        let tone = ViewTone(toneName)
        let icon = switch toneName { case "good": "checkmark.circle"; case "warn": "exclamationmark.triangle"; case "bad": "exclamationmark.circle"; default: "info.circle" }
        HStack(alignment: .top, spacing: 12) {
            Image(systemName: icon).foregroundStyle(tone.words(.secondary))
            VStack(alignment: .leading, spacing: 4) {
                if let title = n.text(name: "title") { Text(title).font(.subheadline.weight(.semibold)).foregroundStyle(tone.words()) }
                Text(n.text(name: "text") ?? "").font(.subheadline)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(12)
        .background(tone.soft, in: .rect(cornerRadius: 12))
    }
}
