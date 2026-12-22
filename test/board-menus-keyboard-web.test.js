// The menus of the project board take the keyboard (#1888): a card's More menu, the To-do's Who and When pickers and a
// goal's Show-as menu. Each takes the focus when it opens, moves it with the arrows, closes on Escape, an outside click
// or Tab and gives the focus back to the button that opened it; each card's buttons say which card they belong to.
// public/board-menu.js is the one place that listens for them, public/project-cards.js and company-home.js own the menus.
// They run here against stand-in elements and a stand-in document that records its listeners (nothing is left running).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { esc } = require('./web-page');
const Undo = require('../public/undo.js');

const source = (f) => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');

// A document that keeps its listeners: dispatching walks them (capture first), as a browser does.
function browser() {
  const listeners = [];
  const doc = {
    hidden: false, activeElement: null,
    addEventListener(type, fn, opt) { listeners.push({ type, fn, capture: opt === true || !!opt?.capture }); },
  };
  const el = (name, props = {}) => ({ name, dataset: {}, disabled: false, listeners: {}, addEventListener(t, fn) { this.listeners[t] = fn; }, focus() { doc.activeElement = this; }, closest: () => null, ...props });
  const fire = (type, event) => {
    const e = { type, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, ...event };
    for (const l of [...listeners.filter((x) => x.type === type && x.capture), ...listeners.filter((x) => x.type === type && !x.capture)]) l.fn(e);
    return e;
  };
  return { doc, listeners, el, fire, count: (type) => listeners.filter((l) => l.type === type).length };
}

// ---------- the helper ----------

function helper() {
  const b = browser();
  const ctx = vm.createContext({ document: b.doc, window: {} });
  vm.runInContext(source('board-menu.js'), ctx);
  return { ...b, M: ctx.window.BoardMenu };
}
// An owner of a menu that is open until it is closed: what it was asked, in order.
const owner = (open = true) => {
  const o = { open, asked: [], isOpen: () => o.open, contains: (t) => !!t?.inMenu, close(how) { o.asked.push({ ...how }); o.open = false; } };
  return o;
};
const menuOf = (b, n = 3, disabled = []) => {
  const items = Array.from({ length: n }, (_, i) => b.el(`item${i}`, { disabled: disabled.includes(i) }));
  return { items, menu: { querySelectorAll: () => items.filter((x) => !x.disabled) } };
};

test('web: a menu opens on its first enabled item, and the arrows, Home and End move through them', () => {
  const b = helper();
  const { items, menu } = menuOf(b, 4, [0]);
  assert.match(source('board-menu.js'), /\[role="menuitem"\]:not\(:disabled\)/, 'a disabled item is skipped');
  assert.equal(b.M.focusFirst(menu), true);
  assert.equal(b.doc.activeElement, items[1]);
  const press = (key) => { const e = { key, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } }; b.M.keys(e, menu, owner()); return e; };
  assert.equal(press('ArrowDown').defaultPrevented, true);
  assert.equal(b.doc.activeElement, items[2]);
  press('ArrowDown'); press('ArrowDown');
  assert.equal(b.doc.activeElement, items[1], 'down from the last goes round to the first enabled');
  press('ArrowUp');
  assert.equal(b.doc.activeElement, items[3], 'up from the first goes round to the last');
  press('Home');
  assert.equal(b.doc.activeElement, items[1]);
  press('End');
  assert.equal(b.doc.activeElement, items[3]);
  assert.equal(b.M.focusFirst({ querySelectorAll: () => [] }), false, 'no item, no focus moved');
});

