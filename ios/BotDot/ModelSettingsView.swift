import SwiftUI
import BotdotShared

/// Settings → Models with Advanced on, as Android's ModelSelections (#2309, #2328): Selected models (the Default model,
/// its Reasoning level and, from a server that has it, the Background model) with Refresh model list beside them, and
/// the bots with their own model or level, each opening its settings, then Accounts and keys (AccountsKeysView). What each row says is the shared
/// AppSettingsState's; opening it reads the bots and a connected provider's model list again (AppSettingsDesk.openModels),
/// and coming back to it the bots.
struct ModelSettingsView: View {
    let home: HomeStore
    let model: SettingsModel
    let figure: FigureDef?
    @State private var opened = false

    var body: some View {
        Form {
            if let state = model.state {
                if let error = state.error {
                    Text(error).foregroundStyle(.red)
                }
                selected(state)
                ownModels(state)
                // Accounts and keys, under the models as on Android (#2329): a connection made there adds its models.
                Section {
                    NavigationLink(tr("Accounts and keys")) { AccountsKeysView(api: home.api) { Task { await model.reload() } } }
                        .accessibilityIdentifier("accounts-keys")
                }
            }
        }
        .navigationTitle(tr("Models"))
        .navigationBarTitleDisplayMode(.inline)
        .onAppear {
            // Not tied to the screen's appearance: a picker or a bot's settings pushed over it does not cancel the
            // model list's read, and coming back reads only the bots again.
            if opened {
                Task { await model.readBots() }
            } else {
                opened = true
                Task { await model.openModels() }
            }
        }
    }

    @ViewBuilder
    private func selected(_ state: AppSettingsState) -> some View {
        Section {
            ModelPickerLink(label: tr("Default model"), selected: state.defaultModel, shown: state.defaultModelLabel,
                            options: state.models) { id in Task { await model.setModel(id) } }
                .accessibilityIdentifier("default-model")
            if state.showsEffort {
                Picker(tr("Reasoning level"), selection: Binding(get: { state.effort }, set: { v in Task { await model.setEffort(v) } })) {
                    ForEach(state.efforts, id: \.id) { Text($0.label).tag($0.id) }
                }
            }
            if state.showsBackgroundModel {
                ModelPickerLink(label: tr("Background model"), selected: state.backgroundModel, shown: state.backgroundModelLabel,
                                options: state.backgroundModels) { id in Task { await model.setBackgroundModel(id) } }
                    .accessibilityIdentifier("background-model")
            }
            if !state.modelStatus.isEmpty {
                Text(state.modelStatus).font(.footnote).foregroundStyle(.secondary)
            }
        } header: {
            HStack {
                Text(tr("Selected models"))
                Spacer()
                if let refresh = state.refreshLabel {
                    Button { Task { await model.refreshModels() } } label: {
                        Label(refresh, systemImage: "arrow.clockwise").textCase(nil)
                    }
                    .font(.footnote)
                    .disabled(state.refreshing)
                    .accessibilityIdentifier("refresh-models")
                }
            }
        }
    }

    @ViewBuilder
    private func ownModels(_ state: AppSettingsState) -> some View {
        Section(tr("Bots with their own model or level")) {
            if state.ownModelBots.isEmpty {
                Text(tr("None")).foregroundStyle(.secondary)
            } else {
                ForEach(state.ownModelBots, id: \.id) { bot in
                    NavigationLink {
                        BotSettingsView(home: home, botId: bot.id, figure: figure)
                    } label: {
                        LabeledContent(bot.name, value: bot.summary)
                    }
                }
            }
        }
    }
}

/// A model's row: its name, the chosen model's and a chevron; a tap opens every model to pick one from, grouped by
/// provider and searchable from a dozen on, as Android's ModelOptions.
private struct ModelPickerLink: View {
    let label: String
    let selected: String
    let shown: String
    let options: [Option]
    let pick: (String) -> Void

    var body: some View {
        NavigationLink {
            ModelPickerList(title: label, selected: selected, options: options, pick: pick)
        } label: {
            LabeledContent(label, value: shown)
        }
    }
}

private struct ModelPickerList: View {
    let title: String
    let selected: String
    let options: [Option]
    let pick: (String) -> Void
    @State private var query = ""
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        let shown = AppSettingsRules.shared.searchModels(options: options, query: query)
        List {
            if shown.isEmpty {
                Text(tr("No models match your search.")).foregroundStyle(.secondary)
            }
            ForEach(Array(runs(shown).enumerated()), id: \.offset) { _, run in
                Section {
                    ForEach(run.options, id: \.id) { o in
                        Button {
                            pick(o.id)
                            dismiss()
                        } label: {
                            HStack {
                                Text(o.label)
                                Spacer()
                                if o.id == selected { Image(systemName: "checkmark").foregroundStyle(Color.accentColor) }
                            }
                        }
                        .foregroundStyle(.primary)
                        .accessibilityAddTraits(o.id == selected ? .isSelected : [])
                    }
                } header: {
                    if let group = run.group { Text(group) }
                }
            }
        }
        .navigationTitle(title)
        .navigationBarTitleDisplayMode(.inline)
        .modifier(ModelSearch(query: $query, on: AppSettingsRules.shared.searchesModels(count: Int32(options.count))))
    }

    /// The models in their order, a heading where the provider changes.
    private func runs(_ options: [Option]) -> [(group: String?, options: [Option])] {
        var out: [(group: String?, options: [Option])] = []
        for o in options {
            let group = (o.group?.isEmpty == false) ? o.group : nil
            if let last = out.last, last.group == group {
                out[out.count - 1].options.append(o)
            } else {
                out.append((group, [o]))
            }
        }
        return out
    }
}

private struct ModelSearch: ViewModifier {
    @Binding var query: String
    let on: Bool

    func body(content: Content) -> some View {
        if on {
            content.searchable(text: $query, prompt: tr("Search models"))
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
        } else {
            content
        }
    }
}
