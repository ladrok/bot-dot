// @ts-check
// The account's own PC (ADR 330, #2122): a machine of the owner's, linked with one line pasted on it. The owner makes a
// link code (24 random bytes, in memory, ten minutes, one use, as the phone's code of ADR 165), the PC trades it once
// for its key (32 random bytes; only the hash is kept here), and its connector then dials a WebSocket to this server
// with the key and stays connected. This module knows whether the PC is connected, since when, and what it said of
// itself; it serves the script and the connector for a live code; it forgets the key and tells the connector to stop on
// Remove; and it sends the connector's calls and returns their answers: 1 run a command, 2 start a program that goes on,
// 3 end a run, 4 put a file, 5 get a file (#2123), 6 a request to a loopback port or a unix socket (#2124), 7 a byte stream
// to a loopback port, both ways, windowed, with a half-close (#2125, lib/own-pc-stream.js). What a bot's tools do with them is lib/own-pc-computer.js.
//
// own-pc.json: { keyHash, linkedAt, info, lastSeen }, mode 600. The key itself is on the PC alone.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { readJson, writeJson } = require('./jsonfile');
const ws = require('./ws');
const ownPcStream = require('./own-pc-stream');

const LINK_MS = 10 * 60_000;
const MAX_LINES = 5; // codes alive at once: a new one past that ends the oldest
const TOKEN = /^[A-Za-z0-9_-]{32}$/;
const KIT = path.join(__dirname, '..', 'deploy', 'own-pc');
// How long a connector has to say hello after its upgrade, and the time a call is given past its own limit to come back.
const HELLO_MS = 15_000;
const GRACE_MS = 30_000;
// The PC says these of itself; each is shown to the owner and the Chief, so each is cut and cleaned.
const text = (v, n = 100) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, n);
const count = (v, max) => { const n = Math.floor(Number(v)); return Number.isFinite(n) && n > 0 && n <= max ? n : undefined; };

const hashOf = (key) => crypto.createHash('sha256').update(String(key)).digest('hex');
const sameHash = (a, b) => /^[0-9a-f]{64}$/.test(String(a)) && /^[0-9a-f]{64}$/.test(String(b)) && crypto.timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
const away = (message = 'Your own PC is away.') => Object.assign(new Error(message), { code: 'away' });
// The calls a connector may say it answers (its hello): one older than botdot's own is told to be updated, never guessed at.
const KNOWN_CALLS = ['run', 'start', 'end', 'put', 'get', 'request', 'stream'];
const OLD = 'The connector on your own PC is older than this botdot needs. Run the line from Settings → Computer on the PC again to update it.';

