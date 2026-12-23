// The owner's Files on a Boat PC, and a file dropped onto its screen (#1747): the bot's folder there is listed, uploaded
// into and changed by the routes and scripts of the account's computer, through boat.dev's command and file API. The machine
// is never started for it, the account's computer never stands in, and a transfer that broke off leaves nothing. boat.dev is
// a stand-in (fixtures/fake-boat-http.js); on Linux its machine really runs botdot's scripts, in a folder of the test's own.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { startServer, writeData, readData, waitFor } = require('./helpers');
const { onLinux } = require('./linux');
const { fakeBoatHttp } = require('./fixtures/fake-boat-http');
const uploads = require('../lib/uploads');

const OWN = 'boat_ownkey1234567890';
const MB = 1024 * 1024;
let srv, boat, dir, home;
const landed = []; // what botdot's upload script was given on the machine: { id, name, folder, data }
let out = ''; // what the next other script prints there

// The machine without a shell: it knows botdot's two ways of running a script for Files, and answers for them.
const UPLOAD = /\/tmp\/botdot-upload-[0-9a-f]{16}/;
const SCRIPT = /\/tmp\/botdot-files-[0-9a-f]{16}/;
const unquoted = (s) => s.replaceAll("'\\''", "'");
function played(command, { id, files }) {
  const tmp = command.match(UPLOAD)?.[0];
  if (tmp) {
    const data = files.get(tmp) || (command.startsWith(`: > ${tmp}`) ? Buffer.alloc(0) : null);
    files.delete(tmp);
    if (command.startsWith('rm ')) return {};
    if (data?.length !== Number(command.match(/ = (\d+) \]/)[1])) return { exitCode: 5, stderr: 'the file did not arrive whole' };
    const script = unquoted(command);
    const name = script.match(/^n='(.*)'$/m)[1].replaceAll("'\\''", "'");
    landed.push({ id, name, folder: script.match(/realpath -e -- '([^']+)'/)[1], data });
    return { stdout: `ok ${name}\n` };
  }
  const to = command.match(SCRIPT)?.[0];
  if (!to || command.startsWith('rm ')) { if (to) files.delete(to); return null; }
  const bytes = Buffer.from(out);
  if (bytes.length > 4 * MB) { files.set(to, bytes); return { stdout: `${bytes.length}\n` }; }
  return { stdout: `${bytes.length}\n${bytes.toString('base64')}` };
}
// The machine with one (Linux): the same commands, really run, its /home/user a folder of the test's.
function run(command, { files }) {
  if (!UPLOAD.test(command) && !SCRIPT.test(command)) return null;
  for (const [f, bytes] of files) if (UPLOAD.test(f)) { fs.writeFileSync(f, bytes); files.delete(f); }
  const r = spawnSync('bash', ['-c', command.replaceAll('/home/user', home)], { encoding: 'utf8', maxBuffer: 64 * MB });
  const f = command.match(SCRIPT)?.[0];
  if (f && fs.existsSync(f)) files.set(f, fs.readFileSync(f)); else if (f) files.delete(f);
  return { exitCode: r.status, stdout: r.stdout, stderr: r.stderr };
}

before(async () => {
  boat = await fakeBoatHttp();
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-boat-files-'));
  home = path.join(fs.realpathSync(dir), 'home');
  fs.mkdirSync(path.join(dir, 'data'), { recursive: true });
  const bot = (id, extra = {}) => ({ id, name: id, prompt: 'Build things.', allowedTools: ['Read'], computer: 'boat', computerPlace: 'boat', jobs: [], ...extra });
  writeData(path.join(dir, 'data', 'bots.json'), [bot('ann'), bot('bea'), bot('cy')]);
  srv = await startServer({ dir, env: { BOT_DOT_BOAT_URL: boat.url } });
  assert.equal((await srv.api('/settings/boat-key', { method: 'PUT', body: { key: OWN } })).status, 200);
  assert.equal((await srv.api('/bots/cy', { method: 'PUT', body: { boatOwnMachine: true } })).status, 200);
});
after(async () => { await srv.stop(); boat.close(); fs.rmSync(dir, { recursive: true, force: true }); });
// Each test begins with a machine that has nothing of Files in /tmp: what a failed one left is not found by the next.
beforeEach(() => {
  Object.assign(boat.state, { run: played, answer: null, fail: null, cut: null });
  landed.length = 0;
  out = '';
  for (const f of boat.files.keys()) if (UPLOAD.test(f) || SCRIPT.test(f)) boat.files.delete(f);
});

