// ---------- Home, the main panel's first page (ADR 283) ----------
// From 1001 px the list stands on the left and one main panel on the right: this page, or the chat that is open. Home is
// three sections: Needs you first (a row for each thing that waits, a bot's question or a run that could not finish; the
// section is not there when nothing waits), then the Board's tiles, small unless the owner sized them, then Today, the
// runs of today as one list (runs.js, activityRuns). Narrower than 1001 px there is no Home: the Board's own page is the place
// the list's Home row leads to (app.js, setView).

// A tile on Home: a switch or a button does its thing where it stands, with the Board page's call, optimistic value and
// waiting line (board.js, tapTile); any other tile opens the Board's page at that tile (showBoardTile). Every tile is a
// button for the keyboard, and a switch says whether it is on.
const homeTileWaits = (t) => (state.dash?.pending || []).some((p) => p.id === t.id);
function tapHomeTile(id) {
  const t = (state.dash?.tiles || []).find((x) => x.id === id);
  if (!t) return;
  // A tile that waits for the owner's OK is answered in Needs you, above, where its card opens, as the Board's page sends it there.
  if (homeTileWaits(t)) {
    const card = batched(needsItems()).find((x) => x.kind === 'tile' && x.t.id === t.id);
    return card ? showNeedCard(card) : openHome(true);
  }
  if (tapsInPlace(t)) tapTile(t);
  else showBoardTile(t);
}

// A tile's pencil, a right-click or a long press: the Board page's ask for a change (board.js, openAsk), under the tile.
let homePress = null, homeHeld = false;
const homeTileOf = (id) => (state.dash?.tiles || []).find((x) => x.id === id) || null;
function askAboutHomeTile(card) {
  const t = card && homeTileOf(card.dataset.homeTile);
  if (t) openAsk(t, true);
}

// The order of Home's tiles, changed where the tiles stand (the pencil's list in board.js is the other way, and saves the
// same: saveHome → PUT /api/dashboard/layout { home }). A mouse or a pen drags a tile among the others, which make room as
// it goes; Alt and an arrow on a focused tile steps it one place. A finger does neither: a long press there is the change
// pop and a drag is the page's scroll, so a phone or a tablet has the pencil's list (docs/decisions/2026-12-10-home-tiles-are-dragged-by-a-mouse-not-a-finger.md).
// homeStep: the ids with `id` moved `by` places (−1 earlier, 1 later), or null where there is no such place.
function homeStep(ids, id, by) {
  const i = ids.indexOf(id), j = i + by;
  if (i < 0 || j < 0 || j >= ids.length) return null;
  const out = [...ids];
  [out[i], out[j]] = [out[j], out[i]];
  return out;
}
// Where a tile held at (x, y) goes among the others (`others`: their ids and rectangles, in the order they are drawn): the id
// of the tile it goes before, null for the end, undefined to leave it where it is. Over a tile's left half it goes before
// that tile, over its right half after it; above the first or below the last it goes first or last; in a gap, nowhere new.
function homeDropBefore(others, x, y) {
  const over = others.findIndex((r) => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom);
  if (over >= 0) {
    const r = others[over];
    return x > (r.left + r.right) / 2 ? (others[over + 1]?.id ?? null) : r.id;
  }
  if (others.length && y < Math.min(...others.map((r) => r.top))) return others[0].id;
  if (others.length && y > Math.max(...others.map((r) => r.bottom))) return null;
  return undefined;
}
const HOME_STEP_KEYS = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 };
// Alt and an arrow on a focused tile: left and up earlier, right and down later. Returns the step, or 0 when the key is not one.
function homeStepKey(e) {
  return (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && HOME_STEP_KEYS[e.key]) || 0;
}
// Home's new order kept. A chosen Home keeps its own list (saveHome). An automatic Home (homeAuto) is the Board's order, so
// the tile `id` moves on the Board instead, before the tile after it and under that tile's heading (the one before it at
// the end): Home stays automatic and a tile the Chief adds later still shows there.
function saveHomeOrder(order, id) {
  if (!state.dash?.homeAuto) return saveHome(order);
  const i = order.indexOf(id);
  const before = order[i + 1] || null;
  const near = (state.dash.tiles || []).find((t) => t.id === (before || order[i - 1]));
  return moveHomeOnBoard(id, { section: near?.section || '', parent: null, before });
}
function stepHomeTile(id, by) {
  const order = homeStep(boardTiles().map((t) => t.id), id, by);
  if (!order) return;
  saveHomeOrder(order, id);
  requestAnimationFrame(() => $(`#view-home [data-home-tile="${CSS.escape(id)}"]`)?.focus()); // Home was drawn again: the focus is not lost
}

