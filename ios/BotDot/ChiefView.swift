import SwiftUI
import BotdotShared

/// The Chief of Staff's chat, as Android's: its latest conversation, another from the list or a new one (the toolbar's
/// menu). Each message with the team and project it
/// is about above it; the Chief's replies in Markdown, 👍 and 👎 under the ones it wrote unasked; what it is doing
/// while it replies, with Stop; what waits for its reply to end; the message box (Composer).
struct ChiefView: View {
    let home: HomeStore
    /// The conversation a notification asked for; nil, the latest.
    var chatId: String? = nil
    /// A new chat, starting with these words in its box (Storage's Ask the Chief); nil: the box as it was.
    var words: String? = nil
    /// Made once the screen is there: SwiftUI makes a destination's view more than once.
    @State private var model: ChiefModel?
    /// A bot a chip or a mail card opens: its chat, or its screen.
    @State private var chat: ChatRoute?
    @State private var screen: HomeView.ScreenOpen?
    /// What a bot's screen said as it closed ("I'm done" that did not go back), for a moment at the top.
    @State private var said: (text: String, count: Int) = ("", 0)
    /// A file under a reply or one a mail carries, opened in the viewer.
    @State private var opening: DocumentView.Opening?
    /// Its settings (Android's ChiefSettingsScreen), behind the gear.
    @State private var settings = false
    /// On the iPad with room, beside the chat instead (SettingsBeside).
    @Environment(\.settingsBeside) private var beside

    var body: some View {
        Group {
            if let model {
                ChiefChat(model: model, home: home, jump: { chatId.flatMap { home.jump.chief(chatId: $0)?.int32Value } }, onBot: { b in
                    if b.screen { screen = .init(id: b.id, name: b.name) } else { chat = ChatRoute(botId: b.id, name: b.name) }
                }, onFile: { opening = $0 })
            } else { Color.clear }
        }
        .replyFiles(api: home.api, from: model?.state?.name ?? "", opening: $opening)
        // A file the owner sent in this chat opens in the viewer from botdot's copy (#268).
        .environment(\.ownFile) { [chat = model?.state?.chatId, home] in DocumentView.shared.ownChiefFile(f: $0, chatId: chat, features: home.store.version.value.value?.features) }
        .environment(\.bubbleMentions, model?.mentions)
        .markdownChat(kind: "chief", id: model?.state?.chatId, own: Mentions.shared.CHIEF)
        .modifier(NoticeOverlay(notice: said.text.isEmpty ? nil : said.text, count: said.count))
        .navigationDestination(item: $chat) { r in ChatView(home: home, botId: r.botId, name: r.name) }
        .navigationDestination(item: $screen) { s in ScreenView(home: home, botId: s.id, name: s.name) { said = ($0, said.count + 1) } }
        .navigationDestination(item: $opening) { ViewerView(api: home.api, opening: $0) }
        .navigationDestination(isPresented: $settings) { ChiefSettingsView(home: home) { id in settings = false; model?.open(id) } }
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Button { if beside?.toggle(SettingsPanel.shared.CHIEF) != true { settings = true } } label: { Image(systemName: "gearshape") }.accessibilityLabel(tr("Settings"))
            }
        }
        .task {
            if model == nil {
                let m = ChiefModel(home: home, chatId: chatId)
                if let words { m.open(nil); m.fill(words) }
                model = m
            }
            model?.start()
        }
        .onDisappear { model?.stop() }
    }
}

private struct ChiefChat: View {
    let model: ChiefModel
    let home: HomeStore
    /// The message a search match or a project's question opens the conversation at (ChatJump), taken once.
    let jump: () -> Int32?
    let onBot: (ChiefDesk.ChipBot) -> Void
    let onFile: (DocumentView.Opening) -> Void
    @Environment(\.answerViews) private var views
    /// What waits for the owner's OK in this chat: at its end, and under a message that names it (ADR 252, ChatNeedsView).
    @State private var needs: NeedsYouModel?
    @State private var atBottom = true
    @State private var sentAt = 0
    /// The message a jump went to, marked for a moment (NewReplies).
    @State private var marked: String?
    /// The Skills, opened by a chip of a skill the Chief changed (ChiefChip.opensSkills).
    @State private var skills = false
    /// What a message's about line opens: its team's chat, or its project.
    @State private var group: GroupRoute?
    @State private var project: ProjectRoute?
    @FocusState private var focused: Bool