const ws = (bot, rest) => `/bots/${bot}/workspace${rest}`;
const upload = async (bot, name, bytes, { query = '', headers = {} } = {}) => {
  const res = await fetch(`${srv.base}/api${ws(bot, `/upload?root=computer${query}`)}`, { method: 'POST', headers: { 'X-Bot-Dot': '1', 'X-File-Name': encodeURIComponent(name), 'Content-Type': 'application/octet-stream', ...headers }, body: bytes });
  return { status: res.status, data: await res.json() };
};
const start = (bot) => srv.api(`/bots/${bot}/computer`, { method: 'POST', body: { action: 'start' } });
const machineOf = (bot) => readData(srv.data, 'boat-machines.json')[bot].id;
// What went to boat.dev since, but for the screen kit, which a machine that starts gets in the background.
const sent = (from) => boat.seen.slice(from).filter((s) => s.path !== '/me' && !JSON.stringify(s.body || '').includes('/tmp/botdot-kit-'));

test('a machine that is not up takes nothing and is not started; Start starts it, and only it', async () => {
  assert.ok((await srv.api('/version')).data.features.includes('boat-files'));
  const from = boat.seen.length;
  const r = await upload('ann', 'a.txt', 'hello');
  assert.deepEqual([r.status, r.data], [409, { error: 'The computer is off. Start it to upload into it.', state: 'computer-off' }]);
  const l = await srv.api(ws('ann', '?root=computer&path='));
  assert.deepEqual([l.status, l.data.state], [409, 'computer-off']);
  assert.deepEqual(sent(from), [], 'boat.dev was asked nothing');

  assert.deepEqual((await start('ann')).data, { state: 'running' });
  assert.equal((await upload('ann', 'a.txt', 'hello')).status, 201);
  assert.equal((await upload('cy', 'a.txt', 'hello')).status, 409, "a bot with a machine of its own isn't on this one");
});

test("each bot's file lands in its own folder: on the shared machine beside the others', on its own machine at the top", async () => {
  assert.equal((await start('cy')).status, 200);
  for (const bot of ['ann', 'bea', 'cy']) {
    const r = await upload(bot, 'Q3 report.txt', bot);
    assert.deepEqual([r.status, r.data], [201, { name: 'Q3 report.txt', path: 'Q3 report.txt', size: bot.length }]);
  }
  const shared = machineOf('@account'); const own = machineOf('cy');
  assert.notEqual(shared, own);
  assert.deepEqual(landed.map((f) => [f.id, f.folder, f.data.toString()]), [
    [shared, '/home/user/workspace/ann', 'ann'], [shared, '/home/user/workspace/bea', 'bea'], [own, '/home/user', 'cy'],
  ]);
});

test('an empty file, and one over 5 MiB by an address of its own that gets no key and is in no log', async () => {
  let from = boat.seen.length;
  assert.deepEqual((await upload('ann', 'empty.txt', '')).data, { name: 'empty.txt', path: 'empty.txt', size: 0 });
  assert.equal(landed[0].data.length, 0);
  assert.ok(!sent(from).some((s) => s.path.endsWith('/files')), 'nothing to send');

  from = boat.seen.length;
  const big = Buffer.alloc(uploads.MAX_BYTES, 'x');
  assert.equal((await upload('ann', 'big.bin', big)).data.size, big.length, 'the limit itself passes');
  assert.ok(landed[1].data.equals(big));
  const put = sent(from).find((s) => s.path === '/signed');
  assert.deepEqual([put.method, put.key, put.size], ['PUT', '', big.length]);
  assert.ok(!srv.log.join('').includes('/signed/'), 'the address is a secret');

  from = boat.seen.length;
  const over = await upload('ann', 'over.bin', Buffer.alloc(uploads.MAX_BYTES + 1));
  assert.deepEqual([over.status, over.data.error], [413, 'That file is over 25 MB.']);
  assert.deepEqual(sent(from), [], 'nothing of it went to the machine');
});

test('a transfer that breaks off leaves nothing in the folder and nothing in /tmp, small or large', async () => {
  for (const size of [1000, 6 * MB]) {
    boat.state.cut = 10; // boat.dev says it is there, and it is not whole
    let r = await upload('ann', 'cut.bin', Buffer.alloc(size, 'x'));
    assert.deepEqual([r.status, r.data.error], [502, "Couldn't do it on the computer."]);
    boat.state.cut = null;
    boat.state.fail = { status: 504, code: 'sandbox_unresponsive' };
    r = await upload('ann', 'cut.bin', Buffer.alloc(size, 'x'));
    assert.deepEqual([r.status], [502], JSON.stringify(r.data));
    boat.state.fail = null;
  }
  boat.state.run = (command, x) => { if (UPLOAD.test(command) && !command.startsWith('rm ')) { boat.state.fail = null; return { timedOut: true, exitCode: null }; } return played(command, x); };
  assert.equal((await upload('ann', 'cut.bin', 'hello')).status, 502, 'the script itself gave no answer');
  assert.deepEqual(landed, []);
  // The owner has the answer at once: the file of a script that gave none is removed by a command botdot doesn't wait for. It is
  // waited for here, and not only looked at: in the next test boat.dev refuses every command, that one too (#1747).
  await waitFor(() => ![...boat.files.keys()].some((f) => UPLOAD.test(f)), { what: 'the upload to be gone from /tmp' });
});

