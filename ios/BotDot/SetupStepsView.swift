import SwiftUI
import BotdotShared

/// The About and Team steps of a setup started without the conversation (Android's AboutStep and TeamStep): the step
/// bar, then the step on screen. What each shows and sends is the shared layer's (SetupSteps, CompanySetupDesk).
struct SetupStepsPage: View {
    let model: CompanySetupModel
    let state: SetupState
    let steps: StepsState
    let figure: FigureDef?

    var body: some View {
        VStack(spacing: 0) {
            StepBar(tabs: state.bar) { model.stepTo($0) }
            if let about = steps.about { AboutStepView(model: model, about: about) }
            else if let team = steps.team { TeamStepView(model: model, state: state, team: team, figure: figure) }
            Spacer(minLength: 0)
        }
        .toolbar {
            if steps.about?.back == true {
                ToolbarItem(placement: .topBarLeading) {
                    Button { model.steps.back() } label: { Image(systemName: "chevron.backward") }.accessibilityLabel(tr("Back"))
                }
            }
        }
        .navigationBarBackButtonHidden(steps.about?.back == true)
    }
}

/// About, Team, Start as a bar of three, as the shared layer hands it: what is done and where the setup is; About and
/// Team open their step.
struct StepBar: View {
    let tabs: [StepTab]
    let onStep: (String) -> Void

    var body: some View {
        HStack(spacing: 8) {
            ForEach(tabs, id: \.key) { t in
                Button { onStep(t.key) } label: {
                    VStack(alignment: .leading, spacing: 8) {
                        Capsule().fill(t.done ? Color.primary : Color.secondary.opacity(0.3)).frame(height: 3)
                        Text(t.label).font(.caption).foregroundStyle(t.on ? .primary : .secondary)
                    }
                }
                .buttonStyle(.plain)
                .disabled(!t.tappable)
                .accessibilityIdentifier("step-\(t.key)")
            }
        }
        .padding(.horizontal, 16).padding(.vertical, 8)
    }
}

/// A step's page: what scrolls, and its foot (Back or Skip on the left, the step's button on the right) under it.
struct StepPage<Content: View, Left: View, Right: View>: View {
    @ViewBuilder let content: () -> Content
    @ViewBuilder let left: () -> Left
    @ViewBuilder let right: () -> Right

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) { content() }
                .padding(16)
                .frame(maxWidth: 720, alignment: .leading)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
        .safeAreaInset(edge: .bottom) {
            HStack { left(); Spacer(); right() }
                .padding(.horizontal, 16).padding(.vertical, 10)
                .background(.bar)
        }
    }
}

// MARK: - About

/// The About step (#670): the Chief reads the site or the idea; a new idea's questions with chips, one a screen, its
/// stories, the delivery date and the review; a site's review. Each answer is saved as it is given.
struct AboutStepView: View {
    let model: CompanySetupModel
    let about: AboutStepState

    private var steps: SetupSteps { model.steps }

    var body: some View {
        switch about.screen {
        case "reading": reading
        case "question": question
        case "stories": stories
        case "delivery": delivery
        default: review
        }
    }

