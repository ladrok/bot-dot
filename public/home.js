// ---------- Home, the main panel's first page (ADR 283) ----------
// From 1001 px the list stands on the left and one main panel on the right: this page, or the chat that is open. Home is
// the Board's tiles as large values, then "Today" with a row of tabs. Needs you is the first tab: its cards, answered here with the calls the Needs you page uses (needs.js,
// drawNeedCards). Activity is the second: today's runs, from what Settings > Activity reads (runs.js, activityRuns). The
// tabs are a list: another tab is one entry more. Narrower than 1001 px there is no Home: the Board's own page is the place
// the Board row leads to (app.js, setView).

const HOME_TABS = [
  { id: 'needs', label: () => tr('Needs you'), count: () => needsCount(), draw: drawHomeNeeds },
  { id: 'activity', label: () => tr('Activity'), count: () => 0, draw: drawHomeActivity },
];
// The tab last open is kept on this device, as the Board's filter is.
const HOME_TAB_KEY = 'botdot.home.tab';
const keptHomeTab = () => { try { const id = localStorage.getItem(HOME_TAB_KEY); return HOME_TABS.some((t) => t.id === id) ? id : null; } catch { return null; } };
state.homeTab = keptHomeTab() || HOME_TABS[0].id;

// A tile on Home: a switch or a button does its thing where it stands, with the Board page's call, optimistic value and
// waiting line (board.js, tapTile); any other tile opens the Board's page at that tile (showBoardTile). Every tile is a
// button for the keyboard, and a switch says whether it is on.
const homeTileWaits = (t) => (state.dash?.pending || []).some((p) => p.id === t.id);
function tapHomeTile(id) {
  const t = (state.dash?.tiles || []).find((x) => x.id === id);
  if (!t) return;
  // A tile that waits for the owner's OK is answered among the cards under Today, as the Board's page sends it to Needs you.
  if (homeTileWaits(t)) { pickHomeTab('needs'); return openHome(true); }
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
  return `<div class="home-head"><h1>${tr('Board')}</h1><div class="home-tools">${edit}<button type="button" class="btn sm" data-board-all>${tr('All tiles')}</button></div></div>
    ${tiles.length ? `<div class="home-tiles">${tiles.map(homeTileHTML).join('')}</div>` : `<p class="home-none">${tr('Nothing on it yet')}</p>`}`;
}
const homeTabsHTML = () => HOME_TABS.map((t) => {
  const n = t.count?.() || 0;
  const on = t.id === state.homeTab;
  return `<button type="button" class="tab" role="tab" id="home-tab-${t.id}" aria-controls="home-panel" aria-selected="${on}" tabindex="${on ? 0 : -1}" data-home-tab="${t.id}">${esc(t.label())}${n ? `<span class="count${t.id === 'needs' ? ' hot' : ''}">${n}</span>` : ''}</button>`;
}).join('');

// The Needs you tab: the cards that wait and the bots that ask a question, or "All done."
function drawHomeNeeds(panel) {
  const asking = askingItems();
  drawNeedCards(panel, needsItems(), (open) => (open.length || asking.length ? '' : `<p class="home-none">${tr('All done.')}</p>`), asking);
}

// The Activity tab: today's runs, newest first, one line each: the bot's head and name, what it did, and when. The runs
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
function drawHomeActivity(panel) {
  drawHTML(panel, homeActivityHTML());
}

