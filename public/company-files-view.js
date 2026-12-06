// The Files tile of a project's board (`project-files`): the newest files of the project's folder. It asks for nothing: it
// reads what ProjectOverview holds of GET /company/files (project-overview.js: one fetcher and one cache, refreshed every 30 s
// while a board is up), so a board never asks for the list twice. The server never starts the account's computer for it:
// while it is off the tile says so ("Files are unavailable while the computer is off."), and says "No files yet.", "Loading…"
// before its first answer, or "Couldn't load files" when the read failed (ADR 236, ADR 245), in one muted line under the header.
// A click on the tile opens the folder in Files (which starts it); a click on a file opens that file over its folder.
// company-home.js puts the tile on the floor (Company.files.tile); the page's signature holds ProjectOverview's.
(() => {
  const DOC = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z M14 3v5h5"/></svg>';
  const project = (c) => ({ folder: c.folder.name, name: c.name || c.start, color: c.color });

  function tileHTML(c) {
    if (!c.folder) return '';
    const { rows, line, problem, alert } = ProjectOverview.files(c);
    const list = rows.map((f) => `<button type="button" class="cf-files-row" data-cf-file="${esc(f.path)}" title="${esc(f.path)}">${DOC}<span class="cf-row-text">${esc(f.name)}</span><span class="cf-files-when">${esc(Files.whenOf(f.at, true))}</span></button>`).join('');
    return `<section class="cf-files" data-cf-files tabindex="0" aria-label="${tr('Files')}">
      <div class="cf-room-head"><i class="cf-dot"></i>${tr('Files')}</div>${problem ? `<p class="cf-files-problem"${alert}>${problem}</p>` : ''}${line ? `<p class="cf-files-line">${line}</p>` : ''}${list ? `<div class="cf-files-rows">${list}</div>` : ''}</section>`;
  }

  function wire(root) {
    const el = root.querySelector('[data-cf-files]');
    const c = state.company;
    if (!el || !c?.folder) return;
    el.onclick = (e) => {
      const row = e.target.closest('[data-cf-file]');
      if (row) return Files.openFolderFile(project(c), row.dataset.cfFile);
      return Files.openFolder(project(c));
    };
    el.onkeydown = (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target === el) { e.preventDefault(); Files.openFolder(project(c)); } };
  }

  Company.files = { tile: tileHTML, wire };
})();
