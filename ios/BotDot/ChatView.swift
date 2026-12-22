import SwiftUI
import BotdotShared

/// A bot's chat, as Android's: its runs, oldest at the top, each the owner's message and the bot's reply in
/// Markdown; the notes that wait, what it watches, what waits until the bot is free; the message on its way; the
/// message box (Composer). Empty, the box stands in the middle under its head and name (EmptyChatView). Its top bar:
/// its name opens its settings, then its Files, its screen and its scheduled jobs where it has them, and "+".
struct ChatView: View {
    let name: String
    let home: HomeStore
    let botId: String
    /// What its heads are drawn from: Home's, else the one the app was built with.
    let figure: FigureDef?
    /// A file path tapped in a reply: opened in the viewer.
    @State private var opening: DocumentView.Opening?
    @State private var model: ChatModel
    /// The "+" beside the name: a new group of this bot and others (GroupMaker), then its chat.
    @State private var makingGroup = false
    @State private var group: GroupRoute?
    /// A "Learned" chip's tap: the bot's scheduled jobs, or its settings.
    @State private var learnedJobs = false
    @State private var learnedSkill: SkillFocus?
    /// The top bar: its settings, its Files, its computer's screen, and what that screen said on closing.
    @State private var settings = false
    /// On the iPad with room, the settings and jobs open beside the chat instead (SettingsBeside).
    @Environment(\.settingsBeside) private var beside
    @State private var files: FilesPlace?
    @State private var screen = false
    /// "Ask the Chief to fix it" under a failed run: a new chat with the Chief, its box filled.
    @State private var chief: ChiefRoute?
    @State private var said: (text: String?, count: Int) = (nil, 0)
    @State private var atBottom = true
    @State private var sentAt = 0
    /// The run a jump went to, marked for a moment (NewReplies).
    @State private var marked: String?
    /// Details picked on a run's long press, counted by run: its steps unfold.
    @State private var details: [String: Int] = [:]
    /// The replies a quote over an answer was tapped to: unfolded.
    @State private var unfolded: Set<String> = []
    /// What waits for the owner's OK in this chat: at its end, and under a reply that names it (ChatNeedsView).
    @State private var needs: NeedsYouModel?
    @FocusState private var focused: Bool

    /// [words]: what its box starts with (a standup's Reply); nil, the box as it was.
    init(home: HomeStore, botId: String, name: String, words: String? = nil, figure: FigureDef? = nil) {
        self.name = name
        self.home = home
        self.botId = botId
        self.figure = figure ?? HomeModel.bundledFigure
        let m = ChatModel(home: home, botId: botId)
        if let words { m.fill(words) }
        _model = State(initialValue: m)
    }

    var body: some View {
        Group {
            if let s = model.state, s.empty { empty(s) } else { chat }
        }
        .environment(\.chatFigure, figure)
        .navigationTitle(name)
        .toolbar { toolbar }
        .sheet(isPresented: $makingGroup) {
            if let bot = model.state?.bot {
                NewGroupSheet(home: home, bot: bot, others: GroupMaker.shared.others(bots: allBots, bot: bot)) {
                    group = GroupRoute(groupId: $0.id, name: $0.name)
                }
            }
        }
        .navigationDestination(item: $group) { g in GroupChatView(home: home, groupId: g.groupId, name: g.name, figure: figure) }
        .navigationDestination(isPresented: $learnedJobs) { JobsView(home: home, botId: botId, figure: figure) }
        .navigationDestination(item: $learnedSkill) { f in BotSettingsView(home: home, botId: botId, figure: figure, focusSkill: f.skill ?? "") }
        .navigationDestination(isPresented: $settings) { BotSettingsView(home: home, botId: botId, figure: figure) }
        .navigationDestination(item: $chief) { r in ChiefView(home: home, chatId: r.chatId, words: r.words) }
        .navigationDestination(item: $files) { FilesView(api: home.api, at: $0) }
        .navigationDestination(isPresented: $screen) {
            if let bot = model.state?.bot { ScreenView(home: home, botId: botId, name: ComputerScreen.shared.title(bot: bot)) { said = ($0, said.count + 1) } }
        }
        // A file path in a reply opens in the viewer (#251), as on Android; a web address in the browser.
        .environment(\.openURL, OpenURLAction { url in
            guard let path = MarkdownKt.filePathOf(link: url.absoluteString.removingPercentEncoding ?? url.absoluteString) else { return .systemAction }
            openPath(path)
            return .handled
        })
        .replyFiles(api: home.api, from: name, opening: $opening)
        // A file the owner attached opens in the viewer from the bot's folder (#251).
        .environment(\.ownFile) { [botId, name, home] in DocumentView.shared.ownBotFile(f: $0, botId: botId, from: name, features: home.store.version.value.value?.features) }
        .environment(\.bubbleMentions, model.mentions)
        .markdownChat(kind: "bot", id: botId, own: botId)
        .navigationDestination(item: $opening) { ViewerView(api: home.api, opening: $0) }
        .navigationBarTitleDisplayMode(.inline)
        .modifier(NoticeOverlay(notice: model.state?.notice, count: Int(model.state?.noticeCount ?? 0)))
        .modifier(NoticeOverlay(notice: said.text, count: said.count))
        .modifier(NoticeOverlay(notice: model.voice?.notice.text, count: model.voice?.notice.count ?? 0))
        .task { model.start() }
        .onDisappear { model.stop() }
        .chatNeeds(home: home, chat: botId, names: NamedCards.shared.lists(named: namedHere), model: $needs)
    }

