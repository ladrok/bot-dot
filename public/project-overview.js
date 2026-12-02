// The fixed project overview (ADR 236). Each project's snapshot and files keep their own loading/error state.
const ProjectOverview = (() => {
  const snapshots = new Map();
  const stateOf = (id) => { if (!snapshots.has(id)) snapshots.set(id, { at: 0, busy: false, data: null, error: '', files: null, filesError: '' }); return snapshots.get(id); };
  function refresh(c, force = false) {
    const s = stateOf(c.id);
    if (s.busy || (!force && Date.now() - s.at < 30_000)) return;
    s.busy = true;
    const query = `?project=${encodeURIComponent(c.id)}`;
    const overviewPath = `/company/overview${query}`, filesPath = `/company/files${query}`;
    const repaint = () => { if (state.company?.id === c.id && Company.place() === 'company' && (state.view === 'company' || Dock.docked())) Company.redraw(); };
    const data = api(overviewPath).then((r) => {
      if (r.projectId !== c.id) throw new Error(tr('Information unavailable'));
      s.data = r; s.error = '';
    }).catch((e) => { s.error = e.message || tr("Couldn't refresh"); }).finally(repaint);
    const files = api(filesPath).then((r) => { s.files = r; s.filesError = ''; })
      .catch((e) => { s.filesError = e.message || tr("Couldn't load files"); }).finally(repaint);
    return Promise.all([data, files]).finally(() => { s.at = Date.now(); s.busy = false; repaint(); });
  }
  const label = (k) => ({ working: tr('Working'), planned: tr('Planned'), failed: tr('Failed'), asks: tr('Asks'), reply: tr('Reply') })[k] || '';
  // Whose head stands beside an entry: its bot's as everywhere else, the Chief's for a Chief chat, the owner's for a
  // to-do of theirs. A bot this page does not know yet (or a team chat's entry without one) keeps the place empty, so the rows stay aligned.
  const YOU = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6"/></svg>';
  function head(x) {
    if (x.chatId) return botFigure(CHIEF_COLOR, x.state === 'working' ? 'working' : 'idle', 'sm', Figure.CHIEF);
    if (!x.botId && !x.groupId) return `<span class="cf-you sm">${YOU}</span>`;
    const b = x.botId && botById(x.botId);
    return b ? botFigure(b.color, b.state, 'sm', b.outfit, b.id) : '<span class="avatar sm" aria-hidden="true"></span>';
  }
  // A question's row names the message it is: the run of a bot's or a team chat's question, the place in the Chief's
  // chat. A tap goes there (wire), the way a search match does.
  const aim = (x) => (x.state !== 'asks' ? '' : x.chatId ? (Number.isInteger(x.index) ? ` data-po-index="${x.index}"` : '') : x.id ? ` data-po-run="${esc(x.id)}"` : '');
  function rows(items, empty = '') {
    return items.length ? items.map((x) => `<div class="po-row po-who" ${x.groupId ? `data-po-group="${esc(x.groupId)}"` : x.chatId ? `data-po-chief="${esc(x.chatId)}"` : x.botId ? `data-po-bot="${esc(x.botId)}"` : 'data-po-chat'}${aim(x)}>${head(x)}
      <button type="button" class="po-meta"><b>${esc(x.name)}</b><span>${esc(label(x.state))}${x.at ? ` · ${esc(ago(x.at))}` : ''}</span></button><span class="po-text md">${x.text ? mdPreview(x.text) : esc(label(x.state))}</span></div>`).join('') : empty ? `<p class="po-empty">${empty}</p>` : '';
  }
  function html(c) {
    refresh(c);
    const s = stateOf(c.id), d = s.data;
    const notice = s.error ? `<p role="alert" class="po-error">${tr("Couldn't refresh")}: ${esc(s.error)}${d ? ` · ${tr('Showing saved information')}` : ''}</p>` : '';
    const updated = d ? `<p class="po-stamp">${tr('Updated {when}', { when: esc(ago(d.at)) })}${s.busy ? ` · ${tr('Updating…')}` : ''}</p>` : `<p role="status">${s.error ? tr('Information unavailable') : tr('Loading…')}</p>`;
    const section = (title, body) => `<section class="po-section"><h2>${title}</h2>${body}</section>`;
    const fileState = s.filesError ? `<p role="alert">${tr("Couldn't load files")}: ${esc(s.filesError)}${s.files ? ` · ${tr('Showing saved information')}` : ''}</p>` : '';
    const files = !s.files ? `<p>${s.filesError ? tr('Information unavailable') : tr('Loading…')}</p>` : s.files.state === 'off' ? `<p>${tr('Files are unavailable while the computer is off.')}</p>`
      : (s.files.files || []).length ? s.files.files.map((f) => `<button type="button" class="po-row" data-po-file="${esc(f.path)}"><span class="po-text">${esc(f.name)}</span><span class="po-stamp">${esc(Files.whenOf(f.at, true))}</span></button>`).join('') : `<p>${tr('No files yet.')}</p>`;
    return `<div data-po-root class="po-overview">${notice}${updated}<button type="button" class="btn sm" data-po-refresh${s.busy ? ' disabled' : ''}>${tr('Refresh')}</button>
      ${d ? section(tr('Current work'), rows(d.work, tr('No recorded work.'))) + section(tr('Blockers'), rows(d.blockers.filter((x) => x.state !== 'asks'), tr('No failed work.'))) + section(tr('Latest replies'), rows(d.replies, tr('No replies yet.'))) : ''}
      ${section(tr('Files'), fileState + files + (c.folder ? `<button type="button" class="btn sm" data-po-folder>${tr('Open folder')}</button>` : ''))}</div>`;
  }
  // One of its sections as a board tile (overview-board, ADR 245): Current work, Blockers or Latest replies. It reads the
  // same snapshot and keeps it fresh while a tile shows; a failed refresh says so in the tile.
  function tile(c, key) {
    refresh(c);
    const s = stateOf(c.id), d = s.data;
    const title = { work: tr('Current work'), blockers: tr('Blockers'), replies: tr('Latest replies') }[key];
    const notice = s.error ? `<p role="alert" class="po-error">${tr("Couldn't refresh")}: ${esc(s.error)}</p>` : '';
    const body = !d ? `<p class="po-empty">${s.error ? tr('Information unavailable') : tr('Loading…')}</p>`
      : key === 'work' ? rows(d.work, tr('No recorded work.'))
        : key === 'blockers' ? rows(d.blockers.filter((x) => x.state !== 'asks'), tr('No failed work.'))
          : rows(d.replies, tr('No replies yet.'));
    return `<section class="cf-ov" data-cf-ov="${key}"><h2>${title}</h2>${notice}${body}</section>`;
  }
  // An overview tile on an arranged board (board-canvas-view.js) shows as many whole rows as its height holds, one at
  // least, and says how many more there are; resized taller, it shows more. `on` false (the one-column flow) shows all.
  function fit(root, on = true) {
    for (const sec of root.querySelectorAll('[data-cf-ov="work"], [data-cf-ov="blockers"], [data-cf-ov="replies"]')) {
      const rows = [...sec.children].filter((x) => x.classList.contains('po-row'));
      let more = [...sec.children].find((x) => x.classList.contains('po-more'));
      for (const r of rows) r.style.display = '';
      if (more) more.hidden = true;
      if (!on || rows.length < 2 || sec.scrollHeight <= sec.clientHeight) continue;
      if (!more) { more = document.createElement('p'); more.className = 'po-more'; sec.append(more); }
      more.hidden = false;
      for (let n = rows.length - 1; n > 0; n--) {
        rows[n].style.display = 'none';
        more.textContent = tr('+{n} more', { n: rows.length - n });
        if (sec.scrollHeight <= sec.clientHeight) break;
      }
    }
  }
  function wire(root, c) {
    const folder = () => ({ folder: c.folder.name, name: c.name || c.start, color: c.color });
    root.querySelector('[data-po-refresh]')?.addEventListener('click', () => { refresh(c, true); Company.redraw(); });
    // A row holds links, so it is no <button>: its name is the button, a tap anywhere else in it opens the chat as
    // well, and a link opens only itself.
    const open = (sel, go) => root.querySelectorAll(sel).forEach((b) => b.onclick = (e) => { if (!e.target.closest('a')) go(b); });
    // A question's row goes to its message: the chat opens at it, or is already open and goes to it (state.jump, as a
    // search match: list.js, chief.js, bot-chat.js, groups.js). An older snapshot has no index: the chat only opens.
    open('[data-po-bot]', (b) => { state.jump = b.dataset.poRun ? { runId: b.dataset.poRun, bot: { id: b.dataset.poBot } } : null; setView('bot', b.dataset.poBot); });
    open('[data-po-group]', (b) => { state.jump = b.dataset.poRun ? { runId: b.dataset.poRun, group: { id: b.dataset.poGroup } } : null; setView('group', b.dataset.poGroup); });
    open('[data-po-chief]', (b) => { state.jump = b.dataset.poIndex ? { chatId: b.dataset.poChief, index: Number(b.dataset.poIndex) } : null; Dock.openChief(b.dataset.poChief); });
    open('[data-po-chat]', () => Dock.openDefault());
    root.querySelectorAll('[data-po-file]').forEach((b) => b.onclick = () => c.folder && Files.openFolderFile(folder(), b.dataset.poFile));
    root.querySelector('[data-po-folder]')?.addEventListener('click', () => Files.openFolder(folder()));
  }
  setInterval(() => { if (!document.hidden && state.company && Company.place() === 'company' && (state.view === 'company' || Dock.docked()) && document.querySelector('[data-po-root], [data-cf-ov], [data-cf-ov-feed]')) { refresh(state.company, true); Company.redraw(); } }, 30_000);
  // The questions waiting for the owner (a bot's, a team chat's, the Chief's): they stand in Needs you, not under Blockers.
  // A question in a chat that already has a card in Needs you (the Chief's) is that card's: shown once, as the card.
  const questions = (c, cards = []) => (stateOf(c.id).data?.blockers || []).filter((x) => x.state === 'asks' && (!x.chatId || !cards.some((k) => k.a?.chatId === x.chatId)));
  return { html, tile, refresh, wire, fit, rows, head, questions, sig: (id) => snapshots.get(id) || null };
})();
