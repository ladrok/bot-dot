import SwiftUI
import BotdotShared

extension EnvironmentValues {
    /// The apps of this botdot (ADR 353): an app's page in the viewer is held as the same app as its card.
    @Entry var appDesk: AppDesk? = nil
}

/// An interactive page's tile on the Board, drawn as the app itself (ADR 353), as Android's AppCard: a card with its
/// title, a small "App" badge and a menu (Open full screen, Change it…, Versions, Reset its data…, Remove from Board),
/// and the page below in the locked-down frame interactive pages already use, as high as the page says it is. What it
/// saves and is handed is the shared AppData's ([AppDesk]). The head takes the tap, the hold and the drag as the Board's
/// tiles do; a tap on the page itself is the app's.
struct AppCardView: View {
    let cell: BoardCell
    let desk: AppDesk
    /// The head's tap: the page in the viewer, as a page tile opens.
    let onFull: () -> Void
    /// Change it…: a new chat with the Chief, its box started with these words.
    let onChange: (String) -> Void
    /// Versions' Show: the page at that version in the viewer.
    let onShow: (DocumentView.Opening) -> Void
    /// The page is another version now, or off the Board: the Board read again.
    let onChanged: () -> Void
    let tell: (String) -> Void
    @State private var height: CGFloat
    @State private var versions: InteractiveView?
    @State private var resetting = false
    @State private var removing = false

    init(cell: BoardCell, desk: AppDesk, onFull: @escaping () -> Void, onChange: @escaping (String) -> Void, onShow: @escaping (DocumentView.Opening) -> Void, onChanged: @escaping () -> Void, tell: @escaping (String) -> Void) {
        self.cell = cell
        self.desk = desk
        self.onFull = onFull
        self.onChange = onChange
        self.onShow = onShow
        self.onChanged = onChanged
        self.tell = tell
        let page = cell.tile?.page
        _height = State(initialValue: CGFloat(page.map { desk.heightOf(botId: $0.bot, slug: $0.slug) } ?? AppCards.shared.HEIGHT_FIRST))
    }

    var body: some View {
        if let t = cell.tile, let page = t.page, let app = t.app {
            VStack(spacing: 0) {
                head(t)
                // The page scrolls inside the card when it is higher than the card may be.
                KeptFrame(frame: app.frame, hold: AppHold(desk: desk, botId: page.bot, slug: page.slug, rev: app.rev) { height = CGFloat($0) })
                    // The signed address is made anew with each read of the Board: the card keeps the one it was drawn with until the page has a new version.
                    .id("\(t.id) \(page.version.map { "\($0)" } ?? "") \(page.updatedAt ?? "")")
                    .frame(height: height)
                    .clipShape(UnevenRoundedRectangle(bottomLeadingRadius: 16, bottomTrailingRadius: 16))
                    .accessibilityLabel(t.title)
            }
            .background(Color.secondary.opacity(0.12), in: .rect(cornerRadius: 16))
            .opacity(cell.waiting ? 0.55 : 1)
            .sheet(item: $versions) { site in
                VersionsSheet(title: t.title, site: site, onShow: { n in
                    versions = nil
                    if let o = desk.opening(t: t, version: KotlinInt(int: Int32(n))) { onShow(o) }
                }, onCurrent: { n in
                    versions = nil
                    Task { tell(await said { try await desk.setVersion(botId: page.bot, slug: page.slug, n: Int32(n)) }); onChanged() }
                })
            }
            .alert(tr("Reset the data of “{title}”?", ["title": t.title]), isPresented: $resetting) {
                Button(tr("Reset"), role: .destructive) {
                    // Every frame of the page on this phone is handed nothing kept.
                    Task { tell(await said { try await desk.reset(botId: page.bot, slug: page.slug) }) }
                }
                Button(tr("Cancel"), role: .cancel) {}
            } message: {
                Text(tr("Everything the app saved is erased, on all your devices, and the app starts empty."))
            }
            .alert(tr("Remove “{title}”?", ["title": t.title]), isPresented: $removing) {
                Button(tr("Remove"), role: .destructive) {
                    Task {
                        if let failed = try? await desk.remove(botId: page.bot, slug: page.slug) { tell(failed) } else { onChanged() }
                    }
                }
                Button(tr("Cancel"), role: .cancel) {}
            } message: {
                Text(tr("It goes off your Board."))
            }
        }
    }

    /// Its icon, title, the "App" badge and the menu; the tap opens the page.
    private func head(_ t: Tile) -> some View {
        HStack(spacing: 8) {
            Image(systemName: "doc.text").font(.caption).foregroundStyle(.secondary)
            Text(t.title).font(.subheadline.weight(.semibold)).lineLimit(1)
            Text(tr("App")).font(.caption).foregroundStyle(.tertiary).lineLimit(1)
                .padding(.horizontal, 8).padding(.vertical, 1)
                .background(Color.secondary.opacity(0.15), in: .capsule)
            Spacer(minLength: 0)
            Menu {
                Button { onFull() } label: { Label(tr("Open full screen"), systemImage: "arrow.up.left.and.arrow.down.right") }
                if cell.askable { Button { onChange(desk.changeWords(t: t)) } label: { Label(tr("Change it…"), systemImage: "pencil") } }
                Button {
                    guard let page = t.page else { return }
                    Task {
                        let read = try? await desk.versions(botId: page.bot, slug: page.slug)
                        if let site = read?.site { versions = site } else if let failed = read?.failed { tell(failed) }
                    }
                } label: { Label(tr("Versions"), systemImage: "clock.arrow.circlepath") }
                Button { resetting = true } label: { Label(tr("Reset its data…"), systemImage: "arrow.counterclockwise") }
                Button(role: .destructive) { removing = true } label: { Label(tr("Remove from Board"), systemImage: "trash") }
            } label: {
                Image(systemName: "ellipsis").foregroundStyle(.secondary).frame(width: 36, height: 36).contentShape(.rect)
            }
            .tint(.secondary)
            .accessibilityLabel(tr("More"))
        }
        .padding(.leading, 16).padding(.trailing, 4).padding(.vertical, 4)
        .contentShape(.rect)
        .onTapGesture { onFull() }
        // Drag to move, by the head: a hold on the page is the app's.
        .draggable(cell.key)
        .accessibilityAddTraits(.isButton)
    }

    /// What a call of the desk says; only a cancel throws, and a cancelled one says nothing.
    private func said(_ call: () async throws -> String) async -> String {
        (try? await call()) ?? ""
    }
}

extension InteractiveView: @retroactive Identifiable {
    public var id: Int32 { current }
}

/// An app card's frame at the address it was first drawn with: a Board read signs a new one each time, which is not
/// loaded again (Android's remember of the frame); a new version of the page is a new KeptFrame (its .id).
private struct KeptFrame: View {
    @State private var frame: String
    let hold: AppHold

    init(frame: String, hold: AppHold) {
        _frame = State(initialValue: frame)
        self.hold = hold
    }

    var body: some View {
        InteractiveFrame(frame: frame, values: nil, go: { [frame] in InteractivePages.shared.go(frame: frame, url: $0) }, hold: hold)
    }
}
