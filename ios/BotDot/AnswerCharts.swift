import SwiftUI
import Charts
import BotdotShared

// The charts of an answer view (Android's AnswerCharts.kt): line, area, bar, stacked and horizontal bars and a histogram,
// a pie or ring, a scatter, a sparkline and a gauge. A bot names a series by its number, never a colour: the series take
// the system's colours in turn, and the legend names each. Every chart has a "Data" toggle that shows its numbers as a
// table, and VoiceOver reads a chart as one line that says what it is and where its numbers are (ViewDraw.chartSpoken).

/// A series' colour by its number; colour is never the only way to tell them apart.
func seriesColor(_ i: Int) -> Color {
    let base: [Color] = [.accentColor, .green, .orange, .red, .gray, .primary]
    return i < base.count ? base[i] : base[i % base.count].opacity(0.6)
}

/// A chart-like component, with its source under it and its Data toggle.
struct ViewChart: View {
    let n: ViewNode
    @State private var data = false

    var body: some View {
        let table = n.dataTable()
        VStack(alignment: .leading, spacing: 4) {
            if data, let table {
                if let title = n.text(name: "title") ?? n.text(name: "label") { Text(title).font(.caption).foregroundStyle(.secondary) }
                DataGrid(t: table)
            } else {
                ChartBody(n: n)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel(ViewDraw.shared.chartSpoken(n: n))
            }
            HStack {
                SourceLine(n: n).frame(maxWidth: .infinity, alignment: .leading)
                if table != nil {
                    Button(data ? tr("Chart") : tr("Data")) { data.toggle() }
                        .font(.caption).foregroundStyle(.secondary)
                        .frame(minWidth: 44, minHeight: 44)
                        .accessibilityLabel(data ? tr("Show the chart") : tr("Show the numbers as a table"))
                        .accessibilityValue(data ? tr("Showing the numbers") : tr("Showing the chart"))
                }
            }
        }
        .onChange(of: n) { data = false }
    }
}

private struct ChartBody: View {
    let n: ViewNode

    var body: some View {
        switch n.type {
        case "chart":
            if n.text(name: "style") == "hbar" { HBars(n: n) } else { SeriesChart(n: n) }
        case "histogram": HistogramChart(n: n)
        case "sparkline":
            VStack(alignment: .leading, spacing: 4) {
                if let label = n.text(name: "label") { Text(label).font(.caption).foregroundStyle(.secondary) }
                let tone = ViewTone(n.text(name: "tone"))
                AnswerSpark(points: ViewDraw.shared.points(n: n).map(\.doubleValue), color: tone.neutral ? .accentColor : tone.accent).frame(height: 40)
            }
        case "gauge": GaugeView(n: n)
        case "pie": PieView(n: n)
        case "scatter": ScatterView(n: n)
        // A heatmap's grid comes with the long tail (#2337); until then its numbers, as its Data shows them (ios/README.md).
        case "heatmap": if let t = n.dataTable() { DataGrid(t: t) }
        default: EmptyView()
        }
    }
}

/// One point of a series, for Swift Charts: where it stands along the axis, its label there, and its series.
private struct Point: Identifiable {
    let id: String
    let at: Int
    let label: String
    let series: String
    let value: Double
}

/// A line, area, bar or stacked bar chart: its series by number, gaps left out, the labels along the bottom.
private struct SeriesChart: View {
    let n: ViewNode

    var body: some View {
        let style = n.text(name: "style") ?? "line"
        let labels = ViewDraw.shared.labels(n: n)
        let series = ViewDraw.shared.series(n: n)
        let names = series.map(\.name)
        let points = series.enumerated().flatMap { si, s in
            s.values.enumerated().compactMap { i, v -> Point? in
                v.doubleValue.isNaN ? nil : Point(id: "\(si)-\(i)", at: i, label: i < labels.count ? labels[i] : "\(i + 1)", series: names[si], value: v.doubleValue)
            }
        }
        // Placed by their number along the axis, as Android's, so two points under one label stay two; the label is only written.
        let places = labels.indices.map { "\($0)" }
        VStack(alignment: .leading, spacing: 4) {
            if let title = n.text(name: "title") { Text(title).font(.caption).foregroundStyle(.secondary) }
            Chart(points) { p in
                switch style {
                case "area":
                    AreaMark(x: .value("x", "\(p.at)"), y: .value("y", p.value), stacking: .unstacked)
                        .foregroundStyle(by: .value("series", p.series)).opacity(0.3)
                    LineMark(x: .value("x", "\(p.at)"), y: .value("y", p.value)).foregroundStyle(by: .value("series", p.series))
                case "bar":
                    BarMark(x: .value("x", "\(p.at)"), y: .value("y", p.value)).foregroundStyle(by: .value("series", p.series))
                        .position(by: .value("series", p.series))
                case "stacked":
                    BarMark(x: .value("x", "\(p.at)"), y: .value("y", p.value)).foregroundStyle(by: .value("series", p.series))
                default:
                    LineMark(x: .value("x", "\(p.at)"), y: .value("y", p.value)).foregroundStyle(by: .value("series", p.series))
                    PointMark(x: .value("x", "\(p.at)"), y: .value("y", p.value)).foregroundStyle(by: .value("series", p.series)).symbolSize(16)
                }
            }
            .chartForegroundStyleScale(domain: names, range: names.indices.map { seriesColor($0) })
            .chartXScale(domain: places)
            .chartXAxis {
                AxisMarks(values: places) { v in
                    AxisGridLine()
                    AxisValueLabel { if let i = v.as(String.self).flatMap(Int.init), i < labels.count { Text(labels[i]) } }
                }
            }
            .chartLegend(series.contains { $0.label != nil } ? .visible : .hidden)
            .chartYAxisLabel(n.text(name: "unit") ?? "")
            .frame(height: 180)
        }
    }
}