    var body: some View {
        Group {
            if let s = model.state, s.empty { empty(s) } else { chat }
        }
        .safeAreaInset(edge: .top, spacing: 0) {
            // The three latest earlier chats, one line under the header; a tap opens one and the row follows.
            RecentChatsRow(chats: RecentChats.shared.of(chats: model.state?.chats ?? [], openId: model.state?.chatId)) { model.open($0) }
        }
        .navigationTitle(model.state?.name ?? "")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar { ToolbarItem(placement: .topBarTrailing) { chats } }
        .modifier(NoticeOverlay(notice: model.state?.notice, count: Int(model.state?.noticeCount ?? 0)))
        .modifier(NoticeOverlay(notice: model.voice?.notice.text, count: model.voice?.notice.count ?? 0))
    }

    /// Nothing in it yet (as Android's): the Chief's head and name in the middle, the box under them, its own jobs under that.
    private func empty(_ s: ChiefState) -> some View {
        EmptyChatView(name: s.name, color: ChiefColorKt.CHIEF_COLOR, state: s.busy ? "working" : "idle", outfit: FigureDef.companion.CHIEF,
                      jobs: s.jobs, onJob: model.runJob) {
            Composer(box: model, placeholder: tr("Message the Chief…"), focused: $focused) { sentAt += 1 }
        }
        .environment(\.chatFigure, HomeModel.bundledFigure)
    }

