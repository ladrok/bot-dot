// Files on the web page (#603): public/files.js run against stand-ins. Folders first, dot-names too, sorted by
// name, date or size; an icon by kind and a folder's size as its items; what botdot keeps offers nothing that writes;
// Shift and Ctrl select as a file manager does; names are text; a delete asks first and names what goes; a move into
// another place names that place; a computer that is off is started only on a tap. The browser check is
// test/browser/files.cjs.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('vm');
const { read, cut, esc, words } = require('./web-page');

const LIST = {
  root: 'server', path: '', more: 0, readOnly: false,
  entries: [
    { name: 'notes', path: 'notes', type: 'folder', items: 14, at: '2026-10-20T07:00:00Z' },
    { name: '.cache', path: '.cache', type: 'folder', items: 2, at: '2026-10-22T07:00:00Z' },
    { name: 'uploads', path: 'uploads', type: 'folder', items: 3, at: '2026-10-19T07:00:00Z', protected: true },
    { name: 'b<script>.md', path: 'b<script>.md', type: 'file', size: 4096, at: '2026-10-21T07:00:00Z' },
    { name: 'prices.csv', path: 'prices.csv', type: 'file', size: 18000, at: '2026-10-18T07:00:00Z' },
    { name: 'acme.png', path: 'acme.png', type: 'file', size: 412000, at: '2026-10-23T07:00:00Z' },
    { name: 'CLAUDE.md', path: 'CLAUDE.md', type: 'file', size: 5, at: '2026-10-17T07:00:00Z', protected: true },
    { name: '.claude', path: '.claude', type: 'folder', items: 1, at: '2026-10-17T07:00:00Z', protected: true },
    { name: 'away', path: 'away', type: 'link', at: '2026-10-17T07:00:00Z' },
  ],
};

function page({ storage, answers = {}, features = ['files-explorer', 'document-viewer', 'projects'], confirmed = true, prompted = null, bots = [], computers = {}, fetch, document } = {}) {
  const calls = []; const toasts = []; const asked = [];
  const ctx = vm.createContext({
    api: async (url, opts = {}) => {
      calls.push([url, JSON.parse(JSON.stringify(opts))]);
      const key = Object.keys(answers).find((k) => url.startsWith(k));
      const a = key ? answers[key] : url.includes('/files') ? { files: [] } : url === '/projects' ? { projects: [] } : LIST;
      if (a instanceof Error) throw a;
      return typeof a === 'function' ? a(url, opts) : a;
    },
    esc, toast: (t, bad) => toasts.push([t, !!bad]), askFirst: async (t) => { asked.push(t); return confirmed; }, askName: async (t) => { asked.push(t); return prompted; },
    fmtSize: (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : n >= 1024 ? `${Math.round(n / 1024)} KB` : `${n} B`),
    state: { features, bots, computers }, Date, encodeURIComponent, setTimeout, clearTimeout, localStorage: storage || { getItem: () => null, setItem() {} },
    matchMedia: () => ({ matches: false }), fetch, statusWords: String, AiNotice: { allow: async () => {} }, ...(document ? { document } : {}), ...words,
  });
  vm.runInContext(cut('async function sendBytes', '// A message box grows'), ctx);
  vm.runInContext(`${read('files.js')}\nthis.Files = Files;`, ctx);
  return { F: ctx.Files, calls, toasts, asked };
}
const bot = { id: 'b1', name: 'News Monitor', computer: 'linux' };
const settle = () => new Promise((r) => setTimeout(r, 0));

test('web: index.html loads files.js and has its box; the chat head and the settings open it', () => {
  const html = read('index.html');
  assert.match(html, /<div id="files" class="fx hidden" aria-label="Files" data-t-aria-label><\/div>/);
  const scripts = [...html.matchAll(/<script src="\/([^"]+)"><\/script>/g)].map((m) => m[1]);
  assert.ok(scripts.indexOf('files.js') > scripts.indexOf('viewer.js'));
  assert.ok(!scripts.includes('workspace.js'), 'the old Workspace section is gone');
  assert.match(read('bot-chat.js'), /part\('bot-files'\)\.classList\.toggle\('hidden', !state\.features\.includes\('files-explorer'\)\)/);
  assert.match(read('bots.js'), /files\.onclick = \(\) => Files\.open\(b\)/);
  assert.match(read('settings.js'), /link\.onclick = \(\) => Files\.open\(chiefAsBot\(\)\)/);
});

