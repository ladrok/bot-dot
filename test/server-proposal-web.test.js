// An MCP server the Chief proposed on a card, on the Apps page (#2621, ADR 266): the page's own form
// (public/connectors.js) and Open Apps on the card (public/needs.js) against the asks as the server sends them.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('vm');
const { read, element } = require('./web-page');
const { page } = require('./need-cards');

const card = (id, name) => ({ id, kind: 'connect-app', app: `new-mcp-${id}`, name, mode: 'server', serverUrl: `https://mcp.${name.toLowerCase()}.example/mcp`,
  title: `Add the MCP server ${name}?`, act: { verb: 'open', screen: 'connectors', label: 'Open Apps' }, no: 'Not now', at: '2026-12-29T09:00:00.000Z' });
const LINEAR = card('a1', 'Linear');
const DOCS = card('a2', 'Docs');
const NOTE = 'Your Chief of Staff suggested this one. Check the address, add its key if it needs one, then press Add.';

// The Apps page over the cards' code: its form is read back from the HTML it drew, as a browser would build it.
function appsPage({ asks = [LINEAR, DOCS], servers = [], configured = true, refuse = null } = {}) {
  const seen = { focus: [], scroll: 0, posts: [] };
  let form = null;
  let drawn = '';
  const root = element({}, {
    querySelector: (sel) => (sel === '#mcp-add' ? form : sel === '#conn-search' || sel === '#conn-key' ? element() : null),
    querySelectorAll: () => [],
  });
  Object.defineProperty(root, 'innerHTML', {
    get: () => drawn,
    set(html) {
      drawn = html;
      const value = (n) => html.match(new RegExp(`<input[^>]* name="${n}"[^>]*? value="([^"]*)"`))?.[1] ?? '';
      const input = (n) => ({ name: n, value: value(n), focus: () => seen.focus.push(n) });
      form = html.includes('id="mcp-add"') ? { name: input('name'), url: input('url'), key: input('key'), parentElement: { scrollIntoView: () => { seen.scroll++; } }, querySelector: () => ({ disabled: false }) } : null;
    },
  });
  const $ = (sel, at) => (sel === '#view-connectors' ? root : sel === '#mcp-add input[name=key]' ? form?.key : (at || root).querySelector(sel));
  const p = page({ state: { asks, features: ['connect-cards', 'custom-mcp-servers'], view: 'chief' }, extra: {
    $, $$: () => [], subBack: () => '', advanced: () => false, location: {}, window: {}, document: { createElement: () => element(), addEventListener() {}, querySelectorAll: () => [] },
    URLSearchParams, encodeURIComponent,
    api: async (url, opts = {}) => {
      if (url === '/connectors') return { configured, connections: [] };
      if (url.startsWith('/connectors/catalog')) return { items: [], total: 0 };
      if (url === '/connectors/servers' && opts.method === 'POST') {
        seen.posts.push(JSON.parse(JSON.stringify(opts.body)));
        if (refuse) throw new Error(refuse);
        servers.push({ id: 'mcp-1', name: opts.body.name, url: opts.body.url, usedBy: [] });
        p.state.asks = p.state.asks.filter((a) => a.serverUrl !== opts.body.url);
        return {};
      }
      if (url === '/connectors/servers') return { servers };
      return {};
    },
    refresh: async () => {},
  } });
  vm.runInContext(read('connectors.js'), p.ctx);
  const settle = async () => { for (let i = 0; i < 12; i++) await new Promise((r) => setImmediate(r)); };
  // The page's own setView, as far as Apps goes: a visit is drawn from fresh data (app.js, show).
  p.ctx.setView = (v) => { const changed = p.state.view !== v; p.state.view = v; if (v !== 'connectors') return; if (changed) delete root.dataset.ready; p.ctx.renderConnectors(); };
  const type = (n, v) => { form[n].value = v; form[n].oninput?.(); };
  return { ...p, seen, settle, type, form: () => form, html: () => drawn,
    redraw: () => p.ctx.drawConnectors(),
    visit: async () => { p.ctx.setView('connectors'); await settle(); },
    leave: () => p.ctx.setView('chief'),
    open: async (ask) => { p.actNeed(p.item(`ask:${ask.id}`)); await settle(); },
    submit: async () => { await form.onsubmit({ preventDefault() {} }); await settle(); } };
}
const typed = (p) => [p.form().name.value, p.form().url.value, p.form().key.value];