    /// The cards each reply names (NamedCards.ofRuns), by its run's id.
    private var namedHere: [String: [String]] { NamedCards.shared.ofRuns(runs: model.state?.runs.map { $0.run } ?? []) }

    /// An empty chat (#727): its head and name, the box under them, its jobs under the box; what waits above them.
    private func empty(_ s: BotChatState) -> some View {
        EmptyChatView(name: s.bot?.name ?? name, color: s.bot?.color, state: s.bot?.state ?? "idle", outfit: s.bot?.outfit, jobs: s.jobs, onJob: model.runJob) {
            Composer(box: model, placeholder: model.placeholder, focused: $focused) { sentAt += 1 }
        }
        .safeAreaInset(edge: .top) {
            if needs?.state?.cards.isEmpty == false {
                ScrollView { ChatNeedsView(model: needs).padding() }.scrollBounceBehavior(.basedOnSize).frame(maxHeight: 420)
            }
        }
    }

    /// The top bar: the bot's head and name open its settings; its Files, its screen, its jobs (a dot when one waits for
    /// the OK), and "+" for a new group.
    @ToolbarContentBuilder
    private var toolbar: some ToolbarContent {
        ToolbarItem(placement: .principal) {
            Button { if beside?.toggle(botId) != true { settings = true } } label: {
                HStack(spacing: 6) {
                    if let figure, let bot = model.state?.bot {
                        BotFigureView(def: figure, color: bot.color, state: bot.state, outfit: bot.outfit, dark: true)
                            .frame(width: 24, height: 24)
                    }
                    Text(model.state?.bot?.name ?? name).font(.headline).lineLimit(1)
                }
            }
            .buttonStyle(.plain)
            .accessibilityHint(tr("Settings"))
            .accessibilityIdentifier("chat-title")
        }
        ToolbarItemGroup(placement: .topBarTrailing) {
            if let s = model.state {
                if s.showsFiles {
                    Button { files = FilesPlace(owner: botId, name: s.bot?.name ?? name) } label: { Image(systemName: "folder") }
                        .accessibilityLabel(tr("Files"))
                }
                if s.showsScreen {
                    Button { screen = true } label: { Image(systemName: "desktopcomputer") }.accessibilityLabel(tr("Its screen"))
                }
                if s.hasJobs {
                    Button { if beside?.jobs(botId) != true { learnedJobs = true } } label: {
                        Image(systemName: "clock").overlay(alignment: .topTrailing) {
                            if s.jobsWait { Circle().fill(.red).frame(width: 7, height: 7).offset(x: 3, y: -2) }
                        }
                    }
                    .accessibilityLabel(tr("Scheduled jobs"))
                }
            }
            if model.state?.bot != nil, canMakeGroup {
                Button { makingGroup = true } label: { Image(systemName: "plus") }.accessibilityLabel(tr("New group"))
            }
        }
    }