test('web: folders first, dot-names too; by name, newest or largest', () => {
  const { F } = page();
  assert.deepEqual(F.sorted(LIST.entries.map((e) => ({ ...e }))).map((e) => e.name), ['.cache', '.claude', 'notes', 'uploads', 'acme.png', 'away', 'b<script>.md', 'CLAUDE.md', 'prices.csv']);
  assert.deepEqual(F.sorted(LIST.entries.map((e) => ({ ...e })), 'date').filter((e) => e.type !== 'folder').map((e) => e.name), ['acme.png', 'b<script>.md', 'prices.csv', 'away', 'CLAUDE.md']);
  assert.deepEqual(F.sorted(LIST.entries.map((e) => ({ ...e })), 'size').map((e) => e.name).slice(0, 3), ['notes', 'uploads', '.cache']);
  assert.equal(F.sizeOf(LIST.entries[0]), '14 items');
  assert.equal(F.sizeOf({ type: 'folder', items: 1 }), '1 item');
  assert.equal(F.sizeOf(LIST.entries[4]), '18 KB');
  assert.deepEqual(['notes', 'CLAUDE.md', 'prices.csv', 'acme.png', 'b<script>.md', 'away'].map((n) => F.kindOf(LIST.entries.find((e) => e.name === n))), ['folder', 'lock', 'sheet', 'image', 'doc', 'link']);
});

test('web: Files lists the folder as text, with a lock on what botdot keeps and nothing that writes on it', async () => {
  const { F, calls } = page();
  await F.open(bot);
  await settle();
  const c = F.now();
  const html = F.html(c);
  assert.ok(calls.some(([u]) => u === '/bots/b1/workspace?root=server&path='));
  assert.doesNotMatch(html, /<script>/);
  assert.match(html, /b&lt;script&gt;\.md/);
  assert.match(html, /data-path="CLAUDE\.md"[^>]*>.*?fx-k-lock/s);
  const can = (n) => F.canDo(c, LIST.entries.find((e) => e.name === n));
  assert.deepEqual({ ...can('CLAUDE.md') }, { open: true, rename: false, move: false, copy: true, download: true, keep: true, unpin: false, del: false });
  assert.deepEqual({ ...can('prices.csv') }, { open: true, rename: true, move: true, copy: true, download: true, keep: true, unpin: false, del: true });
  assert.equal(can('away').del, false, 'a link on botdot is never changed');
  assert.equal(can('uploads').del, false);
  assert.match(html, /On botdot/);
  assert.match(html, /Computer/);
  assert.match(html, /New project/);
  assert.match(html, /Kept in mind/);
});

test('web: Shift selects a range, Ctrl one more, a plain click one alone', () => {
  const { F } = page();
  const paths = ['a', 'b', 'c', 'd'];
  const one = F.rangeSelect(paths, new Set(['a']), 'a', 'c');
  assert.deepEqual([...one], ['c']);
  assert.deepEqual([...F.rangeSelect(paths, new Set(['b']), 'b', 'd', { range: true })].sort(), ['b', 'c', 'd']);
  assert.deepEqual([...F.rangeSelect(paths, new Set(['b']), 'b', 'd', { toggle: true })].sort(), ['b', 'd']);
  assert.deepEqual([...F.rangeSelect(paths, new Set(['b', 'd']), 'b', 'd', { toggle: true })], ['b']);
});

test('web: a delete asks first and names what goes; declined, nothing is deleted', async () => {
  const { F, calls, asked } = page({ answers: { '/bots/b1/workspace/count': { type: 'folder', files: 12, folders: 2, capped: false } }, confirmed: false });
  await F.open(bot);
  await settle();
  const c = F.now();
  c.sel = new Set(['notes']);
  await F.act({ dataset: { fx: 'delete' }, closest: () => null });
  assert.deepEqual(asked, ['Delete the folder notes? It holds 12 files and 2 folders, which go with it. This can\'t be undone.\n\nOn botdot'], 'and the place it is in');
  assert.ok(!calls.some(([, o]) => o.method === 'DELETE'));
});

// A gate: what waits on it goes on once it is opened.
const gate = () => { let open; const held = new Promise((r) => { open = r; }); return { held, open }; };

