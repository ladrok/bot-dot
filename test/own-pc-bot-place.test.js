// A bot's own place may be the owner's own PC (#2126, ADR 333, ADR 261): chosen by the owner alone in the bot's settings
// (403 for the Chief and a bot, 400 while no PC is linked), it puts that one bot on the PC while the others stay where
// the account has them, its files copied or not; and Remove puts the bots there back on the account's place, told how
// many first, after a copy to or from the PC is done.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { startServer, waitFor, fakeDocker } = require('./helpers');
const { connector } = require('./own-pc-helpers');

const HOST = 'hq.example';
let srv;
let link;
const hung = []; // the calls the PC does not answer while `hang` is on
let hang = false;
// This machine's computer is a stand-in Docker that is down, so a copy from it fails at once, wherever the tests run.
const docker = fakeDocker();
docker.answer('down', '');
before(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-own-bot-place-'));
  const data = path.join(dir, 'data');
  fs.mkdirSync(data, { recursive: true });
  const bot = (id, name) => ({ id, name, prompt: 'Build things.', allowedTools: ['Read'], computer: 'linux', jobs: [] });
  fs.writeFileSync(path.join(data, 'bots.json'), JSON.stringify([bot('coder', 'Coder'), bot('writer', 'Writer'), bot('third', 'Third')]));
  srv = await startServer({ dir, env: { PATH: `${docker.bin}${path.delimiter}${process.env.PATH}` } });
});
after(async () => { link?.ws?.close(); await srv.stop(); docker.remove(); });

const call = (p, { method = 'GET', headers = {}, body } = {}) => new Promise((resolve, reject) => {
  const req = http.request({ host: '127.0.0.1', port: srv.port, path: p, method, agent: false, headers: { Host: HOST, 'X-Bot-Dot': '1', ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers } }, (res) => {
    const chunks = [];
    res.on('data', (c) => chunks.push(c));
    res.on('end', () => { const text = Buffer.concat(chunks).toString('utf8'); let data = null; try { data = JSON.parse(text); } catch { /* text */ } resolve({ status: res.statusCode, text, data }); });
  });
  req.on('error', reject);
  req.end(body ? JSON.stringify(body) : undefined);
});
const api = (p, o) => call(`/api${p}`, o);
const asChief = (p, o = {}) => api(p, { ...o, headers: { 'X-Chief-Key': srv.chiefKey, ...o.headers } });
const botOf = async (id) => (await api(`/bots/${id}`)).data;
const put = (id, body, headers) => api(`/bots/${id}`, { method: 'PUT', body, headers });
async function until(check) {
  for (let i = 0; i < 100; i++) { const v = await check(); if (v) return v; await new Promise((r) => setTimeout(r, 50)); }
  throw new Error(`it never happened: ${check}`);
}

