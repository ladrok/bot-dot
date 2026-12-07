// The project's To-do (#692): the rules of what each filter shows. This file draws nothing (company-home.js does).
//   - All: every open item, You: the owner's open items, Bots: the bots' open items, Done: the done ones, newest first.
//   - Open items by their due day, the earliest first, those without one after them in the order they were added.
//   - A due day is today, tomorrow, late (before today) or later.
//   - A row's one chip (#1887): its due day, late in words, repeating items too; "Working" or "Sent" only when its bot was
//     started from this item today; and who added, edited and ticked it. With `todo-progress` (#1890, ADR 286) "Working" is
//     what a bot or the Chief recorded on the item (`doing`), its note is a line under it and its result a tap target.
//   - An item ticked a moment ago stays in the open filters while its "Done · Undo" line stands (#1882: `keep`).
// And what editing an item sends (#1882): only the fields that differ, never `by` (the server takes it from who is
// signed in), the quick picks of its date chip, and when the page says that a bot starts on it (ADR 190).
// Android's ProjectTodo (android/shared, ProjectPlanner.kt) has the same rules.
// A plain <script>, as window.CompanyTodo; the tests load it with require.

(function (root) {

const FILTERS = ['all', 'you', 'bots', 'done'];
// The Done filter shows this many.
const DONE = 30;

// Today on this device's calendar: "2026-10-29".
function today(at = new Date()) {
  return `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(at.getDate()).padStart(2, '0')}`;
}

// keep: the ids of items ticked a moment ago, which the open filters still show (they are done, and are drawn so).
function shown(todos, filter, keep = new Set()) {
  const all = Array.isArray(todos) ? todos : [];
  if (filter === 'done') return all.filter((t) => t.done).sort((a, b) => String(b.doneAt || b.at || '').localeCompare(String(a.doneAt || a.at || ''))).slice(0, DONE);
  const open = all.filter((t) => (!t.done || keep.has(t.id)) && (filter === 'you' ? !t.bot : filter === 'bots' ? !!t.bot : true));
  return open.map((t, i) => [t, i]).sort(([a, i], [b, j]) => (a.due || '9999-99-99').localeCompare(b.due || '9999-99-99') || i - j).map(([t]) => t);
}

function dueKind(due, now = today()) {
  if (!due) return null;
  if (due === now) return 'today';
  if (due < now) return 'late';
  const d = new Date(`${now}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return due === d.toISOString().slice(0, 10) ? 'tomorrow' : 'later';
}

// ---------- what a row says (#1887) ----------
// Whether the owner's item for a bot was started on its bot today: the owner's alone (ADR 190, only their item starts a bot),
// the day it started is today and its day, if it has one, is today. (A day long past says "Late", not "Sent".)
const startedToday = (t, now) => !t.done && t.by === 'you' && !!t.bot && t.started === now && (!t.due || t.due === now);
// An open item's one chip: 'working' (its bot runs, and was started from this item today: not whenever the bot runs
// anything), 'sent' (started from it today and not running), 'late' (its day has passed), 'due' (its day, a done item's
// too: it keeps no late state), or null for an item with no day. A repeat is not a chip, it is the mark `repeats` says,
// so a repeating item shows its day and its lateness like any other. `running`: whether its bot runs.
function chip(t, { now = today(), running = false, progress = false } = {}) {
  // With todo-progress (ADR 286): "Working" is what a bot or the Chief recorded (`doing`), never that the bot runs something;
  // started from the item today and not said to be on it, it was sent.
  if (progress) {
    if (!t.done && t.doing) return 'working';
    if (startedToday(t, now)) return 'sent';
  } else if (startedToday(t, now)) return running ? 'working' : 'sent';
  if (!t.due) return null;
  return !t.done && dueKind(t.due, now) === 'late' ? 'late' : 'due';
}
const repeats = (t) => !!t.repeat;
// ---------- progress (#1890, ADR 286): the note and the result a bot or the Chief wrote, drawn inert ----------
// The server announces it as `todo-progress`; older servers send neither.
const PROGRESS = 'todo-progress';
// The item's one line of where it stands: plain text, '' for none. The page escapes it when it draws it.
const note = (t) => (typeof t.note === 'string' ? t.note.trim() : '');
// What the item came out with, as a tap target: { kind: 'file' | 'card' | 'run', ref, name } — a file by its name, a card by its
// title, a run by none (the page says "Run"; `bot` is the bot that made it, when the server says) — or null for none, and for a card that is no longer on the board.
function result(t, cards = []) {
  const r = t.result;
  if (!r || typeof r.ref !== 'string' || !r.ref) return null;
  if (r.kind === 'file') return { kind: 'file', ref: r.ref, name: r.ref.split('/').pop() };
  if (r.kind === 'card') { const c = (cards || []).find((x) => x.id === r.ref); return c ? { kind: 'card', ref: r.ref, name: String(c.title || '') } : null; }
  return r.kind === 'run' ? { kind: 'run', ref: r.ref, name: '', ...(typeof r.bot === 'string' && r.bot ? { bot: r.bot } : {}) } : null;
}
// The first day an item added now gets: the day it has, or its rhythm's first (a weekly one on a day of its weekdays, a monthly
// one on its day), as botdot makes it whole (settle in lib/company.js); '' for none.
function firstDay(repeat, due, now = today()) {
  const from = due || (repeat ? now : '');
  if (!from || !repeat) return from;
  const dow = (d) => new Date(`${d}T12:00:00Z`).getUTCDay();
  if (repeat.every === 'week' && repeat.days?.length && !repeat.days.includes(dow(from))) {
    for (let n = 1; n <= 7; n++) if (repeat.days.includes(dow(addDays(from, n)))) return addDays(from, n);
  }
  if (repeat.every === 'month') {
    const day = repeat.day || Number(from.slice(8));
    const at = (plus) => { const d = new Date(`${from.slice(0, 7)}-01T12:00:00Z`); d.setUTCMonth(d.getUTCMonth() + plus + 1, 0); const last = d.getUTCDate(); d.setUTCDate(Math.min(day, last)); return d.toISOString().slice(0, 10); };
    const same = at(0);
    return same >= from ? same : at(1);
  }
  return from;
}
// Whether adding an item for `bot` starts that bot: 'now' (no day, or one that is today or has passed), 'later' (a later
// day: botdot starts it then, ADR 190) or null (nobody to start). A repeating item counts from its first day.
function startsBot(bot, due, now = today(), repeat = null) {
  if (!bot) return null;
  const day = firstDay(repeat, due, now);
  return !day || day <= now ? 'now' : 'later';
}
// Who added, edited or ticked an item, when that was not the owner: { kind: 'ticked', who, at } for a done item someone else
// ticked, else { kind: 'edited', who } for a text someone else wrote (`textBy`, ADR 278), else { kind: 'added', who }
// (`by`); null for the owner's own. `who` is 'chief' or a bot's id: the page puts a name to it.
function attribution(t) {
  if (t.done && t.doneBy && t.doneBy !== 'you') return { kind: 'ticked', who: t.doneBy, at: t.doneAt };
  if (t.textBy && t.textBy !== 'you') return { kind: 'edited', who: t.textBy };
  if (t.by && t.by !== 'you') return { kind: 'added', who: t.by };
  return null;
}

// How many of the items shown are open: the number by To-do (a ticked item that lingers is not one).
const open = (items) => items.filter((t) => !t.done).length;

// ---------- editing an item (#1882) ----------
const addDays = (day, n) => {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
// The Monday after `now`: a week on from a Monday.
const nextMonday = (now) => addDays(now, 8 - (new Date(`${now}T12:00:00Z`).getUTCDay() || 7));
// Only an open item can be edited.
const editable = (t) => !t.done;
// What PUT /api/company/todos/:id gets for `want` ({ text, bot, due, repeat }): the fields that differ from the item.
// The owner is the bot "", no date is the due "", and no repeat is null. Never `by`: botdot takes it from who is signed
// in, and an owner's edit takes ADR 278's `textBy` off by itself.
function changes(t, want = {}) {
  const out = {};
  if ('text' in want) { const v = String(want.text ?? '').trim(); if (v && v !== t.text) out.text = v; }
  if ('bot' in want && (want.bot || '') !== (t.bot || '')) out.bot = want.bot || '';
  if ('due' in want && (want.due || '') !== (t.due || '')) out.due = want.due || '';
  if ('repeat' in want && JSON.stringify(want.repeat || null) !== JSON.stringify(t.repeat || null)) out.repeat = want.repeat || null;
  return out;
}
// The quick picks over the When menu of an item's chip: [{ key, patch }]. Next week is the Monday after today; No date
// only for an item with a day and no repeat (a repeat's day is its rhythm's); Stop repeating only for a repeat.
function quickPicks(t, now = today()) {
  if (!editable(t)) return [];
  const tomorrow = addDays(now, 1);
  const monday = nextMonday(now);
  return [
    ...(t.due !== tomorrow ? [{ key: 'tomorrow', patch: { due: tomorrow } }] : []),
    ...(t.due !== monday ? [{ key: 'next-week', patch: { due: monday } }] : []),
    ...(t.due && !t.repeat ? [{ key: 'none', patch: { due: '' } }] : []),
    ...(t.repeat ? [{ key: 'stop', patch: { repeat: null } }] : []),
  ];
}
// Whether the owner's change made a bot start on the item, as the page says it ("{bot} starts on it today", or "on that
// day"): 'today', 'later' or null. `before` is the item as it was, `after` the item as botdot answered, since settle()
// may move the day (a repeat given to an undated item makes it due today; a weekly or monthly rhythm moves a day onto
// its own). ADR 190 and #1870: the owner's own move of the day or of the bot starts it again on its day (it clears
// `started`), and botdot looks every 15 minutes; an undated item, one for the owner, one another added, an edit that
// moved neither, and a day before yesterday (an old list is not started) start nothing.
function startLine(before, after, now = today()) {
  if (!before || !after || before.by !== 'you') return null;
  const bot = after.bot, due = after.due;
  if (!bot || !due) return null;
  const moved = (after.bot || '') !== (before.bot || '') || (after.due || '') !== (before.due || '');
  if (!moved || due < addDays(now, -1)) return null;
  return due <= now ? 'today' : 'later';
}
// The repeat a rhythm picked in When gives: weekly on the weekday of the due day (today's without one), every 2 days to
// start. k: '', 'day', 'week', 'month' or 'days'.
function rhythm(k, due, at = new Date()) {
  if (!k) return null;
  if (k === 'week') return { every: 'week', days: [due ? new Date(`${due}T12:00:00Z`).getUTCDay() : at.getDay()] };
  return k === 'days' ? { every: 'days', n: 2 } : { every: k };
}
// The repeat a rhythm button of When gives while the item has `repeat` and `due`: the same rhythm again keeps what it has (Weekly on
// its days, Every N days at its N); another one is `rhythm`'s.
const pickRhythm = (k, repeat, due, at = new Date()) => (k && repeat?.every === k ? repeat : rhythm(k, due, at));
// A weekday flipped in a weekly repeat; the last one stays.
function flipDay(r, d) {
  if (r?.every !== 'week') return r || null; // no weekdays to flip on no rhythm or another one
  const days = r.days.includes(d) ? r.days.filter((x) => x !== d) : [...r.days, d];
  return days.length ? { ...r, days } : r;
}
const everyN = (r, n) => (!r ? null : { ...r, n: Math.max(2, Math.min(365, Math.round(Number(n)) || 2)) });

const api = { FILTERS, DONE, today, shown, dueKind, open, addDays, nextMonday, editable, changes, quickPicks, startLine, rhythm, pickRhythm, flipDay, everyN, chip, repeats, firstDay, startsBot, attribution, PROGRESS, note, result };
if (typeof module === 'object' && module.exports) module.exports = api;
else root.CompanyTodo = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