    private var chat: some View {
        ScrollViewReader { scroll in
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 14) {
                    if let s = model.state {
                        let named = namedHere
                        Color.clear.frame(height: 1).onAppear { model.loadOlder() }
                        ForEach(s.rows, id: \.run.id) { r in
                            RunRow(view: r, isNew: r.run.id == s.newFirst, paths: s.opensFiles && r.run.linkFilePaths, stops: model.state?.boxStops == false, onStop: { model.stopRun(r.run.id) },
                                   color: s.bot?.color, onAnswer: { await model.answer(r.run.id, $0) },
                                   onAnswers: { await model.answerQuestions(r.run.id, $0) },
                                   onDismiss: { await model.dismissChoices(r.run.id, $0) },
                                   onLearned: { chip in
                                       guard let to = LearnedChips.shared.open(c: chip) else { return }
                                       switch onEnum(of: to) {
                                       case .jobs: if beside?.jobs(botId) != true { learnedJobs = true }
                                       case .settings(let s): if beside?.settings(botId, s.skill) != true { learnedSkill = SkillFocus(skill: s.skill) }
                                       }
                                   },
                                   onPage: { page in opening = DocumentView.shared.ofPage(botId: page.botId.isEmpty ? botId : page.botId, slug: page.slug, title: page.title, from: name) },
                                   onQuote: { showQuestion($0, scroll) }, details: details[r.run.id] ?? 0, unfolded: unfolded.contains(r.run.id),
                                   onRetry: { model.retryRun(r.run.id) }, onFix: { chief = ChiefRoute(words: $0) }, onSteps: { details[r.run.id, default: 0] += 1 })
                                .answerFiles(bot: botId, paths: r.run.linkFilePaths, open: s.opensFiles ? { path in openPath(path) } : nil)
                                .viewReply(ViewReply(s.viewChat, id: r.run.id, bot: botId) { await model.sendView($0, $1) })
                                .contextMenu {
                                    RunMenu(view: r, replies: model.replies(r.run.id), onReply: { model.replyTo(r.run.id); focused = true },
                                            source: s.bot?.name ?? name, onQuote: { model.quote($0, source: s.bot?.name ?? name) }, onDetails: { details[r.run.id, default: 0] += 1 })
                                }
                                .modifier(Marked(on: marked == r.run.id))
                                .id(r.run.id)
                            ChatNamedCardsView(ids: named[r.run.id] ?? [], model: needs) // the cards it names, to answer here (ADR 252)
                        }
                        waits(s)
                        if let sent = s.sent {
                            Mine(text: sent.text, files: sent.attachments, waiting: true, about: CardEdit.shared.about(ref: sent.card),
                                 work: sent.card?.isWork == true, reply: Quote.shared.reply(id: sent.replyTo, runs: s.shown))
                        }
                        ChatNeedsView(model: needs) // what a reply names stands under it, not again here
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
            // A project update's row that points to this chat reads Reply: to the newest message and the box.
            .passageSheet() // "Select text" on a message's long press: a passage of it quoted
            .environment(\.chatHere, ChatHere(route: "bot/\(botId)") { source, text in model.quote(text, source: source); toEnd(scroll); focused = true })
            .overlay(alignment: .bottomTrailing) {
                if !atBottom {
                    Button { withAnimation { scroll.scrollTo("end", anchor: .bottom) } } label: {
                        Image(systemName: "arrow.down").padding(10)
                    }
                    .buttonStyle(.bordered).clipShape(Circle()).padding()
                    .accessibilityLabel(tr("Latest"))
                }
            }
            .onChange(of: tail) { if atBottom { toEnd(scroll) } }
            .onChange(of: sentAt) { toEnd(scroll) } // one's own message: always to it
            .onChange(of: focused) { _, on in
                // The keyboard comes up over the end: the newest stays in sight once it is up.
                guard on, atBottom else { return }
                toEnd(scroll, after: .milliseconds(350))
            }
            // A search match or a question opens the chat at its run; else at the "New" line (#2339).
            .modifier(NewReplies(
                jump: { home.jump.bot(botId: botId).map { run in { await model.goTo(run) ? run : nil } } },
                arrive: { await model.arrive() },
                toNew: { await model.reachNew() ? model.state?.newFirst : nil },
                leave: { model.clearNew() }, scroll: scroll, marked: $marked))
            .safeAreaInset(edge: .bottom) {
                VStack(spacing: 6) {
                    if let plan = model.state?.plan {
                        ChatPlanDock(plan: plan, color: model.state?.bot?.color, onFold: model.foldPlan, onDismiss: model.dismissPlan)
                            .padding(.horizontal).padding(.top, 6)
                    }
                    Composer(box: model, placeholder: model.placeholder, focused: $focused) { sentAt += 1 }
                }
            }
        }
    }
    /// Under the runs, as on Android: the notes that wait, what it watches, then the owner's messages whose turn came
    /// and those that wait, each with Steer (ADR 040) and Take back.
    @ViewBuilder
    private func waits(_ s: BotChatState) -> some View {
        if let notes = s.notes {
            NotesFoldView(notes: notes, foot: s.notesFoot, onRunNow: s.runsNotes ? { model.runNotes() } : nil)
        }
        if !s.watches.isEmpty { WatchChipsView(watches: s.watches) { model.stopWatch($0) } }
        ForEach(s.started, id: \.id) { (q: Queued) in Mine(text: q.text, files: q.attachments, waiting: true, about: CardEdit.shared.about(ref: q.card), work: q.card?.isWork == true, reply: Quote.shared.reply(id: q.replyTo, runs: s.shown)) }
        ForEach(s.queued, id: \.id) { (q: Queued) in WaitingRow(q: q, reply: Quote.shared.reply(id: q.replyTo, runs: s.shown), steers: s.steers, onSteer: { model.steer(q) }, onTakeBack: { model.takeBack(q) }) }
    }

    /// The question an answer quotes, tapped (AnswerQuote): the reply that asked it, read in when older, comes into
    /// sight and is marked for a moment, as Android's.
    private func showQuestion(_ runId: String, _ scroll: ScrollViewProxy) {
        Task {
            guard await model.goTo(runId) else { return }
            unfolded.insert(runId)
            try? await Task.sleep(for: .milliseconds(150))
            withAnimation { scroll.scrollTo(runId, anchor: .top) }
            marked = runId
            try? await Task.sleep(for: .milliseconds(1400))
            if marked == runId { marked = nil }
        }
    }

    /// A path in the bot's folder, from a reply's link or an answer view's file: opened in the viewer.
    private func openPath(_ path: String) {
        opening = DocumentView.shared.ofPath(botId: botId, path: path, from: name, name: (path as NSString).lastPathComponent)
    }

    /// Every bot, as the store last read them.
    private var allBots: [Bot] { (home.store.bots.value.value as? [Bot]) ?? [] }

    /// A group can be made here: the botdot has groups, and there is another bot.
    private var canMakeGroup: Bool {
        GroupMaker.shared.canMake(features: home.store.version.value.value?.features, otherBots: Int32(max(allBots.count - 1, 0)))
    }

    /// To the chat's end once what changed is laid out ([after]: once the keyboard is up).
    private func toEnd(_ scroll: ScrollViewProxy, after: Duration = .zero) {
        Task {
            if after > .zero { try? await Task.sleep(for: after) } else { await Task.yield() }
            withAnimation { scroll.scrollTo("end", anchor: .bottom) }
        }
    }

    /// What the chat's end shows: it changes when something is added there or the last reply grows.
    private var tail: String {
        guard let s = model.state else { return "" }
        let r = s.rows.last
        return "\(r?.run.id ?? "")|\(r?.reply?.count ?? 0)|\(r?.draft?.count ?? 0)|\(s.started.count)|\(s.queued.count)|\(s.sent?.text ?? "")"
    }
}

/// A run's long press (Android's RunBlock): Reply to this task, where the botdot takes replies; Details, its steps
/// unfolded; Quote its reply into the box (Quote), Select text to quote a passage of it, and Copy it.
struct RunMenu: View {
    let view: RunView
    let replies: Bool
    let onReply: () -> Void
    /// Whose reply it is, over a passage quoted from it: the bot's name.
    var source = ""
    var onQuote: (String) -> Void = { _ in }
    /// Details: its steps unfold, where it has a step line.
    var onDetails: () -> Void = {}
    @Environment(\.answerViews) private var views

