// A job that starts when a new file arrives in a folder of the account's computer (ADR 310): how its folder is read there,
// and what the job's line says when it cannot be. The comparison with the list kept is lib/file-trigger.js's, the same
// as for a bot's files on this server; lib/bots.js (computerFileTick) reads and starts the runs.
const { matches } = require('./file-names');
const { MAX_FILES } = require('./file-trigger');
const { tr } = require('./i18n');

const SCAN_MAX = 5000; // names read from the folder before the job's names are applied; of those MAX_FILES are kept, in name order
const READ_SECONDS = 20; // one read of one folder; the computer's own limit
const GUARD_MS = (READ_SECONDS + 5) * 1000; // and botdot's own, should the call itself never answer

const shq = (s) => `'${String(s).replace(/'/g, "'\\''")}'`;

// The script that lists one folder of the bot's folder on the computer, run as the bot (`root`: where its folder is
// there, `.` for the machine on boat.dev, where a command starts in it). Every folder on the way must be a folder and
// no link (a link out of the bot's folder is never followed). Prints one word, or "ok" and then the plain files: no
// folder, no link, no hidden name, each "<size>/<mtime>/<inode>/<name>" ended by a NUL, by name, and the record `end` when
// find went through.
function scanScript(root, folder) {
  return [
    `r=$(realpath -e -- ${shq(root)} 2>/dev/null) || { echo gone; exit 0; }`,
    't="$r"',
    `q=${shq(folder)}`,
    'set -f; IFS=/',
    'for p in $q; do t="$t/$p"; [ -L "$t" ] && { echo link; exit 0; }; [ -e "$t" ] || { echo gone; exit 0; }; [ -d "$t" ] || { echo not-folder; exit 0; }; done',
    'unset IFS; set +f',
    'echo ok',
    // The last record, `end`, is printed only when find itself succeeded: a find that failed (a folder the bot's user cannot
    // read) must not read as an empty folder, whose list would then be forgotten. It has no `/`, so it sorts first and is no file's.
    `{ find "$t" -mindepth 1 -maxdepth 1 -type f ! -name '.*' -printf '%s/%T@/%i/%f\\0' && printf 'end\\0'; } | LC_ALL=C sort -z -t / -k 4 | head -z -n ${SCAN_MAX}`,
  ].join('\n');
}

// What the script answered: { files: [{ name, size, mtimeMs, ino }] } of the names the job counts, or { why } with
// 'missing' (no such folder there) or 'failed' (a link on the way, a listing that did not finish, or an answer that is none).
function parseScan(stdout, names) {
  const s = String(stdout || '');
  const nl = s.indexOf('\n');
  const first = (nl < 0 ? s : s.slice(0, nl)).trim();
  if (first === 'gone' || first === 'not-folder') return { why: 'missing' };
  if (first !== 'ok') return { why: 'failed' };
  const files = [];
  const records = s.slice(nl + 1).split('\0');
  if (!records.includes('end')) return { why: 'failed' }; // find did not finish
  for (const line of records) {
    const m = line.match(/^(\d+)\/([\d.]+)\/(\d+)\/([^/]+)$/);
    if (!m) continue;
    const name = m[4];
    if (/[\u0000-\u001f\u007f]/.test(name) || !matches(name, names)) continue;
    files.push({ name, size: Number(m[1]), mtimeMs: Math.round(Number(m[2]) * 1000), ino: Number(m[3]) });
    if (files.length >= MAX_FILES) break;
  }
  return { files };
}

// How the bot's computer is reached for a read (ADR 310): `on()` asks whether it runs (never starts it: for this
// machine's computer the Files tile's own check, for a machine on boat.dev whether botdot has it up, for the own PC whether it is
// connected: `away` is then set, and a job's line says the PC is away, not that "the computer is off"), `shell` is the
// command that reads it and `root` where the bot's folder is there. On boat.dev the read is `lookShell`, which counts as
// no use of the machine: a read once a minute through runShell would keep it from resting. `computers` is lib/bots.js's
// facade, `boat` its boat.dev machines.
function reach(bot, { computers, boat, ownPc, computerRoot }) {
  if (bot.computer === 'boat') return { on: async () => boat.isUp(bot.id), shell: (id, o) => boat.lookShell(id, o), root: '.' };
  if (bot.computer === 'linux') return { on: async () => (await computers.inspect(bot.id).catch(() => ({ state: 'none' }))).state === 'running', shell: (id, o) => computers.runShell(id, o), root: computerRoot(bot.id) };
  // The owner's own PC (ADR 333): read while its connector is connected, through the connector's call 1 as the bot's other
  // commands; when it is away the job's line says so (`away`), and nothing is read from this machine instead.
  if (bot.computer === 'own') return { on: async () => !!ownPc?.connected?.(), away: true, shell: (id, o) => computers.runShell(id, o), root: computerRoot(bot.id) };
  return { on: async () => false, shell: null, root: null };
}

// One read of a job's folder on the bot's computer through `shell` (a command of the bot's, as lib/bots.js hands it: on
// this machine computers.runShell, on boat.dev boat.lookShell, which counts as no use of the machine): { files } or { why }. It waits for no more than `guardMs`.
async function readFolder(shell, bot, job, root, guardMs = GUARD_MS) {
  let guard;
  try {
    const r = await Promise.race([
      shell(bot.id, { command: scanScript(root, job.folder), timeoutSeconds: READ_SECONDS }),
      new Promise((resolve) => { guard = setTimeout(() => resolve(null), guardMs); }),
    ]);
    if (r?.off) return { why: 'off' }; // the machine rested between the check and the read
    if (!r || r.code !== 0 || r.timedOut) return { why: 'failed' };
    return parseScan(r.stdout, job.names);
  } catch { return { why: 'failed' }; } finally { clearTimeout(guard); }
}

// The words of the job's line when its folder cannot be read now, in the reader's language ('' when it can).
function whyWords(why, lang = 'en') {
  if (why === 'off') return tr(lang, 'the computer is off');
  if (why === 'away') return tr(lang, 'your own PC is away');
  if (why === 'missing') return tr(lang, 'the folder is not on the computer');
  if (why === 'failed') return tr(lang, 'the folder could not be read on the computer');
  return '';
}

// The job's words with why its folder is not read, as its line shows them: "When a file arrives in Downloads/ on the
// computer (the computer is off)".
const lineWith = (when, why, lang = 'en') => (why ? tr(lang, '{when} ({why})', { when, why: whyWords(why, lang) }) : when);

module.exports = { reach, lineWith, SCAN_MAX, READ_SECONDS, scanScript, parseScan, readFolder, whyWords };