    private var reading: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                Text(about.title).font(.title2.bold())
                if about.named { Text(about.start).foregroundStyle(.secondary) }
                ForEach(about.sources, id: \.id) { (s: CompanySource) in
                    Label(s.name, systemImage: s.kind == "link" ? "link" : "doc").font(.subheadline).lineLimit(1)
                }
                if about.readFailed {
                    Button(tr("Try again")) { steps.retryRead() }.buttonStyle(.borderedProminent).accessibilityIdentifier("setup-retry")
                } else {
                    ProgressView().frame(maxWidth: .infinity).padding(.vertical, 24).accessibilityLabel(tr("Working"))
                }
            }
            .padding(16).frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    private var question: some View {
        StepPage {
            Ticks(count: Int(about.ticks), at: Int(about.tick))
            if let previous = about.previous { PreviousChip(text: previous) }
            if about.titleWaiting { Skeleton(width: 260, height: 28) } else { Text(about.title).font(.title2.bold()) }
            if about.chipsWaiting { SkeletonChips() }
            ChipQuestion(chips: about.chips, onPick: { steps.pick(chip: $0) }, onWrite: { steps.write(typed: $0) })
                .id(about.title)
        } left: {
            Button(tr("Skip")) { steps.skip() }
        } right: {
            NextButton(on: about.nextOn) { steps.next() }
        }
    }

    @State private var story = ""

    private var stories: some View {
        StepPage {
            Ticks(count: Int(about.ticks), at: Int(about.tick))
            if let previous = about.previous { PreviousChip(text: previous) }
            HStack(spacing: 6) {
                Text(tr("I want my"))
                Button { steps.chooseWho() } label: {
                    HStack(spacing: 2) { Text(about.whoLabel); Image(systemName: "chevron.down").font(.caption) }
                        .padding(.horizontal, 8).background(.quaternary, in: .rect(cornerRadius: 6))
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("setup-who")
                Text(tr("to…"))
            }
            .font(.title2.bold())
            if about.choosingWho {
                ChipQuestion(chips: about.whoChips, onPick: { steps.pickWho(who: $0, typed: false) }, onWrite: { steps.pickWho(who: $0, typed: true) })
            }
            AskField(text: $story, label: tr("I want my") + " " + about.whoLabel + " " + tr("to…"), button: tr("Add"), limit: 200) {
                steps.addStory(text: story); story = ""
            }
            if !about.ideas.isEmpty {
                ChipFlow {
                    ForEach(about.ideas, id: \.self) { t in Chip(text: t, on: false, icon: "plus") { steps.addStory(text: t) } }
                }
            }
            ForEach(Array(about.stories.enumerated()), id: \.offset) { gi, g in
                VStack(alignment: .leading, spacing: 6) {
                    Text(g.label).font(.caption).foregroundStyle(.secondary)
                    ForEach(Array(g.items.enumerated()), id: \.offset) { si, s in
                        HStack(spacing: 8) {
                            Text("\(si + 1)").font(.caption).foregroundStyle(.tertiary).frame(width: 18, alignment: .leading)
                            Text(s.text).frame(maxWidth: .infinity, alignment: .leading)
                            Button { steps.flipStory(group: Int32(gi), story: Int32(si)) } label: {
                                Text(s.start ? tr("Start") : tr("Later")).font(.caption)
                                    .padding(.horizontal, 12).padding(.vertical, 8)
                                    .foregroundStyle(s.start ? Color(uiColor: .systemBackground) : .secondary)
                                    .background(s.start ? AnyShapeStyle(Color.primary) : AnyShapeStyle(.quaternary), in: .capsule)
                            }
                            .buttonStyle(.plain)
                            Button { steps.dropStory(group: Int32(gi), story: Int32(si)) } label: { Image(systemName: "xmark") }
                                .buttonStyle(.borderless).accessibilityLabel(tr("Remove"))
                        }
                    }
                }
            }
            if !about.choosingWho { Chip(text: tr("I want my…"), on: false, icon: "plus") { steps.chooseWho() } }
        } left: {
            Button(tr("Skip")) { steps.storiesDone() }
        } right: {
            NextButton(on: true) { steps.storiesDone() }
        }
    }

    private var delivery: some View {
        StepPage {
            Ticks(count: Int(about.ticks), at: Int(about.tick))
            Text(about.title).font(.title2.bold())
            DeliveryChips(chips: about.delivery, steps: steps)
        } left: {
            Button(tr("Skip")) { steps.skipDelivery() }
        } right: {
            NextButton(on: about.nextOn) { steps.deliveryDone() }
        }
    }

    private var review: some View {
        StepPage {
            if about.ticks > 0 { Ticks(count: Int(about.ticks), at: Int(about.tick)) }
            Text(about.title).font(.title2.bold())
            if about.swotShown { SwotGrid(swot: about.swot) }
            VStack(spacing: 0) {
                ForEach(Array(about.rows.enumerated()), id: \.element.key) { n, row in
                    if n > 0 { Divider() }
                    ReviewRowView(row: row, steps: steps)
                }
            }
            .background(.quaternary.opacity(0.5), in: .rect(cornerRadius: 12))
        } left: {
            EmptyView()
        } right: {
            Button { steps.buildTeam() } label: { Label(tr("Build my team"), systemImage: "arrow.right").labelStyle(TrailingIcon()) }
                .buttonStyle(.borderedProminent)
                .accessibilityIdentifier("setup-build-team")
        }
    }
}