let homeDrag = null; // { tile, grid, els, order0, id, x, y, live, end } from a press on a tile till it is let go
const homeDragging = () => !!homeDrag?.live;
const homeIdOf = (el) => $('[data-home-tile]', el)?.dataset.homeTile;
const homeIdsDrawn = (grid) => [...grid.children].map(homeIdOf);
function wireHomeDrag(root) {
  root.addEventListener('dragstart', (e) => { if (homeDrag) e.preventDefault(); }); // a picture or a link in a tile is not carried off by the browser
  root.addEventListener('pointerdown', (e) => {
    if (e.button || e.pointerType === 'touch' || !canHome()) return;
    const card = e.target.closest?.('[data-home-tile]');
    // The pencil, a control inside the card and the card's edges (outside it) are their own.
    if (!card || e.target.closest('[data-tile-edit], input, select, textarea, a')) return;
    const tile = card.closest('.home-tile');
    const grid = tile?.parentElement;
    if (!grid || grid.children.length < 2) return;
    homeDrag?.end({ type: 'pointercancel' }); // a press whose release was never seen (the window lost it) ends here
    homeDrag = { tile, grid, els: [...grid.children], order0: homeIdsDrawn(grid), id: card.dataset.homeTile, x: e.clientX, y: e.clientY, live: false };
    const move = (ev) => {
      const d = homeDrag;
      if (!d) return;
      if (!d.live) {
        if (Math.hypot(ev.clientX - d.x, ev.clientY - d.y) < 6) return; // a press that moves a little is a tap
        d.live = true;
        d.tile.classList.add('drag-ghost');
        document.body.classList.add('home-dragging');
        if (typeof getSelection === 'function') getSelection().removeAllRanges();
      }
      const others = d.els.filter((el) => el !== d.tile).map((el) => { const r = el.getBoundingClientRect(); return { id: homeIdOf(el), el, left: r.left, top: r.top, right: r.right, bottom: r.bottom }; });
      const before = homeDropBefore(others, ev.clientX, ev.clientY);
      if (before === undefined) return;
      const next = before === null ? null : others.find((o) => o.id === before)?.el || null;
      if (d.tile.nextElementSibling !== next) d.grid.insertBefore(d.tile, next);
    };
    const escape = (ev) => { if (ev.key === 'Escape' && homeDragging()) { ev.preventDefault(); end({ type: 'cancel' }); } };
    const end = (ev) => {
      removeEventListener('pointermove', move);
      removeEventListener('pointerup', end);
      removeEventListener('pointercancel', end);
      removeEventListener('keydown', escape, true);
      const d = homeDrag;
      homeDrag = null;
      if (!d?.live) return; // never moved: a tap, and its click is the tile's own
      document.body.classList.remove('home-dragging');
      d.tile.classList.remove('drag-ghost');
      const order = homeIdsDrawn(d.grid);
      if (ev.type === 'pointerup' && order.join() !== d.order0.join()) saveHomeOrder(order, d.id);
      else { d.els.forEach((el) => d.grid.append(el)); renderHome(); } // cancelled, or let go where it began: as it was, and what was held back is drawn
      if (ev.type !== 'pointercancel') dropNextClick();
    };
    homeDrag.end = end;
    addEventListener('pointermove', move);
    addEventListener('pointerup', end);
    addEventListener('pointercancel', end);
    addEventListener('keydown', escape, true); // first: the list's Esc (the Chief) sees it handled
  });
}

