import SwiftUI
import BotdotShared

// The rail of spaces on the iPad (#2415), as Android's SpaceRail from 840 dp (#840): Home and each project, with what
// waits in it, then "+" for a new project, and Settings at its foot. It shows on a botdot with projects (the shared
// Spaces, through ProjectModel), in place of the switch of spaces over Home's page.

struct SpaceRail: View {
    let home: HomeStore
    /// The project open beside the list; nil: Home.
    let here: String?
    /// A project's id, or nil for Home.
    let pick: (String?) -> Void
    let newProject: () -> Void
    let settings: () -> Void
    @State private var model: ProjectModel?

    static let WIDTH: CGFloat = 72

    var body: some View {
        // A stack, not a Group: with nothing in it yet, it is still there to start the model.
        ZStack {
            if let state = model?.state, state.shows {
                VStack(spacing: 12) {
                    item(tr("Home"), here: here == nil, id: "rail-home") { pick(nil) } figure: {
                        RoundedRectangle(cornerRadius: 10).fill(.quaternary).frame(width: 36, height: 36)
                            .overlay(Text("b").font(.headline))
                    }
                    Divider().frame(width: 24)
                    ScrollView {
                        VStack(spacing: 12) {
                            ForEach(state.spaces, id: \.id) { s in
                                item(s.name, here: here == s.id, id: "rail-\(s.id)") { pick(s.id) } figure: {
                                    SpaceSquare(name: s.name, color: s.color, size: 36)
                                        .overlay(alignment: .topTrailing) { Count(n: Int(s.asks)).offset(x: 8, y: -6) }
                                }
                            }
                            item(tr("New project"), here: false, id: "rail-new", action: newProject) {
                                Image(systemName: "plus").font(.title3).frame(width: 36, height: 36)
                            }
                        }
                    }
                    .scrollIndicators(.hidden)
                    Spacer(minLength: 0)
                    Button(action: settings) { Image(systemName: "gearshape").font(.title3).frame(width: 44, height: 44) }
                        .accessibilityLabel(tr("Settings"))
                        .accessibilityIdentifier("rail-settings")
                }
                .padding(.vertical, 12)
                .frame(width: Self.WIDTH)
                .frame(maxHeight: .infinity)
                .background(.bar)
                .overlay(alignment: .trailing) { Rectangle().fill(Color(.separator)).frame(width: 1) }
                .tint(.primary)
            }
        }
        .task {
            if model == nil { model = ProjectModel(home: home) }
            model?.start()
        }
        .onDisappear { model?.stop() }
    }

    /// A space on the rail: its figure, a rounded mark behind the one that is open.
    private func item(_ label: String, here: Bool, id: String, action: @escaping () -> Void, @ViewBuilder figure: () -> some View) -> some View {
        Button(action: action) {
            figure().frame(width: 48, height: 48)
                .background(here ? AnyShapeStyle(.quaternary) : AnyShapeStyle(.clear), in: .rect(cornerRadius: 12))
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
        .accessibilityAddTraits(here ? [.isSelected] : [])
        .accessibilityIdentifier(id)
    }
}
