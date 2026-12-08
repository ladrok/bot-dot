// The connector's call 7, a byte stream to a loopback port of the own PC (ADR 335, #2125), from botdot's end: lib/own-pc.js
// against a fake connector over a real WebSocket. What the owner's viewer sees of it: bytes pass both ways, a half-close
// reaches the other side and a closed screen ends the stream instead of hanging, a slow viewer holds its PC back after one
// window (the memory of botdot and of the PC stays bounded), and a PC that is away, or whose connector is too old, ends it at once.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const ownPc = require('../lib/own-pc');
const ownPcStream = require('../lib/own-pc-stream');
const { connector } = require('./own-pc-helpers');

const WINDOW = 256 * 1024;
const waitFor = async (fn, what, ms = 5000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error(`Timed out: ${what}`); await new Promise((r) => setTimeout(r, 10)); } };
const closed = (pipe) => new Promise((r) => (pipe.why !== undefined || pipe.done ? r() : pipe.once('close', r)));
const text = (stream) => new Promise((resolve) => { const parts = []; stream.on('data', (c) => parts.push(c)); stream.on('end', () => resolve(Buffer.concat(parts))); stream.on('close', () => resolve(Buffer.concat(parts))); });

async function setup({ stream, hello = { calls: ['run', 'start', 'end', 'put', 'get', 'request', 'stream'] }, answer } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-test-ownpc-stream-'));
  const pc = ownPc.create(dir);
  const server = http.createServer();
  server.on('upgrade', (req, socket, head) => pc.accept(req, socket, head));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const key = (await pc.trade(pc.makeLine().code, null)).key;
  const opened = [];
  const link = await connector({ port: server.address().port, key, hello, answer, stream: stream ? (call, s) => { opened.push(call); return stream(call, s); } : undefined });
  return {
    pc, link, opened,
    async done() { link.ws?.close(); pc.close(); await new Promise((r) => server.close(r)); fs.rmSync(dir, { recursive: true, force: true }); },
  };
}

test('bytes pass both ways between the viewer and the PC\'s port, and the call names a loopback port and its window', async () => {
  const s = await setup({ stream: (call, st) => { st.on('data', (b) => st.write(Buffer.from(b.toString().toUpperCase()))); } });
  try {
    const pipe = s.pc.stream({ port: 6111 });
    pipe.stdin.write('hello ');
    pipe.stdin.write('world');
    await waitFor(() => s.link.ws.streams.size === 1 && s.link.ws.streams.get('1')?.received === 11, 'the PC to get what the viewer wrote');
    const got = [];
    pipe.stdout.on('data', (c) => got.push(c));
    await waitFor(() => Buffer.concat(got).toString() === 'HELLO WORLD', 'what the PC sent to reach the viewer');
    assert.equal(s.opened[0].op, 'stream');
    assert.equal(s.opened[0].port, 6111);
    assert.equal(s.opened[0].window, WINDOW);
    assert.deepEqual(Object.keys(s.opened[0]).sort(), ['id', 'op', 'port', 'type', 'window'], 'nothing but a port: no address, no command');
    pipe.kill();
  } finally { await s.done(); }
});

test("the viewer's half-close reaches the PC, which may still send, and the PC's half-close ends what the viewer reads", async () => {
  const s = await setup({ stream: () => {} });
  try {
    const pipe = s.pc.stream({ port: 6111 });
    pipe.stdin.write('bye');
    pipe.stdin.end(); // the viewer will send no more
    const st = await waitFor(() => s.link.ws.streams.get('1'), 'the stream to open');
    await waitFor(() => st.halves === 1, "the viewer's half-close to reach the PC");
    assert.equal(st.received, 3, 'its last bytes came before the half-close');
    // The PC still sends, then closes its side: the viewer reads it all and then the end.
    const read = text(pipe.stdout);
    st.write(Buffer.from('the last of it'));
    st.half();
    assert.equal((await read).toString(), 'the last of it');
    await closed(pipe);
    assert.equal(pipe.why, undefined, 'both ways done is no error');
  } finally { await s.done(); }
});

test("the PC's half-close ends the viewer's stream, and the viewer's close then ends it on the PC", async () => {
  const s = await setup({ stream: () => {} });
  try {
    const pipe = s.pc.stream({ port: 6111 });
    const st = await waitFor(() => s.link.ws.streams.get('1'), 'the stream to open');
    const ended = new Promise((r) => pipe.stdout.once('end', r));
    pipe.stdout.resume();
    st.half(); // websockify closed: the screen was closed
    await ended;
    const told = new Promise((r) => st.once('end', r));
    pipe.kill(); // server.js's close: the viewer's socket is gone
    await told;
    await closed(pipe);
  } finally { await s.done(); }
});