// The bot that keeps a tile: the one it names, or the one whose tiles a group holds; a tile with neither is the Chief's.
const tileKeeper = (t) => botById(t.bot || groupBot(t)) || null;
// What a tile shows on Home (home-view): its own view there (`look.home`, set by chat), else a bigger tile's whole face,
// as the Board's page draws it, and a small one's first number, large. A face with a control, a table, a picture or a
// chat link stays the number: Home's card is one button, which opens the Board at the tile.
const HOME_SHOWS = ['text', 'value', 'kpi', 'dot', 'list', 'progress', 'gauge', 'chart', 'status', 'callout', 'row', 'column'];
const onlyShows = (list) => (list || []).every((b) => HOME_SHOWS.includes(b.type) && onlyShows(b.blocks));
function homeBodyHTML(t) {
  const own = t.look?.home;
  if (own?.length) return `<div class="home-blocks">${blocksHTML(own, t, 'face')}</div>`;
  const face = t.look?.face || [];
  const whole = sizeOfTile(t) !== 'small' && !['group', 'page'].includes(t.kind) && face.length && !isKpiTile(t) && onlyShows(face);
  return whole ? `<div class="home-blocks">${blocksHTML(face, t, 'face')}</div>` : stripKpi(t, '');
}
// One tile: its keeper's head and its title over its value.
function homeTileHTML(t) {
  const keeper = tileKeeper(t);
  const waiting = homeTileWaits(t);
  const note = tileNote(t, waiting);
  const pressed = t.look?.tap === 'toggle' && tapsInPlace(t) ? ` aria-pressed="${t.look.dot?.filled === true}"` : '';
  return `<div class="home-tile size-${sizeOfTile(t)}">
      <div class="home-card${waiting ? ' waiting' : ''}${popped.has(t.id) ? ' pop' : ''}" role="button" tabindex="0" data-home-tile="${esc(t.id)}"${pressed}>
        <div class="what">${keeper ? botFigure(keeper.color, keeper.state, '', keeper.outfit, keeper.id) : chiefFigure()}<span>${esc(t.title)}</span>${PEN_BTN()}</div>
        ${homeBodyHTML(t)}
        ${note ? `<div class="tile-sub">${esc(note)}</div>` : ''}
      </div>
      ${tileHandlesHTML()}
    </div>`;
}
// The Board's heading with its two tools: which tiles are on Home (#447), and the Board's own page with all of them.
function homeBoardHTML() {
  if (!state.dash) return '';
  const tiles = boardTiles();
  const edit = canHome() ? `<button type="button" class="icon-btn" data-home-edit title="${tr('Tiles on home')}" aria-label="${tr('Tiles on home')}">${PEN}</button>` : '';
  return `<div class="home-head"><h2>${tr('Board')}</h2><div class="home-tools">${edit}<button type="button" class="btn sm" data-board-all>${tr('All tiles')}</button></div></div>
    ${tiles.length ? `<div class="home-tiles">${tiles.map(homeTileHTML).join('')}</div>` : homeQuestionHTML() || `<p class="home-none">${tr('Nothing on it yet')}</p>`}`;
}

