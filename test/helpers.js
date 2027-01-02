// Test helpers: a real botdot server on a free port, with a scratch data folder, its own vault key
// and the stand-in Claude (fixtures/fake-claude.js). Nothing touches your real data or Keychain.
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');
const http = require('http');
const zlib = require('zlib');
const crypto = require('crypto');
const { spawn } = require('child_process');
const frontDoorCalls = require('../lib/front-door/calls');
const frontDoorDrops = require('../lib/front-door/drops');
const frontDoorLink = require('../lib/front-door/link');

const ROOT = path.join(__dirname, '..');
const FAKE_CLAUDE = path.join(__dirname, 'fixtures', 'fake-claude.js');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// The time zone every test server runs in. A test that expects a day the server wrote works it out with serverDay.
const SERVER_TZ = 'UTC';
// Today as the test server prints it (lib/prompt-text.js dayOf), whatever zone the tests run in.
function serverDay() {
  const parts = new Intl.DateTimeFormat('en', { timeZone: SERVER_TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
  const part = (type) => parts.find((p) => p.type === type).value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}

async function waitFor(fn, { timeout = 10_000, every = 50, what = 'the condition' } = {}) {
  const end = Date.now() + timeout;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`);
    await sleep(every);
  }
}

const freePort = () => new Promise((resolve, reject) => {
  const s = net.createServer();
  s.unref();
  s.on('error', reject);
  s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
});

// A test server's scratch folder (its data, backups included, about 33 MB) is removed when the test file's process
// ends: left behind, they filled the disk run after run. One a killed process left is swept by npm test (run.js).
const { SCRATCH_PREFIX } = require('./run');
const scratchDirs = new Set();
// The servers startServer and startFrontDoor (front-door-helpers.js, #2566) started that still run, and what lets this process
// end while one does. A test whose cleanup failed never stops its server, and that server would keep its test file, and so the
// whole suite, from ending (#2562). So once a file's tests are over (this hook comes before the file's own `after` hooks) none
// of them holds the process any more: the file's hooks stop theirs as ever, and one that still runs as the process ends is
// killed and fails the file.
const running = new Map(); // child -> { broker, letGo }
const standIns = new Map(); // stand-in server of this process -> its letGo (trackStandIn)
const inTestFile = /\.test\.js$/.test(require.main?.filename || '');
if (inTestFile) require('node:test').after(() => { for (const letGo of [...[...running.values()].map((r) => r.letGo), ...standIns.values()]) letGo(); });
// What a failed test left for the stand-in Claude (a `hold`, a `fail.txt`, a `result.txt`) goes before the next test: most tests
// take theirs away in their last line, which a failure never reaches, and every test after it then failed too (#2604).
// A test that passed keeps what it left, as some hand it to the next on purpose. The stand-in's own records (run-<n>.json) have
// a time in their name and stay.
const outs = new Set(process.env.FAKE_OUT ? [process.env.FAKE_OUT] : []); // $FAKE_OUT of each server here, and of a file that runs botdot's code itself
const filesOf = (out) => { try { return fs.readdirSync(out); } catch { return []; } };
if (inTestFile) {
  const { beforeEach, afterEach } = require('node:test');
  let there = new Map(); // out -> the files in it as the test began
  beforeEach(() => { there = new Map([...outs].map((out) => [out, new Set(filesOf(out))])); });
  afterEach((t) => {
    if (t.passed) return;
    for (const out of outs) for (const name of filesOf(out)) if (!there.get(out)?.has(name) && !/\d{10}/.test(name)) fs.rmSync(path.join(out, name), { recursive: true, force: true });
  });
}
process.on('exit', () => {
  for (const [child, { broker }] of running) child.kill(broker ? 'SIGTERM' : 'SIGKILL'); // the broker ends its own server on SIGTERM
  if (inTestFile && running.size) {
    console.error(`${path.basename(require.main.filename)} left ${running.size} server(s) running: killed. Each test stops the servers it starts.`);
    process.exitCode ||= 1;
  }
  const open = [...standIns.keys()].filter((server) => server.listening).length;
  if (inTestFile && open) {
    console.error(`${path.basename(require.main.filename)} left ${open} stand-in server(s) open. Each test closes the ones it starts.`);
    process.exitCode ||= 1;
  }
  for (const d of scratchDirs) {
    try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* a broker's files of another user, removable only as root */ }
  }
});

// Keeps `child`, a server a test started, in `running` until it exits. letGo: what else is let go of with it.
function trackServer(child, { broker = false, letGo } = {}) {
  running.set(child, { broker, letGo() { for (const x of [child, child.stdout, child.stderr]) x.unref(); letGo?.(); } });
  child.on('exit', () => running.delete(child));
}
// What makes an HTTP server of this process no longer keep the process going. An answer still being sent then is a stream
// no test closed, and it ends; an idle connection stays, for a request of the file's `after` hooks.
function lettingGo(server) {
  const sockets = new Set();
  const streams = new Set();
  let released = false;
  server.on('connection', (s) => { sockets.add(s); s.on('close', () => sockets.delete(s)); if (released) s.unref(); });
  server.on('request', (req, res) => { streams.add(res); res.on('close', () => streams.delete(res)); });
  // Only where the server takes upgrades itself: a listener makes Node keep them from the ordinary answer.
  if (server.listenerCount('upgrade')) server.on('upgrade', (req, s) => { streams.add(s); s.on('close', () => streams.delete(s)); });
  return () => { released = true; server.unref(); for (const s of sockets) s.unref(); for (const x of streams) x.destroy(); };
}
// The same for a stand-in server that a test closes itself, once it has its listeners: let go of when the file's tests are
// over, and one still open as the process ends fails the file.
function trackStandIn(server) {
  standIns.set(server, lettingGo(server));
  server.on('close', () => standIns.delete(server));
}

// Start a server. dir: reuse a scratch folder (to restart one). env: extra settings. wait: false returns it at once,
// without waiting for it to answer (a server that is not expected to). account: the account it serves; its socket is
// <dir>/fd/<account>/botdot.sock, where a real front door with FRONT_DOOR_SOCKETS=<dir>/fd looks for it.
async function startServer({ dir, env = {}, broker = false, wait = true, account = 'tester', tries = 3, firstPort } = {}) {
  require('./browser/noticed').acceptNotice(); // a browser check's page: past the AI notice
  dir ||= fs.mkdtempSync(path.join(os.tmpdir(), SCRATCH_PREFIX));
  if (path.basename(dir).startsWith(SCRATCH_PREFIX)) scratchDirs.add(dir);
  const data = path.join(dir, 'data');
  const out = path.join(dir, 'fake');
  outs.add(out);
  const home = path.join(dir, 'home');
  for (const d of [data, out, home]) fs.mkdirSync(d, { recursive: true });
  if (broker) { fs.chmodSync(dir, 0o711); fs.chmodSync(out, 0o777); }
  // The front door's socket's folder: the server's own user (60000 under the broker) makes the socket in it.
  if (broker) {
    fs.mkdirSync(path.join(dir, 'fd', account), { recursive: true, mode: 0o700 });
    fs.chmodSync(path.join(dir, 'fd'), 0o711);
    fs.chownSync(path.join(dir, 'fd', account), 60000, 60000);
  }
  const botdotPort = firstPort ?? await freePort();
  // The front door's socket, in a folder of its own (a socket's path may be at most about 100 characters).
  const socket = path.join(dir, 'fd', account, 'botdot.sock');
  const chiefKey = crypto.randomBytes(24).toString('hex');
  const log = [];
  const child = spawn(process.execPath, [broker ? 'lib/privilege-broker.js' : 'server.js'], {
    cwd: ROOT,
    env: {
      PATH: process.env.PATH,
      HOME: home,
      TZ: SERVER_TZ,
      HOST: '127.0.0.1',
      PORT: String(botdotPort),
      BOT_DOT_FRONT_DOOR_SOCKET: socket,
      BOT_DOT_ACCOUNT: account,
      BOT_DOT_DATA: data,
      BOT_DOT_VAULT_KEY_FILE: path.join(dir, 'config', 'vault.key'),
      CLAUDE_BIN: FAKE_CLAUDE,
      FAKE_OUT: out,
      BW_BIN: path.join(dir, 'no-bitwarden'),
      EMBED_SERVER_BIN: path.join(dir, 'no-llama'),
      BOT_DOT_SEPARATE_USERS: '0',
      BOT_DOT_CHIEF_KEY: chiefKey,
      // Never reach the real Composio; tests pass a stand-in.
      COMPOSIO_API_URL: 'http://127.0.0.1:9',
      // Nor Anthropic, to check an API key (lib/claude-key.js); its tests pass a stand-in.
      BOT_DOT_ANTHROPIC_API_URL: 'http://127.0.0.1:9',
      // The background dresser (lib/dresser.js) would start the stand-in Claude in every test; its own tests switch it on.
      BOT_DOT_DRESS_WAITS: 'off',
      // The broker's sweep ends a bot's user's processes it did not start, and test files run side by side.
      BOT_DOT_SWEEP_MS: '0',
      // A run that a busy API ended carries on after a minute (bots.js TRANSIENT_RETRY_MS, #1093): at once here.
      BOT_DOT_TRANSIENT_RETRY_MS: '20',
      // The tool servers are processes of their own in the stand-in's records (the tests read each one's environment, which
      // is where a run's token and flags are): botdot's own answering of them over HTTP (ADR 270, the default) has its
      // own tests, which set BOT_DOT_MCP=http.
      BOT_DOT_MCP: 'stdio',
      // The group router (lib/group-router.js) would ask the stand-in before every turn of a group; its own tests switch it on.
      BOT_DOT_GROUP_ROUTER: 'off',
      // The group's notes (lib/group-notes.js) would ask the stand-in after every line of a group; their own tests switch them on.
      BOT_DOT_GROUP_NOTES: 'off',
      // A new bot's first message (lib/hello.js) would be a run in every test that makes a bot; its own tests switch it on.
      BOT_DOT_HELLO_DELAY_MS: 'off',
      // A new account's first message (lib/interview.js) would be a chat in every test that finishes the setup; its own tests switch it on.
      BOT_DOT_INTERVIEW: 'off',
      // A project's new lead asking how often to report (lib/routes/company.js) would be a run after every team made; its own tests switch it on.
      BOT_DOT_LEAD_DELAY_MS: 'off',
      // The tests don't wait for the clock: srv.tick() runs the scheduler's next minute now (server.js test-tick),
      // reminders are looked at every second, not every 15, and a working line changes every 50 ms, not every
      // second (working-line.js pacer; the tests of the pace set their own).
      BOT_DOT_TEST_TICK: '1',
      BOT_DOT_REMINDERS_EVERY_MS: '1000',
      BOT_DOT_LINE_EVERY_MS: '50',
      // How many runs of one bot go at once (ADR 062): a test file of what waits behind a busy bot sets 1 for the
      // whole file, before it starts its server (oneRunAtATime).
      ...(process.env.BOT_DOT_RUNS_MAX ? { BOT_DOT_RUNS_MAX: process.env.BOT_DOT_RUNS_MAX } : {}),
      // What the Claude Code stand-in says of itself (lib/setup.js claudeCode) is not asked of it at every start in a test
      // file that sets this before it starts its server and does not test that.
      ...(process.env.BOT_DOT_CLAUDE_FACTS ? { BOT_DOT_CLAUDE_FACTS: process.env.BOT_DOT_CLAUDE_FACTS } : {}),
      // What a restart cut off carries on by itself (ADR 140) only in a test file that sets this to on before it
      // starts its server: the others count the runs a restart leaves.
      BOT_DOT_RESTART_CARRY_ON: process.env.BOT_DOT_RESTART_CARRY_ON || 'off',
      // Never the project's push relay (ADR 150, the default); test/push-apns.test.js passes a stand-in.
      BOT_DOT_PUSH_RELAY: 'off',
      ...env,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', (c) => log.push(String(c)));
  child.stderr.on('data', (c) => log.push(String(c)));
  const exited = new Promise((r) => child.on('exit', r));
  let door;
  trackServer(child, { broker, letGo: () => door?.letGo() });
  const closed = new Promise((r) => child.once('close', r));
  // The tests reach botdot the way people do: through a front door, here a stand-in that passes every request
  // on to botdot's socket naming the account (frontDoorStandIn). srv.botdotPort is botdot's own port, which only
  // the Chief's and the bots' tools use.
  door = await frontDoorStandIn(socket, account, env.BOT_DOT_REACH === 'local');
  exited.then(() => door.close()); // also when botdot stops by itself (a restore restarts it)
  const port = door.port;
  const base = `http://127.0.0.1:${port}`;

  // api('/bots', { method, body, raw, headers }) → { status, data } (data: parsed JSON, or a Buffer).
  async function api(p, { method = 'GET', body, raw, headers = {} } = {}) {
    const res = await fetch(`${base}/api${p}`, {
      method,
      headers: { 'Content-Type': raw ? 'application/octet-stream' : 'application/json', 'X-Bot-Dot': '1', ...headers },
      body: raw ?? (body !== undefined ? JSON.stringify(body) : undefined),
    });
    const buf = Buffer.from(await res.arrayBuffer());
    let data = buf;
    try { data = JSON.parse(buf.toString('utf8')); } catch { /* not JSON */ }
    return { status: res.status, data };
  }

  // The stand-in Claude's runs, oldest first.
  const runs = () => fs.readdirSync(out).filter((f) => /^run-.*\.json$/.test(f))
    .map((f) => { try { return JSON.parse(fs.readFileSync(path.join(out, f), 'utf8')); } catch { return null; } })
    .filter(Boolean).sort((a, b) => a.at - b.at || a.n.localeCompare(b.n));
  const seen = new Set();
  // The next run the stand-in started (that this test hasn't looked at yet), optionally matching fn.
  const nextRun = (fn = () => true, what = 'a run') => waitFor(() => { const r = runs().find((x) => !seen.has(x.n) && fn(x)); if (r) seen.add(r.n); return r; }, { what });

  // The same, as the Chief's tools call it (with the Chief's key).
  const asChief = (p, opts = {}) => api(p, { ...opts, headers: { 'X-Chief-Key': chiefKey, ...opts.headers } });

  // A backup downloaded as the owner does (ADR 158): asked for with its passphrase, then fetched at its address.
  // → { file (a Buffer), name, disposition }; throws with the server's words when it is refused.
  async function backup(passphrase) {
    const asked = await api('/backups/download', { method: 'POST', body: { passphrase } });
    if (asked.status !== 200) throw new Error(`${asked.status}: ${asked.data?.error}`);
    const res = await fetch(`${base}${asked.data.url}`, { headers: { 'X-Bot-Dot': '1' } });
    if (res.status !== 200) throw new Error(`${res.status}: ${await res.text()}`);
    return { file: Buffer.from(await res.arrayBuffer()), name: asked.data.name, disposition: res.headers.get('content-disposition') };
  }

  const srv = {
    base, port, botdotPort, socket, account, dir, data, out, chiefKey, api, asChief, backup, runs, nextRun, log, pid: child.pid,
    hold: () => fs.writeFileSync(path.join(out, 'hold'), ''),
    unhold: () => fs.rmSync(path.join(out, 'hold'), { force: true }),
    release: (run) => fs.writeFileSync(path.join(out, `done-${run.n}`), ''),
    reply: (text) => fs.writeFileSync(path.join(out, 'result.txt'), text),
    // A run's final state, once it's done: also for one that still waits its turn ("queued", ADR 011) when asked.
    finished: (runId) => waitFor(async () => { const r = await api(`/runs/${runId}`); return r.data.status && !['running', 'queued'].includes(r.data.status) ? r.data : null; }, { what: `run ${runId} to finish` }),
    // The scheduler's next minute, now: a job due then ('* * * * *') starts as it would at that minute.
    tick: async () => (await api('/test-tick', { method: 'POST' })).data.at,
    get exited() { child.ref(); return exited; }, // whoever waits for its end holds the process until then
    async stop() { if (child.exitCode === null) { child.ref(); child.kill('SIGTERM'); await exited; } },
  };
  if (!wait) return srv;
  // The free port was let go before botdot took it: under load another test's server can take it first. Then
  // botdot stops at once, and starts again on another port.
  const taken = () => child.exitCode !== null && /EADDRINUSE/.test(log.join(''));
  try {
    await waitFor(async () => {
      if (taken()) return true;
      try { return (await api('/version')).status === 200; } catch { return false; }
    }, { timeout: 15_000, what: 'botdot to start' });
  } catch (e) {
    child.kill('SIGKILL');
    door.close();
    throw new Error(`${e.message}\n${log.join('')}`);
  }
  if (taken()) {
    door.close();
    // Startup can change the shared data folder before binding the port. Keep that attempt's logs with the retry's.
    await closed;
    if (tries > 1) {
      const restarted = await startServer({ dir, env, broker, wait, account, tries: tries - 1 });
      restarted.log.unshift(...log);
      return restarted;
    }
    throw new Error(`botdot's port was taken\n${log.join('')}`);
  }
  return srv;
}

// A stand-in front door (front-door.js, without its sign-in) on a free port: every request and WebSocket is passed
// on to botdot's socket as it came, with the account named, as the real one does for a signed-in session. A call
// (/call/<account>/<bot>/<job>) and a phone's upload (/drop/<account>/<token>) are passed on as the real one passes them
// (lib/front-door/calls.js, drops.js), without their limits.
async function frontDoorStandIn(socketPath, account, local) {
  const headersOf = (req) => { const h = { ...req.headers, 'x-forwarded-proto': 'http', 'x-botdot-account': account, 'x-botdot-push-session': 'test-session' }; delete h['x-botdot-drop']; delete h['x-botdot-link']; delete h['x-botdot-chatgpt-port']; if (local) h['x-botdot-chatgpt-port'] = String(server.address().port); return h; };
  const server = http.createServer((req, res) => {
    const pathname = new URL(req.url, 'http://x').pathname;
    const call = frontDoorCalls.callOf(pathname);
    if (call && call.account !== account) { req.resume(); res.writeHead(401, { 'Content-Type': 'application/json' }); return res.end('{"error":"Wrong key."}'); }
    const drop = frontDoorDrops.dropOf(pathname);
    if (drop && drop.account !== account) { req.resume(); res.writeHead(404, { 'Content-Type': 'application/json' }); return res.end('{"error":"This code has expired."}'); }
    const connect = frontDoorLink.connectOf(pathname);
    if (connect && connect.account !== account) { req.resume(); res.writeHead(404, { 'Content-Type': 'application/json' }); return res.end('{"error":"This line has expired."}'); }
    const to = call ? { path: call.path, headers: frontDoorCalls.callHeaders(req, account, frontDoorCalls.clientOf(req)) }
      : connect ? { path: connect.path, headers: frontDoorLink.linkHeaders(req, account, frontDoorCalls.clientOf(req), 'http') }
      : drop ? { path: drop.path, headers: frontDoorDrops.dropHeaders(req, account, frontDoorCalls.clientOf(req), 'http') }
      : { path: req.url, headers: headersOf(req) };
    const up = http.request({ socketPath, agent: false, method: req.method, ...to }, (answer) => {
      const { connection, 'keep-alive': _, ...headers } = answer.headers;
      res.writeHead(answer.statusCode, req.complete ? headers : { ...headers, connection: 'close' }); // an answer before the whole body: this connection ends with it
      answer.pipe(res);
    });
    up.on('error', () => { if (!res.headersSent) { res.writeHead(502); res.end(); } else res.destroy(); });
    res.on('close', () => { if (!res.writableFinished) up.destroy(); });
    frontDoorCalls.sendOn(req, up);
  });
  server.on('upgrade', (req, socket, head) => {
    const link = frontDoorLink.linkOf(new URL(req.url, 'http://x').pathname);
    if (link && link.account !== account) return socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
    const up = net.connect(socketPath, () => {
      const lines = Object.entries(link ? frontDoorLink.linkHeaders(req, account, frontDoorCalls.clientOf(req), 'http', true) : headersOf(req)).map(([k, v]) => `${k}: ${v}`);
      up.write(`${link ? 'GET' : req.method} ${link ? link.path : req.url} HTTP/1.1\r\n${lines.join('\r\n')}\r\n\r\n`);
      if (head.length) up.write(head);
      socket.pipe(up);
      up.pipe(socket);
    });
    const close = () => { socket.destroy(); up.destroy(); };
    up.on('error', close);
    socket.on('error', close);
    up.on('close', close);
    socket.on('close', close);
  });
  // An idle connection is closed by the tests' side, never by this one: one closed here after its keep-alive, while
  // a slow test held the tests' event loop, would be taken up again by fetch and fail ("other side closed").
  server.keepAliveTimeout = 0;
  const letGo = lettingGo(server); // called with botdot's own (startServer's trackServer)
  const port = await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
  return { port, letGo, close: () => { server.closeAllConnections(); server.close(); } };
}

// Stop botdot, change what it left in its data folder, start it again on the same folder.
// This is also how a test gets a one-time job that is due without waiting a minute of schedule: put the job's
// time into the past here (setJobs), and botdot runs it as it starts (bots.js catchUpOneTimeJobs).
// Runs that are held stay held: whoever wants them to end calls srv.unhold() before.
async function restartServer(srv, change = () => {}) {
  await srv.stop();
  change(srv.data);
  return startServer({ dir: srv.dir });
}
const readData = (data, file) => JSON.parse(fs.readFileSync(path.join(data, file), 'utf8'));
// A file of a server that may be running, written as botdot writes its own (lib/jsonfile.js): whole or not at all.
// A plain writeFileSync truncates the file first, and a server that reads it in that moment takes it for broken and
// moves it aside (`.broken-…`): a Chief chat would lose its runs, and a test what it set up (#300).
function writeData(file, value) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value));
  fs.renameSync(tmp, file);
}
// Jobs as bots.json keeps them, changed by id: setJobs(data, { [job.id]: { at, enabled } }).
function setJobs(data, changes) {
  const all = readData(data, 'bots.json').map((b) => ({ ...b, jobs: (b.jobs || []).map((j) => ({ ...j, ...changes[j.id] })) }));
  writeData(path.join(data, 'bots.json'), all);
}
// What waits in queue.json, changed in place: setQueue(data, (q) => { q.queues[bot.id] = [item]; }).
function setQueue(data, change) {
  const q = { queues: {}, oneTimeRetries: [], ...(fs.existsSync(path.join(data, 'queue.json')) ? readData(data, 'queue.json') : {}) };
  change(q);
  writeData(path.join(data, 'queue.json'), q);
}
// The work of a one-time job that came due at `at` and waits its turn, and of a "Run now" that waits, as botdot queues them.
const onceItem = (job, at) => ({ key: `once:${job.id}`, kind: 'job', jobId: job.id, trigger: 'schedule', at, queuedAt: at });
const runNowItem = (job) => ({ key: `job:${job.id}`, kind: 'job', jobId: job.id, trigger: 'manual', queuedAt: new Date().toISOString() });

