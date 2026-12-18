import SwiftUI
import BotdotShared

// The numbers of an answer view (Android's AnswerViewUi.kt, "data"): a KPI, a progress bar and a table. Their words, their
// change and what VoiceOver says are the shared ViewDraw's.

/// A number with its label, its unit and "of N", its change over its recent values, its note and its source.
struct ViewKpiView: View {
    let n: ViewNode

    var body: some View {
        let k = ViewDraw.shared.kpi(n: n)
        let tone = ViewTone(n.text(name: "tone"))
        VStack(alignment: .leading, spacing: 4) {
            Text(k.label).font(.caption).foregroundStyle(.secondary)
            HStack(alignment: .bottom, spacing: 8) {
                (Text(k.value).font(.largeTitle.weight(.semibold)).foregroundStyle(tone.words())
                 + Text(k.unit.map { " \($0)" } ?? "").font(.body).foregroundStyle(.tertiary)
                 + Text(k.ofTotal.map { "  \($0)" } ?? "").font(.body).foregroundStyle(.tertiary))
                    .lineLimit(2)
                if k.points.count >= 2 {
                    AnswerSpark(points: k.points.map(\.doubleValue), color: tone.neutral ? .secondary : tone.accent).frame(width: 64, height: 28).padding(.bottom, 4)
                }
            }
            if let arrow = k.arrow {
                Text(arrow).font(.caption).foregroundStyle(k.good == nil ? Color(.tertiaryLabel) : k.good!.boolValue ? .green : .red)
            }
            if let sub = k.sub { Text(sub).font(.caption).foregroundStyle(.secondary) }
            SourceLine(n: n)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(k.spoken)
    }
}

struct ViewProgressView: View {
    let n: ViewNode

    var body: some View {
        let g = ViewDraw.shared.progress(n: n)
        let tone = ViewTone(n.text(name: "tone"))
        VStack(alignment: .leading, spacing: 4) {
            HStack(spacing: 8) {
                Text(g.label).font(.subheadline).frame(maxWidth: .infinity, alignment: .leading)
                Text(g.shown).font(.caption).foregroundStyle(.secondary)
            }
            GeometryReader { geo in
                ZStack(alignment: .leading) {
                    Capsule().fill(Color.secondary.opacity(0.15))
                    Capsule().fill(tone.neutral ? Color.accentColor : tone.accent).frame(width: geo.size.width * g.share)
                }
            }
            .frame(height: 8)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(g.spoken)
    }
}

/// A table on a phone is a list: each row's first cell is its name, the others sit under it with their column's heading.
struct ViewTableList: View {
    let n: ViewNode

    var body: some View {
        let t = n.dataTable()
        let right = ViewDraw.shared.rightColumns(n: n).map(\.boolValue)
        VStack(alignment: .leading, spacing: 0) {
            if let title = n.text(name: "title") { ViewTitle(text: title).padding(.bottom, 8) }
            if let t {
                let head = t.head
                ForEach(Array(t.rows.enumerated()), id: \.offset) { r, row in
                    VStack(alignment: .leading, spacing: 4) {
                        ForEach(Array(row.enumerated()), id: \.offset) { i, cell in
                            if i == 0 {
                                Text(cell).font(.subheadline.weight(.semibold))
                            } else {
                                KeyValueLayout {
                                    Text(i < head.count ? head[i] : "").foregroundStyle(.secondary).frame(maxWidth: .infinity, alignment: .leading)
                                    Text(cell).frame(maxWidth: .infinity, alignment: i < right.count && right[i] ? .trailing : .leading)
                                        .multilineTextAlignment(i < right.count && right[i] ? .trailing : .leading)
                                }
                                .font(.subheadline)
                            }
                        }
                    }
                    .padding(.vertical, 8)
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel(ViewDraw.shared.rowSpoken(head: head, row: row))
                    if r < t.rows.count - 1 { Divider() }
                }
            }
            SourceLine(n: n).padding(.top, 8)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// A sparkline: the line, and the area under it, faint.
struct AnswerSpark: View {
    let points: [Double]
    let color: Color

    var body: some View {
        GeometryReader { geo in
            if points.count >= 2, let lo = points.min(), let hi = points.max() {
                let span = hi - lo > 0 ? hi - lo : 1
                let at = { (i: Int, v: Double) -> CGPoint in
                    CGPoint(x: geo.size.width * CGFloat(i) / CGFloat(points.count - 1), y: geo.size.height - 2 - CGFloat((v - lo) / span) * (geo.size.height - 4))
                }
                Path { p in
                    p.move(to: CGPoint(x: 0, y: geo.size.height))
                    for (i, v) in points.enumerated() { p.addLine(to: at(i, v)) }
                    p.addLine(to: CGPoint(x: geo.size.width, y: geo.size.height))
                    p.closeSubpath()
                }
                .fill(color.opacity(0.14))
                Path { p in
                    for (i, v) in points.enumerated() { if i == 0 { p.move(to: at(i, v)) } else { p.addLine(to: at(i, v)) } }
                }
                .stroke(color, style: StrokeStyle(lineWidth: 2, lineCap: .round, lineJoin: .round))
            }
        }
        .accessibilityHidden(true)
    }
}