    private var chat: some View {
        ScrollViewReader { scroll in
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 14) {
                    if let s = model.state, s.loaded {
                        Color.clear.frame(height: 1).onAppear { model.loadOlder() }
                        ForEach(s.messages, id: \.index) { m in
                            // The "New" line above the message botdot named, or the next one loaded (#2339).
                            if m.index == s.newAt?.int32Value { NewLineView(color: ChiefColorKt.CHIEF_COLOR) }
                            ChiefRow(line: m, onRate: { model.rate(m.index, $0) },
                                     onApprove: { await model.approve(m.index) }, onDecline: { await model.decline() },
                                     onAnswer: { await model.answer(m.index, $0) },
                                     onMail: { await model.mail(m.index, $0) },
                                     onPrepared: { await model.tapPrepared(m.index, $0) },
                                     onFacts: { await model.answerFacts(m.index, $0) },
                                     onChoose: { await model.choose(m.index, $0) },
                                     onDismissChoices: { await model.dismissChoices(m.index, $0) },
                                     onChip: { chip in if chip.opensSkills { skills = true } else { Task { if let b = await model.chipBot(chip) { onBot(b) } } } },
                                     onTopic: { topic in
                                         if let team = topic.teamId {
                                             Task { if let g = await model.teamChat(team) { group = GroupRoute(groupId: g.id, name: g.name) } }
                                         } else if let id = topic.projectId { project = ProjectRoute(id: id) }
                                     },
                                     onMailBot: { screen in
                                         // Found as a chip's bot is: read again, or said to be gone.
                                         Task {
                                             guard let b = await model.mailBot(m.index) else { return }
                                             onBot(ChiefDesk.ChipBot(id: b.id, name: b.name, screen: screen && b.screen))
                                         }
                                     },
                                     mailFile: { model.mailFile($0) }, onFile: onFile, chiefName: s.name,
                                     named: named(m.cards), needs: needs)
                                .viewReply(m.role == "user" ? nil : ViewReply(s.viewChat, id: ViewChats.shared.chiefId(chatId: s.chatId, index: m.index)) { await model.sendView($0, $1) })
                                .contextMenu {
                                    // Quote, Select text and Copy a message's words (Quote), as a bot's reply has them; the
                                    // owner's own bubble has its own (OwnMessageMenu).
                                    if !m.text.isEmpty && !m.pending && m.role != "user" {
                                        Button { model.quote(m.text, source: s.name) } label: { Label(tr("Quote"), systemImage: "text.quote") }
                                        SelectTextButton(text: views.copied(m.text), source: s.name)
                                        Button { UIPasteboard.general.string = views.copied(m.text) } label: { Label(tr("Copy"), systemImage: "doc.on.doc") }
                                    }
                                }
                                .modifier(Marked(on: marked == rowId(m.index)))
                                // Its conversation in its identity: another conversation's row at the same place starts
                                // anew (its card's Send and Approve), not with this one's taps.
                                .id(rowId(m.index))
                        }
                        if s.busy {
                            HStack {
                                ProgressView().controlSize(.small)
                                Text(s.line).font(.callout).foregroundStyle(.secondary).lineLimit(2)
                                if !s.boxStops { Spacer(); Button(tr("Stop")) { model.stopReply() }.font(.callout) }
                            }
                        }
                        ForEach(s.queued, id: \.id) { q in
                            VStack(alignment: .trailing, spacing: 4) {
                                Mine(text: q.text, files: q.attachments, waiting: true, about: CardEdit.shared.about(ref: q.card))
                                if q.steering { Text(tr("Steering…")).font(.caption).foregroundStyle(.secondary) }
                                else {
                                    HStack {
                                        if s.steers { Button(tr("Steer")) { model.steer(q) }.font(.caption) }
                                        Button(tr("Take back")) { model.takeBack(q) }.font(.caption)
                                    }
                                }
                            }
                            .frame(maxWidth: .infinity, alignment: .trailing)
                        }
                        if let sent = s.sent { Mine(text: sent.text, files: sent.attachments, waiting: true, about: CardEdit.shared.about(ref: sent.card)) }
                        // What a message names stands under it, not again here; a new, empty chat shows none, as on Android.
                        if !s.messages.isEmpty || s.sent != nil { ChatNeedsView(model: needs) }
                        // What the Chief watches, the answer to a mail the owner sent among them (ADR 311): under its chat, as Android's.
                        if !s.watches.isEmpty { WatchChipsView(watches: s.watches) { model.stopWatch($0) } }
                    } else if let failed = model.state?.failed {
                        VStack(spacing: 12) {
                            Text(failed).foregroundStyle(.secondary).multilineTextAlignment(.center)
                            Button(tr("Try again")) { Task { await model.reload() } }
                        }
                        .frame(maxWidth: .infinity)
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
            .environment(\.chatHere, ChatHere(route: model.state?.chatId.map { "chief/\($0)" } ?? "") { source, text in model.quote(text, source: source); toEnd(scroll); focused = true })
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
            .onChange(of: sentAt) { toEnd(scroll) }
            .onChange(of: focused) { _, on in
                guard on, atBottom else { return }
                toEnd(scroll, after: .milliseconds(350))
            }
            // A search match or a project's question opens the conversation at its message; else at the "New" line (#2339).
            .modifier(NewReplies(
                key: model.state?.chatId ?? "",
                jump: { jump().map { k in { await model.reachIndex(k) ? rowId(k) : nil } } },
                arrive: { await model.arrive() },
                toNew: {
                    guard await model.reachNew(), let at = model.state?.newAt else { return nil }
                    return rowId(at.int32Value)
                },
                leave: { model.clearNew() }, scroll: scroll, marked: $marked))
            .safeAreaInset(edge: .bottom) {
                // Not before the chat is read: a message would start a new conversation instead of the latest.
                if model.state?.loaded == true {
                    VStack(spacing: 6) {
                        if let plan = model.state?.plan {
                            ChatPlanDock(plan: plan, color: ChiefColorKt.CHIEF_COLOR, onFold: model.foldPlan, onDismiss: model.dismissPlan)
                                .padding(.horizontal).padding(.top, 6)
                        }
                        Composer(box: model, placeholder: tr("Message the Chief…"), focused: $focused) { sentAt += 1 }
                    }
                }
            }
        }
        .chatNeeds(home: home, chat: "chief", names: namedIds, model: $needs)
        .navigationDestination(isPresented: $skills) { SkillsView(home: home) }
        .navigationDestination(item: $group) { r in GroupChatView(home: home, groupId: r.groupId, name: r.name, figure: HomeModel.bundledFigure) }
        .navigationDestination(item: $project) { r in ProjectView(home: home, id: r.id, figure: HomeModel.bundledFigure) }
    }

    /// A message's row: its conversation and its place in the whole chat.
    private func rowId(_ index: Int32) -> String { "\(model.state?.chatId ?? "new")-\(index)" }

    /// The cards each message of the chat names (its line's cards, NamedCards.newest in ChiefDesk): they stand under
    /// those messages, not at its end.
    private var namedIds: [[String]] { (model.state?.messages ?? []).map { $0.cards }.filter { !$0.isEmpty } }

    /// The cards of Needs you [ids] name, as this chat has them now, one answered here faded.
    private func named(_ ids: [String]) -> [NeedsCard] {
        guard !ids.isEmpty, let cards = needs?.state?.named else { return [] }
        return NamedCards.shared.of(cards: cards, ids: ids)
    }

    /// The Chief's conversations, newest first, and New chat (made by its first message).
    private var chats: some View {
        Menu {
            Button { model.open(nil) } label: { Label(tr("New chat"), systemImage: "square.and.pencil") }
            if let list = model.state?.chats, !list.isEmpty {
                Section {
                    ForEach(list, id: \.id) { (c: ChiefChatSummary) in
                        Button { model.open(c.id) } label: {
                            if c.id == model.state?.chatId { Label(c.title, systemImage: "checkmark") }
                            else if c.unread > 0 { Text("\(c.title) · \(c.unread)") }
                            else { Text(c.title) }
                        }
                    }
                }
            }
        } label: {
            Image(systemName: "bubble.left.and.bubble.right")
        }
        .accessibilityLabel(tr("Chats"))
        .accessibilityIdentifier("chief-chats")
    }

    private func toEnd(_ scroll: ScrollViewProxy, after: Duration = .zero) {
        Task {
            if after > .zero { try? await Task.sleep(for: after) } else { await Task.yield() }
            withAnimation { scroll.scrollTo("end", anchor: .bottom) }
        }
    }

    /// What the chat's end shows: it changes when something is added there or the newest reply grows.
    private var tail: String {
        guard let s = model.state else { return "" }
        let m = s.messages.last
        return "\(s.messages.count)|\(m?.text.count ?? 0)|\(s.line)|\(s.queued.count)|\(s.sent?.text ?? "")"
    }
}

/// Under the Chief's header (Android's RecentChatsRow): a chip for each of the latest earlier chats, its title and,
/// wider than a phone, its short time, with a round mark before the title when it has new replies. The row scrolls
/// sideways; no earlier chat, no row.
struct RecentChatsRow: View {
    let chats: [ChiefChatSummary]
    let onOpen: (String) -> Void
    @State private var width: CGFloat = 0

