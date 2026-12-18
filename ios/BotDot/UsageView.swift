import SwiftUI
import BotdotShared

/// Settings → Usage (#301), as Android's UsageSection: Today, 7 days, 30 days or Custom days, the days it covers, with
/// Advanced on the timeframe's tokens, a bar a day, and a row a bot with its share (#2333).
struct UsageRows: View {
    let state: AppSettingsState
    let pick: (Usage.Preset) -> Void
    let show: (String, String, String) -> Void
    @State private var from = ""
    @State private var to = ""
    @State private var changed = "from"

    var body: some View {
        Picker(tr("Usage"), selection: Binding(get: { state.usage.preset }, set: { pick($0) })) {
            ForEach(state.presets, id: \.self) { Text($0.label).tag($0) }
        }
        .pickerStyle(.segmented)
        .onAppear { if from.isEmpty { from = state.usageFrom; to = state.usageTo } }
        .onChange(of: state.usageFrom) { _, now in from = now; to = state.usageTo }
        if state.usage.preset == .custom {
            HStack {
                TextField(tr("From"), text: Binding(get: { from }, set: { from = $0.trimmingCharacters(in: .whitespaces); changed = "from" }), prompt: Text("YYYY-MM-DD"))
                TextField(tr("To"), text: Binding(get: { to }, set: { to = $0.trimmingCharacters(in: .whitespaces); changed = "to" }), prompt: Text("YYYY-MM-DD"))
            }
            .keyboardType(.numbersAndPunctuation)
            .autocorrectionDisabled()
            Button(tr("Show")) { show(from, to, changed) }
                .disabled(Usage.shared.custom(from: from, to: to, changed: changed) == nil)
        }
        if let error = state.usage.error {
            Text(error).font(.footnote).foregroundStyle(.red)
        } else if let range = state.usageRange {
            Text(range).font(.footnote).foregroundStyle(.secondary)
            if !state.usageTotals.isEmpty { Totals(cells: state.usageTotals) }
            if !state.usageBars.isEmpty { DayBars(state: state) }
            Text(tr("By bot")).font(.subheadline.weight(.semibold))
            if let none = state.usageNone {
                Text(none).font(.footnote).foregroundStyle(.secondary)
            }
            ForEach(Array(state.usageRows.enumerated()), id: \.offset) { _, row in
                VStack(alignment: .leading, spacing: 4) {
                    HStack {
                        Text(row.name).font(.subheadline)
                        Spacer()
                        Text(row.amount).font(.footnote).foregroundStyle(.secondary)
                    }
                    GeometryReader { g in
                        Capsule().fill(.quaternary).overlay(alignment: .leading) {
                            Capsule().fill(.secondary).frame(width: g.size.width * CGFloat(min(max(row.share, 0), 1)))
                        }
                    }
                    .frame(height: 4)
                }
            }
        } else {
            ProgressView()
        }
    }
}

/// The timeframe's tokens, each in its own box.
private struct Totals: View {
    let cells: [Usage.Cell]

    var body: some View {
        LazyVGrid(columns: [GridItem(.adaptive(minimum: 100), spacing: 8, alignment: .leading)], alignment: .leading, spacing: 8) {
            ForEach(cells, id: \.label) { c in
                VStack(alignment: .leading, spacing: 2) {
                    Text(c.label).font(.caption).foregroundStyle(.secondary)
                    Text(c.value).font(.headline)
                }
                .padding(.horizontal, 12).padding(.vertical, 8)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(Color.secondary.opacity(0.12), in: .rect(cornerRadius: 10))
                .accessibilityElement(children: .combine)
            }
        }
    }
}

/// One bar a day, its height the day's tokens against the busiest day, the first and last day under them.
private struct DayBars: View {
    let state: AppSettingsState

    var body: some View {
        VStack(spacing: 4) {
            HStack(alignment: .bottom, spacing: 4) {
                ForEach(Array(state.usageBars.enumerated()), id: \.offset) { _, share in
                    GeometryReader { g in
                        VStack(spacing: 0) {
                            Spacer(minLength: 0)
                            if share.floatValue > 0 {
                                UnevenRoundedRectangle(topLeadingRadius: 3, topTrailingRadius: 3).fill(.secondary)
                                    .frame(height: g.size.height * CGFloat(share.floatValue))
                            }
                        }
                    }
                }
            }
            .frame(height: 96)
            .accessibilityElement()
            .accessibilityLabel(state.advanced ? tr("Tokens per day") : tr("Usage"))
            Divider()
            HStack {
                Text(state.usageFirstDay)
                Spacer()
                Text(state.usageLastDay)
            }
            .font(.caption).foregroundStyle(.secondary)
        }
    }
}
