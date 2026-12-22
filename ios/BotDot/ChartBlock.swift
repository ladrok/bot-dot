import SwiftUI
import Charts
import BotdotShared

// A chart block on the Board and on a page (Android's KitChart in BlockKit.kt, the web page's kitChart): line, area,
// bar, stacked and horizontal bars, with several series, dashed gridlines, a legend, the numbers of its axes, and a
// tooltip on a tap or a drag that says every series' value there. The plot (series, scale, the point picked, the
// tooltip's words) is the shared layer's BoardChart; Swift Charts draws it.

/// A chart block. [axes]: the numbers of its axes, in a pop-up, a wide tile or on a page; a small tile's face leaves
/// them to the tooltip.
struct ChartBlock: View {
    let b: Block
    let color: Color
    let axes: Bool
    /// The point whose tooltip shows; nil: none.
    @State private var picked: Int?

    init(b: Block, color: Color, axes: Bool, picked: Int? = nil) {
        self.b = b
        self.color = color
        self.axes = axes
        _picked = State(initialValue: picked)
    }

    /// The series after the first, in turn, as Android's: the mention blue, ok, warn and violet.
    static let palette: [Color] = [Color(red: 0x37 / 255, green: 0x8A / 255, blue: 0xDD / 255), .green, .orange, Color(red: 0x8B / 255, green: 0x7C / 255, blue: 0xF6 / 255)]

    /// A series' colour: its own (a theme name or "#rrggbb"), else the chart's for the first and the palette's in turn.
    static func color(_ l: ChartLine, own: Color) -> Color {
        if let c = l.color { return Board.tint(c, own) }
        return l.slot < 0 ? own : palette[Int(l.slot) % palette.count]
    }

    /// The width of the axis numbers on the left.
    private var pad: CGFloat { axes ? 34 : 0 }

    var body: some View {
        let lines = BoardChart.shared.lines(b: b)
        let colors = lines.map { Self.color($0, own: color) }
        let legend = lines.indices.filter { !lines[$0].label.isEmpty }
        VStack(alignment: .leading, spacing: 8) {
            if b.text != nil || !legend.isEmpty {
                HStack(spacing: 12) {
                    Text(b.text ?? "").font(.caption).foregroundStyle(.secondary).frame(maxWidth: .infinity, alignment: .leading)
                    ForEach(legend, id: \.self) { k in
                        HStack(spacing: 4) {
                            RoundedRectangle(cornerRadius: 2).fill(colors[k]).frame(width: 8, height: 8)
                            Text(lines[k].label).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                        }
                    }
                }
            }
            if b.style == "hbar" {
                if b.bars.isEmpty { Text(BoardChart.shared.none(b: b)).font(.caption).foregroundStyle(.tertiary) }
                // In columns, as Android's weights: every track starts and ends where the others do.
                Grid(alignment: .leading, horizontalSpacing: 12, verticalSpacing: 6) {
                    ForEach(Array(b.bars.enumerated()), id: \.offset) { _, bar in
                        GridRow {
                            Text(bar.label).font(.subheadline).lineLimit(1)
                            GeometryReader { geo in
                                ZStack(alignment: .leading) {
                                    Capsule().fill(Color.secondary.opacity(0.15))
                                    Capsule().fill(color).frame(width: geo.size.width * min(max(bar.ratio, 0), 1))
                                }
                            }
                            .frame(height: 8).frame(maxWidth: .infinity)
                            Text(bar.text).font(.caption.monospaced()).foregroundStyle(.secondary).gridColumnAlignment(.trailing)
                        }
                    }
                }
            } else if let plot = BoardChart.shared.plot(b: b, clock: { BoardKit.shared.clock(ms: $0.int64Value) }) {
                ZStack(alignment: .topLeading) {
                    plotted(plot, colors).padding(.leading, pad)
                    if axes {
                        VStack(alignment: .leading) {
                            Text(plot.axisHi)
                            Spacer(minLength: 0)
                            Text(plot.axisLo)
                        }
                        .font(.caption2.monospaced()).foregroundStyle(.tertiary).lineLimit(1).minimumScaleFactor(0.6)
                        .frame(width: pad - 4, alignment: .leading)
                    }
                }
                .frame(height: axes ? 120 : 72)
                if axes, let first = plot.first, let last = plot.last {
                    HStack {
                        Text(first)
                        Spacer()
                        Text(last)
                    }
                    .font(.caption2.monospaced()).foregroundStyle(.tertiary).lineLimit(1)
                    .padding(.leading, pad)
                }
            } else {
                Text(BoardChart.shared.none(b: b)).font(.caption).foregroundStyle(.tertiary)
            }
        }
        .onChange(of: b) { picked = nil } // new values: the tooltip closes, as Android's remember(b)
    }