    var body: some View {
        if !chats.isEmpty {
            ScrollView(.horizontal, showsIndicators: false) {
                RecentChatChips(chats: chats, phone: width < 640, onOpen: onOpen)
                    .padding(.horizontal).padding(.vertical, 6)
            }
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
            .accessibilityIdentifier("chief-recent-chats")
        }
    }
}

/// The row's chips: [phone] drops the times and keeps each chip narrower.
struct RecentChatChips: View {
    let chats: [ChiefChatSummary]
    let phone: Bool
    let onOpen: (String) -> Void

    var body: some View {
        HStack(spacing: 8) {
            ForEach(chats, id: \.id) { (c: ChiefChatSummary) in
                let marked = RecentChats.shared.marked(chat: c)
                Button { onOpen(c.id) } label: {
                    HStack(spacing: 8) {
                        if marked { Circle().fill(.primary).frame(width: 7, height: 7) }
                        Text(c.title).foregroundStyle(.secondary).lineLimit(1)
                        if !phone { Text(BotChatKt.chatClock(iso: c.updatedAt)).foregroundStyle(.tertiary).lineLimit(1) }
                    }
                    .font(.caption)
                    .padding(.horizontal, 12).padding(.vertical, 5)
                    .modifier(AtMost(width: phone ? 160 : 220))
                    .background(.thinMaterial, in: Capsule())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(marked ? tr("New reply") + ", " + c.title : c.title)
            }
        }
    }
}

/// A view as wide as it would be, but at most [width] (Android's widthIn(max)): a short chip hugs its title, a long one cuts it.
private struct AtMost: ViewModifier {
    let width: CGFloat
    func body(content: Content) -> some View { Capped(width: width) { content } }