    var body: some View {
        if replies { Button(action: onReply) { Label(tr("Reply to this task"), systemImage: "arrowshape.turn.up.left") } }
        if view.steps != nil { Button(action: onDetails) { Label(tr("Details"), systemImage: "chevron.down") } }
        if let reply = view.reply, !reply.isEmpty {
            Button { onQuote(reply) } label: { Label(tr("Quote"), systemImage: "text.quote") }
            SelectTextButton(text: views.copied(reply), source: source)
            Button { UIPasteboard.general.string = views.copied(reply) } label: { Label(tr("Copy"), systemImage: "doc.on.doc") }
        }
    }
}

/// The owner's message that waits until the bot is free: Steer beside Take back where botdot has it (ADR 040), and
/// "Steering…" until the run read it.
struct WaitingRow: View {
    let q: Queued
    let reply: Quote.Ref?
    let steers: Bool
    let onSteer: () -> Void
    let onTakeBack: () -> Void

    var body: some View {
        VStack(alignment: .trailing, spacing: 4) {
            Mine(text: q.text, files: q.attachments, waiting: true, about: CardEdit.shared.about(ref: q.card), work: q.card?.isWork == true, reply: reply)
            HStack(spacing: 12) {
                if steers && q.steering { Text(tr("Steering…")).foregroundStyle(.secondary) }
                else if steers { Button(tr("Steer"), action: onSteer) }
                Button(tr("Take back"), action: onTakeBack)
            }
            .font(.caption)
        }
        .frame(maxWidth: .infinity, alignment: .trailing)
    }
}

/// One run: what started it on the owner's side, and what came of it on the bot's.
struct RunRow: View {
    let view: RunView
    /// The "New" line is at this run: above what started it, or, under the owner's own message, above the rest.
    var isNew = false
    /// File paths in its reply open in the viewer.
    var paths = false
    /** Its working line has Stop (Send stays in the box while it works). */
    let stops: Bool
    let onStop: () -> Void
    /// The bot's colour, for the choice that says yes.
    var color: String? = nil
    var onAnswer: (String) async -> Bool = { _ in false }
    var onAnswers: ([String]) async -> Bool = { _ in false }
    /// The small × after its quick answers, and Undo: whether it was kept on the server.
    var onDismiss: (Bool) async -> Bool = { _ in false }
    /// A "Learned" chip's tap, for one that opens something.
    var onLearned: (LearnedChip) -> Void = { _ in }
    /// A page chip under its reply opens that page in the viewer.
    var onPage: (PageRef) -> Void = { _ in }
    /// The question its owner's message answers, tapped: the chat goes to the reply that asked it.
    var onQuote: (String) -> Void = { _ in }
    /// Details on its long press, counted: each unfolds its steps.
    var details = 0
    /// A quote over an answer was tapped to it: its folded reply opens, as Android's.
    var unfolded = false
    /// What a failed run offers under why (RunView.fail): Try again, the Chief asked in these words, its steps unfolded.
    var onRetry: () -> Void = {}
    var onFix: (String) -> Void = { _ in }
    var onSteps: () -> Void = {}
    /// "More" opened its folded reply.
    @State private var more = false

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if view.further { Divider() } // a further round of the block above (#627)
            if isNew && view.newAbove { NewLineView(color: color) }
            // What started it: the notes it read, another bot's message or the Chief's task (folded), or the owner's words.
            if let notes = view.notes { NotesFoldView(notes: notes) }
            if let from = view.from { FromFoldView(fold: from) }
            if let quote = view.quote {
                if let ref = Quote.shared.explicit(run: view.run, quote: quote) {
                    MessageReference(source: ref.source, text: ref.text, jump: { onQuote(quote.runId) })
                        .frame(maxWidth: .infinity, alignment: .trailing)
                } else { AnswerQuoteLine(quote: quote, onTap: onQuote) }
            }
            if let asked = view.asked { Mine(text: asked, files: view.askedFiles, waiting: false, about: view.about, work: view.run.card?.isWork == true) }
            if let chip = view.chip { Text(chip).font(.caption).foregroundStyle(.secondary) }
            ForEach(view.steered, id: \.id) { SteeredRow(steered: $0) }
            if isNew && !view.newAbove { NewLineView(color: color) }
            if let steps = view.steps, !view.working {
                StepLineView(run: view.run, steps: steps, stops: false, onStop: onStop, details: details)
            }
            // A project update with its data: one card of the block kit (#1755); a record from before it shows its text.
            if let card = view.run.updateCard {
                ProjectUpdateCardView(card: card, key: view.run.updateKey)
                if !view.footer.isEmpty { Text(view.footer).font(.caption).foregroundStyle(.tertiary) }
            } else if let fold = view.exchange {
                // A reply between bots folds to one line (#413); any other stands with its time under it.
                ExchangeFoldView(fold: fold, footer: view.footer) { theirs }
            } else {
                theirs
                if !view.working && !view.footer.isEmpty { Text(view.footer).font(.caption).foregroundStyle(.tertiary) }
            }
            if let fail = view.fail { FailActionsView(fail: fail, onRetry: onRetry, onFix: onFix, onSteps: onSteps) }
            if view.screenshots && view.run.updateCard == nil { RunScreenshotsView(runId: view.run.id) }
            if !view.choices.isEmpty { Choices(choices: view.choices, yes: Int(view.yes), color: color, canDismiss: view.canDismiss, dismissed: view.dismissed, onAnswer: onAnswer, onDismiss: onDismiss) }
            if !view.questions.isEmpty {
                QuestionsBox(questions: view.questions, choices: view.questionChoices, of: view.run.id, onSend: onAnswers)
            }
        }
        .onChange(of: unfolded, initial: true) { if unfolded { more = true } }
    }

    /// Its reply, or its draft and line while it works, or why it ended; its files, pages and what it learned.
    @ViewBuilder
    private var theirs: some View {
        if view.working {
            if let draft = view.draft, !draft.isEmpty { MarkdownView(text: draft, paths: paths, draft: true) }
            if let steps = view.steps {
                StepLineView(run: view.run, steps: steps, stops: stops, onStop: onStop, details: details)
            } else {
                HStack {
                    ProgressView().controlSize(.small)
                    Text(view.line).font(.callout).foregroundStyle(.secondary).lineLimit(2)
                    if stops { Spacer(); Button(tr("Stop"), action: onStop).font(.callout) }
                }
            }
        } else if let folded = view.folded, !more {
            // A long reply folds to its first paragraph (#625).
            MarkdownView(text: folded, paths: paths)
            Button(tr("More")) { more = true }.font(.subheadline).foregroundStyle(.secondary).buttonStyle(.plain)
        } else if let reply = view.reply, !reply.isEmpty {
            MarkdownView(text: reply, paths: paths)
        } else if let ended = view.ended {
            Text(ended).foregroundStyle(view.fail != nil ? Color.primary : view.problem ? .red : .secondary) // with what to do about it under it, plain words
        }
        if !view.working, view.document, let reply = view.reply { OpenAsDocumentButton(text: reply, from: view.run.botName) }
        ReplyFilesView(files: view.files)
        ForEach(view.pages, id: \.slug) { page in PageChip(page: page) { onPage(page) } }
        ForEach(view.reconnect, id: \.app) { ReconnectCardView(card: $0) }
        if let plan = view.plan { PlanFoldView(plan: plan) }
        ForEach(Array(view.learned.enumerated()), id: \.offset) { (_, chip: LearnedChip) in
            if chip.opens != nil {
                Button { onLearned(chip) } label: { LearnedChipLabel(text: chip.text) }.buttonStyle(.plain)
            } else {
                LearnedChipLabel(text: chip.text)
            }
        }
    }
}

