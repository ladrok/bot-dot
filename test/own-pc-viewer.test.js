// The owner watches and takes control of a bot's screen on the own PC (#2125, ADR 335), through botdot's whole wiring (the
// front door's socket is the server's own, lib/bots.js, the routes, the facade) and a fake connector that answers the
// connector's call 7 as a fake websockify: the viewer's page is served, its WebSocket upgrade reaches the PC and bytes pass
// both ways, a half-close and a closed screen end the stream, a screen that is off or a PC that is away shows the viewer's
// note, a connector too old for call 7 says so, and taking control (not watching) is the owner's step of ADR 107.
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
const CALLS = ['run', 'start', 'end', 'put', 'get', 'request', 'stream'];
const b64 = (t) => Buffer.from(t).toString('base64');
const DIALOG = [
  'Page: Settings (https://pay.example.com/settings)',
  '- dialog "Close account":',
  '  - paragraph: This cannot be undone.',
  '  - button "Close account" [ref=e3]',
].join('\n');
let srv;
let link;
let key;
const seen = []; // every call the PC got
const streams = []; // every stream of it: { call, st, got }
const screens = new Set();
const docker = fakeDocker();
docker.answer('down', '');
before(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-own-viewer-'));
  const data = path.join(dir, 'data');
  fs.mkdirSync(data, { recursive: true });
  const bot = (id, name) => ({ id, name, prompt: 'Build things.', allowedTools: ['Read'], computer: 'linux', jobs: [] });
  fs.writeFileSync(path.join(data, 'bots.json'), JSON.stringify([bot('coder', 'Coder')]));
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
const page = (q = '?autoconnect=1') => new Promise((resolve, reject) => {
  http.get({ host: '127.0.0.1', port: srv.port, path: `/computer/coder/vnc.html${q}` }, (res) => {
    let body = '';
    res.on('data', (c) => (body += c));
    res.on('end', () => resolve({ status: res.statusCode, body }));
  }).on('error', reject);
});
// The viewer's WebSocket upgrade, as noVNC opens it: resolves its socket (after a 101) or the status it was refused with.
const view = () => new Promise((resolve) => {
  const host = `127.0.0.1:${srv.port}`;
  const req = http.request({ host: '127.0.0.1', port: srv.port, path: '/computer/coder/websockify', headers: {
    Connection: 'Upgrade', Upgrade: 'websocket', Origin: `http://${host}`, Host: host, 'Sec-WebSocket-Version': '13', 'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==',
  } });
  req.on('upgrade', (_res, sock) => { sock.on('error', () => {}); resolve(sock); });
  req.on('response', (res) => resolve(res.statusCode));
  req.on('error', (e) => resolve(e.code));
  req.setTimeout(5000, () => { req.destroy(); resolve('no answer'); });
  req.end();
});
const out = (stdout = '') => ({ exit: 0, stdout: b64(stdout), stderr: '', timedOut: false, truncated: false });
const answer = (c) => {
  seen.push(c);
  if (c.op === 'run') {
    if (String(c.argv?.[2]).includes('kit-failed')) return out(`version ${VERSION}\n`);
    if (c.argv?.[0] === '/usr/bin/python3' && c.argv[3] === S.TYPE_SECRET) return out(`${JSON.stringify({ ok: true, snapshot: DIALOG })}\n`);
    if (c.argv?.[2] === S.REST_SCREEN || c.argv?.[2] === S.END_SCREEN) screens.delete(8100 + Number(c.argv[4]));
    return out();
  }
  if (c.op === 'start') { if (c.argv.includes('/usr/bin/supervisord')) screens.add(Number(c.env.API_PORT)); return { started: true }; }
  if (c.op === 'put') return { ok: true, done: true };
  if (c.op === 'end') return { ended: 0 };
  if (c.op === 'request') return screens.has(c.port) ? { status: 200, headers: {}, body: b64('{"success":true}'), truncated: false } : { error: 'it could not be reached: Connection refused' };
  return { error: 'unknown' };
};
// websockify of the fake PC: the viewer's upgrade request is answered with a 101, and what follows is echoed in capitals.
const stream = (c, st) => {
  const s = { call: c, st, got: [] };
  let closing = false;
  st.on('half', () => { if (!closing) { closing = true; st.half(); } }); // the viewer's side closed: websockify closes its own, as the real one does
  streams.push(s);
  let upgraded = false;
  st.on('data', (b) => {
    s.got.push(b);
    if (!upgraded) { upgraded = true; st.write(Buffer.from('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n')); return; }
    st.write(Buffer.from(b.toString().toUpperCase()));
  });
};
const dial = async (calls = CALLS) => { link?.ws?.close(); link = await connector({ port: srv.port, key, headers: { Host: HOST }, hello: { calls }, answer, stream }); await waitFor(async () => (await api('/settings/own-pc')).data.connected); };
const onScreen = async (n) => (await api('/bots/coder/computer')).data.screen === n;

test('the PC is linked and the bot works there: its screen starts, and the viewer says it is off until then', async () => {
  const made = await api('/settings/own-pc/line', { method: 'POST' });
  const code = /\/connect\/tester\/([A-Za-z0-9_-]{32})/.exec(made.data.line)[1];
  key = (await call(`/connect/tester/${code}/trade`, { method: 'POST' })).text;
  await dial();
  assert.equal((await api('/bots/coder', { method: 'PUT', body: { computerPlace: 'own' } })).status, 200);
  assert.equal((await api('/bots/coder')).data.computer, 'own');
  // No screen yet: the viewer's own note, and looking at it starts nothing.
  const before = await page();
  assert.equal(before.status, 503);
  assert.match(before.body, /This bot's screen starts when it first uses its computer/);
  assert.equal(screens.size, 0);
  assert.notEqual(typeof (await view()), 'object', 'no screen, no socket');
  assert.equal(streams.length, 0, 'nothing was opened on the PC for a screen that is off');
  const started = await api('/bots/coder/computer', { method: 'POST', body: { action: 'start' } });
  assert.equal(started.status, 200, JSON.stringify(started.data));
  assert.equal(await onScreen('on'), true);
});

test("the viewer's page is served for the PC's screen, with its own words and the socket beside it", async () => {
  const r = await page();
  assert.equal(r.status, 200);
  assert.match(r.body, /<html/i);
  assert.match(r.body, /Viewing/);
});

test("the viewer's upgrade reaches the PC's websockify as call 7, and bytes pass both ways", async () => {
  const sock = await view();
  assert.equal(typeof sock, 'object', `refused with ${sock}`);
  const got = [];
  sock.on('data', (c) => got.push(c));
  await waitFor(() => streams.length === 1, 'the stream to open on the PC');
  const s = streams[0];
  assert.equal(s.call.op, 'stream');
  assert.equal(s.call.port, 6111, "the bot's websockify, on the PC's loopback");
  assert.deepEqual(Object.keys(s.call).sort(), ['id', 'op', 'port', 'type', 'window'], 'a port and nothing else');
  // The 101 of websockify reached the viewer: its upgrade is answered, which is why it has its socket.
  const request = Buffer.concat(s.got).toString();
  assert.match(request, /^GET \/websockify HTTP\/1\.1\r\n/, "the viewer's request");
  assert.match(request, /host: 127\.0\.0\.1:6080/i, "websockify is asked as at home, as on the account's computer");
  assert.match(request, /origin: http:\/\/127\.0\.0\.1:6080/i);
  sock.write('rfb out');
  await waitFor(() => Buffer.concat(got).toString().endsWith('RFB OUT'), "websockify's answer to the bytes the viewer sent");
  sock.destroy();
  await waitFor(() => s.st.halves === 1, 'the PC to be told the viewer went away'); // its half-close, which websockify answers by closing
});

test("a half-close of websockify ends the viewer's socket, and the viewer closing ends the stream on the PC", async () => {
  streams.length = 0;
  const sock = await view();
  assert.equal(typeof sock, 'object');
  await waitFor(() => streams.length === 1, 'the stream to open');
  const { st } = streams[0];
  const ended = new Promise((r) => sock.once('end', r));
  sock.resume();
  st.half(); // the screen was closed on the PC
  await ended;
  sock.destroy();
  await waitFor(() => st.halves === 1, 'the PC to be told the viewer closed too');
});

test("a screen that closes on the PC (the stream ends with its reason) drops the viewer's socket instead of hanging", async () => {
  streams.length = 0;
  const sock = await view();
  assert.equal(typeof sock, 'object');
  await waitFor(() => streams.length === 1, 'the stream to open');
  const closed = new Promise((r) => sock.once('close', r));
  streams[0].st.end('the port was closed: Connection reset by peer');
  await closed;
});

test("taking control (view_only=0) is the owner's step of ADR 107: a step that waits for a yes is a no; watching is none", async () => {
  const { heldRun } = require('./helpers');
  const held = await heldRun(srv, (await api('/bots/coder')).data, 'Close the account');
  try {
    const browser = (body) => srv.api('/vault/session/computer/browser', { method: 'POST', headers: { 'X-Vault-Token': held.token }, body });
    await browser({ op: 'snapshot' });
    const first = (await browser({ op: 'click', ref: 'e3' })).data;
    assert.ok(first.waits, 'the click waits for the owner');
    const cards = async () => (await srv.api('/asks?computer-step=1')).data.filter((a) => a.kind === 'computer-step');
    assert.equal((await page('?autoconnect=1&view_only=1')).status, 200);
    assert.equal((await cards()).length, 1, 'watching is no answer');
    assert.equal((await page('?autoconnect=1&view_only=0')).status, 200);
    assert.deepEqual(await cards(), [], 'taking control took the card');
  } finally { srv.unhold(); srv.release(held.rec); }
});

test("a bot on the PC asks the owner for a step by hand with go_to_computer, and its card names the Own PC (#2125)", async () => {
  const { heldRun } = require('./helpers');
  const held = await heldRun(srv, (await api('/bots/coder')).data, 'Sign in to Google');
  try {
    const r = await srv.api('/vault/session/computer/go', { method: 'POST', headers: { 'X-Vault-Token': held.token }, body: { steps: ['Sign in to Google', "Press I'm done"] } });
    assert.equal(r.data.ok, true, JSON.stringify(r.data));
    const run = (await srv.api(`/runs/${held.run.id}`)).data;
    assert.equal(run.goTo.state, 'waiting');
    assert.equal(run.goTo.place, 'own', 'the card says where the owner goes');
  } finally { srv.unhold(); srv.release(held.rec); }
});

test("a PC that is away: the viewer shows its note, no stream is opened and the owner's socket is refused", async () => {
  link.ws.close();
  await waitFor(async () => !(await api('/settings/own-pc')).data.connected, 'the PC to be away');
  const before = streams.length;
  const note = await page();
  assert.equal(note.status, 503);
  assert.match(note.body, /Your own PC is away since \d{4}-\d\d-\d\d \d\d:\d\d UTC\./, 'the note says the PC is away, since when');
  assert.doesNotMatch(note.body, /turned off/, 'an own PC that is away is not a computer turned off');
  assert.equal((await api('/bots/coder/computer')).data.screen, 'away');
  assert.notEqual(typeof (await view()), 'object', 'no socket to a PC that is away');
  assert.equal(streams.length, before);
});

test('a connector too old for call 7 says so in the viewer, and is sent no stream', async () => {
  await dial(['run', 'start', 'end', 'put', 'get', 'request']);
  const before = streams.length;
  const note = await page();
  assert.equal(note.status, 503);
  assert.match(note.body, /older than this botdot needs/);
  assert.equal((await api('/bots/coder/computer')).data.screen, 'old');
  assert.notEqual(typeof (await view()), 'object');
  assert.equal(streams.length, before);
});

test("an updated connector shows the screen again, and `features` announces the viewer", async () => {
  await dial();
  assert.equal((await page()).status, 200);
  const features = (await api('/version')).data.features;
  assert.ok(features.includes('own-pc-viewer'), 'the apps may offer the screen of the PC');
  assert.ok(features.includes('own-pc-screen'));
});

test("the note of a PC that is away says since when, or only that it is away, in the account's language", () => {
  const screenPage = require('../lib/screen-page');
  assert.equal(screenPage.notes('en', '2026-12-08 09:15 UTC').away, "Your own PC is away since 2026-12-08 09:15 UTC. Its screen can't be shown now.");
  assert.equal(screenPage.notes('en').away, "Your own PC is away. Its screen can't be shown now.");
  assert.match(screenPage.notes('pl', '2026-12-08 09:15 UTC').away, /niedostępny od 2026-12-08 09:15 UTC/);
});
