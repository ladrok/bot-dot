// A card says how often it updates on the web page (#1886, public/project-cards.js): a line of text at the foot of its menu,
// "Updates weekly", never a picker; nothing from a botdot that does not send `every`.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { esc } = require('./web-page');
const { rulesOf } = require('./css-rules');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');
const PL = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'lib', 'i18n', 'pl', 'web.json'), 'utf8'));

function page({ polish = false } = {}) {
  const buttons = [];
  const ctx = vm.createContext({
    state: { features: ['project-cards', 'card-cadence'] }, esc, CSS: { escape: (x) => x }, Undo: require('../public/undo.js'), addEventListener() {},
    tr: (t, v) => String(polish ? PL[t] ?? t : t).replace(/\{(\w+)\}/g, (m, k) => v?.[k] ?? m),
    ago: () => '3h ago', Date,
    Company: { redraw() {}, missing: () => [], pieceLabel: (k) => k },
    chiefFigure: () => '', kitSpark: () => '', kitLevel: (l) => l, $: (sel) => (sel.startsWith('.pc-row') ? {} : null), $$: (sel) => (sel === '[data-pc-menu]' ? buttons : []),
    document: { hidden: false }, window: {}, api: async () => ({}), toast() {}, setInterval: () => 0,
  });
  vm.runInContext(read('project-cards.js'), ctx);
  const cards = (list) => ({ phase: 'running', cards: list });
  // The menu of a card opened as its button does.
  const menuOf = (list, id) => {
    ctx.window.ProjectCards.html(cards(list));
    buttons.length = 0;
    buttons.push({ dataset: { pcMenu: id }, onclick: null });
    ctx.window.ProjectCards.wire({});
    buttons[0].onclick({ stopPropagation() {} });
    return ctx.window.ProjectCards.html(cards(list));
  };
  return { menuOf };
}
const ready = (extra) => ({ id: 'k1', ask: 'Sales', title: 'Sales', state: 'ready', answers: [], body: { show: 'number', value: '7' }, readAt: new Date().toISOString(), ...extra });
const line = (html) => /<div class="pc-every">([^<]*)<\/div>/.exec(html)?.[1];

test("a card's menu says how often it updates, in words", () => {
  for (const [every, text] of [['day', 'Updates daily'], ['week', 'Updates weekly'], ['month', 'Updates monthly'], ['manual', 'Updates only when you refresh it']]) {
    assert.equal(line(page().menuOf([ready({ every })], 'k1')), text, every);
  }
});

test('the line is text with no control: the menu has no picker for it', () => {
  const html = page().menuOf([ready({ every: 'week' })], 'k1');
  assert.doesNotMatch(html, /data-pc-every|<select|<input[^>]*every/);
  assert.match(html, /<button[^>]*data-pc-remove[^>]*>[^]*<\/button>\s*<div class="pc-every">/, 'after the buttons, as the last line');
});

test('a botdot that sends no `every` shows no line, and the words are the account\'s language', () => {
  assert.equal(line(page().menuOf([ready()], 'k1')), undefined);
  const pl = line(page({ polish: true }).menuOf([ready({ every: 'week' })], 'k1'));
  assert.ok(pl && pl !== 'Updates weekly', pl);
});

test('the line is a quiet one: faint, small, under a hairline', () => {
  const rule = rulesOf(read('style.css')).find((r) => r.selector.split(/,\s*/).includes('.pc-menu .pc-every'));
  assert.ok(rule, 'a rule for it');
  assert.equal(rule.decls['font-size']?.value, 'var(--fs-12)');
  assert.equal(rule.decls.color?.value, 'var(--faint)');
});
