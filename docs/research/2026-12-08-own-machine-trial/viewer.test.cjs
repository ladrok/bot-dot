// viewer.cjs against a fake websockify (#2115, trial only): node --test docs/research/2026-12-08-own-machine-trial/viewer.test.cjs
// A local TCP server stands in for the machine's websockify, and a stand-in `ssh` (BOTDOT_TRIAL_SSH) for the pipe: it
// opens the connection `ssh -W 127.0.0.1:<port> <target>` would and hands its bytes both ways. What is shown: the
// viewer's page and files are served as server.js serves them, the upgrade is re-sent into the tunnel, bytes pass
// both ways, and what is not the viewer's own page (another bot, another origin, a path out of the folders) is refused.
'use strict';
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { after, before, test } = require('node:test');

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const TARGET = 'someone@machine.invalid';
let fake; // the stand-in websockify
let seen; // what it saw: { head, bytes }
let dir; let sshLog;
let viewer; let port;

// The stand-in ssh: `-W host:port target` joins its stdin and stdout to the fake websockify (FAKE_WS_PORT), and writes its arguments to a file.
const FAKE_SSH = `#!/usr/bin/env node
const fs = require('node:fs');
const net = require('node:net');
fs.appendFileSync(process.env.FAKE_SSH_LOG, JSON.stringify(process.argv.slice(2)) + '\\n');
if (!process.argv.includes('-W')) process.exit(0);
const s = net.connect(Number(process.env.FAKE_WS_PORT), '127.0.0.1');
process.stdin.pipe(s);
s.pipe(process.stdout);
s.on('close', () => process.exit(0));
s.on('error', () => process.exit(255));
`;

function frame(text) { const b = Buffer.from(text, 'latin1'); return Buffer.concat([Buffer.from([0x82, b.length]), b]); }

