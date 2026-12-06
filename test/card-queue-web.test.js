// A card waiting in the build queue says so on the web page (#1880, public/project-cards.js): an answered card that is
// not built yet shows a quiet line, "Starts next" or "Waiting its turn · {n} ahead", not the dots of the Chief still
// thinking of questions; a ready or failed card in the line says it under its body and cannot be refreshed again.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { esc } = require('./web-page');

const source = (f) => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');
const PL = JSON.parse(source('../lib/i18n/pl/web.json'));

function cards(list, { polish = false, menu = null } = {}) {
  // The menu of a card opens as the owner opens it: its button's click, then the row is drawn again.
  const buttons = [];
  const ctx = vm.createContext({
    state: { features: ['project-cards'] }, esc, CSS: { escape: (x) => x }, Undo: require('../public/undo.js'), addEventListener() {},
    tr: (t, v) => String(polish ? PL[t] ?? t : t).replace(/\{(\w+)\}/g, (m, k) => v?.[k] ?? m),
    Company: { redraw() {}, missing: () => [], pieceLabel: (k) => k },
    chiefFigure: () => '', kitSpark: () => '', kitLevel: (l) => l, $: (sel) => (sel.startsWith('.pc-row') ? {} : null), $$: (sel) => (sel === '[data-pc-menu]' ? buttons : []), document: {}, window: {}, api: async () => ({}), toast() {}, setInterval() {},
  });
  vm.runInContext(source('project-cards.js'), ctx);
  const project = { phase: 'running', cards: list };
  if (menu) {
    buttons.push({ dataset: { pcMenu: menu } });
    ctx.window.ProjectCards.html(project);
    ctx.window.ProjectCards.wire({});
    buttons[0].onclick({ stopPropagation() {} });
  }
  return ctx.window.ProjectCards.html(project);
}
const asking = (extra) => ({ id: 'k1', ask: 'Open bugs', title: 'Bugs', state: 'asking', questions: [{ q: 'Which?', choices: ['a'] }], answers: [{ q: 'Which?', a: 'a' }], ...extra });
const ready = (extra) => ({ id: 'k2', ask: 'Sales', title: 'Sales', state: 'ready', answers: [], body: { show: 'number', value: '7' }, ...extra });
const refreshButton = (html, id) => html.match(new RegExp(`<button[^>]*data-pc-refresh="${id}"[^>]*>`))[0];

test('an answered card in the line says where it stands, in place of the dots', () => {
  const next = cards([asking({ queued: 0 })]);
  assert.match(next, /<div class="pc-queued">Starts next<\/div>/);
  assert.doesNotMatch(next, /pc-wait/);
  const behind = cards([asking({ queued: 3 })]);
  assert.match(behind, /<div class="pc-queued">Waiting its turn · 3 ahead<\/div>/);
  assert.doesNotMatch(behind, /pc-wait/);
});

test('the dots stay, labelled, only while the Chief thinks of the questions', () => {
  const thinking = cards([{ id: 'k1', ask: 'Open bugs', state: 'asking', answers: [] }]);
  assert.match(thinking, /<div class="pc-wait" role="img" aria-label="Thinking of questions…"><i><\/i><i><\/i><i><\/i><\/div>/);
  assert.doesNotMatch(thinking, /pc-queued/);
  const noLine = cards([asking({})]);
  assert.match(noLine, /pc-wait/, 'an older botdot sends no place: the dots as before');
  assert.doesNotMatch(noLine, /pc-queued/);
});

test('a ready or a failed card in the line says so under its body and its Refresh is off, as while it builds', () => {
  const html = cards([ready({ queued: 1 }), { ...ready({ queued: 0, state: 'failed', error: 'Stopped' }), id: 'k3' }, { ...ready(), id: 'k4' }]);
  assert.equal((html.match(/<div class="pc-queued">/g) || []).length, 2);
  assert.match(html, /Waiting its turn · 1 ahead/);
  assert.match(html, /Starts next/);
  assert.match(refreshButton(html, 'k2'), /disabled/);
  assert.match(refreshButton(html, 'k3'), /disabled/);
  assert.doesNotMatch(refreshButton(html, 'k4'), /disabled/, 'a card in no line can be refreshed');
});

test('the line is said in the interface language', () => {
  assert.match(cards([asking({ queued: 2 })], { polish: true }), new RegExp(`pc-queued">${PL['Waiting its turn · {n} ahead'].replace('{n}', '2')}<`));
});

test("the menu's Refresh is off for a card in the line or building, as the button beside it, and on for a card in none", () => {
  const menuRefresh = (card) => { const html = cards([card], { menu: card.id }); return html.match(/<button[^>]*role="menuitem" data-pc-refresh="[^"]*"[^>]*>/)[0]; };
  assert.match(menuRefresh(ready({ queued: 2 })), /disabled/);
  assert.match(menuRefresh(ready({ state: 'building' })), /disabled/);
  assert.doesNotMatch(menuRefresh(ready()), /disabled/);
});
