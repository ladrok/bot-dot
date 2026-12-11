// The page helper's side of an app card (ADR 353): botdot.load(), botdot.save(data) and botdot.onData(fn) of the kit
// (bot-skills/skills/pages/site-kit/kit/botdot-kit.js), run as a page in a frame runs it, with the host's messages.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const KIT = fs.readFileSync(path.join(__dirname, '..', 'bot-skills', 'skills', 'pages', 'site-kit', 'kit', 'botdot-kit.js'), 'utf8');

// A page in a frame: `host` collects what it posts to its parent; hand(msg) is the host's message to the page.
function page({ framed = true, height = 300, userAgent } = {}) {
  const host = [];
  const listeners = { window: {}, document: {} };
  const classes = new Set();
  const win = {
    addEventListener: (t, f) => (listeners.window[t] ||= []).push(f),
    ResizeObserver: class { constructor(fn) { win.resized = fn; } observe() {} },
  };
  win.postMessage = (m) => host.push(JSON.parse(JSON.stringify(m))); // a top window posts to itself, where the app's own script listens
  win.parent = framed ? { postMessage: (m) => host.push(JSON.parse(JSON.stringify(m))) } : win;
  win.window = win;
  const doc = {
    addEventListener: (t, f) => (listeners.document[t] ||= []).push(f),
    documentElement: { classList: { add: (c) => classes.add(c) }, getBoundingClientRect: () => ({ height }) },
    body: {},
  };
  const ctx = vm.createContext({ ...(userAgent ? { navigator: { userAgent } } : {}), TextEncoder, window: win, document: doc, parent: win.parent, fetch: async () => ({ ok: false }), setTimeout, console: { error() {} }, ResizeObserver: win.ResizeObserver, Math, JSON, Promise });
  vm.runInContext(KIT, ctx);
  return {
    botdot: win.botdot, host, classes,
    hand: (msg) => (listeners.window.message || []).forEach((f) => f({ data: msg })),
    ready: () => (listeners.document.DOMContentLoaded || []).forEach((f) => f()),
    setHeight: (h) => { height = h; win.resized?.(); },
  };
}

test('load() is what the app hands over on load, and null when nothing was saved or no app answers', async () => {
  const p = page();
  const loaded = p.botdot.load();
  p.hand({ botdot: 'data', data: { items: ['milk'] } });
  assert.deepEqual(await loaded, { items: ['milk'] });
  assert.deepEqual(await p.botdot.load(), { items: ['milk'] }, 'asked again: the same');
  const none = page();
  none.hand({ botdot: 'data', data: null });
  assert.equal(await none.botdot.load(), null);
  const alone = page({ framed: false });
  assert.equal(await alone.botdot.load(), null, 'opened alone it does not wait: nothing is saved');
});

test('save(data) posts the one message the app takes, and what the page saved is what load() says next', async () => {
  const p = page();
  assert.equal(p.botdot.save({ a: [1, 2] }), false, 'not handed its data yet: nothing is saved');
  assert.deepEqual(p.host.filter((m) => m.botdot === 'save'), []);
  p.hand({ botdot: 'data', data: null });
  assert.equal(p.botdot.save({ a: [1, 2] }), true);
  assert.deepEqual(p.host.filter((m) => m.botdot === 'save'), [{ botdot: 'save', data: { a: [1, 2] } }]);
  assert.deepEqual(await p.botdot.load(), { a: [1, 2] });
});

test('save refuses what the app would refuse: not JSON, and over 256 KB', () => {
  const p = page();
  p.hand({ botdot: 'data', data: null });
  const cycle = {}; cycle.me = cycle;
  assert.equal(p.botdot.save(cycle), false);
  assert.equal(p.botdot.save(undefined), false);
  assert.equal(p.botdot.save('x'.repeat(256 * 1024)), false);
  assert.equal(p.botdot.save('x'.repeat(256 * 1024 - 2)), true);
  assert.equal(p.host.filter((m) => m.botdot === 'save').length, 1);
});

test('onData(fn) says when another device saved something else, not the data that came on load', async () => {
  const p = page();
  const seen = [];
  const off = p.botdot.onData((d) => seen.push(d));
  p.hand({ botdot: 'data', data: { n: 1 } });
  assert.deepEqual(seen, [], 'the first is load()\'s');
  p.hand({ botdot: 'data', data: { n: 2 } });
  assert.deepEqual(seen, [{ n: 2 }]);
  off();
  p.hand({ botdot: 'data', data: { n: 3 } });
  assert.equal(seen.length, 1);
  assert.deepEqual(await p.botdot.load(), { n: 3 }, 'load() after a change says the latest');
});

test('a page in a frame reports its height, as it changes; opened alone it says nothing', () => {
  const p = page({ height: 320 });
  assert.ok(p.classes.has('botdot-framed'), 'so that the kit does not stretch it to the frame');
  p.ready();
  assert.deepEqual(p.host, [{ botdot: 'height', height: 320 }]);
  p.setHeight(320);
  assert.equal(p.host.length, 1, 'the same height is not said twice');
  p.setHeight(410.2);
  assert.deepEqual(p.host.at(-1), { botdot: 'height', height: 411 });
  const alone = page({ framed: false });
  alone.ready();
  assert.deepEqual(alone.host, []);
  assert.ok(!alone.classes.has('botdot-framed'));
});

test('the values a page reads from the Board still come as before', () => {
  const p = page();
  const got = [];
  p.botdot.onValues((v) => got.push(v));
  p.hand({ botdot: 'values', values: { Disk: { data: { value: 71 } } } });
  assert.deepEqual(got, [{ Disk: { data: { value: 71 } } }]);
  p.hand({ botdot: 'whatever', values: { x: 1 } });
  p.hand(null);
  assert.equal(got.length, 1, 'anything else is ignored');
});

test("an Android app's WebView is its page's top window: its user agent says it is framed, so load() waits for the app's data and the page reports its height", async () => {
  const android = page({ framed: false, userAgent: 'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/130 Mobile Safari/537.36 BotdotApp/1' });
  let said = false;
  android.botdot.load().then(() => { said = true; });
  await new Promise((r) => setImmediate(r));
  assert.equal(said, false, 'it waits: the app hands the data when the page has loaded');
  assert.equal(android.classes.has('botdot-framed'), true);
  android.ready();
  assert.deepEqual(android.host, [{ botdot: 'height', height: 300 }]);
  android.hand({ botdot: 'data', data: { items: ['milk'] } });
  await new Promise((r) => setImmediate(r));
  assert.equal(said, true);
  const browser = page({ framed: false, userAgent: 'Mozilla/5.0 Chrome/130 Safari/537.36' });
  assert.equal(await browser.botdot.load(), null, 'a page opened alone in a browser does not wait');
  assert.equal(browser.classes.has('botdot-framed'), false);
});
