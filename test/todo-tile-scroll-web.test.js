// A project's To-do tile on the canvas (#2044, ADR 124, ADR 130): its card fills the tile and the rows scroll inside it, under
// the heading and the filter tabs, so no row is cut at the tile's edge with no way to reach it. A press in the list never
// starts a tile drag (the list is exempt as a field is), while the head and the tile's edges still drag and resize it.
// The markup and the style rules are read from the source; the press runs against a small stand-in DOM.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const Canvas = require('../public/board-canvas');

const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');
const view = read('public', 'board-canvas-view.js');
const home = read('public', 'company-home.js');
const css = read('public', 'style.css');
const panel = home.slice(home.indexOf('function todoPanelHTML'), home.indexOf('// The owner\'s decisions (#694)'));
const rule = (sel) => { const m = css.match(new RegExp(`(?:^|\\n)${sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\{([^}]*)\\}`)); return m ? m[1] : ''; };

test('web: the To-do panel keeps its heading and filters above one list that holds the plan, the rows, Add and the decisions', () => {
  const at = (s) => panel.indexOf(s);
  assert.ok(at('data-cf-todo-list') > at('class="kit-seg cf-filters"'), 'the filters come before the list, so they stay put');
  assert.ok(at('data-cf-todo-head') < at('data-cf-todo-list'), 'and so does the heading');
  for (const inside of ['planHTML(c)', 'class="cf-rows"', 'class="cf-add-wrap"', 'decisionsHTML(c)']) assert.ok(at(inside) > at('data-cf-todo-list'), `${inside} is in the list`);
  assert.match(home, /<aside class="cf-panel\$\{team \? '' : ' cf-todo-card'\}">/, 'only the To-do panel is the scrolling card, not a team\'s panel');
});

