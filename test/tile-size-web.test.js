// A Board tile's size on the web page (ADR 323, #2042): public/tile-size.js (the four sizes, the drag's snapping, the
// keys) and what board.js does with it: the choice in the change pop, saving it, and the pop that Home's tiles share
// with the Board's page. Run against stand-ins; the real browser's part is test/browser/tile-size.cjs.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { read, esc, element } = require('./web-page');

const sizes = read('tile-size.js');
const board = read('board.js');
const plain = (x) => JSON.parse(JSON.stringify(x));

function lib(features = ['tile-size']) {
  const ctx = vm.createContext({ tr: (s, v) => String(s).replace(/\{(\w+)\}/g, (_, k) => v?.[k]), state: { features } });
  vm.runInContext(`${sizes}\nObject.assign(this, { TILE_SIZES, tileSpan, snapTileSize, tileSizeKey, tileHandlesHTML, tileSizeWords, sizeOfTile, canSize });`, ctx);
  return ctx;
}

test('web: the four sizes, what each takes of a grid, and the size of a tile an older server sent', () => {
  const t = lib();
  assert.deepEqual(plain(t.TILE_SIZES), ['small', 'wide', 'big', 'row'], 'the server\'s order (lib/tile-blocks.js SIZES): a step goes through it');
  assert.deepEqual(plain(['small', 'wide', 'big', 'row'].map((s) => t.tileSpan(s, 4))), [[1, 1], [2, 1], [2, 2], [4, 1]]);
  assert.deepEqual(plain(['small', 'wide', 'big', 'row'].map((s) => t.tileSpan(s, 3))), [[1, 1], [2, 1], [2, 2], [3, 1]]);
  assert.deepEqual(plain(['small', 'wide', 'big', 'row'].map((s) => t.tileSpan(s, 1))), [[1, 1], [1, 1], [1, 2], [1, 1]], 'one column: wide is one wide');
  assert.equal(t.sizeOfTile({ size: 'big' }), 'big');
  assert.equal(t.sizeOfTile({ wide: true }), 'wide');
  assert.equal(t.sizeOfTile({}), 'small');
  assert.deepEqual(plain(t.tileSizeWords()), { small: 'Small', wide: 'Wide', big: 'Big', row: 'Full width' });
});

test('web: a drag snaps to the nearest of the four sizes: the right edge across, the bottom edge down, the corner both', () => {
  const { snapTileSize: snap } = lib();
  // The right edge of a small tile in a grid of four: wide at a column, the whole width at three.
  assert.equal(snap('small', 4, 0.3, 0), 'small');
  assert.equal(snap('small', 4, 0.6, 0), 'wide');
  assert.equal(snap('small', 4, 1, 0), 'wide');
  assert.equal(snap('small', 4, 1.9, 0), 'wide', 'short of the middle between wide (two) and row (four)');
  assert.equal(snap('small', 4, 2.1, 0), 'row', 'past it');
  assert.equal(snap('small', 4, 3, 0), 'row');
  assert.equal(snap('small', 4, 9, 0), 'row', 'past the grid: still the whole width');
  assert.equal(snap('wide', 4, -1, 0), 'small', 'back in again');
  // The bottom edge: a wide tile one row taller is big, and back.
  assert.equal(snap('wide', 4, 0, 1), 'big');
  assert.equal(snap('big', 4, 0, -1), 'wide');
  assert.equal(snap('small', 4, 0, 1), 'small', 'a small tile\'s bottom edge has no size of its own to reach: one wide and two high is not one');
  // The corner: out and down is big.
  assert.equal(snap('small', 4, 1, 1), 'big');
  assert.equal(snap('big', 4, -1, -1), 'small');
  // The whole width is the row, and a big one cannot be one row high and keep its width: row.
  assert.equal(snap('big', 4, 2, -1), 'row');
  // Two columns: wide and row are the same width, a tie the tile's own size breaks.
  assert.equal(snap('row', 2, 0, 0), 'row');
  assert.equal(snap('wide', 2, 0, 0), 'wide');
  assert.equal(snap('small', 2, 1, 0), 'wide');
  // Nothing moved is the size it was, whatever the grid.
  for (const cols of [2, 3, 4, 6]) for (const s of ['small', 'wide', 'big', 'row']) assert.equal(snap(s, cols, 0, 0), s, `${s} of ${cols}`);
});

