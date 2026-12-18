import SwiftUI
import BotdotShared

/// A project's dispatch plan (`project-dispatch`; Android's DispatchPlan in CompanyHome.kt): "Plan" and who manages it,
/// each step with who gets it, its task, the tools it uses, what needs the owner, what the bot may use and its status,
/// the result, then Approve before it runs and Stop while it runs. The words and which buttons show are the shared
/// ProjectFaces.dispatch; the send is ProjectDesk.answerDispatch, one at a time.
struct DispatchCard: View {
    let plan: ProjectFaces.Dispatch
    /// An Approve or Stop on its way (ProjectState.dispatching): the buttons wait.
    let busy: Bool
    /// true: Approve; false: Stop.
    let onAnswer: (Bool) async -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 8) {
                Text(tr("Plan")).font(.headline).accessibilityAddTraits(.isHeader)
                Text(plan.manager).foregroundStyle(.secondary).lineLimit(1)
            }
            ForEach(Array(plan.rows.enumerated()), id: \.offset) { i, row in
                VStack(alignment: .leading, spacing: 4) {
                    Text("\(i + 1). \(row.recipient)").font(.subheadline.weight(.semibold))
                    Text(row.task).font(.subheadline)
                    Text(row.tools).font(.caption).foregroundStyle(.secondary)
                    if let approvals = row.approvals { Text(approvals).font(.caption).foregroundStyle(.secondary) }
                    if !row.available.isEmpty {
                        Text(tr("Available to this bot")).font(.caption.weight(.semibold))
                        ForEach(row.available, id: \.self) { Text($0).font(.caption).foregroundStyle(.secondary) }
                    }
                    if let status = row.status { Text(status).font(.caption).foregroundStyle(.secondary) }
                }
                .accessibilityElement(children: .combine)
            }
            if let result = plan.result { Text(result).font(.subheadline) }
            if plan.approve || plan.stop {
                HStack {
                    if plan.approve {
                        Button(tr("Approve")) { answer(true) }.buttonStyle(.borderedProminent)
                            .accessibilityIdentifier("dispatch-approve")
                    }
                    if plan.stop {
                        Button(tr("Stop")) { answer(false) }.buttonStyle(.bordered)
                            .accessibilityIdentifier("dispatch-stop")
                    }
                }
                .disabled(busy)
                .controlSize(.small)
            }
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(.quaternary.opacity(0.5), in: .rect(cornerRadius: 12))
        .accessibilityIdentifier("dispatch")
    }

    private func answer(_ approve: Bool) {
        guard !busy else { return }
        Task { await onAnswer(approve) }
    }
}