// Another tab: kept for this device, drawn at once; from the keyboard its tab keeps the focus the redraw would drop.
function pickHomeTab(id, focus = false) {
  if (!HOME_TABS.some((t) => t.id === id)) return;
  state.homeTab = id;
  try { localStorage.setItem(HOME_TAB_KEY, id); } catch { /* private window */ }
  renderHome();
  if (focus) $(`#home-tab-${id}`)?.focus();
}
// The tablist's keys (WAI-ARIA): left and right (and Home, End) move to a tab and open it. They are the tabs' own:
// the list's key handler (list.js) sees them already taken.
function homeTabKey(e) {
  const tab = e.target.closest?.('[data-home-tab]');
  if (!tab || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;
  const i = HOME_TABS.findIndex((t) => t.id === tab.dataset.homeTab);
  const n = HOME_TABS.length;
  const to = { ArrowRight: (i + 1) % n, ArrowLeft: (i - 1 + n) % n, Home: 0, End: n - 1 }[e.key];
  if (to === undefined) return;
  e.preventDefault();
  e.stopPropagation();
  pickHomeTab(HOME_TABS[to].id, true);
}

function renderHome() {
  const root = $('#view-home');
  if (!root || tileResizing()) return; // an edge in hand: the page is drawn again when it is let go
  if (!root.dataset.ready) {
    root.dataset.ready = '1';
    root.innerHTML = `<div id="home-board"></div>
      <h2 id="home-today">${tr('Today')}</h2>
      <div class="tabs" id="home-tabs" role="tablist" aria-label="${tr('Today')}"></div>
      <div id="home-panel" role="tabpanel" aria-labelledby="home-tab-needs"></div>`;
    root.addEventListener('click', (e) => {
      if (e.target.closest('[data-rz]')) return;
      if (homeHeld) { homeHeld = false; return; } // the click that ends a long press
      const pen = e.target.closest('[data-tile-edit]');
      if (pen) return askAboutHomeTile(pen.closest('[data-home-tile]'));
      if (e.target.closest('[data-board-all]')) return setView('dashboard');
      const edit = e.target.closest('[data-home-edit]');
      if (edit) return homePickOpen() ? closeHomePick() : openHomePick(edit.closest('.home-head'));
      const tab = e.target.closest('[data-home-tab]');
      if (tab) return pickHomeTab(tab.dataset.homeTab);
      const tile = e.target.closest('[data-home-tile]');
      if (tile) tapHomeTile(tile.dataset.homeTile);
    });
    root.addEventListener('keydown', homeTabKey);
    // A tile is a button: Enter or Space on it taps it. Shift and an arrow step its size.
    root.addEventListener('keydown', (e) => {
      const tile = e.target.closest?.('[data-home-tile]');
      if (!tile || e.target !== tile) return;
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
    wireTileResize(root, { sel: '.home-tile', idOf: (el) => $('[data-home-tile]', el)?.dataset.homeTile, save: setTileSize, redraw: redrawTiles });
  }
  drawHTML($('#home-board', root), homeBoardHTML());
  fadeNotes($('#home-board', root));
  placeAsk(); // the pop of a tile that changed size or place stands under it again
  const tab = HOME_TABS.find((t) => t.id === state.homeTab) || HOME_TABS[0];
  state.homeTab = tab.id;
  drawHTML($('#home-tabs', root), homeTabsHTML());
  const panel = $('#home-panel', root);
  panel.setAttribute('aria-labelledby', `home-tab-${tab.id}`);
  // Another tab's page starts empty: what the last one drew is not compared against (the cards' and the rows' own checks).
  if (panel.dataset.tab !== tab.id) { panel.dataset.tab = tab.id; panel.dataset.sig = ''; panel._drawn = null; panel.innerHTML = ''; }
  tab.draw(panel);
}

// The list's Board and Needs you rows (list.js): Home at its top, or at Today where the cards wait.
function openHome(today = false) {
  // Needs you is where this goes: a catch-up line that pointed to it ends (setView sees 'home', not 'needs'; and Home may be open already).
  if (today && typeof catchUp !== 'undefined' && catchUp.open(state.catchUpLine, 'needs')) renderContacts();
  setView('home');
  const root = $('#view-home');
  if (!root || !isWide()) return;
  if (today) $('#home-today', root)?.scrollIntoView({ block: 'start', behavior: reducedMotion() ? 'auto' : 'smooth' });
  else root.scrollTop = 0;
}
