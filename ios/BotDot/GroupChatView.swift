import SwiftUI
import BotdotShared

/// A group's chat, as Android's: the owner's messages, and every reply under its member's name, in its colour, with
/// its head beside it; a member's name opens its chat, and its step line and footer say what it did and how long. A
/// tapped answer has the question it answers above it; under the owner's message, who had nothing to add and who got no
/// turn. At the end: the replies being written, the line that the group stopped with "Go on" and "Stop here", one line
/// per member at work with one "Stop all", the heads of who is next, and the messages that wait with "Take back" and,
/// while a busy member can still read them, "Steer". The title opens the members panel: its name, members, notes.
struct GroupChatView: View {
    let name: String
    let figure: FigureDef?
    private let home: HomeStore
    private let groupId: String
    @State private var model: GroupChatModel
    /// The member's turn a jump went to, marked for a moment (NewReplies).
    @State private var marked: String?
    /// A file under a reply, opened in the viewer.
    @State private var opening: DocumentView.Opening?
    @State private var atBottom = true
    @State private var sentAt = 0
    @State private var panel = false
    /// A member's chat, opened by its name above its reply (#2024).
    @State private var memberChat: ChatRoute?
    @State private var notice: String?
    @State private var noticeTimer: Task<Void, Never>?
    /// What waits for the owner's OK in this group: at the chat's end, and under a reply that names it (ChatNeedsView).
    @State private var needs: NeedsYouModel?
    @FocusState private var focused: Bool
    @Environment(\.dismiss) private var dismiss
    @Environment(\.answerViews) private var views

    init(home: HomeStore, groupId: String, name: String, figure: FigureDef?) {
        self.name = name
        self.figure = figure
        self.home = home
        self.groupId = groupId
        _model = State(initialValue: GroupChatModel(home: home, groupId: groupId))
    }

