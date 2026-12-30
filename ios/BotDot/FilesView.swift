import PhotosUI
import SwiftUI
import UniformTypeIdentifiers
import BotdotShared

/// Files on the iPhone (#1368, #2350), as Android's: one folder of a bot's, the Chief's or a project's files, folders
/// first in the order picked under Sort, as a list or a grid with pictures as themselves. At the top: the place (on
/// botdot, the computer, each project with its bots, what is kept in mind, New project) and search in every place. A
/// folder opens as the next screen, a file in the viewer; press and hold an entry for what it can do, or Select to pick
/// several, with All and a bar of Move, Copy, Share and Delete; + uploads from Photos or Files, a whole folder, or makes
/// a folder. A computer that is off starts only on a tap.
struct FilesView: View {
    let at: FilesPlace
    @State private var model: FilesModel
    @State private var photos: [PhotosPickerItem] = []
    @State private var picking = false
    @State private var importing: Importing?
    @State private var naming: Naming?
    @State private var typed = ""
    @State private var deleting: FilesDelete?
    @State private var sharing: SharedFile?
    /// Move to… or Copy to… on screen.
    @State private var carrying: CarryDesk?
    /// The file asked for on the way in, opened once over the folder.
    @State private var opened: DocumentView.Opening?
    @State private var fileOpened = false
    /// A project's Bots…: its name and the bots picked so far.
    @State private var members: Members?
    @State private var deletingProject: (name: String, words: String)?

    /// A name asked for: a new folder, a new project, or an entry's new name.
    private enum Naming: Identifiable {
        case folder
        case project
        case rename(WorkspaceEntry)
        var id: String {
            switch self {
            case .folder: "folder"
            case .project: "project"
            case .rename(let e): "rename:" + e.path
            }
        }
        var title: String {
            switch self {
            case .folder: tr("New folder")
            case .project: tr("New project")
            case .rename: tr("Rename")
            }
        }
        var button: String { if case .rename = self { tr("Rename") } else { tr("Make") } }
    }

    /// What Files picks on the phone: files, or one whole folder.
    private enum Importing { case files, folder }

    struct Members: Identifiable {
        let project: String
        var picked: Set<String>
        var id: String { project }
    }

    init(api: Api, at: FilesPlace) {
        self.at = at
        _model = State(initialValue: FilesModel(api: api, at: at))
    }

