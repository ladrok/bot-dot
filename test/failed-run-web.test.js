// A failed run on the web page (#1222 part 4): what stopped it in plain words, then Try again (only when the server says
// the run may be tried again), "Ask the Chief to fix it" and Details, with no red stripe; Back is a plain link at the left
// and the Apps page is one list under a search, with "Add by address" as a row.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('vm');
const { read, esc, words } = require('./web-page');

function failActions(r, features) {
  const src = read('bot-chat.js');
  const a = src.indexOf('function failActionsHTML(r) {');
  const b = src.indexOf('\n}\n', a) + 3;
  assert.ok(a > 0 && b > a, 'bot-chat.js has failActionsHTML');
  const ctx = vm.createContext({ ...words, esc, state: { features } });
  vm.runInContext(`${src.slice(a, b)}\nthis.failActionsHTML = failActionsHTML;`, ctx);
  return ctx.failActionsHTML(r);
}

test('web: a failed run offers Try again only when the server allows it, and always the Chief and Details', () => {
  const run = { id: 'r1', failure: { text: 'It could not reach your photos.', retry: true } };
  const on = failActions(run, ['run-retry']);
  assert.match(on, /<button type="button" class="btn primary" data-retry-run="r1">Try again<\/button>/);
  assert.match(on, /data-fix-run="r1">Ask the Chief to fix it<\/button>/);
  assert.match(on, /class="link-btn" data-details="r1">Details<\/button>/);
  assert.doesNotMatch(failActions({ ...run, failure: { text: 'x', retry: false } }, ['run-retry']), /data-retry-run/, 'a run that may not be tried again has no Try again');
  assert.doesNotMatch(failActions(run, []), /data-retry-run/, 'an older server has no retry route');
  assert.doesNotMatch(failActions({ id: 'r2', problem: 'It said: x' }, ['run-retry']), /data-retry-run/, 'a run without a failure field has none');
});

test('web: the failed run draws its sentence from the failure field, and its buttons are wired', () => {
  const chat = read('bot-chat.js');
  assert.match(chat, /r\.failure\?\.text \|\| r\.problem/);
  assert.match(chat, /\$\{acts \? failActionsHTML\(r\) : ''\}/);
  assert.match(chat, /\[data-retry-run\]/);
  assert.match(chat, /\[data-fix-run\]/);
  assert.match(chat, /api\(`\/runs\/\$\{encodeURIComponent\(btn\.dataset\.retryRun\)\}\/retry`, \{ method: 'POST' \}\)/);
});

test('web: no red stripe on a failed run, Back is a plain link at the left, and the address field has a style', () => {
  const css = read('style.css');
  assert.doesNotMatch(css, /\.bubble\.from-bot\.problem \{[^}]*border-left/, 'a failed run has no red stripe');
  assert.match(css, /\.view\.page > \.sub-back,\s*\.view\.page > \.page-back \{[^}]*width: auto/);
  assert.match(css, /input\[type=url\]/);
});

test('web: the Apps page without a Composio key lists a few apps with Connect, asks for no key until Connect, and has an Add by address row', async () => {
  const root = { dataset: {}, innerHTML: '' };
  const el = () => ({ dataset: {}, focus() {}, setSelectionRange() {} });
  const data = { configured: false, connections: [], reconnect: [] };
  const ctx = vm.createContext({ ...words, URL,
    state: { view: 'connectors', bots: [], features: ['custom-mcp-servers'] }, esc, encodeURIComponent, URLSearchParams, toast() {}, subBack: () => '', botLabel: () => '',
    $: (q) => (q === '#view-connectors' ? root : q.startsWith('#') && root.innerHTML.includes(`id="${q.slice(1)}"`) ? el() : null), $$: () => [], document: { addEventListener() {} },
    api: async (p) => (p === '/connectors' ? data : p === '/connectors/servers' ? { servers: [] } : []),
  });
  vm.runInContext(read('connectors.js'), ctx);
  await ctx.renderConnectors(true);
  assert.match(root.innerHTML, /<b>Gmail<\/b>.*data-connect="gmail">Connect<\/button>/s);
  assert.doesNotMatch(root.innerHTML, /id="conn-key"/, 'the key is asked for at the first Connect, not before');
  assert.match(root.innerHTML, /id="mcp-open"[^>]*><b>Add by address<\/b>/);
  assert.doesNotMatch(root.innerHTML, /id="mcp-add"/, 'the form opens from its row');
});