// The live feed, as the phone reads it: collects events until close(). It is handed over once botdot has sent its
// hello, which botdot does right before it subscribes the feed: an event of whatever the test does next is never
// missed, as it could be while the feed was still being opened.
async function feed(srv) {
  const events = [];
  const ac = new AbortController();
  let open, fail;
  const opened = new Promise((resolve, reject) => { open = resolve; fail = reject; });
  (async () => {
    const res = await fetch(`${srv.base}/api/events`, { signal: ac.signal });
    const reader = res.body.getReader();
    let buf = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += Buffer.from(value).toString();
      let i;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const chunk = buf.slice(0, i);
        buf = buf.slice(i + 2);
        const type = chunk.match(/^event: (.*)$/m)?.[1];
        const data = chunk.match(/^data: (.*)$/m)?.[1];
        if (type) events.push({ type, data: JSON.parse(data || '{}') });
        if (type === 'hello') open();
      }
    }
    fail(new Error('The feed ended before its hello'));
  })().catch(fail); // after the hello, a feed that ends (close(), its server stopped) says nothing
  await opened;
  return { events, close: () => ac.abort(), wait: (type, fn = () => true) => waitFor(() => events.find((e) => e.type === type && fn(e.data)), { what: `a ${type} event` }) };
}

// A stream (the feed, a run's, a Chief chat's) as a client that connects now gets it. follow() is handed over once
// the stream sent what matches `ready` (the feed's hello, a run's run_start), after which botdot has subscribed it:
// nothing the test does next is missed. until(re) is all it sent up to where `re` first matches. Each waits as long
// as that takes: the feed's hello waits on botdot asking Claude Code whether it is signed in, which under load takes
// seconds (#1270). `within` bounds a stream that never sends it, and the test then fails saying what did come, not
// with an assertion on half a stream. streamOf() is follow() and until() at once.
async function followStream(srv, p, { ready = /[^]/, within = 15_000 } = {}) {
  const abort = new AbortController();
  const res = await fetch(`${srv.base}/api${p}`, { signal: abort.signal });
  const reader = res.body.getReader();
  let got = '';
  let ended = false;
  const until = async (re) => {
    const timer = setTimeout(() => abort.abort(), within);
    try {
      while (!re.test(got) && !ended) {
        const { value, done } = await reader.read();
        if (done) ended = true;
        else got += Buffer.from(value).toString();
      }
    } catch (err) {
      if (!abort.signal.aborted) throw err;
    } finally { clearTimeout(timer); }
    if (re.test(got)) return got;
    abort.abort();
    throw new Error(`${p} sent no ${re} within ${within} ms${ended ? ' before it ended' : ''}; it sent: ${JSON.stringify(got)}`);
  };
  try { await until(ready); } catch (err) { abort.abort(); throw err; }
  return { until: async (re) => { try { return await until(re); } finally { abort.abort(); } } };
}
const streamOf = async (srv, p, until, { within } = {}) => (await followStream(srv, p, { within })).until(until);

