// The front door's test helpers: a real front door (front-door.js) on a free port with a scratch data folder,
// stand-in botdot servers on their accounts' sockets, and a browser with a cookie jar of its own.
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');
const http = require('http');
const { spawn } = require('child_process');
const { waitFor, freePort, trackServer, trackStandIn } = require('./helpers');
const store = require('../lib/front-door/store');

const ROOT = path.join(__dirname, '..');
const DAY = 24 * 3600_000;

// sockets: the folder of the accounts' sockets, when real botdot servers made theirs there (else one of its own).
async function startFrontDoor({ env = {}, sockets: socketsDir, tries = 3, firstPort } = {}) {
  // Short: a socket's path may be at most about 100 characters.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-'));
  const data = path.join(dir, 'data');
  const sockets = socketsDir || path.join(dir, 's');
  fs.mkdirSync(sockets, { recursive: true });
  const port = firstPort ?? await freePort();
  // A test may give the front door another address, a public one: the requests then name its host.
  const origin = env.FRONT_DOOR_ORIGIN || `http://localhost:${port}`;
  const log = [];
  const child = spawn(process.execPath, ['front-door.js'], {
    cwd: ROOT,
    env: { PATH: process.env.PATH, FRONT_DOOR_PORT: String(port), FRONT_DOOR_ORIGIN: origin, FRONT_DOOR_DATA: data, FRONT_DOOR_SOCKETS: sockets, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', (c) => log.push(String(c)));
  child.stderr.on('data', (c) => log.push(String(c)));
  const exited = new Promise((r) => child.on('exit', r));
  trackServer(child); // a failed cleanup leaves none running, and its test file ends (#2566)
  const host = new URL(origin).host;

  // One request as a browser sends it: Host is the front door's own name. Each on a connection of its own: a kept-alive
  // one that waited out the front door's keep-alive (5 s) while a slow test held the event loop is closed by the
  // front door just as it is used again, and the request fails with "socket hang up".
  const request = (method, p, { body, headers = {} } = {}) => new Promise((resolve, reject) => {
    const text = body === undefined ? undefined : JSON.stringify(body);
    const req = http.request({ host: '127.0.0.1', port, agent: false, path: p, method, headers: { Host: host, ...(text ? { 'Content-Type': 'application/json' } : {}), ...headers } }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const bytes = Buffer.concat(chunks);
        const out = bytes.toString('utf8');
        let data = null;
        try { data = JSON.parse(out); } catch { /* not JSON */ }
        resolve({ status: res.statusCode, headers: res.headers, text: out, data, bytes });
      });
    });
    req.on('error', reject);
    req.end(text);
  });

  function browser() {
    const jar = new Map();
    const cookie = () => [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
    const keep = (r) => {
      for (const c of [].concat(r.headers['set-cookie'] || [])) {
        const [pair, ...attrs] = c.split(/;\s*/);
        const [k, v] = pair.split('=');
        if (attrs.some((a) => /^max-age=0$/i.test(a)) || v === '') jar.delete(k); else jar.set(k, v);
      }
      return r;
    };
    const send = async (method, p, body, headers = {}) => keep(await request(method, p, {
      body,
      headers: { ...(jar.size ? { Cookie: cookie() } : {}), ...(method === 'GET' ? {} : { 'X-Bot-Dot': '1' }), ...headers },
    }));
    return { cookie, get: (p, headers) => send('GET', p, undefined, headers), post: (p, body, headers) => send('POST', p, body, headers) };
  }

  // A WebSocket handshake; resolves with what came back first.
  const upgrade = (p, headers) => new Promise((resolve, reject) => {
    const s = net.connect(port, '127.0.0.1', () => {
      const lines = Object.entries({ Host: host, Upgrade: 'websocket', Connection: 'Upgrade', 'Sec-WebSocket-Version': '13', 'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==', ...headers }).map(([k, v]) => `${k}: ${v}`);
      s.write(`GET ${p} HTTP/1.1\r\n${lines.join('\r\n')}\r\n\r\n`);
    });
    let got = '';
    s.on('data', (c) => { got += c; if (got.includes('\r\n\r\n')) { s.destroy(); resolve(got); } });
    s.on('error', reject);
    s.on('close', () => resolve(got));
  });

  const door = {
    pid: child.pid, port, origin, rpId: new URL(origin).hostname, data, sockets, log, browser, request, upgrade,
    firstLink: null,
    // A new sign-up link, made `ageDays` ago.
    newLink({ ageDays = 0 } = {}) {
      const { url } = store.open(data).newSignUpLink({ origin, now: Date.now() - ageDays * DAY });
      return { url, path: new URL(url).pathname };
    },
    async stop() { if (child.exitCode === null) { child.ref(); child.kill('SIGTERM'); await exited; } },
  };
  // The free port was let go before the front door took it: under load another test's server can take it first.
  // Wait for this child's listen message before probing: the other server can answer /api/version before this child
  // reports EADDRINUSE. When the port was taken, start again on another one.
  const taken = () => child.exitCode !== null && /EADDRINUSE/.test(log.join(''));
  const listening = () => /^The front door is at /m.test(log.join(''));
  // Its data folder is new, so it has no account: unless it holds one account or is managed, it prints the first sign-up link as
  // it starts. Its output comes on a pipe of its own, which may reach this side after its first answer does.
  // A managed machine prints none either: its first account is made with the setup key (ADR 154).
  const printed = () => (env.FRONT_DOOR_ONE_ACCOUNT || env.FRONT_DOOR_MANAGED ? true : log.join('').match(/https?:\/\/\S+\/sign-up\/\S+/));
  try {
    await waitFor(async () => {
      if (taken()) return true;
      if (!listening()) return false;
      try { return (await request('GET', '/api/version')).status === 200 && printed(); } catch { return false; }
    }, { timeout: 15_000, what: 'the front door to start' });
  } catch (e) {
    child.kill('SIGKILL');
    throw new Error(`${e.message}\n${log.join('')}`);
  }
  if (taken()) {
    if (tries > 1) return startFrontDoor({ env, sockets: socketsDir, tries: tries - 1 });
    throw new Error(`The front door's port was taken\n${log.join('')}`);
  }
  const link = log.join('').match(/https?:\/\/\S+\/sign-up\/\S+/);
  if (link) door.firstLink = { url: link[0], path: new URL(link[0]).pathname };
  return door;
}

// A stand-in botdot server on `account`'s socket: answers every request with what it was sent, and keeps it, with
// its body. answer(req): [status, body] to answer instead, as a botdot server checking a call's key does.
// stream(req): true for a request answered with an event stream that stays open, as botdot's live feed (/api/events) does.
function standIn(door, account, { answer = null, upgradeAs = null, stream = null } = {}) {
  const seen = [];
  const file = path.join(door.sockets, account, 'botdot.sock');
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.rmSync(file, { force: true });
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      seen.push({ method: req.method, url: req.url, headers: req.headers, body: Buffer.concat(chunks).toString('utf8') });
      if (stream?.(req)) {
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        return res.write(': open\n\n');
      }
      const [status, body] = answer?.(req) || [200, { account: req.headers['x-botdot-account'] || null, url: req.url, cookie: req.headers.cookie || null }];
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(body));
    });
  });
  server.on('upgrade', (req, socket) => {
    seen.push({ method: req.method, url: req.url, headers: req.headers, upgrade: true });
    const refused = upgradeAs?.(req); // 'HTTP/1.1 401 Unauthorized' and the like, as botdot refuses a key
    if (refused === 'open') return socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n'); // and stays open
    if (refused) return socket.end(`${refused}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
    socket.end(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nAccount: ${req.headers['x-botdot-account']}\r\n\r\n`);
  });
  trackStandIn(server);
  return new Promise((resolve) => server.listen(file, () => resolve({ seen, file, close: () => server.close() })));
}

