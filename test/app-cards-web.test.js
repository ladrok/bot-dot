// An app card on the web page (ADR 353, #2225): what a frame may say (public/app-frame.js) and how the Board draws an
// interactive page's tile as a card (public/app-card.js). Run as the page runs them, with the page's globals stood in.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');
const FRAME = 'https://botdot.example:8443/tester/eyJiIjoieCJ9.Mh-vGYCwj8o_kg6d_uCGX8KYlH0uH0yG/index.html';

// The page: its window (listeners, so that a test can post as a frame), api() and what it calls, and timers run by hand.
function page({ features = ['app-tiles'], data = { null: true } } = {}) {
  const log = { api: [], toasts: [], opened: [] };
  const timers = new Map();
  let timerId = 0;
  const listeners = {};
  const stored = { data: data.null ? null : data, rev: data.null ? null : 'rev0' };
  const win = { addEventListener: (t, f) => (listeners[t] ||= []).push(f) };
  const ctx = vm.createContext({
    window: win, TextEncoder, setTimeout: (fn) => { timers.set(++timerId, fn); return timerId; }, clearTimeout: (id) => timers.delete(id), setInterval: () => 0, clearInterval() {}, JSON, Math, Number, Promise, console,
    state: { features, view: 'dashboard' },
    tr: (s, v = {}) => s.replace(/\{(\w+)\}/g, (_, k) => v[k]), esc: (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
    toast: (m, bad) => log.toasts.push([m, !!bad]),
    Pages: { askOpen: (u) => log.opened.push(u), CHIEF: 'chief' },
    api: async (p, opts = {}) => {
      log.api.push([opts.method || 'GET', p, opts.body && JSON.parse(JSON.stringify(opts.body))]);
      if (opts.method === 'PUT') { stored.data = opts.body.data; stored.rev = `rev${log.api.length}`; return { rev: stored.rev, at: 'now' }; }
      return { data: stored.data, rev: stored.rev, at: 'then' };
    },
  });
  vm.runInContext(`${read('app-frame.js')}\nthis.AppFrame = AppFrame;`, ctx);
  // A frame of the page: it hears what the page posts to it, and `say` posts as it would.
  const frame = () => {
    const heard = [];
    const loads = [];
    const el = { isConnected: true, contentWindow: { postMessage: (m, to) => heard.push([JSON.parse(JSON.stringify(m)), to]) }, addEventListener: (t, f) => t === 'load' && loads.push(f) };
    return { el, heard, load: () => Promise.all(loads.map((f) => f())), say: (data, source = el.contentWindow) => listeners.message.forEach((f) => f({ source, data })) };
  };
  const run = async () => { while (timers.size) { const [id, fn] = timers.entries().next().value; timers.delete(id); fn(); } await new Promise((r) => setImmediate(r)); await new Promise((r) => setImmediate(r)); };
  return { AppFrame: ctx.AppFrame, ctx, log, frame, run, stored, listeners };
}
const held = (p, extra = {}) => {
  const f = p.frame();
  p.AppFrame.hold(f.el, { botId: 'b1', slug: 'groceries', ...extra });
  return f;
};

test('a frame that has loaded is handed the data kept for its page, to no named origin; one with nothing kept is handed null', async () => {
  const p = page({ data: { items: ['milk'] } });
  const f = held(p);
  await f.load();
  assert.deepEqual(f.heard, [[{ botdot: 'data', data: { items: ['milk'] } }, '*']]);
  assert.deepEqual(p.log.api, [['GET', '/bots/b1/pages/groceries/data', undefined]]);
  const fresh = page();
  const none = held(fresh, { rev: null });
  await none.load();
  assert.deepEqual(none.heard, [[{ botdot: 'data', data: null }, '*']]);
  assert.equal(fresh.log.api.length, 1, 'a Board read that said nothing is saved may be stale: botdot is asked');
});

test('a Board read that said nothing was saved does not hide what this device saved since', async () => {
  const p = page();
  const first = held(p, { rev: null });
  await first.load();
  first.say({ botdot: 'save', data: { items: ['milk'] } });
  await p.run();
  const again = held(p, { rev: null }); // the Board was drawn again with its old read
  await again.load();
  assert.deepEqual(again.heard.at(-1)[0], { botdot: 'data', data: { items: ['milk'] } });
});

test('a frame that loads while a save is on its way is handed that save, not the older data', async () => {
  const p = page({ data: { n: 1 } });
  const f = held(p);
  await f.load();
  f.say({ botdot: 'save', data: { n: 2 } }); // waiting its moment
  const again = held(p);
  await again.load();
  assert.deepEqual(again.heard.at(-1)[0], { botdot: 'data', data: { n: 2 } });
});

test('the size of a save is counted in bytes, as botdot counts it', async () => {
  const p = page();
  const f = held(p);
  f.say({ botdot: 'save', data: '字'.repeat(100000) }); // 300 KB as UTF-8, 100,000 characters
  await p.run();
  assert.deepEqual(p.log.api, []);
});

test('the Board\'s revision of the data saves the read when this device has it already', async () => {
  const p = page({ data: { n: 1 } });
  await (async () => { const f = held(p); await f.load(); })();
  const again = held(p, { rev: 'rev0' });
  await again.load();
  assert.equal(p.log.api.length, 1, 'the second frame had the revision: no second read');
  assert.deepEqual(again.heard[0][0], { botdot: 'data', data: { n: 1 } });
  const stale = held(p, { rev: 'rev-newer' });
  await stale.load();
  assert.equal(p.log.api.length, 2, 'another revision is read again');
});

test('what the frame saves is sent whole a moment after its last save, with this device named so it is not told of it', async () => {
  const p = page();
  const f = held(p, { rev: null });
  await f.load(); // handed its data: only then is a save kept
  p.log.api.length = 0;
  f.say({ botdot: 'save', data: { items: ['a'] } });
  f.say({ botdot: 'save', data: { items: ['a', 'b'] } });
  assert.deepEqual(p.log.api, [], 'not at once');
  await p.run();
  assert.deepEqual(p.log.api, [['PUT', '/bots/b1/pages/groceries/data', { data: { items: ['a', 'b'] }, source: p.AppFrame.me }]]);
  assert.deepEqual(p.log.toasts, []);
});

test('a save that fails is said, and the next one is tried', async () => {
  const p = page();
  const f = held(p, { rev: null });
  await f.load(); // handed its data: only then is a save kept
  p.log.api.length = 0;
  p.ctx.api = async () => { throw new Error("The app's data is over 256 KB: at most 256 KB of JSON is kept."); };
  f.say({ botdot: 'save', data: { x: 1 } });
  await p.run();
  assert.deepEqual(p.log.toasts, [["The app's data is over 256 KB: at most 256 KB of JSON is kept.", true]]);
});

test('anything else a frame posts is ignored: another window, a message that is no object, a save that is not JSON or is too big', async () => {
  const p = page();
  const f = held(p, { rev: null });
  await f.load(); // handed its data: only then is a save kept
  p.log.api.length = 0;
  const other = p.frame();
  other.say({ botdot: 'save', data: { evil: 1 } }, {}); // from a window that is no held frame
  f.say(null); f.say('save'); f.say(42);
  f.say({ botdot: 'save' }); // no data
  f.say({ botdot: 'save', data: undefined });
  const cycle = {}; cycle.me = cycle;
  f.say({ botdot: 'save', data: cycle });
  f.say({ botdot: 'save', data: 'x'.repeat(p.AppFrame.SAVE_MAX + 1) });
  f.say({ botdot: 'navigate', url: 'https://evil.example' });
  f.say({ botdot: 'delete' });
  await p.run();
  assert.deepEqual(p.log.api, []);
  assert.deepEqual(p.log.opened, []);
  f.say({ botdot: 'save', data: 'x'.repeat(p.AppFrame.SAVE_MAX - 2) });
  await p.run();
  assert.equal(p.log.api.length, 1, 'just under the limit is kept');
});

test('a link out is shown to the owner first; a height is a number kept within limits', async () => {
  const p = page();
  const heights = [];
  const f = held(p, { onHeight: (h) => heights.push(h) });
  f.say({ botdot: 'open', url: 'https://example.com/x' });
  assert.deepEqual(p.log.opened, ['https://example.com/x']);
  f.say({ botdot: 'open', url: 42 });
  assert.equal(p.log.opened.length, 1);
  for (const h of [400.4, 5, 99999, -3, NaN, Infinity, '300', null]) f.say({ botdot: 'height', height: h });
  assert.deepEqual(heights, [400, p.AppFrame.HEIGHT.min, p.AppFrame.HEIGHT.max, p.AppFrame.HEIGHT.min]);
});

test('on a server without app-tiles only the link out is read from a frame', async () => {
  const p = page({ features: [] });
  const f = held(p, { app: false });
  await f.load();
  f.say({ botdot: 'save', data: { a: 1 } });
  f.say({ botdot: 'height', height: 300 });
  f.say({ botdot: 'open', url: 'https://example.com' });
  await p.run();
  assert.deepEqual(p.log.api, []);
  assert.deepEqual(f.heard, []);
  assert.deepEqual(p.log.opened, ['https://example.com']);
});

test("another device's save, told on the live feed, is handed to the frames of that page; this device's own is not", async () => {
  const p = page({ data: { n: 1 } });
  const f = held(p);
  await f.load();
  p.stored.data = { n: 2 }; p.stored.rev = 'rev-other';
  await p.AppFrame.told({ botId: 'b1', slug: 'groceries', rev: 'rev-other', source: 'someone-else' });
  assert.deepEqual(f.heard.at(-1)[0], { botdot: 'data', data: { n: 2 } });
  const heard = f.heard.length;
  await p.AppFrame.told({ botId: 'b1', slug: 'groceries', rev: 'rev-other', source: 'someone-else' });
  assert.equal(f.heard.length, heard, 'the same data is not handed twice');
  await p.AppFrame.told({ botId: 'b1', slug: 'groceries', rev: 'rev-x', source: p.AppFrame.me });
  assert.equal(f.heard.length, heard, 'its own save');
  await p.AppFrame.told({ botId: 'b1', slug: 'another-page', rev: 'r', source: 'x' });
  assert.equal(f.heard.length, heard, 'another page');
  p.stored.data = null; p.stored.rev = null;
  await p.AppFrame.told({ botId: 'b1', slug: 'groceries', rev: null, source: 'someone-else' });
  assert.deepEqual(f.heard.at(-1)[0], { botdot: 'data', data: null }, 'a reset is handed as nothing kept');
});

test('a save is shown in the other frame of the same page on this device, never in the one that made it', async () => {
  const p = page();
  const card = held(p);
  const full = held(p);
  await card.load(); await full.load();
  const before = [card.heard.length, full.heard.length];
  card.say({ botdot: 'save', data: { done: true } });
  await p.run();
  assert.equal(card.heard.length, before[0]);
  assert.deepEqual(full.heard.at(-1)[0], { botdot: 'data', data: { done: true } });
});

test('a frame no longer on the page is no longer listened to', async () => {
  const p = page();
  const f = held(p);
  f.el.isConnected = false;
  f.say({ botdot: 'save', data: { a: 1 } });
  await p.run();
  assert.deepEqual(p.log.api, []);
});

// ---------- the card ----------

function card(features = ['app-tiles']) {
  const ctx = vm.createContext({
    state: { features }, esc: (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])), tr: (s) => s,
    PAGE_ICON: '<svg/>', canAsk: () => true, sizeOfTile: (t) => t.size || 'wide', window: {}, document: { activeElement: null, querySelectorAll: () => [] },
  });
  vm.runInContext(`${read('app-frame.js')}\n${read('app-card.js')}\nthis.AppCard = AppCard;`, ctx);
  return ctx.AppCard;
}
const tile = (extra = {}) => ({ id: 't1', kind: 'page', title: 'Groceries', size: 'wide', page: { bot: 'b1', slug: 'groceries', kind: 'interactive', version: 3 }, app: { frame: FRAME, rev: 'r1' }, ...extra });

