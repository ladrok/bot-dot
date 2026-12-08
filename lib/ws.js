// @ts-check
// A WebSocket (RFC 6455) as far as botdot needs one with no dependency: the own PC's connector dials the account's
// server and keeps one (lib/own-pc.js, ADR 330). Text and binary messages, ping, pong and close, fragmented messages,
// a size limit. No extensions, no compression. The server side is `accept`; `encode` and `Parser` are what a client
// (the tests' fake connector) needs too.
const crypto = require('node:crypto');
const { EventEmitter } = require('node:events');

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const OP = { CONT: 0, TEXT: 1, BINARY: 2, CLOSE: 8, PING: 9, PONG: 10 };
// The most one message may carry: a command's output is cut at 2 MB each for stdout and stderr (lib/computers.js
// RUN_MAX_BUFFER) and sent as text.
const MAX_MESSAGE = 16 * 1024 * 1024;

/** @param {string} key the client's Sec-WebSocket-Key @returns {string} */
const acceptKey = (key) => crypto.createHash('sha1').update(key + GUID).digest('base64');

// One frame as bytes. A client's frames are masked, a server's are not.
/** @param {number} opcode @param {Buffer} payload @param {boolean} [mask] @returns {Buffer} */
function encode(opcode, payload, mask = false) {
  const n = payload.length;
  const head = n < 126 ? Buffer.from([0x80 | opcode, (mask ? 0x80 : 0) | n])
    : n < 65536 ? Buffer.from([0x80 | opcode, (mask ? 0x80 : 0) | 126, n >> 8, n & 255])
      : (() => { const b = Buffer.alloc(10); b[0] = 0x80 | opcode; b[1] = (mask ? 0x80 : 0) | 127; b.writeBigUInt64BE(BigInt(n), 2); return b; })();
  if (!mask) return Buffer.concat([head, payload]);
  const key = crypto.randomBytes(4);
  const body = Buffer.from(payload);
  for (let i = 0; i < body.length; i++) body[i] ^= key[i & 3];
  return Buffer.concat([head, key, body]);
}

// What arrives, frame by frame: emits 'message' (Buffer, isText), 'ping' (Buffer), 'pong' (Buffer), 'close' (code) and
// 'error' (Error) for something a peer must not send.
class Parser extends EventEmitter {
  constructor({ max = MAX_MESSAGE, expectMasked = true } = {}) {
    super();
    this.max = max;
    this.expectMasked = expectMasked;
    /** @type {Buffer} */ this.buf = Buffer.alloc(0);
    /** @type {Buffer[]} */ this.parts = [];
    this.size = 0;
    this.textMessage = false;
  }

  /** @param {Buffer} chunk */
  push(chunk) {
    this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : chunk;
    for (;;) {
      const b = this.buf;
      if (b.length < 2) return;
      const fin = !!(b[0] & 0x80);
      const op = b[0] & 15;
      const masked = !!(b[1] & 0x80);
      let n = b[1] & 127;
      let at = 2;
      if (b[0] & 0x70) return this.emit('error', new Error('Extensions are not used.'));
      if (masked !== this.expectMasked) return this.emit('error', new Error('A frame is masked as only a client\'s are.'));
      if (n === 126) { if (b.length < 4) return; n = b.readUInt16BE(2); at = 4; }
      else if (n === 127) {
        if (b.length < 10) return;
        const big = b.readBigUInt64BE(2);
        if (big > BigInt(this.max)) return this.emit('error', new Error('A message is too large.'));
        n = Number(big); at = 10;
      }
      if (n > this.max || this.size + n > this.max) return this.emit('error', new Error('A message is too large.'));
      const need = at + (masked ? 4 : 0) + n;
      if (b.length < need) return;
      let payload = b.subarray(at + (masked ? 4 : 0), need);
      if (masked) {
        const key = b.subarray(at, at + 4);
        payload = Buffer.from(payload);
        for (let i = 0; i < payload.length; i++) payload[i] ^= key[i & 3];
      }
      this.buf = b.subarray(need);
      if (op >= 8) { // a control frame: never fragmented, short
        if (!fin || n > 125) return this.emit('error', new Error('A control frame is wrong.'));
        if (op === OP.PING) this.emit('ping', payload);
        else if (op === OP.PONG) this.emit('pong', payload);
        else if (op === OP.CLOSE) this.emit('close', payload.length >= 2 ? payload.readUInt16BE(0) : 1005);
        else return this.emit('error', new Error('A frame of no kind.'));
        continue;
      }
      if (op === OP.TEXT || op === OP.BINARY) {
        if (this.parts.length) return this.emit('error', new Error('A message began inside another.'));
        this.textMessage = op === OP.TEXT;
      } else if (op !== OP.CONT || !this.parts.length) return this.emit('error', new Error('A frame of no kind.'));
      this.parts.push(payload);
      this.size += n;
      if (fin) {
        const whole = this.parts.length === 1 ? this.parts[0] : Buffer.concat(this.parts);
        this.parts = [];
        this.size = 0;
        this.emit('message', whole, this.textMessage);
      }
    }
  }
}