test('web: Shift and an arrow step a size, one at a time, and stop at the first and the last', () => {
  const { tileSizeKey: key } = lib();
  const k = (name, extra = {}) => ({ key: name, shiftKey: true, ...extra });
  assert.equal(key(k('ArrowRight'), 'small'), 'wide');
  assert.equal(key(k('ArrowDown'), 'wide'), 'big');
  assert.equal(key(k('ArrowRight'), 'big'), 'row');
  assert.equal(key(k('ArrowRight'), 'row'), null, 'the last: no step');
  assert.equal(key(k('ArrowLeft'), 'row'), 'big');
  assert.equal(key(k('ArrowUp'), 'big'), 'wide');
  assert.equal(key(k('ArrowLeft'), 'small'), null, 'the first: no step');
  assert.equal(key(k('ArrowRight', { shiftKey: false }), 'small'), null, 'an arrow alone is the page\'s');
  for (const mod of ['ctrlKey', 'altKey', 'metaKey']) assert.equal(key(k('ArrowRight', { [mod]: true }), 'small'), null, `${mod}: not a step`);
  assert.equal(key(k('Enter'), 'small'), null);
});

test('web: the edges to drag are drawn only where the server has tile-size', () => {
  assert.equal(lib([]).tileHandlesHTML(), '');
  assert.equal(lib(['tile-change']).tileHandlesHTML(), '');
  const h = lib().tileHandlesHTML();
  assert.deepEqual(plain([...h.matchAll(/data-rz="(\w+)"/g)].map((m) => m[1])), ['e', 's', 'se'], 'the right edge, the bottom edge, the corner');
  assert.ok(!/data-tile-edit/.test(h) && /aria-hidden="true"/.test(h), 'a drag is the mouse\'s: the keys and the pop are for the rest');
});

// ---------- the drag, on a stand-in grid ----------
function drag({ cols = 4, from = 'small', cell = 200, gap = 16, height = 100 } = {}) {
  const listeners = {};
  const winListeners = {};
  const classes = new Set([`size-${from}`]);
  const tile = element({}, { draggable: true });
  tile.classList = { add: (...c) => c.forEach((x) => classes.add(x)), remove: (...c) => c.forEach((x) => classes.delete(x)), contains: (c) => classes.has(c) };
  tile.parentElement = {};
  tile.getBoundingClientRect = () => ({ height });
  tile.dataset = { tile: 't1' };
  const handle = { dataset: { rz: 'e' }, closest: (sel) => (sel === '.tile[data-tile]' ? tile : sel === '[data-rz]' ? handle : null) };
  const root = { dataset: {}, addEventListener: (t, f) => { listeners[t] = f; } };
  const saves = [];
  let redraws = 0;
  const ctx = vm.createContext({
    tr: (s) => s, state: { features: ['tile-size'] }, console,
    getComputedStyle: () => ({ gridTemplateColumns: Array(cols).fill(`${cell}px`).join(' '), columnGap: `${gap}px`, rowGap: `${gap}px` }),
    addEventListener: (t, f) => { winListeners[t] = f; }, removeEventListener: (t) => { delete winListeners[t]; },
  });
  vm.runInContext(`${sizes}\nObject.assign(this, { wireTileResize, tileResizing, TILE_SIZES });`, ctx);
  ctx.wireTileResize(root, { sel: '.tile[data-tile]', idOf: (el) => el.dataset.tile, save: (id, size) => saves.push([id, size]), redraw: () => { redraws++; } });
  const press = (edge = 'e', x = 0, y = 0, extra = {}) => { handle.dataset.rz = edge; const e = { target: handle, button: 0, clientX: x, clientY: y, preventDefault() { this.prevented = true; }, ...extra }; listeners.pointerdown(e); return e; };
  const size = () => ['small', 'wide', 'big', 'row'].find((s) => classes.has(`size-${s}`));
  return { ctx, tile, classes, saves, press, size, win: winListeners, redraws: () => redraws, root };
}

