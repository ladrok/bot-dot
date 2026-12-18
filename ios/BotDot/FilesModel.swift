import Foundation
import Observation
import BotdotShared

/// One folder of Files: whose files, which place, and the folder in it. A folder tapped opens as another.
struct FilesPlace: Hashable {
    let owner: String
    let name: String
    var place: String = ""
    var path: String = ""
    /// A file to open over the folder once it shows (the board's Files tile).
    var file: String = ""
    /// Shown as a grid: a folder opened from a grid stays one, as Android keeps it for the whole screen.
    var grid = false
}

/// One folder of a bot's, the Chief's or a project's files (FilesStore): what it shows and does is the shared layer's,
/// as on Android. A change it makes answers in a few words ([notice]); a failed one says why.
@MainActor
@Observable
final class FilesModel {
    private(set) var state: FilesState?
    var notice: String?
    private(set) var busy = false
    /// How far a whole folder's upload is ("Uploading Photos: 3 of 40"); nil when none goes.
    private(set) var progress: String?

    let files: FilesStore
    private var watching: Kotlinx_coroutines_coreJob?
    /// Where files saved for Share go, gone with the folder's screen.
    private let shared = FileManager.default.temporaryDirectory.appendingPathComponent("files").appendingPathComponent(UUID().uuidString)

    init(api: Api, at: FilesPlace) {
        files = FilesStore(api: api, ownerId: at.owner, name: at.name, place: at.place, path: at.path)
        if at.grid { files.setGrid(on: true) }
    }

    func start() {
        guard watching == nil else { return }
        watching = files.watch { [weak self] state in
            MainActor.assumeIsolated { self?.state = state }
        }
        files.start()
    }

    func stop() {
        watching?.cancel(cause: nil)
        watching = nil
    }

    deinit {
        files.close()
        try? FileManager.default.removeItem(at: shared)
    }

    func refresh() async { try? await files.refresh() }

    /// Does [act], saying what it answers, or why it failed.
    func run(_ act: @escaping (FilesStore) async throws -> String?) async {
        busy = true
        defer { busy = false }
        do {
            if let said = try await act(files) { notice = said }
        } catch {
            notice = error.localizedDescription
        }
    }

    /// Uploads [picked] (where each copy is, its name); [unread]: the names of those the phone couldn't read, said too.
    func upload(_ picked: [(URL, String)], unread: [String] = []) async {
        guard !picked.isEmpty || !unread.isEmpty else { return }
        await run { try await $0.upload(paths: picked.map { $0.0.path }, names: picked.map { $0.1 }, unread: unread) }
        for (url, _) in picked { try? FileManager.default.removeItem(at: url.deletingLastPathComponent()) }
    }

    /// Move to… or Copy to… for [entries] (one, or the selection): the shared CarryDesk, its unread folders said here.
    func carry(_ move: Bool, _ entries: [WorkspaceEntry]) -> CarryDesk {
        files.carry(move: move, entries: entries) { [weak self] said in MainActor.assumeIsolated { self?.notice = said } }
    }
    func carried(_ desk: CarryDesk) async { await run { try await $0.carried(desk: desk) } }

    func makeFolder(_ name: String) async { await run { try await $0.makeFolder(name: name); return nil } }
    func rename(_ e: WorkspaceEntry, to name: String) async { await run { try await $0.rename(e: e, name: name); return nil } }
    func keep(_ e: WorkspaceEntry, _ on: Bool) async { await run { try await $0.keep(e: e, on: on) } }
    func delete(_ entries: [WorkspaceEntry]) async { await run { try await $0.delete(entries: entries) } }
    func startComputer() async { await run { try await $0.startComputer(); return nil } }

    /// The question before a delete of [entries], or nil when it couldn't be counted (said).
    func deleteWords(_ entries: [WorkspaceEntry]) async -> String? {
        do { return try await files.deleteWords(entries: entries) } catch { notice = error.localizedDescription; return nil }
    }

    /// A whole folder picked on the phone (#576), uploaded with its folders; how far it is shown while it goes.
    func uploadFolder(_ name: String, paths: [String], names: [String], dirs: [String]) async {
        going = true
        await run { files in
            try await files.uploadFolder(name: name, paths: paths, names: names, dirs: dirs) { @Sendable [weak self] said in
                Task { @MainActor in if self?.going == true { self?.progress = said } }
            }
        }
        going = false
        progress = nil
    }

    /// A folder's upload goes: its progress is shown until it ends, never after.
    private var going = false

    /// New project: made with this bot in it and shown; its bots, for the Bots… that follows, or nil (said).
    func newProject(_ name: String) async -> Project? {
        do { return try await files.makeProject(name: name) } catch { notice = error.localizedDescription; return nil }
    }

    func setBots(_ project: String, _ bots: [String]) async { await run { try await $0.setBots(project: project, bots: bots); return nil } }

    func deleteProjectWords(_ name: String) async -> String? {
        do { return try await files.deleteProjectWords(name: name) } catch { notice = error.localizedDescription; return nil }
    }

    func deleteProject(_ name: String) async { await run { try await $0.deleteProject(name: name) } }

    /// A grid card's picture saved on the phone: botdot's small copy of [src], read again when the file changed ([at]).
    func thumbnail(_ src: String, at: String?) async -> String? {
        try? await files.thumbnail(src: src, at: at, dir: shared.appendingPathComponent("thumbs").path)
    }

    /// The file [opening] saved in the app's own storage, for Share; nil when it couldn't be (said).
    func saved(_ opening: DocumentView.Opening) async -> URL? {
        await ViewerModel.save(DocumentViewer(api: files.api, opening: opening), in: shared.appendingPathComponent(UUID().uuidString)) { self.notice = $0 }
    }
}