// Needs you, the first section: a row for each thing that waits (needRowHTML: the card's words and its answers, or Review),
// each question a bot asks in its chat (Reply), and each bot whose last run could not finish (homeFailed: Details, and Try again
// where the server says it may be tried). Five rows, then "+N more". A card that is not answered in its row opens under it.
// What the section holds is what the list's "Needs you" row counted before it went: the cards and the questions; a run that
// could not finish is no wait ("Waiting on me" counts asks, cards and unread, decision 2026-12-07).
const HOME_ROWS = 5;
let homeAllRows = false; // "+N more" was pressed
const homeOpened = new Set(); // the cards opened under their rows (need.key)
// The bots whose newest run did not finish, newest first, each with that run: { bot, run }. A bot at work is not on it.
function homeFailed() {
  const mine = [];
  for (const bot of state.bots || []) {
    const run = (state.runs || []).find((r) => r.botId === bot.id && !r.quiet);
    if (run && run.status === 'error' && !bot.running) mine.push({ bot, run });
  }
  return mine.sort((a, b) => String(b.run.startedAt).localeCompare(String(a.run.startedAt)));
}
const homeHead = (x) => (x.bot ? botFigure(x.color || x.bot.color, 'idle', '', outfitOf(x.bot), x.bot.id) : chiefFigure());
// The failed run's words: what stopped it in plain words (`failure.text`), else its problem.
const homeFailedText = (run) => (typeof run.failure?.text === 'string' && run.failure.text.trim()) || (typeof run.problem === 'string' && run.problem.trim()) || tr("Couldn't finish");
function homeFailedRowHTML({ bot, run }, i) {
  const retry = run.failure?.retry === true && (state.features || []).includes('run-retry');
  return `<div class="kp-need failed" data-failed-row="${esc(run.id)}">${botFigure(bot.color, 'idle', '', outfitOf(bot), bot.id)}<button type="button" class="kp-need-text" data-home-details="${i}" title="${esc(bot.name)}"><b>${esc(bot.name)}</b> <span>${esc(homeFailedText(run))}</span></button><div class="kp-acts"><button type="button" class="kp-no" data-home-details="${i}">${tr('Details')}</button>${retry ? `<button type="button" class="kp-allow" data-retry-run="${esc(run.id)}">${tr('Try again')}</button>` : ''}</div></div>`;
}
function homeAskingRowHTML(x, i) {
  const who = x.bot ? x.bot.name : x.group.name;
  return `<div class="kp-need asking" data-asking-row="${esc(x.key)}">${x.bot ? botFigure(x.bot.color, 'idle', '', outfitOf(x.bot), x.bot.id) : groupPicture(x.group)}<button type="button" class="kp-need-text" data-home-reply="${i}" title="${esc(who)}"><b>${esc(who)}</b> <span>${esc(x.text)}</span></button><div class="kp-acts"><button type="button" class="kp-allow" data-home-reply="${i}">${tr('Reply')}</button></div></div>`;
}
// What the section draws and wires: the cards, the questions and the failed runs, in that order; `shown` are the rows drawn.
function homeNeedsRows() {
  const items = batched(needsItems());
  const asking = askingItems();
  const failed = homeFailed();
  const total = items.length + asking.length + failed.length;
  const shown = { items: [], asking: [], failed: [] };
  let room = homeAllRows ? Infinity : HOME_ROWS;
  for (const [list, into] of [[items, shown.items], [asking, shown.asking], [failed, shown.failed]]) { into.push(...list.slice(0, Math.max(0, room))); room -= into.length; }
  // Approve N (the Needs you page's button, which a wide window no longer has): the memory changes and jobs that need only a yes.
  const all = approveAll(needsItems().filter((x) => !needsDone.has(x.key)));
  return { shown, total, left: total - shown.items.length - shown.asking.length - shown.failed.length, all };
}
function homeNeedsHTML(rows = homeNeedsRows()) {
  if (!rows.total) return '';
  const of = Keypad.projectOf(spaceProjects());
  const { shown } = rows;
  const html = shown.items.map((x, i) => `${needRowHTML(x, i, homeHead(x), needSquare(x, of))}${homeOpened.has(x.key) ? `<div class="need-grid home-open">${needCardHTML(x)}</div>` : ''}`).join('')
    + shown.asking.map(homeAskingRowHTML).join('')
    + shown.failed.map(homeFailedRowHTML).join('')
    + (rows.left ? `<button type="button" class="kp-needs-more" data-home-more>${tr('+{n} more', { n: rows.left })}</button>` : '');
  return `<div class="home-needs-head"><h2>${tr('Needs you')}</h2>${rows.all?.label ? `<button type="button" class="btn primary" data-home-all>${esc(rows.all.label)}</button>` : ''}</div><div class="kp-needs home-needs" role="group" aria-label="${tr('Needs you')}">${html}</div>`;
}
// Whether Review shows the card under its row here: any card that would be on the Needs you page (needs.js, openNeed).
const homeExpands = (x) => !['job', 'bitwarden', 'suggestion', 'login', 'pay'].includes(x.kind);
// A row's Review: the card opens under it, or closes again; a card that has a place of its own (a job's, a login's) opens there.
function homeReview(x) {
  if (!homeOpened.has(x.key) && !homeExpands(x)) return openNeed(x);
  if (homeOpened.delete(x.key)) needsOpen.delete(x.key); else { homeOpened.add(x.key); needsOpen.add(x.key); }
  renderHome();
}
// The Needs you page's place in a wide window: this section, with the card open under its row, and marked for a moment.
function showNeedCard(x) {
  homeOpened.add(x.key);
  needsOpen.add(x.key);
  seenNeed = x.key;
  setTimeout(() => { if (seenNeed === x.key) seenNeed = null; }, 4000);
  openHome(true);
  renderHome();
}
function wireHomeNeeds(box, rows) {
  const { shown } = rows;
  wireNeedRows(box, shown.items, homeReview, openNeedInChat);
  wireNeedCards(box, shown.items);
  wireBatchCards(box, shown.items);
  wireAsking(box, shown.asking);
  $$('[data-home-reply]', box).forEach((b) => (b.onclick = () => { const x = shown.asking[Number(b.dataset.homeReply)]; if (x) showWait(x.bot ? { view: 'bot', id: x.bot.id, runId: x.bot.asks?.runId || null } : { view: 'group', id: x.group.id, runId: x.group.asks?.runId || null }); }));
  $$('[data-home-details]', box).forEach((b) => (b.onclick = () => { const f = shown.failed[Number(b.dataset.homeDetails)]; if (f) { state.jump = { runId: f.run.id, bot: { id: f.bot.id } }; setView('bot', f.bot.id); } }));
  $$('[data-retry-run]', box).forEach((b) => (b.onclick = () => retryRun(b)));
  $$('[data-home-all]', box).forEach((b) => (b.onclick = async () => { b.disabled = true; for (const x of rows.all.takes) await decide(x, true, false); refreshNeeds(); }));
  $$('[data-home-more]', box).forEach((b) => (b.onclick = () => { homeAllRows = true; renderHome(); }));
  toSeenNeed(box); // a card that was asked for is scrolled to
}

