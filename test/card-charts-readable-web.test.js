// A card's chart is readable without seeing it (#1888, public/project-cards.js, public/blocks.js): the spark says where it
// goes in words, each bar says its value, the last bar's colour follows the card's tone, the big number keeps its whole
// text for a screen reader and a tooltip, and a card on the canvas that has to hide rows says how many ("+3 more"), which
// the column undoes.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { esc } = require('./web-page');

const source = (f) => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');

// project-cards.js with blocks.js's drawing, on a page that holds the elements `fit` walks: sel → [elements].
function page(found = {}) {
  const created = [];
  const ctx = vm.createContext({
    state: { features: ['project-cards'] }, esc, CSS: { escape: (x) => x }, Undo: require('../public/undo.js'), addEventListener() {},
    tr: (t, v) => String(t).replace(/\{(\w+)\}/g, (m, k) => v?.[k] ?? m), ago: () => 'now', md: (s) => s,
    Company: { redraw() {}, missing: () => [], pieceLabel: (k) => k }, chiefFigure: () => '',
    $: (sel, root) => (root?.parts?.[sel] ?? found[sel]?.[0] ?? null), $$: (sel, root) => root?.parts?.[sel] ?? found[sel] ?? [],
    document: { hidden: false, createElement: () => { const el = { className: '', textContent: '', hidden: false, after() {} }; created.push(el); return el; } },
    window: {}, api: async () => ({}), toast() {}, setInterval: () => 0,
  });
  vm.runInContext(`${source('blocks.js')}\n${source('project-cards.js')}`, ctx);
  return { ctx, P: ctx.window.ProjectCards, created, html: (cards) => ctx.window.ProjectCards.html({ phase: 'running', cards }) };
}
const card = (body, extra) => ({ id: 'k1', ask: 'Sales', title: 'Sales', state: 'ready', answers: [], body, ...extra });

test('web: a spark card says where its line goes: first, last, low and high', () => {
  const html = page().html([card({ show: 'spark', value: '€12,345', points: [3, 1, 9, 5] })]);
  assert.match(html, /<svg class="kit-spark"[^>]* role="img" aria-label="From 3 to 5, low 1, high 9"/);
  assert.doesNotMatch(html.match(/<svg class="kit-spark"[^>]*>/)[0], /aria-hidden/, 'a picture with a name is not hidden');
});

test('web: a spark with no label (the kpi block\'s) stays hidden from a screen reader, its number is shown', () => {
  const { ctx } = page();
  const svg = vm.runInContext('kitSpark([1, 2, 3], "var(--ok)")', ctx);
  assert.match(svg, /aria-hidden="true"/);
  assert.doesNotMatch(svg, /role="img"|aria-label/);
  assert.match(vm.runInContext('kitKpi({ text: "3", points: [1, 2, 3] }, "var(--ok)")', ctx), /<svg class="kit-spark"[^>]*aria-hidden="true"/);
  assert.match(vm.runInContext('kitSpark([1, 2, 3], "var(--ok)", "A line")', ctx), /role="img" aria-label="A line"/);
  assert.equal(vm.runInContext('kitSpark([1], "x", "A line")', ctx), '', 'one point draws nothing');
});

test('web: the spark\'s words are built from the points, a point that is no number left out', () => {
  const html = page().html([card({ show: 'spark', value: '1', points: [2.456, null, 10, 0.5] })]);
  assert.match(html, /aria-label="From 2.46 to 0.5, low 0.5, high 10"/);
});

test('web: each bar says its label and value, and the last bar\'s colour follows the card\'s tone', () => {
  const bars = [{ label: 'Mon', value: 3 }, { label: 'Tue', value: 9 }];
  const html = page().html([card({ show: 'bars', value: '12', bars })]);
  assert.match(html, /<span class="pc-bar"[^>]*aria-label="Mon: 3" title="Mon: 3"/);
  assert.match(html, /<span class="pc-bar last"[^>]*aria-label="Tue: 9" title="Tue: 9"/);
  const last = (tone) => page().html([card({ show: 'bars', value: '12', tone, bars })]).match(/<span class="(pc-bar last[^"]*)"/)[1];
  assert.equal(last('ok'), 'pc-bar last ok');
  assert.equal(last('bad'), 'pc-bar last bad');
  assert.equal(last('muted'), 'pc-bar last', 'any other tone stays neutral');
  assert.equal(last(undefined), 'pc-bar last');
  assert.match(source('style.css'), /\.pc-bar\.last\.ok i \{ background: var\(--ok\); \}/);
  assert.match(source('style.css'), /\.pc-bar\.last\.bad i \{ background: var\(--err\); \}/);
  assert.doesNotMatch(source('style.css'), /\.pc-bar\.last i \{ background: var\(--ok\)/, 'no tone no longer ends on the colour of good news');
});

