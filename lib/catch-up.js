// The catch-up line (ADR 299): the one line on the Chief's row that says, after hours away, what matters most. It is botdot's state line, like a
// row's status: written here by rules, without a model, from what botdot holds, and sent with `GET /api/chief`. It is no message: it is in no chat,
// rings nothing, makes no dot and counts against no limit of the Chief's. Each app decides when to show it (public/catch-up.js, CatchUp.kt).
// In this order, the first that holds: the cards a run waits on, the other cards in Needs you, a job that failed, a report that is ready and unread;
// else none. It names up to two bots, then "and others", and never counts.
const crypto = require('crypto');
const { tr, trn } = require('./i18n');

const NAMED = 2; // bots named before "and others"
const BRIEF_MS = 60 * 60 * 1000; // a brief said it: the line stays away for this long after one

// Whether a brief was posted in the hour before `now` (looks.raised(): every unasked message a look posted, with its kind and its time).
const briefed = (raised, now = new Date()) => (raised || []).some((r) => r?.kind === 'brief' && now - Date.parse(r.at) >= 0 && now - Date.parse(r.at) < BRIEF_MS);

// The bots named, in the order given and each once: { id, name }[]. A card of the Chief's names the Chief.
function bots(list) {
  const seen = new Set();
  const out = [];
  for (const x of list) {
    const id = x.botId || 'chief';
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({ id, name: String(x.botName || '') });
  }
  return out;
}

// "Web Surfer", "Web Surfer and Coder", "Web Surfer, Coder and others".
function who(language, names) {
  if (names.length === 1) return names[0].name;
  if (names.length === NAMED) return tr(language, '{a} and {b}', { a: names[0].name, b: names[1].name });
  return tr(language, '{a}, {b} and others', { a: names[0].name, b: names[1].name });
}

// What the rule holds, as { text, key, target }, or null. `key` names the thing (a hash of what it is about: the app remembers it was opened,
// and the same thing never brings the line back); `target` is where a tap leads: { kind: 'needs' } or { kind: 'bot', id }.
function made(language, n, ids, names, forms, target) {
  const key = crypto.createHash('sha1').update([...ids].sort().join('\n')).digest('hex').slice(0, 12);
  return { key, text: forms(n, who(language, names.slice(0, NAMED + 1))), target };
}

// asks: the cards in Needs you as `askBrief` shows them ({ id, botId, botName, waitsForBrief }); jobs: the jobs whose last run failed and that the owner
// has not read ({ botId, botName, jobId, runId, status }); reports: the bots with a report the owner has not read ({ botId, botName, runId }).
// language: the account's.
function line({ asks = [], jobs = [], reports = [], language = 'en' } = {}) {
  const waits = asks.filter((a) => !a.waitsForBrief);
  const others = asks.filter((a) => a.waitsForBrief);
  const failed = jobs.filter((j) => j.status === 'error');
  const rules = [
    [waits, (a) => a.id, (n, w) => trn(language, n, '{who} waits for your OK', '{who} wait for your OK', { who: w }), () => ({ kind: 'needs' })],
    [others, (a) => a.id, (n, w) => trn(language, n, '{who} has a card in Needs you', '{who} have cards in Needs you', { who: w }), () => ({ kind: 'needs' })],
    [failed, (j) => `${j.jobId}:${j.runId || ''}`, (n, w) => trn(language, n, "{who}'s job failed", 'Jobs of {who} failed', { who: w }), (list) => ({ kind: 'bot', id: list[0].botId })],
    [reports, (r) => r.runId, (n, w) => trn(language, n, "{who}'s report is ready", 'Reports from {who} are ready', { who: w }), (list) => ({ kind: 'bot', id: list[0].botId })],
  ];
  for (const [list, id, forms, target] of rules) {
    if (!list.length) continue;
    const names = bots(list);
    return made(language, names.length, list.map(id), names, forms, target(list));
  }
  return null;
}

module.exports = { line, briefed, NAMED, BRIEF_MS };
