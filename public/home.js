// ---------- Home, the main panel's first page (ADR 283) ----------
// From 1001 px the list stands on the left and one main panel on the right: this page, or the chat that is open. Home is
// the Board's tiles as large values, each with the button that opens the bot that keeps it, then "Today" with a row of
// tabs. Needs you is the first tab: its cards, answered here with the calls the Needs you page uses (needs.js,
// drawNeedCards). The tabs are a list: another tab is one entry more. Narrower than 1001 px there is no Home: the Board's
// own page is the place the Board row leads to (app.js, setView).

const HOME_ARROW = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg>';
const HOME_TABS = [
  { id: 'needs', label: () => tr('Needs you'), count: () => batched(needsItems()).length, draw: drawHomeNeeds },
];
state.homeTab = HOME_TABS[0].id;

// The bot that keeps a tile: the one it names, or the one whose tiles a group holds; a tile with neither is the Chief's.
const tileKeeper = (t) => botById(t.bot || groupBot(t)) || null;
// One tile: its keeper's head and its title over its value, and under it the button that opens the keeper's chat.
function homeTileHTML(t) {
  const keeper = tileKeeper(t);
  const name = keeper ? keeper.name : chiefTitle();
  return `<div class="home-tile">
      <div class="home-card">
        <div class="what">${keeper ? botFigure(keeper.color, keeper.state, '', keeper.outfit, keeper.id) : chiefFigure()}<span>${esc(t.title)}</span></div>
        ${stripKpi(t, '')}
      </div>
      <button type="button" class="open-btn" data-open-keeper="${keeper ? esc(keeper.id) : ''}"><span>${esc(tr('Open {name}', { name }))}</span>${HOME_ARROW}</button>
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
  return `<button type="button" class="tab" role="tab" id="home-tab-${t.id}" aria-controls="home-panel" aria-selected="${t.id === state.homeTab}" data-home-tab="${t.id}">${esc(t.label())}${n ? `<span class="count${t.id === 'needs' ? ' hot' : ''}">${n}</span>` : ''}</button>`;
}).join('');

// The Needs you tab: the cards that wait, or "All done."
function drawHomeNeeds(panel) {
  drawNeedCards(panel, needsItems(), (open) => (open.length ? '' : `<p class="home-none">${tr('All done.')}</p>`));
}

function renderHome() {
  const root = $('#view-home');
  if (!root) return;
  if (!root.dataset.ready) {
    root.dataset.ready = '1';
    root.innerHTML = `<div id="home-board"></div>
      <h2 id="home-today">${tr('Today')}</h2>
      <div class="tabs" id="home-tabs" role="tablist" aria-label="${tr('Today')}"></div>
      <div id="home-panel" role="tabpanel" aria-labelledby="home-tab-needs"></div>`;
    root.addEventListener('click', (e) => {
      const keeper = e.target.closest('[data-open-keeper]');
      if (keeper) return keeper.dataset.openKeeper ? setView('bot', keeper.dataset.openKeeper) : openChief();
      if (e.target.closest('[data-board-all]')) return setView('dashboard');
      const edit = e.target.closest('[data-home-edit]');
      if (edit) return homePickOpen() ? closeHomePick() : openHomePick(edit.closest('.home-head'));
      const tab = e.target.closest('[data-home-tab]');
      if (tab) { state.homeTab = tab.dataset.homeTab; renderHome(); }
    });
  }
  drawHTML($('#home-board', root), homeBoardHTML());
  fadeNotes($('#home-board', root));
  const tab = HOME_TABS.find((t) => t.id === state.homeTab) || HOME_TABS[0];
  state.homeTab = tab.id;
  drawHTML($('#home-tabs', root), homeTabsHTML());
  $('#home-panel', root).setAttribute('aria-labelledby', `home-tab-${tab.id}`);
  tab.draw($('#home-panel', root));
}

// The list's Board and Needs you rows (list.js): Home at its top, or at Today where the cards wait.
function openHome(today = false) {
  setView('home');
  const root = $('#view-home');
  if (!root || !isWide()) return;
  if (today) $('#home-today', root)?.scrollIntoView({ block: 'start', behavior: reducedMotion() ? 'auto' : 'smooth' });
  else root.scrollTop = 0;
}