/// A reply's quick answers: a tap is the owner's answer to the run that asked; the one that says yes is filled with
/// the bot's colour. Tapped, they wait for the answer to go, and go with it.
struct Choices: View {
    let choices: [String]
    let yes: Int
    let color: String?
    /// The small × after the last answer is offered, and the owner put them away (the shared layer says both).
    var canDismiss = false
    var dismissed = false
    let onAnswer: (String) async -> Bool
    /// Put away (true) or brought back (false): whether it was kept on the server; the shared layer undoes it when not.
    var onDismiss: (Bool) async -> Bool = { _ in false }
    @State private var sent = false
    @State private var busy = false
    @State private var undo = false // "Answers hidden · Undo" stands where the row was

    var body: some View {
        Group {
            if !sent {
                if dismissed {
                    if undo { AnswersHidden { undo = false; Task { _ = await onDismiss(false) } } }
                } else {
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack {
                            ForEach(Array(choices.enumerated()), id: \.offset) { (i, c: String) in
                                if i == yes {
                                    Button(c) { tap(c) }.buttonStyle(.borderedProminent).tint(ContactRow.tint(color))
                                } else {
                                    Button(c) { tap(c) }.buttonStyle(.bordered)
                                }
                            }
                            if canDismiss { DismissX { undo = true; Task { if !(await onDismiss(true)) { undo = false } } } }
                        }
                    }
                    .disabled(busy)
                }
            }
        }
        .undoEnds($undo)
    }

    private func tap(_ c: String) {
        busy = true
        Task {
            if await onAnswer(c) { sent = true }
            busy = false
        }
    }
}

