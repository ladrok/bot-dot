// The own PC's connector (deploy/own-pc/connector.py, ADR 330) against the account's server side (lib/own-pc.js) and a
// scripted fake server: it dials with the key, says what the PC is, reconnects with a growing backoff, runs call 1
// (stdin, environment, user, folder, a time limit that ends the whole tree, output cut at 2 MB), runs two calls at once,
// and stops and disables itself when told it was removed. It is Python: the tests run the file with the python3 of
// this machine (3.9 or newer), as test/bridge-log.test.js does.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const http = require('node:http');
const { spawn, execFile, execFileSync } = require('node:child_process');
const { promisify } = require('node:util');
const ownPc = require('../lib/own-pc');

const CONNECTOR = path.join(__dirname, '..', 'deploy', 'own-pc', 'connector.py');
const python = (() => {
  for (const bin of ['python3.12', 'python3.11', 'python3.10', 'python3']) {
    try { if (execFileSync(bin, ['-c', 'import sys; print(sys.version_info >= (3, 9))'], { encoding: 'utf8' }).trim() === 'True') return bin; } catch { /* not here */ }
  }
  return null;
})();
const skip = python ? false : 'no python3 of 3.9 or newer here';
const waitFor = async (fn, what, ms = 8000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error(`Timed out: ${what}`); await new Promise((r) => setTimeout(r, 25)); } };