before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-viewer-test-'));
  sshLog = path.join(dir, 'ssh.log');
  fs.writeFileSync(path.join(dir, 'ssh'), FAKE_SSH, { mode: 0o755 });
  seen = { head: '', bytes: Buffer.alloc(0) };
  fake = net.createServer((c) => {
    let buf = Buffer.alloc(0); let upgraded = false;
    c.on('data', (d) => {
      buf = Buffer.concat([buf, d]);
      if (!upgraded) {
        const end = buf.indexOf('\r\n\r\n');
        if (end < 0) return;
        upgraded = true;
        seen.head = buf.subarray(0, end).toString('latin1');
        const key = /sec-websocket-key: (.*)/i.exec(seen.head)[1].trim();
        const accept = crypto.createHash('sha1').update(key + GUID).digest('base64');
        c.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\nSec-WebSocket-Protocol: binary\r\n\r\n`);
        c.write(frame('RFB 003.008\n')); // what TigerVNC says first
        buf = buf.subarray(end + 4);
      }
      if (buf.length) { seen.bytes = Buffer.concat([seen.bytes, buf]); c.write(Buffer.concat([Buffer.from('server saw: '), buf])); buf = Buffer.alloc(0); }
    });
  });
  await new Promise((r) => fake.listen(0, '127.0.0.1', r));
  process.env.BOTDOT_TRIAL_SSH = path.join(dir, 'ssh');
  process.env.FAKE_SSH_LOG = sshLog;
  process.env.FAKE_WS_PORT = String(fake.address().port);
  const { create } = require('./viewer.cjs');
  viewer = create({ target: TARGET, bot: 'trial-a', seat: 1 });
  port = await viewer.listen(0);
});
after(() => { viewer.server.close(); viewer.server.closeAllConnections?.(); fake.close(); fs.rmSync(dir, { recursive: true, force: true }); });

function get(pathname, { method = 'GET', headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: pathname, method, headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString() }));
    });
    req.on('error', reject);
    req.end();
  });
}

// A raw upgrade request, as noVNC's browser sends it; resolves { status, socket, head } once the headers are in, or { closed: true }.
function upgrade(url, { origin = `http://127.0.0.1:${port}`, host = `127.0.0.1:${port}` } = {}) {
  return new Promise((resolve) => {
    const s = net.connect(port, '127.0.0.1');
    let data = Buffer.alloc(0);
    s.on('error', () => resolve({ closed: true }));
    s.on('close', () => resolve({ closed: true }));
    s.on('connect', () => s.write([`GET ${url} HTTP/1.1`, `Host: ${host}`, ...(origin ? [`Origin: ${origin}`] : []), 'Upgrade: websocket', 'Connection: Upgrade',
      `Sec-WebSocket-Key: ${crypto.randomBytes(16).toString('base64')}`, 'Sec-WebSocket-Version: 13', 'Sec-WebSocket-Protocol: binary', '', ''].join('\r\n')));
    s.on('data', (d) => {
      data = Buffer.concat([data, d]);
      const end = data.indexOf('\r\n\r\n');
      if (end >= 0) resolve({ status: Number(/^HTTP\/1.1 (\d+)/.exec(data.toString('latin1'))[1]), socket: s, rest: data.subarray(end + 4) });
    });
  });
}

test('the viewer page is botdot\'s own, with the policy server.js gives it', async () => {
  const r = await get('/computer/trial-a/');
  assert.equal(r.status, 200);
  assert.match(r.headers['content-type'], /^text\/html/);
  assert.match(r.headers['content-security-policy'], /script-src 'self'/);
  assert.match(r.headers['content-security-policy'], new RegExp(`connect-src 'self' ws://127.0.0.1:${port} wss://127.0.0.1:${port}`));
  assert.match(r.body, /<title>Screen<\/title>/);
  assert.match(r.body, /data-words="\{&quot;starting&quot;/); // the words are filled in
  assert.doesNotMatch(r.body, /\{(lang|title|words|drop)\}/);
  assert.equal((await get('/computer/trial-a/', { method: 'HEAD' })).status, 200);
  assert.equal((await get('/vnc.html')).status, 404);
  assert.equal((await get('/computer/trial-a/vnc.html')).status, 200);
  const root = await get('/');
  assert.equal(root.status, 302);
  assert.equal(root.headers.location, '/computer/trial-a/');
});

test('its scripts, styles and the RFB client are served; nothing else of the checkout is', async () => {
  for (const [p, type] of [['viewer/viewer.js', /javascript/], ['viewer/viewer.css', /css/], ['core/rfb.js', /javascript/]]) {
    const r = await get(`/computer/trial-a/${p}`);
    assert.equal(r.status, 200, p);
    assert.match(r.headers['content-type'], type, p);
  }
  for (const p of ['app/ui.js', 'viewer/../../server.js', 'viewer/..%2f..%2fserver.js', '%2e%2e/server.js', 'viewer/nothing.js', 'viewer/']) {
    assert.equal((await get(`/computer/trial-a/${p}`)).status, 404, p);
  }
  assert.equal((await get('/computer/other-bot/')).status, 404);
  assert.equal((await get('/computer/trial-a/', { method: 'POST' })).status, 404);
});

test('a request that names another host is refused (DNS rebinding)', async () => {
  assert.equal((await get('/computer/trial-a/', { headers: { Host: 'evil.example' } })).status, 403);
  assert.equal((await get('/computer/trial-a/', { headers: { Host: `localhost:${port}` } })).status, 200);
});

test('the upgrade is re-sent through ssh -W to the screen\'s websockify, and bytes pass both ways', async () => {
  const r = await upgrade('/computer/trial-a/websockify?token=abc');
  assert.equal(r.status, 101);
  // the tunnel: ssh -W 127.0.0.1:<6100 + 10 + the seat> <target>, through the connection of trial.sh
  const calls = fs.readFileSync(sshLog, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const tunnel = calls.find((a) => a.includes('-W'));
  assert.ok(tunnel, 'ssh was started');
  assert.equal(tunnel[tunnel.indexOf('-W') + 1], '127.0.0.1:6111');
  assert.equal(tunnel.at(-1), TARGET);
  assert.ok(tunnel.includes('ControlPath=/tmp/botdot-trial-%C'));
  // what websockify was sent: the same request with its own host and origin, as screenSocket writes it
  assert.match(seen.head, /^GET \/websockify\?token=abc HTTP\/1\.1/);
  assert.match(seen.head, /^host: 127\.0\.0\.1:6111$/im);
  assert.match(seen.head, /^origin: http:\/\/127\.0\.0\.1:6111$/im);
  assert.match(seen.head, /^upgrade: websocket$/im);
  // the server's greeting comes to the client, and the client's bytes go to the server and its answer comes back
  let got = r.rest;
  r.socket.on('data', (d) => { got = Buffer.concat([got, d]); });
  r.socket.write('hello from the client');
  for (let i = 0; i < 100 && !got.toString('latin1').includes('server saw: hello from the client'); i++) await new Promise((x) => setTimeout(x, 50));
  assert.ok(got.includes(frame('RFB 003.008\n')), 'the greeting arrived');
  assert.ok(got.toString('latin1').includes('server saw: hello from the client'), 'the answer to what the client sent arrived');
  assert.ok(seen.bytes.toString().includes('hello from the client'), 'what the client sent arrived');
  r.socket.destroy();
});

test('an upgrade from another origin, to another bot or another path is closed, and no tunnel opens', async () => {
  const before = fs.readFileSync(sshLog, 'utf8').split('\n').filter((l) => l.includes('-W')).length;
  assert.deepEqual(await upgrade('/computer/trial-a/websockify', { origin: 'http://evil.example' }), { closed: true });
  assert.deepEqual(await upgrade('/computer/trial-a/websockify', { origin: '' }), { closed: true });
  assert.deepEqual(await upgrade('/computer/trial-b/websockify'), { closed: true });
  assert.deepEqual(await upgrade('/computer/trial-a/other'), { closed: true });
  assert.equal(fs.readFileSync(sshLog, 'utf8').split('\n').filter((l) => l.includes('-W')).length, before);
});

test('--check reads the screen\'s greeting through the tunnel', async () => {
  const { check } = require('./viewer.cjs');
  assert.equal(await check(port, 'trial-a'), 'RFB 003.008');
});

test('a screen that is not up is a closed connection, not a hang', async () => {
  const dead = net.createServer().listen(0, '127.0.0.1');
  await new Promise((r) => dead.once('listening', r));
  const was = process.env.FAKE_WS_PORT;
  process.env.FAKE_WS_PORT = String(dead.address().port);
  dead.close();
  await new Promise((r) => dead.once('close', r));
  const r = await upgrade('/computer/trial-a/websockify');
  process.env.FAKE_WS_PORT = was;
  assert.deepEqual(r, { closed: true });
});
