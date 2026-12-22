// What botdot knows of each tool (lib/tool-facts.js, ADR 373): every tool of the Chief's and of a bot's has its entry, with
// words for its working line; every route a tool of the Chief's changes something with is named there, waits for the owner's
// OK after the web unless the entry says it needs none, and has a title on its card, in every language. The server's own check
// of what the Chief may call is not in the table, and is asked here for every change.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { CHIEF, BOT, NO_TOOL, chiefChangeOf } = require('../lib/tool-facts');
const { TOOLS } = require('../lib/mcp-server');
const { words } = require('../lib/working-line');
const { offered, load } = require('../lib/i18n');
const { startServer, makeBot, waitFor } = require('./helpers');

const LANGS = ['en', ...offered().filter((lang) => lang !== 'en')];
// The change the server refuses the Chief altogether today (CHIEF_ROUTES): another try at a failed app build.
const REFUSED = ['POST app-builds/again'];
const entries = Object.entries(CHIEF).flatMap(([tool, t]) => Object.entries(t.changes || {}).map(([route, said]) => ({ tool, route, said })));
const partsOf = (route) => route.split(' ')[1].split('/');

test('every tool of the Chief has one entry, and every entry is a tool', () => {
  assert.deepEqual(Object.keys(CHIEF).sort(), TOOLS.map((t) => t.name).sort());
  for (const [name, t] of Object.entries(CHIEF)) {
    assert.ok([null, 'bot', 'web', 'app', 'file'].includes(t.reads), `${name} says what its answer holds`);
    assert.ok([undefined, 'memory', 'group', 'vault', 'company', 'app'].includes(t.turn), name);
    assert.ok([undefined, 'reads', 'acts'].includes(t.look), name);
    assert.ok(t.marksWeb === undefined || (t.marksWeb === true && t.reads === 'web'), `${name} marks its chat only for what it reads of the web`);
    if (t.look === 'reads') assert.equal(t.changes, undefined, `${name}: a look only reads`);
  }
});

test('a tool that changes something names each route it does it with, and no other', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'lib', 'mcp-server.js'), 'utf8');
  for (const { name } of TOOLS) {
    const from = source.indexOf(`name: '${name}'`);
    const next = source.slice(from + 10).search(/\bname: '[a-z_]+',\n/);
    const code = source.slice(from, next < 0 ? undefined : from + 10 + next);
    // How often it sends a change, by method, against the methods of its entry.
    const sent = new Set([...code.matchAll(/method: '(POST|PUT|DELETE)'/g)].map((m) => m[1]));
    assert.deepEqual([...sent].sort(), [...new Set(Object.keys(CHIEF[name].changes || {}).map((r) => r.split(' ')[0]))].sort(), name);
    // Each fixed part of a route of its entry is in its code, and each route of its code in its entry.
    const called = [...code.matchAll(/['`](\/(?:[a-z-]+|\$\{at\})(?:\/(?:[a-z-]+|\$\{encodeURIComponent\([^`]*?\)\}))*)/g)].map((m) => m[1].replace(/\$\{encodeURIComponent\([^`]*?\)\}/g, ':x').slice(1));
    for (const route of Object.keys(CHIEF[name].changes || {})) {
      const shape = partsOf(route).map((p) => (p.startsWith(':') ? ':x' : p)).join('/');
      assert.ok(called.includes(shape) || name === 'team_chat', `${name} calls ${shape}: ${called.join(', ')}`);
    }
  }
});

test('a change waits after the web unless its entry says it needs no card, and one nobody named waits too', () => {
  for (const { tool, route, said } of entries) {
    const [method] = route.split(' ');
    const change = chiefChangeOf(method, partsOf(route).map((p) => (p.startsWith(':') ? 'x1' : p)));
    assert.ok(change, `${tool}: ${route}`);
    assert.equal(change.free, said?.free === true, `${tool}: ${route}`);
    for (const other of entries.filter((e) => e.route === route)) assert.equal(other.said, said, `${route} means the same for ${tool} and ${other.tool}`);
  }
  assert.equal(chiefChangeOf('POST', ['something', 'new']), null);
  assert.equal(chiefChangeOf('DELETE', ['group-chats', 'g1']), null, 'a route is free for its own method alone');
  assert.deepEqual(chiefChangeOf('POST', ['vault', 'remove']).free, true);
  assert.deepEqual(chiefChangeOf('PUT', ['bots', 'b1', 'jobs', 'j1']).at, { bot: 'b1', job: 'j1' });
});

test('every change that waits has a title of its own, in every language', () => {
  const names = { named: true, name: '“N”', bot: 'Scout', job: '“J”', chiefJob: '“C”', file: '“F”', skill: '“S”', tool: '“T”', key: '“K”', proxy: '“P”' };
  const titled = [...entries, ...Object.entries(NO_TOOL).map(([route, said]) => ({ tool: 'no tool', route, said }))].filter((e) => !REFUSED.includes(e.route) && (e.said?.title || !e.said?.free));
  assert.ok(titled.length > 40);
  for (const { tool, route, said } of titled) {
    const title = said?.title || said;
    assert.equal(typeof title, 'function', `${tool}: ${route} has a title`);
    const en = title({ ...names, lang: 'en' });
    for (const lang of LANGS) {
      const text = title({ ...names, lang });
      assert.ok(text && !/undefined|null|[{}]/.test(text), `${route} in ${lang}: ${text}`);
      if (lang !== 'en') assert.notEqual(text, en, `${route} in ${lang}`);
    }
  }
  const proxy = CHIEF.proxies.changes['PUT proxies/default'];
  assert.equal(proxy({ ...names, lang: 'en', proxy: null }), 'Use no proxy for your bots');
});

test('every tool of a bot has words of its own while it runs, in every language', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'lib', 'self-mcp.js'), 'utf8');
  const tools = [...new Set([...source.matchAll(/^\s*name: '([a-z_]+)',$/gm)].map((m) => m[1]))];
  assert.ok(tools.length > 70, String(tools.length));
  assert.deepEqual(Object.keys(BOT).sort(), tools.sort());
  const texts = Object.fromEntries(LANGS.slice(1).map((lang) => [lang, load(lang)]));
  for (const [server, lines] of [['self', BOT], ['botdot', Object.fromEntries(Object.entries(CHIEF).map(([k, t]) => [k, t.line]))]]) {
    for (const [name, line] of Object.entries(lines)) {
      assert.match(line, /^[A-Z][a-z]+/, name);
      assert.equal(words({ tool: `mcp__${server}__${name}`, input: {} }), line);
      for (const lang of LANGS.slice(1)) assert.ok(texts[lang][line], `${line} in ${lang}`);
    }
  }
  assert.equal(words({ tool: 'mcp__self__ask_bot', input: { to: 'b1' } }, { who: () => 'Scout' }), 'Messaging Scout');
});