/// The owner's own message: on the right, in a bubble; one that waits is drawn lighter.
struct Mine: View {
    let text: String
    let files: [Attachment]
    let waiting: Bool
    /// The tile of the project's board it was about (ADR 276), small above the words.
    var about: String? = nil
    var work = false
    var reply: Quote.Ref? = nil
    /// The owner wrote it (false: a bot's message drawn as one, which is not quoted as "You").
    var owners = true
    /// The chat's "@": what it runs and the mentions it names, "@all" among them, drawn marked, and each file it
    /// mentions as a chip of its icon and name, a tap opening it (MentionBox.bubble, Android's withMentions and fileChip).
    @Environment(\.bubbleMentions) private var mentions
    @Environment(\.openDocument) private var openDocument
    /// What a tap on one of its files opens in the viewer (Android's FilesRow): nil, the file is named only.
    @Environment(\.ownFile) private var ownFile
    /// The chat's own link handler (a file path in the viewer, a web address in the browser), for the bubble's other links.
    @Environment(\.openURL) private var openLink

    var body: some View {
        let parts = Quote.shared.split(raw: text)
        VStack(alignment: .trailing, spacing: 4) {
            if let reply { MessageReference(source: reply.source, text: reply.text) }
            CardAbout(name: about, work: work)
            ForEach(Array(parts.refs.enumerated()), id: \.offset) { _, ref in
                MessageReference(source: ref.source, text: ref.text)
            }
            message(parts.text)
        }
    }

