// A bot on the owner's own PC (ADR 331, #2123) names a file there in attach_file and gets it handed to the owner, as one on
// the account's computer does, and a message that reaches its run mid-run brings its files to the PC too. A run of the
// stand-in for Claude, the real routes, and a fake connector that plays the PC: its files, and the script botdot has it run
// to read one.
process.env.BOT_DOT_RUNS_MAX = '1'; // one run of a bot at a time: a message for a busy bot waits behind its turn
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const http = require('node:http');
const { startServer, makeBot, heldRun, self, waitFor, hookCall } = require('./helpers');
const { shortName } = require('../public/mentions.js');
const { connector } = require('./own-pc-helpers');

const b64 = (b) => Buffer.from(b).toString('base64');
const HOST = 'hq.example';
let srv;
let link;
let bot;
const calls = [];
const pcFiles = new Map(); // path on the PC -> Buffer

// What the PC does with a call: files held in memory, and the read-a-file script of lib/computer-bridge.js played as its
// shell would: the file named, a refusal for one out of its roots, "gone" for one that is not there.
let kitHangs = false; // while on, a call about the screen kit is never answered: the kit is still installing
function answer(c) {
  calls.push(c);
  if (kitHangs && /kit/.test(JSON.stringify(c.argv || c.path || ''))) return undefined;
  if (c.op === 'get') {
    const f = pcFiles.get(c.path);
    if (!f) return { ok: false, why: 'No such file or folder' };
    return { ok: true, size: f.length, data: b64(f.subarray(c.offset || 0, (c.offset || 0) + (c.length || f.length))) };
  }
  if (c.op === 'put') { pcFiles.set(c.path, Buffer.from(c.data, 'base64')); return { ok: true, done: true }; }
  if (c.op === 'run' && c.argv[2] === 'sh -c "$1" > "$2"') {
    const text = c.argv[4];
    const wanted = /^p='(.*)'$/m.exec(text)[1];
    const roots = [...text.matchAll(/'([^']*)'\/\*/g)].map((m) => m[1]);
    const p = path.posix.normalize(wanted);
    let out;
    if (!roots.some((r) => p.startsWith(`${r}/`))) out = 'outside\n';
    else if (!pcFiles.has(p)) out = 'gone\n';
    else out = `ok ${pcFiles.get(p).length} 1\n${b64(pcFiles.get(p))}`;
    pcFiles.set(c.argv[5], Buffer.from(out));
    return { exit: 0, stdout: '', stderr: '', timedOut: false, truncated: false };
  }
  return { exit: 0, stdout: '', stderr: '', timedOut: false, truncated: false };
}
// A call as the owner's browser makes it at the front door's address (the PC's line is made for that host).
const call = (p, { method = 'GET', body } = {}) => new Promise((resolve, reject) => {
  const req = http.request({ host: '127.0.0.1', port: srv.port, path: p, method, agent: false, headers: { Host: HOST, 'X-Bot-Dot': '1', ...(body ? { 'Content-Type': 'application/json' } : {}) } }, (res) => {
    const chunks = [];
    res.on('data', (c) => chunks.push(c));
    res.on('end', () => { const text = Buffer.concat(chunks).toString('utf8'); let data = null; try { data = JSON.parse(text); } catch { /* text */ } resolve({ status: res.statusCode, text, data }); });
  });
  req.on('error', reject);
  req.end(body ? JSON.stringify(body) : undefined);
});