test('web: Tab leaves a menu: it closes and the focus goes back to its button, the key still moves on from there', () => {
  const b = helper();
  const { menu } = menuOf(b);
  const o = owner();
  const e = { key: 'Tab', defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
  b.M.keys(e, menu, o);
  assert.deepEqual(o.asked, [{ focus: true }]);
  assert.equal(e.defaultPrevented, false, 'Tab goes on to the next stop after the button');
  const other = { key: 'a', preventDefault() { assert.fail('a letter is nobody\'s'); } };
  assert.equal(b.M.keys(other, menu, o), false);
});

test('web: one Escape listener and one outside-click listener serve every menu, however many are drawn again', () => {
  const b = helper();
  const [a, c, d] = [owner(), owner(), owner(false)];
  for (const o of [a, c, d]) b.M.register(o);
  for (let i = 0; i < 5; i++) b.M.register(owner(false));
  assert.equal(b.count('keydown'), 1);
  assert.equal(b.count('click'), 1);
  const e = b.fire('keydown', { key: 'Escape' });
  assert.deepEqual(a.asked, [{ focus: true }], 'Escape closes the open menu and gives the focus back');
  assert.deepEqual(c.asked, [{ focus: true }]);
  assert.deepEqual(d.asked, [], 'a closed one is not asked');
  assert.equal(e.defaultPrevented, true, 'the page\'s own Esc (the Chief) does not also fire');
});

test('web: Escape with no menu open is the page\'s own, and a click inside a menu or on its button closes nothing', () => {
  const b = helper();
  const o = owner();
  b.M.register(o);
  b.fire('click', { target: { inMenu: true } });
  assert.deepEqual(o.asked, []);
  b.fire('keydown', { key: 'a' });
  assert.deepEqual(o.asked, []);
  b.fire('click', { target: {} });
  assert.deepEqual(o.asked, [{ focus: false }], 'a click outside closes it and leaves the focus where the click put it');
  const quiet = b.fire('keydown', { key: 'Escape' });
  assert.equal(quiet.defaultPrevented, false, 'nothing open: Escape is left alone');
});

test('web: a click that sends a form closes an open menu only after the form is sent', () => {
  const later = [];
  const b = browser();
  const ctx = vm.createContext({ document: b.doc, window: {}, setTimeout: (fn) => later.push(fn) });
  vm.runInContext(source('board-menu.js'), ctx);
  const o = owner();
  ctx.window.BoardMenu.register(o);
  // Enter in the To-do's field clicks its Add button: a board drawn again during that click takes the form away unsent.
  const button = (type) => { const el = { type, form: {}, closest: () => el }; return el; };
  b.fire('click', { target: button('submit') });
  assert.deepEqual(o.asked, [], 'not during the click');
  later.shift()();
  assert.deepEqual(o.asked, [{ focus: false }]);
  // The To-do's form puts its menu away as it is sent, drawing nothing: closing it is still what takes it off the page.
  o.open = true;
  b.fire('click', { target: button('submit') });
  o.open = false;
  later.shift()();
  assert.equal(o.asked.length, 2);
  b.fire('click', { target: button('submit') });
  assert.equal(later.length, 0, 'nothing open, nothing to close');
  o.open = true;
  b.fire('click', { target: button('button') });
  assert.equal(later.length, 0, 'any other button closes it at once');
  assert.equal(o.asked.length, 3);
});

// ---------- the card ----------

function cards({ features = ['project-cards'], cardList } = {}) {
  const b = browser();
  const log = { redraw: 0, api: [], toast: [] };
  const timers = [];
  const found = { fn: () => [] };
  const ctx = vm.createContext({
    state: { features }, esc, CSS: { escape: (x) => x }, addEventListener() {}, tr: (t, v) => String(t).replace(/\{(\w+)\}/g, (m, k) => v?.[k] ?? m),
    Undo: { holds: () => Undo.holds({ timers: { set: (fn) => timers.push(fn), clear() {} } }) },
    ago: () => 'now', md: (s) => s, chiefFigure: () => '', kitSpark: () => '', kitLevel: (l) => l, kitNum: String,
    Company: { redraw() { log.redraw++; }, missing: () => [], pieceLabel: (k) => k, at: (p) => p, changed() {}, openSettings() {} },
    $: (sel) => found.fn(sel)[0] ?? null, $$: (sel) => found.fn(sel),
    document: Object.assign(b.doc, { querySelector: (sel) => found.fn(sel)[0] ?? null }), window: {}, api: async (p, o) => { log.api.push([p, o?.method]); return {}; }, toast: (m) => log.toast.push(m), setInterval: () => 0,
  });
  vm.runInContext(source('board-menu.js'), ctx);
  vm.runInContext(source('project-cards.js'), ctx);
  const P = ctx.window.ProjectCards;
  const list = cardList || [
    { id: 'k1', ask: 'Sales', title: 'Sales', state: 'ready', answers: [], body: { show: 'number', value: '7' } },
    { id: 'k2', ask: 'Bugs', title: 'Bugs', state: 'ready', answers: [], body: { show: 'number', value: '2' } },
  ];
  const project = { phase: 'running', cards: list };
  const draw = () => P.html(project);
  // The elements the page would hold after drawing: the card's buttons by data attribute, the menu's items.
  const trigger = (id) => b.el(`more-${id}`, { dataset: { pcMenu: id } });
  return { ...b, ctx, P, log, timers, found, project, draw, trigger, list };
}

test('web: a card\'s buttons name the card, and More says it opens a menu', () => {
  const t = cards();
  const html = t.draw();
  assert.match(html, /data-pc-refresh="k1" aria-label="Refresh Sales"/);
  assert.match(html, /data-pc-menu="k1" aria-label="More for Sales" aria-haspopup="menu" aria-expanded="false"/);
  assert.match(html, /data-pc-menu="k2" aria-label="More for Bugs"/);
  assert.doesNotMatch(html, /aria-label="(Refresh|More)"/, 'no two buttons of a row of cards are named alike');
  assert.doesNotMatch(html, /aria-controls/, 'nothing to control while closed');
  const untitled = cards({ cardList: [{ id: 'k3', ask: 'How many?', state: 'ready', answers: [], body: { show: 'number', value: '1' } }] }).draw();
  assert.match(untitled, /aria-label="Refresh How many\?"/, 'a card with no title yet is named by its ask');
});

test('web: an open card menu has an id its button controls', () => {
  const t = cards();
  const m = t.found;
  const more = t.trigger('k1');
  m.fn = (sel) => (sel.includes('[data-pc-menu]') && !sel.includes('"') ? [more] : sel.includes('.pc-row') ? [{}] : []);
  t.P.wire({});
  more.onclick({ stopPropagation() {} });
  const html = t.draw();
  assert.match(html, /aria-expanded="true" aria-controls="pc-menu-k1"/);
  assert.match(html, /<div class="pc-menu" id="pc-menu-k1" role="menu">/);
});

// Wires a drawn row whose card k1's More button is `more`, the way company-home.js does after each draw.
function wired(t, extra = {}) {
  const more = t.trigger('k1');
  const sel = { more: [more], ...extra };
  t.found.fn = (s) => {
    if (s === '.pc-row, [data-pc-new], [data-pc-card], [data-pc-asking], #pc-ask') return [{}];
    if (s === '[data-pc-menu]') return sel.more;
    if (s === '[data-pc-menu="k1"]') return [more];
    if (s === '[data-pc-menu="k2"]') return sel.more2 || [];
    if (s === '.pc-menu' || s === '[data-pc-card="k1"] .pc-menu') return sel.menu || [];
    if (s === '[data-pc-refresh]') return sel.refresh || [];
    if (s === '[data-pc-remove]') return sel.remove || [];
    if (s === '[data-pc-change]') return sel.change || [];
    if (s === '[data-pc-new]') return sel.add || [];
    if (s === '[data-pc-close]') return sel.close || [];
    if (s === '#pc-ask') return sel.ask || [];
    if (s === '#pc-ask input') return sel.askInput || [];
    if (s.startsWith('[data-pc-undo=')) return sel.undo || [];
    return [];
  };
  t.P.wire({});
  return { more, sel };
}

test('web: More opens the menu on its first enabled item, and Escape closes it and returns to More', () => {
  const t = cards();
  const item = t.el('Change', { dataset: { pcChange: 'k1' } });
  const menu = { querySelectorAll: () => [item] };
  const { more } = wired(t, { menu: [menu] });
  more.onclick({ stopPropagation() {} });
  assert.match(t.draw(), /class="pc-menu"/, 'open');
  assert.equal(t.doc.activeElement, item, 'the first item has the focus');
  const redraws = t.log.redraw;
  const e = t.fire('keydown', { key: 'Escape' });
  assert.equal(e.defaultPrevented, true);
  assert.doesNotMatch(t.draw(), /class="pc-menu"/, 'closed');
  assert.equal(t.log.redraw, redraws + 1);
  assert.equal(t.doc.activeElement, more, 'the focus is back on the card\'s More button, found again by its card id');
});

test('web: a click outside closes the card menu, one listener for all, and drawing the row again adds none', () => {
  const t = cards();
  const { more } = wired(t, { menu: [{ querySelectorAll: () => [] }] });
  more.onclick({ stopPropagation() {} });
  const clicks = t.count('click');
  for (let i = 0; i < 4; i++) wired(t, { menu: [{ querySelectorAll: () => [] }] });
  assert.equal(t.count('click'), clicks, 'a wire adds no document listener (it used to add a one-shot one each time)');
  assert.doesNotMatch(source('project-cards.js'), /\{ once: true \}/);
  t.fire('click', { target: { closest: (s) => (s.includes('.pc-menu') ? { inMenu: true } : null) } });
  assert.match(t.draw(), /class="pc-menu"/, 'a click in the menu keeps it');
  t.fire('click', { target: { closest: () => null } });
  assert.doesNotMatch(t.draw(), /class="pc-menu"/);
});

test('web: More pressed again closes the menu and the focus stays on it', () => {
  const t = cards();
  const { more } = wired(t, { menu: [{ querySelectorAll: () => [] }] });
  more.onclick({ stopPropagation() {} });
  more.onclick({ stopPropagation() {} });
  assert.doesNotMatch(t.draw(), /class="pc-menu"/);
  assert.equal(t.doc.activeElement, more);
});

test('web: Refresh from the menu closes it, puts the focus on More and asks for the refresh', () => {
  const t = cards();
  const item = t.el('Refresh', { dataset: { pcRefresh: 'k1' }, closest: () => ({ remove() {} }) });
  const { more } = wired(t, { menu: [{ querySelectorAll: () => [item] }], refresh: [item] });
  more.onclick({ stopPropagation() {} });
  t.found.fn = ((was) => (s) => (s === '[data-pc-refresh]' ? [item] : was(s)))(t.found.fn);
  t.P.wire({});
  item.onclick({ stopPropagation() {} });
  assert.doesNotMatch(t.draw(), /class="pc-menu"/);
  assert.equal(t.doc.activeElement, more);
  assert.deepEqual(t.log.api.at(-1), ['/company/cards/k1/refresh', 'POST']);
  assert.equal(item.disabled, true, 'a second press sends nothing');
});

test('web: closing the ask (Close or Escape) returns the focus to the card\'s More, or to New card for a new ask', () => {
  const t = cards();
  const add = t.el('New card');
  const closeBtn = t.el('Close');
  const ask = { ask: {}, dataset: {}, onsubmit: null };
  const change = t.el('Change', { dataset: { pcChange: 'k1' } });
  const { more } = wired(t, { add: [add], close: [closeBtn], ask: [ask], change: [change] });
  add.listeners.click();
  closeBtn.listeners.click();
  assert.equal(t.doc.activeElement, add, 'a new ask closed: New card has the focus');
  t.doc.activeElement = null;
  change.onclick({ stopPropagation() {} });
  ask.ask.onkeydown({ key: 'Escape' });
  assert.equal(t.doc.activeElement, more, 'Escape in the ask of a card\'s Change: its More button');
  t.doc.activeElement = null;
  change.onclick({ stopPropagation() {} });
  closeBtn.listeners.click();
  assert.equal(t.doc.activeElement, more, 'Close too');
});

const later = () => new Promise((done) => setImmediate(done));

test('web: after Remove the focus is on Undo while it stands, then on the next card\'s More, or New card when none is left', async () => {
  const t = cards();
  const remove = t.el('Remove', { dataset: { pcRemove: 'k1' } });
  const undo = t.el('Undo');
  const more2 = t.trigger('k2');
  const add = t.el('New card');
  wired(t, { remove: [remove], undo: [undo], more2: [more2], add: [add] });
  t.draw();
  remove.onclick({ stopPropagation() {} });
  assert.equal(t.doc.activeElement, undo, 'the line that says Removed has Undo to press');
  t.timers[0]();
  await later();
  assert.deepEqual(t.log.api.at(-1), ['/company/cards/k1', 'DELETE']);
  assert.equal(t.doc.activeElement, more2, 'the hold is over: the next card\'s More');

  const last = cards({ cardList: [{ id: 'k1', ask: 'Sales', title: 'Sales', state: 'ready', answers: [], body: { show: 'number', value: '7' } }] });
  const [remove1, undo1, add1] = [last.el('Remove', { dataset: { pcRemove: 'k1' } }), last.el('Undo'), last.el('New card')];
  wired(last, { remove: [remove1], undo: [undo1], add: [add1] });
  last.draw();
  remove1.onclick({ stopPropagation() {} });
  last.timers[0]();
  await later();
  assert.equal(last.doc.activeElement, add1, 'no card left: New card');
});

test('web: the focus is not taken from where the owner went while Undo stood', async () => {
  const t = cards();
  const remove = t.el('Remove', { dataset: { pcRemove: 'k1' } });
  const undo = t.el('Undo');
  const more2 = t.trigger('k2');
  wired(t, { remove: [remove], undo: [undo], more2: [more2] });
  t.draw();
  remove.onclick({ stopPropagation() {} });
  const elsewhere = t.el('Elsewhere');
  elsewhere.focus();
  t.timers[0]();
  await later();
  assert.equal(t.doc.activeElement, elsewhere);
});

// ---------- the To-do's pickers and the goal's menu (company-home.js) ----------

const home = source('company-home.js');

test('web: the Who button says it opens a menu, the When button that it opens a popover, and both say whether it is open', () => {
  assert.match(home, /data-cf-who aria-haspopup="menu" aria-expanded="\$\{menu === 'who'\}"/);
  assert.match(home, /data-cf-when aria-haspopup="dialog" aria-expanded="\$\{menu === 'when'\}"/);
  assert.match(home, /<div class="cf-menu" id="cf-who-menu" role="menu">/, 'the Add row\'s Who menu has an id its button controls');
  assert.match(home, /<div class="cf-menu cf-when-menu"\$\{edit \? '' : ` id="cf-when-menu" role="group" aria-label="\$\{tr\('Due'\)\}"`\}>/, 'the Add row\'s When popover is a group with a name, not a menu');
});

test('web: opening Who focuses its first item and When its date field; Escape and an outside click close them and return to the button', () => {
  assert.match(home, /BoardMenu\?\.focusFirst\(\$\('#cf-who-menu'\)\)/);
  assert.match(home, /\$\('#cf-when-menu \[data-cf-due\]'\)\?\.focus\(\)/);
  assert.match(home, /BoardMenu\?\.register\(\{[^}]*isOpen: \(\) => menu !== null/s, 'the Add row\'s pickers are one owner');
  assert.match(home, /\$\(was === 'who' \? '\[data-cf-who\]' : '\[data-cf-when\]'\)\?\.focus\(\)/);
  assert.match(home, /\$\('#cf-who-menu', root\);\n\s+if \(whoEl && pickersOwner\) whoEl\.onkeydown = /, 'the arrow keys of the Who menu');
});

test('web: the goal\'s Show-as menu is the same owner kind: its own Escape and click listeners are gone', () => {
  assert.match(home, /data-cf-show="\$\{esc\(o\.id\)\}" aria-label="\$\{tr\('More'\)\}" aria-haspopup="menu" aria-expanded="\$\{menuFor === o\.id\}"/);
  assert.match(home, /BoardMenu\?\.register\(\{[^}]*isOpen: \(\) => menuFor !== null/s);
  assert.doesNotMatch(home, /document\.addEventListener\('keydown', \(e\) => \{ if \(e\.key === 'Escape'\) closeMenu\(\)/);
  assert.doesNotMatch(home, /document\.addEventListener\('click', \(e\) => \{ if \(menuFor/);
});

test('web: the helper loads before the menus that register with it', () => {
  const html = source('index.html');
  assert.ok(html.indexOf('/board-menu.js') > 0);
  assert.ok(html.indexOf('/board-menu.js') < html.indexOf('/project-cards.js'));
  assert.ok(html.indexOf('/board-menu.js') < html.indexOf('/company-home.js'));
});
