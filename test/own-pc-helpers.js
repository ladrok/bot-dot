// A fake connector (ADR 330): what the PC's connector does over the wire, scripted from a test. It dials a WebSocket with
// the key in a header, as deploy/own-pc/connector.py does, says hello, and answers the calls it is sent. The seam of the
// own PC's tests: everything above it (the front door, the routes, lib/own-pc.js) runs as it does in the product.
const net = require('node:net');
const crypto = require('node:crypto');
const { EventEmitter } = require('node:events');
const { encode, Parser, acceptKey, OP } = require('../lib/ws');

const HELLO = { type: 'hello', version: '1', host: 'spare-pc-vm', system: 'Ubuntu 24.04.5 LTS', cpus: 4, memory: 8 * 1024 ** 3 };

// Connects to `port` at `path`, asking to upgrade. Resolves to { status, ws } where ws is the fake connector's end
// (null when the answer was not 101), and head: the raw answer's start, for a refusal's text.
function dial({ port, host = '127.0.0.1', path = '/link/tester', headers = {} }) {
  return new Promise((resolve, reject) => {
    const socket = net.connect(port, host);
    const key = crypto.randomBytes(16).toString('base64');
    let raw = Buffer.alloc(0);
    socket.on('error', reject);
    socket.write(`GET ${path} HTTP/1.1\r\n${Object.entries({ Host: host, Upgrade: 'websocket', Connection: 'Upgrade', 'Sec-WebSocket-Version': '13', 'Sec-WebSocket-Key': key, ...headers }).map(([k, v]) => `${k}: ${v}`).join('\r\n')}\r\n\r\n`);
    const onData = (chunk) => {
      raw = Buffer.concat([raw, chunk]);
      const end = raw.indexOf('\r\n\r\n');
      if (end < 0) return;
      socket.off('data', onData);
      const head = raw.subarray(0, end).toString();
      const status = Number(/^HTTP\/1\.1 (\d+)/.exec(head)?.[1]);
      if (status !== 101) { socket.destroy(); return resolve({ status, ws: null, head }); }
      if (!head.includes(acceptKey(key))) { socket.destroy(); return reject(new Error('The accept key is wrong.')); }
      resolve({ status, ws: wrap(socket, raw.subarray(end + 4)), head });
    };
    socket.on('data', onData);
  });
}

// The connector's end: send(object), the 'message' (object) it is sent, 'close', and close().
function wrap(socket, rest) {
  const ws = new EventEmitter();
  const parser = new Parser({ expectMasked: false });
  let closed = false;
  ws.messages = [];
  parser.on('message', (m, isText) => { if (!isText) return; const o = JSON.parse(m.toString()); ws.messages.push(o); ws.emit('message', o); });
  parser.on('ping', (p) => socket.write(encode(OP.PONG, p, true)));
  parser.on('close', () => { socket.write(encode(OP.CLOSE, Buffer.alloc(0), true), () => socket.destroy()); });
  parser.on('error', (e) => ws.emit('error', e));
  socket.on('data', (c) => parser.push(c));
  socket.on('close', () => { closed = true; ws.emit('close'); });
  socket.on('error', () => {});
  ws.send = (o) => { if (!closed) socket.write(encode(OP.TEXT, Buffer.from(JSON.stringify(o)), true)); };
  ws.sendRaw = (opcode, payload) => socket.write(encode(opcode, payload, true));
  ws.close = () => socket.destroy();
  Object.defineProperty(ws, 'closed', { get: () => closed });
  // The next message that `match` accepts (already got, or yet to come).
  ws.next = (match = () => true, ms = 5000) => new Promise((resolve, reject) => {
    const found = ws.messages.find(match);
    if (found) return resolve(found);
    const timer = setTimeout(() => { ws.off('message', on); reject(new Error('The fake connector was sent nothing it waited for.')); }, ms);
    const on = (o) => { if (match(o)) { clearTimeout(timer); ws.off('message', on); resolve(o); } };
    ws.on('message', on);
  });
  if (rest.length) parser.push(rest);
  return ws;
}