// A small .zip (stored, not compressed), e.g. to make an .xlsx for the upload tests.
function zip(files) {
  const parts = [];
  const central = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const data = Buffer.from(content);
    const nameBuf = Buffer.from(name);
    const crc = zlib.crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(nameBuf.length, 26);
    parts.push(local, nameBuf, data);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt32LE(crc, 16);
    c.writeUInt32LE(data.length, 20); c.writeUInt32LE(data.length, 24); c.writeUInt16LE(nameBuf.length, 28); c.writeUInt32LE(offset, 42);
    central.push(c, nameBuf);
    offset += 30 + nameBuf.length + data.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(files).length, 8); end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, cd, end]);
}

// A secret botdot saved in its own vault, by the item's name (the test server's key is in its folder), or null.
function vaultSecret(srv, name) {
  const file = path.join(srv.data, 'vault.json');
  const entry = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')).entries.find((e) => e.name === name) : null;
  if (!entry) return null;
  const key = Buffer.from(fs.readFileSync(path.join(srv.dir, 'config', 'vault.key'), 'utf8').trim(), 'hex');
  const box = entry.secret;
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(box.iv, 'base64'));
  decipher.setAuthTag(Buffer.from(box.tag, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(box.ct, 'base64')), decipher.final()]).toString('utf8');
}