/// One row of the review: its label over its answer; a tap opens what changes it, another closes it.
struct ReviewRowView: View {
    let row: ReviewLine
    let steps: SetupSteps
    @State private var typed = ""

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Button { typed = row.answer; steps.openRow(key: row.key) } label: {
                VStack(alignment: .leading, spacing: 4) {
                    Text(row.label).font(.caption).foregroundStyle(row.wanted ? .orange : .secondary)
                    if !row.open {
                        Text(shown ?? "—").foregroundStyle(shown == nil ? .tertiary : .primary).multilineTextAlignment(.leading)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .contentShape(.rect)
            }
            .buttonStyle(.plain)
            .accessibilityHint(tr("Change"))
            .accessibilityIdentifier("review-\(row.key)")
            if row.open { editor.padding(.vertical, 8) }
        }
        .padding(.horizontal, 16).padding(.vertical, 12)
    }

    /// The answer, the delivery's day in the phone's words.
    private var shown: String? {
        if let day = row.day, let date = ISODay.date(day) { return date.formatted(date: .abbreviated, time: .omitted) }
        return row.value
    }

    @ViewBuilder
    private var editor: some View {
        if row.waiting { SkeletonChips() }
        switch row.editor {
        case "delivery": DeliveryChips(chips: row.delivery, steps: steps)
        case "field":
            AskField(text: $typed, label: row.question, button: tr("Save"), limit: 300, focus: true) { steps.answerRow(key: row.key, typed: typed) }
        default:
            ChipQuestion(chips: row.chips, icon: "plus", onPick: { steps.rowPick(key: row.key, chip: $0) }, onWrite: { steps.rowWrite(key: row.key, typed: $0) })
        }
    }
}

/// The delivery date's chips (#800): the presets, Pick a date (the calendar) and Indefinite.
struct DeliveryChips: View {
    let chips: [DeliveryChip]
    let steps: SetupSteps
    @State private var picking = false
    @State private var day = Date()

    var body: some View {
        ChipFlow {
            ForEach(chips, id: \.key) { c in
                Chip(text: label(c), on: c.on, icon: icon(c.key)) {
                    if c.key == ProjectDelivery.shared.PICK {
                        day = c.opens.flatMap(ISODay.date) ?? Date()
                        picking = true
                    } else {
                        steps.deliver(key: c.key)
                    }
                }
                .accessibilityIdentifier("delivery-\(c.key)")
            }
        }
        .sheet(isPresented: $picking) {
            NavigationStack {
                DatePicker(tr("Pick a date"), selection: $day, displayedComponents: .date).datePickerStyle(.graphical).padding()
                    .toolbar {
                        ToolbarItem(placement: .cancellationAction) { Button(tr("Cancel")) { picking = false } }
                        ToolbarItem(placement: .confirmationAction) { Button(tr("Save")) { steps.deliverOn(day: ISODay.string(day)); picking = false } }
                    }
            }
            .presentationDetents([.medium, .large])
        }
    }

    private func label(_ c: DeliveryChip) -> String {
        if let d = c.day, let date = ISODay.date(d) { return date.formatted(date: .abbreviated, time: .omitted) }
        return c.label
    }

    private func icon(_ key: String) -> String? {
        switch key {
        case ProjectDelivery.shared.PICK: "calendar"
        case ProjectDelivery.shared.NONE: "infinity"
        default: nil
        }
    }
}

/// The SWOT of a new idea: four cells, each its word in its colour over what it holds, then the one first test; empty
/// cells while the Chief writes it.
struct SwotGrid: View {
    let swot: Swot?

    var body: some View {
        VStack(spacing: 4) {
            Grid(horizontalSpacing: 4, verticalSpacing: 4) {
                GridRow {
                    cell(tr("Strengths"), swot?.strengths ?? [], .green)
                    cell(tr("Weaknesses"), swot?.weaknesses ?? [], .orange)
                }
                GridRow {
                    cell(tr("Opportunities"), swot?.opportunities ?? [], .blue)
                    cell(tr("Threats"), swot?.threats ?? [], .red)
                }
            }
            if let test = swot?.firstTest, !test.isEmpty {
                Label(test, systemImage: "play.fill").font(.subheadline)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(12).background(.quaternary.opacity(0.5), in: .rect(cornerRadius: 12))
            }
        }
    }

    private func cell(_ label: String, _ list: [String], _ tint: Color) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(label).font(.subheadline.weight(.semibold)).foregroundStyle(tint)
            ForEach(list, id: \.self) { Text($0).font(.subheadline) }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .padding(16)
        .background(.quaternary.opacity(0.5), in: .rect(cornerRadius: 12))
    }
}