    private struct Capped: Layout {
        let width: CGFloat
        private func proposal(_ subviews: Subviews) -> ProposedViewSize {
            ProposedViewSize(width: min(subviews.first?.sizeThatFits(.unspecified).width ?? 0, width), height: nil)
        }
        func sizeThatFits(proposal _: ProposedViewSize, subviews: Subviews, cache _: inout ()) -> CGSize {
            subviews.first?.sizeThatFits(proposal(subviews)) ?? .zero
        }
        func placeSubviews(in bounds: CGRect, proposal _: ProposedViewSize, subviews: Subviews, cache _: inout ()) {
            subviews.first?.place(at: bounds.origin, proposal: proposal(subviews))
        }
    }
}

/// One message of the Chief's chat: the owner's on the right; the Chief's, a bot's suggestion or report on the left,
/// with what it is about above it.
struct ChiefRow: View {
    let line: ChiefLine
    let onRate: (String) -> Void
    var onApprove: () async -> Bool = { false }
    var onDecline: () async -> Void = {}
    var onAnswer: ([String]) async -> Bool = { _ in false }
    var onMail: (String) async -> Bool = { _ in false }
    /// A prepared card's button: its answer (ADR 308).
    var onPrepared: (String) async -> Bool = { _ in false }
    /// The "Remember these" card: the places of the lines kept, or nil for Not now (ADR 290).
    var onFacts: ([Int]?) async -> Bool = { _ in false }
    /// A quick answer, and the × that puts them away (true) or Undo (false).
    var onChoose: (String) async -> Bool = { _ in false }
    var onDismissChoices: (Bool) async -> Bool = { _ in false }
    var onChip: (ChiefChip) -> Void = { _ in }
    /// The line of what it is about tapped: its team's chat, or with no team its project (Android's AboutLine).
    var onTopic: (ChiefTopic) -> Void = { _ in }
    /// The mail card's bot tapped: its chat, or its screen (true).
    var onMailBot: (Bool) -> Void = { _ in }
    var mailFile: (Attachment) -> DocumentView.Opening? = { _ in nil }
    var onFile: (DocumentView.Opening) -> Void = { _ in }
    /// Whose pages the Chief's own are, in the viewer's way back.
    var chiefName: String = ""
    /// The cards of Needs you it names (ADR 252), and Needs you that answers them.
    var named: [NeedsCard] = []
    var needs: NeedsYouModel? = nil

    /// A page chip's page in the viewer: at the Chief's routes with its name for the Chief's own, at its bot's for a bot's.
    static func opening(_ page: PageRef, chiefName: String) -> DocumentView.Opening {
        DocumentView.shared.ofPage(botId: page.botId, slug: page.slug, title: page.title,
                                   from: page.botId == Pages.shared.CHIEF ? chiefName : page.bot)
    }

    var body: some View {
        VStack(alignment: line.role == "user" ? .trailing : .leading, spacing: 6) {
            // What the owner steered into this reply while the Chief worked (ADR 040), before it, in the order read.
            ForEach(Array(line.steered.enumerated()), id: \.offset) { _, st in
                VStack(alignment: .trailing, spacing: 4) {
                    Mine(text: st.text, files: st.attachments, waiting: false)
                    Text(st.foot).font(.caption).foregroundStyle(.tertiary)
                }
                .frame(maxWidth: .infinity, alignment: .trailing)
            }
            if let topic = line.topic, !line.pending {
                // On the right above all but the Chief's own, as Android's (`mine`: not the Chief's).
                AboutLine(topic: topic) { onTopic(topic) }
                    .frame(maxWidth: .infinity, alignment: line.role == "chief" ? .leading : .trailing)
            }
            if let update = line.update {
                // A project update with its data: its card alone, with its time, as on Android (#1755).
                ProjectUpdateCardView(card: update, key: line.updateKey)
                if !line.time.isEmpty { Text(line.time).font(.caption2).foregroundStyle(.tertiary) }
            } else if let version = line.version {
                // The note of a new version with its data: its card alone, with its time, as on Android (#1759).
                VersionUpdateCardView(card: version, opens: line.versionOpens)
                if !line.time.isEmpty { Text(line.time).font(.caption2).foregroundStyle(.tertiary) }
            } else if line.role == "user" {
                Mine(text: line.text, files: line.files, waiting: false, about: line.about)
            } else {
                if let from = line.from { Text(from).font(.footnote).foregroundStyle(.secondary) }
                if !line.text.isEmpty { MarkdownView(text: line.text, draft: line.pending) }
                if let from = line.document { OpenAsDocumentButton(text: line.text, from: from) }
                if let error = line.error { Text(error).foregroundStyle(.red) }
                ReplyFilesView(files: line.files)
                // The pages it saved, and those its bots saved for it (Android's PageChips): a tap opens one.
                ForEach(line.pages, id: \.self) { page in
                    PageChip(page: page) { onFile(Self.opening(page, chiefName: chiefName)) }
                }
                if let plan = line.plan { PlanFoldView(plan: plan) }
                if !line.chips.isEmpty { ChiefChips(chips: line.chips, onTap: onChip) }
                // The cards it names, under it, to answer here (ADR 252).
                if let needs, !named.isEmpty { NamedCardsView(cards: named, model: needs) }
                if let mail = line.mail {
                    MailCardView(mail: mail, onPick: onMail, onBot: { onMailBot(false) }, onScreen: { onMailBot(true) },
                                 opening: mailFile, onFile: onFile)
                }
                // A prepared action's card the server hands out as data (ADR 308), with its own buttons.
                if let card = line.prepared { PreparedCardView(card: card, onTap: onPrepared) }
                // The "Remember these" card (ADR 290): above its message's answer buttons, which stay.
                if let facts = line.facts { FactsCardView(facts: facts, onAnswer: onFacts) }
                if line.suggests { SuggestionButtons(onApprove: onApprove, onDecline: onDecline) }
                if line.declined { Text(tr("You declined it")).font(.footnote).foregroundStyle(.secondary) }
                if !line.quickAnswers.isEmpty {
                    Choices(choices: line.quickAnswers, yes: Int(line.yes), color: ChiefColorKt.CHIEF_COLOR,
                            canDismiss: line.canDismiss, dismissed: line.dismissed, onAnswer: onChoose, onDismiss: onDismissChoices)
                }
                if !line.questions.isEmpty { QuestionsBox(questions: line.questions, choices: line.choices, of: line.questionsOf, onSend: onAnswer) }
                if !line.time.isEmpty || line.rates {
                    HStack(spacing: 12) {
                        if !line.time.isEmpty { Text(line.time).font(.caption2).foregroundStyle(.tertiary) }
                        if line.rates { Thumbs(rating: line.rating, onTap: onRate) }
                    }
                }
            }
        }
    }
}

/// What a message is about (ADR 223, ADR 260), as Android's AboutLine: the project, then the team in its colour, or with no
/// team the project in its colour. A tap opens the team's chat, or the project.
struct AboutLine: View {
    let topic: ChiefTopic
    let open: () -> Void