    var body: some View {
        content
            .safeAreaInset(edge: .top, spacing: 0) {
                if let busy = model.state?.going {
                    Text(busy).font(.footnote).foregroundStyle(.secondary).frame(maxWidth: .infinity, alignment: .leading)
                        .padding(.horizontal).padding(.vertical, 6).background(.bar).accessibilityIdentifier("files-busy")
                }
            }
            .navigationTitle(model.state.map { $0.selecting ? $0.selectedWords : $0.title } ?? at.name)
            .navigationBarTitleDisplayMode(.inline)
            .navigationBarBackButtonHidden(model.state?.selecting == true)
            .toolbar { toolbar }
            .modifier(Searching(on: model.state?.searches == true && model.state?.selecting != true,
                                query: Binding(get: { model.state?.query ?? "" }, set: { model.files.search(query: $0) })))
            .refreshable { await model.refresh() }
            .overlay(alignment: .bottom) { Notice(text: $model.notice) }
            .alert(naming?.title ?? "", isPresented: Binding(get: { naming != nil }, set: { if !$0 { naming = nil } })) {
                TextField(tr("Name"), text: $typed)
                Button(tr("Cancel"), role: .cancel) { naming = nil }
                Button(naming?.button ?? "") { name() }
                    .disabled(typed.trimmingCharacters(in: .whitespaces).isEmpty)
            }
            .alert(tr("Delete?"), isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } })) {
                Button(tr("Cancel"), role: .cancel) { deleting = nil }
                Button(tr("Delete"), role: .destructive) {
                    if let ask = deleting { Task { await model.delete(ask) } }
                    deleting = nil
                }
            } message: {
                Text(deleting?.words ?? "")
            }
            .alert(tr("Delete?"), isPresented: Binding(get: { deletingProject != nil }, set: { if !$0 { deletingProject = nil } })) {
                Button(tr("Cancel"), role: .cancel) { deletingProject = nil }
                Button(tr("Delete"), role: .destructive) {
                    if let name = deletingProject?.name { Task { await model.deleteProject(name) } }
                    deletingProject = nil
                }
            } message: {
                Text(deletingProject?.words ?? "")
            }
            .sheet(item: $members) { m in
                ProjectBotsSheet(project: m.project, bots: model.state?.eligible ?? [], picked: m.picked) { picked in
                    Task { await model.setBots(m.project, Array(picked)) }
                }
            }
            .sheet(item: $sharing) { ShareSheet(urls: $0.urls) }
            .sheet(isPresented: Binding(get: { carrying != nil }, set: { if !$0 { carrying = nil } })) {
                if let desk = carrying {
                    CarryView(desk: desk) { Task { await model.carried(desk) } }
                }
            }
            .onChange(of: photos) { pick(photos) }
            // A picker presented from the menu's button: one placed in a Menu doesn't open reliably.
            .photosPicker(isPresented: $picking, selection: $photos, matching: .any(of: [.images, .videos]))
            // One importer for files and a folder: two on one view, only the last opens.
            .fileImporter(isPresented: Binding(get: { importing != nil }, set: { if !$0 { importing = nil } }),
                          allowedContentTypes: importing == .folder ? [.folder] : [.item],
                          allowsMultipleSelection: importing != .folder) { result in
                let folder = importing == .folder
                let spot = model.files.spot
                guard case .success(let urls) = result else { return }
                if folder, let url = urls.first {
                    Task { await uploadFolder(url, to: spot) }
                } else {
                    let copies = urls.map { ($0.lastPathComponent, Self.copied($0)) }
                    Task { await model.upload(copies.compactMap(\.1), unread: copies.filter { $0.1 == nil }.map(\.0), to: spot) }
                }
            }
            .navigationDestination(item: $opened) { ViewerView(api: model.files.api, opening: $0) }
            .task {
                model.start()
                if !at.file.isEmpty, !fileOpened { fileOpened = true; opened = model.files.openingOf(path: at.file) }
            }
            .onDisappear { model.stop() }
    }

    @ViewBuilder
    private var content: some View {
        if let s = model.state {
            switch s.pane {
            case .computerOff:
                ContentUnavailableView {
                    Label(tr("The computer is off."), systemImage: "power")
                } actions: {
                    Button(tr("Start the computer")) { Task { await model.startComputer() } }.buttonStyle(.borderedProminent)
                }
            case .pcAway:
                ContentUnavailableView(tr("Your own PC is away."), systemImage: "desktopcomputer")
            case .gone:
                ContentUnavailableView {
                    Label(tr("This folder is gone."), systemImage: "folder.badge.questionmark")
                } actions: {
                    Button(tr("Back to the top")) { model.files.go(place: s.place) }.accessibilityIdentifier("back-to-top")
                }
            case .failed:
                ContentUnavailableView(s.failedWords, systemImage: "exclamationmark.triangle")
            case .loading:
                ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
            case .empty:
                ContentUnavailableView(s.emptyWords, systemImage: "folder")
            case .searchFailed:
                ContentUnavailableView {
                    Label(s.searchFailedWords, systemImage: "exclamationmark.triangle")
                } actions: {
                    Button(tr("Try again")) { model.files.retrySearch() }
                }
            case .entries:
                // Keyed by place and path: a search finds the same path in more than one place.
                let keyed = s.shown.indices.map { (key: s.shownAt[$0] + "\u{0}" + s.shown[$0].path, i: $0) }
                if s.grid {
                    ScrollView {
                        LazyVGrid(columns: [GridItem(.adaptive(minimum: 108), spacing: 12)], spacing: 12) {
                            ForEach(keyed, id: \.key) { k in cell(s, k.i, s.shown[k.i]) }
                        }
                        .padding(12)
                    }
                } else {
                    List {
                        ForEach(keyed, id: \.key) { k in row(s, k.i, s.shown[k.i]) }
                    }
                    .listStyle(.plain)
                }
            }
        } else {
            ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }

    /// One entry of the list: a tap opens it, or while picking picks it.
    @ViewBuilder
    private func row(_ s: FilesState, _ i: Int, _ e: WorkspaceEntry) -> some View {
        let kind = s.kind(e: e)
        let label = EntryRow(name: e.name, detail: s.detail(i: Int32(i)), icon: Self.icon(kind), tint: Self.tint(kind))
        entry(s, i, e) {
            if s.selecting {
                HStack(spacing: 12) {
                    Image(systemName: s.selected.contains(e.path) ? "checkmark.circle.fill" : "circle")
                        .foregroundStyle(s.selected.contains(e.path) ? AnyShapeStyle(.tint) : AnyShapeStyle(.tertiary))
                    label
                }
            } else {
                label
            }
        }
        .listRowBackground(s.selected.contains(e.path) ? Color.accentColor.opacity(0.12) : nil)
    }

    /// One card of the grid: a picture as itself, else its icon, with its name under it.
    @ViewBuilder
    private func cell(_ s: FilesState, _ i: Int, _ e: WorkspaceEntry) -> some View {
        let on = s.selected.contains(e.path)
        entry(s, i, e) {
            VStack(spacing: 6) {
                Color(.systemBackground)
                    .aspectRatio(1.2, contentMode: .fit)
                    .overlay { Thumb(model: model, src: s.thumb(i: Int32(i)), at: e.at, icon: Self.icon(s.kind(e: e)), tint: Self.tint(s.kind(e: e))) }
                    .clipShape(.rect(cornerRadius: 8))
                Text(e.name).font(.caption).lineLimit(2).multilineTextAlignment(.center).foregroundStyle(.primary)
            }
            .padding(8)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
            .background(on ? Color.accentColor.opacity(0.18) : Color(.secondarySystemBackground), in: .rect(cornerRadius: 12))
            .overlay(alignment: .topTrailing) {
                if s.selecting {
                    Image(systemName: on ? "checkmark.circle.fill" : "circle").foregroundStyle(on ? AnyShapeStyle(.tint) : AnyShapeStyle(.secondary)).padding(6)
                }
            }
            .contentShape(.rect)
        }
        .buttonStyle(.plain)
    }

    /// An entry's tap and its press: a folder opens as the next screen, a file in the viewer; while picking, a tap picks.
    @ViewBuilder
    private func entry<L: View>(_ s: FilesState, _ i: Int, _ e: WorkspaceEntry, @ViewBuilder label: () -> L) -> some View {
        Group {
            if s.selecting {
                Button { model.files.toggle(path: e.path) } label: { label() }
                    .accessibilityAddTraits(s.selected.contains(e.path) ? .isSelected : [])
            } else if e.type == "folder" {
                NavigationLink(value: FilesPlace(owner: at.owner, name: at.name, place: s.shownAt[i], path: e.path, grid: s.grid)) { label() }
            } else if e.type == "file" {
                NavigationLink(value: s.opening(i: Int32(i))) { label() }
            } else {
                label()
            }
        }
        .contextMenu { if s.selects && !s.selecting { actions(s, i, e) } }
        .accessibilityIdentifier("entry-" + e.name)
    }

    /// What the entry can do where it is (FilesExplorer.can), Select first.
    @ViewBuilder
    private func actions(_ s: FilesState, _ i: Int, _ e: WorkspaceEntry) -> some View {
        let can = s.can(e: e)
        Button { model.files.toggle(path: e.path) } label: { Label(tr("Select"), systemImage: "checkmark.circle") }
        if can.rename { Button { typed = e.name; naming = .rename(e) } label: { Label(tr("Rename"), systemImage: "pencil") } }
        if can.download {
            Button {
                Task { if let url = await model.saved(s.opening(i: Int32(i))) { sharing = SharedFile(url: url) } }
            } label: { Label(tr("Share…"), systemImage: "square.and.arrow.up") }
        }
        if can.move { Button { carrying = model.carry(true, [e]) } label: { Label(tr("Move to…"), systemImage: "folder") } }
        if can.copies { Button { carrying = model.carry(false, [e]) } label: { Label(tr("Copy to…"), systemImage: "doc.on.doc") } }
        if can.keep { Button { Task { await model.keep(e, true) } } label: { Label(tr("Keep in mind"), systemImage: "pin") } }
        if can.unpin { Button { Task { await model.keep(e, false) } } label: { Label(tr("Unpin"), systemImage: "pin.slash") } }
        if can.delete {
            Button(role: .destructive) { ask(deleting: [e]) } label: { Label(tr("Delete"), systemImage: "trash") }
        }
    }

    @ToolbarContentBuilder
    private var toolbar: some ToolbarContent {
        if let s = model.state, s.selecting {
            ToolbarItem(placement: .topBarLeading) {
                Button { model.files.clearSelection() } label: { Label(tr("Clear the selection"), systemImage: "xmark") }
            }
            ToolbarItem(placement: .topBarTrailing) {
                Button(tr("All")) { model.files.selectAll() }
            }
            ToolbarItemGroup(placement: .bottomBar) {
                let bar = s.bar
                let chosen = s.chosen
                Button { carrying = model.carry(true, chosen) } label: { Label(tr("Move"), systemImage: "folder") }.disabled(!bar.move)
                Spacer()
                Button { carrying = model.carry(false, chosen) } label: { Label(tr("Copy"), systemImage: "doc.on.doc") }.disabled(!bar.copies)
                Spacer()
                Button { Task { await share(s, chosen) } } label: { Label(tr("Share…"), systemImage: "square.and.arrow.up") }.disabled(!bar.download)
                Spacer()
                Button(role: .destructive) { ask(deleting: chosen) } label: { Label(tr("Delete"), systemImage: "trash") }.disabled(!bar.delete)
            }
        } else {
            ToolbarItemGroup(placement: .topBarTrailing) {
                if let s = model.state {
                    if s.path.isEmpty, s.placeChoices.count > 1 || s.makesProjects { places(s) }
                    Menu {
                        ForEach(FilesExplorer.Sort.allCases, id: \.self) { o in
                            Button { model.files.sort(by: o) } label: {
                                if o == s.sort { Label(o.label, systemImage: "checkmark") } else { Text(o.label) }
                            }
                        }
                        Divider()
                        Button { model.files.setGrid(on: !s.grid) } label: {
                            Label(s.grid ? tr("List") : tr("Grid"), systemImage: s.grid ? "list.bullet" : "square.grid.2x2")
                        }
                    } label: {
                        Label(tr("Sort"), systemImage: "arrow.up.arrow.down")
                    }
                    .accessibilityIdentifier("files-sort")
                    if s.writesHere {
                        Menu {
                            Button { picking = true } label: { Label(tr("Photos"), systemImage: "photo") }
                            Button { importing = .files } label: { Label(tr("Upload files"), systemImage: "doc.badge.plus") }
                            Button { importing = .folder } label: { Label(tr("Upload folder"), systemImage: "folder.badge.plus") }
                            Button { typed = ""; naming = .folder } label: { Label(tr("New folder"), systemImage: "plus.rectangle.on.folder") }
                        } label: {
                            Label(tr("Add"), systemImage: model.busy ? "hourglass" : "plus")
                        }
                        .accessibilityIdentifier("files-add")
                    }
                }
            }
        }
    }

    /// The place menu: each place, what is kept in mind with how many; New project and each project's bots where a bot
    /// makes projects.
    private func places(_ s: FilesState) -> some View {
        Menu {
            ForEach(s.placeChoices, id: \.self) { p in
                Button { model.files.go(place: p) } label: {
                    if p == s.place { Label(s.placeName(of: p), systemImage: "checkmark") } else { Text(s.placeName(of: p)) }
                    if p == FilesExplorer.shared.KEPT, s.keptCount > 0 { Text("\(s.keptCount)") }
                }
            }
            if s.makesProjects {
                Divider()
                ForEach(s.places.compactMap { WorkspaceFiles.shared.projectOf(root: $0) }, id: \.self) { name in
                    Menu {
                        Button { members = Members(project: name, picked: Set(s.botsOf(name: name))) } label: { Label(tr("Bots…"), systemImage: "person.2") }
                        Button(role: .destructive) { Task { if let words = await model.deleteProjectWords(name) { deletingProject = (name, words) } } } label: {
                            Label(tr("Delete project"), systemImage: "trash")
                        }
                    } label: {
                        Text(name)
                        Text(s.members(name: name))
                    }
                }
                Button { typed = ""; naming = .project } label: { Label(tr("New project"), systemImage: "folder.badge.plus") }
            }
        } label: {
            Label(s.placeName, systemImage: "externaldrive")
        }
        .accessibilityIdentifier("files-place")
    }

    private func name() {
        let n = typed
        switch naming {
        case .folder: Task { await model.makeFolder(n) }
        case .project:
            Task { if let made = await model.newProject(n) { members = Members(project: made.name, picked: Set(made.bots)) } }
        case .rename(let e): Task { await model.rename(e, to: n) }
        case nil: break
        }
        naming = nil
    }

    /// The question before [list] goes: one is counted, several asked about together.
    private func ask(deleting list: [WorkspaceEntry]) {
        guard !list.isEmpty else { return }
        Task { if let ask = await model.askDelete(list) { deleting = ask } }
    }

    /// Share… for what is picked: each file saved on the phone, then the share sheet with all of them.
    private func share(_ s: FilesState, _ chosen: [WorkspaceEntry]) async {
        var urls: [URL] = []
        for (i, e) in s.shown.enumerated() where e.type == "file" && chosen.contains(e) {
            if let url = await model.saved(s.opening(i: Int32(i))) { urls.append(url) }
        }
        model.files.clearSelection()
        if !urls.isEmpty { sharing = SharedFile(urls: urls) }
    }

    /// Photos picked: each saved in the app's storage under a name of its kind, then uploaded.
    private func pick(_ items: [PhotosPickerItem]) {
        guard !items.isEmpty else { return }
        photos = []
        let spot = model.files.spot // before they are copied: another place may be opened meanwhile
        Task {
            var picked: [(URL, String)] = []
            var unread: [String] = [] // said, not dropped: the owner would think it went
            for item in items {
                let name = PickedFile.name(of: item.supportedContentTypes.first)
                // Copied as a file (PickedFile): a long video's bytes never sit in memory.
                guard let file = try? await item.loadTransferable(type: PickedFile.self) else { unread.append(name); continue }
                // Under the name it is sent as, in its own folder: the upload deletes that folder after.
                let url = file.folder.appendingPathComponent(name)
                if file.url != url, (try? FileManager.default.moveItem(at: file.url, to: url)) == nil {
                    try? FileManager.default.removeItem(at: file.folder)
                    unread.append(name)
                    continue
                }
                picked.append((url, name))
            }
            await model.upload(picked, unread: unread, to: spot)
        }
    }

    /// A whole folder picked in Files (#576): its files listed (the shared layer refuses more than one upload takes,
    /// before anything is copied), the folder copied into the app's storage, then uploaded with its folders.
    private func uploadFolder(_ url: URL, to spot: FilesSpot) async {
        guard url.startAccessingSecurityScopedResource() else { model.notice = tr("Couldn't read that file."); return }
        let name = url.lastPathComponent
        let copy = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString).appendingPathComponent(name)
        let listed = Self.files(in: url, upTo: Int(WorkspaceFiles.shared.MAX_FOLDER_FILES) + 1)
        let fits = listed.count <= Int(WorkspaceFiles.shared.MAX_FOLDER_FILES)
        let copied = fits
            && (try? FileManager.default.createDirectory(at: copy.deletingLastPathComponent(), withIntermediateDirectories: true)) != nil
            && (try? FileManager.default.copyItem(at: url, to: copy)) != nil
        url.stopAccessingSecurityScopedResource()
        defer { try? FileManager.default.removeItem(at: copy.deletingLastPathComponent()) }
        if fits, !copied { model.notice = tr("Couldn't read that file."); return }
        let paths = listed.map { copy.appendingPathComponent($0.dir).appendingPathComponent($0.name).path }
        await model.uploadFolder(name, paths: paths, names: listed.map { $0.name }, dirs: listed.map { $0.dir }, to: spot)
    }

    /// The files in [folder] and its folders, each with the folder it is in inside it ("" at its top), at most [limit].
    private static func files(in folder: URL, upTo limit: Int) -> [(name: String, dir: String)] {
        guard let walk = FileManager.default.enumerator(at: folder, includingPropertiesForKeys: [.isDirectoryKey]) else { return [] }
        let top = folder.standardizedFileURL.pathComponents.count
        var out: [(name: String, dir: String)] = []
        for case let f as URL in walk {
            if (try? f.resourceValues(forKeys: [.isDirectoryKey]).isDirectory) == true { continue }
            let parts = f.standardizedFileURL.pathComponents.dropFirst(top)
            out.append((f.lastPathComponent, parts.dropLast().joined(separator: "/")))
            if out.count >= limit { break }
        }
        return out
    }

    /// A file picked in Files, copied into the app's storage (it is read as it is sent), with its own name.
    private static func copied(_ url: URL) -> (URL, String)? {
        guard url.startAccessingSecurityScopedResource() else { return nil }
        defer { url.stopAccessingSecurityScopedResource() }
        let copy = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString).appendingPathComponent(url.lastPathComponent)
        guard (try? FileManager.default.createDirectory(at: copy.deletingLastPathComponent(), withIntermediateDirectories: true)) != nil,
              (try? FileManager.default.copyItem(at: url, to: copy)) != nil else {
            try? FileManager.default.removeItem(at: copy.deletingLastPathComponent())
            return nil
        }
        return (copy, url.lastPathComponent)
    }

    /// An entry's icon by its kind, as Android's.
    static func icon(_ kind: FilesExplorer.Kind) -> String {
        switch kind {
        case .folder: "folder.fill"
        case .lock: "lock"
        case .link: "link"
        case .sheet: "tablecells"
        case .image: "photo"
        case .doc: "doc.text"
        case .file: "doc"
        }
    }

    /// An entry's icon's colour by its kind, as Android's and the web page's: folders amber, sheets green, pictures
    /// blue; the system's colours, so each reads in light and dark.
    static func tint(_ kind: FilesExplorer.Kind) -> AnyShapeStyle {
        switch kind {
        case .folder: AnyShapeStyle(Color.orange)
        case .lock: AnyShapeStyle(.tertiary)
        case .link: AnyShapeStyle(.secondary)
        case .sheet: AnyShapeStyle(Color.green)
        case .image: AnyShapeStyle(Color.blue)
        case .doc, .file: AnyShapeStyle(.primary)
        }
    }
}