test("a port that never closes its side after the viewer closed is not waited for for ever: the stream is ended after a grace", async () => {
  const s = await setup({ stream: () => {} });
  try {
    const pipe = s.pc.stream({ port: 6111, graceMs: 150 });
    const st = await waitFor(() => s.link.ws.streams.get('1'), 'the stream to open');
    const told = new Promise((r) => st.once('end', r));
    pipe.stdin.end(); // the viewer closed; the PC's port does not
    await waitFor(() => st.halves === 1, 'the half-close to reach the PC');
    await told;
    await closed(pipe);
  } finally { await s.done(); }
});

test('a closed screen: the PC ends the stream, with its reason, and the viewer is told at once', async () => {
  const s = await setup({ stream: () => {} });
  try {
    const pipe = s.pc.stream({ port: 6111 });
    const st = await waitFor(() => s.link.ws.streams.get('1'), 'the stream to open');
    st.end('the port was closed: Connection reset by peer');
    await closed(pipe);
    assert.match(pipe.why, /Connection reset/);
  } finally { await s.done(); }
});

test('a port nothing listens on ends the stream with what the PC said, and writes before it was open are not lost on a good one', async () => {
  const s = await setup({ stream: (call) => (call.port === 6150 ? { error: 'it could not be reached: Connection refused' } : undefined) });
  try {
    const refused = s.pc.stream({ port: 6150 });
    refused.stdin.write('anything');
    await closed(refused);
    assert.match(refused.why, /Connection refused/);
    const fine = s.pc.stream({ port: 6111 });
    fine.stdin.write('GET / HTTP/1.1');
    const st = await waitFor(() => s.link.ws.streams.get('2'), 'the second stream to open');
    await waitFor(() => st.received === 14, 'the bytes written before it opened');
    fine.kill();
  } finally { await s.done(); }
});

test('a slow viewer does not grow botdot\'s memory without bound: the PC stops after one window, and everything arrives once the viewer reads', async () => {
  const s = await setup({ stream: () => {} });
  try {
    const pipe = s.pc.stream({ port: 6111 });
    const st = await waitFor(() => s.link.ws.streams.get('1'), 'the stream to open');
    const big = Buffer.alloc(8 * 1024 * 1024);
    for (let i = 0; i < big.length; i++) big[i] = i % 251;
    st.write(big); // the viewer reads nothing yet
    await new Promise((r) => setTimeout(r, 300));
    assert.ok(st.sent <= WINDOW + ownPcStream.BUFFER + 64 * 1024, `the PC sent ${st.sent} bytes to a viewer that read none`);
    assert.ok(st.sent >= WINDOW, 'it filled its window');
    // The viewer reads: all of it arrives, in order.
    let at = 0;
    let ok = true;
    pipe.stdout.on('data', (c) => { for (let i = 0; i < c.length; i++, at++) if (c[i] !== big[at]) ok = false; });
    await waitFor(() => at === big.length, 'every byte to reach the viewer', 20000);
    assert.equal(ok, true, 'the bytes are the ones sent, in order');
    pipe.kill();
  } finally { await s.done(); }
});

test('a PC that is slow to take what the viewer sends holds the viewer back: it has sent one window and its write says to wait', async () => {
  const s = await setup({ stream: (_c, st) => { st.hold = true; } });
  try {
    const pipe = s.pc.stream({ port: 6111 });
    const st = await waitFor(() => s.link.ws.streams.get('1'), 'the stream to open');
    const big = Buffer.alloc(4 * 1024 * 1024, 7);
    let wrote = 0;
    let waited = false;
    const write = () => { while (wrote < big.length) { const piece = big.subarray(wrote, wrote + 16 * 1024); wrote += piece.length; if (!pipe.stdin.write(piece)) { waited = true; pipe.stdin.once('drain', write); return; } } pipe.stdin.end(); };
    write();
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(st.received, WINDOW, 'exactly one window went to a PC that credited none of it');
    assert.equal(waited, true, 'the writer was told to wait');
    assert.ok(wrote < WINDOW + 256 * 1024, `the viewer's side took ${wrote} bytes of its 4 MB`);
    st.hold = false;
    st.release();
    await waitFor(() => st.received === big.length, 'the rest to follow the credit', 20000);
    pipe.kill();
  } finally { await s.done(); }
});

test('the viewer going away tells the PC the stream is over', async () => {
  const s = await setup({ stream: () => {} });
  try {
    const pipe = s.pc.stream({ port: 6111 });
    const st = await waitFor(() => s.link.ws.streams.get('1'), 'the stream to open');
    const told = new Promise((r) => st.once('end', r));
    pipe.kill();
    await told;
    await closed(pipe);
    pipe.kill(); // twice is harmless
  } finally { await s.done(); }
});