// A bot to test with.
async function makeBot(srv, fields = {}) {
  const r = await srv.api('/bots', { method: 'POST', body: { name: 'Test Bot', emoji: '🧪', prompt: 'Do the test task.', ...fields } });
  if (r.status !== 201) throw new Error(`Couldn't make a bot: ${JSON.stringify(r.data)}`);
  return r.data;
}

// Runs written as botdot keeps them (data/runs/<id>.json), for a server that is stopped: it finds them when it
// starts again, after the moment everything counted as read, so those meant for the owner are new replies.
// runs: oldest first, each the fields that differ from an answer to the owner; `times: n` writes n alike.
// Returns their ids, oldest first.
const QUIET_RUN = { trigger: 'schedule', notify: 'report-only', jobId: 'j1', jobName: 'Morning check', customPrompt: false, reporting: 'quiet', result: '' };
const BOT_TO_BOT_RUN = { trigger: 'bot', fromBot: { id: 'other', name: 'Fleet Doctor' }, notificationAudience: 'internal' };
function seedRuns(srv, bot, runs) {
  const dir = path.join(srv.data, 'runs');
  fs.mkdirSync(dir, { recursive: true });
  const t0 = Date.now();
  const ids = [];
  for (const { times = 1, ...fields } of runs) {
    for (let i = 0; i < times; i++) {
      const n = ids.length;
      const id = `seed-${bot.id}-${String(n).padStart(4, '0')}`;
      const at = (ms) => new Date(t0 + n + ms).toISOString(); // a millisecond apart: all in the past once the server is up again
      fs.writeFileSync(path.join(dir, `${id}.json`), JSON.stringify({ id, botId: bot.id, botName: bot.name, kind: 'ai', trigger: 'manual', status: 'success', prompt: 'p', customPrompt: true,
        startedAt: at(0), endedAt: at(1), result: 'An answer.', error: null, notificationAudience: 'owner', ...fields }));
      ids.push(id);
    }
  }
  return ids;
}

