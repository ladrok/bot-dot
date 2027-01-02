// The first paint: while the account's data is still loading, the page drew the list of a window without projects (the
// Board, the Chief of Staff selected, Needs you) and an empty main pane, then jumped to the rail and the projects once
// they arrived. Until the first view is chosen and the projects are read, the page shows only the logo with its dot
// pulsing and "Loading…" (boot.js, the class `booting` on #app).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');
const boot = read('boot.js');

test('the page starts covered by the logo and "Loading…", and the layout under it is hidden', () => {
  const html = read('index.html');
  assert.match(html, /<div class="app booting" id="app">/);
  const wait = html.match(/<div class="boot-wait" id="boot-wait"[^]*?<\/div>\s*<\/div>/)?.[0] || '';
  assert.match(wait, /role="status"/);
  assert.match(wait, /class="brand busy"[^>]*>bot<i class="brand-dot"><\/i>/);
  assert.match(wait, /<span id="boot-wait-text" data-t>Loading…<\/span>/);
  const css = read('style.css');
  assert.match(css, /\.app\.booting > \.window \{[^}]*visibility: hidden/);
  assert.match(css, /\.app:not\(\.booting\) > \.boot-wait \{ display: none; \}/);
  assert.match(css, /\.boot-wait \{[^}]*animation: boot-in [^}]*300ms/, 'a fast load shows no flash');
});

// Runs boot.js's start with what it calls stubbed; `company` is what Company.init returns. The cap's timer is kept
// in `cap` instead of being set.
function start({ features, company, place = 'company', failRefresh = false, setup = false }) {
  const classes = new Set(['booting']);
  const seen = [];
  const booting = () => classes.has('booting');
  const app = { classList: { remove: (c) => classes.delete(c), contains: (c) => classes.has(c) } };
  const state = { features };
  let cap = null;
  const ctx = vm.createContext({
    console, setInterval() {}, Promise,
    setTimeout: (fn, ms) => (ms >= 10_000 ? (cap = fn) : setTimeout(fn, ms)),
    document: { readyState: 'complete', hidden: false, addEventListener() {} },
    location: { hash: '', search: '' }, URLSearchParams, addEventListener() {},
    $: (s) => (s === '#app' ? app : { open: false, addEventListener() {} }),
    state,
    loadFigure: async () => {}, loadFeatures: async () => {}, api: async () => ({ done: true, savedTimezone: 'UTC' }),
    I18n: { sync: async () => {} }, showAdminLink() {}, readRoute: () => ({ view: '', known: false }), selectRoute() {},
    refresh: async () => { seen.push(['refresh', booting()]); if (failRefresh) throw new Error('down'); },
    renderStatus() {}, opensSetup: () => setup, isWide: () => true, routeSub: () => undefined, showList() {}, showWhatsNew() {},
    deviceTimezone: () => null, pollLoginRequests() {}, pollBitwarden() {}, followFeed() {}, away: { on: false },
    loginReq: {}, bwUi: {}, Push: { supported: () => false }, AiNotice: { start: async () => true },
    setView: (v) => seen.push(['view', v, booting()]),
    Company: { init: () => (state.features.includes('company') ? company : undefined), place: () => place },
  });
  const done = vm.runInContext(boot.slice(boot.indexOf('// The first paint')), ctx);
  return { done, seen, booting, state, cap: () => cap };
}
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

test('the list drawn by the first refresh and the first view stay covered until the projects are read', async () => {
  let loaded;
  const company = new Promise((r) => { loaded = r; });
  const page = start({ features: ['company'], company });
  await page.done;
  assert.deepEqual(page.seen, [['refresh', true], ['view', 'company', true]]);
  await tick();
  assert.equal(page.booting(), true, 'the projects are not read yet');
  loaded();
  await tick();
  assert.equal(page.booting(), false);
});

test('without projects the page shows once its first view is chosen', async () => {
  const page = start({ features: ['groups'], company: undefined, place: 'bots' });
  await page.done;
  await tick();
  assert.deepEqual(page.seen, [['refresh', true], ['view', 'home', true]]);
  assert.equal(page.booting(), false);
});

test('features learned after the first view (the front door answered first) keep it covered until the projects are read', async () => {
  const page = start({ features: [], company: undefined, place: 'bots' });
  await page.done;
  await tick(300);
  assert.equal(page.booting(), true, 'it cannot know yet whether the page has projects');
  let loaded;
  page.state.features.push('company');
  await tick(300);
  assert.equal(page.booting(), true, 'readAll has not asked for the projects yet');
  page.state.companyRead = new Promise((r) => { loaded = r; }); // readAll's late Company.init()
  await tick(300);
  assert.equal(page.booting(), true);
  loaded();
  await tick();
  assert.equal(page.booting(), false);
});

test('setup opens at once, and nothing holds the page covered past the cap', async () => {
  const setup = start({ features: ['company'], company: new Promise(() => {}), setup: true });
  await setup.done;
  assert.equal(setup.booting(), false, 'setup needs no projects');
  const stuck = start({ features: ['company'], company: new Promise(() => {}) });
  await stuck.done;
  await tick();
  assert.equal(stuck.booting(), true);
  stuck.cap()();
  assert.equal(stuck.booting(), false);
});

test('a start that fails still uncovers the page: its standing line can say botdot is away', async () => {
  const page = start({ features: ['company'], company: Promise.resolve(), failRefresh: true });
  await page.done.catch(() => {});
  assert.equal(page.booting(), false);
});

test('"Can\'t reach botdot" takes the place of "Loading…" while the page is covered', () => {
  const app = read('app.js');
  const draw = app.slice(app.indexOf('function drawAway()'), app.indexOf('const signedOut ='));
  assert.match(draw, /\$\('#boot-wait-text'\)/);
  assert.match(draw, /tr\("Can't reach botdot"\)/);
  assert.match(draw, /tr\('Loading…'\)/);
});
