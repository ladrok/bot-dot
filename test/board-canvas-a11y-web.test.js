// The canvas's tiles for a keyboard and a screen reader (#1888, public/board-canvas-view.js): the tiles stand in the DOM
// in the order the canvas reads them (Tab and a screen reader follow what is seen), each is a named group with a hint
// about the arrow keys, a move or resize is said once it settles, the column has no tab stops, and the Files and Calendar
// sections do not add stops inside their tile. Run against a small stand-in DOM that keeps what the page sets on it
// (focus lost when a node is moved by re-appending, kept by moveBefore); its timers and listeners are collected, not run.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const Canvas = require('../public/board-canvas');

const view = fs.readFileSync(path.join(__dirname, '..', 'public', 'board-canvas-view.js'), 'utf8');

// ---------- a small DOM ----------
const kebab = (k) => k.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`);
function dom() {
  const doc = { activeElement: null, body: null };
  class El {
    constructor(tag = 'div', cls = '', data = {}, text = '') {
      this.tag = tag; this.children = []; this.parent = null; this.attrs = {}; this.dataset = {}; this.style = {}; this.classes = new Set(); this.text = text;
      this.className = cls;
      for (const [k, v] of Object.entries(data)) { this.dataset[k] = v; this.attrs[`data-${kebab(k)}`] = v; }
    }
    get className() { return [...this.classes].join(' '); }
    set className(v) { this.classes = new Set(String(v).split(/\s+/).filter(Boolean)); }
    get classList() { const c = this.classes; return { add: (...x) => x.forEach((y) => c.add(y)), remove: (...x) => x.forEach((y) => c.delete(y)), contains: (x) => c.has(x), toggle: (x, on = !c.has(x)) => { if (on) c.add(x); else c.delete(x); return on; } }; }
    get textContent() { return this.text || this.children.map((x) => x.textContent).join(''); }
    set textContent(v) { this.text = v; this.children = []; }
    get tabIndex() { return 'tabindex' in this.attrs ? Number(this.attrs.tabindex) : -1; }
    set tabIndex(v) { this.attrs.tabindex = String(v); }
    get clientWidth() { return this.classes.has('bc-wrap') ? env.width : 0; }
    setAttribute(k, v) { this.attrs[k] = String(v); }
    getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
    removeAttribute(k) { delete this.attrs[k]; }
    hasAttribute(k) { return k in this.attrs; }
    detach() { if (!this.parent) return; this.parent.children = this.parent.children.filter((x) => x !== this); this.parent = null; }
    append(...nodes) {
      for (const n of nodes) { if (doc.activeElement && (n === doc.activeElement || n.contains(doc.activeElement))) doc.activeElement = null; n.detach(); n.parent = this; this.children.push(n); }
    }
    moveBefore(node, ref) { node.detach(); node.parent = this; const i = ref ? this.children.indexOf(ref) : -1; this.children.splice(i < 0 ? this.children.length : i, 0, node); env.moved++; }
    remove() { this.detach(); }
    contains(n) { for (let x = n; x; x = x.parent) if (x === this) return true; return false; }
    get isConnected() { let x = this; while (x.parent) x = x.parent; return x === doc.root; }
    closest(sel) { for (let x = this; x; x = x.parent) if (x.matches(sel)) return x; return null; }
    matches(sel) {
      return sel.split(',').some((part) => {
        const last = part.trim().split(/[\s>]+/).pop();
        return [...last.matchAll(/\.([\w-]+)|\[([\w-]+)(?:="([^"]*)")?\]|^([a-z][a-z0-9]*)/g)].every(([, cls, attr, val, tag]) => (cls ? this.classes.has(cls) : attr ? (val === undefined ? attr in this.attrs : this.attrs[attr] === val) : this.tag === tag));
      });
    }
    descendants() { return this.children.flatMap((c) => [c, ...c.descendants()]); }
    querySelectorAll(sel) { return this.descendants().filter((x) => x.matches(sel)); }
    querySelector(sel) { return this.querySelectorAll(sel)[0] ?? null; }
    focus() { doc.activeElement = this; env.focused.push(this); }
    click() { env.clicked.push(this); }
    addEventListener() {}
    getBoundingClientRect() { return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }; }
  }
  const env = { width: 1200, moved: 0, focused: [], clicked: [], supportsMove: true };
  return { El, doc, env };
}

// The page: the board's home with its tiles in the order the page draws them, and the module run against it.
function page({ layout, tiles = () => [], width = 1200, moveBefore = true } = {}) {
  const { El, doc, env } = dom();
  env.width = width;
  if (!moveBefore) delete El.prototype.moveBefore;
  const said = [];
  const timers = [];
  const resizes = [];
  const saved = [];
  const T = { Calendar: 'Calendar', 'To-do': 'To-do', Files: 'Files', 'Chief of Staff': 'Chief of Staff', 'New card': 'New card', 'New team': 'New team', 'Current work': 'Current work', Blockers: 'Blockers', 'Latest replies': 'Latest replies', 'Needs you': 'Needs you', Team: 'Team', Goal: 'Goal', Card: 'Card', Days: 'Days' };
  const state = { features: ['project-layout'], company: { id: 'p1', layout, day: 12 } };
  const ctx = vm.createContext({
    window: { BoardCanvas: Canvas, addEventListener() {} }, state, document: Object.assign(doc, { createElement: (t) => new El(t), body: new El('body') }),
    $: (sel, root = doc.root) => root.querySelector(sel), $$: (sel, root = doc.root) => root.querySelectorAll(sel), CSS: { escape: (s) => s }, Element: El,
    ResizeObserver: class { constructor(fn) { resizes.push(fn); } observe() {} disconnect() {} }, navigator: {},
    tr: (s, v) => String(T[s] ?? s).replace(/\{(\w+)\}/g, (m, k) => v?.[k] ?? m), say: (t) => said.push(t),
    setTimeout: (fn) => timers.push(fn), clearTimeout: (id) => { if (id) timers[id - 1] = null; },
    Company: { put() {}, changed() {}, at: (p) => p, async load() {}, redraw() {} }, api: async (p, o) => { saved.push(o.body.layout); return {}; }, toast() {},
  });
  vm.runInContext(view, ctx);
  const home = new El('div', 'cf-home');
  home.append(new El('header', 'cf-top'));
  for (const t of tiles(El)) home.append(t);
  const root = new El('div');
  root.append(home);
  doc.root = root;
  ctx.window.BoardView.apply(root, { id: 'p1', layout });
  const canvas = () => root.querySelector('.bc-canvas');
  const order = () => canvas().children.map((t) => t.dataset.tile);
  const tile = (id) => canvas().children.find((t) => t.dataset.tile === id);
  // Timers run the way the browser would: the debounce of a key is the last one asked for.
  const run = async () => { const fns = timers.splice(0).filter(Boolean); for (const f of fns) f(); await new Promise((d) => setImmediate(d)); };
  const press = (id, key, shiftKey = false) => { const t = tile(id); const e = { key, shiftKey, target: t, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } }; t.onkeydown(e); return e; };
  return { El, doc, env, ctx, root, home, canvas, order, tile, said, timers, resizes, saved, state, run, press, B: ctx.window.BoardView };
}

// The tiles of a drawn home, in the order of the page (the TILES table: days, goals, calendar, to-do, files, overview, cards).
// The Files and Calendar sections come with the tabindex the page gives them.
const tilesOf = (El) => {
  const goal = new El('section', 'cf-goal', { cfGoal: 'o1' });
  goal.children.push(Object.assign(new El('h2'), { text: 'Reach 100 users' }));
  const card = new El('div', 'pc-card', { pcCard: 'k1' });
  card.children.push(Object.assign(new El('span', 'pc-title'), { text: 'Open bugs' }));
  const cal = new El('section', 'cf-cal', { cfCal: '' });
  const files = new El('section', 'cf-files', { cfFiles: '' });
  cal.attrs.tabindex = '0';
  files.attrs.tabindex = '0';
  return [new El('div', 'cf-line'), goal, cal, new El('aside', 'cf-panel'), files, new El('section', 'cf-ov', { cfOv: 'replies' }), card];
};
// A layout the canvas reads in an order other than the page's: replies, the card, the goal, files, calendar, to-do, days.
const LAYOUT = {
  replies: [0, 0, 1200, 300], 'card:k1': [0, 316, 392, 220], 'goal:o1': [408, 316, 592, 260], files: [0, 552, 392, 260],
  calendar: [408, 592, 792, 340], todo: [0, 828, 392, 560], days: [0, 1404, 1200, 140],
};
const drawn = (opts = {}) => page({ layout: LAYOUT, tiles: tilesOf, ...opts });

test('web: the tiles are put in the DOM in the canvas\'s reading order, not in the order of the page', () => {
  const p = drawn();
  assert.deepEqual(p.order(), Canvas.order(LAYOUT), 'Tab and a screen reader meet them as the canvas reads them');
  assert.notDeepEqual(p.order(), ['days', 'goal:o1', 'calendar', 'todo', 'files', 'replies', 'card:k1'], 'not the order of the TILES table');
});

test('web: every tile is a named group; on the canvas it is a tab stop with a hint about the arrow keys', () => {
  const p = drawn();
  assert.equal(p.tile('calendar').getAttribute('role'), 'group');
  assert.equal(p.tile('calendar').getAttribute('aria-label'), 'Calendar');
  assert.equal(p.tile('goal:o1').getAttribute('aria-label'), 'Reach 100 users', 'a goal by its title');
  assert.equal(p.tile('card:k1').getAttribute('aria-label'), 'Open bugs', 'a card by its title');
  assert.equal(p.tile('replies').getAttribute('aria-label'), 'Latest replies');
  assert.equal(p.tile('days').getAttribute('aria-label'), 'Day 12 of 90');
  const hint = p.root.querySelectorAll('.bc-hint');
  assert.equal(hint.length, 1, 'one hint for all the tiles');
  assert.ok(hint[0].classes.has('sr-only'));
  assert.equal(hint[0].textContent, 'Arrow keys move it, Shift and arrow keys resize it');
  for (const t of p.canvas().children) {
    assert.equal(t.tabIndex, 0, `${t.dataset.tile} is a stop`);
    assert.equal(t.getAttribute('aria-describedby'), hint[0].getAttribute('id'));
  }
});

test('web: in the column the tiles are no tab stops and carry no hint, and the order is the DOM\'s, not CSS `order`', () => {
  const p = drawn({ width: 600 });
  for (const t of p.canvas().children) {
    assert.equal(t.hasAttribute('tabindex'), false, `${t.dataset.tile} is no stop in the column`);
    assert.equal(t.hasAttribute('aria-describedby'), false);
    assert.equal(t.getAttribute('role'), 'group', 'still named');
    assert.equal(t.style.order, undefined, 'no CSS order: what is read is what is seen');
  }
  assert.deepEqual(p.order(), Canvas.order(LAYOUT));
});

test('web: widening a column to the canvas gives the tiles their stops back, and narrowing takes them away', () => {
  const p = drawn({ width: 600 });
  p.env.width = 1200;
  p.resizes.forEach((f) => f());
  assert.ok(p.canvas().children.every((t) => t.tabIndex === 0 && t.hasAttribute('aria-describedby')));
  p.env.width = 600;
  p.resizes.forEach((f) => f());
  assert.ok(p.canvas().children.every((t) => !t.hasAttribute('tabindex') && !t.hasAttribute('aria-describedby')));
});

test('web: in the column the Files and Calendar sections are the stops (the tiles are none), and on the canvas the tile is', () => {
  const p = drawn({ width: 600 });
  const sections = () => [p.root.querySelector('[data-cf-files]'), p.root.querySelector('[data-cf-cal]')];
  for (const s of sections()) assert.equal(s.getAttribute('tabindex'), '0', 'a keyboard user can reach it in one column');
  p.env.width = 1200;
  p.resizes.forEach((f) => f());
  for (const s of sections()) assert.equal(s.hasAttribute('tabindex'), false, 'on the canvas the tile is the stop');
  p.env.width = 600;
  p.resizes.forEach((f) => f());
  for (const s of sections()) assert.equal(s.getAttribute('tabindex'), '0', 'and back in the column');
});

test('web: the Files and Calendar sections add no stop of their own inside a tile, and Enter or Space on the tile does what they do', () => {
  const p = drawn();
  // The sections as the page draws them: each with tabindex 0, inside its tile.
  const files = p.root.querySelector('[data-cf-files]');
  const cal = p.root.querySelector('[data-cf-cal]');
  assert.ok(files && cal);
  assert.equal(files.hasAttribute('tabindex'), false);
  assert.equal(cal.hasAttribute('tabindex'), false);
  const e = p.press('files', 'Enter');
  assert.equal(e.defaultPrevented, true);
  assert.deepEqual(p.env.clicked, [files], 'the folder opens as a click on the section would');
  p.press('calendar', ' ');
  assert.equal(p.env.clicked.at(-1), cal);
  const arrow = p.press('files', 'a');
  assert.equal(arrow.defaultPrevented, false, 'other keys are left alone');
});

test('web: a tile with no section (the goal) ignores Enter', () => {
  const p = drawn();
  const e = p.press('goal:o1', 'Enter');
  assert.equal(e.defaultPrevented, false);
  assert.deepEqual(p.env.clicked, []);
});

test('web: an arrow key does not reorder the DOM or save at once; when the move settles the tiles are put in order, keeping the focus', async () => {
  const p = drawn();
  const t = p.tile('replies');
  t.focus();
  p.press('replies', 'ArrowDown');
  p.press('replies', 'ArrowDown');
  assert.equal(p.env.moved, 0, 'nothing is moved in the DOM while the keys are pressed');
  assert.equal(p.saved.length, 0);
  assert.equal(p.timers.filter(Boolean).length, 1, 'one debounce, the last asked for');
  await p.run();
  assert.equal(p.saved.length, 1);
  assert.deepEqual(p.order(), Canvas.order(p.saved[0]), 'in the order of the layout it saved');
  assert.equal(p.doc.activeElement, t, 'the tile that had the focus has it still');
});

// What Company.redraw does to the board: the home is drawn again from the stored layout (the burst's is not saved yet) and
// the canvas is built anew.
const redraw = (p) => {
  const home = new p.El('div', 'cf-home');
  home.append(new p.El('header', 'cf-top'));
  for (const t of tilesOf(p.El)) home.append(t);
  for (const gone of [...p.root.children]) gone.detach();
  p.root.append(home);
  p.B.apply(p.root, { id: 'p1', layout: LAYOUT });
};

test('web: a redraw in the middle of a burst of arrow keys does not leave the burst on the old canvas', async () => {
  const p = drawn();
  const old = p.root.querySelector('.bc-wrap');
  p.press('replies', 'ArrowDown');
  const first = p.tile('replies').style.top;
  redraw(p);
  assert.equal(old.isConnected, false, 'the canvas it began on is gone');
  assert.equal(p.tile('replies').style.top, first, 'the new canvas keeps what the first key did');
  p.press('replies', 'ArrowDown');
  assert.ok(parseFloat(p.tile('replies').style.top) > parseFloat(first), 'the second key moves the tile that is on screen');
  assert.equal(p.saved.length, 1, 'the burst on the old canvas settled when the canvas changed');
  await p.run();
  assert.equal(p.saved.length, 2, 'and the one on the new canvas settles after it');
  assert.deepEqual(p.order(), Canvas.order(p.saved[1]), 'the DOM that settled is the one on screen');
  assert.equal(p.said.length, 2, 'each burst said once, from the canvas on screen');
  assert.ok(p.said.every((x) => x.startsWith('Moved Latest replies')));
});

test('web: a burst of arrow keys that a redraw to another project ends does not save its layout onto that project', async () => {
  const p = drawn();
  p.press('replies', 'ArrowDown');
  p.B.apply(p.root, { id: 'p2', layout: LAYOUT });
  await p.run();
  assert.equal(p.saved.length, 0, 'the layout of the first project is not written to the second');
});

test('web: the tiles are put in order with moveBefore when the browser has it (focus and scroll stay), else re-appended and refocused', async () => {
  const keyed = async (moveBefore) => {
    const p = drawn({ moveBefore });
    const t = p.tile('days');
    t.focus();
    // The days line carried to the top is read first: the order changes.
    for (let i = 0; i < 180; i++) p.press('days', 'ArrowUp', false);
    await p.run();
    return { p, t };
  };
  const a = await keyed(true);
  assert.ok(a.p.env.moved > 0, 'moveBefore');
  assert.equal(a.p.env.focused.filter((x) => x === a.t).length, 1, 'focus never had to be put back');
  assert.deepEqual(a.p.order(), Canvas.order(a.p.saved[0]));
  const b = await keyed(false);
  assert.equal(b.p.env.moved, 0);
  assert.deepEqual(b.p.order(), Canvas.order(b.p.saved[0]));
  assert.equal(b.p.doc.activeElement, b.t, 'the focus put back on the tile that had it');
});

test('web: a mouse drop puts the tiles in order too', () => {
  assert.match(view, /function end\(\) \{[\s\S]*reorder\(\$\('\.bc-canvas', wrap\), shown\.layout\)/);
});

test('web: a move is said once it settles, and so are the tiles it pushed down', async () => {
  const p = drawn();
  p.tile('goal:o1').focus();
  // The goal moved up into the card's place pushes the card down.
  for (let i = 0; i < 52; i++) p.press('goal:o1', 'ArrowLeft');
  assert.deepEqual(p.said, [], 'nothing is said at each key');
  await p.run();
  assert.equal(p.said.length, 1, 'one announcement through the page\'s say()');
  assert.match(p.said[0], /^Moved Reach 100 users\. .+ moved down$/);
});

test('web: Shift and an arrow is a resize, and the announcement says Resized and names what it pushed down', async () => {
  const p = drawn();
  p.tile('card:k1').focus();
  for (let i = 0; i < 20; i++) p.press('card:k1', 'ArrowDown', true);
  await p.run();
  assert.equal(p.said.length, 1);
  assert.match(p.said[0], /^Resized Open bugs/);
  assert.match(p.said[0], /^Resized Open bugs\. .*Files.* moved down$/);
});

test('web: a move that pushes nothing says only that it moved; a key that moves nothing (the edge) says nothing', async () => {
  const p = drawn();
  p.press('calendar', 'ArrowDown');
  await p.run();
  assert.deepEqual(p.said, ['Moved Calendar']);
  p.said.length = 0;
  p.press('days', 'ArrowRight');
  await p.run();
  assert.deepEqual(p.said, [], 'the days line already fills the width');
});

test('web: pushed tiles are the ones whose top grew, not the moved one', () => {
  const p = drawn();
  const before = { a: [0, 0, 10, 10], b: [0, 20, 10, 10], c: [0, 40, 10, 10] };
  const after = { a: [0, 30, 10, 10], b: [0, 60, 10, 10], c: [0, 40, 10, 10] };
  assert.deepEqual([...p.B.pushed(before, after, 'a')], ['b']);
  assert.deepEqual([...p.B.pushed(before, before, 'a')], []);
});

test('web: tileName gives every kind a translated name', () => {
  const p = drawn();
  const name = (id, els = []) => p.B.tileName(id, els);
  const named = { days: 'Day 12 of 90', chief: 'Chief of Staff', 'new-team': 'New team', 'new-card': 'New card', calendar: 'Calendar', todo: 'To-do', files: 'Files', needs: 'Needs you', work: 'Current work', blockers: 'Blockers', replies: 'Latest replies' };
  for (const [id, want] of Object.entries(named)) assert.equal(name(id), want, id);
  assert.equal(name('goal:x'), 'Goal', 'a goal with no title yet');
  assert.equal(name('room:x'), 'Team');
  assert.equal(name('card:x'), 'Card');
  assert.equal(name('suggest'), 'Team');
  const h2 = (text) => Object.assign(new p.El('div'), { children: [Object.assign(new p.El('h2'), { text })] });
  assert.equal(name('goal:x', [h2('Launch')]), 'Launch');
  const room = new p.El('div'); room.children.push(Object.assign(new p.El('span', 'cf-room-head'), { text: 'Growth' }));
  assert.equal(name('room:t1', [room]), 'Growth');
  const sug = new p.El('div'); sug.children.push(Object.assign(new p.El('b'), { text: 'Writer' }));
  sug.querySelector = (sel) => (sel === '.cf-suggest-text b' ? sug.children[0] : null);
  assert.equal(name('suggest', [sug]), 'Writer');
});

test('web: board-edit names a tile with the same helper', () => {
  const edit = fs.readFileSync(path.join(__dirname, '..', 'public', 'board-edit.js'), 'utf8');
  assert.match(edit, /window\.BoardView\?\.tileName\(id, \[tile\]\)/);
});