test('Open Apps on a card fills in that card\'s server, in view, with the cursor in the key field, once', async () => {
  const p = appsPage();
  await p.open(DOCS);
  assert.deepEqual(typed(p), ['Docs', DOCS.serverUrl, '']);
  assert.ok(p.html().includes(NOTE));
  assert.deepEqual(p.seen.focus, ['key']);
  assert.equal(p.seen.scroll, 1);
  p.redraw();
  await p.ctx.renderConnectors(true);
  assert.deepEqual([p.seen.focus.length, p.seen.scroll], [1, 1], 'not again on a redraw');
  assert.equal(p.form().name.value, 'Docs', 'and still that card\'s server');
});

test('it holds without a Composio key, and the page opened from the menu takes the first that waits and moves nothing', async () => {
  const p = appsPage({ configured: false });
  await p.open(DOCS);
  assert.equal(p.form().name.value, 'Docs');
  assert.deepEqual(p.seen.focus, ['key']);
  p.leave();
  await p.visit();
  assert.equal(p.form().name.value, 'Linear');
  assert.deepEqual([p.seen.focus.length, p.seen.scroll], [1, 1]);
});

test('what was typed for the same server stays across redraws and a second Open Apps, its key too', async () => {
  const p = appsPage();
  await p.open(DOCS);
  p.type('key', 'k1');
  p.redraw();
  assert.deepEqual(typed(p), ['Docs', DOCS.serverUrl, 'k1']);
  assert.ok(!p.html().includes('k1'), 'the key is never in the markup');
  assert.ok(p.html().includes(NOTE), 'a key alone: still the Chief\'s server');
  p.type('name', 'My docs');
  p.redraw();
  assert.deepEqual(typed(p), ['My docs', DOCS.serverUrl, 'k1']);
  assert.ok(!p.html().includes(NOTE));
  p.leave();
  await p.open(DOCS);
  assert.deepEqual(typed(p), ['My docs', DOCS.serverUrl, 'k1']);
});

test("another server's leftover draft does not hide the card's server, nor lend it its key", async () => {
  const p = appsPage();
  await p.open(LINEAR);
  p.type('key', 'linear-key');
  p.leave();
  await p.open(DOCS);
  assert.deepEqual(typed(p), ['Docs', DOCS.serverUrl, '']);
  assert.ok(p.html().includes(NOTE));
  // Linear's own form with another server typed over it: Linear's card brings Linear back.
  const o = appsPage();
  await o.open(LINEAR);
  o.type('name', 'Mine');
  o.type('url', 'https://own.example/mcp');
  o.leave();
  await o.open(LINEAR);
  assert.deepEqual(typed(o), ['Linear', LINEAR.serverUrl, '']);
  // Its address corrected on the same host is still Linear.
  o.type('url', 'https://mcp.linear.example/sse');
  o.leave();
  await o.open(LINEAR);
  assert.equal(o.form().url.value, 'https://mcp.linear.example/sse');
  // One typed by hand for no card gives way too; one with the card's own address stays.
  const q = appsPage({ asks: [] });
  await q.visit();
  vm.runInContext('conn.addOpen = true; drawConnectors();', q.ctx);
  q.type('url', DOCS.serverUrl);
  q.type('key', 'mine');
  q.leave();
  q.state.asks = [LINEAR, DOCS];
  await q.open(DOCS);
  assert.deepEqual(typed(q), ['', DOCS.serverUrl, 'mine']);
  q.leave();
  await q.open(LINEAR);
  assert.deepEqual(typed(q), ['Linear', LINEAR.serverUrl, '']);
});

test('added, the form is empty and closed; refused, it keeps what was typed and says why', async () => {
  const p = appsPage({ asks: [LINEAR] });
  await p.open(LINEAR);
  p.type('key', 'k1');
  await p.submit();
  assert.deepEqual(p.seen.posts, [{ name: 'Linear', url: LINEAR.serverUrl, key: 'k1', ask: 'a1' }]);
  assert.equal(p.form(), null);
  const q = appsPage({ asks: [LINEAR], refuse: 'The server refused the key.' });
  await q.open(LINEAR);
  q.type('key', 'bad');
  await q.submit();
  q.redraw();
  assert.deepEqual(typed(q), ['Linear', LINEAR.serverUrl, 'bad']);
  assert.deepEqual(q.toasts.at(-1), ['The server refused the key.', true]);
});