// The server's side of a WebSocket, once its upgrade was accepted: send(text), ping(), close(code), and the events
// 'message' (string, for text), 'close' and 'pong'. A peer that sends nothing for `idleMs` is closed (the connector
// answers the pings botdot sends it).
/** @param {import('net').Socket} socket @param {Buffer} head @param {{ idleMs?: number, pingMs?: number, max?: number }} [opts] */
function serve(socket, head, { idleMs = 75_000, pingMs = 20_000, max = MAX_MESSAGE } = {}) {
  const ws = new EventEmitter();
  const parser = new Parser({ max });
  let closed = false;
  let idle = setTimeout(() => ws.close(1001), idleMs);
  const seen = () => { clearTimeout(idle); idle = setTimeout(() => ws.close(1001), idleMs); };
  const ping = setInterval(() => { if (!closed) socket.write(encode(OP.PING, Buffer.alloc(0))); }, pingMs);
  const done = () => {
    if (closed) return;
    closed = true;
    clearTimeout(idle);
    clearInterval(ping);
    socket.destroy();
    ws.emit('close');
  };
  Object.assign(ws, {
    /** @param {string} text */
    send(text) { if (!closed) socket.write(encode(OP.TEXT, Buffer.from(text))); },
    /** @param {number} [code] */
    close(code = 1000) {
      if (closed) return;
      const c = Buffer.alloc(2);
      c.writeUInt16BE(code);
      socket.write(encode(OP.CLOSE, c), () => done());
      setTimeout(done, 1000).unref();
    },
  });
  Object.defineProperty(ws, 'open', { get: () => !closed });
  parser.on('message', (m, isText) => { seen(); if (isText) ws.emit('message', m.toString('utf8')); });
  parser.on('ping', (p) => { seen(); if (!closed) socket.write(encode(OP.PONG, p)); });
  parser.on('pong', () => { seen(); ws.emit('pong'); });
  parser.on('close', () => { if (!closed) { try { socket.write(encode(OP.CLOSE, Buffer.alloc(0))); } catch { /* gone */ } } done(); });
  parser.on('error', () => ws.close(1002));
  socket.on('data', (c) => { seen(); parser.push(c); });
  socket.on('close', done);
  socket.on('end', done); // an http server's sockets stay half open after the peer's FIN
  socket.on('error', done);
  if (head?.length) parser.push(head);
  return ws;
}

// The upgrade of `req` answered: 101 with the accept key, then `serve`. null (and nothing written) when the request is
// not a WebSocket's.
/** @param {import('http').IncomingMessage} req @param {import('net').Socket} socket @param {Buffer} head @param {Parameters<typeof serve>[2]} [opts] */
function accept(req, socket, head, opts) {
  const key = req.headers['sec-websocket-key'];
  if (String(req.headers.upgrade || '').toLowerCase() !== 'websocket' || typeof key !== 'string' || req.headers['sec-websocket-version'] !== '13') return null;
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${acceptKey(key)}\r\n\r\n`);
  return serve(socket, head, opts);
}

module.exports = { accept, serve, encode, Parser, acceptKey, OP, MAX_MESSAGE };
