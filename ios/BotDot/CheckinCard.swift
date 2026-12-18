import SwiftUI
import BotdotShared

/// The check-in that waits (Android's CheckinCard): the 90-day one under the days line, day 30, 60 and 90, or the
/// monthly review of an ongoing project (#925), which stands alone where the days line would. Each objective with how it
/// stands, then Stop, Change direction and Keep going; what each does is the shared ProjectDesk's.
struct CheckinCard: View {
    let checkin: CheckinDue
    let monthly: Bool
    let figure: FigureDef?
    let chiefName: String
    /// An answer on its way (ProjectState.answeringCheckin): the buttons wait, and the shared desk sends one at a time.
    let busy: Bool
    /// "keep", "change" or "stop".
    let onAnswer: (String) async -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Text(monthly ? tr("Monthly review") : tr("Day {n} check-in", ["n": "\(checkin.day)"])).font(.headline)
                Spacer(minLength: 8)
                if let figure {
                    FigureView(drawing: FigurePaint.shared.small(def: figure, color: ChiefColorKt.CHIEF_COLOR, outfit: FigureDef.companion.CHIEF, dark: Look.dark)).frame(width: 20, height: 20)
                }
                Text(chiefName).font(.caption).foregroundStyle(.secondary).lineLimit(1)
            }
            ForEach(checkin.objectives, id: \.id) { o in
                HStack(spacing: 8) {
                    Circle().fill(ContactRow.tint(o.color)).frame(width: 8, height: 8)
                    Text(o.name).font(.subheadline).lineLimit(2)
                    Spacer(minLength: 8)
                    Text(CompanyFloor.shared.num(d: o.current) + " / " + CompanyFloor.shared.num(d: o.target)).font(.caption.monospaced()).foregroundStyle(.secondary)
                    Text(o.onTrack ? tr("On track") : tr("Behind")).font(.caption).foregroundStyle(o.onTrack ? .green : .orange)
                }
            }
            HStack {
                Button(tr("Stop")) { answer("stop") }.buttonStyle(.bordered)
                    .accessibilityIdentifier("checkin-stop")
                Spacer(minLength: 8)
                Button(tr("Change direction")) { answer("change") }.buttonStyle(.bordered)
                    .accessibilityIdentifier("checkin-change")
                Button(tr("Keep going")) { answer("keep") }.buttonStyle(.borderedProminent)
                    .accessibilityIdentifier("checkin-keep")
            }
            .disabled(busy)
            .controlSize(.small)
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color.orange.opacity(0.12), in: .rect(cornerRadius: 12))
        .accessibilityIdentifier("checkin")
    }

    private func answer(_ decision: String) {
        guard !busy else { return }
        Task { await onAnswer(decision) }
    }
}