test('with no PC linked a bot may not be put on it, and the Chief may not either way', async () => {
  const r = await put('coder', { computerPlace: 'own' });
  assert.equal(r.status, 400);
  assert.match(r.data.error, /No own PC is linked/);
  assert.equal((await botOf('coder')).computerPlace, '');
  const chief = await asChief('/bots/coder', { method: 'PUT', body: { computerPlace: 'own' } });
  assert.equal(chief.status, 403, 'the Chief never chooses where a bot works');
  assert.match(chief.data.error, /Only the owner chooses where a bot's computer is/);
});

test("linked, the owner puts one bot on the PC and the others stay where the account has them; the Chief and a bot still get 403", async () => {
  const made = await api('/settings/own-pc/line', { method: 'POST' });
  const code = /\/connect\/tester\/([A-Za-z0-9_-]{32})/.exec(made.data.line)[1];
  const key = (await call(`/connect/tester/${code}/trade`, { method: 'POST' })).text;
  link = await connector({
    port: srv.port, key, headers: { Host: HOST }, hello: { calls: ['run', 'start', 'end', 'put', 'get'] },
    answer: (c) => { if (hang && c.op === 'run' && c.user) { hung.push(c); return undefined; } return { exit: 0, stdout: '', stderr: '', timedOut: false, truncated: false }; },
  });
  await waitFor(async () => (await api('/settings/own-pc')).data.connected);

  assert.equal((await asChief('/bots/coder', { method: 'PUT', body: { computerPlace: 'own' } })).status, 403);
  assert.equal((await botOf('coder')).computerPlace, '', 'nothing changed');
  const r = await put('coder', { computerPlace: 'own' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.computerPlace, 'own');
  assert.equal(r.data.computer, 'own');
  assert.equal((await botOf('writer')).computer, 'linux');
  assert.equal((await api('/settings/computer')).data.place, 'linux', "the account's place is unchanged");
  assert.equal((await api('/settings/own-pc')).data.bots, 1, 'one bot works on the PC');
  assert.match((await asChief('/computer/own-pc')).data.text, /Bots working on it: Coder\./);
  // Duplicated by the owner, it keeps the place (the Chief's copy has none: the choice is the owner's alone).
  const mine = await api('/bots/coder/duplicate', { method: 'POST', body: { name: 'Coder by me' } });
  assert.equal(mine.status, 201, JSON.stringify(mine.data));
  assert.equal(mine.data.computerPlace, 'own', "the owner's copy keeps the PC as its place");
  assert.equal(mine.data.computer, 'own');
  const theirs = await asChief('/bots/coder/duplicate', { method: 'POST', body: { name: 'Coder by Chief' } });
  assert.equal(theirs.status, 201, JSON.stringify(theirs.data));
  assert.equal(theirs.data.computerPlace, '', "the Chief's copy follows the account");
  for (const copy of [mine.data, theirs.data]) assert.equal((await api(`/bots/${copy.id}`, { method: 'DELETE' })).status, 200);
  // The account's own move leaves it where it is.
  assert.equal((await api('/settings/computer', { method: 'PUT', body: { place: 'own' } })).status, 200);
  assert.equal((await botOf('coder')).computer, 'own');
  assert.equal((await botOf('writer')).computer, 'own');
  assert.equal((await api('/settings/computer', { method: 'PUT', body: { place: 'linux' } })).status, 200);
  assert.equal((await botOf('coder')).computer, 'own', 'a bot with a place of its own stays when the account moves');
  assert.equal((await botOf('writer')).computer, 'linux');
});

test("a bot whose own place is the PC has what an account on the PC has (ADR 334): its Files on the PC, and no shared project", async () => {
  assert.equal((await botOf('coder')).computer, 'own');
  const files = await api('/bots/coder/workspace?root=computer&path=');
  // The stand-in PC answers with nothing, so the listing fails: but it was asked, which is what a bot with no computer never is.
  assert.notEqual(files.data.state, 'no-computer', JSON.stringify(files.data));
  assert.notEqual(files.data.state, 'pc-away');
  const project = await api('/projects', { method: 'POST', body: { name: 'Website', bots: ['coder'] } });
  assert.equal(project.status, 400);
  assert.equal(project.data.error, "Coder works on your own PC, and a shared project's folder is on the account's computer.");
  assert.equal((await api('/projects')).data.projects.some((p) => p.name === 'Website'), false);
});

test('one bot put on the PC with "Copy files" starts its copy; one that fails waits for "Try again"', async () => {
  const r = await put('third', { computerPlace: 'own', moveFiles: true });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.computer, 'own');
  const failed = await until(async () => { const m = (await botOf('third')).computerMove; return m?.state === 'failed' && m; });
  assert.deepEqual([failed.from, failed.to], ['linux', 'own']);
  assert.ok(failed.error);
  assert.equal((await put('third', { computerPlace: '', moveFiles: false })).status, 200, 'back on the account, empty');
  assert.equal((await botOf('third')).computerMove, undefined, 'a failed copy no longer counts once its computer changed');
});

test('Remove waits while a copy to or from the PC runs, then puts its bots back on the account and says how many', async () => {
  assert.equal((await put('writer', { computerPlace: 'own', moveFiles: true })).status, 200);
  // Its source is this machine, whose stand-in Docker is down: that copy fails at once. The one from the PC is the one that hangs.
  await until(async () => (await botOf('writer')).computerMove?.state === 'failed');
  hang = true;
  assert.equal((await put('writer', { computerPlace: '', moveFiles: true })).status, 200);
  await until(() => hung.length > 0);
  assert.equal((await botOf('writer')).computerMove.state, 'copying');
  assert.deepEqual([(await botOf('writer')).computerMove.from, (await botOf('writer')).computerMove.to], ['own', 'linux']);
  assert.equal((await put('writer', { computerPlace: 'own' })).status, 409, 'its computer waits while a copy runs');
  const refused = await api('/settings/own-pc', { method: 'DELETE' });
  assert.equal(refused.status, 409);
  assert.match(refused.data.error, /still being copied to or from your own PC/);
  assert.equal((await api('/settings/own-pc')).data.linked, true, 'the PC is still there');
  // The PC answers: the copy ends (it packs nothing).
  hang = false;
  for (const c of hung) link.ws.send({ type: 'result', id: c.id, exit: 1, stdout: '', stderr: Buffer.from('tar: no space left').toString('base64'), timedOut: false, truncated: false });
  await until(async () => (await botOf('writer')).computerMove?.state === 'failed');

  const gone = new Promise((resolve) => link.ws.on('message', (o) => { if (o.type === 'removed') resolve(o); }));
  const r = await api('/settings/own-pc', { method: 'DELETE' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.removed, true);
  assert.equal(r.data.moved, 1, 'the owner is told how many bots it moves: Coder');
  await gone;
  const coder = await botOf('coder');
  assert.deepEqual([coder.computer, coder.computerPlace], ['linux', ''], 'back on the account\'s place, and no longer its own choice');
  assert.equal((await botOf('writer')).computerMove, undefined, 'a copy that failed for a PC that is gone has nothing to try again');
  const saved = JSON.parse(fs.readFileSync(path.join(srv.dir, 'data', 'bots.json'), 'utf8'));
  assert.deepEqual(saved.map((b) => [b.id, b.computer, b.computerPlace]), [['coder', 'linux', ''], ['writer', 'linux', ''], ['third', 'linux', '']], 'saved, so a PC linked later takes nobody back');
  assert.equal((await put('coder', { computerPlace: 'own' })).status, 400, 'no PC, no place');
});
