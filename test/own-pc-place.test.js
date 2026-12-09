// The account's computer in a third place, the owner's own PC (#2123, ADR 331): the place `own` is accepted once a PC is
// linked and only the owner chooses it (403 for the admin's page, the Chief and a bot), moving there starts empty, a bot's
// computer is `own` there, and Remove puts the bots back on this machine. Moving to or from it may copy the bots' files
// (#2126, ADR 333): the copy's bytes are test/own-pc-copy.test.js's; here the switch starts it and a failed copy waits.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { startServer, waitFor, fakeDocker } = require('./helpers');
const { connector } = require('./own-pc-helpers');

const ADMIN = { 'X-Botdot-Room': '1' };
const HOST = 'hq.example';
let srv;
let link;
const seen = [];
// This machine's computer is a stand-in Docker that is down, so a copy from it fails at once, wherever the tests run.
const docker = fakeDocker();
docker.answer('down', '');
before(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-own-place-'));
  const data = path.join(dir, 'data');
  fs.mkdirSync(data, { recursive: true });
  const bot = (id, name) => ({ id, name, prompt: 'Build things.', allowedTools: ['Read'], computer: 'linux', jobs: [] });
  fs.writeFileSync(path.join(data, 'bots.json'), JSON.stringify([bot('coder', 'Coder'), bot('writer', 'Writer')]));
  srv = await startServer({ dir, env: { PATH: `${docker.bin}${path.delimiter}${process.env.PATH}` } });
});
after(async () => { link?.ws?.close(); await srv.stop(); docker.remove(); });

const call = (p, { method = 'GET', headers = {}, body, port = srv.port } = {}) => new Promise((resolve, reject) => {
  const req = http.request({ host: '127.0.0.1', port, path: p, method, agent: false, headers: { Host: HOST, 'X-Bot-Dot': '1', ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers } }, (res) => {
    const chunks = [];
    res.on('data', (c) => chunks.push(c));
    res.on('end', () => { const text = Buffer.concat(chunks).toString('utf8'); let data = null; try { data = JSON.parse(text); } catch { /* text */ } resolve({ status: res.statusCode, text, data }); });
  });
  req.on('error', reject);
  req.end(body ? JSON.stringify(body) : undefined);
});
const api = (p, o) => call(`/api${p}`, o);
// The Chief's tools call botdot's own port. The stand-in front door sends the headers ahead of the body and can
// lose the Chief's early 403 when that body reaches a Unix socket botdot has already closed (#2131).
const asChief = (p, o = {}) => api(p, { ...o, port: srv.botdotPort, headers: { 'X-Chief-Key': srv.chiefKey, ...o.headers } });
const place = (body, headers) => api('/settings/computer', { method: 'PUT', body, headers });
const computerOf = async (id) => (await api(`/bots/${id}`)).data.computer;

test('with no PC linked the place own is refused, and nothing changes', async () => {
  const r = await place({ place: 'own' });
  assert.equal(r.status, 400);
  assert.match(r.data.error, /No own PC is linked/);
  assert.equal((await api('/settings/computer')).data.place, 'linux');
  assert.equal((await api('/settings/computer')).data.ownPc, undefined);
});

test('linked, the place own is chosen by the owner alone: the admin page and the Chief get 403', async () => {
  const made = await api('/settings/own-pc/line', { method: 'POST' });
  const code = /\/connect\/tester\/([A-Za-z0-9_-]{32})/.exec(made.data.line)[1];
  const key = (await call(`/connect/tester/${code}/trade`, { method: 'POST' })).text;
  link = await connector({ port: srv.port, key, headers: { Host: HOST }, hello: { calls: ['run', 'start', 'end', 'put', 'get', 'request', 'stream'] }, answer: (c) => { seen.push(c); return { exit: 0, stdout: '', stderr: '', timedOut: false, truncated: false }; } });
  await waitFor(async () => (await api('/settings/own-pc')).data.connected);
  assert.equal((await api('/settings/computer')).data.ownPc, true);

  // Linked and connected, but the account's place is this machine and no bot works there: the PC gets nothing, no setup as
  // root (the user box with sudo) and no kit (#2124 review).
  await new Promise((r) => setTimeout(r, 300));
  assert.deepEqual(seen.filter((c) => c.op === 'run' || c.op === 'put' || c.op === 'start'), [], 'a PC that is linked and unused is sent nothing');

  assert.equal((await place({ place: 'own' }, ADMIN)).status, 403, "the admin's page");
  const chief = await asChief('/settings/computer', { method: 'PUT', body: { place: 'own' } });
  assert.equal(chief.status, 403, chief.text);
  assert.match(chief.data?.error || '', /The Chief's tools can't do that/);
  assert.equal((await api('/settings/computer')).data.place, 'linux');
  assert.equal(await computerOf('coder'), 'linux');
});

