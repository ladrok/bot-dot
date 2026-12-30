// The only root process in the app container. It has no Docker socket. Requests select a
// principal and a fixed operation; neither a root command nor an arbitrary chown is expressible.
const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const cp = require('node:child_process');
const toolsWorker = require('./tools-worker');
const vibeRuntime = require('./vibe-runtime');
const agyRuntime = require('./agy-runtime');
const agyInstall = require('./agy-install');
const { SERVER_UID, TOOLS_UID, CHIEF_UID, TRY_UID, FIRST_BOT_UID, LAST_BOT_UID, AGY, agyUid, isBot, isAgy } = require('./system-users');
// Every process of a bot or the Chief runs under botdot-run (ADR 131): Claude Code runs each command in a process group
// of its own, which no signal to its own group reaches, and a command used to go on for hours after its run ended.
// Sent with each spawn, as lib/computers.js does for the computer.
const REAPER = fs.readFileSync(path.join(__dirname, '..', 'deploy', 'desktop', 'botdot-run'), 'utf8');
const PYTHON = [process.env.BOT_DOT_PYTHON, '/usr/bin/python3', '/usr/local/bin/python3'].find((p) => p && fs.existsSync(p));
// A test that plays a bot's process itself, which the broker did not start, turns the sweep off with 0.
const SWEEP_MS = process.env.BOT_DOT_SWEEP_MS === undefined ? 2 * 60_000 : Number(process.env.BOT_DOT_SWEEP_MS);
// How long a principal's file worker is kept without a request (ADR 145): longer than a pause between two looks at the
// app, since a worker started again costs the first request 200-400 ms under gVisor for each bot it reads.
const KEEP_MS = process.env.BOT_DOT_FILE_WORKER_KEEP_MS === undefined ? 15 * 60_000 : Number(process.env.BOT_DOT_FILE_WORKER_KEEP_MS);
// The try of a Board app's scripts (ADR 379): what it is run by, how long it may take and how much it may answer.
const NO_NETWORK = fs.readFileSync(path.join(__dirname, 'no-network.py'), 'utf8');
const TRY_SCRIPT = path.join(__dirname, 'app-smoke.js');
const TRY_MS = 5000;
const TRY_MAX = 1024 * 1024;
const SETTLE_MS = 3000; // what a run leaves has this long to be ended by its botdot-run: it takes up to twice its grace
// How long a command in Claude Code's Bash may run. 0 is no limit. Its memory comes with each spawn (computers.js commandMemory).
const number = (name, fallback) => { const n = Number(process.env[name]); return process.env[name] !== undefined && process.env[name] !== '' && Number.isFinite(n) && n >= 0 ? n : fallback; };
const BASH_SECONDS = number('BOT_DOT_BASH_MAX_SECONDS', 900);
// What runs a command under botdot-run. Claude Code stays up while its commands are held to the limits one by one.
function reaped(command, args, { claude, memory }) {
  const limits = claude ? [...(memory ? ['--memory', String(memory)] : []), ...(BASH_SECONDS ? ['--seconds', String(BASH_SECONDS)] : []), '--commands', '^\\S*sh -[a-z]*c'] : [];
  if (!PYTHON) return { command, args }; // the sweep below still ends what it leaves
  return { command: PYTHON, args: ['-I', '-c', REAPER, 'botdot-run', ...limits, '--', command, ...args] };
}
// Of a /proc, the shells of Claude Code's Bash running longer than `long` seconds (#831): { count, oldestSeconds }.
const COMMAND = /^\S*sh -[a-z]*c/;
function longCommands(proc = '/proc', long = 300) {
  const ages = [];
  let pids; let uptime;
  try { pids = fs.readdirSync(proc).filter((d) => /^\d+$/.test(d)); uptime = Number(fs.readFileSync(path.join(proc, 'uptime'), 'utf8').split(' ')[0]); } catch { return { count: 0, oldestSeconds: 0 }; }
  for (const pid of pids) {
    try {
      const uid = fs.statSync(path.join(proc, pid)).uid;
      if (!(uid === CHIEF_UID || isBot(uid))) continue;
      if (!COMMAND.test(fs.readFileSync(path.join(proc, pid, 'cmdline'), 'utf8').replaceAll('\0', ' '))) continue;
      const stat = fs.readFileSync(path.join(proc, pid, 'stat'), 'utf8');
      const age = uptime - Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19]) / 100;
      if (age >= long) ages.push(age);
    } catch { /* gone */ }
  }
  return { count: ages.length, oldestSeconds: Math.round(Math.max(0, ...ages)) };
}
// Of a /proc, every live process of a bot, the Chief, Google's `agy` or a try of an app whose uid has nothing the broker started: [{ pid, uid, name }].
function strays(live, proc = '/proc') {
  const found = [];
  let pids;
  try { pids = fs.readdirSync(proc).filter((d) => /^\d+$/.test(d)); } catch { return found; }
  for (const pid of pids) {
    try {
      const uid = fs.statSync(path.join(proc, pid)).uid;
      if (!(uid === CHIEF_UID || uid === TRY_UID || isBot(uid) || isAgy(uid)) || live.has(uid)) continue;
      const stat = fs.readFileSync(path.join(proc, pid, 'stat'), 'utf8');
      if (stat.slice(stat.lastIndexOf(')') + 2, stat.lastIndexOf(')') + 3) === 'Z') continue;
      found.push({ pid: Number(pid), uid, name: stat.slice(stat.indexOf('(') + 1, stat.lastIndexOf(')')) });
    } catch { /* gone */ }
  }
  return found;
}
const ID = /^[a-z0-9][a-z0-9_-]{0,79}$/;
// git's GIT_CONFIG_KEY_<n> holds the name of a setting, never a secret (a bot's run sets git up with it, ADR 090).
const GIT_SETTING = /^GIT_CONFIG_KEY_\d+$/;
const SECRET = /TOKEN|SECRET|PASSWORD|PASSPHRASE|PRIVATE|BW_SESSION|_KEY(?:_|$)|^NODE_OPTIONS$|^LD_|^DYLD_|^BOT_DOT_/i;
const MAX = 128 * 1024 * 1024;
function principalName(value) {
  if (typeof value !== 'string' || !ID.test(value) || value === '_chief') throw new Error('Invalid principal');
  return value;
}
// `agy:<bot>` and `agy:chief` are the users Google's `agy` runs as for that bot and for the Chief (ADR 380).
const isAgyName = (who) => typeof who === 'string' && who.startsWith(AGY);
function nofollowOpen(file, flags = fs.constants.O_RDONLY) {
  return fs.openSync(file, flags | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
}
function readIds(dataDir) {
  const file = path.join(dataDir, 'identities.json');
  let fd;
  try { fd = nofollowOpen(file); } catch (e) { if (e.code === 'ENOENT') return { bots: {} }; throw e; }
  try {
    const st = fs.fstatSync(fd); if (!st.isFile() || st.nlink !== 1) throw new Error('Unsafe identities file');
    const ids = JSON.parse(fs.readFileSync(fd, 'utf8'));
    if (!ids || !ids.bots || typeof ids.bots !== 'object' || Array.isArray(ids.bots)) throw new Error('Invalid identities');
    const used = new Set();
    for (const [name, uid] of Object.entries(ids.bots)) {
      principalName(name);
      if (name === 'chief' || !Number.isInteger(uid) || !isBot(uid) || used.has(uid)) throw new Error('Invalid principal UID mapping');
      used.add(uid);
    }
    return ids;
  } finally { fs.closeSync(fd); }
}
function ensureUser(uid, name, home) {
  if (!Number.isInteger(uid) || !([SERVER_UID, TOOLS_UID, CHIEF_UID, TRY_UID].includes(uid) || isBot(uid) || isAgy(uid))) throw new Error('Invalid principal UID');
  const passwd = fs.readFileSync('/etc/passwd', 'utf8').split('\n').filter(Boolean).map((l) => l.split(':'));
  const existing = passwd.find((p) => Number(p[2]) === uid || p[0] === name);
  if (existing) { if (existing[0] !== name || Number(existing[2]) !== uid || Number(existing[3]) !== uid) throw new Error(`Conflicting account for ${name}`); return; }
  const groups = fs.readFileSync('/etc/group', 'utf8').split('\n').filter(Boolean).map((l) => l.split(':'));
  const group = groups.find((g) => Number(g[2]) === uid || g[0] === name);
  if (group && (group[0] !== name || Number(group[2]) !== uid)) throw new Error(`Conflicting group for ${name}`);
  if (!group) fs.appendFileSync('/etc/group', `${name}:x:${uid}:\n`);
  fs.appendFileSync('/etc/passwd', `${name}:x:${uid}:${uid}:bot-dot:${home}:/bin/bash\n`);
}
// Pin every directory and file before changing ownership. No following links, including during
// concurrent renames; special files and multiply-linked files are never migrated as privileged data.
function ownTree(file, uid, gid = uid, { recursive = true, mode, directoryOnly = false, readOnlyGroup = false, principalTree = false } = {}) {
  if (principalTree) {
    const kind = fs.lstatSync(file);
    if (!kind.isDirectory() && !kind.isFile() && !kind.isSymbolicLink()) return;
  }
  const fd = nofollowOpen(file);
  try {
    const st = fs.fstatSync(fd);
    if (directoryOnly && !st.isDirectory()) throw new Error('Expected a directory');
    if (!st.isDirectory() && !st.isFile()) { if (principalTree) return; throw new Error(`Unsafe special file: ${file}`); }
    if (st.isFile() && st.nlink !== 1) {
      if (principalTree && st.uid === uid) return; // already isolated; do not mutate its other links
      throw new Error(`Refusing hard-linked file: ${file}`);
    }
    if (st.isDirectory() && recursive) {
      for (const name of fs.readdirSync(`/proc/self/fd/${fd}`)) {
        const child = `/proc/self/fd/${fd}/${name}`;
        if (fs.lstatSync(child).isSymbolicLink()) continue; // keep links as links; never change their target
        ownTree(child, uid, gid, { readOnlyGroup, principalTree });
      }
    }
    fs.fchownSync(fd, uid, gid);
    fs.fchmodSync(fd, readOnlyGroup ? (st.isDirectory() || (st.mode & 0o111) ? 0o750 : 0o640) : mode === undefined ? (st.mode & 0o777) & ~0o007 : mode);
  } finally { fs.closeSync(fd); }
}
function directory(dir, uid, gid, mode) {
  try { fs.mkdirSync(dir, { mode }); } catch (e) { if (e.code !== 'EEXIST') throw e; }
  ownTree(dir, uid, gid, { recursive: false, mode, directoryOnly: true });
}
// toolsCache: micromamba's cache and the tools user's home. It is not data: it lives in the container's own
// filesystem, is gone after an update and is never backed up. (Where the data folder refuses the installer's
// copy, the worker keeps a second cache in data/tools/.cache for the length of one install: tools-worker.js.)
// linkCa: the certificate of the tests' own file server, for a tool from a link. main() gives none, and no
// request and no environment can: in the product a link is fetched with the system's certificates only.
function createBroker({ dataDir, socket, claudeBin = process.env.CLAUDE_BIN || '/usr/local/bin/claude', codexBin = process.env.CODEX_BIN || '/usr/local/bin/codex', vibeBin = vibeRuntime.bin(), agyBin = agyRuntime.bin(), micromambaBin = process.env.MICROMAMBA_BIN || '/usr/local/bin/micromamba', toolsCache = process.env.BOT_DOT_TOOLS_CACHE || '/var/cache/botdot-tools', linkCa = null }) {
  dataDir = path.resolve(dataDir);
  toolsCache = path.resolve(toolsCache);
  const processes = new Set();
  const uidOf = new Map(); // a process the broker started -> its principal's uid
  // One file worker kept for each principal (ADR 145): a node start costs 200-400 ms under gVisor, and the server
  // asks for a file's stat or realpath many times a request. Its requests go one at a time; it ends after
  // KEEP_MS without one, and with the broker.
  const keepers = new Map(); // uid -> { child, queue: [{ line, done }], current, buf, idle }
  const failed = { error: { code: 'EIO', message: 'Principal filesystem operation failed' } };
  function keeper(p) {
    const known = keepers.get(p.uid);
    if (known) return known;
    const child = cp.spawn(process.execPath, [path.join(__dirname, 'principal-fs-worker.js'), 'serve'], {
      uid: p.uid, gid: p.uid, cwd: '/', env: { PATH: '/usr/local/bin:/usr/bin:/bin' }, detached: true, stdio: ['pipe', 'pipe', 'ignore'],
    });
    const k = { uid: p.uid, child, queue: [], current: null, buf: '', idle: null };
    keepers.set(p.uid, k);
    child.stdout.setEncoding('utf8');
    child.stdin.on('error', () => {});
    child.stdout.on('data', (chunk) => {
      k.buf += chunk;
      if (k.buf.length > MAX) { kill(child); return; }
      for (let i; (i = k.buf.indexOf('\n')) >= 0;) {
        const line = k.buf.slice(0, i); k.buf = k.buf.slice(i + 1);
        const done = k.current; k.current = null;
        let answer; try { answer = JSON.parse(line); } catch { answer = failed; }
        done?.(answer);
        nextFor(k);
      }
    });
    const gone = () => {
      if (keepers.get(p.uid) === k) keepers.delete(p.uid);
      clearTimeout(k.idle);
      const waiting = [k.current, ...k.queue.map((q) => q.done)].filter(Boolean);
      k.current = null; k.queue = [];
      for (const done of waiting) done(failed);
    };
    child.on('error', gone);
    child.on('exit', () => { kill(child); gone(); });
    return k;
  }
  function nextFor(k) {
    if (k.current) return;
    const item = k.queue.shift();
    if (!item) { clearTimeout(k.idle); k.idle = setTimeout(() => { if (keepers.get(k.uid) === k) keepers.delete(k.uid); k.child.stdin.end(); }, KEEP_MS); k.idle.unref(); return; }
    clearTimeout(k.idle);
    k.current = item.done;
    k.child.stdin.write(item.line + '\n');
  }
  function askKept(p, request, done) {
    if (!request || typeof request.op !== 'string' || !Array.isArray(request.args)) throw new Error('Invalid file request');
    const k = keeper(p);
    k.queue.push({ line: JSON.stringify({ ...request, root: dataDir, principal: p.who }), done });
    nextFor(k);
  }
  // What a bot, the Chief, `agy` or a try of an app left with nothing of theirs running: botdot-run ends it first, this is what stops whatever got
  // past it, such as a botdot-run killed outright. One line for each.
  function sweep() {
    const kept = new Set([...keepers.values()].map((k) => k.child.pid));
    for (const { pid, uid, name } of strays(new Set(uidOf.values()))) {
      if (kept.has(pid)) continue; // a file worker the broker keeps (ADR 145), not something a run left
      try { process.kill(pid, 'SIGKILL'); console.warn(`[privilege] ended ${name} (${pid}), left behind by uid ${uid}`); } catch { /* gone */ }
    }
  }
  const sweeper = SWEEP_MS ? setInterval(sweep, SWEEP_MS) : null; sweeper?.unref();
  function principal(who, create = true) {
    if (isAgyName(who)) {
      const base = principal(who.slice(AGY.length), create);
      const uid = agyUid(base.uid);
      return { who, uid, user: `${base.user}-agy`, home: path.join(dataDir, 'agy-runs', base.who) };
    }
    principalName(who);
    const ids = readIds(dataDir);
    let uid = who === 'chief' ? CHIEF_UID : Object.hasOwn(ids.bots, who) ? ids.bots[who] : undefined;
    if (!uid && create) {
      const used = new Set(Object.values(ids.bots)); uid = FIRST_BOT_UID;
      while (used.has(uid) && uid <= LAST_BOT_UID) uid++;
      if (uid > LAST_BOT_UID) throw new Error('Too many bots for separate users');
      ids.bots[who] = uid;
      const temp = path.join(dataDir, `.identities-${process.pid}-${require('node:crypto').randomBytes(8).toString('hex')}`);
      const fd = fs.openSync(temp, 'wx', 0o600);
      try { fs.writeFileSync(fd, JSON.stringify(ids, null, 2) + '\n'); fs.fchownSync(fd, SERVER_UID, SERVER_UID); } finally { fs.closeSync(fd); }
      fs.renameSync(temp, path.join(dataDir, 'identities.json'));
    }
    if (!Number.isInteger(uid) || !(who === 'chief' ? uid === CHIEF_UID : isBot(uid))) throw new Error('Invalid principal UID');
    return { who, uid, user: who === 'chief' ? 'botdot-chief' : `botdot-${uid}`, home: path.join(dataDir, 'homes', who), cwd: path.join(dataDir, 'workspaces', who === 'chief' ? '_chief' : who), agents: path.join(dataDir, 'agents', String(uid)) };
  }
  function inArea(area, action) {
    const rootFd = nofollowOpen(dataDir, fs.constants.O_RDONLY | fs.constants.O_DIRECTORY);
    let areaFd;
    try {
      areaFd = nofollowOpen(`/proc/self/fd/${rootFd}/${area}`, fs.constants.O_RDONLY | fs.constants.O_DIRECTORY);
      return action(`/proc/self/fd/${areaFd}`);
    } finally { if (areaFd !== undefined) fs.closeSync(areaFd); fs.closeSync(rootFd); }
  }
  function prepare(who, extraDirs = []) {
    if (process.getuid() !== 0) throw new Error('Privilege broker requires root');
    const p = principal(who);
    ensureUser(p.uid, p.user, p.home);
    if (isAgyName(who)) { // it has the folder of its runs and nothing else: no workspace, no agent sockets, no skill packs
      inArea('.', (root) => directory(`${root}/agy-runs`, SERVER_UID, SERVER_UID, 0o711));
      inArea('agy-runs', (area) => directory(`${area}/${path.basename(p.home)}`, p.uid, p.uid, 0o700));
      return p;
    }
    inArea('homes', (area) => directory(`${area}/${who}`, p.uid, p.uid, 0o700));
    inArea('workspaces', (area) => directory(`${area}/${who === 'chief' ? '_chief' : who}`, p.uid, who === 'chief' ? p.uid : CHIEF_UID, who === 'chief' ? 0o700 : 0o750));
    // Its ssh-agent sockets' folder (ADR 087, 090): the server makes the sockets, only this principal passes through to
    // them. Every user can read a socket's path in /proc/net/unix, so the folder is the wall, not the name.
    inArea('.', (root) => directory(`${root}/agents`, SERVER_UID, SERVER_UID, 0o711));
    inArea('agents', (area) => directory(`${area}/${p.uid}`, SERVER_UID, p.uid, 0o710));
    for (const dir of extraDirs) {
      const root = path.join(dataDir, 'skill-packs'); const rel = path.relative(root, dir);
      if (!ID.test(rel) || path.dirname(dir) !== root) throw new Error('Invalid skill pack');
      inArea('skill-packs', (area) => ownTree(`${area}/${rel}`, SERVER_UID, p.uid, { directoryOnly: true, readOnlyGroup: true }));
    }
    return p;
  }
  // A bot's installed tools (ADR 007). The request names a bot, a tool and a list of registry packages, or
  // for a tool from a link one https address, its sha256 and the command's name, and nothing else: no path
  // and no command line. The tools user does the work, the download and the unpacking included; root only
  // makes the folders: the bot's own belongs to the tools user with the bot's group, mode 0750, so that bot
  // runs its tools, cannot change them, and no other bot gets in.
  function toolsWork(request) {
    const checked = toolsWorker.request(request.operation, request, { root: dataDir, cache: toolsCache, micromamba: micromambaBin, ca: linkCa });
    if (process.getuid() !== 0) throw new Error('Privilege broker requires root');
    ensureUser(TOOLS_UID, 'botdot-tools', path.join(toolsCache, 'home'));
    fs.mkdirSync(toolsCache, { recursive: true, mode: 0o700 });
    directory(toolsCache, TOOLS_UID, TOOLS_UID, 0o700);
    directory(path.join(dataDir, 'tools'), TOOLS_UID, TOOLS_UID, 0o755);
    if (checked.op === 'install' || checked.op === 'installLink') {
      const p = prepare(checked.bot);
      inArea('tools', (area) => directory(`${area}/${checked.bot}`, TOOLS_UID, p.uid, 0o750));
    }
    return toolsWorker.spawn(checked, { uid: TOOLS_UID, gid: TOOLS_UID });
  }
  function cleanEnv(input, p, command) {
    const env = { PATH: '/usr/local/bin:/usr/bin:/bin', LANG: 'C.UTF-8' };
    for (const [key, value] of Object.entries(input || {})) {
      if (typeof value !== 'string' || value.includes('\0')) throw new Error('Invalid process environment');
      const claudeCredential = command === claudeBin && ['CLAUDE_CODE_OAUTH_TOKEN', 'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN'].includes(key);
      const codexCredential = command === codexBin && key === 'BOT_DOT_CODEX_RUN_TOKEN';
      const vibeCredential = command === vibeBin && key === 'BOTDOT_VIBE_TOKEN';
      // The tests' own model server only (lib/agy-run.js testGateway); a real run signs in by the run folder's own files.
      const agyTest = command === agyBin && process.env.BOT_DOT_TEST_TICK === '1' && /^AGY_LLM_GATEWAY_(?:URL|API_KEY)$/.test(key);
      // The Antigravity CLI gets its own few settings and nothing else of the server's. Its two settings are kept whatever their names
      // look like (the file-token one holds "TOKEN"): without it `agy` looks in the keyring, not in the sign-in copy the run starts with.
      const agySetting = command === agyBin && ['AGY_CLI_DISABLE_AUTO_UPDATE', 'AGY_CLI_FORCE_FILE_TOKEN_STORAGE'].includes(key);
      if (command === agyBin && !agyTest && !['AGY_CLI_DISABLE_AUTO_UPDATE', 'AGY_CLI_FORCE_FILE_TOKEN_STORAGE', 'BOTDOT_AGY_HOME', 'PATH', 'HOME'].includes(key)) continue;
      if (!SECRET.test(key) || GIT_SETTING.test(key) || claudeCredential || codexCredential || vibeCredential || agySetting || agyTest) env[key] = value;
    }
    if (command === agyBin) Object.assign(env, agyRuntime.serviceKey()); // the broker's own, whatever was asked
    return { ...env, HOME: command === vibeBin ? env.VIBE_HOME : command === agyBin ? env.BOTDOT_AGY_HOME : p.home, USER: p.user, LOGNAME: p.user };
  }
  function fileWorker(p, request) {
    if (!request || typeof request.op !== 'string' || !Array.isArray(request.args)) throw new Error('Invalid file request');
    return cp.spawn(process.execPath, [path.join(__dirname, 'principal-fs-worker.js')], {
      uid: p.uid, gid: p.uid, cwd: '/', env: { PATH: '/usr/local/bin:/usr/bin:/bin' }, detached: true,
      stdio: ['pipe', 'pipe', 'pipe', 'pipe'],
    });
  }
  function kill(child, signal = 'SIGKILL') { try { process.kill(-child.pid, signal); } catch (e) { if (e.code !== 'ESRCH') console.error('Broker cancellation failed:', e.message); } }
  const server = net.createServer((connection) => {
    connection.setEncoding('utf8');
    let buffer = ''; let started = false; let child = null; let done = false;
    const send = (message) => { if (!connection.destroyed && !connection.write(JSON.stringify(message) + '\n')) { child?.stdout.pause(); child?.stderr.pause(); } };
    connection.on('drain', () => { child?.stdout.resume(); child?.stderr.resume(); });
    const fail = (e) => { send({ error: { message: e.message, code: e.code } }); connection.end(); };
    const runWorker = (p, request, stream) => {
      child = fileWorker(p, request);
      uidOf.set(child, p.uid);
      child.stdio[3].on('error', () => {});
      child.stdio[3].end(JSON.stringify({ ...request, root: dataDir, principal: p.who }));
      if (!stream) child.stdin.end();
      wire(stream);
    };
    const wire = (stream = true) => {
      child.stdin.on('error', () => {});
      child.stdin.on('drain', () => connection.resume());
      if (!stream) child.stdout.setEncoding('utf8');
      processes.add(child); let output = ''; let error = '';
      child.stdout.on('data', (b) => { if (stream) send({ stdout: b.toString('base64') }); else { output += b; if (output.length > MAX) kill(child); } });
      child.stderr.on('data', (b) => { if (stream) send({ stderr: b.toString('base64') }); else error = (error + b).slice(-4096); });
      child.on('error', fail);
      // 'close' waits for inherited pipes: kill the remaining process group as soon as the
      // shell exits so background descendants cannot keep those pipes (and the run) alive.
      child.on('exit', () => { kill(child); processes.delete(child); uidOf.delete(child); if (SWEEP_MS) setTimeout(sweep, SETTLE_MS).unref(); });
      child.on('close', (code) => {
        processes.delete(child); done = true;
        if (stream) send({ exit: code });
        else { try { if (code && !output) throw new Error(error || 'Principal file operation failed'); send({ value: JSON.parse(output) }); } catch (e) { fail(e); } }
        connection.end();
      });
    };
    // A Board app's scripts, started once (lib/app-smoke.js) as a user of their own that owns nothing and with no network: they are
    // written by a model, and what runs them is no wall. The request holds the scripts and nothing else: not the command, the user
    // or a path. The answer is what app-smoke.js wrote, or { late: true } when they did not settle in time.
    function tryApp(request) {
      if (process.getuid() !== 0) throw new Error('Privilege broker requires root');
      if (!PYTHON) throw new Error('Python is missing: the app is not started');
      if (!Array.isArray(request.scripts)) throw new Error('Invalid app scripts');
      ensureUser(TRY_UID, 'botdot-try', '/nonexistent');
      child = cp.spawn(PYTHON, ['-I', '-c', NO_NETWORK, process.execPath, '--permission', `--allow-fs-read=${TRY_SCRIPT}`, '--max-old-space-size=128', TRY_SCRIPT],
        { cwd: '/', uid: TRY_UID, gid: TRY_UID, env: {}, detached: true, stdio: ['pipe', 'pipe', 'pipe'] });
      processes.add(child); uidOf.set(child, TRY_UID);
      let output = ''; let error = '';
      const answer = (message) => { if (done) return; done = true; clearTimeout(timer); send(message); connection.end(); };
      const timer = setTimeout(() => { kill(child); answer({ value: { late: true } }); }, TRY_MS);
      child.stdin.on('error', () => {});
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', (text) => { output += text; if (output.length > TRY_MAX) kill(child); });
      child.stderr.on('data', (b) => { error = (error + b).slice(-4096); });
      child.on('error', (e) => { processes.delete(child); uidOf.delete(child); answer({ error: { message: e.message, code: e.code } }); });
      child.on('exit', () => { kill(child); processes.delete(child); uidOf.delete(child); });
      child.on('close', () => { let value; try { value = JSON.parse(output); } catch { return answer({ error: { message: `The app's try gave no answer: ${error.trim() || 'it ended'}` } }); } answer({ value }); });
      child.stdin.end(JSON.stringify({ scripts: request.scripts }));
    }
    function begin(request) {
      const { operation, principal: who } = request;
      if (operation === 'longCommands') { send({ value: longCommands() }); connection.end(); return; }
      if (operation === 'ping') { send({ value: { uid: process.getuid(), serverUid: SERVER_UID } }); connection.end(); return; }
      if (operation === 'tryApp') { tryApp(request); return; }
      if (!['prepare', 'privateFile', 'files', 'fileStream', 'spawn', 'toolResolve', 'toolInstall', 'toolRemove', 'toolFetch', 'toolInstallLink'].includes(operation)) throw new Error('Unsupported privilege broker operation');
      if (operation.startsWith('tool')) { child = toolsWork(request); wire(false); return; }
      principalName(isAgyName(who) ? who.slice(AGY.length) : who);
      const expectedCwd = path.join(dataDir, 'workspaces', who === 'chief' ? '_chief' : who);
      if (operation === 'spawn') {
        if (request.command !== vibeBin && request.command !== agyBin && request.cwd !== expectedCwd) throw new Error('Process cwd must be its principal workspace');
        if (![claudeBin, codexBin, vibeBin, agyBin, '/bin/bash'].includes(request.command)) throw new Error('Unsupported executable');
        if ((request.command === agyBin) !== isAgyName(who)) throw new Error('Only Antigravity runs as its user, and as no other');
        if (!Array.isArray(request.args) || request.args.some((a) => typeof a !== 'string' || a.includes('\0'))) throw new Error('Invalid process arguments');
        if (request.command === vibeBin && !vibeRuntime.enabled()) {
          throw new Error('Vibe is disabled for this principal');
        }
      }
      const p = prepare(who, operation === 'prepare' ? request.extraDirs || [] : []);
      if (operation === 'prepare') { send({ value: p }); connection.end(); return; }
      // A file worker's answer, { value } or { error }, is the value of the broker's (principal-fs.js reads both).
      const reply = (answer) => { done = true; send({ value: answer }); connection.end(); };
      if (operation === 'privateFile') {
        if (typeof request.name !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,159}$/.test(request.name) || typeof request.content !== 'string') throw new Error('Invalid private file');
        askKept(p, { op: 'writeFileSync', args: [path.join(p.home, request.name), request.content, { mode: 0o600, flag: 'wx' }] }, reply); return;
      }
      if (operation === 'files') { askKept(p, request.request, reply); return; }
      if (operation === 'fileStream') { runWorker(p, request.request, true); return; }
      if (request.command === vibeBin) {
        const [flag, socket] = request.args;
        const home = request.env?.VIBE_HOME;
        if (request.args.length !== 2 || flag !== '--agent-socket' || !socket || path.dirname(socket) !== p.agents ||
            !/^vibe-[0-9a-f]{16}\.sock$/.test(path.basename(socket)) || !home || path.dirname(home) !== p.home ||
            !/^botdot-vibe-[0-9a-f]{32}$/.test(path.basename(home)) || request.cwd !== path.join(home, 'work')) throw new Error('Invalid Vibe run paths');
      }
      if (request.command === agyBin) {
        const home = request.env?.BOTDOT_AGY_HOME;
        if (!home || path.dirname(home) !== p.home || !/^botdot-agy-[0-9a-f]{32}$/.test(path.basename(home)) || request.cwd !== path.join(home, 'work') ||
            JSON.stringify(request.args) !== JSON.stringify(['acp', `--gemini-dir=${path.join(home, 'gemini')}`, '--app-data-dir=antigravity-cli', '--disable-telemetry', '--agent=botdot'])) throw new Error('Invalid Antigravity run paths');
      }
      const run = reaped(request.command, request.args, { claude: request.command === claudeBin, memory: Number.isInteger(request.memory) && request.memory > 0 ? request.memory : 0 });
      child = cp.spawn(run.command, run.args, { cwd: request.cwd, uid: p.uid, gid: p.uid, env: cleanEnv(request.env, p, request.command), detached: true, stdio: ['pipe', 'pipe', 'pipe'] });
      uidOf.set(child, p.uid);
      wire();
    }
    connection.on('data', (chunk) => {
      buffer += chunk;
      if (buffer.length > MAX) { fail(new Error('Privilege broker request too large')); connection.destroy(); return; }
      for (;;) {
        const end = buffer.indexOf('\n'); if (end < 0) break;
        const line = buffer.slice(0, end); buffer = buffer.slice(end + 1);
        try {
          const request = JSON.parse(line);
          if (!started) { started = true; begin(request); }
          else if (child && !done) {
            if (request.stdin !== undefined && !child.stdin.write(Buffer.from(request.stdin, 'base64'))) connection.pause();
            if (request.end) child.stdin.end();
            if (request.signal) { if (!['SIGTERM', 'SIGINT', 'SIGHUP', 'SIGKILL'].includes(request.signal)) throw new Error('Invalid signal'); kill(child, request.signal); }
          }
        } catch (e) { fail(e); }
      }
    });
    connection.on('error', () => {});
    connection.on('close', () => { if (child && !done) kill(child); });
  });
  const endKept = () => { for (const k of keepers.values()) { clearTimeout(k.idle); k.child.stdin.end(); kill(k.child); } };
  server.stopChildren = () => { for (const child of processes) kill(child); endKept(); };
  server.on('close', () => { clearInterval(sweeper); endKept(); });
  return server;
}
function migrate(dataDir, home, config) {
  ensureUser(SERVER_UID, 'botdot-server', home);
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o711 });
  directory(dataDir, SERVER_UID, SERVER_UID, 0o711);
  // The folders of Google's runs (ADR 380), each with a copy of the account's sign-in: no run is going when botdot starts.
  fs.rmSync(path.join(dataDir, 'agy-runs'), { recursive: true, force: true });
  directory(path.join(dataDir, 'agy-runs'), SERVER_UID, SERVER_UID, 0o711);
  for (const name of fs.readdirSync(dataDir)) {
    if (['agy-runs', 'homes', 'workspaces', 'skill-packs', 'tools', 'agents'].includes(name)) continue; // tools: the tools user's, set by toolsWork()
    const file = path.join(dataDir, name);
    if (fs.lstatSync(file).isSymbolicLink()) throw new Error(`Refusing linked server data: ${name}`);
    if (name === 'backups') {
      // Replaced data is an untouched recovery snapshot, not active server state. Preserve
      // only the exact names made by applyPendingRestore, and only inside this directory.
      const fd = nofollowOpen(file, fs.constants.O_RDONLY | fs.constants.O_DIRECTORY);
      try {
        for (const entry of fs.readdirSync(`/proc/self/fd/${fd}`)) {
          const child = `/proc/self/fd/${fd}/${entry}`;
          if (/^replaced-\d{14}$/.test(entry) && fs.lstatSync(child).isDirectory()) continue;
          ownTree(child, SERVER_UID, SERVER_UID);
        }
        fs.fchownSync(fd, SERVER_UID, SERVER_UID); fs.fchmodSync(fd, 0o700);
      } finally { fs.closeSync(fd); }
    } else ownTree(file, SERVER_UID, SERVER_UID);
  }
  fs.mkdirSync(home, { recursive: true, mode: 0o700 });
  const homeFd = nofollowOpen(home, fs.constants.O_RDONLY | fs.constants.O_DIRECTORY);
  try {
    for (const name of fs.readdirSync(`/proc/self/fd/${homeFd}`)) {
      const entry = `/proc/self/fd/${homeFd}/${name}`;
      if (name === '.docker') {
        ownTree(entry, 0, 0, { directoryOnly: true });
        directory(entry, 0, 0, 0o700);
      } else if (!fs.lstatSync(entry).isSymbolicLink()) ownTree(entry, SERVER_UID, SERVER_UID);
    }
    // Keep the parent root-owned and sticky: the server may create its own home state, but
    // cannot rename .docker and trick the next migration into handing it registry secrets.
    fs.fchownSync(homeFd, 0, SERVER_UID); fs.fchmodSync(homeFd, 0o1770);
  } finally { fs.closeSync(homeFd); }
  fs.mkdirSync(config, { recursive: true, mode: 0o700 });
  ownTree(config, SERVER_UID, SERVER_UID); directory(config, SERVER_UID, SERVER_UID, 0o700);
  const ids = readIds(dataDir);
  for (const name of ['homes', 'workspaces', 'skill-packs']) directory(path.join(dataDir, name), SERVER_UID, SERVER_UID, 0o711);
  const principals = [['chief', CHIEF_UID], ...Object.entries(ids.bots)];
  for (const [who, uid] of principals) {
    const pHome = path.join(dataDir, 'homes', who);
    const workspace = path.join(dataDir, 'workspaces', who === 'chief' ? '_chief' : who);
    ensureUser(uid, who === 'chief' ? 'botdot-chief' : `botdot-${uid}`, pHome);
    // A tree whose own folder is the principal's already was walked to its end (ownTree owns a folder after what it
    // holds), and only the principal writes inside it since: only its folder is set again. A bot's workspace of
    // millions of files took minutes on each start under gVisor (#521).
    for (const dir of [pHome, workspace]) {
      fs.mkdirSync(dir, { recursive: true });
      const gid = dir === workspace && who !== 'chief' ? CHIEF_UID : uid;
      const st = fs.lstatSync(dir);
      ownTree(dir, uid, gid, { principalTree: true, recursive: !(st.isDirectory() && st.uid === uid && st.gid === gid) });
    }
    // A run of `agy` of before ADR 380 had its folder here.
    for (const name of fs.readdirSync(pHome)) if (/^botdot-agy-[0-9a-f]{32}$/.test(name)) fs.rmSync(path.join(pHome, name), { recursive: true, force: true });
    directory(pHome, uid, uid, 0o700); directory(workspace, uid, who === 'chief' ? uid : CHIEF_UID, who === 'chief' ? 0o700 : 0o750);
  }
  // Abandoned packs are ephemeral and will be replaced by the server before the next run.
  ownTree(path.join(dataDir, 'skill-packs'), SERVER_UID, SERVER_UID);
  directory(path.join(dataDir, 'skill-packs'), SERVER_UID, SERVER_UID, 0o711);
}
async function main() {
  if (process.platform !== 'linux' || process.getuid() !== 0) throw new Error('The privilege supervisor must start as root on Linux');
  process.umask(0o077); process.setgroups([]);
  const dataDir = path.resolve(process.env.BOT_DOT_DATA || path.join(__dirname, '..', 'data'));
  const home = process.env.HOME || '/root';
  const config = path.dirname(process.env.BOT_DOT_VAULT_KEY_FILE || '/config/vault.key');
  // Application restore logic handles server-controlled paths and must never run as root.
  // Normalize old installations first, apply as the server, then assign restored principal data.
  migrate(dataDir, home, config);
  if (fs.existsSync(path.join(dataDir, '.restore-pending', 'ready.json'))) {
    const restore = cp.spawnSync(process.execPath, ['-e', 'require(process.argv[1]).applyPendingRestore(process.argv[2])', path.join(__dirname, 'backup.js'), dataDir], {
      uid: SERVER_UID, gid: SERVER_UID, env: { ...process.env, HOME: home, BOT_DOT_PRIVILEGE_SOCKET: '', BOT_DOT_REGISTRY_TOKEN: '' }, stdio: 'inherit', timeout: 120_000,
    });
    if (restore.error || restore.status !== 0) throw restore.error || new Error('Pending restore failed');
    migrate(dataDir, home, config);
  }
  // The folder of the front door's socket (ADR 028): botdot's user's alone, which the socket's front door runs as
  // where it has a container of its own and a volume made by root. Made only when missing: a folder
  // the installer made (compose.yaml) keeps its owner, mode and ACL, which let the front door's group through.
  if (process.env.BOT_DOT_FRONT_DOOR_SOCKET) {
    const doorDir = path.dirname(path.resolve(process.env.BOT_DOT_FRONT_DOOR_SOCKET));
    if (!fs.existsSync(doorDir)) directory(doorDir, SERVER_UID, SERVER_UID, 0o700);
  }
  const runtime = '/run/botdot-privilege';
  fs.mkdirSync(runtime, { recursive: true, mode: 0o711 }); directory(runtime, 0, 0, 0o711);
  const socket = path.join(runtime, 'broker.sock');
  try { fs.unlinkSync(socket); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  const broker = createBroker({ dataDir, socket });
  await new Promise((resolve, reject) => { broker.once('error', reject); broker.listen(socket, resolve); });
  fs.chownSync(socket, SERVER_UID, SERVER_UID); fs.chmodSync(socket, 0o600);
  // The pinned Antigravity CLI of every account's Google sign-in (ADR 359): fetched in the background, and again after a failure,
  // so that the server never waits for it. A test's broker fetches nothing unless BOT_DOT_AGY_FETCH=1.
  const fetchesAgy = !process.env.AGY_BIN && (process.env.BOT_DOT_TEST_TICK !== '1' || process.env.BOT_DOT_AGY_FETCH === '1');
  if (fetchesAgy) agyInstall.keep();
  const serverEnv = { ...process.env, BOT_DOT_AGY_FETCHING: fetchesAgy ? '1' : '' }; delete serverEnv.BOT_DOT_REGISTRY_TOKEN;
  // No signal opens the server's debugger, where this Node can be told so.
  const quiet = process.allowedNodeEnvironmentFlags.has('--disable-sigusr1') ? ['--disable-sigusr1'] : [];
  const child = cp.spawn(process.execPath, [...quiet, path.join(__dirname, '..', 'server.js')], {
    uid: SERVER_UID, gid: SERVER_UID, cwd: path.join(__dirname, '..'), stdio: 'inherit',
    env: { ...serverEnv, HOME: home, USER: 'botdot-server', LOGNAME: 'botdot-server', BOT_DOT_PRIVILEGE_SOCKET: socket, BOT_DOT_SEPARATE_USERS: '1' },
  });
  const stop = (signal) => { child.kill(signal); broker.stopChildren(); };
  for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => stop(signal));
  child.on('error', (e) => { console.error(e); broker.stopChildren(); broker.close(() => process.exit(1)); });
  child.on('exit', (code) => { broker.stopChildren(); broker.close(() => process.exit(code === null ? 1 : code)); });
}
module.exports = { createBroker, migrate, reaped, strays, longCommands, SERVER_UID, CHIEF_UID, TOOLS_UID, TRY_UID };
if (require.main === module) main().catch((e) => { console.error(`[privilege] ${e.message}`); process.exit(1); });