test('through the server: after the web each change that waits is a card with its own title, and none is refused the Chief', async (t) => {
  const srv = await startServer();
  t.after(async () => { srv.unhold(); await srv.stop(); fs.rmSync(srv.dir, { recursive: true, force: true }); });
  const scout = await makeBot(srv, { name: 'Scout', emoji: '🔭' });
  srv.hold();
  const chat = (await srv.api('/chief/chats', { method: 'POST' })).data;
  await srv.api(`/chief/chats/${chat.id}/messages`, { method: 'POST', body: { text: 'Look at the web' } });
  const rec = await srv.nextRun((r) => !!r.botdot && r.stdin.includes('Look at the web'), "the Chief's turn");
  fs.writeFileSync(path.join(srv.out, `events-${rec.n}.json`), JSON.stringify([{ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'w', name: 'WebFetch', input: { url: 'https://example.com' } }] } }]));
  await waitFor(async () => (await srv.api(`/chief/chats/${chat.id}`)).data.messages.findLast((m) => m.role === 'chief' && m.pending)?.activity?.tool === 'WebFetch', { what: 'the Chief to read a page' });
  const ask = (route, body = {}) => {
    const [method] = route.split(' ');
    const at = partsOf(route).map((p) => ({ ':bot': scout.id, ':proxy': 'abcdef12', ':file': 'plan.md' }[p] || (p.startsWith(':') ? 'x1' : p))).join('/');
    return srv.asChief(`/${at}`, { method, headers: { 'X-Chief-Chat': chat.id }, body: method === 'DELETE' ? undefined : body });
  };
  // A job's own change is the owner's word in this turn (ADR 075); a build and the Chief's own files wait as any other does.
  const OWNERS_WORD = ['POST bots/:bot/jobs', 'PUT bots/:bot/jobs/:job'];
  const seen = new Set();
  for (const { route, said } of entries) {
    if (seen.has(route)) continue;
    seen.add(route);
    const r = await ask(route);
    if (said?.free && !REFUSED.includes(route)) { assert.doesNotMatch(r.data?.error || '', /The Chief's tools can't do that/, route); continue; }
    if (REFUSED.includes(route)) { assert.equal(r.status, 403, `${route} is refused; let through now, it needs a title and no place in REFUSED`); continue; }
    if (OWNERS_WORD.includes(route)) { assert.notEqual(r.status, 403, route); continue; }
    assert.equal(r.status, 202, `${route}: ${JSON.stringify(r.data)}`);
    assert.equal(r.data.held, true, route);
  }
  const cards = (await srv.api('/asks?chief-action=1')).data.filter((a) => a.kind === 'chief-action');
  const titles = cards.map((a) => a.title);
  assert.ok(!titles.includes('Change something in botdot'), titles.join('\n'));
  for (const title of ['Use no proxy for your bots', 'Test the proxy “abcdef12”', 'Check what takes space', 'Run the job “x1” of Scout again', 'Change what the Chief keeps in mind: “plan.md”', 'Make a copy of Scout']) assert.ok(titles.includes(title), `${title}\n${titles.join('\n')}`);
});