// MARK: - Team

/// The Team step (#671): the Chief's proposed bots as cards the owner edits (rename, remove, Routines, Asks first,
/// Connect), Add a bot and Add existing bot, Change the team… with Undo, the starter board, Never without asking, the
/// project's memory, and Create N bots.
struct TeamStepView: View {
    let model: CompanySetupModel
    let state: SetupState
    let team: TeamStepState
    let figure: FigureDef?
    @State private var draft = ""

    private var steps: SetupSteps { model.steps }

    var body: some View {
        if team.proposing { proposing } else { cards }
    }

    private var proposing: some View {
        VStack(spacing: 16) {
            if !team.failed.isEmpty {
                Text(team.failed).foregroundStyle(.secondary)
                Button(tr("Try again")) { steps.retryPropose() }.buttonStyle(.borderedProminent)
            } else {
                ProgressView()
                Text(team.wait).multilineTextAlignment(.center)
            }
        }
        .padding(24)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private var cards: some View {
        StepPage {
            ForEach(team.cards, id: \.key) { (b: SetupBotCard) in
                SetupBotCardView(card: b, asks: team.asks, model: model, figure: figure)
            }
            Chip(text: tr("Add a bot"), on: false, icon: "plus") { draft = tr("Add a bot that ") }
            panel(nil) {
                Chip(text: tr("Add existing bot"), on: false, icon: "plus") { steps.adding() }
                if team.adding { existing }
                ForEach(Array(state.teamChat.enumerated()), id: \.offset) { _, line in
                    HStack(alignment: .top) {
                        Text(line.text).font(.subheadline).foregroundStyle(line.who == "you" ? .secondary : .primary)
                        Spacer(minLength: 0)
                        if line.undo && state.canUndo { Button(tr("Undo")) { Task { await model.undo() } }.buttonStyle(.borderless) }
                    }
                }
                AskField(text: $draft, label: tr("Change the team…"), button: tr("Send"), limit: 300, busy: state.sending) {
                    let typed = draft
                    Task { if await model.changeTeam(typed) { draft = "" } }
                }
            }
            if !state.starter.isEmpty {
                panel(tr("Board")) {
                    ForEach(state.starter, id: \.key) { (r: StarterRow) in
                        Toggle(isOn: Binding(get: { r.on }, set: { model.tick(r.key, $0) })) {
                            Label(r.label, systemImage: r.goal ? "scope" : "chart.bar").font(.subheadline)
                        }
                    }
                }
            }
            if !state.never.isEmpty {
                panel(tr("Never without asking")) {
                    ForEach(Array(state.never.enumerated()), id: \.offset) { i, t in
                        HStack {
                            Label(t, systemImage: "lock").font(.subheadline)
                            Spacer(minLength: 0)
                            Button { model.removeNever(i) } label: { Image(systemName: "xmark") }.buttonStyle(.borderless).accessibilityLabel(tr("Remove"))
                        }
                    }
                }
            }
            panel(tr("Project memory")) { Text(team.facts).font(.subheadline) }
        } left: {
            Button(tr("Back")) { model.back() }
        } right: {
            Button { let review = state.company?.creationReview; Task { _ = await model.approve(review) } } label: {
                if state.creating { ProgressView() } else { Text(state.approve).bold() }
            }
            .buttonStyle(.borderedProminent)
            .disabled(!state.approveOn)
            .accessibilityIdentifier("setup-approve")
        }
    }

    /// The account's bots, each with Duplicate, or Added when its copy is in the team.
    private var existing: some View {
        ForEach(team.existing, id: \.id) { (b: ExistingBot) in
            HStack(spacing: 12) {
                BotHead(figure: figure, color: b.color, outfit: b.outfit, size: 28)
                VStack(alignment: .leading) {
                    Text(b.name).font(.subheadline.weight(.semibold))
                    if !b.description_.isEmpty { Text(b.description_).font(.caption).foregroundStyle(.secondary).lineLimit(1) }
                }
                Spacer(minLength: 0)
                if b.added { Text(tr("Added")).font(.caption).foregroundStyle(.secondary) }
                else { Button(tr("Duplicate")) { Task { await model.duplicate(b.id) } }.buttonStyle(.borderless) }
            }
        }
    }

    private func panel<Content: View>(_ title: String?, @ViewBuilder _ content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            if let title { Text(title).font(.caption).foregroundStyle(.secondary) }
            content()
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(.quaternary.opacity(0.5), in: .rect(cornerRadius: 12))
    }
}

/// One proposed bot, on the Team step and on the review of a first step with the Chief: its name (renamed in place),
/// with the Chief its main assignment, allowed tools and schedule, what it owns, the apps it connects, its routine with
/// its switch, what it reaches, when it asks first, and its preview line with Connect and the Vault's gaps. One of the owner's bots
/// that joins as it is shows its head, name and description, and Remove.
struct SetupBotCardView: View {
    let card: SetupBotCard
    let asks: [SetupOption]
    let model: CompanySetupModel
    let figure: FigureDef?
    @State private var renaming = false
    @State private var name = ""
    @State private var gap: SetupGap?
    @State private var entries: [VaultItem] = []
    @Environment(\.openURL) private var openURL

