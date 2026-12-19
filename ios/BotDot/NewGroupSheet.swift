import SwiftUI
import BotdotShared

/// A new group from a bot's chat (GroupMaker, Android's BotPicker under the "+"): a name, one to five other bots, its own
/// category's first, a search past eight of them, and Create. botdot's refusal stands in the sheet in its words, and nothing is made.
struct NewGroupSheet: View {
    let home: HomeStore
    let bot: Bot
    let others: [Bot]
    let onMade: (BotdotShared.Group) -> Void
    @State private var name = ""
    @State private var picked: [String] = []
    @State private var failed: String?
    @State private var busy = false
    @State private var query = ""
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            List {
                Section { TextField(tr("Name"), text: $name) }
                Section {
                    ForEach(GroupMaker.shared.matching(bots: others, query: query), id: \.id) { b in
                        Button { toggle(b.id) } label: {
                            HStack {
                                Circle().fill(ContactRow.tint(b.color)).frame(width: 10, height: 10)
                                Text(b.name).foregroundStyle(.primary)
                                Spacer()
                                if picked.contains(b.id) { Image(systemName: "checkmark").foregroundStyle(.tint) }
                            }
                        }
                        .disabled(!picked.contains(b.id) && picked.count >= Int(GroupMaker.shared.PICKS))
                    }
                } footer: {
                    Text(GroupMaker.shared.hint(n: Int32(picked.count), bot: bot.name))
                }
                if let failed { Text(failed).foregroundStyle(.red) }
            }
            .modifier(PickerSearch(shows: GroupMaker.shared.searches(count: Int32(others.count)), query: $query))
            .navigationTitle(tr("New group"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button(tr("Cancel")) { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button(tr("Create"), action: create).disabled(busy || !GroupMaker.shared.ready(picked: Int32(picked.count)))
                }
            }
        }
    }

    private func toggle(_ id: String) {
        if let i = picked.firstIndex(of: id) { picked.remove(at: i) } else { picked.append(id) }
    }

    private func create() {
        busy = true
        failed = nil
        Task {
            let made = try? await GroupMaker.shared.make(api: home.api, store: home.store, bot: bot.id, picked: picked, name: name)
            busy = false
            if let g = made?.group { dismiss(); onMade(g) } else { failed = made?.failed ?? tr("Couldn't create the group") }
        }
    }
}

/// The picker of bots' search field (New group, Add a bot, a project's Add bot and Add to {team}, the dashed New team),
/// as Android's BotPicker: only past eight bots ([GroupMaker.searches]), filtering the rows by name; a ticked bot stays
/// ticked while it is filtered out.
struct PickerSearch: ViewModifier {
    let shows: Bool
    @Binding var query: String

    func body(content: Content) -> some View {
        if shows {
            content.searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: tr("Search"))
                .onChange(of: query) { let most = Int(GroupMaker.shared.SEARCH_LONGEST); if query.count > most { query = String(query.prefix(most)) } }
        } else {
            content
        }
    }
}
