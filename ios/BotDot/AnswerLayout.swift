import SwiftUI
import BotdotShared

// The layout of an answer view (Android's AnswerViewUi.kt, "layout"): stack, row, grid, stat row, card, section, tabs,
// accordion, panel, divider and spacer. How many columns fit a width is the shared ViewDraw's.

struct ViewLayout: View {
    let n: ViewNode
    let alt: String
    let path: String

    var body: some View {
        let gap = CGFloat(ViewDraw.shared.gap(name: n.text(name: "gap")))
        let kids = n.children ?? []
        switch n.type {
        case "stack":
            VStack(alignment: .leading, spacing: gap) { ViewBlock.children(n, alt: alt, path: path) }
        case "row":
            if ViewDraw.shared.pills(n: n) {
                WrapLayout(spacing: 8) { ViewBlock.children(n, alt: alt, path: path) }
            } else {
                // Side by side where there is room, one under the other on a phone's width.
                Columns(spacing: gap, columns: { w in w < Double(ViewDraw.shared.WIDE) ? 1 : max(kids.count, 1) }) { ViewBlock.children(n, alt: alt, path: path) }
            }
        case "grid":
            let columns = Int32(n.num("columns") ?? 2)
            Columns(spacing: gap, columns: { w in Int(ViewDraw.shared.gridColumns(columns: columns, width: w, space: Double(gap), wide: columns)) }) {
                ViewBlock.children(n, alt: alt, path: path)
            }
        case "stat-row":
            // KPIs wrap evenly: all in one row when each can have its room, else one to a line, never two and an orphan.
            Columns(spacing: 16, columns: { w in Int(ViewDraw.shared.statColumns(count: Int32(kids.count), width: w, space: 16)) }) {
                ViewBlock.children(n, alt: alt, path: path)
            }
        case "card": ViewCard(n: n, alt: alt, path: path)
        case "section":
            VStack(alignment: .leading, spacing: 8) {
                VStack(alignment: .leading, spacing: 4) {
                    ViewTitle(text: n.text(name: "title") ?? "", font: .title3.weight(.semibold))
                    if let lead = n.text(name: "lead") { Text(lead).font(.subheadline).foregroundStyle(.secondary) }
                }
                ViewBlock.children(n, alt: alt, path: path)
            }
        case "tabs": ViewTabs(n: n, alt: alt, path: path)
        case "accordion": VStack(alignment: .leading, spacing: 0) { ViewBlock.children(n, alt: alt, path: path) }
        case "panel": ViewPanel(n: n, alt: alt, path: path)
        case "divider": ViewDivider(label: n.text(name: "label"))
        case "spacer": Color.clear.frame(height: CGFloat(ViewDraw.shared.spacer(size: n.text(name: "size"))))
        default: EmptyView()
        }
    }
}

/// A card: its title and children on its tone's soft background, or raised where it has none.
private struct ViewCard: View {
    let n: ViewNode
    let alt: String
    let path: String

    var body: some View {
        let tone = ViewTone(n.text(name: "tone"))
        VStack(alignment: .leading, spacing: 8) {
            if let title = n.text(name: "title") { ViewTitle(text: title, font: .body.weight(.semibold), color: tone.words()) }
            ViewBlock.children(n, alt: alt, path: path)
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(tone.neutral ? AnyShapeStyle(.background.secondary) : AnyShapeStyle(tone.soft), in: .rect(cornerRadius: 12))
        .overlay { if tone.neutral { RoundedRectangle(cornerRadius: 12).strokeBorder(Color.secondary.opacity(0.25)) } }
    }
}

/// Tabs: a pill per tab, and the chosen tab's children under them.
private struct ViewTabs: View {
    let n: ViewNode
    let alt: String
    let path: String
    @State private var at = 0

    var body: some View {
        let tabs = Array((n.children ?? []).enumerated()).filter { $0.element.type == "tab" }
        if !tabs.isEmpty {
            let shown = min(max(at, 0), tabs.count - 1)
            VStack(alignment: .leading, spacing: 8) {
                // In one line where they fit, else scrolling sideways.
                ViewThatFits(in: .horizontal) {
                    pills(tabs, shown)
                    ScrollView(.horizontal, showsIndicators: false) { pills(tabs, shown) }
                }
                let (place, tab) = tabs[shown]
                VStack(alignment: .leading, spacing: 12) { ViewBlock.children(tab, alt: alt, path: "\(path).\(place)") }
            }
            .onChange(of: n) { at = 0 }
        }
    }

    private func pills(_ tabs: [EnumeratedSequence<[ViewNode]>.Element], _ shown: Int) -> some View {
                    HStack(spacing: 4) {
                        ForEach(Array(tabs.enumerated()), id: \.offset) { i, t in
                            let on = i == shown
                            Button { at = i } label: {
                                Text(t.element.text(name: "label") ?? "").font(.subheadline.weight(on ? .semibold : .regular))
                                    .foregroundStyle(on ? .primary : .secondary).lineLimit(1)
                                    .padding(.horizontal, 16).frame(minHeight: 44)
                                    .background(on ? Color.secondary.opacity(0.16) : .clear, in: .capsule)
                            }
                            .buttonStyle(.plain)
                            .accessibilityAddTraits(on ? [.isSelected] : [])
                        }
                    }
    }
}

/// A panel that folds: its title opens and closes it.
private struct ViewPanel: View {
    let n: ViewNode
    let alt: String
    let path: String
    @State private var open: Bool?