test('an interactive page\'s tile is a card with the page in a frame that has scripts and nothing more, an App badge and a menu', () => {
  const AppCard = card();
  assert.equal(AppCard.isApp(tile()), true);
  const html = AppCard.html(tile());
  assert.match(html, /<iframe class="app-frame" sandbox="allow-scripts" src="https:\/\/botdot\.example:8443\/tester\/[^"]+\/index\.html"/);
  assert.doesNotMatch(html, /allow-same-origin|allow-forms|allow-popups|allow-top-navigation/);
  assert.match(html, /referrerpolicy="no-referrer"/);
  assert.match(html, /<span class="app-badge">App<\/span>/);
  assert.match(html, /<button type="button" class="tile-edit app-menu-btn" data-app-menu aria-haspopup="menu" aria-expanded="false" aria-label="More"/);
  assert.match(html, /class="tile kind-page kind-app size-wide" data-tile="t1" data-app-tile/);
  assert.match(html, /style="height:280px"/, 'as high as the first guess, until its page says');
});

test('the title is text, never markup', () => {
  const html = card().html(tile({ title: '<img src=x onerror=alert(1)> "Groceries"' }));
  assert.doesNotMatch(html, /<img/);
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt; &quot;Groceries&quot;/);
});

test('a tile is no card without the server\'s say, the sandbox\'s address, an interactive page, or an address of the sandbox\'s shape', () => {
  assert.equal(card([]).isApp(tile()), false, 'a server without app-tiles');
  assert.equal(card().isApp(tile({ app: undefined })), false, 'no sandbox address on this machine: as before');
  assert.equal(card().isApp(tile({ page: { bot: 'b1', slug: 'x', kind: 'markdown' } })), false);
  assert.equal(card().isApp(tile({ kind: 'note' })), false);
  for (const frame of ['javascript:alert(1)', 'data:text/html,<script>1</script>', '/relative/index.html', 'https://botdot.example/', 'https://botdot.example:8443/tester/token.sig/index.html?x=1', 'https://evil.example:8443/a b/token.sig/index.html', '']) {
    assert.equal(card().isApp(tile({ app: { frame } })), false, frame);
  }
});

