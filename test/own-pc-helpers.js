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

// Dials, says hello, waits for the answer to it. A call is answered by `answer(call)` (an object for its result, or
// nothing to leave it hanging); the default runs nothing and answers exit 0.
async function connector({ port, key, path, hello = {}, answer, headers = {} }) {
  const r = await dial({ port, path, headers: { 'X-Botdot-Key': key, ...headers } });
  if (!r.ws) return r;
  const { ws } = r;
  ws.on('message', (o) => {
    if (o.type !== 'call') return;
    const res = answer ? answer(o) : { exit: 0, stdout: '', stderr: '', timedOut: false };
    if (res) ws.send({ type: 'result', id: o.id, ...res });
  });
  ws.send({ ...HELLO, ...hello });
  await ws.next((o) => o.type === 'hello-ok');
  return r;
}

module.exports = { dial, connector, HELLO };