test('web: pulling a tile\'s right edge takes the nearest size as it goes, and letting go saves it', () => {
  const d = drag();
  const e = d.press('e', 100, 50);
  assert.ok(e.prevented, 'a press on an edge is no drag of the tile itself');
  assert.equal(d.tile.draggable, false, 'and the tile\'s own drag is off while the edge is held');
  assert.ok(d.ctx.tileResizing());
  assert.ok(d.classes.has('rz-live'));
  d.win.pointermove({ clientX: 100 + 216 * 1.2, clientY: 400 });
  assert.equal(d.size(), 'wide', 'a column and a fifth: two across; the height of the pointer is no matter on this edge');
  d.win.pointermove({ clientX: 100 + 216 * 3, clientY: 50 });
  assert.equal(d.size(), 'row');
  d.win.pointermove({ clientX: 100 + 216 * 1, clientY: 50 });
  assert.equal(d.size(), 'wide', 'it goes back as the pointer does');
  assert.deepEqual(d.saves, [], 'nothing is saved until it is let go');
  d.win.pointerup({ type: 'pointerup' });
  assert.deepEqual(d.saves, [['t1', 'wide']]);
  assert.ok(!d.ctx.tileResizing());
  assert.ok(!d.classes.has('rz-live'));
  assert.equal(d.tile.draggable, true, 'its own drag is back');
  assert.deepEqual(Object.keys(d.win), ['click', 'pointerdown'], 'what is left is the one that drops the click of the release, and the press that ends its wait');
  const click = { stopped: false, prevented: false, stopPropagation() { this.stopped = true; }, preventDefault() { this.prevented = true; } };
  d.win.click(click);
  assert.ok(click.stopped && click.prevented, 'the click that follows the release is not the tile\'s tap');
  assert.deepEqual(Object.keys(d.win), [], 'and then the window\'s listeners are gone');
});

test('web: a drag that is let go and a touch taken over by a scroll: only the first is followed by a click to drop', () => {
  const up = drag();
  up.press('e', 100, 50);
  up.win.keydown({ key: 'Escape', preventDefault() {} });
  assert.deepEqual(Object.keys(up.win), ['click', 'pointerdown'], 'Esc, then the release: the click is dropped too');
  up.win.pointerdown({});
  assert.deepEqual(Object.keys(up.win), [], 'a press before any click ends the wait');
  const cancelled = drag();
  cancelled.press('e', 100, 50);
  cancelled.win.pointercancel({ type: 'pointercancel' });
  assert.deepEqual(Object.keys(cancelled.win), [], 'a cancelled touch is followed by no click: nothing waits for one');
});

test('web: the bottom edge and the corner, and a drag that is cancelled or ends where it began saves nothing', () => {
  const s = drag({ from: 'wide', height: 100 });
  s.press('s', 0, 0);
  s.win.pointermove({ clientX: 500, clientY: 116 }); // a row of 100 and its gap: one row more
  assert.equal(s.size(), 'big', 'down: two high; across is no matter on this edge');
  s.win.pointerup({ type: 'pointerup' });
  assert.deepEqual(s.saves, [['t1', 'big']]);
  const c = drag({ from: 'small' });
  c.press('se', 0, 0);
  c.win.pointermove({ clientX: 216, clientY: 116 });
  assert.equal(c.size(), 'big', 'the corner: across and down');
  c.win.pointercancel({ type: 'pointercancel' });
  assert.equal(c.size(), 'small', 'cancelled: the tile is as it was');
  assert.deepEqual(c.saves, []);
  assert.equal(c.redraws(), 1, 'and the page is drawn again, as redraws the tile\'s changed classes');
  const esc2 = drag({ from: 'small' });
  esc2.press('e', 0, 0);
  esc2.win.pointermove({ clientX: 216, clientY: 0 });
  assert.equal(esc2.size(), 'wide');
  esc2.win.keydown({ key: 'Escape', preventDefault() {} });
  assert.equal(esc2.size(), 'small', 'Esc drops it: the tile is as it was');
  assert.deepEqual(esc2.saves, []);
  assert.ok(!esc2.ctx.tileResizing());
  const z = drag({ from: 'wide' });
  z.press('e', 0, 0);
  z.win.pointermove({ clientX: 300, clientY: 0 });
  z.win.pointermove({ clientX: 0, clientY: 0 });
  z.win.pointerup({ type: 'pointerup' });
  assert.deepEqual(z.saves, [], 'back where it began: no save');
});

test('web: a grid of one column has nothing to drag, and a second press or another button starts none', () => {
  const one = drag({ cols: 1 });
  const e = one.press('e', 0, 0);
  assert.ok(!e.prevented);
  assert.ok(!one.ctx.tileResizing());
  assert.deepEqual(Object.keys(one.win), []);
  const d = drag();
  assert.ok(!d.press('e', 0, 0, { button: 2 }).prevented, 'a right button is the context menu\'s');
  d.press('e', 0, 0);
  const again = d.press('s', 5, 5);
  assert.ok(!again.prevented, 'one held at a time');
});