    var body: some View {
        Button(action: open) {
            HStack(spacing: 6) {
                RoundedRectangle(cornerRadius: 4).fill(ContactRow.tint(topic.color)).frame(width: 14, height: 14)
                if let project = topic.project {
                    Text(project).foregroundStyle(.secondary).lineLimit(1)
                    Text("›").foregroundStyle(.tertiary)
                }
                Text(topic.name).fontWeight(.semibold).foregroundStyle(ContactRow.tint(topic.color)).lineLimit(1)
            }
            .font(.caption)
            .padding(.horizontal, 4).padding(.vertical, 2)
            .contentShape(.rect)
        }
        .buttonStyle(.plain)
    }
}

/// 👍 and 👎 under a message the Chief wrote unasked: the one tapped filled in the Chief's colour.
struct Thumbs: View {
    let rating: String?
    let onTap: (String) -> Void

    var body: some View {
        HStack(spacing: 4) {
            ForEach([(Ratings.shared.UP, "hand.thumbsup", tr("More like this")), (Ratings.shared.DOWN, "hand.thumbsdown", tr("Less like this"))], id: \.0) { value, icon, label in
                let on = rating == value
                Button { onTap(value) } label: {
                    Image(systemName: on ? "\(icon).fill" : icon)
                        .foregroundStyle(on ? ContactRow.tint(ChiefColorKt.CHIEF_COLOR) : Color.secondary)
                        .frame(width: 32, height: 32)
                }
                .buttonStyle(.plain)
                .accessibilityLabel(label)
                .accessibilityAddTraits(on ? .isSelected : [])
            }
        }
    }
}

/// A bot's suggestion that waits: nothing happens until Approve (or an answer in the owner's own words); Decline drops it.
struct SuggestionButtons: View {
    let onApprove: () async -> Bool
    let onDecline: () async -> Void
    @State private var busy = false

    var body: some View {
        HStack(spacing: 8) {
            Button(tr("Decline")) { act { await onDecline() } }.buttonStyle(.bordered)
            Button(tr("Approve")) { act { _ = await onApprove() } }.buttonStyle(.borderedProminent)
        }
        .disabled(busy)
    }

    private func act(_ go: @escaping () async -> Void) {
        busy = true
        Task { await go(); busy = false }
    }
}
