// @ts-check
// The account's computer on an own PC (ADR 330, ADR 331, #2123): the third place behind the computer facade
// (lib/computer-screens.js), with the names of the calls of lib/computers.js and lib/boat.js, answered through the
// connector's calls (lib/own-pc.js): a bot's commands run as `box` in /workspace/<bot id> through botdot-run, with input
// on stdin, a time limit and the run's id; its files are read, written, uploaded and brought out; a Vault secret reaches
// one command through its environment or a file made for it alone, never through a command line.
//
// There is no fallback. When the PC is away, or its connector too old, every call here says so and nothing runs on
// another computer: a secret is never sent, because a call to a PC that is away is refused before it is made
// (lib/own-pc.js send). Its screens and browsers (#2124, ADR 332) are lib/own-pc-screens.js, on the setup of
// lib/own-pc-kit.js; the owner's viewer of them is the next ticket's (#2125).
//
// What a call answers is what lib/computers.js answers: { code, stdout, stderr, timedOut, error? }, with `error` and a
// null `code` when nothing ran, so the routes that tell a bot what happened read it as they do for the account's computer.
const crypto = require('node:crypto');
const path = require('node:path');
const S = require('./computer-scripts');
const workspaceGit = require('./workspace-git');
const ownPcKit = require('./own-pc-kit');
const ownPcScreens = require('./own-pc-screens');
const { tr } = require('./i18n');

const USER = 'box';
const HOME = '/home/box';
const BOT_ID = /^[a-z0-9][a-z0-9_-]{0,79}$/;
const RUN_MAX_SECONDS = 600;
const runSeconds = (timeoutSeconds) => Math.min(Math.max(Math.round(Number(timeoutSeconds) || 120), 1), RUN_MAX_SECONDS);
// A piece of a file that goes in one call: base64 of it stays well under what one message holds.
const PIECE = 6 * 1024 * 1024;
// What a file of botdot's own may be before it is staged on the PC and read from there instead of from stdin.
const STDIN_MAX = 6 * 1024 * 1024;
// A tar of a folder, as lib/computers.js packFolder takes at most.
const PACK_MAX_BYTES = S.PACK_MAX_BYTES;
// What bringOut may read in one go from the PC: a file of 25 MB in base64 and its first line.
const BRING_MAX = 36 * 1024 * 1024;
// The most of a copy's tar that one read hands out (lib/computer-move.js PIECES).
const MOVE_PIECE = 3 * 1024 * 1024;

// The PC never has botdot's own time zone: the bots' commands are told it, as on the account's computer.
function timeZone() {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  return /^[A-Za-z0-9_+\-/]+$/.test(tz) ? tz : 'UTC';
}

// The box user and the folders the bots work in, made once per connection if the PC has none yet (the setup of the
// next ticket makes them too, and finds them there). As root, idempotent, and nothing it does is undone by a bot.
const PREPARE = [
  'set -e',
  `id -u ${USER} >/dev/null 2>&1 || useradd --create-home --shell /bin/bash ${USER}`,
  `mkdir -p /workspace ${HOME}`,
  `[ "$(stat -c %U /workspace)" = ${USER} ] || chown ${USER}: /workspace`,
  `[ "$(stat -c %U ${HOME})" = ${USER} ] || chown ${USER}: ${HOME}`,
  `if ! sudo -n -u ${USER} sudo -n true >/dev/null 2>&1; then`,
  `  t=$(mktemp); printf '%s\\n' '${USER} ALL=(ALL) NOPASSWD:ALL' > "$t"; chmod 440 "$t"`,
  '  visudo -cf "$t" >/dev/null && mv -f "$t" /etc/sudoers.d/90-botdot-box || { rm -f "$t"; exit 1; }',
  'fi',
].join('\n');

