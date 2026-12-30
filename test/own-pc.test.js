// The own PC's core (lib/own-pc.js, ADR 330): a link code made once and good for ten minutes and one trade, the key
// kept as a hash, the connector's WebSocket with that key, what the PC said of itself, away since a time, a removed PC
// refused and told to stop, and call 1 (run a command) sent and answered. A fake connector over a real WebSocket.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const ownPc = require('../lib/own-pc');
const { connector, dial } = require('./own-pc-helpers');

const ORIGIN = 'https://hq.example';
function setup(opts = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-test-ownpc-'));
  const clock = { t: Date.parse('2026-12-08T10:00:00Z') };
  const pc = ownPc.create(dir, { now: () => clock.t, ...opts });
  const server = http.createServer();
  server.on('upgrade', (req, socket, head) => pc.accept(req, socket, head));
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({
    dir, clock, pc, server, port: server.address().port,
    async done() { pc.close(); await new Promise((r) => server.close(r)); fs.rmSync(dir, { recursive: true, force: true }); },
  })));
}
const linked = async (s) => { const { code } = s.pc.makeLine(); return (await s.pc.trade(code, null)).key; };
const waitFor = async (fn, what) => { for (let i = 0; i < 100; i++) { if (fn()) return; await new Promise((r) => setTimeout(r, 20)); } throw new Error(`Timed out: ${what}`); };

