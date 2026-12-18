import SwiftUI
import BotdotShared

/// Under a project's Project updates in its settings (Android's ProjectUpdateRows): where the update goes and that
/// report times stay combined until a rhythm is picked, then the report times, then, in red, that the last update could
/// not be delivered. Which lines show is the shared ProjectFaces'.
struct ProjectUpdateNotes: View {
    let project: Company

    var body: some View {
        ForEach(ProjectFaces.shared.updateNotes(c: project), id: \.self) { Text($0).font(.caption).foregroundStyle(.secondary) }
        ForEach(project.updates?.schedules ?? [], id: \.self) { Text($0).font(.caption).foregroundStyle(.secondary) }
        if let failed = ProjectFaces.shared.updateFailed(c: project) {
            Text(failed).font(.caption).foregroundStyle(.red).accessibilityIdentifier("project-update-failed")
        }
    }
}
