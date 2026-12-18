import Foundation
import Observation
import BotdotShared

/// The Vault for one signed-in botdot: the shared VaultStore's state, and what the search field holds. What it shows
/// and saves is the shared layer's (Vault, VaultLogin, VaultTypes), as on Android.
@MainActor
@Observable
final class VaultModel {
    private(set) var state: VaultState?
    var query = ""
    var error: String?

    let vault: VaultStore
    private var watching: Kotlinx_coroutines_coreJob?

    init(api: Api, settings: Settings) {
        vault = VaultStore(api: api, settings: settings)
    }

    /// Follows the store, and reads the Vault.
    func start() async {
        if watching == nil {
            watching = vault.watch { [weak self] state in
                MainActor.assumeIsolated { self?.state = state }
            }
        }
        await refresh()
    }

    func stop() {
        watching?.cancel(cause: nil)
        watching = nil
    }

    deinit {
        vault.close() // the screen went
    }

    /// Pull to refresh.
    func refresh() async {
        try? await vault.refresh()
    }

    /// The list as drawn: the entries the search shows, in their categories.
    var sections: [Vault.Section] { state?.sections(query: query) ?? [] }

    /// A tap on a category's heading: folded or open again, kept on this phone.
    func toggle(_ category: String) async {
        error = nil
        do {
            _ = try await vault.toggle(category: category)
        } catch {
            self.error = error.localizedDescription
        }
    }

    /// Saves the editor's [form] as [item] (nil: a new login). Nil when saved, else the server's sentence for the form.
    func save(_ item: VaultItem?, _ form: VaultLogin) async -> String? {
        do {
            try await vault.save(item: item, form: form)
            return nil
        } catch {
            return error.localizedDescription
        }
    }

    /// Deletes [item]. Nil when it went, else what to say in the form.
    func delete(_ item: VaultItem) async -> String? {
        do {
            try await vault.delete(item: item)
            return nil
        } catch {
            return error.localizedDescription
        }
    }

    /// What the last Sync, Lock or "Remove the file" said, at the bottom for a few seconds.
    var notice: String?
    /// Sync or Lock while it runs: its words ("Syncing…").
    private(set) var working: String?

    /// Connects Bitwarden with its API key. Nil when it connected, else what to say. The secret goes in this call only.
    func setUp(server: String, url: String, clientId: String, secret: String) async -> String? {
        do {
            if let refused = try await vault.setUp(server: server, url: url, clientId: clientId, clientSecret: secret) { return refused }
            notice = tr("Connected. Now unlock it.")
            return nil
        } catch {
            return error.localizedDescription
        }
    }

    /// Sync: Bitwarden reads its vault again.
    func sync() async { await work(tr("Syncing…")) { try await self.vault.sync() } }

    /// Lock: Bitwarden forgets its master password.
    func lock() async { await work(tr("Locking…")) { try await self.vault.lock() } }

    /// "Remove the file" (#253), after its question.
    func removeFile(_ place: SecretFilePlace) async { await work(nil) { try await self.vault.removeFile(place: place) } }

    private func work(_ words: String?, _ run: @escaping () async throws -> String) async {
        working = words
        defer { working = nil }
        do {
            notice = try await run()
        } catch {
            notice = error.localizedDescription
        }
    }

    /// Adds an SSH key: [key] pasted or read from its file, or empty for a new one botdot makes. The key with its
    /// public key, else the server's sentence.
    func addSshKey(name: String, key: String, bots: [String]) async -> Result<VaultItem, Error> {
        do {
            return .success(try await vault.addSshKey(name: name, key: key, bots: bots))
        } catch {
            return .failure(error)
        }
    }

    /// Adds the file the owner picked. Nil when it was saved, else what to say.
    func addFile(name: String, fileName: String, data: Data, bots: [String]) async -> String? {
        do {
            try await vault.addFile(name: name, fileName: fileName, data: data, bots: bots)
            notice = tr("Saved")
            return nil
        } catch {
            return error.localizedDescription
        }
    }

    /// Which bots may use a card, an identity, an SSH key or a file, and its category. Nil when saved, else what to say.
    func setBots(_ item: VaultItem, bots: [String], category: String) async -> String? {
        do {
            try await vault.setBots(item: item, bots: bots, category: category)
            notice = tr("Saved")
            return nil
        } catch {
            return error.localizedDescription
        }
    }

    /// Unlocks Bitwarden. Nil when it opened, else what to say.
    func unlock(_ master: String) async -> String? {
        do {
            return try await vault.unlock(master: master)
        } catch {
            return error.localizedDescription
        }
    }
}
