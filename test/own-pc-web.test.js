// Settings → Computer on the web page, the own PC (#2122, ADR 330): with Advanced on and a server that knows `own-pc`,
// the Computer card has an Own PC section. "Add your own PC" says first what it means, then shows the line to paste with
// its copy button, the script to read and a ten-minute countdown, and turns to Connected with the PC's name, CPUs and
// memory by itself; a linked PC shows Connected or Away since a time, with Remove; a botdot no PC can reach shows no line.
// The section's own code runs in a vm against a stand-in page and a stand-in server.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('vm');
const { read, esc } = require('./web-page');

const settings = read('settings.js');
const tr = (s, v = {}) => String(s).replace(/\{(\w+)\}/g, (_, k) => v[k]);

function row(state) {
  const ctx = vm.createContext({ state, esc, tr, advanced: () => state.advanced !== false, CHEV: '' });
  const from = settings.indexOf('const ownKeyShown = ');
  const to = settings.indexOf('async function loadComputerCard');
  assert.ok(from > 0 && to > from);
  vm.runInContext(`${settings.slice(from, to)}; this.row = computerRowHTML;`, ctx);
  return ctx.row();
}

test('web: the Computer card is drawn for a server that knows only own-pc, with Advanced on, and has its Own PC place', () => {
  const html = row({ features: ['own-pc'], advanced: true, status: {} });
  assert.match(html, /<details class="bs-row bs-more" id="computer-card">/);
  assert.match(html, /<div id="computer-keys"><\/div>/, 'no boat.dev key part: the server does not offer it');
  assert.match(html, /<div id="own-pc"><\/div>/);
  assert.match(row({ features: ['own-pc', 'boat-own-key'], advanced: true, status: {} }), /<div id="computer-keys"><span class="faint">Loading…<\/span><\/div><div id="own-pc"><\/div>/, 'both');
  assert.doesNotMatch(row({ features: ['own-pc'], advanced: false, status: {} }), /id="own-pc"/, 'Advanced off: no Own PC');
  assert.equal(row({ features: [], advanced: true, status: {} }), '', 'an older server: nothing');
});

// The section, with the server's answers in `answers` (GET /settings/own-pc in turn, POST …/line) and the page's elements
// stood in for: every element the section looks up by id is one object, so a test clicks what the page drew.
function section(answers, { bots = [], answer = true, copyAnswer = false } = {}) {
  const els = {};
  const box = { innerHTML: '', textContent: '', isConnected: true };
  const card = { open: true };
  const calls = [];
  const puts = [];
  const asked = [];
  const copies = []; // the "copy the files?" questions of a move between this machine and boat.dev
  let tick = null;
  const $ = (sel) => {
    if (sel === '#own-pc') return box;
    if (sel === '#computer-card') return card;
    if (!els[sel]) els[sel] = { textContent: '', classList: { toggle() {} } };
    return els[sel];
  };
  const api = async (url, opts = {}) => {
    calls.push(`${opts.method || 'GET'} ${url}`);
    if (opts.method === 'PUT') puts.push(JSON.parse(JSON.stringify(opts.body)));
    const a = answers[`${opts.method || 'GET'} ${url}`];
    const next = Array.isArray(a) ? (a.length > 1 ? a.shift() : a[0]) : a;
    if (next instanceof Error) throw next;
    return JSON.parse(JSON.stringify(next));
  };
  const ctx = vm.createContext({
    $, api, esc, tr, trn: (n, one, many, vars = {}) => Object.entries({ n, ...vars }).reduce((t, [k, v]) => t.replaceAll(`{${k}}`, v), n === 1 ? one : many), Date, Math, JSON, String,
    toast() {}, askFirst: async (text, yes) => { asked.push({ text, yes }); return answer; }, fmtTime: (t) => `at ${t}`,
    state: { features: ['own-pc', 'account-computer'], bots }, COMPUTER_PLACES: { linux: 'This machine', boat: 'External Virtual PC', own: 'Own PC' }, askMovePlace: async (to) => { copies.push(to); return copyAnswer; }, window: { refresh() {} },
    setInterval: (fn) => { tick = fn; return 1; }, clearInterval() {},
  });
  const from = settings.indexOf('const OWN_PC_POLL_MS');
  const to = settings.indexOf("// The account's bots with a computer move along");
  assert.ok(from > 0 && to > from);
  vm.runInContext(`${settings.slice(from, to)}; ownPcSection({});`, ctx);
  const settle = () => new Promise((r) => setImmediate(r));
  return { box, els, calls, asked, copies, puts, settle, tick: async () => { tick(); await settle(); } };
}