test('web: on the canvas the To-do card is as tall as its tile and only the list scrolls', () => {
  assert.equal(css.match(/\.cf-todo-card\b/g).length, 1, 'a class of its own: .cf-todo is the rows\' and sets a pointer and the size of an input');
  const card = rule('.bc-wrap:not(.bc-column) .bc-tile > .cf-todo-card');
  assert.match(card, /overflow: hidden/, 'the card holds its rows: they do not run out over the tile');
  const list = rule('.bc-wrap:not(.bc-column) .cf-todo-list');
  assert.match(list, /flex: 1 1 0/, 'the list takes what the head and the filters leave');
  assert.match(list, /min-height: 0/);
  assert.match(list, /overflow-y: auto/, 'and scrolls');
  assert.match(css, /\.cf-todo-list::-webkit-scrollbar \{ display: block/, 'with the scrollbar the app already draws on its scrolling lists');
  assert.match(css, /\.cf-todo-list \{ scrollbar-width: thin/);
});

test('web: in the flow and in a phone\'s column the list adds no box: the panel keeps its own height (ADR 147)', () => {
  assert.match(rule('.cf-todo-list'), /display: contents/);
  assert.ok(!/\.bc-column[^{]*\.cf-todo-list/.test(css.replace(/\.bc-wrap:not\(\.bc-column\)/g, '')), 'nothing makes the column\'s list scroll');
});

// ---------- a press in the list, against a small stand-in DOM ----------
function dom() {
  class El {
    constructor(tag = 'div', cls = '', data = {}) {
      this.tag = tag; this.children = []; this.parent = null; this.attrs = {}; this.dataset = {}; this.style = {}; this.classes = new Set(cls.split(/\s+/).filter(Boolean));
      for (const [k, v] of Object.entries(data)) { this.dataset[k] = v; this.attrs[`data-${k.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)}`] = v; }
    }
    get className() { return [...this.classes].join(' '); }
    set className(v) { this.classes = new Set(String(v).split(/\s+/).filter(Boolean)); }
    get classList() { const c = this.classes; return { add: (...x) => x.forEach((y) => c.add(y)), remove: (...x) => x.forEach((y) => c.delete(y)), contains: (x) => c.has(x), toggle: (x, on = !c.has(x)) => { if (on) c.add(x); else c.delete(x); return on; } }; }
    get tabIndex() { return -1; }
    set tabIndex(v) { this.attrs.tabindex = String(v); }
    get clientWidth() { return this.classes.has('bc-wrap') ? 1200 : 0; }
    setAttribute(k, v) { this.attrs[k] = String(v); }
    getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
    removeAttribute(k) { delete this.attrs[k]; }
    hasAttribute(k) { return k in this.attrs; }
    detach() { if (!this.parent) return; this.parent.children = this.parent.children.filter((x) => x !== this); this.parent = null; }
    append(...nodes) { for (const n of nodes) { n.detach(); n.parent = this; this.children.push(n); } }
    moveBefore(node, ref) { node.detach(); node.parent = this; const i = ref ? this.children.indexOf(ref) : -1; this.children.splice(i < 0 ? this.children.length : i, 0, node); }
    remove() { this.detach(); }
    contains(n) { for (let x = n; x; x = x.parent) if (x === this) return true; return false; }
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
    focus() {}
    addEventListener() {}
    getBoundingClientRect() { return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }; }
  }
  return El;
}

function board({ arranged = true } = {}) {
  const El = dom();
  const listeners = {};
  const body = new El('body');
  const doc = { activeElement: null, body, root: null, createElement: (t) => new El(t) };
  const state = { features: ['project-layout'], company: { id: 'p1', layout: arranged ? { todo: [0, 0, 392, 280] } : undefined, day: 1 } };
  const ctx = vm.createContext({
    window: { BoardCanvas: Canvas, addEventListener: (t, fn) => (listeners[t] ||= []).push(fn) }, state, document: doc,
    $: (sel, root = doc.root) => root.querySelector(sel), $$: (sel, root = doc.root) => root.querySelectorAll(sel), CSS: { escape: (s) => s }, Element: El,
    ResizeObserver: class { observe() {} disconnect() {} }, navigator: {}, tr: (s) => s, say() {}, setTimeout: () => 1, clearTimeout() {},
    Company: { put() {}, changed() {}, at: (p) => p, async load() {}, redraw() {} }, api: async () => ({}), toast() {},
  });
  vm.runInContext(view, ctx);
  const homeEl = new El('div', 'cf-home');
  const aside = new El('aside', 'cf-panel cf-todo-card');
  const head = new El('div', 'cf-panel-head', { cfTodoHead: '' });
  const filters = new El('div', 'kit-seg cf-filters');
  const list = new El('div', 'cf-todo-list', { cfTodoList: '' });
  const rows = new El('div', 'cf-rows');
  const row = new El('div', 'cf-row');
  rows.append(row);
  list.append(rows);
  aside.append(head, filters, list);
  homeEl.append(aside);
  const root = new El('div');
  root.append(homeEl);
  doc.root = root;
  ctx.window.BoardView.apply(root, state.company);
  const tile = root.querySelector('.bc-tile');
  if (tile) tile.getBoundingClientRect = () => ({ left: 0, top: 0, right: 392, bottom: 280, width: 392, height: 280 });
  // A mouse press at (x, y) on `target`, then a move 20px to the right.
  const drag = (target, x, y) => {
    homeEl.onpointerdown({ pointerType: 'mouse', button: 0, buttons: 1, target, clientX: x, clientY: y, offsetX: 5, offsetY: 5 });
    for (const fn of listeners.pointermove || []) fn({ pointerType: 'mouse', clientX: x + 20, clientY: y });
    const dragged = body.classes.has('bc-dragging');
    for (const fn of listeners.pointerup || []) fn({ pointerType: 'mouse' });
    return dragged;
  };
  return { drag, head, filters, list, row, tile, body };
}

test('web: a press that moves in the To-do list does not drag the tile, as in a field', () => {
  const b = board();
  assert.equal(b.drag(b.row, 200, 150), false, 'a row');
  assert.equal(b.drag(b.list, 200, 150), false, 'the list\'s own area');
});

test('web: the tile still drags by its head and by its filter tabs', () => {
  const b = board();
  assert.equal(b.drag(b.head, 200, 20), true);
  assert.equal(b.drag(b.filters, 200, 60), true);
});

test('web: the tile still resizes by its edges, over the list too', () => {
  const b = board();
  // The list stands inside the card's padding, so the card's side is part of the tile; a press in its outer 10px is an edge.
  assert.equal(b.drag(b.row, 388, 150), true, 'the right edge over the list');
  assert.equal(b.drag(b.row, 200, 276), true, 'the bottom edge over the list');
});

test('web: on a board never arranged (the flow, no tile yet) a press in the list picks the panel up as before', () => {
  const b = board({ arranged: false });
  assert.equal(b.tile, null, 'the flow has no canvas');
  assert.equal(b.drag(b.row, 200, 150), true);
});