test('a link code is 32 characters, good once and for ten minutes, and its line is a script that names the address and the code', async () => {
  const s = await setup();
  try {
    const { code, expires } = s.pc.makeLine();
    assert.match(code, /^[A-Za-z0-9_-]{32}$/);
    assert.equal(expires, new Date(s.clock.t + 10 * 60_000).toISOString());
    const script = s.pc.script(code, { origin: ORIGIN, account: 'ann' });
    assert.match(script, /^#!\/bin\/sh/);
    assert.ok(script.includes(`${ORIGIN}/connect/ann/${code}`));
    assert.ok(script.includes('wss://hq.example/link/ann'));
    assert.ok(!/__[A-Z]+__/.test(script), 'every stand-in word of the template was filled');
    // The script is read, not used: the code is still good.
    assert.ok(s.pc.script(code, { origin: ORIGIN, account: 'ann' }));
    const first = await s.pc.trade(code, null);
    assert.match(first.key, /^[A-Za-z0-9_-]{43}$/);
    assert.equal(await s.pc.trade(code, null), null, 'a second use is refused');
    assert.equal(s.pc.script(code, { origin: ORIGIN, account: 'ann' }), null, 'a used code gives no script either');
    const { code: late } = s.pc.makeLine();
    s.clock.t += 10 * 60_000 + 1;
    assert.equal(s.pc.script(late, { origin: ORIGIN, account: 'ann' }), null, 'ten minutes later it is none');
    assert.equal(await s.pc.trade(late, null), null);
    assert.equal(await s.pc.trade('x'.repeat(32), null), null, 'a code never made');
    assert.equal(s.pc.connector(late), null, 'nor does it give the connector');
  } finally { await s.done(); }
});

test('only a few codes live at once: a new one ends the oldest', async () => {
  const s = await setup();
  try {
    const codes = Array.from({ length: 6 }, () => s.pc.makeLine().code);
    assert.equal(s.pc.script(codes[0], { origin: ORIGIN, account: 'ann' }), null);
    assert.ok(s.pc.script(codes[5], { origin: ORIGIN, account: 'ann' }));
  } finally { await s.done(); }
});

test('the key is kept as a hash, and a restart forgets the codes but not the PC', async () => {
  const s = await setup();
  try {
    const key = await linked(s);
    const file = fs.readFileSync(path.join(s.dir, 'own-pc.json'), 'utf8');
    assert.ok(!file.includes(key), 'the key itself is nowhere in the file');
    assert.match(JSON.parse(file).keyHash, /^[0-9a-f]{64}$/);
    assert.equal(fs.statSync(path.join(s.dir, 'own-pc.json')).mode & 0o777, 0o600);
    const { code } = s.pc.makeLine();
    const again = ownPc.create(s.dir, { now: () => s.clock.t });
    assert.equal(again.script(code, { origin: ORIGIN, account: 'ann' }), null, 'a restart ends the codes');
    assert.equal(again.status().linked, true);
    again.close();
  } finally { await s.done(); }
});

test('a connector with the key links: connected with its name, CPUs and memory; away since a time after it goes', async () => {
  const s = await setup();
  try {
    assert.deepEqual(s.pc.status(), { linked: false, connected: false });
    const key = await linked(s);
    assert.deepEqual({ ...s.pc.status(), linkedAt: undefined }, { linked: true, connected: false, linkedAt: undefined });
    const { ws } = await connector({ port: s.port, key });
    const st = s.pc.status();
    assert.equal(st.connected, true);
    assert.equal(st.name, 'spare-pc-vm');
    assert.equal(st.cpus, 4);
    assert.equal(st.memory, 8 * 1024 ** 3);
    assert.equal(st.system, 'Ubuntu 24.04.5 LTS');
    assert.equal(st.since, new Date(s.clock.t).toISOString());
    s.clock.t += 5 * 60_000;
    ws.close();
    await waitFor(() => !s.pc.status().connected, 'away');
    const away = s.pc.status();
    assert.equal(away.connected, false);
    assert.equal(away.awaySince, new Date(s.clock.t).toISOString());
    assert.equal(away.name, 'spare-pc-vm', 'what it said of itself stays');
    // It comes back by itself: connected again, a new since.
    s.clock.t += 60_000;
    await connector({ port: s.port, key, hello: { host: 'spare-pc-vm2' } });
    assert.equal(s.pc.status().connected, true);
    assert.equal(s.pc.status().name, 'spare-pc-vm2');
    assert.equal(s.pc.status().awaySince, undefined);
  } finally { await s.done(); }
});

test('a wrong key, none, or a removed PC is refused, and a second connector replaces the first', async () => {
  const s = await setup();
  try {
    const key = await linked(s);
    assert.equal((await dial({ port: s.port, headers: { 'X-Botdot-Key': 'nope' } })).status, 401);
    assert.equal((await dial({ port: s.port })).status, 401);
    assert.equal((await dial({ port: s.port, headers: { 'X-Botdot-Key': key.slice(0, -1) } })).status, 401);
    const a = await connector({ port: s.port, key });
    const b = await connector({ port: s.port, key });
    await waitFor(() => a.ws.closed, 'the first is let go');
    assert.equal(s.pc.status().connected, true);
    await s.pc.remove();
    assert.equal((await dial({ port: s.port, headers: { 'X-Botdot-Key': key } })).status, 401, 'a removed PC is refused');
  } finally { await s.done(); }
});

test('a connector that says nothing is not connected, and is let go', async () => {
  const s = await setup({ helloMs: 100 });
  try {
    const key = await linked(s);
    const { ws } = await dial({ port: s.port, headers: { 'X-Botdot-Key': key } });
    assert.equal(s.pc.status().connected, false);
    await waitFor(() => ws.closed, 'let go');
  } finally { await s.done(); }
});

test('Remove forgets the key, tells the connected connector to stop, and closes it', async () => {
  const s = await setup();
  try {
    const key = await linked(s);
    const { ws } = await connector({ port: s.port, key });
    assert.deepEqual(await s.pc.remove(), { removed: true });
    const told = await ws.next((o) => o.type === 'removed');
    assert.equal(told.type, 'removed');
    await waitFor(() => ws.closed, 'closed');
    assert.deepEqual(s.pc.status(), { linked: false, connected: false });
    assert.equal(fs.existsSync(path.join(s.dir, 'own-pc.json')), false);
    assert.deepEqual(await s.pc.remove(), { removed: false });
  } finally { await s.done(); }
});

test('a trade with the key it already has keeps it; any other replaces it and lets the old connector go', async () => {
  const s = await setup();
  try {
    const key = await linked(s);
    const { ws } = await connector({ port: s.port, key });
    const same = await s.pc.trade(s.pc.makeLine().code, key);
    assert.deepEqual(same, { kept: true });
    assert.equal(s.pc.status().connected, true);
    const other = await s.pc.trade(s.pc.makeLine().code, 'a-key-of-another-pc');
    assert.notEqual(other.key, key);
    await waitFor(() => ws.closed, 'the old connector let go');
    assert.equal((await dial({ port: s.port, headers: { 'X-Botdot-Key': key } })).status, 401);
    assert.equal((await dial({ port: s.port, headers: { 'X-Botdot-Key': other.key } })).status, 101);
  } finally { await s.done(); }
});

test('call 1 is sent with its argv, user, folder, environment, stdin, time limit and run id, and its answer comes back', async () => {
  const s = await setup();
  try {
    const key = await linked(s);
    const sent = [];
    await connector({
      port: s.port, key,
      answer: (c) => { sent.push(c); return { exit: 3, stdout: Buffer.from('out').toString('base64'), stderr: Buffer.from('err').toString('base64'), timedOut: false, truncated: false }; },
    });
    const r = await s.pc.run({ argv: ['sh', '-c', 'cat'], user: 'box', cwd: '/workspace/a', env: { A: '1' }, stdin: 'hello', timeoutMs: 5000, run: 'run-1' });
    assert.deepEqual({ ...r, bytes: undefined }, { exit: 3, stdout: 'out', stderr: 'err', timedOut: false, truncated: false, bytes: undefined });
    assert.equal(sent.length, 1);
    assert.deepEqual({ ...sent[0], id: undefined }, {
      type: 'call', id: undefined, op: 'run', argv: ['sh', '-c', 'cat'], user: 'box', cwd: '/workspace/a', env: { A: '1' },
      stdin: Buffer.from('hello').toString('base64'), timeout: 5, run: 'run-1',
    });
    // Bytes in and out are exact.
    const bytes = Buffer.from([0, 255, 10, 13, 128]);
    let seen;
    await connector({ port: s.port, key, answer: (c) => { seen = c; return { exit: 0, stdout: c.stdin, stderr: '', timedOut: false, truncated: false }; } });
    const echoed = await s.pc.run({ argv: ['cat'], stdin: bytes });
    assert.deepEqual(echoed.bytes.stdout, bytes);
    assert.equal(seen.user, undefined, 'no user asked: none sent, the connector runs it as root');
  } finally { await s.done(); }
});

test('calls answered out of order each get their own answer', async () => {
  const s = await setup();
  try {
    const key = await linked(s);
    const held = [];
    const { ws } = await connector({ port: s.port, key, answer: (c) => { held.push(c); return null; } });
    const a = s.pc.run({ argv: ['one'] });
    const b = s.pc.run({ argv: ['two'] });
    await waitFor(() => held.length === 2, 'both calls sent');
    const reply = (c, out) => ws.send({ type: 'result', id: c.id, exit: 0, stdout: Buffer.from(out).toString('base64'), stderr: '', timedOut: false });
    reply(held[1], 'second');
    reply(held[0], 'first');
    assert.equal((await a).stdout, 'first');
    assert.equal((await b).stdout, 'second');
  } finally { await s.done(); }
});

test('a call to a PC that is away says so at once, and a call in flight when it goes is answered the same', async () => {
  const s = await setup();
  try {
    await assert.rejects(s.pc.run({ argv: ['true'] }), (e) => e.code === 'not-linked');
    const key = await linked(s);
    await assert.rejects(s.pc.run({ argv: ['true'] }), (e) => e.code === 'away' && /away/i.test(e.message));
    const { ws } = await connector({ port: s.port, key, answer: () => null });
    const pending = s.pc.run({ argv: ['sleep', '9'] });
    ws.close();
    await assert.rejects(pending, (e) => e.code === 'away');
  } finally { await s.done(); }
});

test('a call that is never answered ends after its time limit and a grace, as away', async () => {
  const s = await setup({ graceMs: 50 });
  try {
    const key = await linked(s);
    await connector({ port: s.port, key, answer: () => null });
    await assert.rejects(s.pc.run({ argv: ['sleep', '9'], timeoutMs: 100 }), (e) => e.code === 'no-answer');
  } finally { await s.done(); }
});

test('a PC that dials again while its old connection is still open: the calls in flight on the old one are answered as away at once', async () => {
  // #2128 review: the new hello made the new connection current before the old one's close came, so the old one's
  // close found it was no longer current and failed nothing: its calls hung until their time ran out (an hour by default).
  const s = await setup();
  try {
    const key = await linked(s);
    const a = await connector({ port: s.port, key, answer: () => undefined }); // takes the call and never answers
    const call = s.pc.run({ argv: ['sleep', '5'] }).then(() => null, (e) => e);
    await a.ws.next((o) => o.type === 'call');
    await connector({ port: s.port, key }); // the PC's network blipped: it dials again and says hello
    const err = await Promise.race([call, new Promise((r) => setTimeout(() => r('still waiting'), 2000))]);
    assert.notEqual(err, 'still waiting', 'the call on the old connection was not left waiting');
    assert.equal(err && err.code, 'away');
    assert.ok(s.pc.connected(), 'the new connection is the one in use');
    assert.equal((await s.pc.run({ argv: ['true'] })).exit, 0, 'and it takes calls');
  } finally { await s.done(); }
});

test('a connection let in on a key that is gone before its hello (a new code traded, or Remove) is closed, never the PC in use', async () => {
  // #2128 review: the key was checked at the upgrade only, so a PC whose key was replaced or removed between its
  // upgrade and its hello became the current PC, took the calls, and wrote its state back over a removed one.
  const { HELLO } = require('./own-pc-helpers');
  for (const change of ['trade', 'remove']) {
    const s = await setup();
    try {
      const key = await linked(s);
      const { ws } = await dial({ port: s.port, headers: { 'X-Botdot-Key': key } }); // let in, has not said hello yet
      assert.ok(ws, 'the old key is let in at the upgrade');
      if (change === 'trade') await s.pc.trade(s.pc.makeLine().code, null); else await s.pc.remove();
      ws.send(HELLO);
      await waitFor(() => ws.closed, `${change}: the connection is closed`);
      assert.equal(s.pc.connected(), false, `${change}: it is not the PC in use`);
      assert.equal(ws.messages.some((o) => o.type === 'hello-ok'), false, `${change}: it was never told hello-ok`);
      if (change === 'remove') assert.equal(s.pc.status().linked, false, 'remove: nothing was written back');
    } finally { await s.done(); }
  }
});

test('a call without a time limit still sends the hour the server waits for, so the PC ends the command and its tree too', async () => {
  // #2128 review: without timeoutMs no limit was sent, so a hung command ran on for ever on the PC and kept a call
  // slot while the server had given up after an hour.
  const s = await setup();
  try {
    const key = await linked(s);
    let seen = null;
    await connector({ port: s.port, key, answer: (c) => { seen = c; return { exit: 0, stdout: '', stderr: '', timedOut: false, truncated: false }; } });
    await s.pc.run({ argv: ['true'] });
    assert.equal(seen.timeout, 3600);
  } finally { await s.done(); }
});

test('a disconnect on a full disk ends what waited, and throws nothing (#2630)', async (t) => {
  const s = await setup();
  try {
    const key = await linked(s);
    const c = await connector({ port: s.port, key });
    await waitFor(() => s.pc.connected(), 'the connector');
    const { writeFileSync } = fs;
    t.mock.method(fs, 'writeFileSync', (file, ...rest) => {
      if (String(file).startsWith(s.dir)) throw Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' });
      return writeFileSync(file, ...rest);
    });
    c.ws.close();
    await waitFor(() => !s.pc.connected(), 'the disconnect');
  } finally { t.mock.restoreAll(); await s.done(); }
});
