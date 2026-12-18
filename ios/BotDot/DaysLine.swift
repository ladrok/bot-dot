import SwiftUI
import BotdotShared

/// Days 30, 60 and 90 on a thin line, filled up to today (Android's DaysLine): an answered day in the colour of its
/// answer, the one whose check-in waits marked. Which dot is which is the shared ProjectFaces.dayMarks.
struct DaysLine: View {
    let project: Company
    let day: Int

    var body: some View {
        let marks = ProjectFaces.shared.dayMarks(c: project, day: Int32(day))
        GeometryReader { g in
            let w = g.size.width
            Capsule().fill(Color.secondary.opacity(0.25)).frame(width: w, height: 2).offset(y: 6)
            Capsule().fill(Color.secondary).frame(width: w * CGFloat(CompanyFloor.shared.gone(day: Int32(day))), height: 2).offset(y: 6)
            ForEach(marks, id: \.day) { m in
                let x = w * CGFloat(m.x)
                Circle().fill(Self.color(m.tone)).frame(width: 10, height: 10).offset(x: x - 5, y: 2)
                Text(tr("Day {n}", ["n": "\(m.day)"])).font(.caption2).foregroundStyle(m.due ? AnyShapeStyle(.orange) : AnyShapeStyle(.tertiary))
                    .lineLimit(1).frame(width: 60, alignment: .trailing)
                    .offset(x: max(0, x - 60), y: 16)
            }
        }
        .frame(height: 34)
        .accessibilityElement()
        .accessibilityLabel(tr("Day {n} of 90", ["n": "\(day)"]))
        .accessibilityIdentifier("days-line")
    }

    static func color(_ tone: ProjectFaces.Tone) -> Color {
        switch tone {
        case .ok: return .green
        case .err: return .red
        case .warn: return .orange
        case .passed: return .secondary
        default: return Color.secondary.opacity(0.3)
        }
    }
}
