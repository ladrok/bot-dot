import SwiftUI
import BotdotShared

/// Several questions at once (a bot's, the Chief's, or a group member's): a box under each, its choices under it to
/// fill it, and one Send for all. Sent, it goes; refused, what was typed stays for Send again. What was typed and not
/// sent is kept while the app runs (the shared CardDrafts, #1545): the card scrolled away or drawn again has it back.
struct QuestionsBox: View {
    let questions: [String]
    let choices: [[String]]
    /// The reply it stands under, which names the card with its questions; nil keeps nothing of what was typed.
    var of: String? = nil
    let onSend: ([String]) async -> Bool
    /// Every card's unsent answers, as Android's Components.kt keeps them.
    private static let drafts = CardDrafts(most: 100)
    @State private var answers: [String] = []
    @State private var sending = false
    @State private var sent = false

    var body: some View {
        if !sent {
            VStack(alignment: .leading, spacing: 12) {
                ForEach(Array(questions.enumerated()), id: \.offset) { (i, q: String) in question(i, q) }
                HStack {
                    Spacer()
                    Button(tr("Send"), action: send).buttonStyle(.borderedProminent)
                        .disabled(sending || !answers.contains { !$0.trimmingCharacters(in: .whitespaces).isEmpty })
                }
            }
            .padding(14)
            .background(.quaternary.opacity(0.5), in: .rect(cornerRadius: 14))
            // Its answers as they were left, and again when it is another card (Android's remember(draft)).
            .task(id: key ?? questions.joined(separator: "\n")) { answers = load() }
        }
    }

    private func question(_ i: Int, _ q: String) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(q).font(.subheadline)
            TextField("", text: binding(i), axis: .vertical).lineLimit(1...6).textFieldStyle(.roundedBorder)
            if i < choices.count, !choices[i].isEmpty {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 6) {
                        ForEach(choices[i], id: \.self) { (c: String) in
                            Button(c) { set(i, c) }
                                .buttonStyle(.bordered).tint(answer(i) == c ? .accentColor : .secondary)
                        }
                    }
                }
            }
        }
    }

    private func answer(_ i: Int) -> String { i < answers.count ? answers[i].trimmingCharacters(in: .whitespaces) : "" }

    private func binding(_ i: Int) -> Binding<String> {
        Binding(get: { i < answers.count ? answers[i] : "" }, set: { v in set(i, v) })
    }

    private var key: String? { of.map { QuestionsBox.drafts.key(of: $0, questions: questions) } }

    private func load() -> [String] {
        guard let key else { return Array(repeating: "", count: questions.count) }
        return QuestionsBox.drafts.of(key: key, size: Int32(questions.count))
    }

    private func set(_ i: Int, _ v: String) {
        guard i < answers.count else { return }
        answers[i] = v
        if let key { QuestionsBox.drafts.put(key: key, answers: answers) }
    }

    private func send() {
        sending = true
        let all = answers
        Task {
            if await onSend(all) { if let key { QuestionsBox.drafts.drop(key: key) }; sent = true }
            sending = false
        }
    }
}