test('the Board is drawn again only for what shows: a new signed address or a new revision of the data is not a change', () => {
  const AppCard = card();
  const a = JSON.stringify(AppCard.looks([tile(), { id: 'n', kind: 'note' }]));
  const b = JSON.stringify(AppCard.looks([tile({ app: { frame: FRAME.replace('Mh-v', 'Mh-w'), expires: 'later', rev: 'r2' } }), { id: 'n', kind: 'note' }]));
  assert.equal(a, b);
  assert.notEqual(a, JSON.stringify(AppCard.looks([tile({ page: { bot: 'b1', slug: 'groceries', kind: 'interactive', version: 4 } }), { id: 'n', kind: 'note' }])), 'a new version is');
});

test("a frame's save before it was handed its data is not kept; a read that failed is tried again until it is handed", async () => {
  const p = page({ data: { items: ['milk', 'bread'] } });
  const real = p.ctx.api;
  let fail = true;
  p.ctx.api = async (...a) => { if (fail && (a[1]?.method || 'GET') === 'GET') { p.log.api.push(['GET', a[0], undefined]); throw new Error('offline'); } return real(...a); };
  const f = held(p);
  await f.load();
  assert.deepEqual(f.heard, [], 'the read failed: nothing is handed, not even null');
  f.say({ botdot: 'save', data: { items: [] } }); // an app that started empty
  await p.run(); // also runs the retry, which fails again
  assert.equal(p.log.api.filter((c) => c[0] === 'PUT').length, 0, 'what it saved before it was handed its data is not kept');
  assert.deepEqual(p.stored.data, { items: ['milk', 'bread'] });
  fail = false;
  await p.run(); // the retry scheduled by the last failure
  assert.deepEqual(f.heard.at(-1)[0], { botdot: 'data', data: { items: ['milk', 'bread'] } }, 'the retry hands the data kept');
  f.say({ botdot: 'save', data: { items: ['milk'] } });
  await p.run();
  assert.deepEqual(p.stored.data, { items: ['milk'] }, 'handed, it saves');
});

