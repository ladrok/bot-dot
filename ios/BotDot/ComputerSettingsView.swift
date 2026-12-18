import SwiftUI
import Observation
import UIKit
import BotdotShared

/// Settings → Computer (#2331): the shared layer's ComputerStore and the state it pushes. Which parts show, what they say
/// and what a move asks first are the shared layer's (ComputerSection, OwnPcRules), as on Android.
@MainActor
@Observable
final class ComputerModel {
    private(set) var state: ComputerState?
    let store: ComputerStore
    private var watching: Kotlinx_coroutines_coreJob?

    init(home: HomeStore) {
        store = ComputerStore(home: home)
    }

    func start() {
        guard watching == nil else { return }
        watching = store.watch { [weak self] state in
            MainActor.assumeIsolated { self?.state = state }
        }
        Task { try? await store.load() }
    }

    deinit {
        store.close()
    }

    var section: ComputerSection? { state?.section }
}

/// Settings' Computer row: where the account's computer is, opening its screen; a row that only says the size when the
/// admin chooses it; nothing on a server without a computer to choose.
struct ComputerRow: View {
    let model: ComputerModel

    var body: some View {
        if let section = model.section {
            switch section.kind {
            case .section:
                NavigationLink { ComputerSettingsView(model: model) } label: {
                    LabeledContent(tr("Computer"), value: section.value ?? "")
                }
                .accessibilityIdentifier("computer")
            case .fact:
                LabeledContent(tr("Computer"), value: section.value ?? "")
            default:
                EmptyView()
            }
        }
    }
}

/// Settings → Computer, as Android's section: the account's own boat.dev key with Save and Remove, the own PC (Use another
/// PC, the line to paste with its countdown, Connected or Away with Where and Remove), Where and Size. Each change saves by
/// itself; the own PC is asked again every few seconds while this is open.
struct ComputerSettingsView: View {
    let model: ComputerModel
    @State private var keyText = ""
    @State private var keyBusy = false
    @State private var confirmRemoveKey = false
    @State private var askPlace: String?
    @State private var askEmpty: String?
    @State private var saved = false
    @State private var polling: Kotlinx_coroutines_coreJob?

