// The own PC's connector, calls 2 to 7 (deploy/own-pc/connector.py, ADR 330, #2123), against lib/own-pc.js and a real
// connector process: a program started to go on that outlives the connector, a run's end that ends all its commands, a
// file put in pieces whole or not at all, and a file got in pieces. The connector runs here as the user of this machine,
// so what needs root (a user to run as, systemd) is checked with stand-ins and, for the real thing, on a VM by hand.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { spawn, execFileSync } = require('node:child_process');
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
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code !== 'ESRCH'; } };

async function setup({ env = {} } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-test-calls-'));
  const pc = ownPc.create(dir);
  const server = http.createServer();
  server.on('upgrade', (req, socket, head) => pc.accept(req, socket, head));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const key = (await pc.trade(pc.makeLine().code, null)).key;
  const log = [];
  let child = null;
  const start = () => {
    child = spawn(python, [CONNECTOR], {
      env: { PATH: process.env.PATH, BOTDOT_LINK: `ws://127.0.0.1:${server.address().port}/link/tester`, BOTDOT_KEY: key, BOTDOT_STATE: path.join(dir, 'state'), BOTDOT_BACKOFF_MIN: '0.05', BOTDOT_BACKOFF_MAX: '0.3', BOTDOT_DETACH: 'process', ...env },
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    child.stderr.on('data', (c) => log.push(String(c)));
    child.exited = new Promise((r) => child.on('exit', (code, signal) => r({ code, signal })));
  };
  start();
  await waitFor(() => pc.connected(), `the connector to say hello (${log.join('')})`);
  const pids = [];
  return {
    dir, pc, start, pids, get child() { return child; },
    async done() {
      for (const pid of pids) { try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ } }
      if (child && child.exitCode === null && child.signalCode === null) { child.kill('SIGKILL'); await child.exited; }
      pc.close();
      await new Promise((r) => server.close(r));
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

test('the connector says which calls it answers', { skip }, async () => {
  const s = await setup();
  try {
    const hello = JSON.parse(fs.readFileSync(path.join(s.dir, 'own-pc.json'), 'utf8')).info;
    assert.deepEqual(hello.calls, ['run', 'start', 'end', 'put', 'get', 'request', 'stream']);
    assert.equal(hello.version, '4');
  } finally { await s.done(); }
});

test('call 2 starts a program that goes on after the call, with its environment and folder, and it outlives a restart of the connector', { skip }, async () => {
  const s = await setup();
  try {
    const pidFile = path.join(s.dir, 'pid');
    const t = Date.now();
    const r = await s.pc.start({ argv: ['sh', '-c', 'echo "$$ $GREETING $PWD" > "$1"; exec sleep 300', 'sh', pidFile], env: { GREETING: 'hi' }, cwd: os.tmpdir() });
    assert.equal(r.started, true);
    assert.ok(Date.now() - t < 3000, 'the call came back at once, not when the program ended');
    await waitFor(() => fs.existsSync(pidFile), 'the program to write its pid');
    const [pid, greeting, cwd] = fs.readFileSync(pidFile, 'utf8').trim().split(' ');
    s.pids.push(Number(pid));
    assert.equal(greeting, 'hi');
    assert.equal(cwd, fs.realpathSync(os.tmpdir()));
    assert.ok(alive(Number(pid)));
    // The connector's unit restarts (here: the connector is ended and starts again): the program is not ended with it.
    s.child.kill('SIGTERM');
    await s.child.exited;
    assert.ok(alive(Number(pid)), 'it outlived the connector');
    s.start();
    await waitFor(() => s.pc.connected(), 'the connector back');
    assert.ok(alive(Number(pid)), 'and is still there when the connector is back');
    // It is in a session of its own: not of the connector's group.
    assert.notEqual(execFileSync('ps', ['-o', 'pgid=', '-p', pid], { encoding: 'utf8' }).trim(), String(s.child.pid));
  } finally { await s.done(); }
});

test('call 2 says when the program can not start, as call 1 does', { skip }, async () => {
  const s = await setup();
  try {
    await assert.rejects(s.pc.start({ argv: ['/no/such/program'] }), (e) => e.code === 'failed' && /could not start/.test(e.message));
    await assert.rejects(s.pc.start({ argv: ['true'], user: 'no-such-user-here' }), /no user no-such-user-here/);
  } finally { await s.done(); }
});

test('with systemd, call 2 is a transient unit of its own, its environment in a file of root\'s and on no command line', { skip: skip || (process.platform === 'win32' && 'posix only') }, async () => {
  // A stand-in for systemd-run records what it was given, as the unit would be started with it.
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-test-bin-'));
  const seen = path.join(bin, 'seen.txt');
  fs.writeFileSync(path.join(bin, 'systemd-run'), `#!/usr/bin/env python3
import os, sys
out = []
for a in sys.argv[1:]:
    out.append('ARG ' + a)
    if a.startswith('EnvironmentFile='):
        f = a[len('EnvironmentFile='):]
        out.append('ENVFILE-MODE %o' % (os.stat(f).st_mode & 0o777))
        out.append(open(f).read())
open(${JSON.stringify(seen)}, 'w').write('\\n'.join(out))
`, { mode: 0o755 });
  const s = await setup({ env: { PATH: `${bin}${path.delimiter}${process.env.PATH}`, BOTDOT_DETACH: 'systemd' } });
  try {
    const secret = 'sekrit "quoted" value\nwith a line';
    const shell = 'costs $5 and `date` and a \\ backslash';
    const r = await s.pc.start({ argv: ['/usr/bin/botdot-run', '--keep', '--', 'tool'], env: { BOTDOT_SECRET: secret, PLAIN: 'x', SHELLISH: shell }, cwd: '/workspace/ann' });
    assert.equal(r.started, true);
    assert.match(r.unit, /^botdot-start-[a-z0-9]+$/);
    const text = fs.readFileSync(seen, 'utf8');
    const args = text.split('\n').filter((l) => l.startsWith('ARG ')).map((l) => l.slice(4));
    assert.ok(args.includes('--working-directory=/workspace/ann'));
    assert.ok(args.includes('--collect'));
    assert.deepEqual(args.slice(args.indexOf('--') + 1), ['/usr/bin/botdot-run', '--keep', '--', 'tool']);
    assert.ok(!text.split('ENVFILE-MODE')[0].includes('sekrit'), 'the secret is on no argument');
    assert.match(text, /ENVFILE-MODE 600/);
    assert.ok(text.includes('BOTDOT_SECRET="sekrit \\"quoted\\" value\nwith a line"'), 'quoted for systemd, its line break kept as one');
    assert.ok(text.includes('PLAIN="x"'));
    assert.ok(text.includes('SHELLISH="costs \\$5 and \\`date\\` and a \\\\ backslash"'), '$, ` and \\ escaped for systemd');
    const file = args.find((a) => a.startsWith('EnvironmentFile=')).slice('EnvironmentFile='.length);
    assert.ok(!fs.existsSync(file), 'the file is removed once the unit is started');
  } finally { await s.done(); fs.rmSync(bin, { recursive: true, force: true }); }
});

test('call 3 ends every command of a run with what it started, and leaves another run alone', { skip }, async () => {
  const s = await setup();
  try {
    const child = path.join(s.dir, 'child.pid');
    const mine = s.pc.run({ argv: ['sh', '-c', 'sleep 300 & echo $! > "$1"; wait', 'sh', child], run: 'run-a', timeoutMs: 60_000 });
    const other = s.pc.run({ argv: ['sleep', '300'], run: 'run-b', timeoutMs: 60_000 });
    await waitFor(() => fs.existsSync(child) && fs.readFileSync(child, 'utf8').trim(), 'the background program');
    const bg = Number(fs.readFileSync(child, 'utf8'));
    const ended = await s.pc.endRun('run-a');
    assert.ok(ended.ended >= 1);
    const r = await mine;
    assert.equal(r.timedOut, false);
    assert.notEqual(r.exit, 0, 'it was ended, not finished');
    await waitFor(() => !alive(bg), 'what it started to end too');
    // The other run goes on.
    await new Promise((res) => setTimeout(res, 200));
    let settled = false;
    other.then(() => { settled = true; });
    await new Promise((res) => setTimeout(res, 200));
    assert.equal(settled, false, 'run-b is still running');
    assert.equal((await s.pc.endRun('run-none')).ended, 0);
    await s.pc.endRun('run-b');
    await other;
    await assert.rejects(s.pc.endRun('bad id with spaces'), /say which run/);
  } finally { await s.done(); }
});

test('call 3 also ends a botdot-run that call 2 started for the run, and one that ignores the first signal', { skip }, async () => {
  const s = await setup();
  try {
    const out = path.join(s.dir, 'pid2');
    // botdot-run's own words in its command line, as the real one has them: --run <id> after botdot-run.
    await s.pc.start({ argv: ['sh', '-c', 'trap "" TERM; echo $$ > "$1"; while true; do sleep 1; done', 'botdot-run', out, '--keep', '--run', 'run-c'] });
    await waitFor(() => fs.existsSync(out), 'its pid');
    const pid = Number(fs.readFileSync(out, 'utf8'));
    s.pids.push(pid);
    assert.ok(alive(pid));
    await s.pc.endRun('run-c');
    await waitFor(() => !alive(pid), 'it to be killed after the first signal was ignored', 9000);
  } finally { await s.done(); }
});

test('call 4 puts a file whole or not at all: pieces, the size checked, the mode given, folders made, a file of the same name replaced', { skip }, async () => {
  const s = await setup();
  try {
    const file = path.join(s.dir, 'deep', 'er', 'a.bin');
    const data = Buffer.from(Array.from({ length: 300 }, (_, i) => i % 256));
    const a = await s.pc.put({ path: file, size: 300, offset: 0, data: data.subarray(0, 100), upload: 'abcd1234', mode: '640' });
    assert.deepEqual({ ok: a.ok, done: a.done }, { ok: true, done: false });
    assert.equal(fs.existsSync(file), false, 'half a file is not the file');
    const b = await s.pc.put({ path: file, size: 300, offset: 100, data: data.subarray(100), upload: 'abcd1234', mode: '640' });
    assert.deepEqual({ ok: b.ok, done: b.done }, { ok: true, done: true });
    assert.deepEqual(fs.readFileSync(file), data);
    assert.equal(fs.statSync(file).mode & 0o777, 0o640);
    assert.deepEqual(fs.readdirSync(path.dirname(file)), ['a.bin'], 'no part is left');
    // The same name again replaces it, whole.
    await s.pc.put({ path: file, size: 3, offset: 0, data: Buffer.from('new'), upload: 'efgh5678' });
    assert.equal(fs.readFileSync(file, 'utf8'), 'new');
    assert.equal(fs.statSync(file).mode & 0o777, 0o640, 'no mode named: a file that is there keeps its own');
    // An empty file.
    const empty = path.join(s.dir, 'empty');
    assert.equal((await s.pc.put({ path: empty, size: 0, offset: 0, data: Buffer.alloc(0), upload: 'ijkl9012' })).done, true);
    assert.equal(fs.statSync(empty).size, 0);
    assert.equal(fs.statSync(empty).mode & 0o777, 0o644, 'a new file is 644 by default');
    // A link is written through, and its target keeps its mode.
    const target = path.join(s.dir, 'target.sh');
    fs.writeFileSync(target, 'old', { mode: 0o755 });
    fs.chmodSync(target, 0o755);
    const link = path.join(s.dir, 'link.sh');
    fs.symlinkSync(target, link);
    assert.equal((await s.pc.put({ path: link, size: 3, offset: 0, data: Buffer.from('new'), upload: 'mnop3456' })).done, true);
    assert.equal(fs.lstatSync(link).isSymbolicLink(), true, 'the link is still a link');
    assert.equal(fs.readFileSync(target, 'utf8'), 'new');
    assert.equal(fs.statSync(target).mode & 0o777, 0o755);
  } finally { await s.done(); }
});

test('call 4 refuses what is wrong and leaves no file: a wrong size, a piece out of order, a folder, a path that is not whole', { skip }, async () => {
  const s = await setup();
  try {
    const file = path.join(s.dir, 'x.txt');
    fs.writeFileSync(file, 'old');
    const short = await s.pc.put({ path: file, size: 10, offset: 0, data: Buffer.from('abcde'), upload: 'aaaa1111' });
    assert.equal(short.done, false);
    const wrong = await s.pc.put({ path: file, size: 10, offset: 5, data: Buffer.from('fg'), upload: 'aaaa1111' });
    assert.equal(wrong.ok, true);
    // It ends at a different size than it said: refused, and the old file stays.
    const bad = await s.pc.put({ path: file, size: 9, offset: 7, data: Buffer.from('hij'), upload: 'aaaa1111' });
    assert.equal(bad.ok, false);
    assert.match(bad.why, /different size/);
    assert.equal(fs.readFileSync(file, 'utf8'), 'old', 'the file that was there is untouched');
    assert.deepEqual(fs.readdirSync(s.dir).filter((n) => n.includes('.part')), [], 'no part is left');
    const order = await s.pc.put({ path: file, size: 10, offset: 4, data: Buffer.from('x'), upload: 'bbbb2222' });
    assert.equal(order.ok, false);
    assert.match(order.why, /out of order/);
    const folder = path.join(s.dir, 'folder');
    fs.mkdirSync(folder);
    const into = await s.pc.put({ path: folder, size: 1, offset: 0, data: Buffer.from('x'), upload: 'cccc3333' });
    assert.equal(into.ok, false);
    assert.deepEqual(fs.readdirSync(folder), []);
    await assert.rejects(s.pc.put({ path: 'relative.txt', size: 1, offset: 0, data: Buffer.from('x'), upload: 'dddd4444' }), /whole path/);
    await assert.rejects(s.pc.put({ path: file, size: 1, offset: 0, data: Buffer.from('x'), upload: 'bad id' }), /an id and a mode/);
    await assert.rejects(s.pc.put({ path: file, size: 1, offset: 0, data: Buffer.from('x'), upload: 'eeee5555', mode: '9999' }), /an id and a mode/);
  } finally { await s.done(); }
});

test('call 5 gets a file, or a piece of it, with its size, and says why when it can not', { skip }, async () => {
  const s = await setup();
  try {
    const file = path.join(s.dir, 'g.bin');
    const data = Buffer.from(Array.from({ length: 1000 }, (_, i) => (i * 7) % 256));
    fs.writeFileSync(file, data);
    const all = await s.pc.get({ path: file });
    assert.equal(all.ok, true);
    assert.equal(all.size, 1000);
    assert.deepEqual(all.bytes, data);
    const part = await s.pc.get({ path: file, offset: 100, length: 50 });
    assert.deepEqual(part.bytes, data.subarray(100, 150));
    assert.equal(part.size, 1000);
    assert.equal((await s.pc.get({ path: file, offset: 1000, length: 50 })).bytes.length, 0);
    const none = await s.pc.get({ path: path.join(s.dir, 'nothing') });
    assert.deepEqual({ ok: none.ok, why: none.why }, { ok: false, why: 'No such file or folder' });
    const dir = await s.pc.get({ path: s.dir });
    assert.equal(dir.ok, false);
    fs.writeFileSync(path.join(s.dir, 'locked'), 'x', { mode: 0o000 });
    if (process.getuid && process.getuid() !== 0) assert.equal((await s.pc.get({ path: path.join(s.dir, 'locked') })).why, 'Permission denied');
    await assert.rejects(s.pc.get({ path: 'relative' }), /whole path/);
  } finally { await s.done(); }
});

test('call 1 can ask for more output than the usual cut, up to what one message holds', { skip }, async () => {
  const s = await setup();
  try {
    const r = await s.pc.run({ argv: ['sh', '-c', 'head -c 3000000 /dev/zero | tr "\\0" a'], maxOutput: 4 * 1024 * 1024 });
    assert.equal(r.bytes.stdout.length, 3000000);
    assert.equal(r.truncated, false);
    const cap = await s.pc.run({ argv: ['sh', '-c', 'head -c 9000000 /dev/zero | tr "\\0" a'], maxOutput: 100 * 1024 * 1024 });
    assert.equal(cap.bytes.stdout.length, 8 * 1024 * 1024, 'never past 8 MB');
    assert.equal(cap.truncated, true);
  } finally { await s.done(); }
});

// ---------- call 6: a request to a loopback port or a unix socket (#2124) ----------

// A little HTTP server of this test's own, standing in for computer-server (a port) and the bridge's socket.
async function stand({ socket = false } = {}) {
  const seen = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      seen.push({ method: req.method, url: req.url, headers: req.headers, body: Buffer.concat(chunks).toString() });
      if (req.url === '/missing') { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('no such thing'); }
      if (req.url === '/slow') return; // never answers
      if (req.url === '/big') { res.writeHead(200); return res.end(Buffer.alloc(9 * 1024 * 1024, 97)); }
      res.writeHead(200, { 'Content-Type': 'application/json', 'X-Seen': 'yes' });
      res.end(JSON.stringify({ echoed: Buffer.concat(chunks).toString() }));
    });
  });
  const where = socket ? path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-sock-')), 'bridge.sock') : null;
  await new Promise((r) => (socket ? server.listen(where, r) : server.listen(0, '127.0.0.1', r)));
  return { seen, server, where, port: socket ? null : server.address().port, close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(r); }) };
}