/// One entry of a folder: its icon, its name and the line under it.
struct EntryRow: View {
    let name: String
    let detail: String
    let icon: String
    var tint: AnyShapeStyle = AnyShapeStyle(.secondary)

    var body: some View {
        HStack(spacing: 12) {
            Image(systemName: icon).frame(width: 28).foregroundStyle(tint)
            VStack(alignment: .leading, spacing: 2) {
                Text(name).lineLimit(1)
                if !detail.isEmpty { Text(detail).font(.footnote).foregroundStyle(.secondary).lineLimit(1) }
            }
        }
        .padding(.vertical, 2)
        .accessibilityElement(children: .combine)
    }
}

/// A grid card's picture: the file itself when botdot makes it small enough ([src]), else its icon.
private struct Thumb: View {
    let model: FilesModel
    let src: String?
    let at: String?
    let icon: String
    let tint: AnyShapeStyle
    @State private var image: UIImage?

    var body: some View {
        ZStack {
            Image(systemName: icon).font(.largeTitle).foregroundStyle(tint)
            if let image { Image(uiImage: image).resizable().scaledToFill().frame(maxWidth: .infinity, maxHeight: .infinity).clipped() }
        }
        .accessibilityHidden(true)
        .task(id: (src ?? "") + "\u{0}" + (at ?? "")) {
            image = nil
            guard let src, let path = await model.thumbnail(src, at: at) else { return }
            image = await Task.detached { UIImage(contentsOfFile: path)?.preparingThumbnail(of: CGSize(width: 320, height: 320)) }.value
        }
    }
}