test('a PC that goes away ends every open stream at once, saying so', async () => {
  const s = await setup({ stream: () => {} });
  try {
    const one = s.pc.stream({ port: 6111 });
    const two = s.pc.stream({ port: 6112 });
    await waitFor(() => s.link.ws.streams.size === 2, 'both streams to open');
    s.link.ws.close();
    await Promise.all([closed(one), closed(two)]);
    assert.match(one.why, /away/);
    // Asked again while away: ended at once, nothing sent anywhere.
    const again = s.pc.stream({ port: 6111 });
    await closed(again);
    assert.match(again.why, /away/);
  } finally { await s.done(); }
});

test('no PC linked: a stream ends at once with that said', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-test-ownpc-stream-none-'));
  const pc = ownPc.create(dir);
  try {
    const pipe = pc.stream({ port: 6111 });
    await closed(pipe);
    assert.match(pipe.why, /No own PC is linked/);
  } finally { pc.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test("a connector older than call 7 is told to be updated, and nothing is sent to it", async () => {
  const sent = [];
  const s = await setup({ hello: { calls: ['run', 'start', 'end', 'put', 'get', 'request'] }, answer: (c) => { sent.push(c); return { exit: 0, stdout: '', stderr: '', timedOut: false }; } });
  try {
    assert.equal(s.pc.answers('stream'), false);
    const pipe = s.pc.stream({ port: 6111 });
    pipe.stdin.write('x');
    await closed(pipe);
    assert.match(pipe.why, /older than this botdot needs/);
    assert.deepEqual(sent, []);
  } finally { await s.done(); }
});

test('at most 8 streams at once: a ninth is refused and the others go on', async () => {
  const s = await setup({ stream: () => {} });
  try {
    const open = [];
    for (let i = 0; i < 8; i++) open.push(s.pc.stream({ port: 6111 + i }));
    const ninth = s.pc.stream({ port: 6120 });
    await closed(ninth);
    assert.match(ninth.why, /Too many/);
    await waitFor(() => s.link.ws.streams.size === 8, 'the eight to be open');
    for (const p of open) p.kill();
  } finally { await s.done(); }
});

test('messages for a stream botdot does not have open, or one it has closed, change nothing', async () => {
  const s = await setup({ stream: () => {} });
  try {
    const pipe = s.pc.stream({ port: 6111 });
    const st = await waitFor(() => s.link.ws.streams.get('1'), 'the stream to open');
    pipe.kill();
    await closed(pipe);
    st.write(Buffer.from('late'));
    s.link.ws.send({ type: 'data', id: '999', data: Buffer.from('nobody').toString('base64') });
    s.link.ws.send({ type: 'end', id: '999' });
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(s.pc.connected(), true);
  } finally { await s.done(); }
});

test("a PC that sends past botdot's window, or a bad piece, ends the stream and is told so, so it can't grow botdot's memory", async () => {
  const play = (feed) => {
    const sent = [];
    const pipe = ownPcStream.create({ send: (m) => sent.push(m) });
    pipe.opened(ownPcStream.WINDOW);
    let why;
    const closed = Promise.race([new Promise((resolve) => pipe.on('close', () => { why = pipe.why; resolve(); })), new Promise((resolve) => setTimeout(resolve, 500).unref())]);
    feed(pipe); // the viewer reads nothing: no credit goes back
    return { sent, pipe, closed, get why() { return why; } };
  };
  const piece = Buffer.alloc(ownPcStream.PIECE, 1).toString('base64');
  const over = play((p) => { for (let i = 0; i <= ownPcStream.WINDOW / ownPcStream.PIECE; i++) p.got({ type: 'data', data: piece }); });
  await over.closed;
  assert.match(over.why, /window/);
  assert.ok(over.sent.some((m) => m.type === 'end' && /window/.test(m.error)), 'the PC is told');
  assert.ok(over.pipe.stdout.readableLength <= ownPcStream.WINDOW, 'botdot holds at most one window');

  const within = play((p) => { for (let i = 0; i < ownPcStream.WINDOW / ownPcStream.PIECE; i++) p.got({ type: 'data', data: piece }); });
  assert.equal(within.pipe.done, false, 'one whole window is the PC\'s to send');
  within.pipe.kill();

  for (const bad of [{ type: 'data', data: '' }, { type: 'data', data: Buffer.alloc(ownPcStream.PIECE + 1).toString('base64') }]) {
    const b = play((p) => p.got(bad));
    await b.closed;
    assert.ok(b.why, 'a bad piece ends the stream, not dropped without a word');
    assert.ok(b.sent.some((m) => m.type === 'end' && m.error));
  }
  const after = play((p) => { p.got({ type: 'half' }); p.got({ type: 'data', data: piece }); });
  await after.closed;
  assert.ok(after.why, 'bytes after the PC said it sends no more end the stream');
});