// Today: the runs of today, newest first, one line each: the bot's head and name, what it did, and when. The runs
// are Settings > Activity's (activityRuns: the bots' own chats and their turns in groups), those that started since
// midnight here. A quiet run (nothing to say) and one still waiting its turn are not something a bot did.
function homeToday(runs, now = Date.now()) {
  const midnight = new Date(now);
  midnight.setHours(0, 0, 0, 0);
  return runs.filter((r) => !r.quiet && r.status !== 'queued' && r.startedAt && new Date(r.startedAt) >= midnight)
    .sort((a, b) => String(b.startedAt).localeCompare(String(a.startedAt)));
}
// What a run did, in a few words: its reply as the list shows it, or how it ended.
function homeRunLine(r) {
  if (r.status === 'running') return tr('Working…');
  if (r.status === 'error') return tr("Couldn't finish");
  if (r.status === 'interrupted' || r.status === 'stopped') return tr('Stopped');
  return (typeof ProjectUpdate === 'object' && ProjectUpdate.preview(r)) || plain(r.result) || r.jobName || tr('Done');
}
const homeRunHTML = (r) => `<li class="act">${runFigure(r)}<span class="act-what"><b>${esc(r.botName || botById(r.botId)?.name || '')}</b> ${esc(homeRunLine(r))}</span><time class="when" datetime="${esc(r.startedAt)}">${esc(shortTime(r.startedAt))}</time></li>`;
function homeActivityHTML(runs = activityRuns(), now = Date.now()) {
  const today = homeToday(runs, now);
  return today.length ? `<ul class="act-list">${today.map(homeRunHTML).join('')}</ul>` : `<p class="home-none">${tr('No runs today yet.')}</p>`;
}
function renderHome() {
  const root = $('#view-home');
  if (!root || tileResizing() || homeDragging()) return; // an edge or a tile in hand: the page is drawn again when it is let go
  if (!root.dataset.ready) {
    root.dataset.ready = '1';
    root.innerHTML = `<section id="home-needs" class="home-sec hidden"></section>
      <div id="home-board"></div>
      <h2 id="home-today">${tr('Today')}</h2>
      <div id="home-panel"></div>`;
    root.addEventListener('click', (e) => {
      if (e.target.closest('[data-rz]')) return;
      if (homeHeld) { homeHeld = false; return; } // the click that ends a long press
      const question = e.target.closest('[data-first-question]');
      if (question) return openChiefChat(question.dataset.firstQuestion);
      const pen = e.target.closest('[data-tile-edit]');
      if (pen) return askAboutHomeTile(pen.closest('[data-home-tile]'));
      if (e.target.closest('[data-board-all]')) return setView('dashboard');
      const edit = e.target.closest('[data-home-edit]');
      if (edit) return homePickOpen() ? closeHomePick() : openHomePick(edit.closest('.home-head'));
      const tile = e.target.closest('[data-home-tile]');
      if (tile) tapHomeTile(tile.dataset.homeTile);
    });
    // A tile is a button: Enter or Space on it taps it. Shift and an arrow step its size, Alt and an arrow its place.
    root.addEventListener('keydown', (e) => {
      const tile = e.target.closest?.('[data-home-tile]');
      if (!tile || e.target !== tile) return;
      const step = canHome() && homeStepKey(e);
      if (step) { e.preventDefault(); return stepHomeTile(tile.dataset.homeTile, step); }
      const size = canSize() && tileSizeKey(e, sizeOfTile(homeTileOf(tile.dataset.homeTile) || {}));
      if (size) { e.preventDefault(); return stepTileSize(tile.dataset.homeTile, size); }
      if (e.key !== 'Enter' && e.key !== ' ') return;
      e.preventDefault();
      tile.click();
    });
    // The Board's page's way to change a tile (board.js, wireTile): a right-click, or a long press with a finger.
    root.addEventListener('contextmenu', (e) => {
      const tile = e.target.closest('[data-home-tile]');
      if (!tile || !canAsk()) return;
      e.preventDefault();
      clearTimeout(homePress);
      homeHeld = true;
      askAboutHomeTile(tile);
    });
    root.addEventListener('pointerdown', (e) => {
      homeHeld = false;
      const tile = e.pointerType === 'touch' && canAsk() && e.target.closest('[data-home-tile]');
      if (tile && !e.target.closest('[data-tile-edit]')) homePress = setTimeout(() => { homeHeld = true; askAboutHomeTile(tile); }, 550);
    });
    for (const type of ['pointerup', 'pointercancel']) root.addEventListener(type, () => clearTimeout(homePress));
    wireHomeDrag(root);
    wireTileResize(root, { sel: '.home-tile', idOf: (el) => $('[data-home-tile]', el)?.dataset.homeTile, save: setTileSize, redraw: redrawTiles });
  }
  // Needs you: not there when nothing waits. A card's form that is open is not drawn away while it is filled in.
  const rows = homeNeedsRows();
  const box = $('#home-needs', root);
  box.classList.toggle('hidden', !rows.total);
  if (!filling(box, rows.shown.items) && drawHTML(box, homeNeedsHTML(rows))) wireHomeNeeds(box, rows);
  drawHTML($('#home-board', root), homeBoardHTML());
  fadeNotes($('#home-board', root));
  placeAsk(); // the pop of a tile that changed size or place stands under it again
  drawHTML($('#home-panel', root), homeActivityHTML());
}

// The list's Home row (list.js), and what leads to Home: its top, where Needs you is. A catch-up line that pointed to Needs you ends
// (setView sees 'home', not 'needs'; and Home may be open already): `seen` says that Needs you is what the owner came for.
function openHome(seen = false) {
  if (seen && typeof catchUp !== 'undefined' && catchUp.open(state.catchUpLine, 'needs')) renderContacts();
  setView('home');
  const root = $('#view-home');
  if (root && isWide()) root.scrollTop = 0;
}
