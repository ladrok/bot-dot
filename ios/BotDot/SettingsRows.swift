import SwiftUI
import UserNotifications
import BotdotShared

// Settings' rows as Android's SettingsScreen draws them (#2333): Appearance, Backups, Updates, Notifications, Feedback to
// the developers, Sign-ins and Version. What each says and when it shows is the shared layer's (AppSettingsState).

extension BackupDownloadAsked: @retroactive @unchecked Sendable {}

/// Appearance (#1867): System, Light or Dark, kept on this phone and drawn at once.
struct AppearanceRow: View {
    private let look = Look.shared

    var body: some View {
        Picker(tr("Appearance"), selection: Binding(get: { look.choice.id }, set: { look.choose($0) })) {
            ForEach(Appearance.companion.choices, id: \.id) { Text($0.label).tag($0.id) }
        }
        .accessibilityIdentifier("appearance")
    }
}

/// Backups (ADR 158): the off-site backup's state, when the last good one was while it fails, and a download of the
/// account made now, encrypted with a passphrase typed twice, saved where the owner picks in Files.
struct BackupsRow: View {
    let model: SettingsModel
    let state: AppSettingsState
    @State private var pass1 = ""
    @State private var pass2 = ""
    @State private var fetching = false
    @State private var file: URL?
    @State private var saving = false
    @State private var said: String?

    var body: some View {
        DisclosureGroup {
            if let last = state.backupLastGood { Text(last).font(.footnote).foregroundStyle(.secondary) }
            if state.showsBackupDownload {
                SecureField(tr("Passphrase"), text: $pass1).textContentType(.newPassword)
                SecureField(tr("Again"), text: $pass2).textContentType(.newPassword)
                Button(busy ? tr("Preparing…") : tr("Download")) { Task { await download() } }
                    .disabled(busy || !state.canDownloadBackup(passphrase: pass1))
                    .accessibilityIdentifier("backup-download")
                if let said { Text(said).font(.footnote).foregroundStyle(.secondary) }
            }
        } label: {
            LabeledContent(tr("Backups"), value: fetching ? tr("Preparing…") : state.backupValue ?? "")
        }
        .fileMover(isPresented: $saving, file: file) { result in
            switch result {
            case .success: said = tr("Saved")
            case .failure(let e): said = e.localizedDescription
            }
            if let file { try? FileManager.default.removeItem(at: file.deletingLastPathComponent()) }
            file = nil
        }
    }

    private var busy: Bool { fetching || state.preparing }

    private func download() async {
        said = nil
        fetching = true
        defer { fetching = false }
        guard let asked = await model.downloadBackup(pass1, pass2) else { return }
        pass1 = ""
        pass2 = ""
        do {
            file = try await model.fetchBackup(asked)
            saving = true
        } catch {
            said = tr("Couldn't download")
        }
    }
}

/// Updates (ADR 053, ADR 271): When the account moves to a new version (or, from an older front door, the switch),
/// what the waiting version says and brings, and Update now, asked first.
struct UpdatesRow: View {
    let model: SettingsModel
    let state: AppSettingsState
    let update: OwnUpdate
    @State private var askNow = false

    var body: some View {
        DisclosureGroup {
            if update.chooses {
                Picker(tr("When"), selection: Binding(get: { update.updateWhen ?? "" }, set: { to in Task { await model.setUpdateWhen(to) } })) {
                    ForEach(state.updateWhens, id: \.id) { Text($0.label).tag($0.id) }
                }
                .accessibilityIdentifier("update-when")
            } else {
                Toggle(tr("Update automatically"), isOn: Binding(get: { update.autoUpdate }, set: { on in Task { await model.setAutoUpdate(on) } }))
            }
            if let text = state.updateText { Text(text).font(.footnote).foregroundStyle(.secondary) }
            if update.canUpdate {
                Button(tr("Update now")) { askNow = true }.accessibilityIdentifier("update-now")
            }
            if !state.updateNotes.isEmpty { WhatsNewNotes(entries: state.updateNotes) }
        } label: {
            LabeledContent(tr("Updates"), value: update.value)
        }
        // While it moves, the section follows it.
        .task(id: update.moving) { if update.moving { await model.followUpdate() } }
        .alert(tr("Update now?"), isPresented: $askNow) {
            Button(tr("Update now")) { Task { await model.updateNow() } }
            Button(tr("Cancel"), role: .cancel) {}
        } message: {
            Text(state.updateNowWarning)
        }
    }
}

