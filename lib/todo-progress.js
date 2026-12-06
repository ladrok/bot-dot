// What a to-do item can say of its progress (ADR 286, amending ADR 115): `doing` { by, since } (who works on it, from when;
// open items only), `note` (one plain line, at most 140 characters, with `noteBy`) and `result` { kind, ref } (what came
// out of it: a file of the project's folder, a card of its board or a run, with the run's bot). The project's bots and the Chief write them,
// the owner reads them. Each is somebody's text, cut and kept as plain strings (AGENTS.md rule 6); a result is checked
// against the project before it is kept, and the apps draw all three inert.

const NOTE_MAX = 140;
const REF_MAX = 300;
const KINDS = ['file', 'card', 'run'];

const refused = (message, status = 400, state = 'refused') => Object.assign(new Error(message), { status, state });
const line = (v, max) => (typeof v === 'string' || typeof v === 'number' ? String(v) : '').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

// The note as it is kept: one line of at most NOTE_MAX characters; '' for none.
const note = (v) => line(v, NOTE_MAX);

// { by, since } as it is kept, or null: both are needed, and `since` is a moment.
function doing(v) {
  if (!v || typeof v !== 'object') return null;
  const by = line(v.by, 64);
  const since = typeof v.since === 'string' && Number.isFinite(Date.parse(v.since)) ? v.since : '';
  return by && since ? { by, since } : null;
}

// { kind, ref } as it is kept, or null for any other shape; a run's also says its bot (`bot`, the bot that made the run, so an app
// opens that bot's chat). What the ref points at, and whose the run is, is checked by `check`.
function result(v) {
  if (!v || typeof v !== 'object' || !KINDS.includes(v.kind)) return null;
  const ref = line(v.ref, REF_MAX);
  if (!ref) return null;
  const bot = v.kind === 'run' ? line(v.bot, 64) : '';
  return { kind: v.kind, ref, ...(bot ? { bot } : {}) };
}

// A file's path from the project's folder, or null for one that is not inside it: the path as given, or an absolute path
// under `folder` (made relative); never a "..", a "." or an empty part, a backslash or a control character.
function fileRef(ref, folder = '') {
  let r = typeof ref === 'string' ? ref : '';
  if (!r || r.length > REF_MAX || /[\u0000-\u001f\u007f\\]/.test(r)) return null;
  if (folder && r.startsWith(`${folder.replace(/\/+$/, '')}/`)) r = r.slice(folder.replace(/\/+$/, '').length + 1);
  if (r.startsWith('/')) return null;
  return r.split('/').some((p) => !p || p === '.' || p === '..') ? null : r;
}

const isBot = (by) => by !== 'you' && by !== 'chief';

// The result `raw` checked against the project, as it is kept: { kind, ref }, or a refusal that says why (400).
//   folder: the project's folder; cards(): its cards; run(id): a run's record or null; members: the bots of its teams.
//   by: who writes it ('you', 'chief' or a bot's id). A bot names only a run of its own; the owner and the Chief any run
//   of the project's bots.
function check(raw, { by = 'you', folder = '', cards = () => [], run = () => null, members = [] } = {}) {
  const r = result(raw);
  if (!r) throw refused('result is { kind: "file", ref: a path in the project folder }, { kind: "card", ref: a card id of the board } or { kind: "run", ref: a run id }.');
  if (r.kind === 'file') {
    const rel = fileRef(raw.ref, folder); // the ref as it was sent: a control character is a refusal, not a space
    if (!rel) throw refused('A file result must lie inside the project folder: give its path from the folder, without "..".');
    return { kind: 'file', ref: rel };
  }
  if (r.kind === 'card') {
    if (!cards().some((c) => c.id === r.ref)) throw refused("That card is not on this project's board (list_project_cards has its cards).");
    return r;
  }
  const m = run(r.ref);
  if (!m) throw refused('There is no such run.');
  if (isBot(by) ? m.botId !== by : !members.includes(m.botId)) throw refused(isBot(by) ? 'A run is a result only when it is one of yours.' : "That run is not one of this project's bots'.");
  return { kind: 'run', ref: r.ref, bot: m.botId }; // the run's own bot, whatever the writer sent
}

module.exports = { NOTE_MAX, KINDS, note, doing, result, fileRef, check };