// ---------- the pop and the save, in board.js ----------
function pad({ tiles = [{ id: 'n', title: 'Unread', kind: 'value', size: 'wide', wide: true }], view = 'home', features = ['tile-change', 'tile-size'], fail = false } = {}) {
  const calls = [];
  const card = element({}, { getClientRects: () => [{}], closest: () => tileBox });
  const tileBox = element({}, { getBoundingClientRect: () => ({ left: 40, right: 340, top: 100, bottom: 300, width: 300 }) });
  const inView = element({ '[data-tile="n"], [data-home-tile="n"]': card });
  const page = element({ '#view-home [data-home-tile="n"]': card, '#view-dashboard [data-tile="n"]': card, '#view-home': inView, '#view-dashboard': inView, '#view-dashboard .tile.asking, #view-home .home-card.asking': [card] });
  const pops = [];
  const document = {
    createElement: () => { const el = element({}, { offsetHeight: 160, setAttribute() {}, remove() { this.removed = true; } }); pops.push(el); return el; },
    body: { append() {} }, addEventListener() {},
  };
  const ctx = vm.createContext({
    ...{ esc, tr: (s, v) => String(s).replace(/\{(\w+)\}/g, (_, k) => v?.[k]), trn: (n, a, b) => (n === 1 ? a : b) },
    state: { features, view, dash: { tiles } }, document, window: { addEventListener() {} }, innerWidth: 1440, innerHeight: 900, CSS: { escape: (x) => x }, matchMedia: () => ({ matches: false }),
    $: (sel, root = page) => root.querySelector(sel), $$: (sel, root = page) => root.querySelectorAll(sel),
    chiefTitle: () => 'Chief of Staff', tapped: new Map(), setTimeout: () => 0,
    api: async (path, o = {}) => { calls.push(['api', path, o.method || 'GET', o.body]); if (fail && path.endsWith('/size')) throw new Error('No such tile'); return {}; },
    toast: (m, err) => calls.push(['toast', m, !!err]), removeTile: (t) => calls.push(['removeTile', t.id]),
    renderDashboard: () => calls.push(['renderDashboard']), renderHome: () => calls.push(['renderHome']),
  });
  vm.runInContext(`${sizes}\n${board.slice(board.indexOf('const BIN ='), board.indexOf('document.addEventListener(\'pointerdown\', (e) => {\n  if (asking'))}\nconst redrawTiles = () => { if (state.view === 'dashboard') renderDashboard(); if (state.view === 'home') renderHome(); };\nObject.assign(this, { openAsk, closeAsk, sendAsk, setTileSize, stepTileSize, placeAsk, askSizeHTML, getAsking: () => asking });`, ctx);
  return { ctx, calls, pops, card, tiles: state => state };
}

test('web: the change pop offers the four sizes as a radio group, the tile\'s own chosen, and none without tile-size', () => {
  const { ctx } = pad();
  const html = ctx.askSizeHTML({ id: 'n', size: 'wide' });
  assert.match(html, /<div class="ask-size" role="radiogroup" aria-label="Size">/);
  assert.deepEqual(plain([...html.matchAll(/aria-checked="(\w+)" tabindex="(-?\d)" data-ask-size="(\w+)">([^<]*)</g)].map((m) => m.slice(1))),
    [['false', '-1', 'small', 'Small'], ['true', '0', 'wide', 'Wide'], ['false', '-1', 'big', 'Big'], ['false', '-1', 'row', 'Full width']], 'one stop for the keyboard: the chosen one');
  assert.equal(pad({ features: ['tile-change'] }).ctx.askSizeHTML({ id: 'n' }), '');
});

test('web: on Home the pop opens under the tile, sends to the Chief, and its trash removes the tile', async () => {
  const { ctx, calls, pops, card } = pad();
  const t = ctx.state.dash.tiles[0];
  const textarea = element({}, { value: '  Show the date too ' });
  const send = element({});
  const rm = element({});
  const group = element({}, {});
  const popParts = { textarea, '[data-ask-send]': send, '[data-ask-rm]': rm, '.ask-size': group };
  // The pop is made by the page's document.createElement: give it the parts the page finds in its HTML.
  ctx.document.createElement = () => { const el = element(popParts, { offsetHeight: 160, setAttribute() {}, remove() { el.removed = true; } }); pops.push(el); return el; };
  ctx.openAsk(t, true);
  const asking = ctx.getAsking();
  assert.equal(asking.home, true, 'the tile is Home\'s');
  assert.ok(card.classList.contains('asking'), 'the card shows it is asked about');
  const pop = pops[0];
  assert.match(pop.innerHTML, /What should change\?/);
  assert.match(pop.innerHTML, /data-ask-rm/);
  assert.equal(pop.style.top, '308px', 'under Home\'s tile, whole, with its button (8 px below its bottom)');
  assert.equal(pop.style.left, '40px');
  // It sends: one POST to the Chief's route, and Home says so under the tile.
  textarea.value = '  Show the date too ';
  await send.onclick();
  assert.deepEqual(plain(calls.filter((c) => c[0] === 'api')), [['api', '/dashboard/tiles/n/change', 'POST', { text: 'Show the date too', where: 'home' }]]);
  assert.ok(pop.removed, 'closed after it is sent');
  assert.equal(ctx.tapped.get('n'), 'Sent to Chief of Staff');
  assert.ok(calls.some((c) => c[0] === 'renderHome'), 'Home draws what was said');
  assert.ok(!card.classList.contains('asking'));
  // Its trash: closed first, then the removal Board's page has (asked first there).
  calls.length = 0;
  ctx.openAsk(t, true);
  rm.onclick();
  assert.deepEqual(plain(calls.filter((c) => c[0] === 'removeTile')), [['removeTile', 'n']]);
  assert.equal(ctx.getAsking(), null);
});