before(async () => {
  srv = await startServer();
  const made = await call('/api/settings/own-pc/line', { method: 'POST' });
  const code = /\/connect\/tester\/([A-Za-z0-9_-]{32})/.exec(made.data.line)[1];
  const key = (await call(`/connect/tester/${code}/trade`, { method: 'POST' })).text;
  link = await connector({ port: srv.port, key, headers: { Host: HOST }, hello: { calls: ['run', 'start', 'end', 'put', 'get', 'request'] }, answer });
  await waitFor(async () => (await srv.api('/settings/own-pc')).data.connected, { what: 'the PC to be connected' });
  bot = await makeBot(srv, { computer: 'linux' });
  const r = await srv.api('/settings/computer', { method: 'PUT', body: { place: 'own' } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal((await srv.api(`/bots/${bot.id}`)).data.computer, 'own');
});
after(async () => { srv.unhold(); link?.ws?.close(); await srv.stop(); });

test('a bot on the own PC attaches a file it made there, and a path outside its roots is refused', async () => {
  const { run, rec, token } = await heldRun(srv, bot, 'Make me the report');
  pcFiles.set(`/workspace/${bot.id}/report.pdf`, Buffer.from('%PDF-1.7 the report'));
  pcFiles.set('/workspace/someone-else/secret.txt', Buffer.from('not yours'));
  pcFiles.set('/home/box/Downloads/photo.png', Buffer.from('PNG'));

  const r = await self(srv, token, 'file', { path: `/workspace/${bot.id}/report.pdf` });
  assert.equal(r.data.ok, true, JSON.stringify(r.data));
  assert.deepEqual(r.data.file, { name: 'report.pdf', file: `${run.id}/report.pdf`, size: 19 });
  assert.equal((await self(srv, token, 'file', { path: '~/Downloads/photo.png' })).data.file.name, 'photo.png', 'its home too');

  for (const p of ['/workspace/someone-else/secret.txt', `/workspace/${bot.id}/nothing.pdf`, '/etc/passwd']) {
    const bad = await self(srv, token, 'file', { path: p });
    assert.equal(bad.data.ok, false, `${p} is refused`);
  }
  srv.release(rec);
  const done = await srv.finished(run.id);
  assert.deepEqual(done.files.map((f) => f.name), ['report.pdf', 'photo.png']);
  const res = await fetch(`${srv.base}/api/files/${run.id}/report.pdf`);
  assert.equal(await res.text(), '%PDF-1.7 the report', 'the owner gets the PC\'s file');
  srv.unhold();
});

test("a file that arrives in a group message while the run works reaches the PC when the run has used it already", async () => {
  const mate = await makeBot(srv, { name: 'Bystander', emoji: '🪑' });
  const group = (await srv.api('/group-chats', { method: 'POST', body: { name: 'Own PC Dev', members: [bot.id, mate.id] } })).data;
  const send = (body) => srv.api(`/group-chats/${group.id}/messages`, { method: 'POST', body });
  const mention = (text) => `@${shortName(bot.name)} ${text}`;
  srv.hold();
  await send({ text: mention('Build the report') });
  const rec = await srv.nextRun((x) => x.self?.env && x.args.includes(`${bot.emoji} ${bot.name}`), `the first turn of ${bot.name}`);
  const token = rec.self.env.RUN_TOKEN;
  // The run uses the PC (here, to hand the owner a file from it) before the second message comes.
  pcFiles.set(`/workspace/${bot.id}/draft.txt`, Buffer.from('a draft'));
  assert.equal((await self(srv, token, 'file', { path: `/workspace/${bot.id}/draft.txt` })).data.ok, true);

  const file = (await srv.api(`/uploads?to=group:${group.id}`, { method: 'POST', raw: Buffer.from('config entries'), headers: { 'X-File-Name': 'entries.txt' } })).data;
  const two = (await send({ text: mention('Use this too'), attachments: [file] })).data;
  assert.deepEqual(two.waitsFor, [bot.id], 'it waits behind the first turn');
  const before = calls.length;
  assert.equal((await srv.api(`/group-chats/${group.id}/messages/${two.id}/steer`, { method: 'POST' })).status, 200);
  const read = (await self(srv, token, 'steer')).data.hookSpecificOutput?.additionalContext;
  assert.match(read, /Use this too/);

  const mine = calls.slice(before);
  const put = mine.find((c) => c.op === 'put' && c.path.startsWith(`/workspace/${bot.id}/uploads/`) && c.path.endsWith('entries.txt'));
  assert.ok(put, `the file was put on the PC: ${JSON.stringify(mine.map((c) => [c.op, c.path || c.argv?.[2]?.slice(0, 40)]))}`);
  assert.equal(Buffer.from(put.data, 'base64').toString(), 'config entries');
  srv.release(rec);
  srv.unhold();
});

test("a bot on the own PC in a shared project gets no project folder made on the PC: the project stays on the account's computer", async () => {
  // It joined the project on this machine's computer, and the account moved to the PC after.
  const place = (p) => srv.api('/settings/computer', { method: 'PUT', body: { place: p } });
  assert.equal((await place('linux')).status, 200);
  const made = await srv.api('/projects', { method: 'POST', body: { name: 'Website', bots: [bot.id] } });
  assert.equal(made.status, 201, JSON.stringify(made.data));
  assert.equal((await place('own')).status, 200);
  assert.equal((await srv.api(`/bots/${bot.id}`)).data.computer, 'own');
  const before = calls.length;
  const { run, rec, token } = await heldRun(srv, bot, 'Look at the site');
  pcFiles.set(`/workspace/${bot.id}/notes.txt`, Buffer.from('notes'));
  assert.equal((await self(srv, token, 'file', { path: `/workspace/${bot.id}/notes.txt` })).data.ok, true, 'the run used the PC');
  srv.release(rec);
  await srv.finished(run.id);
  srv.unhold();
  const sent = calls.slice(before).filter((c) => c.op === 'run' && JSON.stringify(c.argv).includes('/workspace/projects'));
  assert.deepEqual(sent, [], 'no project folder is made on the PC');
});

test("a bot on the own PC is told the owner can watch its screen and take it over, and it asks for the owner's step with go_to_computer (#2125)", async () => {
  const { run, rec } = await heldRun(srv, bot, 'Sign in somewhere');
  const prompt = rec.system;
  assert.match(prompt, /the owner's own PC, a real Ubuntu Linux machine/);
  assert.match(prompt, /The owner can watch your screen and take the mouse and keyboard at any time/);
  assert.doesNotMatch(prompt, /can't watch your screen|take it over yet|can't be done on this PC yet/, 'nothing that says the owner cannot');
  assert.match(prompt, /whether they want to take over your screen now/, 'the sign-in by hand is the owner\'s, as on the account\'s computer');
  assert.match(prompt, /call go_to_computer with the steps they do/);
  srv.release(rec);
  await srv.finished(run.id);
  srv.unhold();
});

test("a command on the own PC doesn't wait for the screen setup a screen tool of the same run is waiting on", async () => {
  const { run, rec, token } = await heldRun(srv, bot, 'Look and list');
  const vault = (p, body) => srv.api(`/vault/session/computer${p}`, { method: 'POST', body, headers: { 'X-Vault-Token': token } });
  // The screen waits for the kit, which this PC never finishes (no kit-version appears): it is not awaited.
  kitHangs = true;
  const screen = vault('/cmd', { command: 'screenshot', params: {} }).catch(() => null);
  await new Promise((r) => setTimeout(r, 300));
  const started = Date.now();
  const shell = await Promise.race([vault('/shell', { command: 'echo hi' }), new Promise((r) => setTimeout(() => r('waited'), 5000))]);
  assert.notEqual(shell, 'waited', 'the command waited for the screen setup');
  assert.equal(shell.data.ok, true, JSON.stringify(shell.data));
  assert.ok(Date.now() - started < 5000);
  srv.release(rec);
  await srv.finished(run.id);
  srv.unhold();
  kitHangs = false;
  void screen;
});
