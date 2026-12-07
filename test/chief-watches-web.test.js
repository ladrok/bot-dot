// The Chief's watches on the web page (ADR 248, ADR 311): each, with the answer botdot waits for to a mail the owner sent, is a chip at the
// end of the Chief's chat with its name, its deadline and a button that stops it. The page's own code, cut out of public/ and run against
// stand-in elements and a stand-in server.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('vm');
const { app, cut, esc, element, words } = require('./web-page');

function page({ features = ['watches'], list = [], fail = false } = {}) {
  const calls = [], toasts = [];
  const box = element();
  const stop = (id) => element({}, { dataset: { stopWatch: id, bot: 'chief' } });
  const ctx = vm.createContext({ ...words, esc, state: { features }, ICON: { watch: '<svg></svg>', x: '<i></i>' },
    shortTime: (t) => `at ${t}`, tr: (t, v = {}) => t.replace(/\{(\w+)\}/g, (_, k) => v[k]),
    $: (sel) => (sel === '#chief-watch-chips' ? box : null),
    $$: (sel, root) => (root === box && sel === '[data-stop-watch]' ? [...box.innerHTML.matchAll(/data-stop-watch="([^"]+)"/g)].map((m) => (box.buttons[m[1]] ||= stop(m[1]))) : []),
    toast: (t, bad) => toasts.push([t, !!bad]),
    api: async (p, opts = {}) => { calls.push([opts.method || 'GET', p]); if (fail && opts.method === 'DELETE') throw new Error('Nope'); return opts.method === 'DELETE' ? { ok: true } : list; },
  });
  box.buttons = {};
  vm.runInContext(`${cut('// One watch as a chip:', 'async function stopWatch(')}
    ${cut('// What the Chief waits for (ADR 248)', '// A new chat (#727)')}
    this.drawChiefWatches = drawChiefWatches;`, ctx);
  return { ctx, box, calls, toasts };
}
const WATCHES = [
  { id: 'w1', name: 'Answer from Anna', until: '2026-12-10T10:00:00Z', state: 'No mail yet from anna@example.com about "Contract"', auto: 'noreply' },
  { id: 'w2', name: 'Tell me <b>when</b> it ships', until: '2026-12-09T10:00:00Z', state: '' },
];

test("each of the Chief's watches is a chip with its name, its deadline and a button that stops it; never markup", async () => {
  const p = page({ list: WATCHES });
  await p.ctx.drawChiefWatches();
  assert.deepEqual(p.calls, [['GET', '/chief/watches']]);
  assert.deepEqual([...p.box.innerHTML.matchAll(/data-stop-watch="([^"]+)"/g)].map((m) => m[1]), ['w1', 'w2']);
  assert.match(p.box.innerHTML, /Answer from Anna/);
  assert.match(p.box.innerHTML, /until at 2026-12-10T10:00:00Z/);
  assert.match(p.box.innerHTML, /Stop watching Answer from Anna/);
  assert.match(p.box.innerHTML, /Tell me &lt;b&gt;when&lt;\/b&gt; it ships/);
  assert.doesNotMatch(p.box.innerHTML, /<b>/);
});

test('the stop button ends it on the server and draws the chips again', async () => {
  const p = page({ list: WATCHES });
  await p.ctx.drawChiefWatches();
  await p.box.buttons.w1.onclick();
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(p.calls.slice(0, 3), [['GET', '/chief/watches'], ['DELETE', '/chief/watches/w1'], ['GET', '/chief/watches']]);
});

test('a stop that fails says why and keeps the chip', async () => {
  const p = page({ list: WATCHES, fail: true });
  await p.ctx.drawChiefWatches();
  await p.box.buttons.w1.onclick();
  assert.deepEqual(p.toasts, [['Nope', true]]);
  assert.equal(p.box.buttons.w1.disabled, false);
});

test('no watches, no chips; a botdot without watches asks nothing; the same list is not drawn twice', async () => {
  const none = page({ list: [] });
  await none.ctx.drawChiefWatches();
  assert.equal(none.box.innerHTML, '');
  const old = page({ features: [], list: WATCHES });
  await old.ctx.drawChiefWatches();
  assert.deepEqual(old.calls, []);
  const same = page({ list: WATCHES });
  await same.ctx.drawChiefWatches();
  same.box.innerHTML = 'kept';
  await same.ctx.drawChiefWatches();
  assert.equal(same.box.innerHTML, 'kept', 'a list that did not change leaves the chips as they are');
});

test("the page has the Chief's chips under its chat, and the feed's watches event for the Chief draws them", () => {
  assert.match(app, /<div class="chief-watches" id="chief-watch-chips"><\/div>/);
  assert.match(app, /if \(!d\.botId\) drawChiefWatches\(\);/);
});