/// Notifications: whether this phone shows botdot's, checked again whenever the app comes back; a tap opens the
/// phone's own settings for them.
struct NotificationsRow: View {
    @State private var on: Bool?
    @Environment(\.openURL) private var openURL
    @Environment(\.scenePhase) private var phase

    var body: some View {
        Button {
            if let url = URL(string: UIApplication.openNotificationSettingsURLString) { openURL(url) }
        } label: {
            LabeledContent(tr("Notifications"), value: on.map { $0 ? tr("On") : tr("Off") } ?? "")
        }
        .foregroundStyle(.primary)
        .accessibilityIdentifier("notifications")
        .task(id: phase) {
            guard phase == .active else { return }
            let settings = await UNUserNotificationCenter.current().notificationSettings()
            on = [.authorized, .provisional, .ephemeral].contains(settings.authorizationStatus)
        }
    }
}

/// "Feedback to the developers" (#1571, ADR 259): on a managed machine each owner answers for their own account.
struct FeedbackSwitch: View {
    let model: SettingsModel
    let on: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Toggle(tr("Feedback to the developers"), isOn: Binding(get: { on }, set: { now in Task { await model.setFeedbackToDevelopers(now) } }))
            Text(tr("Your reports go to botdot's developers. Their text may be published without personal details; screenshots never are."))
                .font(.footnote).foregroundStyle(.secondary)
        }
    }
}

/// Sign-ins (ADR 028): sign out of this phone only (#1591), or every session of the account, this phone's too; either
/// way the phone signs in again with its passkey, as each question says.
struct SignInsRow: View {
    let app: AppModel
    let server: String
    @State private var askHere = false
    @State private var askEverywhere = false
    @State private var error: String?

    var body: some View {
        DisclosureGroup(tr("Sign-ins")) {
            Button(tr("Sign out of this device")) { askHere = true }.accessibilityIdentifier("sign-out-here")
            Button(tr("Sign out everywhere")) { askEverywhere = true }.accessibilityIdentifier("sign-out-everywhere")
            if let error { Text(error).font(.footnote).foregroundStyle(.red) }
        }
        .alert(tr("Sign out of this device?"), isPresented: $askHere) {
            Button(tr("Sign out")) { Task { await app.signOut(server) } }
            Button(tr("Cancel"), role: .cancel) {}
        } message: {
            Text(tr("Your other browsers and apps stay signed in. This phone signs in again with your passkey."))
        }
        .alert(tr("Sign out everywhere?"), isPresented: $askEverywhere) {
            Button(tr("Sign out everywhere")) { Task { error = await app.signOutEverywhere(server) } }
            Button(tr("Cancel"), role: .cancel) {}
        } message: {
            Text(tr("Every browser and app signed in to your account, this phone too, signs in again with your passkey."))
        }
    }
}

/// Version (#1610): which botdot runs, the app's and the server's, read-only and selectable; only with Advanced on.
struct VersionRow: View {
    let line: String

    var body: some View {
        LabeledContent(tr("Version")) {
            Text(line).textSelection(.enabled).multilineTextAlignment(.trailing)
        }
        .accessibilityIdentifier("version")
    }

    /// This app's version as the line names it: its version and its build.
    static var app: String {
        let info = Bundle.main.infoDictionary
        let version = info?["CFBundleShortVersionString"] as? String ?? ""
        let build = info?["CFBundleVersion"] as? String ?? ""
        return build.isEmpty || build == version ? version : "\(version) (\(build))"
    }
}