    var body: some View {
        Form {
            if let state = model.state {
                rows(state, state.section)
            } else {
                ProgressView().frame(maxWidth: .infinity)
            }
        }
        .navigationTitle(tr("Computer"))
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if saved { Text(model.state?.notice ?? tr("Saved")).font(.footnote).foregroundStyle(.secondary) }
        }
        .onAppear { polling?.cancel(cause: nil); polling = model.store.poll() }
        .onDisappear { polling?.cancel(cause: nil); polling = nil }
        .task(id: model.state?.savedAt) {
            guard (model.state?.savedAt ?? 0) > 0 else { return }
            saved = true
            try? await Task.sleep(for: .seconds(2))
            saved = false
        }
        .confirmationDialog(tr("Remove your boat.dev key?"), isPresented: $confirmRemoveKey, titleVisibility: .visible) {
            if ComputerSection.companion.removeKeyAsksMachines(key: model.state?.boatKey) {
                Button(tr("Keep them")) { removeKey("keep") }
                Button(tr("Delete its machines on boat.dev"), role: .destructive) { removeKey("delete") }
            } else {
                Button(tr("Remove"), role: .destructive) { removeKey(nil) }
            }
            Button(tr("Cancel"), role: .cancel) {}
        } message: {
            Text(ComputerSection.companion.removeKeyText(key: model.state?.boatKey))
        }
        .confirmationDialog(askPlace.map { OwnPcRules.shared.doCopyQuestion(to: $0) } ?? "", isPresented: Binding(get: { askPlace != nil }, set: { if !$0 { askPlace = nil } }), titleVisibility: .visible, presenting: askPlace) { to in
            Button(tr("Copy files")) { move(to, copy: true) }
            Button(tr("Start empty")) { move(to, copy: false) }
            if ComputerSection.companion.cancels(from: model.state?.place?.place, to: to) {
                Button(tr("Cancel"), role: .cancel) {}
            }
        }
        .confirmationDialog(askEmpty.map { OwnPcRules.shared.moveQuestion(to: $0) } ?? "", isPresented: Binding(get: { askEmpty != nil }, set: { if !$0 { askEmpty = nil } }), titleVisibility: .visible, presenting: askEmpty) { to in
            Button(tr("Start empty")) { move(to, copy: false) }
            Button(tr("Cancel"), role: .cancel) {}
        }
    }

    @ViewBuilder
    private func rows(_ state: ComputerState, _ section: ComputerSection) -> some View {
        if let error = state.error {
            Text(error).foregroundStyle(.red).accessibilityIdentifier("error")
        }
        if section.boatKey, let key = state.boatKey {
            Section(tr("boat.dev key")) { keyRows(key) }
        }
        if section.ownPc, let pc = state.ownPc {
            Section(tr("Own PC")) { OwnPcRows(model: model, pc: pc, place: section.place, ask: ask) }
        }
        if section.where != nil || section.size != nil {
            Section {
                if let current = section.where {
                    Picker(tr("Where"), selection: Binding(get: { current.place }, set: { to in choose(current.place, to, pcWhere: false) })) {
                        ForEach(options(ComputerPlace.companion.options), id: \.0) { Text($0.1).tag($0.0) }
                    }
                    .accessibilityIdentifier("where")
                }
                if let sizes = section.size {
                    Picker(tr("Size"), selection: Binding(get: { sizes.size }, set: { size in Task { try? await model.store.setSize(size: size) } })) {
                        ForEach(options(sizes.offered), id: \.0) { Text($0.1).tag($0.0) }
                    }
                    .accessibilityIdentifier("size")
                }
            }
        }
    }

    @ViewBuilder
    private func keyRows(_ key: BoatKey) -> some View {
        LabeledContent(tr("boat.dev key"), value: key.stateLine)
        SecureField(key.set ? tr("New boat.dev key") : tr("boat.dev key"), text: $keyText)
            .textInputAutocapitalization(.never)
            .autocorrectionDisabled()
            .accessibilityIdentifier("boat-key")
        HStack {
            Button(tr("Save")) { saveKey() }
                .buttonStyle(.borderedProminent)
                .disabled(keyText.trimmingCharacters(in: .whitespaces).isEmpty || keyBusy)
            if key.set {
                Spacer()
                Button(tr("Remove")) { confirmRemoveKey = true }.buttonStyle(.borderless)
            }
        }
        if !key.set {
            Text(tr("With your own key boat.dev bills you directly for the Boat PC, and you choose where the account's computer is."))
                .font(.footnote).foregroundStyle(.secondary)
        }
    }

    private func saveKey() {
        let key = keyText.trimmingCharacters(in: .whitespaces)
        keyBusy = true
        Task {
            // boat.dev checks it first; why it was refused comes back in the error.
            if (try? await model.store.setBoatKey(key: key))?.boolValue == true { keyText = "" }
            keyBusy = false
        }
    }

    private func removeKey(_ machines: String?) {
        Task { try? await model.store.removeBoatKey(machines: machines) }
    }

    /// A pick of Where: moved at once, or asked first whether the bots' files go along.
    private func choose(_ from: String, _ to: String, pcWhere: Bool) {
        guard to != from else { return }
        ask(from, to, pcWhere)
    }

    private func ask(_ from: String, _ to: String, _ pcWhere: Bool) {
        switch ComputerSection.companion.ask(pcWhere: pcWhere, bots: model.state?.bots, features: model.state?.features, from: from, to: to) {
        case .files: askPlace = to
        case .empty: askEmpty = to
        default: move(to, copy: false)
        }
    }

    private func move(_ to: String, copy: Bool) {
        Task { try? await model.store.move(to: to, copy: copy) }
    }
}

/// The own PC's part (ADR 330, #2127), as Android's OwnPcControls: "Use another PC" says what it means, then shows the line
/// to paste with Copy, its ten minutes and New line, and waits; it turns to Connected with the PC's name, CPUs and memory by
/// itself, or Away since a time, with its own Where (the PC among the choices) and Remove.
private struct OwnPcRows: View {
    let model: ComputerModel
    let pc: OwnPc
    let place: ComputerPlace?
    let ask: (String, String, Bool) -> Void
    @State private var explaining = false
    @State private var busy = false
    @State private var copied = false
    @State private var askRemove = false
    @Environment(\.openURL) private var openURL