    var body: some View {
        ScrollViewReader { scroll in
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 14) {
                    if let s = model.state {
                        let named = namedHere
                        Color.clear.frame(height: 1).onAppear { model.loadOlder() }
                        if s.showsEmpty {
                            Text(s.empty).foregroundStyle(.secondary).multilineTextAlignment(.center).frame(maxWidth: .infinity).padding()
                        }
                        ForEach(s.rows, id: \.id) { row in
                            // The "New" line above the first new reply when the chat came on screen (#2339).
                            if row.id == s.newFirst { NewLineView(color: row.reply?.color) }
                            if let m = row.message {
                                GroupMessageRow(view: m, figure: figure) { id in withAnimation { scroll.scrollTo(id, anchor: .center) } }.id(row.id)
                            } else if let r = row.reply {
                                GroupReplyRow(view: r, figure: figure, onAnswer: { model.answer($0) }, onAnswers: { await model.answerQuestions(r.run.id, $0) }, onDismiss: { await model.dismissChoices(r.run.id, $0) },
                                              onName: r.opens.map { id in { memberChat = ChatRoute(botId: id, name: r.name) } })
                                    .answerFiles(bot: r.run.botId.isEmpty ? nil : r.run.botId, paths: r.run.linkFilePaths, open: r.run.botId.isEmpty ? nil : { openPath($0, of: r) })
                                    // A file path in its reply opens in the viewer from its member's folder (#251), as on Android; a web address in the browser.
                                    .environment(\.openURL, OpenURLAction { url in
                                        guard let path = MarkdownKt.filePathOf(link: url.absoluteString.removingPercentEncoding ?? url.absoluteString) else { return .systemAction }
                                        openPath(path, of: r)
                                        return .handled
                                    })
                                    .viewReply(ViewReply(s.viewChat, id: row.id) { await model.sendView($0, $1) })
                                    .contextMenu {
                                        // Quote, Select text and Copy a member's words (Quote), as a bot's reply has them.
                                        if let reply = r.reply, !reply.isEmpty {
                                            Button { model.quote(reply, source: r.name) } label: { Label(tr("Quote"), systemImage: "text.quote") }
                                            SelectTextButton(text: views.copied(reply), source: r.name)
                                            Button { UIPasteboard.general.string = views.copied(reply) } label: { Label(tr("Copy"), systemImage: "doc.on.doc") }
                                        }
                                    }
                                    .modifier(Marked(on: marked == row.id))
                                    .id(row.id)
                                ChatNamedCardsView(ids: named[r.run.id] ?? [], model: needs, figure: figure) // the cards it names (ADR 252)
                            } else if let f = row.fold {
                                FoldRow(fold: f, figure: figure) { withAnimation { model.toggleFold(f.messageId) } }.id(row.id)
                            }
                        }
                        tail(s)
                        ChatNeedsView(model: needs, figure: figure) // what a reply names stands under it, not again here
                    } else {
                        ProgressView().frame(maxWidth: .infinity)
                    }
                    Color.clear.frame(height: 1).id("end")
                        .onAppear { atBottom = true }
                        .onDisappear { atBottom = false }
                }
                .padding()
            }
            .defaultScrollAnchor(.bottom)
            .scrollDismissesKeyboard(.interactively)
            .refreshable { await model.refresh() }
            .overlay(alignment: .bottomTrailing) {
                // Scrolled up: to the newest message (Android's ToLatestButton).
                if !atBottom {
                    Button { withAnimation { scroll.scrollTo("end", anchor: .bottom) } } label: {
                        Image(systemName: "arrow.down").padding(10)
                    }
                    .buttonStyle(.bordered).clipShape(Circle()).padding()
                    .accessibilityLabel(tr("Latest"))
                }
            }
            .onChange(of: tailKey) { if atBottom { toEnd(scroll) } }
            .onChange(of: sentAt) { toEnd(scroll) }
            // A search match or a question opens the chat at that member's turn, its fold opened; else at the "New" line (#2339).
            .modifier(NewReplies(
                covered: panel,
                jump: { home.jump.group(groupId: groupId).map { run in { await model.goTo(run) ? run : nil } } },
                arrive: { await model.arrive() },
                toNew: { await model.reachNew() ? model.state?.newFirst : nil },
                leave: { model.clearNew() }, scroll: scroll, marked: $marked))
            .passageSheet() // "Select text" on a message's long press: a passage of it quoted
            .environment(\.chatHere, ChatHere(route: "group/\(groupId)") { source, text in
                model.quote(text, source: source)
                toEnd(scroll)
                focused = true
            })
            .safeAreaInset(edge: .bottom) { box }
        }
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .principal) {
                Button { panel = true } label: { Text(model.state?.group?.name ?? name).font(.headline).lineLimit(1) }
                    .buttonStyle(.plain)
                    .accessibilityLabel(tr("Its name and its members"))
            }
        }
        .sheet(isPresented: $panel) { GroupPanelView(model: model, figure: figure) }
        .overlay(alignment: .top) {
            if let notice { Text(notice).font(.callout).padding(10).background(.thinMaterial, in: .capsule).padding(.top, 8) }
        }
        .onChange(of: model.state?.noticeCount) {
            notice = model.state?.notice
            noticeTimer?.cancel()
            noticeTimer = Task { try? await Task.sleep(for: .seconds(3)); if !Task.isCancelled { notice = nil } }
        }
        .onChange(of: model.state?.gone) { _, gone in if gone == true { panel = false; dismiss() } } // deleted, here or elsewhere
        .replyFiles(api: home.api, from: name, opening: $opening)
        // A file the owner sent opens in the viewer from botdot's copy (#268).
        .environment(\.ownFile) { [groupId, home] in DocumentView.shared.ownGroupFile(f: $0, groupId: groupId, features: home.store.version.value.value?.features) }
        .environment(\.bubbleMentions, model.mentions)
        .markdownChat(kind: "group", id: groupId, own: nil)
        .navigationDestination(item: $opening) { ViewerView(api: home.api, opening: $0) }
        .navigationDestination(item: $memberChat) { r in ChatView(home: home, botId: r.botId, name: r.name) }
        .task { model.start() }
        .onDisappear { model.stop() }
        .chatNeeds(home: home, chat: GroupsKt.groupKey(id: groupId), names: NamedCards.shared.lists(named: namedHere), model: $needs)
    }

    /// The cards each reply names (NamedCards.ofRuns), by its run's id.
    private var namedHere: [String: [String]] { NamedCards.shared.ofRuns(runs: model.state?.rows.compactMap { $0.reply?.run } ?? []) }

    /// Last in the chat: what is being written, the stopped line, who works, who is next, and what waits.
    @ViewBuilder
    private func tail(_ s: GroupChatState) -> some View {
        ForEach(s.drafts, id: \.runId) { d in
            MemberSide(name: d.name, color: d.color, state: "working", outfit: d.bot?.outfit, figure: figure) { MarkdownView(text: d.text, draft: true) }
        }
        if let limit = s.limit {
            HStack {
                Text(limit).font(.callout).foregroundStyle(.secondary)
                Spacer()
                Button(tr("Go on")) { model.goOn() }.buttonStyle(.bordered)
                // Quieter beside it: the stopped line ends instead (#2022).
                if s.canStopHere { Button(tr("Stop here")) { model.stopHere() }.foregroundStyle(.secondary) }
            }
        }
        if let sent = s.sent, s.turns.isEmpty {
            Mine(text: sent.text, files: sent.attachments, waiting: true)
            HStack { ProgressView().controlSize(.small); Text(OutboxKt.WORKING).font(.callout).foregroundStyle(.secondary) }
        }
        ForEach(Array(s.turns.enumerated()), id: \.element.runId) { i, t in
            TurnLine(turn: t, stopsAll: i == s.turns.count - 1, onStop: { model.stopMember(t.runId) }, onStopAll: model.stopAll)
        }
        if !s.next.isEmpty, let figure {
            HStack(spacing: 8) {
                ForEach(s.next, id: \.id) { b in
                    FigureView(drawing: FigurePaint.shared.small(def: figure, color: b.color, outfit: b.outfit, dark: Look.dark)).frame(width: 16, height: 16)
                }
            }
            .accessibilityElement().accessibilityLabel(s.nextWords)
        }
        ForEach(s.waiting, id: \.message.id) { w in
            VStack(alignment: .trailing, spacing: 4) {
                Mine(text: w.message.text, files: w.message.attachments, waiting: true)
                HStack {
                    Text(w.words).foregroundStyle(.secondary)
                    if w.steerable { Button(tr("Steer")) { model.steer(w.message) } }
                    Button(tr("Take back")) { model.takeBack(w.message) }
                }
                .font(.caption)
                FaintLines(lines: w.noTurn, alignment: .trailing)
            }
            .frame(maxWidth: .infinity, alignment: .trailing)
        }
        if let sent = s.sent, !s.turns.isEmpty { Mine(text: sent.text, files: sent.attachments, waiting: true) }
    }

    /// The group's message box: the shared Composer, as a bot's chat and the Chief's have it, with files.
    private var box: some View {
        VStack(spacing: 0) {
            if let plan = model.state?.plan { PlanDock(plan: plan).padding(.horizontal).padding(.top, 6) }
            Composer(box: model, placeholder: tr("Message {name}…", ["name": model.state?.group?.name ?? name]), focused: $focused) { sentAt += 1 }
        }
    }

    private var tailKey: String {
        guard let s = model.state else { return "" }
        return "\(s.rows.last?.id ?? "")|\(s.drafts.map { $0.text.count })|\(s.turns.count)|\(s.waiting.count)|\(s.sent?.text ?? "")"
    }

    /// A path in a member's folder, from its reply's link or an answer view's file: opened in the viewer.
    private func openPath(_ path: String, of r: GroupReplyView) {
        opening = DocumentView.shared.ofPath(botId: r.run.botId, path: path, from: r.name, name: (path as NSString).lastPathComponent)
    }

    private func toEnd(_ scroll: ScrollViewProxy) {
        Task { await Task.yield(); withAnimation { scroll.scrollTo("end", anchor: .bottom) } }
    }

}