    private func message(_ text: String) -> some View {
        VStack(alignment: .trailing, spacing: 4) {
            if !text.isEmpty {
                let pieces = mentions?.bubble(text: text) ?? []
                if pieces.contains(where: { $0.marked }) {
                    Mine.drawn(pieces)
                        .environment(\.openURL, OpenURLAction { url in
                            if let i = Mine.chipIndex(url) {
                                if pieces.indices.contains(i), let open = pieces[i].file?.open { openDocument?(open) }
                            } else {
                                openLink(url)
                            }
                            return .handled
                        })
                } else {
                    Text(MarkdownView.inline(text))
                }
            }
            ForEach(files, id: \.file) { f in
                // A chip of its icon and name, as Android's FileChip.
                let label = Label(f.name, systemImage: "paperclip").font(.caption).lineLimit(1)
                    .padding(.horizontal, 8).padding(.vertical, 4).background(.primary.opacity(0.12), in: .capsule)
                if let open = ownFile?(f), let openDocument {
                    Button { openDocument(open) } label: { label }.buttonStyle(.plain).frame(minHeight: 44).accessibilityAddTraits(.isLink)
                } else {
                    label
                }
            }
        }
        .padding(.horizontal, 12).padding(.vertical, 8)
        .background(Color.accentColor.opacity(waiting ? 0.25 : 0.4), in: .rect(cornerRadius: 16))
        // Quote, Select text and Copy of the owner's words, in a chat; another bot's words drawn so are not the owner's.
        .modifier(QuoteMenu(text: owners ? QuoteMenu.ownWords(self.text) : "", source: tr("You")))
        .frame(maxWidth: .infinity, alignment: .trailing)
        .textSelection(.enabled)
    }

    /// The bubble's [pieces] in one text: the words with their inline Markdown and links, what is marked in bold on a
    /// wash, a file as its icon and name on a wash, a link to its piece (chipIndex) where it opens.
    static func drawn(_ pieces: [MentionBox.Piece], wash: Color = .primary.opacity(0.12)) -> some View {
        pieces.enumerated().reduce(Text(verbatim: "")) { out, e in
            let (i, p) = e
            if let f = p.file {
                var name = AttributedString("\u{00A0}" + f.name + "\u{00A0}")
                name.backgroundColor = wash
                if f.open != nil { name.link = URL(string: chipScheme + ":\(i)") }
                let icon = Text(Image(systemName: MentionedFile.icon(f.kind))).foregroundStyle(MentionedFile.tint(f.kind))
                return Text("\(out)\u{00A0}\(icon)\(name)")
            }
            guard p.marked else {
                // Its links underlined: the bubble's tint is the text's, so the chips read as text, not as links.
                var words = MarkdownView.inline(p.text)
                for run in words.runs where run.link != nil { words[run.range].underlineStyle = .single }
                return Text("\(out)\(words)")
            }
            var piece = AttributedString(p.text)
            piece.inlinePresentationIntent = .stronglyEmphasized
            piece.backgroundColor = wash
            return Text("\(out)\(piece)")
        }
        .tint(.primary)
    }

    private static let chipScheme = "botdot-chip"

    /// The piece a chip's link names, or nil for another link.
    static func chipIndex(_ url: URL) -> Int? {
        guard url.scheme == chipScheme else { return nil }
        return Int(url.absoluteString.dropFirst(chipScheme.count + 1))
    }

    /// [text] with each of [marks] (UTF-16 places, as the shared layer counts them) in bold on a wash, the rest as typed.
    static func marked(_ text: String, _ marks: [MentionBox.Marked], wash: Color = .primary.opacity(0.12)) -> AttributedString {
        var out = AttributedString(text)
        let utf16 = text.utf16
        for m in marks {
            guard m.start >= 0, m.end <= utf16.count, m.start < m.end,
                  let from = String.Index(utf16.index(utf16.startIndex, offsetBy: Int(m.start)), within: text),
                  let to = String.Index(utf16.index(utf16.startIndex, offsetBy: Int(m.end)), within: text),
                  let range = Range(from..<to, in: out) else { continue }
            out[range].inlinePresentationIntent = .stronglyEmphasized
            out[range].backgroundColor = wash
        }
        return out
    }
}

/// A run's step line (Android's StepLine, #625, #636): at work, what it does and its steps so far, with Stop; done,
/// its steps, skills, the bots it messaged and how long it took. A tap unfolds its steps; one opened while it worked
/// folds when it is done (RunSteps.open).
struct StepLineView: View {
    let run: Run
    let steps: StepLine
    let stops: Bool
    let onStop: () -> Void
    /// Details on the run's long press, counted: each one unfolds its steps.
    var details = 0
    /// Opened, and whether the run was at work then; nil while folded.
    @State private var opened: Bool?