/**
 * `screens`: the bots' screen numbers (lib/computer-screens.js create), shared with the account's computer so a bot keeps its
 * number. `kitEarly`: put the screen kit on the PC as it connects, in the background (botdot's own: the tests leave it);
 * what makes it start there is `changed`, which botdot's own wiring (lib/bots.js) gives lib/own-pc.js as its `onChange`.
 * `inUse`: whether the PC is in use, the account's place being the own PC or a bot working there (lib/bots.js ownInUse);
 * `changed` sets a PC up only while it is, so a PC that is linked and unused gets nothing (no user `box` with sudo, no kit).
 * @param {{ pc: ReturnType<typeof import('./own-pc').create>, nameOf?: (botId: string) => string | null | undefined, now?: () => number,
 *   screens?: { of: (botId: string) => number, has: (botId: string) => boolean, held?: () => { bot: string, screen: number }[], release?: (screen: number) => void, owed?: () => { bot: string, screen: number }[], owe?: (botId: string, screen: number) => void, paid?: (screen: number) => void }, kit?: ReturnType<typeof ownPcKit.create>, kitEarly?: boolean, inUse?: () => boolean, sleep?: (ms: number) => Promise<void> }} opts
 */
function create({ pc, nameOf = () => null, now = Date.now, screens = null, sleep = undefined, kit = ownPcKit.create({ pc, now, ...(sleep ? { sleep } : {}) }), kitEarly = false, inUse = () => true }) {
  // A bot's number for its screen: the account's, or, with none given, one of this module's own.
  const own = new Map();
  const numbers = screens || { of: (id) => { if (!own.has(id)) own.set(id, own.size + 1); return own.get(id); }, has: (id) => own.has(id) };
  // The words a bot is told when the PC can't be reached: never a promise that it ran somewhere else.
  const sinceAt = () => {
    const st = pc.status();
    if (!st.awaySince) return '';
    const d = new Date(st.awaySince);
    return Number.isNaN(d.getTime()) ? '' : `${d.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
  };
  const sinceWords = () => (sinceAt() ? ` since ${sinceAt()}` : '');
  const AWAY = () => `Your own PC is away${sinceWords()}. Nothing ran, and nothing runs on another computer instead: try again when it is back.`;
  // What the owner's Files and a job's folder say when the PC is away (ADR 334): never another computer's files in its place.
  // The owner reads it, so it is said in the reader's language, the time filled in (not built into the sentence).
  const awayFiles = (lang = 'en') => {
    const since = sinceAt();
    return since
      ? tr(lang, "Your own PC is away since {since}. Its files can't be shown now, and nothing is shown from this machine instead.", { since })
      : tr(lang, "Your own PC is away. Its files can't be shown now, and nothing is shown from this machine instead.");
  };
  /** @param {any} e */
  function said(e) {
    if (e?.code === 'away') return AWAY();
    if (e?.code === 'not-linked') return 'No own PC is linked: the owner adds it in Settings → Computer.';
    return String(e?.message || 'your own PC did not answer');
  }
  const none = (error) => ({ code: null, stdout: '', stderr: '', timedOut: false, error });

  const seat = (botId) => {
    if (typeof botId !== 'string' || !BOT_ID.test(botId)) throw new Error('No such bot');
    return { bot: botId, workdir: `/workspace/${botId}`, name: nameOf(botId) || undefined };
  };
  // The path a bot named, as its folder sees it: relative ones start in its folder, as `cd "$1"; head -- "$2"` does.
  const resolve = (s, file) => path.posix.resolve(s.workdir, String(file));
  const gitEnv = (s) => ({ GIT_CONFIG_SYSTEM: workspaceGit.computerIdentityFile(s.bot), BOTDOT_GIT: workspaceGit.identityConfig(s.bot, s.name).trimEnd() });

  // ---------- the machine: ready once per connection ----------

  let prepared = null; // { since, promise }
  /** Whether the PC is there and set up for the bots: its connection's since, ready. Throws away or not linked. */
  async function ready() {
    const st = pc.status();
    if (!st.linked) throw Object.assign(new Error('No own PC is linked.'), { code: 'not-linked' });
    if (!st.connected) throw Object.assign(new Error(AWAY()), { code: 'away' });
    if (prepared?.since !== st.since) {
      const mine = { since: st.since, promise: null };
      mine.promise = pc.run({ argv: ['sh', '-c', PREPARE], cwd: '/', timeoutMs: 120_000 }).then((r) => {
        if (r.exit !== 0) throw Object.assign(new Error(`The bots' user and folders couldn't be made on your own PC: ${(r.stderr || r.stdout).trim().slice(-300) || `exit ${r.exit}`}`), { code: 'failed' });
      });
      prepared = mine;
      mine.promise.then(() => { if (kitEarly) kit.early(); }, () => { if (prepared === mine) prepared = null; });
    }
    return prepared.promise;
  }

  // The PC's connection has changed (lib/own-pc.js onChange): a connection not yet seen starts the setup at once, in the
  // background, with no bot's tool asking, so Settings says "setting up" as the PC links and the first screen tool finds
  // the kit there or on its way. A reconnection is new too: the PC may have changed while it was away, so it is looked at
  // again (and put right only if it differs). Only while the PC is in use (`inUse`): one that is linked and left unused is
  // given nothing, and the owner's switch of the place to it calls this again (lib/bots.js), which starts it then. Nothing
  // here throws: a failure is said to the first tool that needs the PC.
  let welcomed = null;
  let settledSince = null;
  function changed() {
    const st = pc.status();
    if (!st.connected) return;
    // The ends and rests the PC owes (a deleted bot's screen, a rest or a move while it was away) run as it connects, whether or
    // not it is in use: ending needs no setup, and a screen left there keeps a bridge signed into a bot's proxy.
    if (st.since !== settledSince) { settledSince = st.since; screen.settleHeld().catch(() => {}); }
    if (st.since === welcomed || !inUse()) return;
    welcomed = st.since;
    ready().catch(() => {});
  }

  // ---------- one command ----------

  const wrapped = (s, command, { run, keep = false } = {}) => ['/usr/bin/python3', '-I', '-c', S.REAPER, 'botdot-run',
    ...(keep ? ['--keep'] : []), ...(run ? ['--run', String(run)] : []), '--', 'sh', '-c', S.IN_OWN_FOLDER, 'sh', s.workdir, command];

  // The call-1 answer as lib/computers.js gives one: a command that ran out of its time ends with 124, as `timeout` does.
  function shaped(r, { ceiling, raw = false } = {}) {
    const out = { code: r.timedOut ? 124 : r.exit, stdout: r.stdout, stderr: r.stderr, timedOut: !!r.timedOut, ...(raw ? { bytes: r.bytes.stdout } : {}) };
    if (r.truncated) out.error = `the output was cut off at ${Math.round((ceiling || 2 * 1024 * 1024) / 1024 / 1024)} MB`;
    return out;
  }
  /** Runs `argv` on the PC, as `user` (box unless it says otherwise), and shapes the answer. Never throws. */
  async function exec(argv, { seconds, env = {}, input, user = USER, run, maxOutput, raw = false } = {}) {
    try {
      await ready();
      const r = await pc.run({ argv, ...(user ? { user } : {}), cwd: '/', env: { HOME: user === USER ? HOME : '/root', TZ: timeZone(), ...env }, ...(input !== undefined ? { stdin: input } : {}), timeoutMs: seconds * 1000, ...(run ? { run } : {}), ...(maxOutput ? { maxOutput } : {}) });
      return shaped(r, { ceiling: maxOutput, raw });
    } catch (e) {
      return none(said(e));
    }
  }
  /** One of the bot's commands: in its folder, as box, through botdot-run, with its git identity and `env`. */
  const asBot = (s, command, seconds, env = {}, run) => exec(wrapped(s, command, { run }), { seconds, env: { ...gitEnv(s), ...env }, run });
  /** A fixed script as box (a file read or written, a list, a pack): no botdot-run, it starts nothing that could stay. */
  const script = (text, args, seconds, opts = {}) => exec(['sh', '-c', text, 'sh', ...args], { seconds, ...opts });

  // ---------- the bot's commands ----------

  function runShell(botId, { command, timeoutSeconds = 120, run, proxied = false }) {
    const s = seat(botId);
    const seconds = runSeconds(timeoutSeconds);
    if (!proxied) return asBot(s, command, seconds, {}, run);
    // The bot's proxy goes through the forwarder of its bridge on the PC's loopback (ADR 171, #2124): the command takes its
    // variables. applyProxy handed it the proxy as the run started, but a PC that reconnected or a bridge that rested since has
    // no forwarder, so the proxy is on the bridge of this connection first, or the command does not run, and never without it.
    return screen.ensureProxy(botId).then((r) => (r.ok ? asBot(s, command, seconds, screen.proxyEnv(botId), run) : none(r.error || "the bot's proxy couldn't be handed to your own PC")));
  }
  // A saved login in BOTDOT_USERNAME and BOTDOT_PASSWORD (or each one's own with `env`), in the command's environment alone.
  function runWithLogin(botId, { command, username = '', password = '', env, timeoutSeconds = 120, run }) {
    const vars = env || { BOTDOT_USERNAME: String(username), BOTDOT_PASSWORD: String(password) };
    return asBot(seat(botId), command, runSeconds(timeoutSeconds), vars, run);
  }

  // ---------- the bot's files ----------

  async function readFile(botId, { path: file }) {
    const s = seat(botId);
    try {
      await ready();
      const r = await pc.get({ path: resolve(s, file), length: S.FILE_MAX_BYTES, user: USER });
      return r.ok ? { code: 0, stdout: r.bytes.toString('utf8'), stderr: '', timedOut: false } : { code: 1, stdout: '', stderr: r.why, timedOut: false };
    } catch (e) { return none(said(e)); }
  }
  // A file whole or not at all, in pieces of one call each; `mode` of an existing file stays when none is given.
  async function putPieces(file, size, chunks, { mode, user = USER } = {}) {
    const upload = crypto.randomBytes(8).toString('hex');
    let offset = 0;
    let last = { ok: true, done: size === 0 };
    if (size === 0) return pc.put({ path: file, size, offset: 0, data: Buffer.alloc(0), upload, mode, user });
    for await (const chunk of chunks) {
      for (let at = 0; at < chunk.length; at += PIECE) {
        const piece = chunk.subarray(at, at + PIECE);
        last = await pc.put({ path: file, size, offset, data: piece, upload, mode, user });
        if (!last.ok) return last;
        offset += piece.length;
      }
    }
    if (offset !== size) return { ok: false, why: `its ${offset} bytes are not the ${size} it said` };
    return last;
  }
  const filed = (r) => (r.ok ? { code: 0, stdout: '', stderr: '', timedOut: false } : { code: 1, stdout: '', stderr: r.why, timedOut: false });
  async function writeFile(botId, { path: file, content }) {
    const s = seat(botId);
    try {
      await ready();
      const data = Buffer.from(String(content ?? ''), 'utf8');
      return filed(await putPieces(resolve(s, file), data.length, [data]));
    } catch (e) { return none(said(e)); }
  }
  function listUploads(botId) {
    const s = seat(botId);
    return script(S.LIST_UPLOADS, [s.workdir], 30);
  }
  // A file of the bot's workspace on botdot, into uploads/ of its folder here under its saved name: whole or not at all.
  async function putUpload(botId, { name, data, source, size }) {
    const s = seat(botId);
    if (typeof name !== 'string' || !name || name.includes('/') || name.includes('\0') || name === '.' || name === '..') return none('that is no name of a file');
    try {
      await ready();
      const file = `${s.workdir}/uploads/${name}`;
      if (source) return filed(await putPieces(file, size, source, { mode: '644' }));
      const bytes = Buffer.from(data ?? '');
      return filed(await putPieces(file, bytes.length, [bytes], { mode: '644' }));
    } catch (e) { return none(said(e)); }
  }
  // botdot's own script, its output a whole file in base64 (up to 25 MB): its output goes to a file of box's on the PC
  // and is read from there in pieces, then the file is removed, so no message holds more than a piece.
  async function bringOut(botId, { script: text }) {
    seat(botId);
    const f = `/tmp/botdot-bring-${crypto.randomBytes(8).toString('hex')}`;
    const ran = await exec(['sh', '-c', 'sh -c "$1" > "$2"', 'sh', text, f], { seconds: 120 });
    try {
      if (ran.code == null) return ran;
      if (ran.code !== 0) return { ...ran, stdout: '' };
      let got = Buffer.alloc(0);
      for (;;) {
        const r = await pc.get({ path: f, offset: got.length, length: PIECE, user: USER });
        if (!r.ok) return none(r.why);
        got = Buffer.concat([got, r.bytes]);
        if (got.length >= r.size || !r.bytes.length || got.length > BRING_MAX) break;
      }
      return { code: 0, stdout: got.toString('utf8'), stderr: ran.stderr, timedOut: false };
    } catch (e) { return none(said(e)); } finally {
      await exec(['rm', '-f', '--', f], { seconds: 30 });
    }
  }
  // The owner's file, or botdot's script with bytes for its stdin (a project's file written, Files' upload), as box.
  async function putFile(botId, { script: text, data }) {
    seat(botId);
    const bytes = Buffer.from(data ?? '');
    if (bytes.length <= STDIN_MAX) return exec(['sh', '-c', text], { seconds: 120, input: bytes });
    // Too much for one message: staged in a file of box's and read from it.
    const f = `/tmp/.botdot-stage-${crypto.randomBytes(8).toString('hex')}`;
    try {
      await ready();
      const staged = await putPieces(f, bytes.length, [bytes], { mode: '600' });
      if (!staged.ok) return filed(staged);
      return await exec(['sh', '-c', 'sh -c "$2" < "$1"', 'sh', f, text], { seconds: 120 });
    } catch (e) { return none(said(e)); } finally {
      await exec(['rm', '-f', '--', f], { seconds: 30 });
    }
  }
  // publish_interactive_page: a folder of the bot's as a tar of plain files, at most 8 MB. Resolves { code, tar (base64),
  // stderr, error } as lib/computers.js packFolder does.
  async function packFolder(botId, { path: dir }) {
    const s = seat(botId);
    const r = await script(S.PACK, [s.workdir, dir], 120, { maxOutput: PACK_MAX_BYTES + 1, raw: true });
    if (r.code == null) return { code: null, tar: '', stderr: '', error: r.error };
    if (r.bytes.length > PACK_MAX_BYTES || r.error) return { code: null, tar: '', stderr: '', error: 'the folder is too large for a page (over 5 MB)' };
    return { code: r.code, tar: r.bytes.toString('base64'), stderr: r.stderr.trim().slice(-500) };
  }
  function unpackFolder(botId, { path: dir, tar }) {
    const s = seat(botId);
    return script(S.UNPACK, [s.workdir, dir], 60, { input: Buffer.from(tar, 'base64') });
  }

  // ---------- a saved secret for one command ----------

  // One command with SSH_AUTH_SOCK set to an ssh-agent that holds one key (lib/computers.js runWithSshKey): the key is on
  // the stdin of the one call that loads it, and in no argument, no environment and no file.
  async function withSshAgent(privateKey, seconds, work) {
    try { await ready(); } catch (e) { return none(said(e)); }
    const started = await exec(['sh', '-c', S.START_AGENT, 'sh', String(seconds + 60)], { seconds: 30 });
    const agent = started.code === 0 ? String(started.stdout).trim().match(S.AGENT_LINE) : null;
    if (!agent) return started.code == null ? started : none("couldn't start an ssh-agent on your own PC (does it have openssh-client?)");
    const [, dir, pid] = agent;
    try {
      const loaded = await exec(['/usr/bin/python3', '-I', '-c', S.SSH_ADD, `${dir}/agent`, pid, String(seconds + 60), USER], { seconds: 60, user: null, input: privateKey, env: { HOME: '/root' } });
      let said_ = null;
      try { said_ = JSON.parse(String(loaded.stdout).trim().split('\n').pop()); } catch { /* not JSON */ }
      if (said_?.ok !== true) return none(typeof said_?.error === 'string' ? said_.error : loaded.error || 'the SSH key could not be loaded');
      return await work(`${dir}/agent`);
    } finally {
      await exec(['sh', '-c', S.STOP_AGENT, 'sh', pid, dir], { seconds: 30 });
    }
  }
  function runWithSshKey(botId, { command, privateKey = '', timeoutSeconds = 120, run }) {
    const s = seat(botId);
    const seconds = runSeconds(timeoutSeconds);
    return withSshAgent(privateKey, seconds, (sock) => asBot(s, command, seconds, { SSH_AUTH_SOCK: sock }, run));
  }
  // One command with a file of the Vault at BOTDOT_FILE, in a folder of box's alone made for it and removed after.
  async function runWithFile(botId, { command, fileName, content = '', timeoutSeconds = 120, run }) {
    const s = seat(botId);
    const name = require('./vault-files').FILE_NAME.test(String(fileName)) ? String(fileName) : 'file';
    const made = await exec(['sh', '-c', S.START_FILE, 'sh', name], { seconds: 30, input: Buffer.from(String(content), 'base64') });
    if (made.code == null) return made;
    const dir = made.code === 0 ? String(made.stdout).trim().match(S.FILE_DIR)?.[1] : null;
    if (!dir) return none("couldn't put the file on your own PC");
    try {
      return await asBot(s, command, runSeconds(timeoutSeconds), { BOTDOT_FILE: `${dir}/${name}` }, run);
    } finally {
      await exec(['rm', '-rf', '--', dir], { seconds: 30 });
    }
  }
  // place_secret_file: a secret written to a file for good, as root, or on a server over SSH from the PC with a saved key.
  function placeFile(botId, { path: file, mode = '600', owner = '', content = '', host, privateKey, timeoutSeconds = 120 }) {
    const s = seat(botId);
    const seconds = runSeconds(timeoutSeconds);
    if (!host) return exec(['sh', '-c', S.PLACE, 'sh', file, mode, owner, 'plain'], { seconds, user: null, input: Buffer.from(String(content), 'base64'), env: { HOME: '/root' } });
    const remote = `sh -c ${S.shq(S.PLACE)} sh ${S.shq(file)} ${S.shq(mode)} ${S.shq(owner)} base64`;
    return withSshAgent(privateKey, seconds, (sock) => asBot(s, `printf '%s' "$BOTDOT_CONTENT" | ${S.SSH} ${S.shq(host)} ${S.shq(remote)}`, seconds, { SSH_AUTH_SOCK: sock, BOTDOT_CONTENT: String(content) }));
  }
  function removePlacedFile(botId, { path: file, host, privateKey }) {
    const s = seat(botId);
    if (!host) return exec(['rm', '-f', '--', file], { seconds: 60, user: null, env: { HOME: '/root' } });
    return withSshAgent(privateKey, 60, (sock) => asBot(s, `${S.SSH} ${S.shq(host)} ${S.shq(`rm -f -- ${S.shq(file)}`)}`, 60, { SSH_AUTH_SOCK: sock }));
  }

  // ---------- a copy of the bot's folder (ADR 091, ADR 333) ----------

  // One step of lib/computer-move.js on the bot's folder, as box through call 1: botdot's own fixed scripts (the account's
  // computer runs the same text, lib/computer-scripts.js), the tar in /tmp, a piece within what one message holds. Resolves
  // { code, size?, data? (base64), stderr, error } as lib/computers.js moveFiles does; `error` and a null code when nothing
  // ran (an away PC), which the copy says and keeps as "Try again". Files only: a bot has no browser profile on the PC yet.
  async function moveFiles(botId, { op, part = 'files', offset = 0, length = 0, data = '' }) {
    const s = seat(botId);
    const text = S.MOVE_SCRIPTS[op];
    if (!text || part !== 'files') throw new Error('No such step of a copy');
    const at = Math.max(0, Math.floor(offset));
    const take = Math.min(Math.max(0, Math.floor(length)), MOVE_PIECE);
    const r = await script(text, [s.workdir, `/tmp/botdot-move-${s.bot}.tgz`, String(at), String(take), s.bot], op === 'pack' || op === 'unpack' ? 1800 : 120, {
      ...(op === 'write' ? { input: Buffer.from(String(data), 'base64') } : {}),
      // A piece of the tar in base64 is a third longer than it.
      ...(op === 'read' ? { maxOutput: Math.ceil(take * 4 / 3) + 1024 } : {}),
    });
    if (r.code !== 0 || r.error) return { code: r.code || null, stderr: String(r.stderr).trim().slice(-500), error: r.error || null };
    if (op === 'pack') return { code: 0, size: Number(String(r.stdout).trim()) || 0 };
    if (op === 'read') return { code: 0, data: String(r.stdout).trim() };
    return { code: 0 };
  }

  // ---------- the run's end, the machine, the screens ----------

  // The end of a run ends its commands with all they started (ADR 131): call 3. A PC that is away has nobody to end:
  // what ran there ends by its own time limit.
  async function endRun(botId, run) {
    try { await pc.endRun(run); } catch (e) { if (e?.code !== 'away' && e?.code !== 'not-linked') console.warn(`[own-pc] couldn't end a run: ${e.message}`); }
  }
  // The screens (#2124): each bot's own, started by its first screen tool, on the kit that the PC's connection puts there.
  const screen = ownPcScreens.create({
    pc, kit, ready, exec, said,
    seatOf: (botId) => { const bot = seat(botId).bot; const name = nameOf(bot); return { bot, screen: numbers.of(bot), ...(name ? { name } : {}) }; },
    hasScreen: (botId) => numbers.has(botId),
    ...(numbers.held ? { held: numbers.held, release: numbers.release } : {}),
    ...(numbers.owed ? { owed: numbers.owed, owe: numbers.owe, paid: numbers.paid } : {}),
    gitEnv: (s) => gitEnv({ bot: s.bot, name: s.name }), timeZone, home: HOME, inFolder: S.IN_OWN_FOLDER, ...(sleep ? { sleep } : {}), now,
  });
  // The PC there and set up for commands and files, which need no screen and no kit: this checks and says so.
  async function ensureMachine() {
    await ready();
    return 'own-pc';
  }
  const inspect = async () => ({ state: pc.connected() ? 'running' : pc.status().linked ? 'stopped' : 'none' });
  const logs = async () => ({ state: pc.connected() ? 'running' : 'stopped', container: 'An own PC keeps no log for botdot.', desktop: '' });
  const NO_VIEWER = "Watching the screen of your own PC isn't there yet: it comes with a later update.";

  return {
    PREPARE, ready, changed, ensure: ensureMachine, ensureMachine, ensureScreen: screen.ensure, inspect, logs, endRun, said, AWAY, awayFiles, kit,
    runShell, runWithLogin, runWithSshKey, runWithFile, placeFile, removePlacedFile,
    readFile, writeFile, bringOut, listUploads, putUpload, putFile, packFolder, unpackFolder, moveFiles,
    request: screen.request, typeSecret: screen.typeSecret, browserTool: screen.browserTool, startProgram: screen.startProgram,
    setProxy: screen.setProxy, screenState: screen.screenState, restScreen: screen.restScreen, freeScreen: screen.freeScreen, settleHeld: screen.settleHeld,
    screenPipe: () => { throw new Error(NO_VIEWER); },
    restIdle: async () => [], forget: async (botId) => screen.forget(botId),
    NO_VIEWER,
  };
}

module.exports = { create, PREPARE, USER, HOME };