    private var steps: SetupSteps { model.steps }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .top, spacing: 12) {
                BotHead(figure: figure, color: card.color, outfit: card.outfit, size: 40)
                VStack(alignment: .leading, spacing: 2) {
                    HStack(spacing: 4) {
                        Text(card.name).font(.headline)
                        if !card.existing {
                            Button { name = card.name; renaming = true } label: { Image(systemName: "pencil") }
                                .buttonStyle(.borderless).accessibilityLabel(tr("Rename"))
                        }
                    }
                    if !card.description_.isEmpty { Text(card.description_).font(.caption).foregroundStyle(.secondary) }
                }
                Spacer(minLength: 0)
                Button { model.remove(card.key) } label: { Image(systemName: "trash") }.buttonStyle(.borderless).accessibilityLabel(tr("Remove"))
            }
            if !card.existing { details }
        }
        .padding(16)
        .background(.quaternary.opacity(0.5), in: .rect(cornerRadius: 12))
        .accessibilityIdentifier("setup-bot-\(card.key)")
        .alert(tr("Rename"), isPresented: $renaming) {
            TextField(tr("Name"), text: $name)
            Button(tr("Save")) { model.rename(card.key, String(name.prefix(60))) }
            Button(tr("Cancel"), role: .cancel) {}
        }
        .confirmationDialog(gap?.label ?? "", isPresented: Binding(get: { gap != nil }, set: { if !$0 { gap = nil } }), titleVisibility: .visible) {
            ForEach(entries, id: \.id) { (e: VaultItem) in
                Button(e.name) { if let g = gap { steps.fill(key: card.key, kind: g.kind, need: g.need, id: e.id) }; gap = nil }
            }
            Button(tr("Cancel"), role: .cancel) { gap = nil }
        }
    }

    @ViewBuilder
    private var details: some View {
        // What it is made with, shown before a conversational project's first step is approved (Android's
        // CreationBotDetails, #2450).
        if let assignment = card.assignment {
            words(tr("Main assignment"), assignment)
            line(tr("Allowed tools")) { if card.tools.isEmpty { none } else { ForEach(card.tools, id: \.self) { Tag(text: $0) } } }
            if let schedule = card.schedule { words(tr("Schedule"), schedule) }
        }
        line(tr("Owns")) { if card.owns.isEmpty { none } else { ForEach(card.owns, id: \.self) { Tag(text: $0) } } }
        line(tr("Connects")) {
            if card.connects.isEmpty { none } else { ForEach(card.connects, id: \.text) { Tag(text: $0.text, off: $0.off, icon: "link") } }
        }
        line(tr("Routines"), flow: false) {
            if card.routines.isEmpty { none } else {
                Toggle(isOn: Binding(get: { card.routinesOn }, set: { steps.routines(key: card.key, on: $0) })) {
                    Text(card.routines).font(.subheadline)
                }
                .accessibilityIdentifier("routines-\(card.key)")
            }
        }
        if card.computer || !card.access.isEmpty {
            line(tr("Access")) {
                if card.computer { Tag(text: tr("Computer"), icon: "desktopcomputer") }
                ForEach(card.access, id: \.text) { Tag(text: $0.text, off: $0.off, icon: "key") }
            }
        }
        if let asksFirst = card.asksFirst {
            line(tr("Asks first"), flow: false) {
                Picker(tr("Asks first"), selection: Binding(get: { asksFirst }, set: { steps.asksFirst(key: card.key, value: $0) })) {
                    ForEach(asks, id: \.key) { Text($0.label).tag($0.key) }
                }
                .pickerStyle(.menu)
                .labelsHidden()
                .accessibilityIdentifier("asks-\(card.key)")
            }
        }
        if card.previewShown { preview }
    }

    private var preview: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .top) {
                Text(card.previewLabel).font(.caption).foregroundStyle(.secondary).frame(width: 84, alignment: .leading)
                Text(card.preview).font(.subheadline).fixedSize(horizontal: false, vertical: true)
            }
            ForEach(card.connect, id: \.key) { (app: SetupOption) in
                Button(app.label) { Task { if let url = await model.connect(app.key) { openURL(url) } } }.buttonStyle(.borderless)
            }
            ForEach(card.gaps, id: \.label) { (g: SetupGap) in
                Button(g.label) {
                    Task {
                        guard let found = await model.pickable(g.kind) else { return }
                        entries = found
                        gap = g
                    }
                }
                .buttonStyle(.borderless)
            }
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(.background.opacity(0.6), in: .rect(cornerRadius: 10))
    }

    private var none: some View { Text(tr("None")).font(.subheadline).foregroundStyle(.tertiary) }

    /// A line of the card: its label, then its words, wrapped.
    private func words(_ label: String, _ text: String) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            Text(label).font(.caption).foregroundStyle(.secondary).frame(width: 84, alignment: .leading)
            Text(text).font(.subheadline).frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    /// A line of the card: its label, then its tags in lines ([flow]) or its one control.
    private func line<Content: View>(_ label: String, flow: Bool = true, @ViewBuilder _ content: () -> Content) -> some View {
        HStack(alignment: flow ? .firstTextBaseline : .center, spacing: 8) {
            Text(label).font(.caption).foregroundStyle(.secondary).frame(width: 84, alignment: .leading)
            if flow { ChipFlow { content() }.frame(maxWidth: .infinity, alignment: .leading) }
            else { content().frame(maxWidth: .infinity, alignment: .leading) }
        }
    }
}