    /// The plot: its gridlines, marks, the cursor at the point picked and its tooltip; a tap or a drag picks a point.
    private func plotted(_ plot: ChartPlot, _ colors: [Color]) -> some View {
        let n = Int(plot.count)
        let marks = Array(plot.marks.enumerated())
        let grid = [plot.lo, (plot.lo + plot.hi) / 2, plot.hi]
        return Chart {
            if plot.zero {
                RuleMark(y: .value("zero", 0)).foregroundStyle(Color.secondary).lineStyle(StrokeStyle(lineWidth: 1))
            }
            ForEach(marks, id: \.offset) { _, m in
                let c = colors[Int(m.line)]
                if plot.style == "stacked" {
                    BarMark(x: .value("at", "\(m.at)"), yStart: .value("from", m.from), yEnd: .value("to", m.to))
                        .foregroundStyle(c)
                } else if plot.bars {
                    BarMark(x: .value("at", "\(m.at)"), yStart: .value("from", m.from), yEnd: .value("to", m.to))
                        .foregroundStyle(c)
                        .position(by: .value("series", "\(m.line)"))
                } else {
                    if plot.filled {
                        AreaMark(x: .value("at", Int(m.at)), yStart: .value("lo", plot.lo), yEnd: .value("to", m.to), series: .value("run", "\(m.line)-\(m.run)"))
                            .foregroundStyle(c.opacity(0.14))
                    }
                    LineMark(x: .value("at", Int(m.at)), y: .value("to", m.to), series: .value("run", "\(m.line)-\(m.run)"))
                        .foregroundStyle(c)
                        .lineStyle(StrokeStyle(lineWidth: 2, lineCap: .round, lineJoin: .round))
                }
            }
            // A value alone between two gaps.
            ForEach(Array(plot.dots.enumerated()), id: \.offset) { _, m in
                PointMark(x: .value("at", Int(m.at)), y: .value("to", m.to))
                    .symbol { Circle().fill(colors[Int(m.line)]).frame(width: BoardChart.shared.DOT, height: BoardChart.shared.DOT) }
            }
        }
        .chartYScale(domain: plot.lo...plot.hi)
        .chartYAxis {
            AxisMarks(values: grid) { _ in
                AxisGridLine(stroke: StrokeStyle(lineWidth: 1, dash: [3, 4])).foregroundStyle(Color.secondary.opacity(0.35))
            }
        }
        .modifier(XScale(bars: plot.bars, n: n))
        .chartXAxis(.hidden)
        .chartLegend(.hidden)
        .chartOverlay { proxy in
            GeometryReader { geo in
                let frame = proxy.plotFrame.map { geo[$0] } ?? CGRect(origin: .zero, size: geo.size)
                let pick = { (x: CGFloat) in picked = Int(plot.index(fraction: Double((x - frame.minX) / max(frame.width, 1)))) }
                ZStack(alignment: .topLeading) {
                    Rectangle().fill(.clear).contentShape(Rectangle())
                        .gesture(SpatialTapGesture().onEnded { pick($0.location.x) })
                        // A drag across moves it, as Android's horizontal drag; a drag up or down is the page's scroll.
                        .simultaneousGesture(DragGesture(minimumDistance: 8).onChanged { d in
                            if abs(d.translation.width) > abs(d.translation.height) { pick(d.location.x) }
                        })
                    if let i = picked, i < n {
                        let x = frame.minX + frame.width * CGFloat(plot.at(i: Int32(i)))
                        Rectangle().fill(Color.secondary.opacity(0.5)).frame(width: 1, height: frame.height)
                            .offset(x: x, y: frame.minY).allowsHitTesting(false)
                        ChartTip(name: plot.names[i], words: plot.tip(i: Int32(i)))
                            .offset(x: min(max(x - ChartTip.width / 2, -pad), geo.size.width - ChartTip.width), y: 0)
                            .allowsHitTesting(false)
                    }
                }
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Self.spoken(plot))
    }

    /// What VoiceOver reads for the plot: each point's name and every series' value there.
    static func spoken(_ plot: ChartPlot) -> String {
        (0..<Int(plot.count)).map { i in
            let name = plot.names[i]
            return (name.isEmpty ? "" : name + ": ") + plot.tip(i: Int32(i))
        }
        .joined(separator: "; ")
    }
}

/// Bars stand in a band per point; a line runs from the first point at the left edge to the last at the right.
private struct XScale: ViewModifier {
    let bars: Bool
    let n: Int

    func body(content: Content) -> some View {
        if bars {
            content.chartXScale(domain: (0..<n).map { "\($0)" })
        } else {
            content.chartXScale(domain: 0...max(1, n - 1))
        }
    }
}

/// The tooltip over a chart: the point's name, and what each series says there.
private struct ChartTip: View {
    static let width: CGFloat = 150
    let name: String
    let words: String

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            if !name.isEmpty { Text(name).font(.caption.weight(.semibold)) }
            Text(words).font(.caption)
        }
        .padding(.horizontal, 12).padding(.vertical, 8)
        .frame(width: Self.width, alignment: .leading)
        .background(Color(.secondarySystemBackground), in: .rect(cornerRadius: 8))
        .shadow(color: .black.opacity(0.15), radius: 4, y: 2)
    }
}
