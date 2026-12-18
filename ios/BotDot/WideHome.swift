import SwiftUI
import BotdotShared

// The iPad's wide layout (#2415), as the Android app's on a tablet (MainActivity, ListGrip): from 600 points of a window
// in the regular size class the list stands beside the chat, and the owner drags its edge. An iPhone, and an iPad window
// narrower than that (Split View, Slide Over), keep the phone's Home. How wide the list may be and what its rows show are
// the shared ListWidth's rules; these views only draw them.

@MainActor
enum WideLayout {
    /// The Board's row of the list: raised while Home's page is in the main panel.
    static let BOARD = "board"

    /// What a window [width] points wide shows as its home (the shared Keypad.home): a compact window is a phone's, and so
    /// is every iPhone's, also a large one on its side, whose width class is regular.
    static func home(width: CGFloat, sizeClass: UserInterfaceSizeClass?, pad: Bool = UIDevice.current.userInterfaceIdiom == .pad) -> Keypad.Home {
        guard pad, sizeClass == .regular, width > 0 else { return .phone }
        return Keypad.shared.home(width: Int32(width))
    }

    /// The row of the list whose chat a screen shows (Android's `active`): a bot's id, a group's row, the Chief's; nil for none.
    static func row(of route: AnyHashable) -> String? {
        switch route.base {
        case let r as ChatRoute: r.botId
        case let r as GroupRoute: ListLayout.shared.groupRow(id: r.groupId)
        case is ChiefRoute: SettingsPanel.shared.CHIEF
        default: nil
        }
    }
}

/// The list and, right of its line, the chat. The list's width is the owner's (kept on this device, Settings.listWidth),
/// fitted to the window (ListWidth.fitting); [list] is drawn at that width, which says what its rows show.
struct WideSplit<ListColumn: View, Detail: View>: View {
    let settings: Settings
    let window: CGFloat
    /// The list stands beside the chat; hidden (between 600 and 840 points), a tab on the chat's edge shows it again.
    let shown: Bool
    let show: () -> Void
    @ViewBuilder let list: (Int) -> ListColumn
    /// The chat, told how wide the list beside it stands (0: hidden), for the room the settings panel needs.
    @ViewBuilder let detail: (Int) -> Detail
    /// The width the owner wants, as dragged; nil: the standard one.
    @State private var wanted: Int?

    var body: some View {
        let width = Int(ListWidth.shared.fitting(wanted: wanted.map { KotlinInt(int: Int32($0)) }, window: Int32(window)))
        HStack(spacing: 0) {
            if shown {
                list(width).frame(width: CGFloat(width))
                grip(width)
            }
            detail(shown ? width : 0).frame(maxWidth: .infinity)
                .overlay(alignment: .leading) {
                    if !shown {
                        ListToggle(action: show)
                            .padding(.vertical, 6).padding(.leading, 2).padding(.trailing, 4)
                            .background(.regularMaterial, in: UnevenRoundedRectangle(bottomTrailingRadius: 12, topTrailingRadius: 12))
                    }
                }
        }
        .animation(.snappy, value: shown)
        .task { wanted = (try? await settings.listWidthNow())?.intValue }
    }

    private func grip(_ width: Int) -> some View {
        ListGrip(width: width) { to in
            // What is kept is the width the list ended at, not how far the finger went past its limits.
            wanted = to.map { Int(ListWidth.shared.fitting(wanted: KotlinInt(int: Int32($0)), window: Int32(window))) }
        } keep: {
            let kept = wanted
            Task { _ = try? await settings.setListWidth(dp: kept.map { KotlinInt(int: Int32($0)) }) }
        }
    }
}

/// The line between the list and the chat, with a small handle on it (Android's ListGrip): dragged, it makes the list
/// wider or narrower; tapped twice, it puts the list back. [width]: the list's now. [change]: the width under the
/// finger, nil for the standard one. [keep]: the finger let go.
struct ListGrip: View {
    let width: Int
    let change: (Int?) -> Void
    let keep: () -> Void
    @State private var start: Int?

    var body: some View {
        Rectangle()
            .fill(Color(.separator))
            .frame(width: CGFloat(ListWidth.shared.LINE))
            .overlay {
                // The strip that takes the finger is wider than the line and lies over both neighbours.
                Capsule().fill(Color(.systemGray3)).frame(width: 4, height: 36)
                    .frame(width: 20)
                    .frame(maxHeight: .infinity)
                    .contentShape(.rect)
                    .gesture(DragGesture(minimumDistance: 2, coordinateSpace: .global)
                        .onChanged { g in
                            let from = start ?? width
                            start = from
                            change(from + Int(g.translation.width.rounded()))
                        }
                        .onEnded { _ in start = nil; keep() })
                    .onTapGesture(count: 2) { change(nil); keep() }
                    .accessibilityElement()
                    .accessibilityLabel(tr("Width of the list"))
                    .accessibilityValue("\(width)")
                    .accessibilityAdjustableAction { direction in
                        // VoiceOver's swipe up or down: a step of the narrowest list's width.
                        let step = Int(ListWidth.shared.LEAST)
                        switch direction {
                        case .increment: change(width + step)
                        case .decrement: change(width - step)
                        @unknown default: break
                        }
                        keep()
                    }
            }
            .zIndex(1)
            .accessibilityIdentifier("list-grip")
    }
}

/// The button that hides or shows the list (Android's in the chat's top bar): a window with its left side filled.
struct ListToggle: View {
    let action: () -> Void

    var body: some View {
        Button(action: action) { Image(systemName: "sidebar.left") }
            .accessibilityLabel(tr("Show or hide the list"))
            .accessibilityIdentifier("list-toggle")
    }
}