test('web: a delete goes to the place it was started in, says how far it is, and leaves the place opened meanwhile alone (#2625)', async () => {
  const first = gate(); let held = false;
  const { F, calls, asked, toasts } = page({ answers: { '/bots/b1/workspace?root=computer': (url, opts) => (opts.method === 'DELETE' && !held ? ((held = true), first.held) : LIST) } });
  await F.open(bot, { place: { root: 'computer' }, path: 'docs/2026' });
  await settle();
  const c = F.now();
  c.sel = new Set(['prices.csv', 'acme.png']);
  const going = F.act({ dataset: { fx: 'delete' }, closest: () => null });
  await settle();
  assert.match(asked[0], /\n\nComputer \/ docs \/ 2026$/, 'the question names the place');
  assert.match(F.html(c), /class="faint fx-busy" role="status">Deleting 1 of 2</);
  assert.equal(c.sel.size, 0, 'what goes is no longer picked');
  await F.act({ dataset: { fx: 'place', root: 'server' }, closest: () => null });
  c.sel = new Set(['prices.csv']);
  const listed = calls.length;
  first.open({});
  await going;
  const after = calls.slice(listed);
  assert.deepEqual(calls.filter(([, o]) => o.method === 'DELETE').map(([u]) => u), ['acme.png', 'prices.csv'].map((n) => `/bots/b1/workspace?root=computer&path=${n}`));
  assert.ok(after.every(([, o]) => o.method === 'DELETE'), 'the place open now is not read again');
  assert.deepEqual([...c.sel], ['prices.csv'], 'and keeps its selection');
  assert.doesNotMatch(F.html(c), /Deleting/);
  assert.deepEqual(toasts, [['Deleted 2 items', false]]);
});

test('web: a single delete goes to the place it was asked in, though another opened while it was counted (#2625)', async () => {
  const count = gate();
  const { F, calls, asked } = page({ answers: { '/bots/b1/workspace/count': () => count.held } });
  await F.open(bot, { place: { root: 'computer' }, path: '' });
  await settle();
  F.now().sel = new Set(['prices.csv']);
  const going = F.act({ dataset: { fx: 'delete' }, closest: () => null });
  await F.act({ dataset: { fx: 'place', root: 'server' }, closest: () => null });
  count.open({ type: 'file', files: 1, folders: 0 });
  await going;
  assert.match(asked[0], /\n\nComputer$/);
  assert.deepEqual(calls.filter(([, o]) => o.method === 'DELETE').map(([u]) => u), ['/bots/b1/workspace?root=computer&path=prices.csv']);
});

// The page's box, as far as Files' own listeners need it: a change of its file inputs is an upload.
function boxed(opts) {
  const on = {}; const none = { add() {}, remove() {}, toggle() {}, contains: () => false };
  const el = { classList: none, dataset: {}, innerHTML: '', querySelector: () => null, addEventListener: (t, f) => { on[t] = f; }, contains: () => false };
  const p = page({ ...opts, document: { getElementById: (id) => (id === 'files' ? el : null), body: { classList: none }, addEventListener() {}, activeElement: null } });
  return { ...p, picked: (which, files) => on.change({ target: { files, value: 'x', matches: (s) => s === `[data-fx-${which}]` } }) };
}
test('web: Files closed and opened again still says how far a delete is, and reads its folder when it ends (#2625)', async () => {
  const first = gate();
  const { F, calls } = boxed({ answers: { '/bots/b1/workspace?root=server': (url, opts) => (opts.method === 'DELETE' ? first.held : LIST) } });
  await F.open(bot);
  await settle();
  F.now().sel = new Set(['prices.csv', 'acme.png']);
  const going = F.act({ dataset: { fx: 'delete' }, closest: () => null });
  await settle();
  F.close();
  await F.open({ id: 'b2', name: 'Other', computer: 'linux' });
  assert.doesNotMatch(F.html(F.now()), /Deleting/, "not in another bot's");
  await F.open(bot);
  assert.match(F.html(F.now()), /Deleting 1 of 2/);
  const reads = () => calls.filter(([u, o]) => u === '/bots/b1/workspace?root=server&path=' && !o.method).length;
  const before = reads();
  first.open({});
  await going;
  assert.equal(reads(), before + 1);
  assert.doesNotMatch(F.html(F.now()), /Deleting/);
});