test("a card drawn from a Board read that said nothing was saved is handed what another device saved since", async () => {
  const p = page();
  p.stored.data = { items: ['saved elsewhere'] }; p.stored.rev = 'rev-other'; // another device saved after the Board was read
  await p.AppFrame.told({ botId: 'b1', slug: 'groceries', rev: 'rev-other', source: 'someone-else' });
  const f = held(p, { rev: null }); // the Board's old read
  await f.load();
  assert.deepEqual(f.heard.at(-1)[0], { botdot: 'data', data: { items: ['saved elsewhere'] } });
});

test('a reset from this device hands nothing kept to every frame of the page here, and drops a save still waiting', async () => {
  const p = page({ data: { items: ['milk'] } });
  const card = held(p);
  const full = held(p); // the same page in full screen
  const other = held(p, { slug: 'another' });
  await card.load(); await full.load(); await other.load();
  card.say({ botdot: 'save', data: { items: ['milk', 'eggs'] } }); // not sent yet
  p.stored.data = null; p.stored.rev = null; // the DELETE
  p.AppFrame.reset('b1', 'groceries');
  await p.run();
  assert.deepEqual(card.heard.at(-1)[0], { botdot: 'data', data: null });
  assert.deepEqual(full.heard.at(-1)[0], { botdot: 'data', data: null });
  assert.equal(other.heard.length, 1, 'another page is not touched');
  assert.equal(p.log.api.filter((c) => c[0] === 'PUT').length, 0, 'the waiting save is dropped');
  assert.equal(p.stored.data, null);
});