// Start a run of a bot (held, so its run token stays valid) and return { run, rec, token }.
async function heldRun(srv, bot, prompt = 'Test message') {
  srv.hold();
  const r = await srv.api(`/bots/${bot.id}/run`, { method: 'POST', body: { prompt } });
  const rec = await srv.nextRun((x) => x.self?.env && x.args.includes(`${bot.emoji} ${bot.name}`), `a run of ${bot.name}`);
  return { run: r.data, rec, token: rec.self.env.RUN_TOKEN };
}

// A bot's own tools call botdot like this (lib/self-mcp.js), with its run token.
const self = (srv, token, what, body = {}) => srv.api(`/self/session/${what}`, { method: 'POST', body, headers: { 'X-Run-Token': token } });

// A shared note that is a bot's own conclusion (ADR 015): `bot` saves it in a run of a job of its own, started
// with "Run now": a run the owner did not start, which has read nothing. Returns the note. The server is left held.
async function sharedByBot(srv, bot, text) {
  srv.hold();
  const job = (await srv.api(`/bots/${bot.id}/jobs`, { method: 'POST', body: { name: 'Conclude', kind: 'ai', cron: '0 4 1 1 *', prompt: 'Note what you concluded.' } })).data;
  const ran = (await srv.api(`/bots/${bot.id}/jobs/${job.id}/run`, { method: 'POST' })).data;
  const rec = await srv.nextRun((x) => x.self?.env && x.args.includes(`${bot.emoji} ${bot.name}`) && x.stdin.includes('Note what you concluded.'), `a run of ${bot.name}'s job`);
  const saved = (await self(srv, rec.self.env.RUN_TOKEN, 'memory', { action: 'add', scope: 'shared', text })).data;
  srv.release(rec);
  await srv.finished(ran.run.id);
  await srv.api(`/bots/${bot.id}/jobs/${job.id}`, { method: 'DELETE' });
  if (saved.note?.source !== 'bot') throw new Error(`Not a bot's own note: ${JSON.stringify(saved)}`);
  return saved.note;
}