for (const [which, files, sent] of [
  ['files', [{ name: 'a.txt', size: 1 }, { name: 'b.txt', size: 1 }], ['path=docs', 'path=docs']],
  ['folder', [{ name: 'a.txt', size: 1, webkitRelativePath: 'site/a.txt' }, { name: 'b.css', size: 1, webkitRelativePath: 'site/css/b.css' }], ['path=site%20(2)&folders=1', 'path=site%20(2)%2Fcss&folders=1']],
]) {
  test(`web: an upload of ${which === 'files' ? 'files' : 'a folder'} goes on into the place it was started in (#2625)`, async () => {
    const first = gate(); const uploads = [];
    const { F, calls, picked } = boxed({
      answers: { '/bots/b1/workspace/folder': { path: 'site (2)' } },
      fetch: async (url) => { uploads.push(url); if (uploads.length === 1) await first.held; return { ok: true, json: async () => ({}) }; },
    });
    await F.open(bot, { place: { root: 'computer' }, path: 'docs' });
    await settle();
    picked(which, files);
    await settle();
    assert.equal(uploads.length, 1);
    await F.act({ dataset: { fx: 'place', root: 'server' }, closest: () => null });
    F.now().sel = new Set(['prices.csv']);
    const listed = calls.length;
    first.open();
    await settle(); await settle();
    assert.deepEqual(uploads, sent.map((q) => `/api/bots/b1/workspace/upload?root=computer&${q}`));
    assert.equal(calls.length, listed, 'the place open now is not read again');
    assert.equal(F.now().sel.size, 1);
    assert.doesNotMatch(F.html(F.now()), /Uploading/);
    if (which === 'folder') assert.deepEqual(calls.find(([u]) => u.includes('/folder')), ['/bots/b1/workspace/folder?root=computer', { method: 'POST', body: { path: 'docs', name: 'site', free: true } }]);
  });
}

test('web: Move to… into a project sends the place; within this place it does not', async () => {
  const { F, calls } = page({ answers: { '/projects': { projects: [{ name: 'Website', bots: ['b1'] }] } } });
  await F.open(bot);
  await settle();
  const c = F.now();
  c.sel = new Set(['prices.csv']);
  await F.act({ dataset: { fx: 'move-to' }, closest: () => null });
  c.dialog.to = { root: 'project', project: 'Website', path: 'data' };
  await F.act({ dataset: { fx: 'dialog-go' }, closest: () => null });
  c.sel = new Set(['acme.png']);
  await F.act({ dataset: { fx: 'copy-to' }, closest: () => null });
  c.dialog.to = { root: 'server', path: 'notes' };
  await F.act({ dataset: { fx: 'dialog-go' }, closest: () => null });
  const posts = calls.filter(([, o]) => o.method === 'POST').map(([u, o]) => [u, o.body]);
  assert.deepEqual(posts, [
    ['/bots/b1/workspace/move?root=server', { from: 'prices.csv', into: 'data', place: { root: 'project', project: 'Website' } }],
    ['/bots/b1/workspace/copy?root=server', { from: 'acme.png', into: 'notes' }],
  ]);
});

test('web: a move that may have left something on the computer says so in place of "Moved" (#2627)', async () => {
  const left = 'prices.csv is on botdot now. Some of it may still be on the computer.';
  const { F, toasts } = page({ answers: { '/bots/b1/workspace/move': { ok: true, path: 'prices.csv', root: 'server', left } } });
  await F.open(bot);
  await settle();
  const c = F.now();
  c.sel = new Set(['prices.csv']);
  await F.act({ dataset: { fx: 'move-to' }, closest: () => null });
  c.dialog.to = { root: 'server', path: 'notes' };
  await F.act({ dataset: { fx: 'dialog-go' }, closest: () => null });
  assert.deepEqual(toasts, [[left, false]]);
});

test('web: the computer off shows Start the computer, and only a tap starts it', async () => {
  const off = Object.assign(new Error('The computer is off.'), { status: 409, state: 'computer-off' });
  const { F, calls } = page({ answers: { '/bots/b1/workspace?root=computer': off } });
  await F.open(bot);
  await settle();
  await F.act({ dataset: { fx: 'place', root: 'computer' }, closest: () => null });
  assert.match(F.html(F.now()), /Start the computer/);
  assert.ok(!calls.some(([u]) => u.endsWith('/computer')), 'nothing started');
  await F.act({ dataset: { fx: 'start' }, closest: () => null, disabled: false });
  assert.ok(calls.some(([u, o]) => u === '/bots/b1/computer' && o.body.action === 'start'));
});