    var body: some View {
        let isOpen = open ?? n.flagged("open")
        VStack(alignment: .leading, spacing: 0) {
            Button { open = !isOpen } label: {
                HStack(spacing: 8) {
                    Text(n.text(name: "title") ?? "").font(.body.weight(.semibold)).foregroundStyle(.primary)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    Image(systemName: isOpen ? "chevron.up" : "chevron.down").foregroundStyle(.secondary)
                }
                .frame(minHeight: 44)
                .contentShape(.rect)
            }
            .buttonStyle(.plain)
            .accessibilityValue(isOpen ? tr("Expanded") : tr("Collapsed"))
            if isOpen { VStack(alignment: .leading, spacing: 12) { ViewBlock.children(n, alt: alt, path: path) }.padding(.bottom, 12) }
            Divider()
        }
    }
}

struct ViewDivider: View {
    let label: String?

    var body: some View {
        if let label {
            HStack(spacing: 8) {
                VStack { Divider() }
                Text(label).font(.caption).foregroundStyle(.tertiary).lineLimit(1)
                VStack { Divider() }
            }
        } else {
            Divider()
        }
    }
}

/// Children in equal columns, as many as [columns] says for the width offered, row after row.
struct Columns: Layout {
    var spacing: CGFloat
    let columns: @Sendable (Double) -> Int

    private func grid(_ width: CGFloat, _ count: Int) -> (cols: Int, cell: CGFloat) {
        let cols = max(1, min(columns(Double(width)), max(count, 1)))
        return (cols, max(0, (width - spacing * CGFloat(cols - 1)) / CGFloat(cols)))
    }

    private func heights(_ subviews: Subviews, _ cols: Int, _ cell: CGFloat) -> [CGFloat] {
        stride(from: 0, to: subviews.count, by: cols).map { start in
            subviews[start..<min(start + cols, subviews.count)].map { $0.sizeThatFits(ProposedViewSize(width: cell, height: nil)).height }.max() ?? 0
        }
    }

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let width = proposal.width ?? 320
        let (cols, cell) = grid(width, subviews.count)
        let rows = heights(subviews, cols, cell)
        return CGSize(width: width, height: rows.reduce(0, +) + spacing * CGFloat(max(rows.count - 1, 0)))
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        let (cols, cell) = grid(bounds.width, subviews.count)
        var y = bounds.minY
        for (r, height) in heights(subviews, cols, cell).enumerated() {
            for c in 0..<cols where r * cols + c < subviews.count {
                subviews[r * cols + c].place(at: CGPoint(x: bounds.minX + CGFloat(c) * (cell + spacing), y: y), proposal: ProposedViewSize(width: cell, height: nil))
            }
            y += height + spacing
        }
    }
}

/// A key and its value side by side, the key in [share] of the width (Android's weights 0.4 and 0.6).
struct KeyValueLayout: Layout {
    var share: CGFloat = 0.4
    var spacing: CGFloat = 12

    private func widths(_ width: CGFloat) -> (CGFloat, CGFloat) {
        let left = (width - spacing) * share
        return (left, width - spacing - left)
    }

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let width = proposal.width ?? 320
        let (l, r) = widths(width)
        let hs = zip(subviews, [l, r]).map { $0.sizeThatFits(ProposedViewSize(width: $1, height: nil)).height }
        return CGSize(width: width, height: hs.max() ?? 0)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        let (l, r) = widths(bounds.width)
        for (i, v) in subviews.prefix(2).enumerated() {
            v.place(at: CGPoint(x: bounds.minX + (i == 0 ? 0 : l + spacing), y: bounds.minY), proposal: ProposedViewSize(width: i == 0 ? l : r, height: nil))
        }
    }
}

/// Pills that wrap to the next line where the width ends.
struct WrapLayout: Layout {
    var spacing: CGFloat

    private func lines(_ width: CGFloat, _ subviews: Subviews) -> [(range: Range<Int>, height: CGFloat)] {
        var out: [(Range<Int>, CGFloat)] = []
        var start = 0, x: CGFloat = 0, h: CGFloat = 0
        for (i, v) in subviews.enumerated() {
            let s = v.sizeThatFits(.unspecified)
            if i > start && x + s.width > width { out.append((start..<i, h)); start = i; x = 0; h = 0 }
            x += s.width + spacing
            h = max(h, s.height)
        }
        if start < subviews.count { out.append((start..<subviews.count, h)) }
        return out
    }

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let width = proposal.width ?? .infinity
        let all = lines(width, subviews)
        var used: CGFloat = 0
        for l in all {
            let widths: [CGFloat] = subviews[l.range].map { $0.sizeThatFits(.unspecified).width }
            used = max(used, widths.reduce(0, +) + spacing * CGFloat(l.range.count - 1))
        }
        let heights: CGFloat = all.map(\.height).reduce(0, +)
        return CGSize(width: min(width, used), height: heights + spacing * CGFloat(max(all.count - 1, 0)))
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var y = bounds.minY
        for l in lines(bounds.width, subviews) {
            var x = bounds.minX
            for i in l.range {
                let s = subviews[i].sizeThatFits(.unspecified)
                subviews[i].place(at: CGPoint(x: x, y: y), proposal: ProposedViewSize(s))
                x += s.width + spacing
            }
            y += l.height + spacing
        }
    }
}