test('a stale edit stays available after a conflict and never silently replaces the winning edit', async () => {
  const p = page({ features: ['app-tiles', 'app-data-version'] });
  const bases = [];
  p.ctx.api = async (_, options) => {
    if (!options) return { data: [], rev: null, version: 'v1' };
    bases.push(options.body.base);
    if (bases.length === 1) return { rev: 'r2', version: 'v2' };
    throw Object.assign(new Error('Copy your changes.'), { status: 409 });
  };
  const f = held(p);
  await f.load();
  f.say({ botdot: 'save', data: ['milk'] });
  await p.run();
  f.say({ botdot: 'save', data: ['milk', 'pears'] });
  await p.run();
  assert.deepEqual(bases, ['v1', 'v2']);
  assert.deepEqual(p.log.toasts, [['Copy your changes.', true]]);
  await p.AppFrame.told({ botId: 'b1', slug: 'groceries', source: 'other' });
  const again = held(p);
  await again.load();
  assert.deepEqual(again.heard[0][0].data, ['milk', 'pears']);
  f.el.isConnected = again.el.isConnected = false;
  p.ctx.api = async () => ({ data: ['milk', 'oranges'], rev: 'r3', version: 'v3' });
  const reopened = held(p);
  await reopened.load();
  assert.deepEqual(reopened.heard[0][0].data, ['milk', 'oranges']);
});
