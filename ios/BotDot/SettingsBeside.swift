import SwiftUI
import BotdotShared

// The settings panel beside the chat on the iPad (#2415), as Android's from 600 dp with room (the shared SettingsPanel):
// a bot's settings, its jobs or the Chief's settings stand right of the chat, which stays in use. Without room, or on
// the iPhone, a chat opens them over itself as before.

/// What a chat's gear, name, jobs button or "Learned" chip asks of the panel beside it; nil in the environment where
/// there is no room for one. Each says whether the panel took it: only the chat beside the list has one, and a chat
/// opened over another (the Chief's bot, a project's) opens its settings over itself as before.
struct SettingsBeside {
    /// The settings of [chat] (a bot's id, SettingsPanel.CHIEF), or closed when a panel is open (SettingsPanel.toggle).
    let toggle: (String) -> Bool
    /// A bot's scheduled jobs (SettingsPanel.jobs).
    let jobs: (String) -> Bool
    /// A bot's settings, on a skill when one is named (SettingsPanel.settings).
    let settings: (String, String?) -> Bool
}

extension EnvironmentValues {
    @Entry var settingsBeside: SettingsBeside? = nil
}

/// The panel: its screen in a stack of its own, with a button that closes it, or goes back from the jobs to the
/// settings they were opened from (SettingsPanel.back).
struct SettingsPanelView: View {
    let panel: Panel
    let home: HomeStore
    let figure: FigureDef?
    /// The panel after the close button.
    let close: (Panel?) -> Void
    /// The Chief's settings picked an earlier chat: it takes the place of the one beside the list.
    let chief: (String) -> Void

    var body: some View {
        NavigationStack {
            Group {
                if panel.chat == SettingsPanel.shared.CHIEF {
                    ChiefSettingsView(home: home, onChat: chief)
                } else if panel.jobs {
                    JobsView(home: home, botId: panel.chat, figure: figure)
                } else {
                    BotSettingsView(home: home, botId: panel.chat, figure: figure, focusSkill: panel.skill)
                }
            }
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    let back = SettingsPanel.shared.back(panel: panel)
                    Button { close(back) } label: { Image(systemName: back == nil ? "xmark" : "chevron.backward") }
                        .accessibilityLabel(back == nil ? tr("Close") : tr("Back"))
                        .accessibilityIdentifier("panel-close")
                }
            }
        }
        .id(panel)
    }
}