/** @param {string} dataDir @param {{ now?: () => number, helloMs?: number, graceMs?: number, onChange?: () => void }} [opts] */
function create(dataDir, { now = Date.now, helloMs = HELLO_MS, graceMs = GRACE_MS, onChange = () => {} } = {}) {
  const file = path.join(dataDir, 'own-pc.json');
  const lines = new Map(); // code -> expiry ms
  /** @type {{ ws: any, since: number, info: any } | null} */
  let current = null;
  let nextId = 1;
  /** @type {Map<string, { op: string, resolve: Function, reject: Function, timer: NodeJS.Timeout }>} */
  const pending = new Map();
  let saved = 0;
  const socks = new Set(); // every upgrade let in, said hello or not
  /** @type {Map<string, any>} the open streams (call 7), by their call's id */
  const streams = new Map();

  const load = () => /** @type {{ keyHash?: string, linkedAt?: string, info?: any, lastSeen?: string }} */ (readJson(file, {}));
  const save = (d) => writeJson(file, d, { mode: 0o600 });
  const sweep = () => { for (const [c, until] of lines) if (until <= now()) lines.delete(c); };
  const iso = (t) => new Date(t).toISOString();
  // When it was last there is no reason to fail what goes on around it (a full disk, #2630).
  const sawNow = (t) => { try { save({ ...load(), lastSeen: iso(t) }); } catch (e) { console.error(`[own pc] ${e.message}`); } };
  const touch = () => { const t = now(); if (current && t - saved > 60_000) { saved = t; sawNow(t); } };
  const timer = setInterval(touch, 30_000);
  timer.unref();

  // Every call in flight is answered as away: its connector is gone.
  function failPending() {
    for (const [id, p] of pending) { clearTimeout(p.timer); pending.delete(id); p.reject(away()); }
    for (const [id, s] of streams) { streams.delete(id); s.fail(away()); }
  }
  function drop(conn) {
    if (current !== conn) return;
    current = null;
    if (load().keyHash) sawNow(now());
    failPending();
    onChange();
  }

  const api = {
    // A new code; the oldest of the live ones goes when there are too many.
    makeLine() {
      sweep();
      while (lines.size >= MAX_LINES) lines.delete(lines.keys().next().value);
      const code = crypto.randomBytes(24).toString('base64url');
      lines.set(code, now() + LINK_MS);
      return { code, expires: iso(now() + LINK_MS) };
    },
    live(code) { sweep(); return typeof code === 'string' && TOKEN.test(code) && lines.has(code); },
    // The script of a live code (the code is read, not used), with the front door's address and the code in it.
    script(code, { origin, account }) {
      if (!api.live(code)) return null;
      const link = `${origin.replace(/^http/, 'ws')}/link/${account}`;
      return fs.readFileSync(path.join(KIT, 'connect.sh'), 'utf8').replace(/__BASE__/g, `${origin}/connect/${account}/${code}`).replace(/__LINK__/g, link);
    },
    // The connector's file, for the same live code.
    connector(code) { return api.live(code) ? fs.readFileSync(path.join(KIT, 'connector.py'), 'utf8') : null; },
    // The code traded, once, for the PC's key: { key } a new one (replacing what there was: a connector with the old
    // key is let go), or { kept: true } when `key` is the key it has. null for a code that is not live.
    async trade(code, key) {
      if (!api.live(code)) return null;
      lines.delete(code);
      const d = load();
      if (key && d.keyHash && sameHash(hashOf(key), d.keyHash)) return { kept: true };
      const fresh = crypto.randomBytes(32).toString('base64url');
      save({ keyHash: hashOf(fresh), linkedAt: iso(now()) });
      if (current) { current.ws.close(1000); current = null; failPending(); }
      for (const x of socks) x.close(1008); // let in on the old key, hello or not
      onChange();
      return { key: fresh };
    },

    // The connector's upgrade (/link, through the front door): its key checked, then its hello waited for. → whether it
    // was let in; a refusal is written to the socket.
    accept(req, socket, head) {
      const key = req.headers['x-botdot-key'];
      const d = load();
      if (typeof key !== 'string' || !d.keyHash || !sameHash(hashOf(key), d.keyHash)) {
        socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
        return false;
      }
      const sock = ws.accept(req, socket, head);
      if (!sock) { socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\nContent-Length: 0\r\n\r\n'); return false; }
      const keyHash = hashOf(key); // checked again at its hello: the key may be replaced or removed in between
      socks.add(sock);
      /** @type {{ ws: any, since: number, info: any } | null} */
      let conn = null;
      const late = setTimeout(() => { if (!conn) sock.close(1008); }, helloMs);
      sock.on('message', (m) => {
        let o;
        try { o = JSON.parse(m); } catch { return sock.close(1003); }
        if (!o || typeof o !== 'object') return sock.close(1003);
        if (o.type === 'hello') {
          // A connector that names no calls is the first one (#2122): it answers call 1 only.
          const calls = Array.isArray(o.calls) ? o.calls.filter((c) => KNOWN_CALLS.includes(c)) : ['run'];
          const info = { name: text(o.host), system: text(o.system), version: text(o.version, 40), cpus: count(o.cpus, 4096), memory: count(o.memory, 2 ** 50), calls };
          const latest = load();
          if (!latest.keyHash || !sameHash(keyHash, latest.keyHash)) return sock.close(1008); // its key is gone since its upgrade
          if (conn) { conn.info = info; save({ ...latest, info }); return; }
          clearTimeout(late);
          // The one before is gone: the PC dialled again. Its calls are answered as away now, since its close, when it
          // comes, finds it is no longer the current one and fails nothing.
          if (current) { current.ws.close(1000); failPending(); }
          conn = { ws: sock, since: now(), info };
          current = conn;
          saved = now();
          save({ ...load(), info, lastSeen: iso(now()) });
          sock.send(JSON.stringify({ type: 'hello-ok' }));
          onChange();
        } else if ((o.type === 'data' || o.type === 'half' || o.type === 'end' || o.type === 'credit') && conn) {
          // A stream's own messages (call 7), by the id of its call; an id botdot does not have open is ignored.
          const s = streams.get(String(o.id));
          if (!s) return;
          s.got(o);
        } else if (o.type === 'result' && conn) {
          const p = pending.get(String(o.id));
          if (!p) return;
          clearTimeout(p.timer);
          pending.delete(String(o.id));
          if (o.error) return p.reject(Object.assign(new Error(text(o.error, 300)), { code: 'failed' }));
          if (p.op === 'run') {
            const out = Buffer.from(String(o.stdout || ''), 'base64');
            const err = Buffer.from(String(o.stderr || ''), 'base64');
            return p.resolve({ exit: Number.isInteger(o.exit) ? o.exit : null, stdout: out.toString('utf8'), stderr: err.toString('utf8'), timedOut: !!o.timedOut, truncated: !!o.truncated, bytes: { stdout: out, stderr: err } });
          }
          if (p.op === 'get') {
            const bytes = Buffer.from(String(o.data || ''), 'base64');
            return p.resolve({ ok: o.ok === true, ...(o.ok === true ? {} : { why: text(o.why || 'it could not be read', 300) }), size: Number.isInteger(o.size) ? o.size : 0, bytes });
          }
          if (p.op === 'put') return p.resolve({ ok: o.ok === true, done: o.done === true, ...(o.ok === true ? {} : { why: text(o.why || 'it could not be written', 300) }) });
          if (p.op === 'request') {
            const body = Buffer.from(String(o.body || ''), 'base64');
            return p.resolve({ status: Number.isInteger(o.status) ? o.status : 0, headers: o.headers && typeof o.headers === 'object' ? o.headers : {}, body, text: body.toString('utf8'), truncated: !!o.truncated });
          }
          if (p.op === 'stream') return p.resolve({ opened: o.opened === true, window: Number.isInteger(o.window) ? o.window : undefined });
          if (p.op === 'start') return p.resolve({ started: o.started === true, ...(typeof o.unit === 'string' ? { unit: text(o.unit, 80) } : {}) });
          p.resolve({ ended: Number.isInteger(o.ended) ? o.ended : 0 });
        }
      });
      sock.on('pong', touch);
      sock.on('close', () => { clearTimeout(late); socks.delete(sock); if (conn) drop(conn); });
      return true;
    },

    // What the owner and the Chief see: { linked, connected, since?, awaySince?, name?, cpus?, memory?, system?, version?, linkedAt? }.
    status() {
      const d = load();
      if (!d.keyHash) return { linked: false, connected: false };
      const info = (current?.info) || d.info || {};
      const out = { linked: true, connected: !!current, linkedAt: d.linkedAt, ...(info.name ? { name: info.name } : {}), ...(info.cpus ? { cpus: info.cpus } : {}), ...(info.memory ? { memory: info.memory } : {}), ...(info.system ? { system: info.system } : {}), ...(info.version ? { version: info.version } : {}) };
      if (current) return { ...out, since: iso(current.since) };
      return { ...out, ...(d.lastSeen ? { awaySince: d.lastSeen } : {}) };
    },
    connected: () => !!current,
    // Whether the connected PC's connector answers this call (its hello says which): false for one older than botdot needs, and when away.
    answers: (op) => !!current && (current.info?.calls || ['run']).includes(op),

    // Every call goes through here: refused at once when no PC is linked, when it is away or when its connector does not
    // answer that call, never run anywhere else; waits `timeoutMs` and a grace for the answer. → the answer's fields.
    send(op, fields, timeoutMs, id = String(nextId++)) {
      if (!load().keyHash) return Promise.reject(Object.assign(new Error('No own PC is linked.'), { code: 'not-linked' }));
      if (!current) return Promise.reject(away());
      if (!(current.info?.calls || ['run']).includes(op)) return Promise.reject(Object.assign(new Error(OLD), { code: 'old-connector' }));
      const call = { type: 'call', id, op, ...fields };
      return new Promise((resolve, reject) => {
        pending.set(id, {
          op, resolve, reject,
          timer: setTimeout(() => { pending.delete(id); reject(Object.assign(new Error('Your own PC did not answer in time.'), { code: 'no-answer' })); }, timeoutMs + graceMs),
        });
        /** @type {any} */ (current).ws.send(JSON.stringify(call));
      });
    },

    // Call 1: run a command on the PC. { argv, user?, cwd?, env?, stdin? (string or Buffer), timeoutMs?, run?, maxOutput? } → { exit,
    // stdout, stderr, timedOut, truncated, bytes }. Rejects with code 'not-linked', 'away', 'no-answer' (it did not come
    // back in time) or 'failed' (the connector could not start it). Never runs anywhere else.
    run({ argv, user, cwd, env, stdin, timeoutMs, run, maxOutput }) {
      if (!Array.isArray(argv) || !argv.length || argv.some((a) => typeof a !== 'string')) return Promise.reject(Object.assign(new Error('A command is a list of words.'), { code: 'bad-call' }));
      const ms = timeoutMs || 3600_000;
      return api.send('run', {
        argv, ...(user ? { user: String(user) } : {}), ...(cwd ? { cwd: String(cwd) } : {}), ...(env ? { env } : {}),
        ...(stdin !== undefined && stdin !== null ? { stdin: Buffer.from(stdin).toString('base64') } : {}),
        // Always a limit, the one the server waits on: without it the PC would let a hung command run for ever.
        timeout: ms / 1000, ...(run ? { run: String(run) } : {}), ...(maxOutput ? { maxOutput } : {}),
      }, ms);
    },
    // Call 2: start a program that goes on after the call, out of the connector's control group. → { started }.
    start({ argv, user, cwd, env }) {
      if (!Array.isArray(argv) || !argv.length || argv.some((a) => typeof a !== 'string')) return Promise.reject(Object.assign(new Error('A command is a list of words.'), { code: 'bad-call' }));
      return api.send('start', { argv, ...(user ? { user: String(user) } : {}), ...(cwd ? { cwd: String(cwd) } : {}), ...(env ? { env } : {}) }, 60_000);
    },
    // Call 3: end every command of a run, with all it started. → { ended }.
    endRun(run) { return api.send('end', { run: String(run) }, 30_000); },
    // Call 4: one piece of a file, the last of them (offset + its length = size) puts it whole or not at all.
    // { path, size, offset, data (Buffer), upload (an id of this file's pieces), mode?, user? } → { ok, done, why? }.
    put({ path: file, size, offset = 0, data, upload, mode, user }) {
      return api.send('put', { path: String(file), size, offset, data: Buffer.from(data).toString('base64'), upload: String(upload), ...(mode ? { mode: String(mode) } : {}), ...(user ? { user: String(user) } : {}) }, 120_000);
    },
    // Call 5: up to `length` bytes of a file from `offset`. { path, user?, offset?, length? } → { ok, size, bytes, why? }.
    get({ path: file, offset = 0, length, user }) {
      return api.send('get', { path: String(file), offset, ...(length ? { length } : {}), ...(user ? { user: String(user) } : {}) }, 120_000);
    },

    // Call 6: an HTTP request to a port of this PC's loopback ({ port }) or to a unix socket ({ socket }, a whole path),
    // never to another address (the connector has no way to name one). { port | socket, method?, path?, headers?, body?
    // (string or Buffer), timeoutMs? } → { status, headers, body (Buffer), text, truncated }. A server that does not
    // answer rejects with code 'failed' and what the connector said.
    request({ port, socket, method = 'GET', path: target = '/', headers, body, timeoutMs = 120_000 }) {
      const ms = timeoutMs;
      return api.send('request', {
        ...(socket ? { socket: String(socket) } : { port }), method, path: String(target), ...(headers ? { headers } : {}),
        ...(body !== undefined && body !== null ? { body: Buffer.from(body).toString('base64') } : {}), timeout: ms / 1000,
      }, ms);
    },

    // Call 7: a byte stream to a port of this PC's loopback, both ways, with a half-close, windowed (lib/own-pc-stream.js). → at
    // once, the child-like pipe the account's computer's viewer is carried through: `stdin` and `stdout` (bytes), `kill()` and
    // 'close' (`why` says what ended it, when something did). Bytes written before the stream is open wait for it. A PC that is
    // away or not linked, a connector too old for call 7 and a port nothing listens on end it at once, with the reason in
    // `why`; nothing is ever opened on another computer. At most MAX_STREAMS at once.
    stream({ port, graceMs }) {
      const id = String(nextId++);
      const conn = current;
      const pipe = ownPcStream.create({ ...(graceMs ? { graceMs } : {}), send: (m) => { if (current && current === conn && streams.get(id) === pipe) conn.ws.send(JSON.stringify({ ...m, id })); } });
      const fail = (e) => {
        streams.delete(id);
        // An open that was not answered in time may still be made by the PC: it is told the stream is over.
        if (e?.code === 'no-answer' && current === conn && conn) { try { conn.ws.send(JSON.stringify({ type: 'end', id })); } catch { /* gone */ } }
        pipe.fail(e);
      };
      if (streams.size >= ownPcStream.MAX_STREAMS) { queueMicrotask(() => pipe.fail(new Error('Too many screens are open at once.'))); return pipe; }
      streams.set(id, pipe);
      pipe.once('close', () => streams.delete(id));
      api.send('stream', { port, window: ownPcStream.WINDOW }, 20_000, id).then((r) => {
        if (r.opened) pipe.opened(r.window); else fail(new Error('Your own PC could not open the screen.'));
      }, fail);
      return pipe;
    },

    // Remove: the key forgotten, the connector told to stop and disable itself, its connection closed. → { removed }.
    async remove() {
      const d = load();
      if (!d.keyHash) return { removed: false };
      fs.rmSync(file, { force: true });
      const c = current;
      current = null;
      failPending();
      for (const x of socks) if (!c || x !== c.ws) x.close(1008); // let in on the key, not said hello yet
      if (c) {
        c.ws.send(JSON.stringify({ type: 'removed' }));
        setTimeout(() => c.ws.close(1000), 200).unref();
      }
      onChange();
      return { removed: true };
    },
    close() { clearInterval(timer); for (const x of socks) x.close(1001); },
  };
  return api;
}

module.exports = { create, LINK_MS, TOKEN, away };
