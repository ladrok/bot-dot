// The same question opens the same Chief chat on a phone and on wide Home (#2275).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { read, cut, element, esc, words, finders } = require('./web-page');

function page() {
  const board = element(), sections = element(), root = element();
  const panel = element({}, { setAttribute() {} });
  const doc = element({ '#view-home': root, '#kp-sections': sections, '#kp-chief': element() });
  const state = vm.runInNewContext(`${cut('const state = {', '// ---------- helpers ----------')}; state`);
  Object.assign(state, { chats: [{ id: 'later', unread: 1 }, { id: 'first', firstQuestion: 'Czym się zajmujesz?' }], bots: [], groups: [], dash: { tiles: [] } });
  const opened = [];
  const ctx = vm.createContext({
    ...words, ...finders(doc), esc, state, chiefFigure: () => '', chiefTitle: () => 'A < B',
    openChiefChat: (id) => opened.push(id), boardTiles: () => [], canHome: () => false, needsCount: () => state.waiting || 0,
    setTileSize() {}, redrawTiles() {}, tileResizing: () => false, wireTileResize() {}, placeAsk() {}, fadeNotes() {},
    needsItems: () => [], needsDone: new Map(), approveAll: () => ({ takes: [], label: "", line: "" }), decide: async () => {}, refreshNeeds() {}, batched: (l) => l, askingItems: () => [], drawBoardLine() {}, drawHTML: (el, html) => { el.innerHTML = html; return true; }, filling: () => false, wireNeedRows() {}, wireNeedCards() {}, wireBatchCards() {}, wireAsking() {}, toSeenNeed() {}, openNeedInChat() {}, retryRun() {}, activityRuns: () => [],
    wireWaitingSwitch() {}, shownPages: (p) => p, Unread: { dots: () => '' }, CHIEF_COLOR: '', messageChief: () => '',
  });
  const parts = { '#home-needs': element(), '#home-board': board, '#home-panel': panel };
  root.querySelector = (sel) => parts[sel];
  vm.runInContext(`${cut('const drawnKey = ', "// The Chief's row (Esc)")}
    ${cut('// The Chief\'s chat, ready to write in.', '// Needs you on a phone')}
    ${read('home.js')}`, ctx);
  function draw() {
    ctx.drawKeypadSections([]);
    ctx.renderHome();
    return [sections.innerHTML, board.innerHTML];
  }
  return { draw, state, opened, sections, root, ctx };
}

test('the first question is a link to the original chat on both layouts and never opens by itself', () => {
  const { draw, state, opened, sections, root } = page();
  const button = element({}, { dataset: { firstQuestion: 'first' } });
  sections.querySelectorAll = (sel) => sel === '[data-first-question]' ? [button] : [];
  for (const html of draw()) {
    assert.match(html, /<button [^>]*data-first-question="first"/);
    assert.match(html, /Czym się zajmujesz\?/);
    assert.match(html, /A &lt; B/);
  }
  assert.deepEqual(opened, []);
  button.onclick();
  root.listeners.click[0]({ target: { closest: (sel) => sel === '[data-first-question]' ? button : null } });
  assert.deepEqual(opened, ['first', 'first']);
  state.chats = [{ id: 'first', title: 'Czym się zajmujesz?' }];
  for (const html of draw()) assert.doesNotMatch(html, /first-question/, 'answered or older server');
});

test('the question fits below the Chief in a compact list without taking over its unread chat shortcut', () => {
  const { ctx } = page();
  const link = ctx.homeQuestionHTML(true);
  assert.match(link, /data-first-question="first"/);
  assert.match(link, /Czym się zajmujesz/);
  assert.doesNotMatch(link, /data-contact|A &lt; B/);
});

test('a team, a Board with tiles or a waiting card keeps Home as it was', () => {
  const { draw, state } = page();
  state.bots = [{ id: 'bot' }];
  for (const html of draw()) assert.doesNotMatch(html, /first-question/);
  state.bots = [];
  state.groups = [{ id: 'group' }];
  for (const html of draw()) assert.doesNotMatch(html, /first-question/);
  state.groups = [];
  state.waiting = 1;
  for (const html of draw()) assert.doesNotMatch(html, /first-question/);
  state.waiting = 0;
  state.dash.tiles = [{ id: 'tile' }];
  for (const html of draw()) assert.doesNotMatch(html, /first-question/);
});