test("a key boat.dev doesn't take, and boat.dev away, are said in plain words, in the account's language", async (t) => {
  t.after(() => srv.api('/settings', { method: 'PUT', body: { language: 'en' } }));
  boat.state.answer = { status: 401, code: 'unauthorized' };
  let r = await upload('ann', 'a.txt', 'hello');
  assert.deepEqual([r.status, r.data.state], [502, 'boat-key']);
  assert.match(r.data.error, /^boat\.dev didn't accept the key of this Boat PC, so nothing was done there\./);
  boat.state.answer = { status: 504, code: 'sandbox_unresponsive' };
  r = await upload('ann', 'a.txt', 'hello');
  assert.deepEqual([r.status, r.data], [502, { error: "The Boat PC can't be reached right now. Try again in a moment.", state: 'boat-unreachable' }]);
  await srv.api('/settings', { method: 'PUT', body: { language: 'pl' } });
  const pl = (await upload('ann', 'a.txt', 'hello')).data;
  assert.equal(pl.state, 'boat-unreachable');
  assert.equal(pl.error, require('../lib/i18n/pl/server.json')["The Boat PC can't be reached right now. Try again in a moment."]);
  assert.deepEqual(landed, []);
});

test('a machine that stopped under botdot is off from then on, and Start brings it back', async () => {
  boat.state.halt.add(machineOf('@account'));
  const first = boat.seen.length;
  const r = await upload('ann', 'a.txt', 'hello');
  assert.deepEqual([r.status, r.data], [409, { error: 'The computer is off. Start it and try again.', state: 'computer-off' }]);
  const from = boat.seen.length;
  assert.equal((await upload('ann', 'a.txt', 'hello')).status, 409);
  assert.deepEqual(sent(from), [], 'known to be off now');
  assert.deepEqual(sent(first).map((s) => s.method), ['PUT'], 'not asked to remove a file it never took');
  assert.deepEqual(landed, []);
  assert.equal((await start('ann')).status, 200);
  assert.equal((await upload('ann', 'a.txt', 'hello')).status, 201);
});

test('the owner alone; no other place; no path out of the folder; no project folder there', async () => {
  const from = boat.seen.length;
  const chief = await srv.asChief(ws('ann', '?root=computer&path='));
  assert.equal(chief.status, 403);
  assert.equal((await upload('nobody', 'a.txt', 'x')).status, 404);
  for (const p of ['../bea', '/etc', '~/x', 'a/../../bea', '..\\bea']) assert.equal((await upload('ann', 'a.txt', 'x', { query: `&path=${encodeURIComponent(p)}` })).status, 403, p);
  assert.deepEqual(sent(from), [], 'none of it reached the machine');
  assert.equal((await srv.api(ws('ann', '?root=project&project=Website&path='))).status, 404);
  // A name is a name: what looks like a path in it, a quote or a command stays in it.
  for (const name of ["it's $(id) `id` \"x\".txt", '-rf', 'żółć 🚤.txt']) assert.equal((await upload('ann', name, 'x')).data.name, name);
  await upload('ann', '../../etc/passwd', 'x');
  assert.ok(landed.every((f) => f.folder === '/home/user/workspace/ann' && !f.name.includes('/')), JSON.stringify(landed.map((f) => f.name)));
});

test('the folder is listed whole, however long the answer, and names of any bytes', async () => {
  out = 'ok 2\nd/1/1760000000/docs\0f/5/1760000000.0/żółć.txt\0';
  const l = await srv.api(ws('ann', '?root=computer&path='));
  assert.deepEqual(l.data.entries.map((e) => e.name), ['docs', 'żółć.txt']);
  // More than boat.dev hands on in a command's answer: read as a file of the machine.
  const from = boat.seen.length;
  out = `ok 1\nf/5/1760000000.0/${'a'.repeat(100)}\0${'\0'.repeat(5 * MB)}`;
  assert.equal((await srv.api(ws('ann', '?root=computer&path='))).data.entries.length, 1);
  assert.deepEqual(sent(from).filter((s) => s.path === '/signed').map((s) => [s.method, s.key]), [['GET', '']]);
  await waitFor(() => ![...boat.files.keys()].some((f) => SCRIPT.test(f)), { what: 'the answer to be gone from the machine' });
});

test('a listing that boat.dev gave up on leaves nothing in /tmp, whatever of the answer came', async () => {
  const gaveUp = [
    { timedOut: true, exitCode: null }, // before the script had written its size
    { timedOut: true, exitCode: null, stdout: '12\nb2sgM' }, // in the middle of the answer
    { exitCode: null }, // no end of it is known
    { exitCode: 137 }, // killed there, with nothing said
    { exitCode: 137, stdout: '12\nb2sgM' }, // or in the middle of its answer
  ];
  for (const answer of gaveUp) {
    let left = null;
    boat.state.run = (command, x) => {
      const to = command.match(SCRIPT)?.[0];
      if (!to || command.startsWith('rm ')) return played(command, x);
      left = to;
      boat.files.set(to, Buffer.from('half a list'));
      return answer;
    };
    assert.equal((await srv.api(ws('ann', '?root=computer&path='))).status, 502, JSON.stringify(answer));
    assert.ok(left, 'the script had begun');
    await waitFor(() => !boat.files.has(left), { what: `the file to be gone after ${JSON.stringify(answer)}` });
  }
});

test("the address of the screen's stream comes with what a drop onto it needs", async () => {
  boat.state.desktopUrl = 'https://stream.example/desk';
  const d = await srv.api('/bots/ann/computer/desktop', { method: 'POST', body: {} });
  assert.deepEqual([d.data.state, d.data.drop.bot, d.data.drop.maxBytes, d.data.drop.maxFiles], ['running', 'ann', uploads.MAX_BYTES, uploads.MAX_FILES], JSON.stringify(d.data));
});

test('on the machine itself: never over a file, odd names kept, links and paths refused, what is there listed, moved and deleted', onLinux('the scripts use GNU tools'), async () => {
  boat.state.run = run;
  const at = path.join(home, 'workspace', 'ann');
  const names = ["it's $(id) `id` \"x\".txt", '-rf', 'żółć 🚤.txt', 'report.txt', 'report.txt', 'empty'];
  const saved = [];
  for (const [i, name] of names.entries()) saved.push((await upload('ann', name, name === 'empty' ? '' : `n${i}`)).data.name);
  assert.deepEqual(saved, [...names.slice(0, 4), 'report (2).txt', 'empty']);
  assert.deepEqual(fs.readdirSync(at).sort(), [...saved].sort());
  assert.equal(fs.readFileSync(path.join(at, 'report.txt'), 'utf8'), 'n3');
  assert.equal(fs.readFileSync(path.join(at, 'report (2).txt'), 'utf8'), 'n4');
  const big = Buffer.alloc(6 * MB, 'z');
  assert.equal((await upload('ann', 'big.bin', big, { query: '&path=deep/er&folders=1' })).status, 201);
  assert.ok(fs.readFileSync(path.join(at, 'deep', 'er', 'big.bin')).equals(big));

  boat.state.cut = 5;
  assert.equal((await upload('ann', 'cut.bin', big)).status, 502);
  boat.state.cut = null;
  assert.ok(!fs.existsSync(path.join(at, 'cut.bin')));

  fs.symlinkSync(home, path.join(at, 'out'));
  assert.equal((await upload('ann', 'x', 'x', { query: '&path=out' })).status, 403, 'not through a link');
  const l = await srv.api(ws('ann', '?root=computer&path='));
  assert.deepEqual(l.data.entries.map((e) => [e.name, e.type]).filter(([n]) => ['deep', 'out', 'żółć 🚤.txt'].includes(n)).sort(), [['deep', 'folder'], ['out', 'link'], ['żółć 🚤.txt', 'file']].sort());
  assert.equal((await srv.api(ws('ann', '/file?root=computer&path=report.txt&view=1'))).data.text, 'n3');
  // An HTML page is shown with what is beside it, packed there; a name in it is only a name.
  fs.mkdirSync(path.join(at, "it's a page"));
  fs.writeFileSync(path.join(at, "it's a page", 'index.html'), '<link rel="stylesheet" href="a.css"><p>hi');
  fs.writeFileSync(path.join(at, "it's a page", 'a.css'), 'p{color:#123456}');
  const view = await srv.api(ws('ann', `/file?root=computer&path=${encodeURIComponent("it's a page/index.html")}&view=1`), { headers: { 'X-Botdot-Sites': 'https://sandbox.example', 'X-Botdot-Account': 'tester' } });
  assert.equal(view.data.preview?.bundle, true, JSON.stringify(view.data));
  assert.equal((await srv.api(ws('ann', '/move?root=computer'), { method: 'POST', body: { from: 'report.txt', to: 'deep/r.txt' } })).status, 200);
  // The large file goes to botdot whole: over boat.dev's 4 MiB in one answer, so by an address of its own.
  assert.equal((await srv.api(ws('ann', '/copy?root=computer'), { method: 'POST', body: { from: 'deep/er/big.bin', into: '', place: { root: 'server' } } })).status, 201);
  assert.ok(fs.readFileSync(path.join(srv.data, 'workspaces', 'ann', 'big.bin')).equals(big));
  assert.equal((await srv.api(ws('ann', '/copy?root=server'), { method: 'POST', body: { from: 'big.bin', into: '', place: { root: 'computer' } } })).status, 201);
  assert.ok(fs.readFileSync(path.join(at, 'big.bin')).equals(big));
  assert.equal((await srv.api(ws('ann', '?root=computer&path=deep'), { method: 'DELETE' })).status, 200);
  assert.ok(!fs.existsSync(path.join(at, 'deep')));
  const found = await srv.api(ws('ann', '/search?root=all&q=report'));
  assert.deepEqual(found.data.results.map((h) => [h.root, h.name]), [['computer', 'report (2).txt']]);
  // The answer that went by an address of its own is removed there after it was read, with a command botdot doesn't wait for.
  await waitFor(() => !fs.readdirSync('/tmp').some((f) => /^botdot-(upload|files)-/.test(f)), { what: 'nothing of Files to be left in /tmp' });
});

test('on the machine itself: a folder whose packing was cut off half way leaves nothing in /tmp', onLinux('the scripts use GNU tools'), async (t) => {
  assert.equal((await start('ann')).status, 200);
  // A tar that writes half of its file, says where, and then ends the script it is in, or with it all that botdot started.
  const bin = path.join(dir, 'half-tar');
  const wrote = path.join(dir, 'half-tar.wrote');
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'tar'), `#!/bin/bash
while [ "$1" != -cf ]; do shift; done
echo half > "$2"; echo "$2" >> '${wrote}'
up() { awk '/^PPid/ { print $2 }' "/proc/$1/status"; }
limit=$(up $PPID)
[ "$CUT" = script ] && kill -9 $PPID || kill -9 $(up $limit) $limit $PPID
`, { mode: 0o755 });
  const PATH = process.env.PATH;
  const files = () => (fs.existsSync(wrote) ? fs.readFileSync(wrote, 'utf8').trim().split('\n') : []);
  t.after(() => { delete process.env.CUT; for (const f of files()) fs.rmSync(f, { force: true }); });
  boat.state.run = (command, x) => {
    try { process.env.PATH = `${bin}:${PATH}`; return run(command, x); } finally { process.env.PATH = PATH; }
  };
  const page = path.join(home, 'workspace', 'ann', 'half');
  fs.mkdirSync(page, { recursive: true });
  fs.writeFileSync(path.join(page, 'index.html'), '<link rel="stylesheet" href="a.css"><p>hi');
  fs.writeFileSync(path.join(page, 'a.css'), 'p{}');
  const works = {
    'a copy to botdot': () => srv.api(ws('ann', '/copy?root=computer'), { method: 'POST', body: { from: 'half', into: '', place: { root: 'server' } } }),
    'a page with its files': () => srv.api(ws('ann', '/file?root=computer&path=half/index.html&view=1'), { headers: { 'X-Botdot-Sites': 'https://sandbox.example', 'X-Botdot-Account': 'tester' } }),
  };
  let before = 0;
  for (const [name, work] of Object.entries(works)) {
    for (const cut of ['script', 'everything']) {
      process.env.CUT = cut;
      await work();
      assert.ok(files().length > before, `${name}: tar had begun`);
      before = files().length;
      await waitFor(() => !files().some((f) => fs.existsSync(f)), { what: `the half tar to be gone: ${name}, ${cut} ended` });
    }
  }
});

test('no key at all: nothing is done there, and it says so', async () => {
  assert.equal((await srv.api('/settings/boat-key?machines=keep', { method: 'DELETE' })).status, 200);
  const r = await upload('ann', 'a.txt', 'hello');
  assert.deepEqual([r.status, r.data.state], [409, 'computer-off'], 'botdot has no machine up without one');
  const s = await start('ann');
  assert.deepEqual([s.status, s.data.state], [502, 'boat-key'], JSON.stringify(s.data));
  assert.deepEqual(landed, []);
});