/// A histogram: a bar per bin, its range under it.
private struct HistogramChart: View {
    let n: ViewNode

    var body: some View {
        let bins = ViewDraw.shared.histogram(n: n)
        let labels = bins.labels
        let counts = bins.counts.map(\.doubleValue)
        VStack(alignment: .leading, spacing: 4) {
            if let title = n.text(name: "title") { Text(title).font(.caption).foregroundStyle(.secondary) }
            Chart(Array(zip(labels, counts).enumerated()), id: \.offset) { _, bin in
                BarMark(x: .value("x", bin.0), y: .value("y", bin.1)).foregroundStyle(Color.accentColor)
            }
            .chartYAxisLabel(n.text(name: "unit") ?? "")
            .frame(height: 180)
        }
    }
}

/// Horizontal bars: each label, its bar as long as its share of the largest, and its number.
private struct HBars: View {
    let n: ViewNode

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            if let title = n.text(name: "title") { Text(title).font(.caption).foregroundStyle(.secondary) }
            ForEach(Array(ViewDraw.shared.bars(n: n).enumerated()), id: \.offset) { _, bar in
                HStack(spacing: 8) {
                    Text(bar.label).font(.subheadline).lineLimit(1).frame(maxWidth: .infinity, alignment: .leading)
                    GeometryReader { geo in
                        Capsule().fill(Color.accentColor).frame(width: max(2, geo.size.width * min(max(bar.ratio, 0), 1)))
                    }
                    .frame(height: 8).frame(maxWidth: .infinity)
                    Text(bar.text).font(.caption.monospaced()).foregroundStyle(.secondary)
                }
            }
        }
    }
}

/// One value on a half dial between its min and max, the value in its middle.
private struct GaugeView: View {
    let n: ViewNode

    var body: some View {
        let g = ViewDraw.shared.gauge(n: n)
        let tone = ViewTone(n.text(name: "tone"))
        VStack(spacing: 4) {
            Text(g.label).font(.caption).foregroundStyle(.secondary)
            ZStack(alignment: .bottom) {
                HalfArc(share: 1).stroke(Color.secondary.opacity(0.15), style: StrokeStyle(lineWidth: 12, lineCap: .round))
                if g.share > 0 { HalfArc(share: g.share).stroke(tone.neutral ? Color.accentColor : tone.accent, style: StrokeStyle(lineWidth: 12, lineCap: .round)) }
                Text(g.value).font(.title3.weight(.semibold))
            }
            .frame(width: 160, height: 88)
            HStack {
                Text(g.lo).frame(maxWidth: .infinity, alignment: .leading)
                Text(g.hi)
            }
            .font(.caption).foregroundStyle(.tertiary).frame(width: 160)
        }
        .frame(maxWidth: .infinity)
    }
}

/// The top half of a circle, from the left, [share] of the way round.
private struct HalfArc: Shape {
    let share: Double

    func path(in r: CGRect) -> Path {
        let inset: CGFloat = 6
        let radius = min(r.width / 2, r.height) - inset
        var p = Path()
        p.addArc(center: CGPoint(x: r.midX, y: r.maxY - inset), radius: radius, startAngle: .degrees(180), endAngle: .degrees(180 + 180 * share), clockwise: false)
        return p
    }
}

/// Parts of a whole: slices (or a ring), and beside them a line for each with its value and its share, so no slice is told by colour alone.
private struct PieView: View {
    let n: ViewNode