// MARK: - Shared pieces of the steps

/// The ticks under the step bar: one a screen of a new idea's, those done grey, the one on screen full.
struct Ticks: View {
    let count: Int
    let at: Int

    var body: some View {
        HStack(spacing: 8) {
            ForEach(0..<max(count, 0), id: \.self) { i in
                Capsule().fill(i == at ? Color.primary : i < at ? Color.secondary : Color.secondary.opacity(0.25)).frame(height: 3)
            }
        }
        .accessibilityHidden(true)
    }
}

/// The answer a question builds on, as a small chip over it.
struct PreviousChip: View {
    let text: String

    var body: some View {
        Label(text, systemImage: "checkmark").font(.subheadline).foregroundStyle(.secondary).lineLimit(1)
            .padding(.horizontal, 12).padding(.vertical, 8)
            .background(.quaternary.opacity(0.5), in: .capsule)
    }
}

/// A chip: [on] filled with a tick, else plain.
struct Chip: View {
    let text: String
    let on: Bool
    var icon: String? = nil
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 6) {
                if let shown = on ? "checkmark" : icon { Image(systemName: shown).font(.caption) }
                Text(text).font(.subheadline)
            }
            .padding(.horizontal, 12).padding(.vertical, 8)
            .foregroundStyle(on ? Color(uiColor: .systemBackground) : .primary)
            .background(on ? AnyShapeStyle(Color.primary) : AnyShapeStyle(.quaternary), in: .capsule)
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(on ? .isSelected : [])
    }
}

/// A chip question: the Chief's chips and the owner's own, picked by a tap; "Write your own" turns into a field where
/// Add makes a chip.
struct ChipQuestion: View {
    let chips: [SetupChip]
    var icon: String? = nil
    let onPick: (String) -> Void
    let onWrite: (String) -> Void
    @State private var writing = false
    @State private var typed = ""

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            ChipFlow {
                ForEach(chips, id: \.text) { c in Chip(text: c.label, on: c.on, icon: icon) { onPick(c.text) } }
                if !writing { Chip(text: tr("Write your own"), on: false, icon: "pencil") { writing = true } }
            }
            if writing {
                AskField(text: $typed, label: tr("Write your own"), button: tr("Add"), limit: 120, focus: true) {
                    onWrite(typed); typed = ""; writing = false
                }
            }
        }
    }
}