// The PC's end of call 7, a byte stream to a loopback port (ADR 335): what the connector does with a stream, scripted from a
// test. `write(buf)` sends bytes up to botdot (in pieces, as far as botdot's credit goes, the rest waits), `half()` says
// no more is coming, `end(error)` ends it; 'data' (a Buffer), 'half' and 'end' (botdot's error, if any) are what botdot sends.
// Each piece botdot sends is credited back at once unless `hold` is true (a PC that is slow to take it); `release()` credits
// what was held. `sent` counts the bytes sent up, `received` the bytes botdot sent.
class PcStream extends EventEmitter {
  constructor(ws, call, window) {
    super();
    this.ws = ws;
    this.call = call;
    this.id = call.id;
    this.window = window;
    this.credit = Number(call.window) || 0;
    this.queue = [];
    this.opened = false;
    this.hold = false;
    this.held = 0;
    this.sent = 0;
    this.received = 0;
    this.halves = 0;
  }
  write(buf) {
    for (let at = 0; at < buf.length; at += 32 * 1024) this.queue.push(buf.subarray(at, at + 32 * 1024));
    this.flush();
  }
  half() { this.queue.push(null); this.flush(); }
  end(error) { this.ws.send({ type: 'end', id: this.id, ...(error ? { error } : {}) }); }
  flush() {
    while (this.opened && this.queue.length) {
      const next = this.queue[0];
      if (next === null) { this.queue.shift(); this.ws.send({ type: 'half', id: this.id }); continue; }
      if (this.credit <= 0) return;
      const n = Math.min(next.length, this.credit);
      this.queue[0] = next.subarray(n);
      if (!this.queue[0].length) this.queue.shift();
      this.credit -= n;
      this.sent += n;
      this.ws.send({ type: 'data', id: this.id, data: next.subarray(0, n).toString('base64') });
    }
  }
  release() { const n = this.held; this.held = 0; if (n) this.ws.send({ type: 'credit', id: this.id, bytes: n }); }
  got(o) {
    if (o.type === 'data') {
      const bytes = Buffer.from(o.data, 'base64');
      this.received += bytes.length;
      this.emit('data', bytes);
      if (this.hold) this.held += bytes.length; else this.ws.send({ type: 'credit', id: this.id, bytes: bytes.length });
    } else if (o.type === 'credit') { this.credit += o.bytes; this.flush(); } else if (o.type === 'half') { this.halves += 1; this.emit('half'); } else if (o.type === 'end') this.emit('end', o.error);
  }
}

// Dials, says hello, waits for the answer to it. A call is answered by `answer(call)` (an object for its result, or
// nothing to leave it hanging); the default runs nothing and answers exit 0. A call 7 (`stream`) is given to
// `stream(call, s)` with a PcStream: it returns `{ error }` to refuse, else the stream is opened, and `ws.streams` has it.
async function connector({ port, key, path, hello = {}, answer, stream, headers = {} }) {
  const r = await dial({ port, path, headers: { 'X-Botdot-Key': key, ...headers } });
  if (!r.ws) return r;
  const { ws } = r;
  ws.streams = new Map();
  ws.on('message', (o) => {
    if (['data', 'half', 'credit', 'end'].includes(o.type)) { ws.streams.get(o.id)?.got(o); return; }
    if (o.type !== 'call') return;
    if (o.op === 'stream' && stream) {
      const s = new PcStream(ws, o, 256 * 1024);
      ws.streams.set(o.id, s);
      const refused = stream(o, s);
      if (refused?.error) { ws.streams.delete(o.id); return ws.send({ type: 'result', id: o.id, error: refused.error }); }
      ws.send({ type: 'result', id: o.id, opened: true, window: 256 * 1024 });
      s.opened = true;
      s.flush();
      return;
    }
    const res = answer ? answer(o) : { exit: 0, stdout: '', stderr: '', timedOut: false };
    if (res) ws.send({ type: 'result', id: o.id, ...res });
  });
  ws.send({ ...HELLO, ...hello });
  await ws.next((o) => o.type === 'hello-ok');
  return r;
}

module.exports = { dial, connector, HELLO, PcStream };
