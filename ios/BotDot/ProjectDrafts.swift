import BotdotShared
import Observation
import SwiftUI

/// What is half-typed on the projects' pages, by project and field (#2638; Android's ProjectDrafts): a page is made anew
/// each time it opens, and each field holds its own project's words. An empty text is a field open with nothing in it;
/// nil, nothing typed there.
@MainActor
@Observable
final class ProjectDrafts {
    static let shared = ProjectDrafts()

    /// Add a task's row: its words, whom it is for and when. `dropped`: the words the owner kept as text with ×, not read again.
    struct Adding {
        var typed = ""
        var who: String?
        var due: String?
        var repeat_: Repeat?
        var dropped = ""
    }

    static let decide = "decide"
    static let change = "change"
    static func todo(_ id: String) -> String { "todo.\(id)" }
    /// A card's Change, or a new card's ask (nil).
    static func card(_ id: String?) -> String { "card.\(id ?? "")" }
    /// Other, under a card's question `q`.
    static func answer(_ card: String, _ q: String?) -> String { "answer.\(card).\(q ?? "")" }

    private var kept: [String: String] = [:]
    private var rows: [String: Adding] = [:]

    subscript(project: String, field: String) -> String? {
        get { kept["\(project) \(field)"] }
        set { kept["\(project) \(field)"] = newValue }
    }

    /// The Add a task row of a project.
    subscript(adding project: String) -> Adding {
        get { rows[project] ?? Adding() }
        set { rows[project] = newValue }
    }

    /// Botdot took `words`: they leave the field, unless others were typed there meanwhile.
    func sent(_ project: String, _ field: String, _ words: String) {
        if self[project, field]?.trimmingCharacters(in: .whitespacesAndNewlines) == words.trimmingCharacters(in: .whitespacesAndNewlines) { self[project, field] = nil }
    }

    /// The card's ask left half-typed in a project with the cards `cards`: NEW, a card's id (its Change), or nil.
    func ask(_ project: String, cards: [String]) -> String? {
        let typed = { (field: String) in !(self[project, field] ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
        if typed(Self.card(nil)) { return ProjectCards.shared.NEW }
        return cards.first { typed(Self.card($0)) }
    }

    func clear() {
        kept = [:]
        rows = [:]
    }

    /// A text field's words, at most `most` characters; `start` until something is typed. `opened`: the field is there while it
    /// has a draft, so what a closing field still writes does not open it again.
    func field(_ project: String, _ field: String, start: String = "", most: Int, opened: Bool = false) -> Binding<String> {
        Binding(get: { self[project, field] ?? start }, set: { typed in
            if opened && self[project, field] == nil { return }
            self[project, field] = typed // first as typed: the field is drawn again when it is cut
            if typed.count > most { self[project, field] = String(typed.prefix(most)) }
        })
    }

    /// The words of a project's Add a task row.
    func task(_ project: String) -> Binding<String> {
        Binding(get: { self[adding: project].typed }, set: { typed in
            self[adding: project].typed = typed
            if typed.count > 300 { self[adding: project].typed = String(typed.prefix(300)) }
        })
    }
}
