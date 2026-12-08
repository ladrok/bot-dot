// A bot's own place `own` (#2126, ADR 333) and the screens on the owner's own PC (#2124, ADR 332), through botdot's whole wiring
// (lib/bots.js, the routes, the facade) and a fake connector: a bot that has the PC as its own place while the account's place is
// elsewhere makes the PC "in use", so its setup and kit are put there at once; its screen starts on the PC; and a switch of its
// place away from the PC ends that screen there, as the account's own switch does.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { startServer, waitFor, fakeDocker } = require('./helpers');
const { connector } = require('./own-pc-helpers');
const ownPcKit = require('../lib/own-pc-kit');
const S = require('../lib/computer-scripts');

const HOST = 'hq.example';
const VERSION = ownPcKit.versionOf();
const b64 = (t) => Buffer.from(t).toString('base64');
let srv;
let link;
const seen = [];
const docker = fakeDocker();
docker.answer('down', '');
before(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-own-bot-place-'));
  const data = path.join(dir, 'data');
  fs.mkdirSync(data, { recursive: true });
  const bot = (id, name) => ({ id, name, prompt: 'Build things.', allowedTools: ['Read'], computer: 'linux', jobs: [] });
  fs.writeFileSync(path.join(data, 'bots.json'), JSON.stringify([bot('coder', 'Coder'), bot('writer', 'Writer')]));
  srv = await startServer({ dir, env: { PATH: `${docker.bin}${path.delimiter}${process.env.PATH}` } });
});
after(async () => { link?.ws?.close(); await srv.stop(); docker.remove(); });

const call = (p, { method = 'GET', body } = {}) => new Promise((resolve, reject) => {
  const req = http.request({ host: '127.0.0.1', port: srv.port, path: p, method, agent: false, headers: { Host: HOST, 'X-Bot-Dot': '1', ...(body ? { 'Content-Type': 'application/json' } : {}) } }, (res) => {
    const chunks = [];
    res.on('data', (c) => chunks.push(c));
    res.on('end', () => { const text = Buffer.concat(chunks).toString('utf8'); let data = null; try { data = JSON.parse(text); } catch { /* text */ } resolve({ status: res.statusCode, text, data }); });
  });
  req.on('error', reject);
  req.end(body ? JSON.stringify(body) : undefined);
});
const api = (p, o) => call(`/api${p}`, o);
const bot = async (id) => (await api(`/bots/${id}`)).data;
const out = (stdout = '') => ({ exit: 0, stdout: b64(stdout), stderr: '', timedOut: false, truncated: false });
const screens = new Set();
const answer = (c) => {
  seen.push(c);
  if (c.op === 'run') return String(c.argv?.[2]).includes('kit-failed') ? out(`version ${VERSION}\n`) : out();
  if (c.op === 'start') { if (c.argv.includes('/usr/bin/supervisord')) screens.add(Number(c.env.API_PORT)); return { started: true }; }
  if (c.op === 'put') return { ok: true, done: true };
  if (c.op === 'end') return { ended: 0 };
  if (c.op === 'request') return screens.has(c.port) ? { status: 200, headers: {}, body: b64('{"success":true}'), truncated: false } : { error: 'it could not be reached: Connection refused' };
  return { error: 'unknown' };
};
const rests = () => seen.filter((c) => c.op === 'run' && c.argv?.[2] === S.REST_SCREEN);

test('a PC that is linked with no bot working there is sent nothing', async () => {
  const made = await api('/settings/own-pc/line', { method: 'POST' });
  const code = /\/connect\/tester\/([A-Za-z0-9_-]{32})/.exec(made.data.line)[1];
  const key = (await call(`/connect/tester/${code}/trade`, { method: 'POST' })).text;
  link = await connector({ port: srv.port, key, headers: { Host: HOST }, hello: { calls: ['run', 'start', 'end', 'put', 'get', 'request'] }, answer });
  await waitFor(async () => (await api('/settings/own-pc')).data.connected);
  await new Promise((r) => setTimeout(r, 300));
  assert.deepEqual(seen.filter((c) => c.op === 'run' || c.op === 'put' || c.op === 'start'), []);
  assert.equal((await api('/settings/computer')).data.place, 'linux');
});

test("a bot's own place switched to the PC sets the PC up and looks at its kit at once, with the account's place elsewhere", async () => {
  const r = await api('/bots/coder', { method: 'PUT', body: { computerPlace: 'own' } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal((await bot('coder')).computer, 'own');
  assert.equal((await bot('writer')).computer, 'linux');
  assert.equal((await api('/settings/computer')).data.place, 'linux', "the account's place stays");
  await waitFor(() => seen.some((c) => c.op === 'run' && !c.user && /useradd/.test(String(c.argv?.[2]))), 'the PC to be prepared by the bot\'s place');
  await waitFor(() => seen.some((c) => c.op === 'run' && String(c.argv?.[2]).includes('kit-failed')), "the kit to be looked at, and found there, by the bot's place");
});

test("its screen starts on the PC, and a switch of its place away from the PC ends that screen there", async () => {
  const started = await api('/bots/coder/computer', { method: 'POST', body: { action: 'start' } });
  assert.equal(started.status, 200, JSON.stringify(started.data));
  assert.ok(screens.size > 0, 'a screen was started on the PC');
  const before = rests().length; // the starts' own cleanups of what was left are before it
  const r = await api('/bots/coder', { method: 'PUT', body: { computerPlace: 'linux' } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal((await bot('coder')).computer, 'linux');
  await waitFor(() => rests().length > before, "the bot's screen to end on the PC it left");
  assert.deepEqual(rests().at(-1).argv.slice(3).slice(-1), ['coder'], "the ended screen is the bot's");
});
