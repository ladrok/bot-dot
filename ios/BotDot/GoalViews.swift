import SwiftUI
import BotdotShared

/// One goal's face: its name, its number and the one aimed at, a bar in its colour, and a menu with Change (asks the
/// Chief to change it, from a botdot with `objective-change`) and Remove (`objective-remove`), as Android's GoalCard.
struct GoalFace: View {
    let goal: Objective
    /// Change and Remove, each only where botdot has it; with neither there is no menu.
    var onChange: ((Objective) -> Void)? = nil
    var onRemove: ((Objective) -> Void)? = nil

    var body: some View {
        let o = goal
        VStack(alignment: .leading, spacing: 4) {
            HStack(alignment: .top, spacing: 4) {
                Circle().fill(ContactRow.tint(o.color)).frame(width: 8, height: 8).padding(.top, 4)
                Text(o.name).font(.caption).foregroundStyle(.secondary).lineLimit(2)
                Spacer(minLength: 0)
                if onChange != nil || onRemove != nil {
                    Menu {
                        if let onChange { Button(tr("Change")) { onChange(o) } }
                        if let onRemove { Button(tr("Remove"), role: .destructive) { onRemove(o) } }
                    } label: { Image(systemName: "ellipsis").frame(width: 28, height: 20) }
                    .accessibilityLabel(tr("More"))
                    .accessibilityIdentifier("goal-menu-\(o.id)")
                }
            }
            (Text(CompanyFloor.shared.num(d: o.current)).font(.headline) + Text(" / " + CompanyFloor.shared.num(d: o.target)).font(.caption).foregroundStyle(.tertiary))
            // A bar in its colour, as wide as the face is (drawn by hand, not a ProgressView, so it renders in a test too).
            Capsule().fill(.quaternary).frame(height: 6)
                .overlay(alignment: .leading) {
                    GeometryReader { g in Capsule().fill(ContactRow.tint(o.color)).frame(width: g.size.width * CGFloat(CompanyFloor.shared.ratio(o: o))) }
                }
                .accessibilityElement()
                .accessibilityLabel(CompanyFloor.shared.num(d: o.current) + " / " + CompanyFloor.shared.num(d: o.target))
        }
    }
}

/// A goal as a tile of an arranged board: its own card, at the full width its tile gives it.
struct GoalCard: View {
    let goal: Objective
    var onChange: ((Objective) -> Void)? = nil
    var onRemove: ((Objective) -> Void)? = nil

    var body: some View {
        GoalFace(goal: goal, onChange: onChange, onRemove: onRemove)
            .padding(12)
            .frame(maxWidth: .infinity, alignment: .topLeading)
            .background(.quaternary.opacity(0.5), in: .rect(cornerRadius: 12))
            .accessibilityIdentifier("goal-\(goal.id)")
    }
}

/// The objectives of a board never arranged: two to a line in one box.
struct Goals: View {
    let goals: [Objective]
    var onChange: ((Objective) -> Void)? = nil
    var onRemove: ((Objective) -> Void)? = nil

    var body: some View {
        LazyVGrid(columns: [GridItem(.flexible(), alignment: .topLeading), GridItem(.flexible(), alignment: .topLeading)], alignment: .leading, spacing: 12) {
            ForEach(goals, id: \.id) { o in GoalFace(goal: o, onChange: onChange, onRemove: onRemove) }
        }
        .padding(12)
        .background(.quaternary.opacity(0.5), in: .rect(cornerRadius: 12))
    }
}

/// What should change in a goal, sent to the Chief (#820; Android's GoalAskSheet): its name over a field, and Send. The
/// id of the Chief chat it started opens.
struct GoalAskSheet: View {
    let goal: Objective
    /// The text sent: the id of the Chief chat it started, "" when it did not go (the page says why).
    let onSend: (String) async -> String
    let onOpen: (String) -> Void
    @State private var text = ""
    @State private var sending = false
    @FocusState private var focused: Bool
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            VStack(alignment: .leading, spacing: 12) {
                Text(goal.name).font(.headline).lineLimit(1)
                TextField(TileAsk.shared.PLACEHOLDER, text: $text, axis: .vertical)
                    .lineLimit(3...8)
                    .focused($focused)
                    .accessibilityIdentifier("goal-ask-text")
                Spacer(minLength: 0)
            }
            .padding()
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button(tr("Cancel")) { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button(tr("Send"), action: send)
                        .disabled(text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || sending)
                        .accessibilityIdentifier("goal-ask-send")
                }
            }
            .navigationBarTitleDisplayMode(.inline)
        }
        .onAppear { focused = true }
        .presentationDetents([.medium])
    }

    private func send() {
        sending = true
        Task {
            let chat = await onSend(text)
            sending = false
            if !chat.isEmpty { dismiss(); onOpen(chat) }
        }
    }
}