    var body: some View {
        let slices = ViewDraw.shared.slices(n: n)
        let donut = n.flagged("donut")
        VStack(alignment: .leading, spacing: 8) {
            if let title = n.text(name: "title") { Text(title).font(.caption).foregroundStyle(.secondary) }
            // The legend beside the pie where there is room, under it in a narrow column.
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 16) { pie(slices, donut); legend(slices).fixedSize() }
                VStack(alignment: .leading, spacing: 8) { pie(slices, donut); legend(slices) }
            }
        }
    }

    private func pie(_ slices: [ViewSlice], _ donut: Bool) -> some View {
                Chart(Array(slices.enumerated()), id: \.offset) { i, s in
                    SectorMark(angle: .value("value", s.value), innerRadius: .ratio(donut ? 0.62 : 0), angularInset: slices.count > 1 ? 1 : 0)
                        .foregroundStyle(seriesColor(i))
                }
                .frame(width: 96, height: 96)
    }

    private func legend(_ slices: [ViewSlice]) -> some View {
                VStack(alignment: .leading, spacing: 4) {
                    ForEach(Array(slices.enumerated()), id: \.offset) { i, s in
                        HStack(spacing: 8) {
                            RoundedRectangle(cornerRadius: 2).fill(seriesColor(i)).frame(width: 8, height: 8)
                            Text(s.label).font(.subheadline).lineLimit(1)
                            Text(s.text).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                        }
                    }
                }
    }
}

/// Points placed by two numbers, a series to a colour, with the range of each axis at its ends.
private struct ScatterView: View {
    let n: ViewNode

    var body: some View {
        if let s = ViewDraw.shared.scatter(n: n) {
            let series = s.series.map { ($0.label, $0.dots) }
            VStack(alignment: .leading, spacing: 4) {
                if let title = n.text(name: "title") { Text(title).font(.caption).foregroundStyle(.secondary) }
                HStack(spacing: 12) {
                    ForEach(Array(series.enumerated()), id: \.offset) { i, one in
                        if !one.0.isEmpty {
                            HStack(spacing: 4) { Circle().fill(seriesColor(i)).frame(width: 8, height: 8); Text(one.0).font(.caption).foregroundStyle(.secondary) }
                        }
                    }
                }
                Canvas { ctx, size in
                    for f in [0.0, 0.5, 1.0] {
                        var line = Path()
                        line.move(to: CGPoint(x: 0, y: f * size.height)); line.addLine(to: CGPoint(x: size.width, y: f * size.height))
                        ctx.stroke(line, with: .color(.secondary.opacity(0.3)), style: StrokeStyle(lineWidth: 1, dash: [3, 4]))
                    }
                    let r: CGFloat = 4
                    for (i, one) in series.enumerated() {
                        for d in one.1 {
                            let c = CGPoint(x: r + d.x * (size.width - 2 * r), y: size.height - r - d.y * (size.height - 2 * r))
                            ctx.fill(Path(ellipseIn: CGRect(x: c.x - r, y: c.y - r, width: 2 * r, height: 2 * r)), with: .color(seriesColor(i)))
                        }
                    }
                }
                .frame(height: 120)
                HStack { Text(s.xFrom).frame(maxWidth: .infinity, alignment: .leading); Text(s.xTo) }.font(.caption).foregroundStyle(.tertiary)
                Text(s.yRange).font(.caption).foregroundStyle(.tertiary)
            }
        }
    }
}

/// A chart's numbers as a table: its rows under their headings, scrolling sideways when there are many columns.
struct DataGrid: View {
    let t: ViewTable

    var body: some View {
        let cols = max(t.head.count, t.rows.map(\.count).max() ?? 0)
        if cols > 0 {
            let grid = Grid(alignment: .leading, horizontalSpacing: 8, verticalSpacing: 8) {
                if t.head.contains(where: { !$0.isEmpty }) {
                    GridRow { ForEach(0..<cols, id: \.self) { c in cell(c < t.head.count ? t.head[c] : "", c, header: true) } }
                }
                ForEach(Array(t.rows.enumerated()), id: \.offset) { _, row in
                    GridRow { ForEach(0..<cols, id: \.self) { c in cell(c < row.count ? row[c] : "", c, header: false) } }
                        .accessibilityElement(children: .ignore)
                        .accessibilityLabel(ViewDraw.shared.rowSpoken(head: t.head, row: row))
                }
            }
            .padding(12)
            Group {
                if cols > 4 { ScrollView(.horizontal) { grid } } else { grid.frame(maxWidth: .infinity, alignment: .leading) }
            }
            .background(Color.secondary.opacity(0.08), in: .rect(cornerRadius: 8))
        }
    }

    private func cell(_ text: String, _ column: Int, header: Bool) -> some View {
        Text(text).font(.subheadline.weight(header ? .semibold : .regular)).foregroundStyle(header ? .secondary : .primary)
            .lineLimit(2)
            .gridColumnAlignment(column == 0 ? .leading : .trailing)
    }
}
