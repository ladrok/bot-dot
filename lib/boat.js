// @ts-check
// A bot's computer on boat.dev (#529, ADR 088): a cloud machine (boat.dev calls it a sandbox) for a bot whose computer
// is 'boat', in place of the account's computer. The account has one there that its boat bots share, each in a folder
// of its own (#568, ADR 096); a bot that needs one of its own has it, as before. Claude Code stays on this server: only the bot's commands and
// files go there, through boat.dev's API with the admin's key (no SSH, no key of the bot's). Its screen tools work on the
// machine's own desktop with the screen kit botdot puts there (#563, ADR 094), and the owner watches and takes over
// that desktop through boat.dev's stream (#564). A Vault secret goes there for one command or one typed field only (#560).
//
// The machine's key is the admin's: the front door hands it to this server (lib/routes/boat.js), which keeps it in memory
// alone (setKey), never in a file, a log or an answer. The account may have a key of its own too (ADR 263,
// lib/boat-key.js, setOwnKey): it wins over the machine's, and a machine made with it is deleted with it. Which machine is
// the account's and which a bot's own is kept in boat-machines.json, with `own: true` for one made with the account's key.
//
// A machine starts on the first computer tool of a bot on it and stops after REST_AFTER_MS unused (restIdle); boat.dev keeps its
// disk 14 days while it is stopped. boat.dev's own auto-stop (TTL_SECONDS, extended on use) is only the net under a
// botdot that stopped.
const path = require('path');
const crypto = require('crypto');
const { readJson, writeJson } = require('./jsonfile');
const { browserLocale } = require('./browser-locale');
const fs = require('fs');
const vaultFiles = require('./vault-files');
const computerMove = require('./computer-move');

const API = () => String(process.env.BOT_DOT_BOAT_URL || 'https://boat.dev/api/v1').replace(/\/+$/, '');
const KEY = /^[A-Za-z0-9_-]{8,300}$/;
// The sizes boat.dev makes (docs.boat.dev/machines), the account's choice (#539): its price per hour while it runs.
const SIZES = [
  { id: 'small', cpus: 2, memoryGB: 4, diskGB: 12, perHour: 0.018 },
  { id: 'default', cpus: 4, memoryGB: 8, diskGB: 50, perHour: 0.036 },
  { id: 'large', cpus: 8, memoryGB: 16, diskGB: 125, perHour: 0.072 },
  { id: 'xlarge', cpus: 16, memoryGB: 32, diskGB: 251, perHour: 0.2 },
];
const SIZE_IDS = SIZES.map((s) => s.id);
const DEFAULT_SIZE = 'default';
const cleanSize = (s) => (SIZE_IDS.includes(s) ? s : DEFAULT_SIZE);
const TTL_SECONDS = 2 * 3600; // the most a trial account allows
const EXTEND_AFTER_MS = 30 * 60_000;
const REST_AFTER_MS = Number(process.env.BOT_DOT_BOAT_REST_MS) || 30 * 60_000;
// What a use of the account's machines meets once the admin deleted the account (#982).
const ERASING = 'This account is being erased.';
const READY = ['ready', 'idle', 'running'];
const STARTING = ['init', 'provisioning', 'provisioned', 'cloning'];
const STOPPED = ['archiving', 'archived'];
const FILE_MAX_BYTES = 1024 * 1024; // as read_file reads on the account's computer
const PACK_MAX_BYTES = 5 * 1024 * 1024; // boat.dev's file API, for a file in the call itself
// The most of the owner's files that comes out of a machine at once: a 25 MB tar in base64, as lib/computers.js bringOut.
const BRING_MAX_BYTES = 36 * 1024 * 1024;
const INLINE_BYTES = 4 * 1024 * 1024; // of it, what comes back in the command's own answer (at most 8 MiB, in base64)
const LARGE_MS = 5 * 60_000; // for one large file to go through
// boat.dev's word that a machine botdot had up takes no command or file: it stopped, or is starting again
// (docs.boat.dev/api, "Commands, files and processes").
const NOT_UP_CODES = ['machine_not_running', 'sandbox_not_ready', 'sandbox_starting', 'sandbox_restoring'];
const ID = /^bx_[a-z0-9]{8}$/;
// The account's machine, in boat-machines.json beside the bots' own (a bot id never holds an @), and a bot's folder
// there (#568): its commands start in it, as in /workspace/<bot> on the account's computer.
const ACCOUNT = '@account';
const RETIRED = '@retired';
const folderOf = (botId) => `/home/user/workspace/${botId}`;
// The browser profile of the account's machine's one browser: every bot on it shares it, as its one desktop.
const ACCOUNT_PROFILE = 'account';
// How long boat.dev lets a new viewer open a desktop URL (docs.boat.dev/security): one that is open keeps playing.
const DESKTOP_URL_MS = 10 * 60_000;

// The screen kit (#563, ADR 094): what the desktop image carries for a screen, put on the machine by
// deploy/desktop/botdot-boat-kit. Its version is that of the script, so a changed kit is put there again; botdot's
// bridge (camoufox-browser), which changes more often, is replaced alone when it differs.
const DESKTOP = path.join(__dirname, '..', 'deploy', 'desktop');
const KIT = fs.readFileSync(path.join(DESKTOP, 'botdot-boat-kit'));
const BRIDGE = fs.readFileSync(path.join(DESKTOP, 'camoufox-browser'));
const LAUNCHER = fs.readFileSync(path.join(DESKTOP, 'camoufox.desktop')); // Camoufox as the desktop's browser (#582)
const KIT_VERSION = crypto.createHash('sha256').update(KIT).update(LAUNCHER).digest('hex').slice(0, 16);
const BRIDGE_SHA = crypto.createHash('sha256').update(BRIDGE).digest('hex');
const KIT_MS = Number(process.env.BOT_DOT_BOAT_KIT_MS) || 20 * 60_000;
// A FUSE mount under /home/browser (gvfs's ~/.gvfs) is one not even root can read, and boat.dev can't save a machine
// with one (#812, #901). The kit keeps gvfs away from the browser user; this takes off one that came back all the same,
// and what of gvfs runs as browser, before each start of the screen and each stop of the machine. It says nothing.
const CLEAR_MOUNTS = `sudo -n pkill -u browser -f gvfsd >/dev/null 2>&1; awk '$2 ~ "^/home/browser(/|$)" && $3 ~ /^fuse/ {print $2}' /proc/mounts | while read -r m; do sudo -n umount -l "$(printf '%b' "$m")" >/dev/null 2>&1; done; true`;
// The machine's desktop is Xorg :0 (1920x1080); computer-server listens on the machine's loopback only, and the bridge
// on :0's socket and port, as camoufox-browser has them for display :0.
const SCREEN_PORT = 47100;
// The owner's screen through botdot's own viewer (vncScreen): x11vnc on :0 and websockify, both on the machine's
// loopback alone, away from the ports boat.dev keeps for itself (6080, 8090, 8911, 47984 to 48010).
const VNC_PORT = 5911;
const VNC_WS_PORT = 47110;
const VNC_LOG = '/tmp/botdot-vnc.log';
const VNC_WS_LOG = '/tmp/botdot-vnc-ws.log';
const BRIDGE_SOCKET = '/run/botdot-browser/bridge-0.sock';
// The bridge's forwarder into the account's proxy (ADR 171, ADR 262), on the machine's loopback: 47300 plus the screen's
// number, 0 for :0. It speaks SOCKS5 and HTTP, so a command's HTTP_PROXY and ALL_PROXY point at it. The bridge keeps the
// proxy in this file for its next start.
const PROXY_PORT = 47300;
const PROXY_FILE = '/home/browser/proxy-0.json';
// Whether it answers: a SOCKS5 greeting without a login, which it takes. Exit 0 when it does, so a command that must
// not go out directly checks it first. It prints nothing.
const FORWARDER_ANSWERS = `python3 -I -c 'import socket, sys; s = socket.create_connection(("127.0.0.1", ${PROXY_PORT}), 3); s.settimeout(3); s.sendall(b"\\x05\\x01\\x00"); sys.exit(0 if s.recv(2) == b"\\x05\\x00" else 1)' >/dev/null 2>&1`;
// What a command gets with a proxy, as on the account's computer (lib/computers.js proxyEnv): the forwarder, whose
// address holds no login. A program that ignores these goes out directly.
const PROXY_ENV = ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY'].flatMap((k) => [k, k.toLowerCase()]).map((k) => `${k}=http://127.0.0.1:${PROXY_PORT}`).concat(['NO_PROXY=localhost,127.0.0.1,::1', 'no_proxy=localhost,127.0.0.1,::1']);
const BRIDGE_RESTARTS = 3;
// The screen the bridge makes a bot's browser for on a boat.dev machine, whatever its :0 is (1920x1080): the 1024x768 a
// bot's screen was before the account computer's became 1280x800, so the window stays 1024x740 and a kept browser
// identity, made for 1024x768, is kept. The bridge takes it from BOTDOT_SCREEN before it reads the display.
const BOT_SCREEN = '1024x768';
const TYPE_SECRET = fs.readFileSync(path.join(DESKTOP, 'botdot-type-secret'), 'utf8');
// botdot's own copy of deploy/desktop/botdot-run, sent with each of a bot's commands as on the account's computer
// (ADR 089, ADR 134): what the command starts ends with it, with its run (endRun) and at its memory limit.
const REAPER = fs.readFileSync(path.join(DESKTOP, 'botdot-run'), 'utf8');
// What one command may hold, as a share of the machine's RAM by its size, as on the account's computer (ADR 131).
const COMMAND_MEMORY_PERCENT = Number(process.env.BOT_DOT_COMMAND_MEMORY_PERCENT) >= 0 && process.env.BOT_DOT_COMMAND_MEMORY_PERCENT ? Number(process.env.BOT_DOT_COMMAND_MEMORY_PERCENT) : 60;
// A run's id, as botdot makes it: the only thing endRun puts in its pattern.
const RUN_ID = /^[A-Za-z0-9_-]{1,64}$/;
// An HTTP request to computer-server, made in the machine: boat.dev's command API takes no input, so the body goes
// as base64 in an argument (it is no secret: a click, a text to type, a screenshot asked for). Exit 7: nothing listens
// (computer-server ended, and the request never reached it); 28: it took too long or broke off.
const HTTP_IN_MACHINE = `
import base64, sys, urllib.request, urllib.error
data = base64.b64decode(sys.argv[4]) or None
req = urllib.request.Request('http://127.0.0.1:%d' % int(sys.argv[3]) + sys.argv[1], data=data, headers={'Content-Type': 'application/json'})
try:
    with urllib.request.urlopen(req, timeout=float(sys.argv[2])) as r:
        sys.stdout.buffer.write(r.read())
except urllib.error.HTTPError as e:
    sys.stdout.buffer.write(e.read())
    sys.exit(22)
except urllib.error.URLError as e:
    sys.stdout.write(str(e.reason))
    sys.exit(7 if isinstance(e.reason, ConnectionRefusedError) else 28)
except ConnectionRefusedError as e:
    sys.stdout.write(str(e))
    sys.exit(7)
except OSError as e:
    sys.stdout.write(str(e))
    sys.exit(28)
`;

// The machine's key, as the front door handed it, and the account's own (ADR 263), which wins over it: `key` is the one in
// use. Both live in memory; the account's is kept in boat-key.json, encrypted (lib/boat-key.js).
let machineKey = null;
let ownKey = null;
let key = null;
// The own key boat.dev answered a call with 401 or 403 for since it was set: the settings say it is refused.
let ownRefused = false;
const useKey = () => { key = ownKey || machineKey; sizesSeen = null; };
// The machine's key as the front door handed it, or null to have none.
function setKey(k) {
  if (k !== null && !KEY.test(String(k || ''))) throw Object.assign(new Error('That is no boat.dev key.'), { status: 400 });
  machineKey = k;
  useKey();
  return !!machineKey;
}
// The account's own key (ADR 263), or null to have none.
function setOwnKey(k) {
  if (k !== null && !KEY.test(String(k || ''))) throw Object.assign(new Error('That is no boat.dev key.'), { status: 400 });
  ownKey = k;
  ownRefused = false;
  useKey();
  return !!ownKey;
}
const configured = () => !!key;
const ownConfigured = () => !!ownKey;
const machineConfigured = () => !!machineKey;
const isOwnRefused = () => !!ownKey && ownRefused;
// Whose key a message names: the account's own, or the admin's.
const whose = (apiKey) => (ownKey && apiKey === ownKey ? 'your boat.dev key' : "the admin's key");