test("web: a bot on the own PC has the Computer place there; while the PC is away it says so and offers nothing to start (ADR 334)", async () => {
  const pcBot = { id: 'b2', name: 'Desk Worker', computer: 'own' };
  const away = Object.assign(new Error('Your own PC is away since 2026-12-08 10:00 UTC.'), { status: 409, state: 'pc-away' });
  const { F, calls } = page({ answers: { '/bots/b2/workspace?root=computer': away } });
  await F.open(pcBot);
  await settle();
  assert.equal(JSON.stringify(F.places(F.now()).map((p) => p.root)), JSON.stringify(['server', 'computer']));
  await F.act({ dataset: { fx: 'place', root: 'computer' }, closest: () => null });
  const html = F.html(F.now());
  assert.match(html, /Your own PC is away\./);
  assert.doesNotMatch(html, /Start the computer|The computer is off/, 'nothing to start from here');
  assert.ok(!calls.some(([u]) => u.endsWith('/computer')), 'nothing started');
});

test('web: a bot on the Boat PC has the Computer place once the server reaches it, with Start and no project folder (#1747)', async () => {
  const boatBot = { id: 'b3', name: 'Boat Worker', computer: 'boat' };
  const off = Object.assign(new Error('The computer is off. Start it to see its files.'), { status: 409, state: 'computer-off' });
  const roots = (F) => JSON.stringify(F.places(F.now()).map((p) => p.root));
  const old = page();
  await old.F.open(boatBot);
  await settle();
  assert.equal(roots(old.F), JSON.stringify(['server']), 'an older server refuses it: not offered');
  const { F, calls } = page({ features: ['files-explorer', 'document-viewer', 'projects', 'boat-files'], answers: { '/bots/b3/workspace?root=computer': off } });
  await F.open(boatBot);
  await settle();
  assert.equal(roots(F), JSON.stringify(['server', 'computer']));
  await F.act({ dataset: { fx: 'place', root: 'computer' }, closest: () => null });
  assert.match(F.html(F.now()), /Start the computer/);
  assert.doesNotMatch(F.html(F.now()), /New project/);
  assert.ok(!calls.some(([u]) => u === '/projects' || u.endsWith('/computer')), 'no projects asked for, nothing started');
});

test('web: a dropped folder keeps its tree inside the folder made for it', () => {
  const { F } = page();
  const plan = F.folderPlan([{ file: { name: 'a.css' }, rel: 'site/css/a.css' }, { file: { name: 'i.html' }, rel: 'site/i.html' }], 'site (2)');
  assert.deepEqual(plan.map((x) => x.dir), ['site (2)/css', 'site (2)']);
});

test("web: a project's folder (#702) opens alone, at its top, under the project's letter, with no other place", async () => {
  const { F, calls } = page({ answers: { '/projects/Fernhill%20Shop/workspace': { ...LIST, root: 'project' } } });
  await F.openFolder({ folder: 'Fernhill Shop', name: 'Fernhill', color: '#34c759' });
  await settle();
  const c = F.now();
  assert.ok(calls.some(([u]) => u === '/projects/Fernhill%20Shop/workspace?root=project&project=Fernhill%20Shop&path='), JSON.stringify(calls.map((x) => x[0])));
  assert.ok(!calls.some(([u]) => u.includes('/files') || u === '/projects'), 'no kept files and no other projects');
  const html = F.html(c);
  assert.match(html, /class="fx-letter" style="--c:#34c759">F</);
  assert.doesNotMatch(html, /On botdot|Kept in mind|New project/);
  assert.equal(JSON.stringify(F.places(c)), JSON.stringify([{ root: 'project', project: 'Fernhill Shop' }]));
  assert.equal(F.canDo(c, LIST.entries.find((e) => e.name === 'prices.csv')).del, true);
  assert.equal(F.canDo(c, LIST.entries.find((e) => e.name === 'prices.csv')).keep, false);
});

test('a different account opening the Chief’s Files gets no old pinned folder names', async () => {
  const store = new Map([['botdot-files-pins:_chief', JSON.stringify([{ root: 'server', path: 'Private' }])]]);
  const storage = { getItem: k => store.get(k), setItem: (k, v) => store.set(k, v), removeItem: k => store.delete(k) };
  const chief = { id: '_chief', base: '/chief', name: 'Chief' };
  const a = page({ storage }).F;
  await a.open(chief);
  assert.doesNotMatch(a.html(a.now()), /Private/);
  a.now().sel = new Set(['notes']);
  await a.act({ dataset: { fx: 'pin-folder' } });
  await a.open(chief);
  assert.equal(a.now().pins.length, 1);
  const b = page({ storage }).F;
  await b.open(chief);
  assert.equal(b.now().pins.length, 0);
});