    var body: some View {
        Group {
            if pc.linked {
                LabeledContent(tr("Own PC"), value: OwnPcRules.shared.state(pc: pc))
                    .foregroundStyle(OwnPcRules.shared.away(pc: pc) ? .orange : .primary)
                    .accessibilityIdentifier("own-pc-state")
                let facts = OwnPcRules.shared.facts(pc: pc)
                if !facts.isEmpty { Text(facts).font(.footnote).foregroundStyle(.secondary) }
                // The setup of its screens and browsers, in the server's words; red once it failed.
                if let screens = OwnPcRules.shared.screens(pc: pc) {
                    Text(screens).font(.footnote).foregroundStyle(OwnPcRules.shared.screensFailed(pc: pc) ? .red : .secondary)
                }
                if let w = place, w.ownPc {
                    Picker(tr("Where"), selection: Binding(get: { w.place }, set: { to in if to != w.place { ask(w.place, to, true) } })) {
                        ForEach(options(OwnPcRules.shared.places(where: w)), id: \.0) { Text($0.1).tag($0.0) }
                    }
                    .accessibilityIdentifier("own-pc-where")
                }
                Button(tr("Remove"), role: .destructive) { askRemove = true }.disabled(busy)
            } else if !pc.reachable {
                LabeledContent(tr("Own PC"), value: tr("A PC can't reach your botdot yet."))
            } else if let line = model.state?.line {
                lineRows(line)
            } else if explaining {
                Text(tr("The bots will be root on this PC. Use a machine for the bots alone, one you would reinstall: Ubuntu 24.04 Server with 4 GB of memory and 20 GB of disk or more."))
                    .font(.subheadline)
                HStack {
                    Button(tr("Show the line")) { makeLine() }.buttonStyle(.borderedProminent).disabled(busy)
                    Spacer()
                    Button(tr("Cancel")) { explaining = false }.buttonStyle(.borderless)
                }
            } else {
                Button(tr("Use another PC")) { explaining = true }.accessibilityIdentifier("use-another-pc")
            }
        }
        .onChange(of: pc.linked) { _, linked in if linked { explaining = false } }
        .confirmationDialog(OwnPcRules.shared.removeQuestion(pc: pc, where: place), isPresented: $askRemove, titleVisibility: .visible) {
            Button(tr("Remove"), role: .destructive) {
                busy = true
                Task {
                    try? await model.store.removeOwnPc()
                    explaining = false
                    busy = false
                }
            }
            Button(tr("Cancel"), role: .cancel) {}
        }
    }

    @ViewBuilder
    private func lineRows(_ line: OwnPcLine) -> some View {
        LabeledContent(tr("Own PC"), value: tr("Waiting for your PC…"))
        Text(tr("Paste this line in a terminal on that PC:")).font(.subheadline)
        Text(line.line)
            .font(.system(.footnote, design: .monospaced))
            .textSelection(.enabled)
            .padding(10)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(.quaternary, in: RoundedRectangle(cornerRadius: 8))
            .accessibilityIdentifier("own-pc-line")
        HStack {
            Button(copied ? tr("Copied") : tr("Copy")) {
                UIPasteboard.general.string = line.line
                copied = true
                Task { try? await Task.sleep(for: .seconds(1.5)); copied = false }
            }
            .buttonStyle(.bordered)
            if let script = URL(string: line.scriptUrl), !line.scriptUrl.isEmpty {
                Spacer()
                Button(tr("Download the script")) { openURL(script) }.buttonStyle(.borderless)
            }
        }
        HStack {
            // The countdown, every second, while the line shows.
            TimelineView(.periodic(from: .now, by: 1)) { _ in
                Text(model.state?.countdownNow() ?? "").font(.footnote).foregroundStyle(.secondary).monospacedDigit()
            }
            Spacer()
            Button(tr("New line")) { makeLine() }.buttonStyle(.borderless).disabled(busy)
        }
    }

    private func makeLine() {
        guard !busy else { return }
        busy = true
        Task {
            try? await model.store.makeLine()
            busy = false
        }
    }
}

/// A Kotlin list of (id, label) pairs as Swift tuples, for a Picker.
private func options(_ pairs: [KotlinPair<NSString, NSString>]) -> [(String, String)] {
    pairs.map { (($0.first as String?) ?? "", ($0.second as String?) ?? "") }
}