/// A member's side of the chat: its head, its name above in its colour, and what it wrote.
struct MemberSide<Content: View>: View {
    let name: String
    let color: String?
    let state: String
    let outfit: Kotlinx_serialization_jsonJsonElement?
    let figure: FigureDef?
    /// A tap on the name opens the bot's chat; nil: the name is plain text.
    var onName: (() -> Void)? = nil
    @ViewBuilder let content: Content

    var body: some View {
        HStack(alignment: .top, spacing: 8) {
            if let figure {
                BotFigureView(def: figure, color: color, state: state, outfit: outfit, dark: Look.dark)
                    .frame(width: 28, height: 28).padding(.top, 16)
            }
            VStack(alignment: .leading, spacing: 4) {
                if let onName {
                    Button(action: onName) { Text(name).font(.caption.weight(.semibold)).foregroundStyle(ContactRow.tint(color)) }
                        .buttonStyle(.plain)
                } else {
                    Text(name).font(.caption.weight(.semibold)).foregroundStyle(ContactRow.tint(color))
                }
                content
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// A member's reply: under its name, with its answer buttons while it is the group's open question.
struct GroupReplyRow: View {
    let view: GroupReplyView
    let figure: FigureDef?
    let onAnswer: (String) -> Void
    /// Its several questions answered at once; whether they went.
    var onAnswers: ([String]) async -> Bool = { _ in false }
    /// The small × after its answers, and Undo: whether it was kept on the server.
    var onDismiss: (Bool) async -> Bool = { _ in false }
    /// Its name opens its bot's chat (#2024); nil for a bot that is gone, whose name is plain text.
    var onName: (() -> Void)? = nil
    @State private var undo = false // "Answers hidden · Undo" stands where the row was

    var body: some View {
        MemberSide(name: view.name, color: view.color, state: view.figureState, outfit: view.bot?.outfit, figure: figure, onName: onName) {
            if let steps = view.steps { StepLineView(run: view.run, steps: steps, stops: false, onStop: {}) }
            // Keyed by the bot and its question, as Android's remember(a.id, a.at): a fold left open stays with its ask.
            ForEach(Array(view.asked.enumerated()), id: \.element.key) { _, a in AskedFold(asked: a, figure: figure) }
            if let reply = view.reply, !reply.isEmpty {
                MarkdownView(text: reply, paths: view.paths)
            } else if let ended = view.ended {
                Text(ended).foregroundStyle(view.problem ? .red : .secondary)
            }
            if view.document, let reply = view.reply { OpenAsDocumentButton(text: reply, from: view.name) }
            ReplyFilesView(files: view.files)
            if let plan = view.plan { PlanFoldView(plan: plan) }
            // What its turn learned, a chip each, as Android's: none opens anything in a group.
            ForEach(Array(view.learned.enumerated()), id: \.offset) { _, chip in LearnedChipLabel(text: chip) }
            if !view.footer.isEmpty { Text(view.footer).font(.caption2).foregroundStyle(.tertiary) }
            if view.screenshots { RunScreenshotsView(runId: view.run.id) }
            if !view.choices.isEmpty {
                if view.dismissed {
                    if undo { AnswersHidden { undo = false; Task { _ = await onDismiss(false) } } }
                } else {
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack {
                            ForEach(Array(view.choices.enumerated()), id: \.offset) { i, c in
                                if i == Int(view.yes) {
                                    Button(c) { onAnswer(c) }.buttonStyle(.borderedProminent).tint(ContactRow.tint(view.color))
                                } else {
                                    Button(c) { onAnswer(c) }.buttonStyle(.bordered)
                                }
                            }
                            if view.canDismiss { DismissX { undo = true; Task { if !(await onDismiss(true)) { undo = false } } } }
                        }
                    }
                }
            }
            if !view.questions.isEmpty {
                QuestionsBox(questions: view.questions, choices: view.questionChoices, of: view.questionsOf, onSend: onAnswers)
            }
            // Its hand-on gave no turn (a paused member, a bot outside the group, a writer that left): one faint line each.
            FaintLines(lines: view.noTurn, alignment: .leading)
        }
        .undoEnds($undo)
    }
}

/// The owner's message, or the Project Manager's on the members' side; a tapped answer has its question above it,
/// which a tap goes to ([onQuestion] with the reply's id).
struct GroupMessageRow: View {
    let view: GroupMessageView
    let figure: FigureDef?
    let onQuestion: (String) -> Void

    var body: some View {
        VStack(alignment: .trailing, spacing: 4) {
            if let q = view.question {
                Button { onQuestion(q.runId) } label: {
                    HStack(spacing: 6) {
                        if let figure {
                            FigureView(drawing: FigurePaint.shared.small(def: figure, color: view.questionColor, outfit: view.questionBot?.outfit, dark: Look.dark)).frame(width: 20, height: 20)
                        }
                        Text(q.text).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                    }
                    .padding(.horizontal, 10).padding(.vertical, 4)
                    .background(.quaternary, in: .capsule)
                }
                .buttonStyle(.plain)
            }
            if let by = view.byName {
                MemberSide(name: by, color: view.byColor, state: "idle", outfit: view.byOutfit, figure: figure) {
                    MarkdownView(text: view.message.text)
                }
                .modifier(QuoteMenu(text: view.message.text, source: by)) // a member's words, quoted under its name
            } else {
                Mine(text: view.message.text, files: view.message.attachments, waiting: false)
            }
            // It still waits for a busy member: for whom. Or nobody answered it: who had nothing to add.
            if !view.under.isEmpty { Text(view.under).font(.caption).foregroundStyle(.tertiary) }
            // And what it named that got no turn (a paused member, a bot outside the group), also when others replied (#2018).
            FaintLines(lines: view.noTurn, alignment: .trailing)
        }
        .frame(maxWidth: .infinity, alignment: .trailing)
    }
}

/// Faint lines under a message or a reply: one each, as the shared layer words them (GroupNoTurn.lines()).
struct FaintLines: View {
    let lines: [String]
    let alignment: HorizontalAlignment

    var body: some View {
        ForEach(Array(lines.enumerated()), id: \.offset) { _, line in
            Text(line).font(.caption).foregroundStyle(.tertiary).multilineTextAlignment(alignment == .trailing ? .trailing : .leading)
        }
    }
}

/// A group's chat, opened from its row on Home.
struct GroupRoute: Hashable {
    let groupId: String
    let name: String
}

/// The row a team's answer folds its members' replies under (ADR 201): their heads, their names and how many; a tap
/// opens or closes them.
struct FoldRow: View {
    let fold: GroupFoldView
    let figure: FigureDef?
    let onToggle: () -> Void

    var body: some View {
        Button(action: onToggle) {
            HStack(spacing: 4) {
                Image(systemName: fold.open ? "chevron.down" : "chevron.right").font(.caption2)
                ForEach(Array(fold.heads.enumerated()), id: \.offset) { (_, h: GroupFoldHead) in
                    Group {
                        if let figure { FigureView(drawing: FigurePaint.shared.small(def: figure, color: h.color, outfit: h.bot?.outfit, dark: Look.dark)) }
                        else { Circle().fill(ContactRow.tint(h.color)) }
                    }
                    .frame(width: 14, height: 14)
                }
                Text(fold.words).font(.caption)
            }
            .foregroundStyle(.secondary)
            .padding(.horizontal, 8).padding(.vertical, 4)
            .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .padding(.leading, 34)
        .accessibilityIdentifier("fold-\(fold.messageId)")
    }
}

/// The plan of a member at work, above the message box (Android's PlanDock): folded to its step and what it does now,
/// a tap shows every step with what is done.
struct PlanDock: View {
    let plan: GroupPlanView
    @State private var open = false
    /// A long plan's done steps, shown after a tap on the row they fold into (GroupPlanView.doneRow).
    @State private var showDone = false

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Button { withAnimation { open.toggle() } } label: {
                HStack(spacing: 8) {
                    Circle().fill(ContactRow.tint(plan.color)).frame(width: 8, height: 8)
                    Text(tr("Plan")).font(.subheadline.weight(.semibold))
                    Text(open ? plan.doneLine : plan.stepLine).font(.caption.monospaced()).foregroundStyle(.secondary)
                    if !open { Text(plan.now).font(.subheadline).lineLimit(1) }
                    Spacer(minLength: 0)
                    Image(systemName: open ? "chevron.down" : "chevron.up").font(.caption).foregroundStyle(.secondary)
                }
                .contentShape(.rect)
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("plan-dock")
            if open {
                if let doneRow = plan.doneRow(showDone: showDone) { DoneStepsRow(words: doneRow) { withAnimation { showDone = true } } }
                ForEach(Array(plan.shown(showDone: showDone).enumerated()), id: \.offset) { (_, step: Plan.Step) in
                    HStack(alignment: .top, spacing: 8) {
                        Image(systemName: step.status == Plan.companion.DONE ? "checkmark.circle.fill" : step.status == Plan.companion.DOING ? "circle.dotted" : "circle")
                            .foregroundStyle(step.status == Plan.companion.DONE ? ContactRow.tint(plan.color) : .secondary)
                        Text(step.status == Plan.companion.DOING && !step.doing.isEmpty ? step.doing : step.text)
                            .font(.subheadline)
                            .foregroundStyle(step.status == Plan.companion.DONE ? .secondary : .primary)
                    }
                }
            }
        }
        .padding(12)
        .background(.bar, in: .rect(cornerRadius: 14))
        .onChange(of: plan.steps.count) { showDone = false } // another plan: its done steps fold again
    }
}