test('web: the pop of a tile that is gone, or whose page is not on screen, closes', () => {
  const { ctx, card } = pad();
  const t = ctx.state.dash.tiles[0];
  ctx.document.createElement = () => element({ textarea: element(), '[data-ask-send]': element(), '[data-ask-rm]': element() }, { offsetHeight: 100, setAttribute() {}, remove() {} });
  ctx.openAsk(t, true);
  assert.ok(ctx.getAsking());
  card.getClientRects = () => [];
  ctx.placeAsk();
  assert.equal(ctx.getAsking(), null, 'Home is hidden: the pop goes with it');
});

test('web: choosing a size in the pop saves it at once, draws both pages, and is drawn back when the save fails', async () => {
  const ok = pad({ view: 'dashboard' });
  const t = ok.ctx.state.dash.tiles[0];
  await ok.ctx.setTileSize('n', 'big');
  assert.deepEqual(plain(ok.calls.filter((c) => c[0] === 'api')), [['api', '/dashboard/tiles/n/size', 'PUT', { size: 'big' }]]);
  assert.deepEqual([t.size, t.wide], ['big', true], 'the Board\'s state has it, so Home and the page both draw it');
  assert.ok(ok.calls.some((c) => c[0] === 'renderDashboard'));
  ok.calls.length = 0;
  await ok.ctx.setTileSize('n', 'big');
  assert.deepEqual(ok.calls.filter((c) => c[0] === 'api'), [], 'the size it has already is no call');
  ok.ctx.state.view = 'home';
  await ok.ctx.setTileSize('n', 'small');
  assert.deepEqual([t.size, t.wide], ['small', false], 'wide is for apps of before: small is not wide');
  assert.ok(ok.calls.some((c) => c[0] === 'renderHome'));
  // A save that fails: the tile is as it was, and the owner is told.
  const bad = pad({ fail: true, view: 'home' });
  const b = bad.ctx.state.dash.tiles[0];
  await bad.ctx.setTileSize('n', 'row');
  assert.deepEqual([b.size, b.wide], ['wide', true]);
  assert.deepEqual(plain(bad.calls.filter((c) => c[0] === 'toast')), [['toast', 'No such tile', true]]);
  assert.equal(bad.calls.filter((c) => c[0] === 'renderHome').length, 2, 'drawn as asked, then as it was');
});

test('web: the key that steps a size says which, and puts the focus back on the tile the page drew again', async () => {
  const { ctx, calls, card } = pad({ view: 'home' });
  let focused = false;
  card.focus = () => { focused = true; };
  await ctx.stepTileSize('n', 'big');
  assert.deepEqual(plain(calls.filter((c) => c[0] === 'toast')), [['toast', 'Size: Big', false]]);
  assert.ok(focused);
});

test('web: every place that draws a tile has its size, and Home and the Board page save with one call', () => {
  assert.match(board, /\$\{tileHandlesHTML\(\)\}\n {2}<\/div>`;\n\}/, 'the Board\'s tile has the edges');
  assert.match(board, /wireTileResize\(root, \{ sel: '\.tile\[data-tile\]', idOf: [^}]*save: setTileSize, redraw: redrawTiles \}\);/);
  assert.match(board, /if \(tileDrag \|\| tileResizing\(\)\) return;/, 'the Board page is not drawn again while an edge is held');
  assert.match(board, /e\.target\.closest\('\[data-ctl-wrap\], \[data-ctl\], \[data-tile-chat\], \[data-rz\]'\)\) return;/, 'a press on an edge taps nothing');
  assert.match(read('index.html'), /<script src="\/tile-size\.js"><\/script>\n\s*<script src="\/board\.js"><\/script>/, 'tile-size.js is loaded before the Board\'s');
});