// What the front door asks every account on its own timers, whatever a browser does (ADR 081, #529, ADR 105): left out
// by `ownSeen` and `seenOf`, so a test that checks no request of a page reached a botdot server doesn't fail when a timer fires.
const ON_ITS_OWN = /^\/api\/(group-router|boat|usage-summary|backups\/machine|backups\/offsite|connectors\/install-key|update\/idle|update\/offer|update\/available|long-commands)(\?|$)/;
// The requests a stand-in saw other than those, and how many each stand-in did.
const ownSeen = (stand) => stand.seen.filter((r) => !ON_ITS_OWN.test(r.url));
const seenOf = (stands) => Object.values(stands).map((s) => ownSeen(s).length).join();

// A time zone where the hour is now `from` to `to` (0-23, inclusive): the front door's night is the owner's own clock's.
// Any hour is somewhere (Etc/GMT-N is UTC+N), and a margin of an hour or two between `from` and `to` keeps a test that
// runs across the turn of an hour right.
function zoneWhere(from, to) {
  for (let offset = -12; offset <= 14; offset++) {
    const timeZone = offset >= 0 ? `Etc/GMT-${offset}` : `Etc/GMT+${-offset}`;
    const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone, hour: 'numeric', hourCycle: 'h23' }).format(new Date()));
    if (hour >= from && hour <= to) return timeZone;
  }
  throw new Error(`no time zone is at ${from} to ${to} now`);
}

// What a stand-in account answers to the front door's questions about an update: its idle answer (`idle()`, true or false
// and, null, as a server older than #1688 that has no such route) and its settings (the owner's quiet hours, or a function
// that gives them when asked).
function updateAnswers({ idle = () => true, quietHours = { start: 22, end: 7, timeZone: 'UTC' } } = {}) {
  return (req) => {
    if (req.url === '/api/update/idle') {
      const i = idle();
      return i === null ? [404, { error: 'Not found' }] : [200, { idle: i, working: i ? 0 : 1, nextStartAt: null, lastOwnerMessageAt: null }];
    }
    if (req.url === '/api/settings') return [200, { settings: { quietHours: typeof quietHours === 'function' ? quietHours() : quietHours } }];
    return null;
  };
}

// A POST to the front door by the browser `b` whose body is held back: `meanwhile` runs once the front door has the
// headers and waits for the body. Resolves with the answer's status.
const postHeld = (door, b, p, body, meanwhile) => new Promise((resolve, reject) => {
  const text = JSON.stringify(body);
  const req = http.request({ host: '127.0.0.1', port: door.port, method: 'POST', path: p, headers: {
    Host: new URL(door.origin).host, Cookie: b.cookie(), 'X-Bot-Dot': '1', 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(text), Expect: '100-continue',
  } }, (res) => { res.resume(); resolve(res.statusCode); });
  req.on('error', reject);
  req.on('continue', async () => { try { await meanwhile(); req.end(text); } catch (e) { reject(e); } });
  req.flushHeaders();
});

module.exports = { postHeld, startFrontDoor, standIn, seenOf, ownSeen, zoneWhere, updateAnswers };