async function until(check) {
  for (let i = 0; i < 100; i++) { const v = await check(); if (v) return v; await new Promise((r) => setTimeout(r, 50)); }
  throw new Error('it never happened');
}
const moveOf = async (id) => (await api(`/bots/${id}`)).data.computerMove;

test('moving there with "Copy files" starts each bot\'s copy, and one that failed waits with its reason for "Try again"', async () => {
  const copy = await place({ place: 'own', moveFiles: true });
  assert.equal(copy.status, 200, JSON.stringify(copy.data));
  assert.equal(copy.data.place, 'own');
  assert.equal(await computerOf('coder'), 'own');
  // This machine's stand-in Docker is down, so it can't hand its folder out: the copy fails and says so, the bot stays where it moved to.
  const failed = await until(async () => { const m = await moveOf('coder'); return m?.state === 'failed' && m; });
  assert.deepEqual([failed.from, failed.to], ['linux', 'own']);
  assert.match(failed.error, /Docker is not running/);
  assert.equal((await asChief('/bots/coder/computer/move', { method: 'POST' })).status, 403, 'only the owner tries again');
  assert.equal((await api('/bots/coder/computer/move', { method: 'POST' })).status, 200, 'Try again');
  await until(async () => (await moveOf('coder'))?.state === 'failed');
  await until(async () => (await moveOf('writer'))?.state === 'failed');
});

test('moving there with "Start empty" copies nothing, and the owner moves every bot with a computer', async () => {
  assert.equal((await place({ place: 'linux' })).status, 200);
  assert.equal(await moveOf('coder'), undefined, 'a copy that failed no longer counts once the computer moved again');
  const r = await place({ place: 'own' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.place, 'own');
  assert.equal(await computerOf('coder'), 'own');
  assert.equal(await computerOf('writer'), 'own');
  // The switch alone prepares the connected PC and puts its kit there, with no bot's tool asking.
  await waitFor(() => seen.some((c) => c.op === 'run' && !c.user && /useradd/.test(String(c.argv?.[2]))), 'the PC to be prepared by the switch');
  await waitFor(() => seen.some((c) => c.op === 'put'), 'the kit to be sent by the switch');
  assert.equal(await moveOf('coder'), undefined);
  // The bots' own settings cannot move it: a bot that asks for linux gets the account's place.
  const text = (await asChief('/computer/own-pc')).data.text;
  assert.match(text, /Bots working on it: Coder, Writer\./);
});

test('a bot on the own PC shows its screen as off until a screen tool starts it, and the settings say the kit is being put there', async () => {
  const r = (await api('/bots/coder/computer')).data;
  assert.equal(r.kind, 'own');
  assert.equal(r.screen, 'off', 'no screen tool yet');
  const pc = (await api('/settings/own-pc')).data;
  assert.ok(pc.connected);
  assert.ok(pc.screens === undefined || ['installing', 'failed', 'ready'].includes(pc.screens.state), JSON.stringify(pc.screens));
});

test('from the own PC only the owner moves the account away, with its files or empty', async () => {
  assert.equal((await place({ place: 'linux' }, ADMIN)).status, 403, "the admin's page may not take the account off the owner's PC");
  const chief = await asChief('/settings/computer', { method: 'PUT', body: { place: 'linux' } });
  assert.equal(chief.status, 403, chief.text);
  assert.match(chief.data?.error || '', /The Chief's tools can't do that/);
  assert.equal((await place({ place: 'boat' })).status, 403, 'to boat.dev needs the account\'s own key');
  assert.equal((await place({ place: 'linux', moveFiles: true })).status, 200);
  assert.deepEqual([(await moveOf('coder')).from, (await moveOf('coder')).to], ['own', 'linux']);
  // A switch waits while a copy runs, and goes on once it ended (it fails here: the fake PC packs nothing).
  await until(async () => (await moveOf('coder'))?.state === 'failed' && (await moveOf('writer'))?.state === 'failed');
  assert.equal(await computerOf('coder'), 'linux');
  assert.equal((await place({ place: 'own' })).status, 200);
});

test('Remove puts the account and its bots back on this machine, and the PC is told', async () => {
  const gone = new Promise((resolve) => link.ws.on('message', (o) => { if (o.type === 'removed') resolve(o); }));
  const r = await api('/settings/own-pc', { method: 'DELETE' });
  assert.equal(r.status, 200);
  await gone;
  assert.equal((await api('/settings/computer')).data.place, 'linux');
  assert.equal(await computerOf('coder'), 'linux');
  assert.equal(await computerOf('writer'), 'linux');
  // Saved, not only read so: a PC linked again later must not take back bots whose record still said own (#2129 review).
  const saved = JSON.parse(fs.readFileSync(path.join(srv.dir, 'data', 'bots.json'), 'utf8'));
  assert.deepEqual(saved.map((b) => [b.id, b.computer]), [['coder', 'linux'], ['writer', 'linux']], 'bots.json says linux');
  assert.equal((await place({ place: 'own' })).status, 400, 'no PC, no place');
});
