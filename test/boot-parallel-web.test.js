// #1103: the web page asks for what its first view needs side by side, and draws the list before the slow parts:
// /status (which can wait on docker), /setup and /settings are asked for at once, before the features and the
// language; the first refresh uses that /settings answer; the chats do not wait for /skills.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');
const boot = read('boot.js');
const app = read('app.js');

test('boot asks for /status, /setup and /settings before it waits for anything', () => {
  const start = boot.slice(boot.indexOf('(async () => {'));
  const firstAwait = start.indexOf('await ');
  for (const asked of ["api('/status')", "api('/setup')", "api('/settings')"]) {
    const at = start.indexOf(asked);
    assert.ok(at > 0 && at < firstAwait, `${asked} is asked before the first await`);
  }
  assert.match(start, /I18n\.sync\(api, state\.features, settingsRead/);
});

test("the first refresh uses boot's /settings and does not wait for /skills", () => {
  const readAll = app.slice(app.indexOf('async function readAll()'), app.indexOf('function render()'));
  assert.match(readAll, /takeBootSettings\(\) \|\| api\('\/settings'\)/);
  assert.doesNotMatch(readAll, /await skillLib/);
  assert.match(readAll, /skillLib\.then\(\(\) => \{ if \(latest\(\) && state\.skillLib\) render\(\); \}\)/);
});

test('the language is read from the /settings answer it is given, without asking again', async () => {
  const asked = [];
  const ctx = vm.createContext({ document: { documentElement: {}, querySelectorAll: () => [] }, localStorage: { getItem: () => null, setItem() {} }, sessionStorage: { getItem: () => null, setItem() {} }, location: { reload() { asked.push('reload'); } } });
  vm.runInContext(`${read('i18n.js')}\nthis.I18n = I18n;`, ctx);
  const api = async (p) => { asked.push(p); return { strings: {} }; };
  await ctx.I18n.sync(api, ['language'], Promise.resolve({ settings: { language: 'en' } }));
  assert.deepEqual(asked, []);
  await ctx.I18n.sync(api, ['language'], Promise.resolve({ settings: { language: 'pl' } }));
  assert.deepEqual(asked, ['/i18n/pl', 'reload']);
});

test('a first English visit gets the languages and phrases without reloading, and still follows a language change', async () => {
  const store = new Map(), session = new Map();
  let reloads = 0;
  const start = () => {
    const ctx = vm.createContext({
      document: { documentElement: {}, querySelectorAll: () => [] },
      localStorage: { getItem: k => store.get(k), setItem: (k, v) => store.set(k, v) },
      sessionStorage: { getItem: k => session.get(k), setItem: (k, v) => session.set(k, v) },
      location: { reload() { reloads++; } },
      catalog: require('../lib/ui-catalog.json'),
    });
    vm.runInContext(`${read('i18n.js')}
      ${read('answer-view.js')}
      const view = AnswerView.of(catalog);
      ${app.slice(app.indexOf('const CJK_CHARS'), app.indexOf('const namedBots'))}
      ${read('vault.js').split('// ---------- vault item types')[0]}
      Object.assign(this, { I18n, tr, view, botNameLinks, looksLikeSecret });`, ctx);
    return ctx;
  };
  const languages = [{ code: 'en', name: 'English' }, { code: 'pl', name: 'Polski' }];
  const api = async () => ({ languages, phrases: require('../lib/i18n/phrases').forApps(), strings: { Setup: 'Konfiguracja' } });
  const sync = (page, language) => page.I18n.sync(api, ['language', 'languages'], { settings: { language } });
  const page = start();
  const links = () => page.botNameLinks('Alfredowi', [{ id: 'a', name: 'Alfred' }]);
  const kpi = { type: 'kpi', label: 'Visits', value: '10', source: 'brak' };
  const figure = () => page.view.validate(JSON.stringify({ alt: 'Visits', root: kpi })).root;
  assert.equal(links().length, 0);
  assert.equal(figure().source, 'brak');
  await sync(page, 'en');
  assert.equal(reloads, 0);
  assert.equal(page.tr('Setup'), 'Setup');
  assert.equal(page.I18n.languages[1].code, 'pl');
  assert.equal(page.looksLikeSecret('hasło: test123'), true);
  assert.equal(links()[0].id, 'a');
  assert.equal(figure().noSource, true);
  const next = start();
  assert.equal(next.I18n.languages[1].code, 'pl', 'kept on reload');
  await sync(next, 'en');
  assert.equal(reloads, 0);
  await sync(next, 'pl');
  assert.equal(reloads, 1);
  const polish = start();
  assert.equal(polish.tr('Setup'), 'Konfiguracja');
  await sync(polish, 'pl');
  assert.equal(reloads, 1, 'no reload loop');
  await sync(polish, 'en');
  assert.equal(reloads, 2);
  assert.equal(start().tr('Setup'), 'Setup');
});

// The Linux app's first entry after its sign-in showed no projects until the page loaded again: features that are
// learned after the start (none at the start, or only the front door's) load the projects and draw the rail then.
test("the front door's own /version is no answer for the account, and features learned late draw the projects", async () => {
  const replies = read('replies.js');
  const line = replies.split('\n').find((l) => l.startsWith('const loadFeatures'));
  const ctx = vm.createContext({ state: { features: [] }, fresh: { seen() {} }, answer: null });
  vm.runInContext(`const api = async () => answer;\n${line}\nthis.loadFeatures = loadFeatures;`, ctx);
  ctx.answer = { app: 'bot-dot', frontDoor: true, features: ['accounts', 'passkeys'] };
  await ctx.loadFeatures();
  assert.deepEqual([...ctx.state.features], [], 'still unknown: asked again');
  ctx.answer = { features: ['company', 'projects-many'] };
  await ctx.loadFeatures();
  assert.deepEqual([...ctx.state.features], ['company', 'projects-many']);

  const readAll = app.slice(app.indexOf('async function readAll()'), app.indexOf('function render()'));
  assert.match(readAll, /if \(!state\.features\.length\) loadFeatures\(\)\.then\(\(\) => \{ if \(state\.features\.length && typeof Company !== 'undefined'\) state\.companyRead = Company\.init\(\) \|\| state\.companyRead; syncRead\(\); \}\);/);
});

test('a fast server cannot start drawing while the browser is still loading view scripts', async () => {
  const events = [];
  let ready;
  const context = vm.createContext({
    document: { readyState: 'loading', addEventListener(name, fn) { if (name === 'DOMContentLoaded') ready = fn; } },
    loadFigure() {}, loadFeatures() {}, state: {}, api: async path => { events.push(path); return {}; },
    I18n: { sync: () => events.push('ready') },
  });
  const start = boot.slice(boot.indexOf('(async () => {'), boot.indexOf("// A document's own tab"));
  const done = vm.runInContext(start + '})();', context);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(events, ['/status', '/setup', '/settings']);
  ready();
  await done;
  assert.equal(events.at(-1), 'ready');
});