test('call 6 makes a request to a loopback port: the method, path, headers and body go, the status, headers and body come back', { skip }, async () => {
  const s = await setup();
  const web = await stand();
  try {
    const r = await s.pc.request({ port: web.port, method: 'POST', path: '/cmd?x=1', headers: { 'Content-Type': 'application/json', 'X-Tool': 'click' }, body: JSON.stringify({ command: 'screenshot' }) });
    assert.equal(r.status, 200);
    assert.equal(r.headers['x-seen'], 'yes');
    assert.deepEqual(JSON.parse(r.text), { echoed: '{"command":"screenshot"}' });
    assert.equal(web.seen[0].method, 'POST');
    assert.equal(web.seen[0].url, '/cmd?x=1');
    assert.equal(web.seen[0].headers['x-tool'], 'click');
    assert.equal(web.seen[0].headers['content-type'], 'application/json');
    assert.equal((await s.pc.request({ port: web.port, path: '/status' })).status, 200);
    assert.equal(web.seen[1].method, 'GET');
    const missing = await s.pc.request({ port: web.port, path: '/missing' });
    assert.equal(missing.status, 404, 'a status is an answer, not an error');
    assert.equal(missing.text, 'no such thing');
  } finally { await web.close(); await s.done(); }
});

test('call 6 reaches a unix socket by its whole path', { skip: skip || (process.platform === 'win32' && 'posix only') }, async () => {
  const s = await setup();
  const web = await stand({ socket: true });
  try {
    const r = await s.pc.request({ socket: web.where, method: 'POST', path: '/x', body: 'hello' });
    assert.equal(r.status, 200);
    assert.deepEqual(JSON.parse(r.text), { echoed: 'hello' });
  } finally { await web.close(); await s.done(); fs.rmSync(path.dirname(web.where), { recursive: true, force: true }); }
});