/// A project's Bots…: the bots that use the computer, each picked or not; Save sets them.
private struct ProjectBotsSheet: View {
    let project: String
    let bots: [Bot]
    @State var picked: Set<String>
    let onSave: (Set<String>) -> Void
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            List(bots, id: \.id) { b in
                Button {
                    if picked.contains(b.id) { picked.remove(b.id) } else { picked.insert(b.id) }
                } label: {
                    HStack {
                        Text(b.name).foregroundStyle(.primary)
                        Spacer()
                        if picked.contains(b.id) { Image(systemName: "checkmark").foregroundStyle(.tint) }
                    }
                    .contentShape(.rect)
                }
                .accessibilityAddTraits(picked.contains(b.id) ? .isSelected : [])
            }
            .navigationTitle(tr("Bots in {name}", ["name": project]))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button(tr("Cancel")) { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button(tr("Save")) { onSave(picked); dismiss() }.disabled(picked.isEmpty)
                }
            }
        }
        .presentationDetents([.medium, .large])
    }
}

/// Search, only where Files searches.
private struct Searching: ViewModifier {
    let on: Bool
    let query: Binding<String>

    func body(content: Content) -> some View {
        if on { content.searchable(text: query, prompt: tr("Search")) } else { content }
    }
}

/// What a change answered, at the bottom for a few seconds.
struct Notice: View {
    @Binding var text: String?

    var body: some View {
        if let t = text {
            Text(t).font(.callout).padding(.horizontal, 14).padding(.vertical, 10)
                .background(.thinMaterial, in: .capsule).padding(.bottom, 12)
                .accessibilityIdentifier("notice")
                .task(id: t) {
                    try? await Task.sleep(for: .seconds(3))
                    if text == t { text = nil }
                }
        }
    }
}

/// Files saved for the share sheet: one, or the selection's.
struct SharedFile: Identifiable {
    let urls: [URL]
    init(url: URL) { urls = [url] }
    init(urls: [URL]) { self.urls = urls }
    var url: URL { urls[0] }
    var id: [URL] { urls }
}

/// The system's share sheet for files (Save to Files, AirDrop, another app).
struct ShareSheet: UIViewControllerRepresentable {
    let urls: [URL]
    init(url: URL) { urls = [url] }
    init(urls: [URL]) { self.urls = urls }

    func makeUIViewController(context: Context) -> UIActivityViewController {
        UIActivityViewController(activityItems: urls, applicationActivities: nil)
    }

    func updateUIViewController(_ controller: UIActivityViewController, context: Context) {}
}