// A stand-in for a connected app, as botdot reaches one through Composio: Gmail, with one action it may read
// with (GMAIL_READ), actions that write (any name that starts with GMAIL_SEND) and, by any other name, an action
// Composio describes with no hint at all, and GMAIL_FETCH_EMAILS, a read that needs the owner's connection. Start it before the server and hand `env` to startServer; then
// `await app.connect(srv)` gives the server its key. executed: what was run through it, oldest first, each
// { action, args }. Every action answers { done: true }. connected: the apps Composio lists as connected, by slug
// (none unless given; change the list to connect or disconnect one): what the Chief is given (ADR 047).
// fails: { ACTION: the app's own error } for an action that fails; breaks: { ACTION: how Composio itself breaks while
// it runs it } (a status number it answers with, 'drop' for a connection lost without an answer, 'garbage' for a 200
// that is not JSON), after the action was counted in executed, as when the request got there; accounts: the connections
// as Composio lists them, in place of one per connected app. onExecute can handle an action's HTTP response.
async function fakeConnectedApp({ connected = [], fails = {}, breaks = {}, accounts = null, authed = [], answers = {}, onExecute = null } = {}) {
  const executed = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      res.setHeader('Content-Type', 'application/json');
      if (req.url.startsWith('/tools/execute/')) {
        const action = req.url.split('/').at(-1);
        const { arguments: args, connected_account_id: account } = JSON.parse(body);
        executed.push({ action, args, ...(account ? { account } : {}) });
        if (onExecute?.(action, res)) return;
        const broken = breaks[action];
        if (broken === 'drop') return req.socket.destroy();
        if (broken === 'garbage') return res.end('<html>ok</html>');
        if (broken) { res.statusCode = broken; return res.end(JSON.stringify({ error: { message: `Composio answered ${broken}` } })); }
        if (fails[action]) return res.end(JSON.stringify({ successful: false, error: fails[action], data: {} }));
        return res.end(JSON.stringify({ successful: true, data: action in answers ? answers[action] : { done: true } })); // `answers`: what an action answers with, by its name
      }
      if (req.url.startsWith('/connected_accounts')) return res.end(JSON.stringify({ items: accounts || connected.map((slug) => ({ id: `ca_${slug}`, toolkit: { slug }, status: 'ACTIVE' })) }));
      if (req.url.startsWith('/tools/')) {
        const slug = req.url.split('/').at(-1);
        // GMAIL_FETCH_EMAILS reads with the owner's connection: it runs only while `connected` has gmail.
        if (slug === 'GMAIL_FETCH_EMAILS') return res.end(JSON.stringify({ slug, toolkit: { slug: 'gmail' }, no_auth: false, tags: ['readOnlyHint'] }));
        // `authed`: more actions that run through a connection, so that the one they went through is recorded.
        // A calendar's actions (GOOGLECALENDAR_…) are the toolkit googlecalendar's: a read and a create, as Gmail's are.
        const toolkit = slug.startsWith('GOOGLECALENDAR_') ? 'googlecalendar' : slug.startsWith('OUTLOOK_') ? 'outlook' : slug.startsWith('TODOIST_') ? 'todoist' : slug.startsWith('GOOGLETASKS_') ? 'googletasks' : 'gmail';
        const reads = slug === 'GMAIL_READ' || slug === 'GOOGLECALENDAR_EVENTS_LIST' || slug === 'OUTLOOK_GET_CALENDAR_VIEW' || slug === 'OUTLOOK_LIST_MESSAGES';
        return res.end(JSON.stringify({ slug, toolkit: { slug: toolkit }, no_auth: !authed.includes(slug), tags: reads ? ['readOnlyHint'] : slug.startsWith('GMAIL_SEND') || slug.startsWith('GOOGLECALENDAR_CREATE') || slug === 'TODOIST_CREATE_TASK' || slug === 'GOOGLETASKS_INSERT_TASK' ? ['createHint'] : [] }));
      }
      res.end(JSON.stringify({ items: [] }));
    });
  });
  trackStandIn(server);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return {
    env: { COMPOSIO_API_URL: `http://127.0.0.1:${server.address().port}` },
    executed,
    connected,
    connect: async (srv) => { const r = await srv.api('/connectors/key', { method: 'PUT', body: { key: 'fixture-key' } }); if (r.status !== 200) throw new Error(`Couldn't connect the stand-in app: ${JSON.stringify(r.data)}`); },
    close: () => { server.closeAllConnections?.(); server.close(); },
  };
}
// What the bot's tools for connected apps are started with (lib/connectors-mcp.js), for a run with this token.
const connectorEnv = (srv, token) => ({ CONNECTORS_URL: `${srv.base}/api/connectors/session`, RUN_TOKEN: token, CONNECTOR_APPS: 'gmail' });