// An account's server side on a port, and a connector process dialling it.
async function setup({ env = {}, link = true } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-test-connector-'));
  const pc = ownPc.create(dir);
  const server = http.createServer();
  server.on('upgrade', (req, socket, head) => pc.accept(req, socket, head));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const key = (await pc.trade(pc.makeLine().code, null)).key;
  const state = path.join(dir, 'state');
  const disabled = path.join(dir, 'disabled');
  const log = [];
  let child = null;
  const start = (extra = {}) => {
    child = spawn(python, [CONNECTOR], {
      env: {
        PATH: process.env.PATH, BOTDOT_LINK: `ws://127.0.0.1:${port}/link/tester`, BOTDOT_KEY: key, BOTDOT_STATE: state,
        BOTDOT_BACKOFF_MIN: '0.05', BOTDOT_BACKOFF_MAX: '0.3', BOTDOT_DISABLE: `touch ${disabled}`, ...env, ...extra,
      },
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    child.stderr.on('data', (c) => log.push(String(c)));
    child.exited = new Promise((r) => child.on('exit', (code, signal) => r({ code, signal })));
    return child;
  };
  if (link) { start(); await waitFor(() => pc.connected(), `the connector to say hello (${log.join('')})`); }
  return {
    dir, pc, port, key, state, disabled, log, start, server, get child() { return child; },
    async done() {
      if (child && child.exitCode === null && child.signalCode === null) { child.kill('SIGKILL'); await child.exited; }
      pc.close();
      await new Promise((r) => server.close(r));
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

test('the connector dials with the key, says what this PC is, and writes that it is connected', { skip }, async () => {
  const s = await setup();
  try {
    const st = s.pc.status();
    assert.equal(st.connected, true);
    assert.equal(st.name, os.hostname());
    assert.equal(st.cpus, os.cpus().length);
    assert.ok(st.memory > 1e8 && st.memory <= os.totalmem() * 1.01, `memory ${st.memory}`);
    assert.match(st.system, new RegExp(os.type() === 'Darwin' ? 'Darwin' : 'Linux'));
    assert.ok(st.version);
    await waitFor(() => { try { return /^connected \d+\n$/.test(fs.readFileSync(s.state, 'utf8')); } catch { return false; } }, 'the connector to write its state'); // after its hello, not before it
    assert.match(fs.readFileSync(s.state, 'utf8'), /^connected \d+\n$/);
    assert.equal(execFileSync(python, [CONNECTOR, '--version'], { encoding: 'utf8' }).trim(), st.version);
  } finally { await s.done(); }
});

test('call 1 runs a command with stdin, its environment and folder, and answers its exit code, stdout and stderr', { skip }, async () => {
  const s = await setup();
  try {
    const r = await s.pc.run({ argv: ['sh', '-c', 'cat; echo "$GREETING $PWD" >&2; exit 3'], stdin: 'from stdin', env: { GREETING: 'hi' }, cwd: os.tmpdir() });
    assert.equal(r.exit, 3);
    assert.equal(r.stdout, 'from stdin');
    assert.equal(r.stderr.trim(), `hi ${fs.realpathSync(os.tmpdir())}`);
    assert.equal(r.timedOut, false);
    assert.equal(r.truncated, false);
    // Bytes that are not text come back whole.
    const bytes = Buffer.from([0, 255, 13, 10, 200]);
    assert.deepEqual((await s.pc.run({ argv: ['cat'], stdin: bytes })).bytes.stdout, bytes);
    // A secret in the environment is the command's, and is on no command line.
    const secret = 'sekrit-value-1234';
    const env = await s.pc.run({ argv: ['sh', '-c', 'echo "$S"; ps -o args= -p $$'], env: { S: secret } });
    assert.ok(env.stdout.startsWith(`${secret}\n`));
    assert.ok(!env.stdout.split('\n').slice(1).join('\n').includes(secret), 'not on its command line');
  } finally { await s.done(); }
});

test('call 1 runs as the user it is asked, and says when there is no such user or the command is not there', { skip }, async () => {
  const s = await setup();
  try {
    const me = os.userInfo().username;
    const r = await s.pc.run({ argv: ['sh', '-c', 'echo "$USER $HOME"'], user: me });
    assert.equal(r.stdout.trim(), `${me} ${os.userInfo().homedir}`);
    await assert.rejects(s.pc.run({ argv: ['true'], user: 'no-such-user-here' }), /no user no-such-user-here/);
    await assert.rejects(s.pc.run({ argv: ['/no/such/command'] }), (e) => e.code === 'failed' && /could not start/.test(e.message));
  } finally { await s.done(); }
});

test('a time limit ends the command and everything it started, and says it ran out of time', { skip }, async () => {
  const s = await setup();
  try {
    const t = Date.now();
    const r = await s.pc.run({ argv: ['sh', '-c', 'sleep 300 & sleep 300 & echo $!; wait'], timeoutMs: 700 });
    assert.equal(r.timedOut, true);
    assert.ok(Date.now() - t < 6000, 'it did not wait for the sleeps');
    const pid = Number(r.stdout.trim());
    assert.ok(pid > 1);
    await waitFor(() => { try { process.kill(pid, 0); return false; } catch (e) { return e.code === 'ESRCH'; } }, 'the command\'s own background program to be gone');
    // One that ignores the first signal is ended too.
    const stubborn = await s.pc.run({ argv: ['sh', '-c', "trap '' TERM; echo $$; while true; do sleep 1; done"], timeoutMs: 500 });
    assert.equal(stubborn.timedOut, true);
    const stubbornPid = Number(stubborn.stdout.trim());
    await waitFor(() => { try { process.kill(stubbornPid, 0); return false; } catch (e) { return e.code === 'ESRCH'; } }, 'the stubborn one to be gone');
  } finally { await s.done(); }
});

test('output is cut at 2 MB for each of stdout and stderr, and the answer says so', { skip }, async () => {
  const s = await setup();
  try {
    const r = await s.pc.run({ argv: ['sh', '-c', 'head -c 3000000 /dev/zero | tr "\\0" a; head -c 100 /dev/zero | tr "\\0" b >&2'] });
    assert.equal(r.bytes.stdout.length, 2 * 1024 * 1024);
    assert.equal(r.stderr.length, 100);
    assert.equal(r.truncated, true);
    assert.equal(r.exit, 0);
  } finally { await s.done(); }
});

test('two calls run at once, each answered by its own id', { skip }, async () => {
  const s = await setup();
  try {
    const slow = s.pc.run({ argv: ['sh', '-c', 'sleep 1; echo slow'] });
    const t = Date.now();
    const fast = await s.pc.run({ argv: ['echo', 'fast'] });
    assert.equal(fast.stdout.trim(), 'fast');
    assert.ok(Date.now() - t < 900, 'the fast one did not wait for the slow one');
    assert.equal((await slow).stdout.trim(), 'slow');
    const many = await Promise.all(Array.from({ length: 20 }, (_, i) => s.pc.run({ argv: ['sh', '-c', `echo ${i}`] })));
    assert.deepEqual(many.map((r) => r.stdout.trim()), Array.from({ length: 20 }, (_, i) => String(i)));
  } finally { await s.done(); }
});

test('it reconnects by itself, after the server drops it, and says away meanwhile', { skip }, async () => {
  const s = await setup();
  try {
    s.pc.close(); // the account's server lets every connection go
    await waitFor(() => !s.pc.connected(), 'away');
    await waitFor(() => s.pc.connected(), 'connected again', 8000);
    assert.equal((await s.pc.run({ argv: ['echo', 'back'] })).stdout.trim(), 'back');
  } finally { await s.done(); }
});

test('with nobody answering it tries again with a growing wait that stops growing', { skip }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-test-connector-'));
  let attempts = 0;
  const server = net.createServer((sock) => { attempts++; sock.destroy(); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  // Keep the real connection attempts and jitter, and record the sleeps Python was asked for.
  const driver = `
import json, runpy, sys, time
waits = []
def record(seconds):
    waits.append(seconds)
    if len(waits) == 6:
        print(json.dumps(waits))
        raise SystemExit
time.sleep = record
runpy.run_path(sys.argv.pop(1), run_name="__main__")
`;
  try {
    const { stdout } = await promisify(execFile)(python, ['-c', driver, CONNECTOR], {
      env: { PATH: process.env.PATH, BOTDOT_LINK: `ws://127.0.0.1:${server.address().port}/link/x`, BOTDOT_KEY: 'k', BOTDOT_STATE: path.join(dir, 's'), BOTDOT_BACKOFF_MIN: '0.1', BOTDOT_BACKOFF_MAX: '0.8' },
      timeout: 15000,
    });
    const waits = JSON.parse(stdout);
    assert.equal(attempts, 6);
    assert.equal(waits.length, 6);
    // The failed connections double the wait from 0.1 s up to 0.8 s, with ±20% jitter at each step.
    const bounds = [[0.16, 0.24], [0.32, 0.48], ...Array(4).fill([0.64, 0.96])];
    waits.forEach((s, i) => assert.ok(s >= bounds[i][0] && s <= bounds[i][1], `attempt ${i + 1}: ${s} s outside ${bounds[i].join('–')}`));
  } finally {
    await new Promise((r) => server.close(r));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('told that the PC was removed, it disables its unit and stops', { skip }, async () => {
  const s = await setup();
  try {
    await s.pc.remove();
    const { code } = await Promise.race([s.child.exited, new Promise((_, rej) => setTimeout(() => rej(new Error('it kept running')), 8000))]);
    assert.equal(code, 0);
    assert.ok(fs.existsSync(s.disabled), 'its unit was disabled');
    assert.match(fs.readFileSync(s.state, 'utf8'), /^removed /);
  } finally { await s.done(); }
});

test('a server that no longer knows its key three times in a row stops it too', { skip }, async () => {
  const s = await setup({ link: false });
  try {
    await s.pc.remove(); // the key is forgotten while the PC was away
    s.start();
    const { code } = await Promise.race([s.child.exited, new Promise((_, rej) => setTimeout(() => rej(new Error('it kept running')), 8000))]);
    assert.equal(code, 0);
    assert.ok(fs.existsSync(s.disabled));
  } finally { await s.done(); }
});

test('without its address or key it says so and stops', { skip }, async () => {
  const r = await new Promise((resolve) => {
    const c = spawn(python, [CONNECTOR], { env: { PATH: process.env.PATH }, stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    c.stderr.on('data', (d) => { err += d; });
    c.on('exit', (code) => resolve({ code, err }));
  });
  assert.notEqual(r.code, 0);
  assert.match(r.err, /BOTDOT_LINK and BOTDOT_KEY/);
});

test('refusals count only in a row: a connection the server took between them starts the count again, however it ended', { skip }, async () => {
  // #2128 review: a session that got hello-ok and then lost its TCP connection without a close frame did not reset
  // the count, so one stray refusal, a good connection that dropped, and two more refusals disabled a linked PC.
  const { encode, acceptKey, OP } = require('../lib/ws');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-test-connector-'));
  const disabled = path.join(dir, 'disabled');
  let tries = 0;
  const server = http.createServer();
  server.on('upgrade', (req, socket) => {
    tries += 1;
    // 1st: refused; 2nd: taken, then dropped without a close frame; 3rd and 4th: refused; from the 5th: taken and kept.
    if (tries === 1 || tries === 3 || tries === 4) { socket.end('HTTP/1.1 401 Unauthorized\r\nContent-Length: 0\r\nConnection: close\r\n\r\n'); return; }
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${acceptKey(req.headers['sec-websocket-key'])}\r\n\r\n`);
    socket.write(encode(OP.TEXT, Buffer.from(JSON.stringify({ type: 'hello-ok' }))));
    if (tries === 2) setTimeout(() => socket.destroy(), 100);
    socket.on('error', () => {});
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const child = spawn(python, [CONNECTOR], {
    env: {
      PATH: process.env.PATH, BOTDOT_LINK: `ws://127.0.0.1:${server.address().port}/link/x`, BOTDOT_KEY: 'k', BOTDOT_STATE: path.join(dir, 's'),
      BOTDOT_BACKOFF_MIN: '0.05', BOTDOT_BACKOFF_MAX: '0.3', BOTDOT_DISABLE: `touch ${disabled}`,
    },
    stdio: 'ignore',
  });
  try {
    await waitFor(() => tries >= 5, 'a fifth connection', 10000);
    await new Promise((r) => setTimeout(r, 500));
    assert.equal(child.exitCode, null, 'it is still running');
    assert.ok(!fs.existsSync(disabled), 'its unit was not disabled');
  } finally { child.kill('SIGKILL'); server.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a 403 (the front door blocking its address) is never counted as a removal, however many come', { skip }, async () => {
  // #2128 review: an access block answers 403, and three of them unlinked a PC whose key botdot still knew.
  const { encode, acceptKey, OP } = require('../lib/ws');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-test-connector-'));
  const disabled = path.join(dir, 'disabled');
  let tries = 0;
  const server = http.createServer();
  server.on('upgrade', (req, socket) => {
    tries += 1;
    socket.on('error', () => {});
    if (tries <= 5) { socket.end('HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n'); return; }
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${acceptKey(req.headers['sec-websocket-key'])}\r\n\r\n`);
    socket.write(encode(OP.TEXT, Buffer.from(JSON.stringify({ type: 'hello-ok' }))));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const child = spawn(python, [CONNECTOR], {
    env: {
      PATH: process.env.PATH, BOTDOT_LINK: `ws://127.0.0.1:${server.address().port}/link/x`, BOTDOT_KEY: 'k', BOTDOT_STATE: path.join(dir, 's'),
      BOTDOT_BACKOFF_MIN: '0.05', BOTDOT_BACKOFF_MAX: '0.3', BOTDOT_DISABLE: `touch ${disabled}`,
    },
    stdio: 'ignore',
  });
  try {
    await waitFor(() => tries >= 6, 'a sixth connection', 10000);
    await waitFor(() => { try { return fs.readFileSync(path.join(dir, 's'), 'utf8').startsWith('connected'); } catch { return false; } }, 'connected');
    assert.equal(child.exitCode, null, 'it is still running');
    assert.ok(!fs.existsSync(disabled), 'its unit was not disabled');
  } finally { child.kill('SIGKILL'); server.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test("the upgrade's answer is read with its header names in any case, as Caddy (Go) writes them", { skip }, async () => {
  // #2128 review: only "Sec-WebSocket-Accept" and "sec-websocket-accept" were read, and Go writes "Sec-Websocket-Accept",
  // so a connector behind the install's Caddy could never connect.
  const { encode, acceptKey, OP } = require('../lib/ws');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-test-connector-'));
  const state = path.join(dir, 's');
  const server = http.createServer();
  server.on('upgrade', (req, socket) => {
    socket.on('error', () => {});
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-Websocket-Accept: ${acceptKey(req.headers['sec-websocket-key'])}\r\n\r\n`);
    socket.write(encode(OP.TEXT, Buffer.from(JSON.stringify({ type: 'hello-ok' }))));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const child = spawn(python, [CONNECTOR], {
    env: { PATH: process.env.PATH, BOTDOT_LINK: `ws://127.0.0.1:${server.address().port}/link/x`, BOTDOT_KEY: 'k', BOTDOT_STATE: state, BOTDOT_BACKOFF_MIN: '0.05', BOTDOT_BACKOFF_MAX: '0.3' },
    stdio: 'ignore',
  });
  try {
    await waitFor(() => { try { return fs.readFileSync(state, 'utf8').startsWith('connected'); } catch { return false; } }, 'connected behind a server that writes Sec-Websocket-Accept', 5000);
  } finally { child.kill('SIGKILL'); server.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});
