// Home, the main panel's first page from 1001 px (ADR 283, #1856): the part of public/home.js that draws the Board's
// tiles with their buttons and the Today tabs, cut out and run against stand-ins, and where the page routes to it.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('vm');
const { read, cut, esc, words } = require('./web-page');

const home = read('home.js');
const texts = (h) => h.replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const BOTS = [{ id: 'mail', name: 'Inbox Triage', color: '#7f77dd', state: 'idle' }, { id: 'house', name: 'Home Helper', color: '#1d9e75', state: 'idle' }];

// home.js with what it takes from the other scripts: the Board's tiles, the keeper of a tile, the Needs you items.
function page({ tiles = [], items = [] } = {}) {
  const state = { dash: { tiles }, bots: BOTS };
  const ctx = vm.createContext({
    ...words, esc, state, PEN: '<svg></svg>',
    boardTiles: () => tiles, canHome: () => true, chiefTitle: () => 'Chief of Staff', chiefFigure: () => '<i class="chief"></i>',
    botById: (id) => BOTS.find((b) => b.id === id) || null, groupBot: (t) => t.group || null,
    botFigure: (color) => `<i class="head" data-c="${color}"></i>`, stripKpi: (t, label = t.title) => `<span class="kp-card">${esc(label)}|${esc(t.value)}</span>`,
    needsItems: () => items, batched: (list) => list,
    drawNeedCards() {},
  });
  vm.runInContext(`${home}\nObject.assign(this, { HOME_TABS, homeTileHTML, homeBoardHTML, homeTabsHTML });`, ctx);
  return { ctx, state };
}

test('web: a tile on Home is its keeper\'s head and its value, with the button that opens the keeper under it', () => {
  const { ctx } = page();
  const mail = ctx.homeTileHTML({ title: 'Unread mail', bot: 'mail', value: '14' });
  assert.match(mail, /<div class="home-card">\s*<div class="what"><i class="head" data-c="#7f77dd"><\/i><span>Unread mail<\/span><\/div>\s*<span class="kp-card">\|14<\/span>/, 'the value without a label of its own: the title is above it');
  assert.match(mail, /<button type="button" class="open-btn" data-open-keeper="mail"><span>Open Inbox Triage<\/span>/);
  const none = ctx.homeTileHTML({ title: 'Disk', value: '62' });
  assert.match(none, /data-open-keeper=""><span>Open Chief of Staff<\/span>/, 'a tile nobody keeps is the Chief\'s');
  assert.match(none, /<i class="chief"><\/i>/);
  assert.match(ctx.homeTileHTML({ title: 'Team', group: 'house', value: '1' }), /data-open-keeper="house"><span>Open Home Helper/, 'a group of tiles: the bot whose tiles they are');
});

test('web: Home\'s heading has the tiles chosen for it, a pencil for which, and the Board\'s own page behind All tiles', () => {
  const { ctx, state } = page({ tiles: [{ title: 'Unread mail', bot: 'mail', value: '14' }] });
  const h = ctx.homeBoardHTML();
  assert.match(h, /<h1>Board<\/h1>/);
  assert.match(h, /data-home-edit/);
  assert.match(h, /<button type="button" class="btn sm" data-board-all>All tiles<\/button>/);
  assert.equal((h.match(/class="home-tile"/g) || []).length, 1);
  assert.match(page().ctx.homeBoardHTML(), /<p class="home-none">Nothing on it yet<\/p>/);
  state.dash = null;
  assert.equal(ctx.homeBoardHTML(), '', 'nothing until the Board is read');
});

test('web: Today\'s tabs are a list: Needs you first, with how many wait, selected', () => {
  const items = [{ key: 'a' }, { key: 'b' }];
  const { ctx } = page({ items });
  assert.deepEqual([...ctx.HOME_TABS.map((t) => t.id)], ['needs']);
  const h = ctx.homeTabsHTML();
  assert.match(h, /<button type="button" class="tab" role="tab" id="home-tab-needs" aria-controls="home-panel" aria-selected="true" data-home-tab="needs">Needs you<span class="count hot">2<\/span><\/button>/);
  assert.equal(texts(page().ctx.homeTabsHTML()), 'Needs you', 'no count while nothing waits');
  // Another tab is one entry more (Activity, #1857).
  ctx.HOME_TABS.push({ id: 'activity', label: () => 'Activity', count: () => 0, draw() {} });
  assert.equal((ctx.homeTabsHTML().match(/role="tab"/g) || []).length, 2);
});