// A stand-in docker in a scratch folder: fixtures/fake-docker.js, and fake-docker.sh for the calls without an answer.
// bin goes first on PATH, and calls() lists what it was asked, oldest first. answer(file, text) writes one of the
// files that steer it, and answer(file, null) takes it away.
function fakeDocker() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-docker-'));
  const bin = path.join(dir, 'bin');
  const out = path.join(dir, 'out');
  fs.mkdirSync(bin);
  fs.mkdirSync(out);
  fs.writeFileSync(path.join(bin, 'docker'), `#!/bin/sh\nexport FAKE_DOCKER_OUT="${out}"\n. "${path.join(__dirname, 'fixtures', 'fake-docker.sh')}"\nexec "${process.execPath}" "${path.join(__dirname, 'fixtures', 'fake-docker.js')}" "$@"\n`, { mode: 0o755 });
  // Only whole lines: a call the fake is still writing (a detached updater's, say) has no newline yet.
  const calls = () => (fs.existsSync(path.join(out, 'calls.jsonl')) ? fs.readFileSync(path.join(out, 'calls.jsonl'), 'utf8').split('\n').slice(0, -1).filter(Boolean).map((l) => JSON.parse(l)) : []);
  // A botdot that still runs, or a call it left behind, may still write here. The folder gets another name first, so that
  // such a call finds no folder instead of writing into the one being removed, which then fails as not empty.
  const remove = () => {
    if (!fs.existsSync(dir)) return;
    fs.renameSync(dir, `${dir}-removed`);
    fs.rmSync(`${dir}-removed`, { recursive: true, force: true });
  };
  return { dir, bin, calls, answer: (file, text) => (text === null ? fs.rmSync(path.join(out, file), { force: true }) : fs.writeFileSync(path.join(out, file), text)), remove };
}