    private var open: Bool {
        guard let o = opened else { return false }
        return RunSteps.companion.open(opened: [run.id: KotlinBoolean(bool: o)], r: run)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 8) {
                Button { opened = open ? nil : run.isRunning } label: {
                    HStack(spacing: 8) {
                        if run.isRunning {
                            if steps.held { Circle().fill(.secondary.opacity(0.5)).frame(width: 8, height: 8) } else { ProgressView().controlSize(.small) }
                            Text(steps.now).font(.callout).lineLimit(1)
                            if steps.count > 0 { Text("· " + RunSteps.companion.countWords(n: steps.count)).font(.caption.monospaced()).foregroundStyle(.secondary) }
                        } else {
                            Image(systemName: open ? "chevron.down" : "chevron.right").font(.caption).foregroundStyle(.secondary)
                            Image(systemName: "checkmark").font(.caption).foregroundStyle(.green)
                            Text(steps.label).font(.callout).foregroundStyle(.secondary).lineLimit(1)
                        }
                    }
                    .contentShape(.rect)
                }
                .buttonStyle(.plain)
                .accessibilityLabel(steps.label)
                .accessibilityHint(open ? tr("Hide the steps") : tr("Show the steps"))
                if run.isRunning && stops { Spacer(); Button(tr("Stop"), action: onStop).font(.callout) }
            }
            if open && !steps.timeline.isEmpty {
                VStack(alignment: .leading, spacing: 6) {
                    ForEach(Array(steps.timeline.enumerated()), id: \.offset) { (_, row: RunSteps.Row) in
                        StepRow(row: row)
                    }
                }
                .padding(.leading, 16)
                .overlay(alignment: .leading) { Rectangle().fill(.quaternary).frame(width: 1) }
            }
        }
        .onChange(of: details) { withAnimation { opened = run.isRunning } }
    }
}

/// One of a run's steps: when, what kind, and what it did; what it sent or changed in bold.
private struct StepRow: View {
    let row: RunSteps.Row

    var body: some View {
        let lines = row.text.split(separator: "\n", maxSplits: 1).map(String.init)
        let head = lines.first ?? ""
        let rest = lines.count > 1 ? lines[1] : nil
        let strong = row.kind == RunSteps.companion.CHANGED || (row.kind == RunSteps.companion.MESSAGE && rest != nil)
        HStack(alignment: .top, spacing: 10) {
            Text(row.at.map { StepRow.clock($0) } ?? "").font(.caption.monospaced()).foregroundStyle(.tertiary).frame(minWidth: 40, alignment: .leading)
            Image(systemName: icon).font(.caption).foregroundStyle(row.kind == "" ? .green : .secondary)
            VStack(alignment: .leading, spacing: 2) {
                Text(row.n > 1 ? "\(head) ×\(row.n)" : head).font(.subheadline).fontWeight(strong ? .semibold : .regular)
                    .foregroundStyle(strong ? .primary : .secondary)
                if let rest, !rest.isEmpty { Text(rest).font(.caption).foregroundStyle(.tertiary).lineLimit(2) }
            }
        }
    }

    private var icon: String {
        switch row.kind {
        case RunSteps.companion.MESSAGE: "bubble.left"
        case RunSteps.companion.SKILL, RunSteps.companion.CHANGED: "sparkles"
        default: "checkmark"
        }
    }

    /// A step's time as its chat writes it: the hour and minute.
    static func clock(_ at: String) -> String { BotChatKt.stepClock(iso: at) }
}

/// A page a reply made or changed (Android's PageChips): its title, a tap opens it in the viewer.
struct PageChip: View {
    let page: PageRef
    let onOpen: () -> Void

    var body: some View {
        Button(action: onOpen) {
            HStack(spacing: 10) {
                Image(systemName: "doc.richtext").foregroundStyle(.secondary)
                VStack(alignment: .leading, spacing: 2) {
                    Text(page.title).font(.subheadline.weight(.semibold)).lineLimit(1)
                    Text(tr("Page")).font(.caption).foregroundStyle(.secondary)
                }
            }
            .padding(.horizontal, 12).padding(.vertical, 8)
            .frame(maxWidth: 320, alignment: .leading)
            .background(.quaternary.opacity(0.5), in: .rect(cornerRadius: 12))
        }
        .buttonStyle(.plain)
    }
}

/// What a run learned, under its reply: the server's words, small and muted.
struct LearnedChipLabel: View {
    let text: String

    var body: some View {
        Text(text).font(.caption).foregroundStyle(.secondary)
            .padding(.horizontal, 10).padding(.vertical, 4)
            .background(.quaternary.opacity(0.5), in: .capsule)
    }
}

/// A "Learned" chip's way to the bot's settings: its Skills, on [skill] when it names one ("" or nil for the section).
struct SkillFocus: Hashable, Identifiable {
    let skill: String?
    var id: String { skill ?? "" }
}
