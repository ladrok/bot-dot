// A card says how fresh its value is on the web page (#1881, public/project-cards.js): one muted line under the body,
// "Updated 3h ago"; when the last refresh failed over the body it keeps, "Couldn't refresh · from 2d ago" in the warn
// tone with why in its title, in place of the faint error line; the whole red error stays for a failed card with no body.
// The age moves on in place, with no redraw, so a focus or a typed word is never lost to it.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { esc } = require('./web-page');

const source = (f) => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');
const PL = JSON.parse(source('../lib/i18n/pl/web.json'));
const NOW = Date.parse('2026-12-06T12:00:00Z');
const HOUR = 3600 * 1000;
const at = (ms) => new Date(NOW - ms).toISOString();

function page({ polish = false } = {}) {
  const elements = [];
  const ctx = vm.createContext({
    state: { features: ['project-cards', 'project-logins'] }, esc, CSS: { escape: (x) => x }, Undo: require('../public/undo.js'), addEventListener() {},
    tr: (t, v) => String(polish ? PL[t] ?? t : t).replace(/\{(\w+)\}/g, (m, k) => v?.[k] ?? m),
    // The page's own ago (app.js), on a fixed clock.
    ago: (iso) => { const s = (NOW - Date.parse(iso)) / 1000; return s < 3600 ? `${Math.floor(s / 60)}m ago` : s < 86400 ? `${Math.floor(s / 3600)}h ago` : `${Math.floor(s / 86400)}d ago`; },
    Date: class extends Date { static now() { return NOW; } },
    Company: { redraw() {}, missing: () => [], pieceLabel: (k) => k },
    chiefFigure: () => '', kitSpark: () => '', kitLevel: (l) => l, $: (sel) => (sel.startsWith('.pc-row') ? {} : null), $$: (sel) => (sel === '[data-pc-at]' ? elements : []),
    document: { hidden: false }, window: {}, api: async () => ({}), toast() {}, setInterval: () => 0,
  });
  vm.runInContext(source('project-cards.js'), ctx);
  return { html: (list) => ctx.window.ProjectCards.html({ phase: 'running', cards: list }), tick: () => ctx.window.ProjectCards.tick(), elements };
}
const ready = (extra) => ({ id: 'k1', ask: 'Sales', title: 'Sales', state: 'ready', answers: [], body: { show: 'number', value: '7' }, readAt: at(3 * HOUR), triedAt: at(3 * HOUR), ...extra });
const stale = (extra) => ready({ state: 'failed', error: 'Took too long; trying again soon', readAt: at(50 * HOUR), triedAt: at(HOUR), ...extra });

test('a ready card says when its value was read, in one muted line under the body', () => {
  const html = page().html([ready()]);
  assert.match(html, new RegExp(`</div><div class="pc-age" data-pc-at="${ready().readAt}">Updated 3h ago</div></div>`));
  assert.doesNotMatch(html, /stale/);
});

test('a card with no readAt, one that asks and a failed card with no body show no age', () => {
  const p = page();
  assert.doesNotMatch(p.html([ready({ readAt: undefined, triedAt: undefined })]), /pc-age/);
  assert.doesNotMatch(p.html([{ id: 'k2', ask: 'Calls', state: 'asking', answers: [], questions: [{ q: 'Which?', choices: ['a'] }], readAt: at(HOUR) }]), /pc-age/);
  const failed = p.html([{ id: 'k3', ask: 'Calls', state: 'failed', error: 'nothing to show', answers: [] }]);
  assert.doesNotMatch(failed, /pc-age/);
  assert.match(failed, /<div class="pc-failed" title="nothing to show">nothing to show<\/div>/, 'the whole error stays for a card with nothing to show');
});

test("a failed refresh over a body says it could not refresh and from when, in the warn tone, with why in the title", () => {
  const html = page().html([stale()]);
  assert.match(html, new RegExp(`<div class="pc-age stale" data-pc-at="${stale().readAt}" data-pc-stale title="Took too long; trying again soon">Couldn&#39;t refresh · from 2d ago</div>`));
  assert.doesNotMatch(html, /pc-failed/, 'it replaces the faint error line');
  assert.match(html, /<div class="pc-card[^"]* failed"/);
  assert.match(html, /<b [^>]*>7<\/b>/, 'the old value is still drawn');
});

test("the error in the title is drawn as text, and a card that needs a login keeps its Add login button", () => {
  const html = page().html([stale({ error: '<img src=x onerror=alert(1)>', needsLogin: 'pve.example.ts.net' })]);
  assert.doesNotMatch(html, /<img/);
  assert.match(html, /title="No login for pve\.example\.ts\.net"/);
  assert.match(html, /data-pc-login>Add login<\/button>/);
});

test('a card refreshed while it shows a body says Updating…, and no age that is moving on', () => {
  const html = page().html([ready({ state: 'building', steps: 1 })]);
  assert.match(html, /<div class="pc-age">Updating…<\/div>/);
  assert.doesNotMatch(html, /data-pc-at/);
  assert.match(html, /pc-icon spin/);
});

test('the age sits above a failed card\'s login button and the place in the line', () => {
  const html = page().html([ready({ queued: 2 })]);
  assert.ok(html.indexOf('pc-age') < html.indexOf('pc-queued'));
  assert.match(html, /Waiting its turn · 2 ahead/);
});

test('the age is in the page\'s language', () => {
  const html = page({ polish: true }).html([stale()]);
  assert.match(html, />Nie udało się zaktualizować · odczyt 2d ago</);
  assert.match(page({ polish: true }).html([ready()]), />Aktualizacja: 3h ago</);
});

test('the age moves on in place at the board\'s tick, with no redraw: fresh, then stale', () => {
  const p = page();
  const fresh = { dataset: { pcAt: at(5 * HOUR) }, textContent: 'Updated 3h ago' };
  const old = { dataset: { pcAt: at(50 * HOUR), pcStale: '' }, textContent: 'x' };
  p.elements.push(fresh, old);
  p.tick();
  assert.equal(fresh.textContent, 'Updated 5h ago');
  assert.equal(old.textContent, "Couldn't refresh · from 2d ago");
});