test('web: Home\'s cards are the Needs you page\'s: both draw them with drawNeedCards', () => {
  assert.match(home, /drawNeedCards\(panel, needsItems\(\)/);
  assert.match(cut('function renderNeeds() {', '// The cards of what waits'), /drawNeedCards\(root, items,/);
  const draw = cut('function drawNeedCards(root, items, head', '// A form open in a card');
  assert.match(draw, /wireNeedCards\(root, items\);\n {2}wireBatchCards\(root, drawn\);/, 'the same calls');
});

test('web: Home is the page\'s start from 1001 px and the Chief below it; narrower, the Board\'s page stands for Home', () => {
  assert.match(cut('function setView(v, sub) {', '// Asked for by name'), /if \(v === 'home' && !isWide\(\)\) v = 'dashboard';/);
  assert.match(read('boot.js'), /isWide\(\) \? 'home' : 'chief'/);
  assert.match(read('boot.js'), /if \(!isWide\(\) && state\.view === 'home'\) setView\('dashboard'\)/, 'a window made narrower leaves Home');
  assert.match(read('index.html'), /<section id="view-home" class="view page home hidden"><\/section>/);
});

test('web: Home is drawn as soon as it opens, before the Board is read: its Today and Needs you wait for no refresh', () => {
  const view = cut('function show({ view: v, panel, via }, fresh = false) {', "$('#chat-row').classList.toggle('hidden'");
  const drawn = view.indexOf("if (changed && v === 'home') renderHome();");
  assert.ok(drawn > 0, 'showing Home draws it');
  assert.ok(drawn > view.indexOf("#home-panel').forEach((el) => { el.dataset.sig = ''; })"), 'after the cards are marked to be drawn again');
  // With the Board not read yet, Home still has its frame: the heading of Today, its tabs and its panel.
  const { ctx, state } = page({ items: [{ key: 'a' }] });
  state.dash = null;
  assert.equal(ctx.homeBoardHTML(), '', 'the tiles come with the Board');
  assert.match(home, /<h2 id="home-today">\$\{tr\('Today'\)\}<\/h2>/, 'Today is in the frame, so the list\'s Needs you row can scroll to it');
});

test('web: a tile ticked or moved in the pick list shows on Home at once, before the Board is read again', () => {
  const board = read('board.js');
  const save = board.slice(board.indexOf('async function saveHome(home) {'), board.indexOf('function toggleHome(id) {'));
  assert.match(save, /state\.dash\.home = home;\n {2}drawHomeTiles\(\);/, 'drawn before the layout is saved');
  assert.match(save, /state\.dash\.home = before; drawHomeTiles\(\);/, 'and drawn back when the save fails');
  const draw = board.slice(board.indexOf('function drawHomeTiles() {'), board.indexOf('async function saveHome(home) {'));
  assert.match(draw, /renderContacts\(\);\n {2}if \(state\.view === 'home'\) renderHome\(\);\n {2}drawHomePick\(\);/, 'Home when it is on screen, then the pick list on its new heading');
});

test('web: Esc or a digit in Home\'s "Tiles on home" pick list stays in it: Home is not swapped for a chat', () => {
  assert.match(read('board.js'), /if \(homePick && e\.key === 'Escape'\) \{ e\.preventDefault\(\); closeHomePick\(\); \}/, 'its Esc closes it and is taken');
  const list = read('list.js');
  const keys = list.slice(list.indexOf('function onListKey(e) {'));
  const guard = keys.indexOf("if (typeof homePickOpen === 'function' && homePickOpen()) return;");
  assert.ok(guard > 0 && guard < keys.indexOf('Keypad.press('), 'the list\'s keys wait while it is open');
});