test("web: a botdot no PC can reach says so, and offers no line", async () => {
  const s = section({ 'GET /settings/own-pc': { linked: false, connected: false, reachable: false } });
  await s.settle();
  assert.match(s.box.innerHTML, /A PC can&#39;t reach your botdot yet\.|A PC can't reach your botdot yet\./);
  assert.doesNotMatch(s.box.innerHTML, /opc-add|curl/);
});

test('web: Add your own PC says what it means first, then shows the line, its script and its ten minutes, and turns to Connected by itself', async () => {
  const expires = new Date(Date.now() + 10 * 60_000).toISOString();
  const line = { line: 'curl -fsSL https://hq.example/connect/ann/abc | sudo sh', scriptUrl: 'https://hq.example/connect/ann/abc', expires };
  const s = section({
    'GET /settings/own-pc': [{ linked: false, connected: false, reachable: true },
      { linked: true, connected: true, since: expires, name: 'spare-pc', cpus: 4, memory: 8 * 1024 ** 3, reachable: true }],
    'POST /settings/own-pc/line': line,
  });
  await s.settle();
  assert.match(s.box.innerHTML, /id="opc-add">Add your own PC</);
  assert.doesNotMatch(s.box.innerHTML, /curl/, 'no line before the owner asks');

  s.els['#opc-add'].onclick();
  assert.match(s.box.innerHTML, /The bots will be root on this PC/, 'what it means, first');
  assert.match(s.box.innerHTML, /Ubuntu 24\.04 Server/);
  assert.doesNotMatch(s.box.innerHTML, /curl/);

  await s.els['#opc-show'].onclick();
  await s.settle();
  assert.ok(s.calls.includes('POST /settings/own-pc/line'));
  assert.match(s.box.innerHTML, /<code class="own-pc-line" id="opc-line">curl -fsSL https:\/\/hq\.example\/connect\/ann\/abc \| sudo sh<\/code>/);
  assert.match(s.box.innerHTML, /data-copy="curl -fsSL https:\/\/hq\.example\/connect\/ann\/abc \| sudo sh"/, 'a copy button with the line');
  assert.match(s.box.innerHTML, /<a href="https:\/\/hq\.example\/connect\/ann\/abc" download="botdot-connect\.sh"[^>]*>Download the script<\/a>/);
  assert.match(s.box.innerHTML, /id="opc-new">New line</);
  assert.match(s.els['#opc-left'].textContent, /^Expires in (10:00|9:5\d)$/, `the countdown: ${s.els['#opc-left'].textContent}`);
  assert.match(s.box.innerHTML, /Waiting for your PC…/);

  await s.tick(); // the PC linked meanwhile: the line is done with
  assert.match(s.box.innerHTML, /<b>Own PC<\/b><span class="bs-val">Connected<\/span>/);
  assert.match(s.box.innerHTML, /spare-pc · 4 CPUs · 8 GB/);
  assert.match(s.box.innerHTML, /id="opc-remove"/);
  assert.doesNotMatch(s.box.innerHTML, /curl|opc-line|opc-new/, 'no line once it linked');
});

test('web: a linked PC that is away says since when, and keeps Remove; Remove asks first and goes back to Add', async () => {
  const s = section({
    'GET /settings/own-pc': [{ linked: true, connected: false, awaySince: '2026-12-08T10:00:00.000Z', name: 'spare-pc', cpus: 4, memory: 8 * 1024 ** 3, reachable: true },
      { linked: false, connected: false, reachable: true }],
    'DELETE /settings/own-pc': { removed: true },
  });
  await s.settle();
  assert.match(s.box.innerHTML, /<span class="bs-val bs-warn">Away since at 2026-12-08T10:00:00\.000Z<\/span>/);
  assert.match(s.box.innerHTML, /spare-pc · 4 CPUs · 8 GB/);
  assert.match(s.box.innerHTML, /id="opc-remove"/);
  await s.els['#opc-remove'].onclick();
  await s.settle();
  assert.ok(s.calls.includes('DELETE /settings/own-pc'));
  assert.match(s.box.innerHTML, /id="opc-add">Add your own PC</);
});

test('web: an expired line says so instead of a time', async () => {
  const s = section({
    'GET /settings/own-pc': { linked: false, connected: false, reachable: true },
    'POST /settings/own-pc/line': { line: 'curl x | sudo sh', scriptUrl: 'https://hq.example/x', expires: new Date(Date.now() - 1000).toISOString() },
  });
  await s.settle();
  s.els['#opc-add'].onclick();
  await s.els['#opc-show'].onclick();
  await s.settle();
  assert.equal(s.els['#opc-left'].textContent, 'This line has expired.');
});

test('web: with a PC linked the owner chooses where the account\'s computer is, and is asked whether the files go along', async () => {
  const linked = { linked: true, connected: true, name: 'spare-pc', cpus: 4, memory: 8 * 1024 ** 3, reachable: true };
  const s = section({
    'GET /settings/own-pc': linked,
    'GET /settings/computer': [{ place: 'linux', ownKey: false, ownPc: true }, { place: 'own', ownKey: false, ownPc: true }],
    'PUT /settings/computer': { place: 'own' },
  }, { bots: [{ id: 'a', computer: 'linux' }], copyAnswer: true });
  await s.settle();
  assert.match(s.box.innerHTML, /<select id="opc-place" aria-label="Where"><option value="linux" selected>This machine<\/option><option value="own">Own PC<\/option><\/select>/, 'this machine and the PC; boat.dev needs the own key');
  const pick = s.els['#opc-place'];
  pick.value = 'own';
  await pick.onchange();
  await s.settle();
  assert.deepEqual(s.copies, ['own'], 'Copy files or Start empty, as for the other places');
  assert.equal(s.asked.length, 0);
  assert.deepEqual(s.puts, [{ place: 'own', moveFiles: true }]);
  assert.match(s.box.innerHTML, /<option value="own" selected>Own PC<\/option>/);
});

test('web: declining the move changes nothing, and a PC not linked has no place to choose', async () => {
  const s = section({
    'GET /settings/own-pc': { linked: true, connected: true, reachable: true },
    'GET /settings/computer': { place: 'own', ownKey: false, ownPc: true },
  }, { bots: [{ id: 'a', computer: 'own' }], copyAnswer: null });
  await s.settle();
  const pick = s.els['#opc-place'];
  pick.value = 'linux';
  await pick.onchange();
  assert.deepEqual(s.copies, ['linux']);
  assert.ok(!s.calls.includes('PUT /settings/computer'));
  const none = section({ 'GET /settings/own-pc': { linked: false, connected: false, reachable: true } });
  await none.settle();
  assert.doesNotMatch(none.box.innerHTML, /opc-place/);
});

// A move between two places asks to copy the files or start empty (ADR 091), the own PC one of three (ADR 332).
async function moveBetween(from, to, bots, extra = {}) {
  const linked = { linked: true, connected: true, reachable: true };
  const s = section({
    'GET /settings/own-pc': linked,
    'GET /settings/computer': [{ place: from, ownKey: true, ownPc: true }, { place: to, ownKey: true, ownPc: true }],
    'PUT /settings/computer': { place: to },
  }, { bots, ...extra });
  await s.settle();
  const pick = s.els['#opc-place'];
  pick.value = to;
  await pick.onchange();
  await s.settle();
  return s;
}

test('web: a move between this machine and boat.dev asks to copy the files, with a PC linked as without', async () => {
  for (const [from, to] of [['linux', 'boat'], ['boat', 'linux']]) {
    const s = await moveBetween(from, to, [{ id: 'a', computer: from }], { copyAnswer: true });
    assert.deepEqual(s.copies, [to], `${from} to ${to}: the question of the files`);
    assert.equal(s.asked.length, 0, 'no PC wording');
    assert.deepEqual(s.puts, [{ place: to, moveFiles: true }]);
  }
  const empty = await moveBetween('linux', 'boat', [{ id: 'a', computer: 'linux' }], { copyAnswer: false });
  assert.deepEqual(empty.puts, [{ place: 'boat', moveFiles: false }]);
  const none = await moveBetween('linux', 'boat', []);
  assert.deepEqual(none.copies, [], 'no bot with a computer: nothing to copy');
  assert.deepEqual(none.puts, [{ place: 'boat', moveFiles: false }]);
});

test('web: a move to or from the PC asks to copy the files like any other, and sends the answer', async () => {
  for (const [from, to] of [['linux', 'own'], ['own', 'linux'], ['boat', 'own'], ['own', 'boat']]) {
    const yes = await moveBetween(from, to, [{ id: 'a', computer: from }], { copyAnswer: true });
    assert.deepEqual(yes.copies, [to], `${from} to ${to}`);
    assert.equal(yes.asked.length, 0);
    assert.deepEqual(yes.puts, [{ place: to, moveFiles: true }]);
    const empty = await moveBetween(from, to, [{ id: 'a', computer: from }], { copyAnswer: false });
    assert.deepEqual(empty.puts, [{ place: to, moveFiles: false }]);
  }
  const none = await moveBetween('linux', 'own', []);
  assert.deepEqual(none.copies, [], 'no bot with a computer: nothing to copy');
  assert.deepEqual(none.puts, [{ place: 'own', moveFiles: false }]);
});

test('web: the heading of the question names where the files go, the own PC among them', () => {
  const m = /function askMovePlace\(to\) \{[\s\S]*?\n\}/.exec(settings)[0];
  assert.match(m, /own: tr\("Copy the bots' files to your own PC\?"\)/);
  assert.match(m, /boat: tr\("Copy the bots' files to the External Virtual PC\?"\)/);
});

test('web: Remove says how many bots move to the account\'s place first, and asks nothing extra when none work there', async () => {
  const linked = (bots) => ({ linked: true, connected: true, name: 'spare-pc', reachable: true, bots });
  const some = section({
    'GET /settings/own-pc': linked(2),
    'GET /settings/computer': { place: 'own', ownKey: false, ownPc: true },
    'DELETE /settings/own-pc': { removed: true, moved: 2 },
  });
  await some.settle();
  await some.els['#opc-remove'].onclick();
  assert.match(some.asked[0].text, /Remove this PC\? 2 bots will move to the account's computer \(This machine\), starting with empty folders; their files stay on your PC\./);
  assert.ok(some.calls.includes('DELETE /settings/own-pc'));
  const one = section({
    'GET /settings/own-pc': linked(1),
    'GET /settings/computer': { place: 'boat', ownKey: true, ownPc: true },
    'DELETE /settings/own-pc': { removed: true, moved: 1 },
  });
  await one.settle();
  await one.els['#opc-remove'].onclick();
  assert.match(one.asked[0].text, /1 bot will move to the account's computer \(External Virtual PC\), starting with empty folders; its files stay/);
  const none = section({
    'GET /settings/own-pc': linked(0),
    'GET /settings/computer': { place: 'linux', ownKey: false, ownPc: true },
    'DELETE /settings/own-pc': { removed: true, moved: 0 },
  });
  await none.settle();
  await none.els['#opc-remove'].onclick();
  assert.doesNotMatch(none.asked[0].text, /will move/);
});