test('web: the big value keeps its whole text where it is cut short, and the table is named by its card', () => {
  const html = page().html([card({ show: 'table', value: '€12,345', rows: [{ label: 'A', value: '1' }] })]);
  assert.match(html, /<b title="€12,345" aria-label="€12,345">€12,345<\/b>/);
  assert.match(html, /<table class="pc-table" aria-label="Sales">/);
  assert.match(page().html([card({ show: 'number', value: '<7>' })]), /<b title="&lt;7&gt;" aria-label="&lt;7&gt;">/, 'text, never markup');
});

// A card on the canvas: `rows` fit while the card's height holds `holds` of them.
function canvasCard(count, holds) {
  const rows = Array.from({ length: count }, () => ({ style: { display: '' }, parentElement: { closest: () => null, after() {} } }));
  const c = { parts: { '.pc-fit > *': rows }, get scrollHeight() { return rows.filter((r) => r.style.display !== 'none').length + (c.count && !c.count.hidden ? 1 : 0); }, clientHeight: holds };
  return { c, rows, hidden: () => rows.filter((r) => r.style.display === 'none').length };
}

test('web: rows a card on the canvas cannot hold are said: "+N more", counted inside the fit so the line fits too', () => {
  const { c, rows, hidden } = canvasCard(7, 4);
  const p = page({ '.pc-card': [c] });
  const orig = p.ctx.document.createElement;
  p.ctx.document.createElement = () => { const el = orig(); c.count = el; return el; };
  p.ctx.$ = (sel, root) => (sel === '.pc-more-count' ? c.count || null : root?.parts?.[sel] ?? null);
  p.P.fit({});
  assert.equal(hidden(), 4, 'three rows and the "more" line fill the four lines');
  assert.equal(c.count.className, 'pc-more-count');
  assert.equal(c.count.textContent, '+4 more');
  assert.equal(c.count.hidden, false);
  assert.equal(rows[0].style.display, '', 'at least the first row stays');
});

test('web: a card that holds all its rows says nothing, and the column (fit off) shows every row again and hides the line', () => {
  const fits = canvasCard(3, 9);
  const p = page({ '.pc-card': [fits.c] });
  p.ctx.$ = (sel) => (sel === '.pc-more-count' ? fits.c.count || null : null);
  p.P.fit({});
  assert.equal(p.created.length, 0, 'no line made');
  const { c, rows, hidden } = canvasCard(7, 4);
  const q = page({ '.pc-card': [c] });
  const orig = q.ctx.document.createElement;
  q.ctx.document.createElement = () => { const el = orig(); c.count = el; return el; };
  q.ctx.$ = (sel) => (sel === '.pc-more-count' ? c.count || null : null);
  q.P.fit({});
  assert.ok(hidden() > 0);
  q.P.fit({}, false);
  assert.equal(hidden(), 0, 'every row shown again');
  assert.equal(c.count.hidden, true, 'no "more" line in the column');
  assert.ok(rows.every((r) => r.style.display === ''));
});

test('web: the canvas calls the card fit off when it becomes the column, and the line is muted and hidden there', () => {
  assert.match(source('board-canvas-view.js'), /if \(column\) \{[\s\S]*window\.ProjectCards\?\.fit\(canvas, false\);[\s\S]*return;\s*\}/);
  const css = source('style.css');
  assert.match(css, /\.pc-more-count \{[^}]*color: var\(--faint\)/);
  assert.match(css, /\.bc-column \.pc-more-count \{ display: none; \}/);
});