// One tool call's steer hook, as Claude Code runs an `http` hook (ADR 040): the call's details posted as JSON to its
// url with its headers, the hook of the event the call names (PostToolUse, or PostToolUseFailure for a failed call).
// Answers the parsed body of a 2xx answer, or null (Claude Code then goes on as it was).
async function hookCall(settings, input = { hook_event_name: 'PostToolUse', tool_name: 'Read' }) {
  const hook = settings.hooks[input.hook_event_name || 'PostToolUse'][0].hooks[0];
  const res = await fetch(hook.url, { method: 'POST', headers: { ...hook.headers, 'Content-Type': 'application/json' }, body: JSON.stringify(input) });
  return res.ok ? res.json() : null;
}

// What lib/computers.js puts around a command on the account's computer: botdot's own copy of botdot-run (#535).
const REAPED = ['/usr/bin/python3', '-I', '-c', require('fs').readFileSync(require('path').join(__dirname, '..', 'deploy', 'desktop', 'botdot-run'), 'utf8'), 'botdot-run', '--'];

// What lib/computers.js runs a bot's command in on the account's computer: its git identity put in place first
// (lib/workspace-git.js), then its own folder.
const IN_OWN_FOLDER = '[ -z "$BOTDOT_GIT" ] || [ "$(cat "$GIT_CONFIG_SYSTEM" 2>/dev/null)" = "$BOTDOT_GIT" ] || { mkdir -p "${GIT_CONFIG_SYSTEM%/*}" && printf \'%s\n\' "$BOTDOT_GIT" > "$GIT_CONFIG_SYSTEM.$$" && mv -f "$GIT_CONFIG_SYSTEM.$$" "$GIT_CONFIG_SYSTEM"; } 2>/dev/null; unset BOTDOT_GIT; PATH="$HOME/.local/env/bin:$HOME/.local/bin:$PATH"; export PATH; '
  + 'mkdir -p "$1" 2>/dev/null; cd "$1" 2>/dev/null; exec sh -c "$2"';

// A bot's command on the Boat PC as botdot sends it (lib/boat.js reaped, ADR 134), shown as the command
// alone: what comes before botdot-run, then the bot's own command, unquoted. Anything else is shown as it is.
function boatShown(command) {
  const m = /^(?:r=[A-Za-z0-9_-]+; )?([\s\S]*?)(?:exec )?(?:timeout -k 15 \d+ )?python3 -I -c '(?:[^']|'\\'')*' botdot-run [^']*?-- \S+ -c '((?:[^']|'\\'')*)'([\s\S]*)$/.exec(command);
  return m ? `${m[1]}${m[2].replace(/'\\''/g, "'")}${m[3]}` : command;
}
// A bot's tools as the server saves them: every bot has the web and changing files (ADR 192), after the ones given.
const ALWAYS_TOOLS = ['WebSearch', 'WebFetch', 'Edit', 'Write', 'Bash', 'Agent', 'Task'];
const withAlways = (...tools) => [...tools, ...ALWAYS_TOOLS.filter((t) => !tools.includes(t))];
// A project's teams are folded (ADR 196): unfolds every team on the page until `until` (a selector) is there, or
// every team is unfolded when it is left out. A browser check calls it before it reads a team's keys.
async function unfoldTeams(page, until = null) {
  for (let i = 0; i < 100; i++) {
    if (until && (await page.locator(until).count())) return;
    const f = page.locator('[data-cf-fold][aria-expanded="false"]').first();
    if (await f.count()) await f.click().catch(() => {});
    else if (!until) return;
    await sleep(100);
  }
  if (until) throw new Error(`Timed out unfolding the teams for ${until}`);
}

const { fakeMcpRemote } = require('./fixtures/fake-mcp-remote');
// The times in use (timesInUse, timesFrom) are ADR 297's, tested in look-hours.test.js, weekAhead is ADR 298's, tested in week-look.test.js, and questions is ADR 305's, tested in chief-look-question.test.js:
// the rest of the status is what is compared here.
const plainStatus = (s) => Object.fromEntries(Object.entries(s).filter(([k]) => k !== 'timesInUse' && k !== 'timesFrom' && k !== 'weekAhead' && k !== 'questions'));
module.exports = { plainStatus, fakeMcpRemote, streamOf, followStream, unfoldTeams, withAlways, ALWAYS_TOOLS, boatShown, REAPED, IN_OWN_FOLDER, vaultSecret, hookCall, startServer, trackServer, trackStandIn, freePort, restartServer, readData, writeData, setJobs, setQueue, onceItem, runNowItem, feed, zip, makeBot, seedRuns, QUIET_RUN, BOT_TO_BOT_RUN, heldRun, self, sharedByBot, waitFor, sleep, serverDay, fakeDocker, fakeConnectedApp, connectorEnv, ROOT };
