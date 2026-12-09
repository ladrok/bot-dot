// The fixed project overview (ADR 236). Each project's snapshot and files keep their own loading/error state. The files are
// the one cache of GET /company/files on every page: the overview page and the board's Files tile (company-files-view.js) read them here.
const ProjectOverview = (() => {
  const snapshots = new Map();
  const stateOf = (id) => { if (!snapshots.has(id)) snapshots.set(id, { at: 0, busy: false, filesAt: 0, filesBusy: false, data: null, error: '', files: null, filesError: '', said: '', saidFiles: '' }); return snapshots.get(id); };
  const boardOn = () => !!state.features?.includes('overview-board');
  // The overview page always lists the files; a board only when its Files tile can show them: a project folder, `project-files`
  // and the tile on the board, so a board without it never asks for /company/files.
  const showsFiles = (c) => !boardOn() || (!!c.folder && !!state.features?.includes('project-files') && Company.onBoard?.(c, 'files') !== false);
  // Drawn through the page's signature (Company.render): what did not change is not drawn again, and keeps its focus.
  const repaint = (c) => { if (state.company?.id === c.id && Company.place() === 'company' && (state.view === 'company' || Dock.docked())) Company.render(); };
  // The files alone, with a clock of their own (`filesAt`, `filesBusy`): the Files tile reads them without asking for the overview, and
  // neither clock is in the page's key, so a board with the tile and no overview tiles draws nothing new at each read.
  function refreshFiles(c, force = false) {
    const s = stateOf(c.id);
    if (!showsFiles(c) || s.filesBusy || (!force && Date.now() - s.filesAt < 30_000)) return Promise.resolve();
    s.filesBusy = true;
    return api(`/company/files?project=${encodeURIComponent(c.id)}`).then((r) => { s.files = r; s.filesError = ''; s.saidFiles = ''; })
      .catch((e) => { s.filesError = e.message || tr("Couldn't load files"); }).finally(() => { s.filesAt = Date.now(); s.filesBusy = false; repaint(c); });
  }
  function refresh(c, force = false) {
    const s = stateOf(c.id);
    if (s.busy || (!force && Date.now() - s.at < 30_000)) return;
    s.busy = true;
    const data = api(`/company/overview?project=${encodeURIComponent(c.id)}`).then((r) => {
      if (r.projectId !== c.id) throw new Error(tr('Information unavailable'));
      s.data = r; s.error = ''; s.said = '';
    }).catch((e) => { s.error = e.message || tr("Couldn't refresh"); }).finally(() => repaint(c));
    return Promise.all([data, refreshFiles(c, force)]).finally(() => { s.at = Date.now(); s.busy = false; repaint(c); });
  }
  // What stands in place of the files list, on the overview page and the Files tile alike (Kotlin ProjectFiles.line): coming only before the
  // first answer, unavailable when that failed, the computer off, none yet; '' when there are files to show (the saved ones stay when a
  // later read fails, and filesProblem says so). The tile never starts the computer (docs/api.md): `off` is what it shows then.
  const filesLine = (s) => (!s.files ? (s.filesError ? tr('Information unavailable') : tr('Loading…')) : s.files.state === 'off' ? tr('Files are unavailable while the computer is off.') : (s.files.files || []).length ? '' : tr('No files yet.'));
  const filesProblem = (s) => (s.filesError ? `${tr("Couldn't load files")}: ${esc(s.filesError)}${s.files ? ` · ${tr('Showing saved information')}` : ''}` : '');
  // A project's files as the Files tile draws them: the rows, the line in their place, the problem, and whether the problem is new (an alert once).
  function filesOf(c) {
    refreshFiles(c);
    const s = stateOf(c.id);
    const line = filesLine(s);
    return { rows: line ? [] : s.files.files || [], line, problem: filesProblem(s), alert: s.filesError ? alertOf(s, 'filesError', 'saidFiles') : '' };
  }
  const label = (k) => ({ working: tr('Working'), planned: tr('Planned'), failed: tr('Failed'), asks: tr('Asks'), reply: tr('Reply') })[k] || '';
  // Whose head stands beside an entry: its bot's as everywhere else, the Chief's for a Chief chat, the owner's for a
  // to-do of theirs. A bot this page does not know yet (or a team chat's entry without one) keeps the place empty, so the rows stay aligned.
  const YOU = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6"/></svg>';
  function head(x) {
    if (x.chatId || x.cardId) return botFigure(CHIEF_COLOR, x.state === 'working' ? 'working' : 'idle', 'sm', Figure.CHIEF); // a card's question is the Chief's
    if (!x.botId && !x.groupId) return `<span class="cf-you sm">${YOU}</span>`;
    const b = x.botId && botById(x.botId);
    return b ? botFigure(b.color, b.state, 'sm', b.outfit, b.id) : '<span class="avatar sm" aria-hidden="true"></span>';
  }
  // A question's row names the message it is: the run of a bot's or a team chat's question, the place in the Chief's
  // chat. A tap goes there (wire), the way a search match does.
  const aim = (x) => (x.state !== 'asks' ? '' : x.chatId ? (Number.isInteger(x.index) ? ` data-po-index="${x.index}"` : '') : x.id ? ` data-po-run="${esc(x.id)}"` : '');
  // How long ago, in an element ticks() advances in place. The Chief's working row has no time of its own (the server
  // stamps it with now): it says "just now" and is not advanced.
  const stamped = (x) => x.chatId && x.state === 'working';
  const when = (x) => (stamped(x) ? esc(ago(x.at)) : `<time data-po-at="${esc(x.at)}">${esc(ago(x.at))}</time>`);
  function ticks() { document.querySelectorAll('[data-po-at]').forEach((el) => { el.textContent = ago(el.dataset.poAt); }); }
  // An error is an alert once, when its text first appears or changes; while it stays, the line is plain.
  const alertOf = (s, key, said) => { const first = !!s[key] && s[said] !== s[key]; s[said] = s[key]; return first ? ' role="alert"' : ''; };
  // A board card's question (#1885): the Chief's, with the card's likely answers as chips; a tap on a chip answers it (the owner's
  // alone, ADR 123), a tap on the row goes to the card's tile, where the owner can type their own.
  const cardRow = (x) => `<div class="po-row po-who po-card" data-po-card="${esc(x.cardId)}">${head(x)}
      <button type="button" class="po-meta"><b>${esc(x.name)}</b><span>${esc(label(x.state))}${x.at ? ` · ${when(x)}` : ''}</span></button><span class="po-text md">${x.text ? mdPreview(x.text) : esc(label(x.state))}</span>${(x.choices || []).length ? `<div class="pc-choices po-choices">${x.choices.map((k) => `<button type="button" class="co-chip" data-po-pick="${esc(k)}">${esc(k)}</button>`).join('')}</div>` : ''}</div>`;
  function rows(items, empty = '', currentWork = false) {
    const canPoint = currentWork && state.features?.includes('work-chat');
    return items.length ? items.map((x) => {
      if (x.cardId) return cardRow(x);
      const work = canPoint && x.botId && !x.groupId && !x.chatId && (x.text?.replace(/\s+/g, ' ').trim() || label(x.state));
      const point = work ? ` data-be-tile="work:${esc(x.id)}" data-po-work="${esc(work)}"` : '';
      return `<div class="po-row po-who" ${x.groupId ? `data-po-group="${esc(x.groupId)}"` : x.chatId ? `data-po-chief="${esc(x.chatId)}"` : x.botId ? `data-po-bot="${esc(x.botId)}"` : 'data-po-chat'}${aim(x)}${point}>${head(x)}
        <button type="button" class="po-meta"${work ? ` aria-description="${esc(work)}"` : ''}><b>${esc(x.name)}</b><span>${esc(label(x.state))}${x.at ? ` · ${when(x)}` : ''}${work ? '<svg class="po-next" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>' : ''}</span></button><span class="po-text md">${x.text ? mdPreview(x.text) : esc(label(x.state))}${x.note ? `<span class="po-note">${esc(x.note)}</span>` : ''}</span></div>`;
    }).join('') : empty ? `<p class="po-empty">${empty}</p>` : '';
  }
  function html(c) {
    refresh(c);
    const s = stateOf(c.id), d = s.data;
    const notice = s.error ? `<p${alertOf(s, 'error', 'said')} class="po-error">${tr("Couldn't refresh")}: ${esc(s.error)}${d ? ` · ${tr('Showing saved information')}` : ''}</p>` : '';
    const updated = d ? `<p class="po-stamp">${tr('Updated {when}', { when: esc(ago(d.at)) })}${s.busy ? ` · ${tr('Updating…')}` : ''}</p>` : `<p role="status">${s.error ? tr('Information unavailable') : tr('Loading…')}</p>`;
    const section = (title, body) => `<section class="po-section"><h2>${title}</h2>${body}</section>`;
    const fileState = s.filesError ? `<p${alertOf(s, 'filesError', 'saidFiles')}>${filesProblem(s)}</p>` : '';
    const line = filesLine(s);
    const files = line ? `<p>${line}</p>` : s.files.files.map((f) => `<button type="button" class="po-row" data-po-file="${esc(f.path)}"><span class="po-text">${esc(f.name)}</span><span class="po-stamp">${esc(Files.whenOf(f.at, true))}</span></button>`).join('');
    return `<div data-po-root class="po-overview">${notice}${updated}<button type="button" class="btn sm" data-po-refresh${s.busy ? ' disabled' : ''}>${tr('Refresh')}</button>
      ${d ? section(tr('Current work'), rows(d.work, tr('No recorded work.'), true)) + section(tr('Blockers'), rows(d.blockers.filter((x) => x.state !== 'asks'), tr('No failed work.'))) + section(tr('Latest replies'), rows(d.replies, tr('No replies yet.'))) : ''}
      ${section(tr('Files'), fileState + files + (c.folder ? `<button type="button" class="btn sm" data-po-folder>${tr('Open folder')}</button>` : ''))}</div>`;
  }
  // One of its sections as a board tile (overview-board, ADR 245): Current work, Blockers or Latest replies. It reads the
  // same snapshot and keeps it fresh while a tile shows; a failed refresh says so in the tile.
  function tile(c, key) {
    refresh(c);
    const s = stateOf(c.id), d = s.data;
    const title = { work: tr('Current work'), blockers: tr('Blockers'), replies: tr('Latest replies') }[key];
    const notice = s.error ? `<p${alertOf(s, 'error', 'said')} class="po-error">${tr("Couldn't refresh")}: ${esc(s.error)}</p>` : '';
    const body = !d ? `<p class="po-empty">${s.error ? tr('Information unavailable') : tr('Loading…')}</p>`
      : key === 'work' ? rows(d.work, tr('No recorded work.'), true)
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
  // The owner's answer to a card's question: the project as it is now is drawn again; what the server refuses is said in its words.
  async function answerCard(cid, text) {
    try { Company.changed({ company: await api(Company.at(`/company/cards/${encodeURIComponent(cid)}/answer`), { method: 'POST', body: { text } }) }); } catch (e) { toast(e.message, true); Company.redraw(); }
  }
  // The card's tile, scrolled to and ringed for a moment (the same ring as a search match).
  function showCard(cid) {
    const id = typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(cid) : cid;
    const tile = document.querySelector(`.bc-tile[data-tile="card:${id}"], [data-pc-asking="${id}"], [data-pc-card="${id}"]`);
    if (!tile) return;
    tile.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
    tile.classList.add('po-ringed');
    setTimeout(() => tile.classList.remove('po-ringed'), 2000);
  }
  function wire(root, c) {
    const folder = () => ({ folder: c.folder.name, name: c.name || c.start, color: c.color });
    root.querySelector('[data-po-refresh]')?.addEventListener('click', () => { refresh(c, true); Company.redraw(); });
    // A row holds links, so it is no <button>: its name is the button, a tap anywhere else in it opens the chat as
    // well, and a link opens only itself.
    const open = (sel, go) => root.querySelectorAll(sel).forEach((b) => b.onclick = (e) => { if (!e.target.closest('a')) go(b); });
    // A question's row goes to its message: the chat opens at it, or is already open and goes to it (state.jump, as a
    // search match: list.js, chief.js, bot-chat.js, groups.js). An older snapshot has no index: the chat only opens.
    open('[data-po-bot]', (b) => {
      const { poBot, poRun, poWork, beTile } = b.dataset;
      state.jump = poRun ? { runId: poRun, bot: { id: poBot }, boardQuestion: true } : null;
      if (poWork && globalThis.BoardEdit) BoardEdit.pickWork(c, poBot, beTile, poWork);
      else setView('bot', poBot);
    });
    open('[data-po-group]', (b) => { state.jump = b.dataset.poRun ? { runId: b.dataset.poRun, group: { id: b.dataset.poGroup } } : null; setView('group', b.dataset.poGroup); });
    open('[data-po-chief]', (b) => { state.jump = b.dataset.poIndex ? { chatId: b.dataset.poChief, index: Number(b.dataset.poIndex) } : null; Dock.openChief(b.dataset.poChief); });
    open('[data-po-chat]', () => Dock.openDefault());
    // A card's question (#1885): a chip answers it, the row shows the card's tile (an arranged board's or the row's), ringed.
    root.querySelectorAll('[data-po-card]').forEach((row) => {
      row.querySelectorAll('[data-po-pick]').forEach((b) => { b.onclick = (e) => { e.stopPropagation?.(); b.disabled = true; return answerCard(row.dataset.poCard, b.dataset.poPick); }; });
      row.onclick = (e) => { if (!e.target.closest('[data-po-pick]')) showCard(row.dataset.poCard); };
    });
    root.querySelectorAll('[data-po-file]').forEach((b) => b.onclick = () => c.folder && Files.openFolderFile(folder(), b.dataset.poFile));
    root.querySelector('[data-po-folder]')?.addEventListener('click', () => Files.openFolder(folder()));
  }
  // The poll asks again; what it finds draws through the signature, and the times advance where they stand.
  setInterval(() => {
    if (document.hidden || !state.company || Company.place() !== 'company' || !(state.view === 'company' || Dock.docked())) return;
    if (document.querySelector('[data-po-root], [data-cf-ov], [data-cf-ov-feed]')) { refresh(state.company, true); ticks(); } else if (document.querySelector('[data-cf-files]')) refreshFiles(state.company, true);
  }, 30_000);
  // The questions waiting for the owner (a bot's, a team chat's, the Chief's): they stand in Needs you, not under Blockers.
  // A question in a chat that already has a card in Needs you (the Chief's) is that card's: shown once, as the card.
  // A board card's row follows the project's own `cards` (#1885, Android's Overviews.liveCards): the row of a card that is answered,
  // built or gone is dropped, and one that now asks its next question says that one, so an answer shows at once and a chip never
  // answers a question that has moved on, while the cached snapshot is up to 30 s old.
  const live = (c, x) => {
    if (!x.cardId) return x;
    const k = (c.cards || []).find((y) => y.id === x.cardId);
    const q = k?.state === 'asking' && Array.isArray(k.questions) ? k.questions[(k.answers || []).length] : null;
    return q ? { ...x, text: q.q, choices: q.choices || [] } : null;
  };
  const questions = (c, cards = []) => (stateOf(c.id).data?.blockers || []).filter((x) => x.state === 'asks' && (!x.chatId || !cards.some((k) => k.a?.chatId === x.chatId))).map((x) => live(c, x)).filter(Boolean);
  // What the page shows of a project's snapshot, as the page's signature holds it. The time it was taken (`at`) and
  // `busy` change with every fetch and show only in the overview page's "Updated" stamp, so only that page keys on
  // them. A row's own time is part of the key (a bot that did the same again has a new one, and its age is drawn from
  // it); only the Chief's working row, which the server stamps with now and when() does not advance, leaves it out.
  const bare = (rows) => (rows || []).map((x) => { if (!stamped(x)) return x; const { at, ...rest } = x; return rest; });
  function sig(id) {
    const s = snapshots.get(id);
    if (!s) return null;
    const shown = { data: s.data && { work: bare(s.data.work), blockers: bare(s.data.blockers), replies: bare(s.data.replies) }, error: s.error, files: s.files && { state: s.files.state, files: (s.files.files || []).map((f) => [f.path, f.at]) }, filesError: s.filesError };
    return boardOn() ? shown : [shown, s.data?.at || '', s.busy];
  }
  // The bots the snapshot names, which count as the project's besides its teams'.
  const bots = (id) => { const d = snapshots.get(id)?.data; return d ? [...d.work, ...d.blockers, ...d.replies].map((x) => x.botId).filter(Boolean) : []; };
  return { html, tile, files: filesOf, refresh, refreshFiles, wire, fit, rows, head, questions, ticks, sig, bots };
})();