/// One line to type in with its button beside it: Return or the button sends.
struct AskField: View {
    @Binding var text: String
    let label: String
    let button: String
    let limit: Int
    var busy = false
    var focus = false
    let onGo: () -> Void
    @FocusState private var focused: Bool

    var body: some View {
        HStack(spacing: 8) {
            TextField(label, text: $text).textFieldStyle(.roundedBorder).focused($focused).submitLabel(.done)
                .onSubmit { if !blank { onGo() } }
                .onChange(of: text) { _, n in if n.count > limit { text = String(n.prefix(limit)) } }
                .disabled(busy)
            if busy { ProgressView() } else { Button(button, action: onGo).buttonStyle(.bordered).disabled(blank) }
        }
        .onAppear { if focus { focused = true } }
    }

    private var blank: Bool { text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
}

/// A tag on a bot's card: [off] faint (not connected, no Vault entry yet).
struct Tag: View {
    let text: String
    var off = false
    var icon: String? = nil

    var body: some View {
        HStack(spacing: 4) {
            if let icon { Image(systemName: icon).font(.caption2) }
            Text(text).font(.caption)
        }
        .foregroundStyle(off ? .tertiary : .primary)
        .padding(.horizontal, 8).padding(.vertical, 4)
        .background(.quaternary.opacity(0.6), in: .rect(cornerRadius: 6))
    }
}

/// The step's Next: an arrow after its word, off until something is picked.
struct NextButton: View {
    let on: Bool
    let action: () -> Void

    var body: some View {
        Button(action: action) { Label(tr("Next"), systemImage: "arrow.right").labelStyle(TrailingIcon()) }
            .buttonStyle(.borderedProminent)
            .disabled(!on)
            .accessibilityIdentifier("setup-next")
    }
}

/// A label with its icon after its words.
struct TrailingIcon: LabelStyle {
    func makeBody(configuration: Configuration) -> some View {
        HStack(spacing: 6) { configuration.title; configuration.icon }
    }
}

/// Grey shapes in the place of what the Chief writes, while it does.
struct Skeleton: View {
    let width: CGFloat
    let height: CGFloat

    var body: some View {
        RoundedRectangle(cornerRadius: 6).fill(.quaternary).frame(width: width, height: height)
            .accessibilityLabel(tr("Working"))
    }
}

struct SkeletonChips: View {
    var body: some View {
        HStack(spacing: 8) {
            ForEach([180, 132, 156], id: \.self) { w in Capsule().fill(.quaternary).frame(width: CGFloat(w), height: 36) }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(tr("Working"))
    }
}

/// Chips in lines: as many on a line as fit, the rest on the next.
struct ChipFlow: Layout {
    var spacing: CGFloat = 8

    private func rows(_ width: CGFloat, _ sizes: [CGSize]) -> [[Int]] {
        var rows: [[Int]] = [[]]
        var x: CGFloat = 0
        for (i, s) in sizes.enumerated() {
            if !rows[rows.count - 1].isEmpty, x + spacing + s.width > width {
                rows.append([]); x = 0
            }
            x += (rows[rows.count - 1].isEmpty ? 0 : spacing) + s.width
            rows[rows.count - 1].append(i)
        }
        return rows
    }

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let sizes = subviews.map { $0.sizeThatFits(.unspecified) }
        let width = proposal.width ?? sizes.map(\.width).reduce(0) { $0 + $1 + spacing }
        let lines = rows(width, sizes)
        var height: CGFloat = 0
        var used: CGFloat = 0
        for (n, line) in lines.enumerated() {
            let tallest: CGFloat = line.map { sizes[$0].height }.max() ?? 0
            let wide: CGFloat = line.map { sizes[$0].width }.reduce(0, +)
            height += tallest + (n > 0 ? spacing : 0)
            used = max(used, wide + spacing * CGFloat(max(0, line.count - 1)))
        }
        return CGSize(width: proposal.width ?? used, height: height)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        let sizes = subviews.map { $0.sizeThatFits(.unspecified) }
        var y = bounds.minY
        for line in rows(bounds.width, sizes) {
            var x = bounds.minX
            let h = line.map { sizes[$0].height }.max() ?? 0
            for i in line {
                let w = min(sizes[i].width, bounds.width)
                subviews[i].place(at: CGPoint(x: x, y: y), anchor: .topLeading, proposal: ProposedViewSize(width: w, height: sizes[i].height))
                x += w + spacing
            }
            y += h + spacing
        }
    }
}