test('call 6 says when nothing answers, and when it takes too long', { skip }, async () => {
  const s = await setup();
  const web = await stand();
  try {
    const closed = await stand();
    const port = closed.port;
    await closed.close();
    await assert.rejects(s.pc.request({ port, path: '/' }), (e) => e.code === 'failed' && /could not be reached/.test(e.message));
    await assert.rejects(s.pc.request({ socket: path.join(s.dir, 'no-such.sock'), path: '/' }), (e) => e.code === 'failed' && /could not be reached/.test(e.message));
    await assert.rejects(s.pc.request({ port: web.port, path: '/slow', timeoutMs: 1000 }), (e) => e.code === 'failed' && /did not answer in 1(\.0)? seconds/.test(e.message));
  } finally { await web.close(); await s.done(); }
});

test('call 6 cuts what it gives back at 8 MB and says so', { skip }, async () => {
  const s = await setup();
  const web = await stand();
  try {
    const r = await s.pc.request({ port: web.port, path: '/big' });
    assert.equal(r.truncated, true);
    assert.equal(r.body.length, 8 * 1024 * 1024);
  } finally { await web.close(); await s.done(); }
});

test('call 6 goes to the loopback and a socket only: it names no other address and refuses what is not a plain request', { skip }, async () => {
  const s = await setup();
  const web = await stand();
  try {
    // The call has no host: a field that names one is ignored, and the request is to 127.0.0.1.
    const r = await s.pc.send('request', { port: web.port, host: 'example.com', method: 'GET', path: '/', timeout: 5 }, 5000);
    assert.equal(r.status, 200);
    assert.equal(web.seen.at(-1).headers.host, `127.0.0.1:${web.port}`);
    const refused = async (fields, re) => assert.rejects(s.pc.send('request', { timeout: 5, ...fields }, 5000), (e) => re.test(e.message), JSON.stringify(fields));
    await refused({ port: web.port, socket: '/tmp/x.sock' }, /not both/);
    await refused({}, /not both/);
    await refused({ port: 0 }, /port is a whole number/);
    await refused({ port: 70000 }, /port is a whole number/);
    await refused({ port: '80' }, /port is a whole number/);
    await refused({ socket: 'relative.sock' }, /whole path/);
    await refused({ socket: '/run/../etc/x' }, /whole path/);
    await refused({ port: web.port, method: 'TRACE' }, /GET, POST, PUT or DELETE/);
    await refused({ port: web.port, path: 'no-slash' }, /starts with \//);
    await refused({ port: web.port, path: '/a b' }, /starts with \//);
    await refused({ port: web.port, path: '/a\r\nHost: x' }, /starts with \//);
    await refused({ port: web.port, headers: { 'X-A': 'one\r\nX-B: two' } }, /header is a name/);
    await refused({ port: web.port, headers: { 'Bad Name': 'x' } }, /header is a name/);
    await refused({ port: web.port, body: '!!!notbase64' }, /body is base64/);
    await refused({ port: web.port, timeout: 5000 }, /up to 900 seconds/);
    assert.equal(web.seen.length, 1, 'nothing refused reached the server');
  } finally { await web.close(); await s.done(); }
});

// ---------- call 7: a byte stream to a loopback port (ADR 335, #2125) ----------

const net = require('node:net');
const closedPort = async () => { const t = net.createServer(); await new Promise((r) => t.listen(0, '127.0.0.1', r)); const { port } = t.address(); await new Promise((r) => t.close(r)); return port; };
// A port that stands for websockify: `onConnection(socket)` is the test's.
async function tcp(onConnection) {
  const sockets = new Set();
  const server = net.createServer((c) => { sockets.add(c); c.on('close', () => sockets.delete(c)); c.on('error', () => {}); onConnection(c); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { port: server.address().port, sockets, close: () => new Promise((r) => { for (const c of sockets) c.destroy(); server.close(r); }) };
}
const done = (pipe) => new Promise((r) => (pipe.done ? r() : pipe.once('close', r)));
const readAll = (stream) => new Promise((resolve) => { const parts = []; stream.on('data', (c) => parts.push(c)); stream.once('end', () => resolve(Buffer.concat(parts))); });

test('call 7 carries bytes both ways to a loopback port, with the connector doing the connecting', { skip }, async () => {
  const s = await setup();
  const web = await tcp((c) => c.on('data', (d) => c.write(Buffer.from(d.toString().toUpperCase()))));
  try {
    const pipe = s.pc.stream({ port: web.port });
    const out = [];
    pipe.stdout.on('data', (c) => out.push(c));
    pipe.stdin.write('GET / HTTP/1.1\r\n');
    pipe.stdin.write('Upgrade: websocket\r\n\r\n');
    await waitFor(() => Buffer.concat(out).toString() === 'GET / HTTP/1.1\r\nUPGRADE: WEBSOCKET\r\n\r\n'.toUpperCase(), 'the echo of both writes');
    pipe.kill();
    await done(pipe);
  } finally { await web.close(); await s.done(); }
});

test('call 7: a half-close goes through both ways, and a port that closes ends the stream instead of hanging', { skip }, async () => {
  const s = await setup();
  let seen = null;
  const web = await tcp((c) => { const parts = []; c.on('data', (d) => parts.push(d)); c.on('end', () => { seen = Buffer.concat(parts).toString(); c.end('and goodbye'); }); });
  try {
    const pipe = s.pc.stream({ port: web.port });
    const read = readAll(pipe.stdout);
    pipe.stdin.end('the last of what the viewer sent'); // a half-close: the port still answers
    assert.equal((await read).toString(), 'and goodbye');
    assert.equal(seen, 'the last of what the viewer sent');
    await done(pipe); // both ways done: the stream is over by itself
    assert.equal(pipe.why, undefined);
    await waitFor(() => web.sockets.size === 0, 'the connector to close its end');
    // The port closing at once (a screen that was closed) also ends it.
    const web2 = await tcp((c) => c.destroy());
    const pipe2 = s.pc.stream({ port: web2.port });
    const ended = new Promise((r) => pipe2.stdout.once('end', r));
    pipe2.stdout.resume();
    await ended; // what the viewer reads ends, and its close then ends the stream
    pipe2.kill();
    await done(pipe2);
    await web2.close();
  } finally { await web.close(); await s.done(); }
});

test('call 7 says when nothing listens, names a port only, and takes eight streams at once', { skip }, async () => {
  const s = await setup();
  const web = await tcp(() => {});
  try {
    const pipe = s.pc.stream({ port: await closedPort() });
    await done(pipe);
    assert.match(pipe.why, /could not be reached/);
    const refused = async (fields, re) => assert.rejects(s.pc.send('stream', { window: 1000, ...fields }, 5000), (e) => re.test(e.message), JSON.stringify(fields));
    await refused({}, /port is a whole number/);
    await refused({ port: 0 }, /port is a whole number/);
    await refused({ port: '80' }, /port is a whole number/);
    // A host in the call is ignored: the connection is to 127.0.0.1 (the port above answered, on the loopback only).
    const open = Array.from({ length: 8 }, () => s.pc.stream({ port: web.port }));
    await waitFor(() => web.sockets.size === 8, 'eight streams to open');
    const ninth = s.pc.stream({ port: web.port });
    await done(ninth);
    assert.match(ninth.why, /Too many screens|too many streams/);
    for (const p of open) p.kill();
    await waitFor(() => web.sockets.size === 0, 'the connector to close the streams botdot ended');
  } finally { await web.close(); await s.done(); }
});

test('call 7 holds the PC\'s port back when the viewer reads slowly: a window of bytes in flight, then nothing until it reads', { skip }, async () => {
  const s = await setup();
  const size = 6 * 1024 * 1024;
  const data = Buffer.alloc(size);
  for (let i = 0; i < size; i++) data[i] = (i * 7) % 253;
  let wrote = 0;
  const web = await tcp((c) => { c.write(data, () => { wrote = size; }); });
  try {
    const pipe = s.pc.stream({ port: web.port });
    await new Promise((r) => setTimeout(r, 700)); // the viewer reads nothing
    const ownPcStream = require('../lib/own-pc-stream');
    assert.ok(pipe.stdout.readableLength <= ownPcStream.WINDOW + ownPcStream.BUFFER + ownPcStream.PIECE, `botdot holds ${pipe.stdout.readableLength} bytes of a viewer that read none`);
    assert.ok(pipe.stdout.readableLength > 0);
    let at = 0;
    let ok = true;
    pipe.stdout.on('data', (c) => { for (let i = 0; i < c.length; i++, at++) if (c[i] !== data[at]) ok = false; });
    await waitFor(() => at === size, 'all the bytes to reach the viewer', 30000);
    assert.equal(ok, true);
    assert.equal(wrote, size);
    pipe.kill();
  } finally { await web.close(); await s.done(); }
});

test('call 7 ends its streams when the connection to botdot drops, so none is left on the PC', { skip }, async () => {
  const s = await setup();
  const web = await tcp(() => {});
  try {
    const pipe = s.pc.stream({ port: web.port });
    await waitFor(() => web.sockets.size === 1, 'the stream to open');
    s.child.kill('SIGKILL'); // the connector itself goes: botdot's end is told by the link
    await done(pipe);
    assert.match(pipe.why, /away/);
    await waitFor(() => web.sockets.size === 0, 'the port to see the connection close');
  } finally { await web.close(); await s.done(); }
});

test("call 7: bytes from botdot after its half, or a bad piece, end the stream with the connector's reason, not held without a word", { skip }, async () => {
  const s = await setup();
  const ownPcStream = require('../lib/own-pc-stream');
  // A port that keeps its own side open after the connector's half-close, so the stream is still there for what follows.
  const held = new Set();
  const server = net.createServer({ allowHalfOpen: true }, (c) => { held.add(c); c.on('close', () => held.delete(c)); c.on('error', () => {}); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const web = { port: server.address().port, sockets: held, close: () => new Promise((r) => { for (const c of held) c.destroy(); server.close(r); }) };
  const real = ownPcStream.create;
  try {
    for (const [after, re] of [[true, /no more/], [false, /empty|too big/]]) {
      let raw;
      ownPcStream.create = (o) => { raw = o.send; return real(o); };
      const pipe = s.pc.stream({ port: web.port, graceMs: 60_000 });
      ownPcStream.create = real;
      await waitFor(() => web.sockets.size > 0, 'the stream to open');
      if (after) { pipe.stdin.end(); await new Promise((r) => setTimeout(r, 200)); raw({ type: 'data', data: Buffer.from('more').toString('base64') }); } else raw({ type: 'data', data: '' });
      await Promise.race([done(pipe), new Promise((r, j) => setTimeout(() => j(new Error(`the stream did not end (${after ? 'after half' : 'bad piece'})`)), 5000).unref())]);
      assert.match(String(pipe.why), re, `${after ? 'after half' : 'bad piece'}: ${pipe.why}`);
      for (const c of held) c.destroy();
    }
  } finally { ownPcStream.create = real; await web.close(); await s.done(); }
});