// The sizes, each with whether the admin's boat.dev account can make it now (boat.dev's own words when not). Without
// an answer from boat.dev every size is offered, and boat.dev refuses one it can't make when a machine starts.
let sizesSeen = null; // { at, types }
async function sizes({ fetch = globalThis.fetch, now = Date.now } = {}) {
  if (!sizesSeen || now() - sizesSeen.at > 10 * 60_000) {
    try {
      const { machineTypes } = await call('/limits', { fetch, ms: 10_000 });
      if (Array.isArray(machineTypes)) sizesSeen = { at: now(), types: machineTypes };
    } catch { /* offered as they are */ }
  }
  const of = (id) => sizesSeen?.types.find((t) => t.type === id);
  return SIZES.map((s) => ({ ...s, available: of(s.id)?.available !== false, ...(of(s.id)?.available === false && of(s.id).reason ? { reason: String(of(s.id).reason).slice(0, 200) } : {}) }));
}

// One call: its JSON, or an Error with boat.dev's own code and status.
async function call(pathname, { method = 'GET', body, headers = {}, apiKey = key, fetch = globalThis.fetch, ms = 60_000 } = {}) {
  if (!apiKey) throw Object.assign(new Error('boat.dev has no key: add your own in Settings → Computer (Advanced on), or the admin sets one on the admin page'), { code: 'no-key' });
  let res;
  try {
    res = await fetch(`${API()}${pathname}`, {
      method,
      headers: { Authorization: `Bearer ${apiKey}`, ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(ms),
    });
  } catch (e) {
    // A slow answer and no way through read apart (#666): boat.dev readies a desktop on the first ask, which is slow.
    if (e?.name === 'TimeoutError') throw Object.assign(new Error(`boat.dev didn't answer in ${Math.round(ms / 1000)} s`), { code: 'timeout' });
    const why = e?.cause?.code || e?.code || '';
    console.error(`[boat] ${method} ${pathname}: ${why || e?.cause?.message || e?.message || e}`);
    throw Object.assign(new Error(`boat.dev can't be reached${why ? ` (${why})` : ''}`), { code: 'unreachable' });
  }
  const data = await res.json().catch(() => ({}));
  if (res.ok && data.ok !== false) return data;
  const code = data?.code || data?.error?.code || '';
  // The account's own key that boat.dev refuses: the settings say so (ADR 263).
  if (apiKey === ownKey && [401, 403].includes(res.status)) ownRefused = true;
  const said = res.status === 401 ? `boat.dev doesn't accept ${whose(apiKey)}`
    : res.status === 402 ? `boat.dev wants a plan or a payment method on ${apiKey === ownKey ? 'your' : "the admin's"} account first`
      : code === 'sandbox_not_ready' ? "your machine at boat.dev isn't ready: boat.dev is starting it again, try again in a minute"
        : `boat.dev answered ${res.status}${code ? ` (${code})` : ''}`;
  throw Object.assign(new Error(said), { status: res.status, code });
}

// A key, checked with one call before the front door or the account keeps it: 'ok', 'refused', 'billing' (the key is
// good but its account has no plan or payment method yet) or 'unreachable'.
async function checkKey(k, { fetch = globalThis.fetch } = {}) {
  if (!KEY.test(String(k || ''))) return 'refused';
  try { await call('/me', { apiKey: k, fetch, ms: 10_000 }); return 'ok'; } catch (e) { return [401, 403].includes(e.status) ? 'refused' : e.status === 402 ? 'billing' : 'unreachable'; }
}

// The machines boat.dev is trying to stop and can't, because it can't save them, for the admin page and the owner
// (#901): it gives up after three days and may lose what came after its last snapshot. None when it has no key; when
// boat.dev gives no answer, none either, and why is logged.
async function failingToSave(k, fetch) {
  const { sandboxes } = await call('/sandboxes?limit=200', { apiKey: k, fetch, ms: 10_000 });
  if (!Array.isArray(sandboxes)) throw new Error('boat.dev listed no machines');
  return sandboxes.filter((s) => s?.stop?.status === 'failing').map((s) => ({ id: String(s.id || ''), name: String(s.name || s.id), since: s.snapshotCompletedAt || null }));
}
const unsavedFailed = (log, e) => log(`[boat] couldn't ask boat.dev which machines it can't save: ${e.message}`);
async function unsaved(k, { fetch = globalThis.fetch, log = console.warn } = {}) {
  if (!k) return [];
  try { return await failingToSave(k, fetch); } catch (e) { unsavedFailed(log, e); return []; }
}

// A machine's name on boat.dev, so the admin sees there which botdot machine and whose it is (#982):
// botdot-<instance>-<account> for the account's, and botdot-<instance>-<account>-<bot's name>-<bot id> for a bot's own.
// The instance is the id the installer made once for this botdot machine (BOT_DOT_INSTANCE), so that the same account
// name on two machines reads apart. A machine made before it has none and keeps the name it had.
// Lowercase letters, digits and dashes only, at most 120 (boat.dev's limit). Machines are found by their id, never
// by this name, so a new name never loses one.
const slug = (v) => String(v || '').replace(/[łŁ]/g, 'l').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
const INSTANCE_ID = /^[a-z0-9]{4,16}$/;
const cleanInstance = (v) => (INSTANCE_ID.test(String(v || '')) ? String(v) : '');
function machineName(botId, { account = '', botName = '', instance = '' } = {}) {
  const head = ['botdot', cleanInstance(instance), slug(account).slice(0, 40)].filter(Boolean).join('-');
  if (botId === ACCOUNT) return head;
  const id = slug(botId);
  const name = slug(botName).slice(0, 120 - head.length - id.length - 2).replace(/-+$/, '');
  return [head, name, id].filter(Boolean).join('-').slice(0, 120);
}

const shq = (v) => `'${String(v).replace(/'/g, "'\\''")}'`;
// boat.dev's own way into a running machine broke (a 502 with sandbox_direct_failed, seen on a live machine): it
// passes by itself, and what was sent may have run.
const DIRECT_FAILED = ['sandbox_direct_failed', 'boat_direct_failed'];
const none = (error) => ({ code: null, stdout: '', stderr: '', timedOut: false, error });
// Why the owner's files couldn't be reached, for lib/routes/files.js: 'off' (the machine isn't up, or is gone), 'key' (boat.dev
// refused the key, or there is none), 'unreachable' (no answer, or one that passes by itself), or null.
const whyOf = (e) => (NOT_UP_CODES.includes(e.code) || e.status === 404 ? 'off' : e.code === 'no-key' || [401, 403].includes(e.status) ? 'key' : !e.status || e.status >= 500 || e.status === 429 || DIRECT_FAILED.includes(e.code) ? 'unreachable' : null);

// size: the account's choice of size (#539), read when a machine is made or started. account: this server's account
// (BOT_DOT_ACCOUNT); instance: this botdot machine's id (BOT_DOT_INSTANCE); nameOf: a bot's name. All go in its
// machine's name. ownOf(botId): whether the bot wants a machine of its own (#568), each one's own unless told.
function create(dataDir, { fetch = globalThis.fetch, now = Date.now, restAfterMs = REST_AFTER_MS, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), startMs = 180_000, size = () => DEFAULT_SIZE, account = process.env.BOT_DOT_ACCOUNT || '', instance = process.env.BOT_DOT_INSTANCE || '', nameOf = () => null, ownOf = () => true, kitOnStart = true, memoryPercent = COMMAND_MEMORY_PERCENT } = {}) {
  const file = path.join(dataDir, 'boat-machines.json');
  const raw = readJson(file, {});
  // The machines let go of when the other key came into use (ADR 263), kept to be deleted with the account and to be copied
  // from: id -> { box, id, type, name, instance?, own?, since, copiedBy? } (own: made with the account's own key, else the
  // machine's). In the same file under RETIRED, which no bot's id is (it holds an @); `machines` has only the live ones.
  const retired = raw[RETIRED] && typeof raw[RETIRED] === 'object' ? raw[RETIRED] : {};
  delete raw[RETIRED];
  const machines = raw; // ACCOUNT or a bot's id -> { id, type, name, instance?, own? }
  instance = cleanInstance(instance);
  const save = () => writeJson(file, Object.keys(retired).length ? { ...machines, [RETIRED]: retired } : machines);
  // Machines boat.dev refused a call on as not ready while botdot had them up: it restarted one under botdot (seen live,
  // after its 502 sandbox_direct_failed). The use that met it waits for the machine and is made once more (usingBox).
  const notReady = new Set();
  // The key a call about a machine uses: the one it was made with (a machine of the account's own key is the account's,
  // one made before it the machine's); a call about no machine uses the key in use.
  const keyOfId = (id) => {
    const entry = Object.values(machines).find((m) => m?.id === id) || retired[id] || forks[id];
    return entry ? (entry.own ? ownKey : machineKey) : undefined;
  };
  const api = (pathname, opts = {}) => call(pathname, { fetch, ...(opts.apiKey === undefined ? { apiKey: keyOfId(/^\/sandboxes\/(bx_[a-z0-9]{8})/.exec(pathname)?.[1]) } : {}), ...opts }).catch((e) => {
    const m = e.code === 'sandbox_not_ready' && /^\/sandboxes\/(bx_[a-z0-9]{8})\//.exec(pathname);
    if (m) notReady.add(m[1]);
    throw e;
  });

  // Which machine a bot works on: its own while it has one (one made before #568 too, until its files moved to the
  // account's) or wants one, else the account's. Below, `box` is ACCOUNT or the bot's id.
  const boxOf = (botId) => (machines[botId] || ownOf(botId) ? botId : ACCOUNT);
  // Where a bot's commands start on that machine: its home on its own, its folder on the account's.
  const dirOn = (box, botId) => (box === ACCOUNT ? folderOf(botId) : '/home/user');
  const inDir = (box, botId) => (box === ACCOUNT ? `mkdir -p -- ${shq(folderOf(botId))} && cd -- ${shq(folderOf(botId))} || exit 1\n` : '');

  // The machines started here and not stopped since, when each was last used and how many calls on it still run.
  const up = new Map(); // box -> { id, extendedAt }
  const usedAt = new Map();
  const busy = new Map();
  const starting = new Map(); // box -> Promise of its machine's id
  const stopping = new Map(); // box -> Promise of its stop, sent and not yet done
  const screens = new Map(); // box -> Promise of its screen up on the machine, since the machine last started
  // The owner's screen through botdot's viewer (vncScreen), since the machine last started: its start, what went wrong
  // in one, and once it is up the address boat.dev carries it on and that address's token, which only botdot holds.
  const streams = new Map(); // box -> Promise of { host, token }
  const streamUp = new Map(); // box -> { host, token }
  const streamFailed = new Map(); // box -> why its last start failed
  const forgetStream = (box) => { streams.delete(box); streamUp.delete(box); };
  // A machine deleted with its disk, running or not; one boat.dev no longer has counts as deleted.
  const remove = (id) => api(`/sandboxes/${id}`, { method: 'DELETE', headers: { 'X-Ascii-Confirm-Delete': id } }).catch((e) => { if (e.status !== 404) throw e; });
  let erasing = false;
  // A machine running from before botdot started counts as used now, so it stops too when nothing uses it.
  for (const box of Object.keys(machines)) usedAt.set(box, now());

  async function waitReady(id) {
    const until = now() + startMs;
    for (;;) {
      const { sandbox } = await api(`/sandboxes/${id}`);
      if (READY.includes(sandbox?.state)) return;
      if (!STARTING.includes(sandbox?.state) || now() > until) throw new Error(`the boat.dev machine didn't start (${sandbox?.state || 'no state'})`);
      await sleep(2000);
    }
  }
  // A machine made before the instance id (#982) keeps a name without it; a new one carries it.
  const nameFor = (botId) => machineName(botId, { account, botName: nameOf(botId), instance: machines[botId] ? machines[botId].instance : instance });
  async function make(botId) {
    if (erasing) throw new Error(ERASING);
    const type = cleanSize(size());
    const name = machineName(botId, { account, botName: nameOf(botId), instance });
    const { sandbox } = await api('/sandboxes', { method: 'POST', body: { type, name, ttlSeconds: TTL_SECONDS } });
    if (!ID.test(String(sandbox?.id))) throw new Error("boat.dev didn't say which machine it made");
    // One made while the account was being erased goes at once.
    if (erasing) { await remove(sandbox.id).catch(() => {}); throw new Error(ERASING); }
    // Made with the account's own key (ADR 263): it is deleted with that key, and is the account's to keep when it goes.
    machines[botId] = { id: sandbox.id, type, name, ...(instance ? { instance } : {}), ...(ownKey ? { own: true } : {}) };
    save();
    return sandbox.id;
  }
  // A machine made under an older name (botdot-<bot id>, or the bot's name before it changed) takes its new one when it
  // is next used. Its disk is untouched; a refused rename is tried again on its next start.
  async function rename(botId, id) {
    const name = nameFor(botId);
    if (machines[botId]?.name === name) return;
    try { await api(`/sandboxes/${id}`, { method: 'PATCH', body: { name } }); } catch { return; }
    if (machines[botId]?.id === id) { machines[botId].name = name; save(); }
  }
  // A machine let go of for the other key's (below, and when a copy is to read from it): off the list of live ones, kept on
  // the retired. Resolves the entry as it was.
  function retire(box) {
    const old = machines[box];
    retired[old.id] = { ...old, box, since: new Date(now()).toISOString() };
    delete machines[box];
    save();
    return old;
  }
  // The newest retired machine of the box that the key now in use made is a machine of the box again.
  function revive(box) {
    const back = Object.values(retired)
      .filter((r) => r?.box === box && ID.test(String(r.id)) && !!r.own === !!ownKey)
      .sort((a, b) => (a.since < b.since ? 1 : -1))[0];
    if (!back) return;
    delete retired[back.id];
    retiredUp.delete(back.id);
    const { box: _box, since: _since, copiedBy: _copied, ...entry } = back;
    machines[box] = entry;
    save();
  }
  // A machine of the box made with the other key that is not running here yet: let go now, so a copy reads its files
  // instead of starting a new, empty one. One that is up is the machine bots use, and is read as it is.
  function retireStale(box) {
    const old = machines[box];
    if (old && !!old.own !== !!ownKey && !up.has(box) && !starting.has(box)) retire(box);
  }
  // The bot's machine, running: its own, started again when it stopped (at the account's size now, when that changed),
  // or a new one when it has none or boat.dev no longer keeps its disk.
  async function bring(botId) {
    if (erasing) throw new Error(ERASING);
    // The account's machine waits for a bot's own machine that is becoming it (handOver, below).
    if (botId === ACCOUNT) while (handing) await handing.catch(() => {});
    // A stop sent a moment ago: boat.dev may still say running, so wait until it says stopped, then start it again.
    const wasStopping = stopping.has(botId);
    await stopping.get(botId);
    screens.delete(botId); // a machine that starts again has nothing of its screen running
    forgetStream(botId);
    // A machine made with the other key than the one in use now (the account added its own key, or took it away) is
    // out of reach of this one: it is let go (stopped, with the key it was made with) and a new one is made. It is not
    // forgotten: it stays on the list of the retired, to be deleted with the key that made it and copied from.
    if (machines[botId] && !!machines[botId].own !== !!ownKey) {
      const old = retire(botId);
      up.delete(botId);
      call(`/sandboxes/${old.id}/stop`, { method: 'POST', body: {}, apiKey: old.own ? ownKey : machineKey, fetch }).catch(() => {});
    }
    // The key a retired machine of this box was made with is in use again (the own key was removed, or the machine's came
    // back): it is the box's machine again, its files and all, instead of a new, empty one.
    if (!machines[botId]) revive(botId);
    let id = machines[botId]?.id;
    let state = null;
    const look = async () => { try { state = (await api(`/sandboxes/${id}`)).sandbox?.state; } catch (e) { if (e.status !== 404) throw e; state = null; } };
    if (id) await look();
    for (const until = now() + startMs; wasStopping && READY.includes(state) && now() < until;) { await sleep(2000); await look(); }
    if (!state || ['error', 'cancelled'].includes(state)) id = await make(botId);
    else if (STOPPED.includes(state)) {
      const was = machines[botId].type || DEFAULT_SIZE;
      const type = cleanSize(size());
      const resume = (body) => api(`/sandboxes/${id}/resume`, { method: 'POST', body: { ttlSeconds: TTL_SECONDS, ...body } });
      try {
        if (type === was) await resume({});
        else {
          // A size boat.dev won't make now: it starts at its old size.
          try { await resume({ type }); machines[botId].type = type; save(); } catch (e) { if (e.code === 'snapshot_data_expired' || !e.status || e.status >= 500) throw e; await resume({}); }
        }
      } catch (e) {
        if (e.code !== 'snapshot_data_expired') throw e;
        id = await make(botId);
      }
    }
    await waitReady(id);
    await rename(botId, id);
    up.set(botId, { id, extendedAt: now() });
    if (kitOnStart) kitEarly(id);
    return id;
  }
  function ensureBox(box) {
    if (up.has(box)) return Promise.resolve(up.get(box).id);
    if (!starting.has(box)) starting.set(box, bring(box).finally(() => starting.delete(box)));
    return starting.get(box);
  }
  const ensure = (botId) => ensureBox(boxOf(botId));
  // The auto-stop of a machine in use, pushed back now and then.
  function keepOn(m) {
    if (now() - m.extendedAt <= EXTEND_AFTER_MS) return;
    m.extendedAt = now();
    api(`/sandboxes/${m.id}`, { method: 'PATCH', body: { ttlSeconds: TTL_SECONDS } }).catch(() => {});
  }
  // One use of a machine: started first, counted as used while it runs, its auto-stop pushed back now and then.
  async function usingBox(box, work) {
    busy.set(box, (busy.get(box) || 0) + 1);
    usedAt.set(box, now());
    try {
      const id = await ensureBox(box);
      if (up.has(box)) keepOn(up.get(box));
      notReady.delete(id);
      let r;
      try { r = await work(id); } catch (e) { if (!notReady.has(id)) throw e; }
      // boat.dev refused it as not ready: what it refused never ran, so once the machine is back the use is made again.
      // Its screen is started again too: the machine started anew.
      if (!notReady.has(id)) return r;
      if (up.get(box)?.id === id) { up.delete(box); screens.delete(box); forgetStream(box); }
      for (const until = now() + startMs; ;) {
        await sleep(3000);
        try { await waitReady(id); } catch { /* bring, below, says why */ }
        if (now() > until) break;
        notReady.delete(id);
        try { if (!(await command(id, 'true', 30)).error) break; } catch { /* asked again */ }
      }
      notReady.delete(id);
      return await work(await ensureBox(box));
    } finally {
      busy.set(box, busy.get(box) - 1);
      usedAt.set(box, now());
    }
  }
  // One use of the machine the bot works on: work(id, box).
  const using = (botId, work) => { const box = boxOf(botId); return usingBox(box, (id) => work(id, box)); };

  // One command in the bot's machine, as lib/computers.js resolves one: { code, stdout, stderr, timedOut, error }.
  // apiKey: the key to use when the machine is no longer on the list (forget).
  async function command(id, cmd, seconds, apiKey) {
    try {
      const r = await api(`/sandboxes/${id}/commands`, { method: 'POST', body: { command: cmd, timeoutSeconds: seconds }, ms: (seconds + 90) * 1000, ...(apiKey !== undefined ? { apiKey } : {}) });
      const cut = r.stdoutTruncated || r.stderrTruncated ? 'the output was cut off' : undefined;
      return { code: r.timedOut ? 124 : (typeof r.exitCode === 'number' ? r.exitCode : null), stdout: String(r.stdout || ''), stderr: String(r.stderr || ''), timedOut: !!r.timedOut, ...(cut ? { error: cut } : {}) };
    } catch (e) { return { ...none(DIRECT_FAILED.includes(e.code) ? "boat.dev couldn't reach your machine: the command may have run" : e.message), why: whyOf(e) }; }
  }
  const seconds = (n) => Math.min(Math.max(Math.round(Number(n) || 120), 1), 600);

  // A bot's command under botdot-run (ADR 134): its memory limit is the machine's, by its size; --run lets the end of
  // its run find it. The run's id goes in a variable, so the shell around it never matches endRun's pattern itself and
  // what it does after the command (a secret's cleanup) still runs. `shell` runs the command: boat.dev's own for
  // run_shell, as before.
  const memoryOf = (box) => {
    const s = SIZES.find((x) => x.id === (machines[box]?.type || cleanSize(size())));
    return Math.floor((s ? s.memoryGB : 0) * 1e9 * memoryPercent / 100);
  };
  // runVar(run) goes first in the command botdot sends, reaped(...) where the bot's command runs.
  const runOf = (run) => (run && RUN_ID.test(String(run)) ? String(run) : null);
  const runVar = (run) => (runOf(run) ? `r=${runOf(run)}; ` : '');
  const reaped = (box, cmd, { run, keep = false, shell = 'sh' } = {}) => {
    const memory = memoryOf(box);
    return `python3 -I -c ${shq(REAPER)} botdot-run ${keep ? '--keep ' : ''}${runOf(run) ? '--run "$r" ' : ''}${memory ? `--memory ${memory} ` : ''}-- ${shell} -c ${shq(cmd)}`;
  };
  // `timeout` gives botdot-run 15 s to end what it holds, and boat.dev's own limit is past both.
  // With proxied, the command takes the proxy variables to the machine's forwarder (ADR 262), which setProxy has made
  // sure answers; the account's proxy is the machine's.
  const runShell = (botId, { command: cmd, timeoutSeconds = 120, run, proxied = false }) => using(botId, async (id, box) => {
    const s = within(timeoutSeconds);
    const via = proxied ? `export ${PROXY_ENV.join(' ')}; ` : '';
    return ended(await command(id, `${runVar(run)}${inDir(box, botId)}${via}exec timeout -k 15 ${s} ${reaped(box, cmd, { run, shell: '"${BASH:-sh}"' })}`, s + 30));
  });
  // One short command in the bot's folder on its machine, only while the machine is up, that counts as no use of it
  // (ADR 310): it neither keeps the machine from resting nor extends its time, as runShell does, so that a read once a
  // minute does not keep a machine on that nobody works on. { off: true } when it is not up: it is never started for it.
  async function lookShell(botId, { command: cmd, timeoutSeconds = 20 }) {
    const box = boxOf(botId);
    const m = up.get(box);
    if (!m) return { off: true };
    const s = within(timeoutSeconds);
    return ended(await command(m.id, `${inDir(box, botId)}exec timeout -k 15 ${s} sh -c ${shq(cmd)}`, s + 30));
  }
  // The end of a run ends its commands on the bot's machine (ADR 134), as computers.endRun on the account's computer:
  // SIGTERM to the botdot-run holding its id. A machine that isn't up has none running, and is never started for it.
  async function endRun(botId, run) {
    if (!RUN_ID.test(String(run))) return;
    const m = up.get(boxOf(botId));
    if (!m) return;
    await command(m.id, `pkill -f "botdot-[r]un --run ${run}( |\\$)"; true`, 30);
  }
  const readFile = (botId, { path: f }) => using(botId, (id, box) => command(id, `${inDir(box, botId)}exec head -c ${FILE_MAX_BYTES} -- ${shq(f)}`, 60));
  // Bytes go through boat.dev's file API to a file of its own in /tmp (only there and in /home/user may it write),
  // then a command moves them where the bot said: any path, relative to its folder as on the account's computer.
  const put = (id, tmp, bytes) => api(`/sandboxes/${id}/files`, { method: 'PUT', body: { path: tmp, content: bytes.toString('base64'), encoding: 'base64' } });
  // Every file made for one piece of work goes through here (a folder's move has fixed names, moveFiles): `work` gets a
  // name in /tmp of its own. Its command removes the file itself, and `gone(result)` says that it did (by default: it
  // ended well). After anything else (the upload broke off, boat.dev gave up on the command, it was killed or ended
  // early) botdot asks for the file to go, with whatever has its name in front, and doesn't wait for that. A machine
  // that is not running is not asked: boat.dev refuses it every command.
  async function withTmp(id, work, { prefix = 'botdot-', gone = (r) => r.code === 0 } = {}) {
    const tmp = `/tmp/${prefix}${crypto.randomBytes(8).toString('hex')}`;
    let ask = true;
    try {
      const r = await work(tmp);
      ask = !gone(r) && r?.why !== 'off';
      return r;
    } catch (e) {
      ask = (e.why ?? whyOf(e)) !== 'off';
      throw e;
    } finally { if (ask) command(id, `rm -rf -- ${tmp}*`, 30); }
  }
  // The bytes there, then the command that uses them; an upload that failed resolves as a command that gave no answer.
  const withBytes = (id, bytes, run, opts) => withTmp(id, async (tmp) => {
    try { await put(id, tmp, bytes); } catch (e) { return { ...none(e.message), why: whyOf(e) }; }
    return run(tmp);
  }, opts);
  // `dir` goes to the folder that the path is relative to.
  const writeTo = (id, dir, f, content) => withBytes(id, Buffer.from(String(content), 'utf8'),
    (tmp) => command(id, `${dir}d=$(dirname -- ${shq(f)}); mkdir -p -- "$d" && mv -f -- ${tmp} ${shq(f)} || { rm -f -- ${tmp}; exit 1; }`, 60));
  const writeFile = (botId, { path: f, content }) => using(botId, (id, box) => writeTo(id, inDir(box, botId), f, content));

  // ---------- the owner's Files on the machine (#1747) ----------
  // What the owner lists, uploads and takes in Files, and drops onto the screen, in the bot's folder there: botdot's own
  // scripts (lib/workspace-files.js), only while the machine is up. It is never started for them, and nothing of it ever
  // runs on the account's computer in its place. Each resolves as a command does; one that couldn't be made has `why`
  // (whyOf). It counts as a use of the machine: the owner is working on it.
  const OFF = () => ({ ...none('the machine is not running'), why: 'off' });
  async function whileUp(botId, work) {
    const box = boxOf(botId);
    const m = up.get(box);
    if (!m) return OFF();
    busy.set(box, (busy.get(box) || 0) + 1);
    usedAt.set(box, now());
    let r;
    try {
      keepOn(m);
      r = await work(m.id, box);
    } catch (e) { r = { ...none(e.message), why: whyOf(e) }; } finally {
      busy.set(box, busy.get(box) - 1);
      usedAt.set(box, now());
    }
    // It stopped, or boat.dev is starting it again, under botdot: its next use starts it as any other.
    if (r.why === 'off' && up.get(box)?.id === m.id) { up.delete(box); screens.delete(box); forgetStream(box); }
    return r;
  }
  // boat.dev's address for one large file, for a few minutes: the machine serves it itself, with no key. Whoever has it
  // can use it, so it is in no log, no error and no answer.
  async function sendLarge(id, way, f, opts) {
    const { url } = await api(`/sandboxes/${id}/files/${way}-url`, { method: 'POST', body: { path: f, ttlSeconds: 600 } });
    const to = URL.canParse(String(url)) ? new URL(String(url)) : null;
    if (!to || (to.protocol !== 'https:' && to.protocol !== new URL(API()).protocol)) throw Object.assign(new Error('boat.dev gave no address for the file'), { status: 502 });
    let res;
    try { res = await fetch(to.href, { ...opts, redirect: 'error', signal: AbortSignal.timeout(LARGE_MS) }); } catch { throw Object.assign(new Error('the file did not go through to the machine'), { code: 'unreachable' }); }
    if (!res.ok) throw Object.assign(new Error(`the machine answered ${res.status} for the file`), { status: 502 });
    return res;
  }
  // A script with `data` on its stdin: the bytes go to a file of their own in /tmp first, and the script runs only when
  // all of them are there, so a transfer that broke off leaves nothing in the bot's folder.
  const folderPut = (botId, { script, data }) => whileUp(botId, (id, box) => withTmp(id, async (tmp) => {
    const bytes = Buffer.from(data ?? '');
    if (bytes.length > PACK_MAX_BYTES) await sendLarge(id, 'upload', tmp, { method: 'PUT', headers: { 'Content-Type': 'application/octet-stream' }, body: bytes });
    else if (bytes.length) await put(id, tmp, bytes);
    return command(id, [
      ...(bytes.length ? [] : [`: > ${tmp} || exit 1`]), // an empty file is made there: boat.dev's documentation doesn't say it takes one
      `[ "$(stat -c %s -- ${tmp} 2>/dev/null)" = ${bytes.length} ] || { rm -f -- ${tmp}; echo "the file did not arrive whole" >&2; exit 5; }`,
      `(\n${inDir(box, botId)}exec timeout -k 5 120 sh -c ${shq(script)}\n) < ${tmp}; s=$?; rm -f -- ${tmp}; exit $s`,
    ].join('\n'), 150);
  }, { prefix: 'botdot-upload-' }));
  // What a script prints, whole, of any bytes: boat.dev hands a command's output on as text and cuts it at 8 MiB, so it
  // goes to a file in /tmp and is read from there. A file the script needs for itself in /tmp gets a name that starts with
  // $BOTDOT_TMP: it goes with the rest, also when the script was cut off (#2604).
  const folderShell = (botId, { command: script, timeoutSeconds = 60 }) => whileUp(botId, (id, box) => {
    const s = within(timeoutSeconds);
    let removed = false;
    return withTmp(id, async (tmp) => {
      const r = ended(await command(id, `(\n${inDir(box, botId)}export BOTDOT_TMP=${tmp}; exec timeout -k 5 ${s} sh -c ${shq(script)}\n) > ${tmp}; s=$?; n=$(stat -c %s -- ${tmp}); echo "$n"; if [ "$n" -le ${INLINE_BYTES} ]; then base64 -w0 -- ${tmp}; rm -f -- ${tmp}*; fi; exit $s`, s + 30));
      const [first, text = ''] = r.stdout.split('\n');
      const size = Number(first);
      const short = Buffer.from(size <= INLINE_BYTES ? text : '', 'base64');
      // The script removes the file itself after a short answer. One that is not whole never came to that.
      removed = r.code !== null && !r.timedOut && /^\d+$/.test(first) && size <= INLINE_BYTES && short.length === size;
      if (r.code === null) return r;
      if (size <= INLINE_BYTES) return { ...r, stdout: short.toString('utf8') };
      if (r.code !== 0 || !(size <= BRING_MAX_BYTES)) return { ...r, code: r.code || 1, stdout: '' };
      const got = Buffer.from(await (await sendLarge(id, 'download', tmp, { method: 'GET' })).arrayBuffer());
      if (got.length !== size) throw Object.assign(new Error('the file did not arrive whole'), { code: 'unreachable' });
      return { ...r, stdout: got.toString('utf8') };
    }, { prefix: 'botdot-files-', gone: () => removed });
  });
  // A folder there as a page packs it (packFolder): { code, tar }, the tar in base64.
  const folderPack = async (botId, { path: dir }) => {
    const r = await folderShell(botId, { command: `t=$(mktemp "$BOTDOT_TMP.XXXXXXXX") && tar --format=ustar -cf "$t" -C ${shq(dir)} . && base64 -w0 -- "$t"; s=$?; rm -f -- "$t"; exit $s`, timeoutSeconds: 120 });
    return { ...r, tar: r.stdout };
  };
  // The bot's folder on the machine it works on, by its full path there.
  const folderPath = (botId) => dirOn(boxOf(botId), botId);

  const unpackFolder = (botId, { path: dir, tar }) => using(botId, (id, box) => {
    const d = shq(dir);
    return withBytes(id, Buffer.from(tar, 'base64'), (tmp) => command(id, `${inDir(box, botId)}if [ -e ${d} ] && [ -n "$(ls -A -- ${d} 2>/dev/null)" ]; then rm -f -- ${tmp}; echo "${String(dir).replace(/["$`\\]/g, '')} is not empty: give a new folder" >&2; exit 3; fi; mkdir -p -- ${d} && tar -xf ${tmp} -C ${d} --no-same-owner --no-same-permissions; s=$?; rm -f -- ${tmp}; exit $s`, 60));
  });
  // A folder as a tar of plain files: made in /tmp by a command, read back through the file API. Resolves like
  // lib/computers.js packFolder: { code, tar (base64), stderr, error }.
  const packFolder = (botId, { path: dir }) => using(botId, (id, box) => withTmp(id, async (tmp) => {
    const made = await command(id, `${inDir(box, botId)}[ -d ${shq(dir)} ] || { echo "${String(dir).replace(/["$`\\]/g, '')} is not a folder on your computer" >&2; exit 2; }; tar --format=ustar -cf ${tmp} -C ${shq(dir)} . && [ "$(stat -c %s ${tmp})" -le ${PACK_MAX_BYTES} ] || { rm -f ${tmp}; echo "the folder is too large for a page (over 5 MB)" >&2; exit 2; }`, 120);
    if (made.code !== 0) return { code: made.code, tar: '', stderr: made.stderr.trim().slice(-500), error: made.error || null, why: made.why };
    try {
      const r = await api(`/sandboxes/${id}/files?path=${encodeURIComponent(tmp)}&encoding=base64`);
      return { code: 0, tar: String(r.content || ''), stderr: '' };
    } catch (e) { return { code: null, tar: '', stderr: '', error: e.message, why: whyOf(e) }; }
  }, { gone: (r) => r.code === 2 })); // the script's own refusal, with nothing left there

  // run_with_login, run_with_ssh_key and run_with_file on the bot's machine (#560, ADR 092), as lib/computers.js runs
  // them on the account's computer. The secret never goes on a command line sent to boat.dev: it goes through the file
  // API to a file of its own in /tmp, which botdot's command reads and removes before the bot's command starts (a
  // login, an SSH key, loaded into an ssh-agent of that command), or removes when it ends (a file). A file left by a
  // command boat.dev lost goes on the next one (SWEEP), and botdot asks for it to go at once as well.
  const SWEEP = "find /tmp -maxdepth 1 -name 'botdot-secret-*' -mmin +15 -exec rm -rf {} + 2>/dev/null; ";
  const ENV_NAME = /^[A-Z_][A-Z0-9_]{0,250}$/;
  // The bot's command inside `timeout`, so botdot's cleanup after it still runs within boat.dev's own time limit.
  const within = (n) => Math.min(seconds(n), 570);
  const ended = (r) => (r.code === 124 ? { ...r, timedOut: true } : r);
  const withSecret = (id, bytes, run) => withBytes(id, bytes, async (tmp) => ended(await run(tmp)), { prefix: 'botdot-secret-', gone: () => false });
  // With several logins (#228) `env` holds each one's BOTDOT_<NAME>_USERNAME and BOTDOT_<NAME>_PASSWORD in their place.
  const runWithLogin = (botId, { command: cmd, username = '', password = '', env, timeoutSeconds = 120, run }) => using(botId, (id, box) => {
    const vars = Object.entries(env || { BOTDOT_USERNAME: String(username), BOTDOT_PASSWORD: String(password) });
    if (vars.some(([name]) => !ENV_NAME.test(name))) return none('a login name makes no variable');
    const s = within(timeoutSeconds);
    return withSecret(id, Buffer.from(vars.map(([name, v]) => `export ${name}=${shq(v)}\n`).join('')),
      (f) => command(id, `${runVar(run)}${SWEEP}. ${f}; a=$?; rm -f -- ${f}; [ $a = 0 ] || exit 1; ${inDir(box, botId).replace(/\n$/, '; ')}exec timeout -k 15 ${s} ${reaped(box, cmd, { run })}`, s + 30));
  });
  const runWithSshKey = (botId, { command: cmd, privateKey = '', timeoutSeconds = 120, run }) => using(botId, (id, box) => {
    const s = within(timeoutSeconds);
    const key = String(privateKey).endsWith('\n') ? String(privateKey) : `${privateKey}\n`;
    return withSecret(id, Buffer.from(key), (f) => command(id, [
      `${runVar(run)}${SWEEP}`,
      `command -v ssh-agent >/dev/null && command -v ssh-add >/dev/null || { rm -f -- ${f}; echo "your machine has no ssh-agent: install it with sudo apt-get install -y openssh-client, then try again" >&2; exit 127; }`,
      `chmod 600 ${f}; eval "$(ssh-agent -s -t ${s + 60})" >/dev/null || { rm -f -- ${f}; exit 1; }`,
      `ssh-add -q ${f} 2>/dev/null; a=$?; rm -f -- ${f}`,
      '[ $a = 0 ] || { ssh-agent -k >/dev/null 2>&1; echo "the SSH key could not be loaded" >&2; exit 1; }',
      `${box === ACCOUNT ? `mkdir -p -- ${shq(folderOf(botId))} && cd -- ${shq(folderOf(botId))} || { ssh-agent -k >/dev/null 2>&1; exit 1; }\n` : ''}timeout -k 15 ${s} ${reaped(box, cmd, { run })}; s=$?; ssh-agent -k >/dev/null 2>&1; exit $s`,
    ].join('\n'), s + 30));
  });
  const runWithFile = (botId, { command: cmd, fileName, content = '', timeoutSeconds = 120, run }) => using(botId, (id, box) => {
    const s = within(timeoutSeconds);
    const name = vaultFiles.FILE_NAME.test(String(fileName)) ? String(fileName) : 'file';
    return withSecret(id, Buffer.from(String(content), 'base64'), (f) => command(id, [
      `${runVar(run)}${SWEEP}`,
      `mkdir -m 700 ${f}.d && mv -f -- ${f} ${f}.d/${name} && chmod 600 ${f}.d/${name} || { rm -rf -- ${f} ${f}.d; exit 1; }`,
      `${box === ACCOUNT ? `mkdir -p -- ${shq(folderOf(botId))} && cd -- ${shq(folderOf(botId))} || { rm -rf -- ${f}.d; exit 1; }\n` : ''}BOTDOT_FILE=${f}.d/${name} timeout -k 15 ${s} ${reaped(box, cmd, { run })}; s=$?; rm -rf -- ${f}.d; exit $s`,
    ].join('\n'), s + 30));
  });

  // The bot's folder copied to or from another of its computers (#556, #568, lib/computer-move.js): its folder (its own
  // machine's /home/user, or its folder on the account's) packed into one gzipped tar in /tmp (boat.dev's caches and
  // the shell's own dotfiles left out), handed out and taken in pieces through the file API, unpacked (a file of the
  // same name is replaced) and dropped. own: its own machine's side, else the account's. Its browser's profile (#565),
  // /home/browser/profiles/<bot>, the same way through sudo: Camoufox closed first, the profile taken in replacing the
  // old one whole, owned by the browser user, who is made as the screen kit makes it when the kit isn't there yet. A
  // copy to or from the account's machine takes no profile (its one browser is its bots', ADR 096).
  // Resolves as lib/computers.js moveFiles: { code, size?, data? (base64), stderr, error }.
  // One tar a bot for its folder: bots on the account's machine may move at once.
  const movesOf = (botId) => ({
    files: { tar: `/tmp/botdot-move-${botId}.tgz`, part: `/tmp/botdot-move-${botId}.part` },
    profile: { tar: '/tmp/botdot-profile.tgz', part: '/tmp/botdot-profile.part' },
  });
  // Caches its tools fill again by themselves are left out too (#586): they made a bot's packed home hundreds of MB.
  const LEFT_OUT = ['.cache', '.npm', '.bashrc', '.profile', '.bash_logout', '.bash_history', '.local/share/Trash', '.cargo/registry', '.rustup',
    'go/pkg/mod', '.gradle/caches', '.m2/repository', '.local/share/pnpm/store', '.bun/install/cache', '.yarn/cache'].map((f) => `--exclude=./${f}`).join(' ');
  // The profile as "$P", never one word of the command, so pkill can't match the command itself.
  const profileOf = (botId) => `b=${shq(botId)}; P="/home/browser/profiles/$b"; `;
  const CLOSE_PROFILE = 'sudo -n pkill -u browser -f "$P( |/|\\$)" 2>/dev/null; for _ in $(seq 1 50); do sudo -n pgrep -u browser -f "$P( |/|\\$)" >/dev/null 2>&1 || break; sleep 0.2; done; ';
  const BROWSER_USER = 'id browser >/dev/null 2>&1 || sudo -n useradd --create-home --shell /usr/sbin/nologin --groups user browser || exit 1; '
    + 'sudo -n chmod 0700 /home/browser && sudo -n install -d -o browser -g browser -m 0700 /home/browser/profiles || exit 1; ';
  const moved = (r, more = {}) => (r.code === 0 ? { code: 0, ...more } : { code: r.code, stderr: r.stderr.trim().slice(-500), error: r.error || null });
  // A bot's own machine let go meanwhile is never made again for its copy (#586): a new one would hold nothing of it.
  // source: the machine the files are read from; layer: which of its layers (sourceLayers). A box with a retired machine
  // nothing was copied from yet (ADR 263) has the files the account had when it added its own key on it, and what bots
  // wrote since on the machine in use: the copy reads the retired one ('retired') and then the one in use ('live'), the
  // newer replacing files of the same name.
  // Its tidying step (drop) never makes a machine to tidy: a box with none in use has nothing of the copy on it.
  const moveFiles = (botId, step, { own = true, source = false, layer } = {}) => {
    const box = own ? botId : ACCOUNT;
    if (source && layer !== 'live') retireStale(box);
    // The retired layer's last step comes after the copy succeeded, which marked its machine copied: still that machine.
    const old = source && layer !== 'live' ? retiredFor(box, botId, layer === 'retired') : null;
    if (old) return moveRetired(old, botId, step);
    if (source && step?.op === 'drop' && !machines[box]) return Promise.resolve({ code: 0 });
    return own && !machines[botId] && !ownOf(botId)
      ? Promise.resolve(step?.op === 'drop' ? { code: 0 } : none('it has no Boat PC of its own any more'))
      : moveOn(botId, step, { own });
  };
  const moveOn = (botId, step, { own }) => usingBox(own ? botId : ACCOUNT, (id) => stepOn(id, own ? botId : ACCOUNT, botId, step));
  const stepOn = async (id, box, botId, { op, part = 'files', offset = 0, length = 0, data = '' }) => {
    const dir = shq(dirOn(box, botId));
    const at = Math.max(0, Math.floor(offset));
    const m = movesOf(botId)[part];
    if (!m) throw new Error('No such step of a copy');
    if (op === 'pack' && part === 'profile') {
      const T = m.tar;
      const r = await command(id, `${profileOf(botId)}sudo -n rm -f ${T}; sudo -n test -d "$P" || { echo 0; exit 0; }; ${CLOSE_PROFILE}sudo -n tar --ignore-failed-read -czf ${T} -C "$P" ${computerMove.PROFILE_LEFT_OUT} .; s=$?; [ $s -le 1 ] || exit $s; sudo -n chown "$(id -u)" ${T} && stat -c %s ${T}`, 600);
      return moved(r, { size: Number(r.stdout.trim()) || 0 });
    }
    if (op === 'pack') {
      const r = await command(id, `mkdir -p -- ${dir} && rm -f ${m.tar}; tar --ignore-failed-read -czf ${m.tar} -C ${dir} ${box === ACCOUNT ? '' : `${LEFT_OUT} `}.; s=$?; [ $s -le 1 ] || exit $s; stat -c %s ${m.tar}`, 600);
      return moved(r, { size: Number(r.stdout.trim()) || 0 });
    }
    if (op === 'read') {
      const r = await command(id, `[ -f ${m.tar} ] || { echo "${computerMove.GONE_WORDS}" >&2; exit ${computerMove.GONE}; }; tail -c +${at + 1} ${m.tar} | head -c ${Math.min(Math.max(0, Math.floor(length)), PACK_MAX_BYTES - 1024 * 1024)} > ${m.part}`, 120);
      if (r.code !== 0) return moved(r);
      try { return { code: 0, data: String((await api(`/sandboxes/${id}/files?path=${encodeURIComponent(m.part)}&encoding=base64`)).content || '') }; } catch (e) { return none(e.message); }
    }
    if (op === 'write') {
      try { await api(`/sandboxes/${id}/files`, { method: 'PUT', body: { path: m.part, content: data, encoding: 'base64' } }); } catch (e) { return none(e.message); }
      return moved(await command(id, `${at === 0 ? `: > ${m.tar} || exit 1; ` : ''}[ "$(stat -c %s ${m.tar})" = ${at} ] || { echo "a piece came out of order" >&2; exit 4; }; cat ${m.part} >> ${m.tar}; s=$?; rm -f ${m.part}; exit $s`, 120));
    }
    if (op === 'unpack' && part === 'profile') {
      const T = m.tar;
      return moved(await command(id, `${profileOf(botId)}${BROWSER_USER}${CLOSE_PROFILE}sudo -n rm -rf "$P.new" && sudo -n mkdir -p "$P.new" && sudo -n tar -xzf ${T} -C "$P.new" --no-same-owner `
        + `&& sudo -n chown -R browser:browser "$P.new" && sudo -n chmod 0700 "$P.new" && sudo -n rm -rf "$P" && sudo -n mv "$P.new" "$P"; s=$?; sudo -n rm -rf "$P.new"; rm -f ${T}; exit $s`, 600));
    }
    if (op === 'unpack') return moved(await command(id, `mkdir -p -- ${dir} && tar -xzf ${m.tar} -C ${dir} --no-same-owner; s=$?; rm -f ${m.tar}; exit $s`, 600));
    // A profile's tar is root's until its pack ends.
    if (op === 'drop') return moved(await command(id, `${part === 'profile' ? 'sudo -n ' : ''}rm -f ${m.tar} ${m.part}`, 60));
    throw new Error('No such step of a copy');
  };
  // ---------- the retired machines (ADR 263) ----------
  // The newest retired machine of the box that this bot's files were not copied from yet.
  const retiredFor = (box, botId, copiedToo = false) => Object.values(retired)
    .filter((r) => r?.box === box && ID.test(String(r.id)) && (copiedToo || !(r.copiedBy || []).includes(botId)))
    .sort((a, b) => (a.since < b.since ? 1 : -1))[0] || null;
  const retiredUp = new Map(); // id -> { used, extended }: the retired machines started for a copy
  // A retired machine, running, started with the key that made it. Its disk is kept by boat.dev while it is stopped.
  async function bringRetired(entry) {
    if (erasing) throw new Error(ERASING);
    const id = entry.id;
    const have = retiredUp.get(id);
    if (have) {
      have.used = now();
      if (now() - have.extended > EXTEND_AFTER_MS) { have.extended = now(); api(`/sandboxes/${id}`, { method: 'PATCH', body: { ttlSeconds: TTL_SECONDS } }).catch(() => {}); }
      return id;
    }
    let state = null;
    try { state = (await api(`/sandboxes/${id}`)).sandbox?.state; } catch (e) { if (e.status !== 404) throw e; }
    if (!state || ['error', 'cancelled'].includes(state)) throw new Error('its earlier machine on boat.dev is gone, or boat.dev does not know it with the key now in use');
    if (STOPPED.includes(state)) await api(`/sandboxes/${id}/resume`, { method: 'POST', body: { ttlSeconds: TTL_SECONDS } });
    await waitReady(id);
    retiredUp.set(id, { used: now(), extended: now() });
    return id;
  }
  // One step of a copy from a retired machine: as on a live one, on the machine it was made as. Its tidying step is done
  // only while it is up (a stopped machine has no /tmp left).
  async function moveRetired(entry, botId, step) {
    if (step?.op === 'drop' && !retiredUp.has(entry.id)) return { code: 0 };
    const id = await bringRetired(entry);
    try { return await stepOn(id, entry.box, botId, step); } catch (e) { retiredUp.delete(id); throw e; }
  }
  // The layers of the files a copy reads for this bot, oldest first: ['retired', 'live'], ['retired'] when the box has no
  // machine in use yet, or undefined (one layer, the machine in use) when it has none retired that was not copied from.
  function sourceLayers(botId, own) {
    const box = own ? botId : ACCOUNT;
    retireStale(box);
    if (!retiredFor(box, botId)) return undefined;
    return machines[box] ? ['retired', 'live'] : ['retired'];
  }
  // The copy of this bot's files from its box succeeded: the next one is from the machine in use.
  function copiedFrom(botId, own) {
    const box = own ? botId : ACCOUNT;
    let changed = false;
    for (const r of Object.values(retired)) {
      if (r?.box !== box || (r.copiedBy || []).includes(botId)) continue;
      r.copiedBy = [...(r.copiedBy || []), botId];
      changed = true;
    }
    if (changed) save();
  }

  // A command started in the background on the bot's machine: it runs on after the call, until the machine stops.
  const detached = (id, cmd) => api(`/sandboxes/${id}/commands`, { method: 'POST', body: { command: cmd, detached: true } });

  // The bot's screen on its machine (#563, ADR 094): the machine's own desktop (:0), with cua's computer-server and
  // Camoufox's bridge as on the account's computer, started on the first screen tool after the machine started. The
  // kit is put on the machine first when it hasn't this version of it; the tool waits for that, and says why it failed.
  // An install still running (one that took longer than KIT_MS before) is waited for, never started twice.
  const KIT_STATE = `if [ -f /opt/botdot/kit-failed ]; then echo failed; cat /opt/botdot/kit-failed; tail -n 3 /opt/botdot/kit.log; elif [ "$(cat /opt/botdot/kit-version 2>/dev/null)" = ${KIT_VERSION} ]; then echo done; fi`;
  const INSTALLING = "pgrep -f 'botdot-[b]oat-kit' >/dev/null";
  async function sendKit(id) {
    const from = await withTmp(id, async (dir) => {
      const made = await command(id, `if ${INSTALLING}; then echo installing; else sudo -n rm -f /opt/botdot/kit-version /opt/botdot/kit-failed && mkdir -p ${dir}; fi`, 60);
      if (made.code !== 0) throw Object.assign(new Error(`botdot couldn't put the screen kit on your machine: ${(made.stderr || made.error || '').trim().slice(0, 300)}`), { why: made.why });
      if (made.stdout.trim() === 'installing') return null;
      for (const [name, bytes] of [['botdot-boat-kit', KIT], ['camoufox-browser', BRIDGE], ['camoufox.desktop', LAUNCHER]]) await put(id, `${dir}/${name}`, bytes);
      return dir;
    }, { prefix: 'botdot-kit-', gone: () => true }); // all there: the kit's own script removes the folder, and may be at work in it also when boat.dev's answer below is lost
    if (from) await detached(id, `exec sudo -n sh ${from}/botdot-boat-kit ${KIT_VERSION} ${from} ${id}`);
  }
  // The kit goes on a machine as soon as it starts (#582), in the background: Camoufox is there by the time the bot
  // looks for it or opens it, and its first screen tool waits for that install, never starts another. A kit that
  // failed before is put there again by a screen tool alone, which says why it failed.
  const kitting = new Map(); // machine id -> Promise of its kit started early
  function kitEarly(id) {
    if (kitting.has(id)) return;
    kitting.set(id, (async () => {
      const said = (await command(id, `${INSTALLING} && { echo installing; exit 0; }; ${KIT_STATE}`, 30)).stdout.trim();
      if (said === '') await sendKit(id);
    })().catch((e) => console.warn(`[boat] the screen kit didn't start on ${id}: ${e.message}`)).finally(() => kitting.delete(id)));
  }
  async function putKit(id) {
    await kitting.get(id);
    await sendKit(id);
    for (const until = now() + KIT_MS; ;) {
      await sleep(5000);
      const said = (await command(id, `${INSTALLING} && exit 0; ${KIT_STATE}`, 30)).stdout.trim();
      if (said === 'done') return;
      if (said.startsWith('failed')) throw new Error(`botdot couldn't put the screen kit on your machine, at ${said.slice(7).trim().slice(0, 500)}`);
      if (now() > until) throw new Error(`botdot's screen kit is still being put on your machine after ${Math.round(KIT_MS / 60_000)} minutes: try again in a few minutes`);
    }
  }
  // Ready once computer-server answers and the bridge listens on its socket.
  const screenUp = async (id) => (await command(id, `sudo -n test -S ${BRIDGE_SOCKET} || exit 9; ${httpCommand('/status', undefined, 3)}`, 20)).code === 0;
  // Why a screen isn't up, for the bot and the owner: which of the two isn't, and the end of its log. Each log is new on
  // each start of the screen, so it holds nothing the bot typed: computer-server's and the bridge's first words (before
  // it has a log of its own, e.g. a Python that can't import Camoufox) in /tmp, then the bridge's own.
  const SERVER_LOG = '/tmp/botdot-computer-server.log';
  const BRIDGE_START_LOG = '/tmp/botdot-bridge.log';
  const NOT_UP = [
    `sudo -n test -S ${BRIDGE_SOCKET} || { echo "Camoufox's bridge is not running"; sudo -n tail -q -n 4 ${BRIDGE_START_LOG} /home/browser/bridge-0.log 2>/dev/null; }`,
    `${httpCommand('/status', undefined, 3)} >/dev/null 2>&1 || { echo 'computer-server is not answering'; tail -n 4 ${SERVER_LOG} 2>/dev/null; }`,
  ].join('\n');
  async function whyNotUp(id) {
    const r = await command(id, NOT_UP, 20);
    return r.stdout.trim().slice(-600) || r.error || 'no answer from the machine';
  }
  // What runs of the screen, in one command: the kit's version first, then, with this kit, what is running, the bridge's
  // hash and the browser user let onto :0, which is kept awake. /run is new on each start of the machine. Without
  // `display`, the same for the bridge alone (ADR 262): a machine that only runs commands needs the bridge's forwarder,
  // not :0 let in or kept awake.
  const prep = (display) => [
    `[ "$(cat /opt/botdot/kit-version 2>/dev/null)" = ${KIT_VERSION} ] || { echo kit; exit 0; }`,
    CLEAR_MOUNTS,
    'sudo -n install -d -o browser -g browser -m 0700 /run/botdot-browser || exit 1',
    ...(display ? [
      'export DISPLAY=:0',
      'xhost +SI:localuser:browser >/dev/null 2>&1 || { echo "the machine\'s desktop (:0) did not let botdot in" >&2; exit 3; }',
      'xset s off s noblank -dpms 2>/dev/null',
    ] : []),
    `pgrep -f 'computer_[s]erver --host 127.0.0.1 --port ${SCREEN_PORT}' >/dev/null && echo server`,
    "pgrep -f 'camoufox-[b]rowser --serve :0 ' >/dev/null && echo bridge",
    'echo "sha $(sha256sum /usr/local/bin/camoufox-browser 2>/dev/null | cut -c1-64)"',
    'exit 0',
  ].join('\n');
  const PREP = prep(true);
  const PREP_BRIDGE = prep(false);
  // A machine that gave no answer (boat.dev couldn't reach it, or it took too long) is asked once more: that passes by
  // itself, and PREP may run twice. Why it failed is said as it is, never as a missing kit.
  async function prepare(id, script = PREP) {
    const r = await command(id, script, 60);
    if (r.code !== null && !r.timedOut) return r;
    await sleep(5000);
    return command(id, script, 60);
  }
  const why = (r) => r.stderr.trim() || r.error || (r.timedOut ? "your machine didn't answer in time" : r.code === null ? 'boat.dev gave no answer from your machine' : `it ended with exit ${r.code}`);
  // The bridge serves the bot's own profile on its own machine, the account machine's one profile on that machine.
  // Made ready: the kit is there, the bridge is the machine's copy of this one, and `bridge` says whether it runs.
  // `display`: the desktop is let in, for the screen (ADR 262: without it, for the bridge alone).
  async function readyBridge(id, display) {
    const script = display ? PREP : PREP_BRIDGE;
    let prep = await prepare(id, script);
    if (prep.code === 0 && prep.stdout.trim() === 'kit') { await putKit(id); prep = await prepare(id, script); }
    if (prep.code !== 0) throw new Error(`your machine's screen didn't start: ${why(prep).trim().slice(0, 300)}`);
    if (prep.stdout.trim() === 'kit') throw new Error("your machine's screen didn't start: the screen kit is not there");
    const said = prep.stdout.split('\n').map((l) => l.trim());
    let bridge = said.includes('bridge');
    // A newer bridge than the machine's goes there alone, and one running of the old one ends.
    if (!said.includes(`sha ${BRIDGE_SHA}`)) {
      const swapped = await withBytes(id, BRIDGE, (tmp) => command(id, `sudo -n install -m 0755 ${tmp} /usr/local/bin/camoufox-browser; s=$?; rm -f ${tmp}; [ $s = 0 ] || exit $s; sudo -n pkill -f 'camoufox-[b]rowser --serve :0 '; sudo -n pkill -u browser -f '/home/browser/profiles/'; exit 0`, 60));
      if (swapped.code !== 0) throw new Error(`your machine's screen didn't start: ${(swapped.stderr || swapped.error || '').trim().slice(0, 300)}`);
      bridge = false;
    }
    return { said, bridge };
  }
  const startBridge = (box, id) => detached(id, `exec >${BRIDGE_START_LOG} 2>&1\ncd / && exec sudo -n -u browser env HOME=/home/browser DISPLAY=:0 BOTDOT_SCREEN=${BOT_SCREEN} XDG_CACHE_HOME=/opt/camoufox-cache BOTDOT_DOWNLOADS=/home/user/Downloads BOTDOT_LOCALE=${browserLocale()} /usr/local/bin/camoufox-browser --serve :0 ${shq(box === ACCOUNT ? ACCOUNT_PROFILE : box)}`);
  async function startScreen(box, id) {
    await bridgeStarting.get(box)?.catch(() => {}); // a bridge started for a command is waited for, never started beside (ADR 262)
    const { said, bridge } = await readyBridge(id, true);
    if (!said.includes('server')) await detached(id, `exec >${SERVER_LOG} 2>&1\ncd /home/user && exec env DISPLAY=:0 PYTHONUNBUFFERED=1 /opt/computer-server/venv/bin/python -m computer_server --host 127.0.0.1 --port ${SCREEN_PORT}`);
    if (!bridge) await startBridge(box, id);
    for (const until = now() + 60_000; !(await screenUp(id));) {
      if (now() > until) throw new Error(`your machine's screen didn't start in time: ${await whyNotUp(id)}`);
      await sleep(1500);
    }
  }
  function screenOf(box, id) {
    if (!screens.has(box)) screens.set(box, startScreen(box, id).catch((e) => { screens.delete(box); throw e; }));
    return screens.get(box);
  }
  const ensureScreen = (botId) => using(botId, (id, box) => screenOf(box, id));
  function httpCommand(pathname, body, seconds) {
    const b64 = body === undefined ? '' : Buffer.from(JSON.stringify(body)).toString('base64');
    return `python3 -I -c ${shq(HTTP_IN_MACHINE)} ${shq(pathname)} ${seconds} ${SCREEN_PORT} ${shq(b64)}`;
  }
  // A request to the screen's computer-server, as lib/computers.js request: { ok, text }. A computer-server that
  // ended (boat.dev stopped the machine meanwhile) is started again and asked again, once: the request never reached
  // it. One that took too long is not asked again.
  const request = (botId, pathname, body, { timeoutSeconds = 120 } = {}) => using(botId, async (id, box) => {
    await screenOf(box, id);
    const ask = () => command(id, httpCommand(pathname, body, timeoutSeconds), Math.min(timeoutSeconds + 15, 600));
    let r = await ask();
    if (r.code === 7) { screens.delete(box); await screenOf(box, id); r = await ask(); }
    return { ok: r.code === 0, text: r.code === 0 ? r.stdout : (r.stdout || r.stderr || r.error || '').trim() };
  });
  // The bridge in Camoufox, as lib/computers.js askBridge: botdot's own copy of botdot-type-secret, run as the browser
  // user, hands it one JSON request. A browser tool's goes as base64 in an argument; a typed secret goes through the
  // file API to a file of its own, which the command opens and removes before the helper starts, so it is in no
  // file while it is typed and never on a command line (as ADR 092). Answers, never throws.
  const UNREACHABLE = { ok: false, error: "Couldn't reach the bot's browser." };
  const toBridge = (input) => `${input} | sudo -n -u browser /usr/bin/python3 -I -c ${shq(TYPE_SECRET)} ${BRIDGE_SOCKET}`;
  const answer = (r) => { try { return JSON.parse(r.stdout.trim().split('\n').pop()); } catch { return r.error ? { ok: false, error: r.error } : UNREACHABLE; } };
  // A bridge that no longer listens is started again with the machine's screen, as lib/computers.js askBridge does, at
  // most BRIDGE_RESTARTS times in ten minutes a machine: the bot then opens the browser again with open_browser.
  const bridgeRestarts = new Map(); // box -> start times, ms
  const reviving = new Map(); // box -> its restart under way, shared by the calls that find it down together
  async function revived(r, box, id) {
    if (!r?.down) return r;
    if (!reviving.has(box)) {
      reviving.set(box, (async () => {
        const recent = (bridgeRestarts.get(box) || []).filter((at) => now() - at < 10 * 60_000);
        if (recent.length >= BRIDGE_RESTARTS) return { ok: false, error: "The browser keeps stopping, so botdot didn't start it again now. Tell the owner, and try again in ten minutes." };
        bridgeRestarts.set(box, [...recent, now()]);
        screens.delete(box);
        await screenOf(box, id);
        return { ok: false, error: 'The browser had stopped, and botdot started it again. Open the site with open_browser.' };
      })().finally(() => reviving.delete(box)));
    }
    return reviving.get(box);
  }
  const browserTool = (botId, payload) => using(botId, async (id, box) => {
    await screenOf(box, id);
    return revived(answer(await command(id, toBridge(`printf %s ${shq(Buffer.from(JSON.stringify(payload)).toString('base64'))} | base64 -d`), 60)), box, id);
  }).catch((e) => ({ ok: false, error: `Couldn't reach the browser: ${e.message}` }));
  // One request to the bridge through a file of its own, as above (a bridge that is down is not started again here).
  const toBridgeFile = async (id, payload) => answer(await withBytes(id, Buffer.from(JSON.stringify(payload)),
    (tmp) => command(id, `${SWEEP}exec 3< ${tmp} && rm -f -- ${tmp} || { rm -f -- ${tmp}; exit 1; }\n${toBridge('cat <&3')}`, 60), { prefix: 'botdot-secret-' }));
  const typeSecret = (botId, payload) => using(botId, async (id, box) => {
    await screenOf(box, id);
    return revived(await toBridgeFile(id, payload), box, id);
  }).catch((e) => ({ ok: false, error: `Couldn't reach the browser: ${e.message}` }));

  // The account's proxy to the machine's bridge for a bot's commands (ADR 262), or none (null): the bridge alone is
  // started for it (the kit first, never the screen), keeps it for its next start, and runs the forwarder a command's
  // proxy variables point at. With a proxy it answers { ok: true } only when the forwarder answers: a command that
  // is told it is proxied never goes out directly. A failure that is the proxy's (the bridge refused it, the forwarder
  // doesn't answer) says `proxy: true`: the owner may test the proxy; one of the machine (boat.dev can't start it, its
  // kit or bridge won't) does not, as testing the proxy would not help. `handed` is what the machine has now, per machine started, so the
  // next command only asks that the forwarder still answers.
  const handed = new Map(); // box -> { machine (its entry of `up`), key }
  const bridgeStarting = new Map(); // box -> Promise of its bridge alone, started once at a time
  const proxyKey = (p) => crypto.createHash('sha256').update(JSON.stringify(p)).digest('hex');
  function bridgeAlone(box, id) {
    if (!bridgeStarting.has(box)) {
      bridgeStarting.set(box, (async () => {
        await screens.get(box)?.catch(() => {}); // a screen starting has the bridge in it
        const { bridge } = await readyBridge(id, false);
        if (!bridge) await startBridge(box, id);
        for (const until = now() + 30_000; (await command(id, `sudo -n test -S ${BRIDGE_SOCKET}`, 20)).code !== 0;) {
          if (now() > until) throw new Error("Camoufox's bridge didn't start in time");
          await sleep(1000);
        }
      })().finally(() => bridgeStarting.delete(box)));
    }
    return bridgeStarting.get(box);
  }
  const forwarderAnswers = async (id) => {
    for (let i = 0; i < 3; i++) {
      if ((await command(id, FORWARDER_ANSWERS, 20)).code === 0) return true;
      if (i < 2) await sleep(500);
    }
    return false;
  };
  const setProxy = (botId, proxy) => using(botId, async (id, box) => {
    const machine = up.get(box);
    if (!proxy) {
      handed.delete(box);
      // A bridge that doesn't run has the file only: it is taken away, or the next start would use it.
      const r = answer(await command(id, `sudo -n test -S ${BRIDGE_SOCKET} || exit 9; ${toBridge(`printf %s ${shq(Buffer.from(JSON.stringify({ op: 'proxy', proxy: null })).toString('base64'))} | base64 -d`)}`, 60));
      if (r?.proxyTaken) return { ok: true };
      const gone = await command(id, `sudo -n rm -f -- ${PROXY_FILE}`, 30);
      return gone.code === 0 ? { ok: true } : { ok: false, error: why(gone) };
    }
    const key = proxyKey(proxy);
    const was = handed.get(box);
    if (was?.machine === machine && was.key === key && await forwarderAnswers(id)) return { ok: true };
    handed.delete(box);
    try {
      await bridgeAlone(box, id);
      let r = await toBridgeFile(id, { op: 'proxy', proxy });
      if (r?.down) { await bridgeAlone(box, id); r = await toBridgeFile(id, { op: 'proxy', proxy }); }
      if (!r?.proxyTaken) return { ok: false, proxy: true, error: r?.error || "Couldn't hand the proxy to the machine's bridge." };
    } catch (e) { return { ok: false, error: e.message }; }
    if (!(await forwarderAnswers(id))) return { ok: false, proxy: true, error: `nothing answers at 127.0.0.1:${PROXY_PORT} on your machine` };
    handed.set(box, { machine, key });
    return { ok: true };
  }).catch((e) => ({ ok: false, error: e.message }));
  // A program on the machine's screen, detached, under botdot-run --keep with the memory limit of a command and no run
  // (ADR 131, ADR 134): it ends when the machine stops.
  const startProgram = (botId, cmd) => using(botId, async (id, box) => {
    await screenOf(box, id);
    await detached(id, `${box === ACCOUNT ? inDir(box, botId) : 'cd /home/user && '}exec env DISPLAY=:0 ${reaped(box, cmd, { keep: true })}`);
  });

  // The machine's desktop for the owner (#564): a new stream URL from boat.dev each time the app asks, never kept or
  // logged (anyone who has it may attach to the desktop, and may open it for DESKTOP_URL_MS). A machine that is not on
  // starts in the background and answers { starting: true } until it runs, as boat.dev does while it readies its
  // desktop. Each ask counts as use: the app asks again every few minutes while the owner watches.
  const startFailed = new Map(); // box -> what went wrong in a start the owner's ask began
  async function desktop(botId) {
    const box = boxOf(botId);
    usedAt.set(box, now());
    if (!up.has(box)) {
      const failed = startFailed.get(box);
      if (failed) { startFailed.delete(box); throw new Error(failed); }
      if (!starting.has(box)) ensureBox(box).catch((e) => { startFailed.set(box, e.message); });
      return { starting: true };
    }
    return using(botId, async (id) => {
      let r;
      try { r = await api(`/sandboxes/${id}/desktop`, { method: 'POST', body: {}, ms: 30_000 }); } catch (e) {
        if (['desktop_not_ready', 'sandbox_not_ready', 'timeout'].includes(e.code)) return { starting: true };
        throw e;
      }
      if (r.provisioning || !r.desktopUrl) return { starting: true };
      const url = String(r.desktopUrl);
      if (!/^https:\/\/[^\s"'<>]+$/.test(url)) throw new Error("boat.dev's desktop address was not one to open");
      return { url, expiresAt: new Date(now() + DESKTOP_URL_MS).toISOString() };
    });
  }

  // The machine's desktop through botdot's own viewer (as on the account's computer), for an app whose browser
  // can't show boat.dev's stream (Safari and the Mac app: WebKit draws none of its frames). x11vnc on :0 and websockify
  // listen on the machine's loopback; boat.dev's relay carries websockify's port to an address gated by a token that
  // botdot alone holds, and botdot passes the owner's viewer on to it (server.js screenSocket). It starts in the
  // background, with the machine and its screen kit when they aren't there yet: { starting: true } until it is up,
  // the reason once when its start failed (the next ask tries again), then {}. Each ask counts as use, as desktop's.
  const VNC_CHECK = [
    `pgrep -f 'x11[v]nc -display :0 -localhost -rfbport ${VNC_PORT} ' >/dev/null && echo vnc`,
    `pgrep -f 'websockif[y] 127.0.0.1:${VNC_WS_PORT} ' >/dev/null && echo ws`,
    'exit 0',
  ].join('\n');
  const VNC_LISTENS = `python3 -I -c 'import socket; socket.create_connection(("127.0.0.1", ${VNC_WS_PORT}), 2).close()' 2>/dev/null`;
  async function startStream(box, id) {
    await screenOf(box, id);
    const said = await command(id, VNC_CHECK, 30);
    if (said.code !== 0) throw new Error(`your machine's screen didn't start: ${why(said).trim().slice(0, 300)}`);
    const running = said.stdout.split('\n').map((l) => l.trim());
    if (!running.includes('vnc')) await detached(id, `exec >${VNC_LOG} 2>&1\nexec env DISPLAY=:0 x11vnc -display :0 -localhost -rfbport ${VNC_PORT} -shared -forever -nopw -noxdamage -quiet`);
    if (!running.includes('ws')) await detached(id, `exec >${VNC_WS_LOG} 2>&1\ncd / && exec /opt/computer-server/venv/bin/python -m websockify 127.0.0.1:${VNC_WS_PORT} 127.0.0.1:${VNC_PORT}`);
    for (const until = now() + 30_000; (await command(id, VNC_LISTENS, 20)).code !== 0;) {
      if (now() > until) {
        const logs = await command(id, `tail -n 3 ${VNC_LOG} ${VNC_WS_LOG} 2>/dev/null`, 20);
        throw new Error(`your machine's screen didn't start in time: ${logs.stdout.trim().slice(-400) || 'x11vnc or websockify is not running'}`);
      }
      await sleep(1000);
    }
    const hosted = await api(`/sandboxes/${id}/host`, { method: 'POST', body: { port: VNC_WS_PORT, localhost: true, title: 'botdot screen' } });
    let u = null;
    try { u = new URL(String(hosted.url)); } catch { /* said below */ }
    const token = u?.searchParams.get('_token');
    if (u?.protocol !== 'https:' || !token || u.pathname !== '/') throw new Error("boat.dev's address of the screen was not one to open");
    return { host: u.host, token };
  }
  async function vncScreen(botId) {
    const box = boxOf(botId);
    usedAt.set(box, now());
    if (streamUp.has(box) && up.has(box)) return {};
    const failed = streamFailed.get(box);
    if (failed) { streamFailed.delete(box); throw new Error(failed); }
    if (!up.has(box)) {
      const startedFailed = startFailed.get(box);
      if (startedFailed) { startFailed.delete(box); throw new Error(startedFailed); }
      if (!starting.has(box)) ensureBox(box).catch((e) => { startFailed.set(box, e.message); });
      return { starting: true };
    }
    if (!streams.has(box)) {
      const start = usingBox(box, (id) => startStream(box, id));
      streams.set(box, start);
      start.then((s) => { if (streams.get(box) === start) streamUp.set(box, s); }, (e) => {
        if (streams.get(box) !== start) return;
        streams.delete(box);
        streamFailed.set(box, e.message);
      });
    }
    return { starting: true };
  }
  // Where botdot passes the owner's viewer on to, once vncScreen is up on the bot's machine: null until then.
  const vncStream = (botId) => (up.has(boxOf(botId)) && streamUp.get(boxOf(botId))) || null;

  // The machines unused for longer than the rest time (by every bot on it) stop, each once: boat.dev keeps their disk,
  // and the next computer tool starts one again. The machines that stopped: the account's (ACCOUNT) or a bot's id.
  async function restIdle() {
    const stopped = [];
    // A retired machine started for a copy rests too, once unused (it is no bot's box, so it is not in `stopped`).
    for (const [id, u] of retiredUp) {
      if (now() - u.used <= restAfterMs) continue;
      retiredUp.delete(id);
      await api(`/sandboxes/${id}/stop`, { method: 'POST', body: {} }).catch((e) => { if (e.status !== 409) console.warn(`[boat] couldn't stop the retired machine ${id}: ${e.message}`); });
    }
    for (const [box, at] of usedAt) {
      if (busy.get(box) || starting.has(box) || now() - at <= restAfterMs) continue;
      const id = machines[box]?.id;
      if (id && !keyOfId(id)) continue; // stopped once a key is back
      usedAt.delete(box);
      up.delete(box);
      screens.delete(box);
      forgetStream(box);
      if (!id) continue;
      const stop = command(id, CLEAR_MOUNTS, 30).then(() => api(`/sandboxes/${id}/stop`, { method: 'POST', body: {} })).then(() => { stopped.push(box); }, (e) => {
        if (e.status !== 409) console.warn(`[boat] couldn't stop the idle machine of ${box}: ${e.message}`);
      }).finally(() => stopping.delete(box));
      stopping.set(box, stop);
      await stop;
    }
    return stopped;
  }
  // A deleted bot, or one that no longer works on a machine of its own on boat.dev: its own machine stops and is
  // forgotten. Its disk is not erased: boat.dev drops it 14 days after it stopped. The account's machine is no one
  // bot's: its folder there stays, as the bots' folders on the account's computer do.
  async function forget(botId) {
    if (botId === ACCOUNT) return;
    const id = machines[botId]?.id;
    up.delete(botId); usedAt.delete(botId); screens.delete(botId); forgetStream(botId);
    if (!id) return;
    // Its key is read before it leaves the list: the calls below are made with the key it was made with.
    const apiKey = machines[botId].own ? ownKey : machineKey;
    delete machines[botId];
    save();
    if (!apiKey) return;
    await command(id, CLEAR_MOUNTS, 30, apiKey).catch(() => {});
    await api(`/sandboxes/${id}/stop`, { method: 'POST', body: {}, apiKey }).catch(() => {});
  }
  // A bot's own machine becomes the account's (#584), when the account has none yet: its home goes into its folder
  // there, its browser profile becomes the account's one profile (Camoufox closed first), and no new machine is made.
  // An account at boat.dev's limit of machines at once, because each bot has one of its own, gets its machine this way.
  // Resolves true when it did, false when the account has a machine already or the bot has none of its own. One at a
  // time: a second bot waits, then finds the account's machine there. A step that failed can be run again: the home
  // is moved through .botdot-handover, and a folder already in place is left alone.
  let handing = null;
  async function handOver(botId) {
    while (handing) await handing.catch(() => {});
    if (botId === ACCOUNT || machines[ACCOUNT] || !machines[botId]) return false;
    const F = shq(folderOf(botId));
    const S = '/home/user/.botdot-handover';
    const keep = ['.botdot-handover', '.cache', '.npm', '.bashrc', '.profile', '.bash_logout', '.bash_history'].join('|');
    const P = '/home/browser/profiles';
    handing = usingBox(botId, async (id) => {
      const r = await command(id, [
        `if [ -e ${S} ] || [ ! -d ${F} ]; then`,
        `  mkdir -p ${S} && cd /home/user || exit 1`,
        `  for f in * .[!.]* ..?*; do [ -e "$f" ] || [ -L "$f" ] || continue; case "$f" in ${keep}) continue;; esac; mv -- "$f" ${S}/ || exit 1; done`,
        `  mkdir -p /home/user/workspace && mv -T -- ${S} ${F} || exit 1`,
        'fi',
        "sudo -n pkill -f 'camoufox-[b]rowser --serve :0 ' 2>/dev/null; sudo -n pkill -u browser -f '/home/browser/profiles/' 2>/dev/null",
        `if sudo -n test -d ${P}/${shq(botId)} && ! sudo -n test -e ${P}/${ACCOUNT_PROFILE}; then sudo -n mv -T -- ${P}/${shq(botId)} ${P}/${ACCOUNT_PROFILE} || exit 1; fi`,
        'exit 0',
      ].join('\n'), 600);
      if (r.code !== 0) throw new Error(`couldn't make its own Boat PC the account's: ${String(r.stderr || r.error || '').trim().split('\n').pop()?.slice(0, 200) || 'no answer'}`);
    });
    try { await handing; } finally { handing = null; }
    machines[ACCOUNT] = { ...machines[botId] };
    delete machines[botId];
    save();
    if (up.has(botId)) up.set(ACCOUNT, up.get(botId));
    up.delete(botId); usedAt.delete(botId); screens.delete(botId); screens.delete(ACCOUNT); forgetStream(botId); forgetStream(ACCOUNT);
    usedAt.set(ACCOUNT, now());
    await rename(ACCOUNT, machines[ACCOUNT].id);
    return true;
  }
  // Whether the bot has a machine of its own, made before #568 too.
  const has = (botId) => botId !== ACCOUNT && !!machines[botId];
  const isUp = (botId) => up.has(boxOf(botId));
  // The machine the bot works on as the owner sees it: its state, its size, whether the account's bots share it, and a
  // line in the server's words. One not made yet is described at the size it will be made at.
  function info(botId) {
    const box = boxOf(botId);
    const state = up.has(box) ? 'running' : starting.has(box) ? 'starting' : machines[box] ? 'stopped' : 'none';
    const s = SIZES.find((x) => x.id === cleanSize(machines[box]?.type || size()));
    const words = { running: 'on', starting: 'starting', stopped: 'stopped', none: 'not made yet' }[state];
    return { state, size: s.id, shared: box === ACCOUNT, text: `Boat PC · ${s.cpus} CPUs · ${s.memoryGB} GB · ${words}` };
  }
  // ---------- a copy for a replay (#595, ADR 104) ----------
  // A replay's commands go to a fork of the machine the bot works on: boat.dev copies its disk into a new machine and
  // leaves it as it was. The fork's network is cut before its first command, and botdot checks that nothing leaves
  // it; a fork that still reaches out, or takes no command after the cut, is removed and the replay has no computer.
  // Nothing of the Vault ever goes there, and nothing comes back. The forks are kept in boat-replays.json until boat.dev
  // has them deleted, so that one left by a botdot that stopped goes on the next sweep.
  const forksFile = path.join(dataDir, 'boat-replays.json');
  const forks = readJson(forksFile, {}); // fork id -> { dir, at, own? } (own: made with the account's own key)
  const saveForks = () => writeJson(forksFile, forks);
  // Only what is already open stays open: the loopback, and the connections boat.dev's own command channel holds.
  const CUT = ['set -e', 'command -v iptables >/dev/null && command -v ip6tables >/dev/null || { echo "no iptables" >&2; exit 3; }',
    ...['iptables', 'ip6tables'].map((t) => `sudo -n ${t} -I OUTPUT 1 -j DROP && sudo -n ${t} -I OUTPUT 1 -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT && sudo -n ${t} -I OUTPUT 1 -o lo -j ACCEPT`)].join('\n');
  // Exits 0 only when a new connection out fails: then the cut holds.
  const SEALED = 'command -v python3 >/dev/null || exit 2; if python3 -c "import socket; socket.create_connection((\'1.1.1.1\', 443), 5)" 2>/dev/null; then exit 1; fi; exit 0';
  const FORK_TTL = 3600; // boat.dev's own net under a fork botdot lost: it stops by itself
  // A fork of the bot's machine for one replay: { id, dir }, or null when it has none yet to copy or the copy can't be
  // sealed. A machine that is off is forked off: it is not started for this.
  async function fork(botId) {
    const box = boxOf(botId);
    const src = machines[box]?.id;
    if (!src) return null;
    const r = await api(`/sandboxes/${src}/fork`, { method: 'POST', body: { ttlSeconds: FORK_TTL } });
    const id = r?.sandbox?.id || r?.id;
    if (!ID.test(String(id))) throw new Error("boat.dev didn't say which copy it made");
    forks[id] = { dir: dirOn(box, botId), at: new Date(now()).toISOString(), ...(machines[box]?.own ? { own: true } : {}) };
    saveForks();
    try {
      await waitReady(id);
      const cut = await command(id, CUT, 60);
      if (cut.code !== 0) throw new Error(`its network could not be cut: ${(cut.stderr || cut.error || '').trim().slice(-200)}`);
      const sealed = await command(id, SEALED, 30);
      if (sealed.code !== 0) throw new Error(sealed.code === 1 ? 'it still reached the internet' : `it took no command after the cut: ${sealed.error || sealed.code}`);
    } catch (e) {
      await removeFork(id);
      throw e;
    }
    return { id, dir: forks[id].dir };
  }
  const forkDir = (id) => {
    if (!forks[id]) throw new Error('No such copy');
    return `mkdir -p -- ${shq(forks[id].dir)} && cd -- ${shq(forks[id].dir)} || exit 1\n`;
  };
  const forkShell = async (id, { command: cmd, timeoutSeconds = 120 }) => command(id, `${forkDir(id)}${cmd}`, seconds(timeoutSeconds));
  const forkRead = async (id, { path: f }) => command(id, `${forkDir(id)}exec head -c ${FILE_MAX_BYTES} -- ${shq(f)}`, 60);
  const forkWrite = async (id, { path: f, content }) => writeTo(id, forkDir(id), f, content);
  // A fork deleted with its disk; kept on the list when boat.dev can't be asked now. Only a fork of the list: never a
  // machine of the account's or a bot's.
  async function removeFork(id) {
    if (!forks[id]) return false;
    try { await remove(id); } catch (e) { console.error(`[boat] the replay's copy ${id} stays for now: ${e.message}`); return false; }
    delete forks[id];
    saveForks();
    return true;
  }
  // What a botdot that stopped left: every fork on the list goes.
  async function sweepForks() { for (const id of Object.keys(forks)) await removeFork(id); }
  const forksLeft = () => Object.keys(forks);
  // ---------- the account erased (#982) ----------
  // The admin deleted the account: before root's step stops its server for good, every machine it has on boat.dev, the
  // account's, the bots' own and the replays' copies, is deleted with its disk, running or not, so that nothing of it
  // keeps running or costing. From here on no machine is made or started again. Resolves { deleted, failed: [{ id,
  // error }] }; a machine boat.dev didn't delete stays on the list.
  // keepOwn: the machines the account's own key made stay (the account was moved to another machine with its key, ADR 254).
  async function erase({ keepOwn = false } = {}) {
    erasing = true;
    up.clear(); usedAt.clear(); screens.clear(); streams.clear(); streamUp.clear(); retiredUp.clear();
    await Promise.allSettled([...starting.values()]);
    const ids = [...new Set([...Object.values(machines).map((m) => m?.id), ...Object.keys(retired), ...Object.keys(forks)].filter((id) => ID.test(String(id)) && !(keepOwn && keyOfId(id) === ownKey && ownKey)))];
    const failed = [];
    let deleted = 0;
    for (const id of ids) {
      try { await remove(id); } catch (e) { failed.push({ id, error: String(e.message || e).slice(0, 200) }); continue; }
      deleted++;
      for (const [box, m] of Object.entries(machines)) if (m?.id === id) delete machines[box];
      delete retired[id];
      retiredUp.delete(id);
      delete forks[id];
    }
    save();
    saveForks();
    return { deleted, failed };
  }

  // This account's machines that boat.dev can't save (unsaved), for the owner's notice: the admin's key sees every
  // account's. Null when boat.dev gave no answer (logged), so a notice is not taken back for that.
  async function unsavedHere({ log = console.warn } = {}) {
    // Each key sees the machines it made: the machine's and the account's own, asked of one boat.dev account each.
    const mine = (k) => new Set(Object.values(machines).filter((m) => m?.id && !!m.own === (k === ownKey && !!ownKey)).map((m) => m.id));
    const found = [];
    for (const k of new Set([machineKey, ownKey].filter(Boolean))) {
      const own = mine(k);
      if (!own.size) continue;
      try { found.push(...(await failingToSave(k, fetch)).filter((m) => own.has(m.id))); } catch (e) { unsavedFailed(log, e); return null; }
    }
    return found;
  }

  // ---------- the account's own key (ADR 263) ----------
  // The machines the account made with its own key, which it may delete with it: { id, box }, a bot's or the account's,
  // and for one let go of when the machine's key came into use again, `retired: true`.
  const ownMachines = () => [
    ...Object.entries(machines).filter(([, m]) => m?.own && ID.test(String(m.id))).map(([box, m]) => ({ id: m.id, box })),
    ...Object.values(retired).filter((m) => m?.own && ID.test(String(m.id))).map((m) => ({ id: m.id, box: m.box, retired: true })),
  ];
  // The account took its own key away: the machines made with it leave the list, deleted at boat.dev first when
  // deleteThem. A refused key can delete none, and a failure leaves the machine on the list: resolves { deleted, left,
  // failed: [{ id, error }] }, where left is what stays at boat.dev for the account to see there (kept, or refused).
  async function dropOwn({ deleteThem = false } = {}) {
    const mine = ownMachines();
    const failed = [];
    let deleted = 0;
    let left = 0;
    for (const { id, box, retired: wasRetired } of mine) {
      if (deleteThem) {
        try { await remove(id); deleted++; } catch (e) {
          if ([401, 403].includes(e.status)) left++; else { failed.push({ id, error: String(e.message || e).slice(0, 200) }); continue; }
        }
      } else left++;
      if (wasRetired) { delete retired[id]; retiredUp.delete(id); continue; }
      delete machines[box];
      up.delete(box); usedAt.delete(box); screens.delete(box); forgetStream(box);
    }
    save();
    // A copy of a replay of one of them goes too, with it or, when the machines are only let go of, off the list: boat.dev's
    // own net stops it within the hour (FORK_TTL), and with no key left a sweep could never delete it. One it fails to
    // delete counts as the machines do (the key stays, to try again); one the key is refused for is let go of.
    for (const id of Object.keys(forks)) {
      if (!forks[id]?.own) continue;
      if (deleteThem) {
        try { await remove(id); } catch (e) {
          if (![401, 403].includes(e.status)) { failed.push({ id, error: String(e.message || e).slice(0, 200) }); continue; }
        }
      }
      delete forks[id];
    }
    saveForks();
    return { deleted, left, failed };
  }

  return { boxOf, ensure, ensureScreen, desktop, vncScreen, vncStream, request, browserTool, typeSecret, setProxy, startProgram, runShell, lookShell, folderPut, folderShell, folderPack, folderPath, endRun, readFile, writeFile, runWithLogin, runWithSshKey, runWithFile, packFolder, unpackFolder, moveFiles, sourceLayers, copiedFrom, restIdle, forget, handOver, has, isUp, info, unsavedHere, ownMachines, dropOwn,
    fork, forkShell, forkRead, forkWrite, removeFork, sweepForks, forksLeft, erase };
}

module.exports = { create, whyOf, setOwnKey, ownConfigured, machineConfigured, isOwnRefused, CLEAR_MOUNTS, VNC_PORT, VNC_WS_PORT, ACCOUNT, folderOf, DESKTOP_URL_MS, KIT_VERSION, BRIDGE_SHA, machineName, setKey, configured, checkKey, unsaved, sizes, cleanSize, SIZE_IDS, DEFAULT_SIZE, KEY, REST_AFTER_MS };
