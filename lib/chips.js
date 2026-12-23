// The chips under a Chief reply ("Created Mailer", "Started a job"): what it did, one line each. A chip is stored in the chat
// with its English `text`, which the memory index reads and an older botdot shows, and with `say`, the same as data: which
// line it is (`line`) and the names in it. The apps get the line in the account's language (shown), so a chip says it in the
// language of the day it is read, not of the day it was made (#2578). One stored before `say` stays as it is.
const { tr, trn, info } = require('./i18n');
const { listed } = require('./cards/words');

// A note's day, YYYY-MM-DD, with its year unless that is this one.
function dayText(lang, day) {
  const d = new Date(`${day}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return String(day);
  return new Intl.DateTimeFormat(info(lang).date, { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC', ...(d.getUTCFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }) }).format(d);
}
// A change to what the owner said (ADR 059), by whose note it is and what the change came from.
const SAID = {
  self: {
    owner: (lang, v) => tr(lang, 'Changed what you said for myself: {text}', v),
    bot: (lang, v) => tr(lang, 'Changed what you said for myself, its own conclusion: {text}', v),
    outside: (lang, v) => tr(lang, 'Changed what you said for myself, after outside content: {text}', v),
  },
  all: {
    owner: (lang, v) => tr(lang, 'Changed what you said for all bots: {text}', v),
    bot: (lang, v) => tr(lang, 'Changed what you said for all bots, its own conclusion: {text}', v),
    outside: (lang, v) => tr(lang, 'Changed what you said for all bots, after outside content: {text}', v),
  },
  bot: {
    owner: (lang, v) => tr(lang, 'Changed what you said for {bot}: {text}', v),
    bot: (lang, v) => tr(lang, 'Changed what you said for {bot}, its own conclusion: {text}', v),
    outside: (lang, v) => tr(lang, 'Changed what you said for {bot}, after outside content: {text}', v),
  },
};

// Each line by its name. v: the names it holds.
const LINES = {
  created: (lang, v) => tr(lang, 'Created {name}', v),
  updated: (lang, v) => tr(lang, 'Updated {name}', v),
  deleted: (lang, v) => tr(lang, 'Deleted {name}', v),
  asked: (lang, v) => tr(lang, 'Asked {bot} · starts when it is free', v),
  started: (lang, v) => tr(lang, 'Started {bot}', v),
  stoppedRun: (lang) => tr(lang, 'Stopped a run'),
  restarted: (lang) => tr(lang, "Restarted the account's computer"),
  notUp: (lang) => tr(lang, "Restarted the account's computer · it didn't come up"),
  createdSkill: (lang, v) => tr(lang, 'Created skill {name}', v),
  updatedSkill: (lang, v) => tr(lang, 'Updated skill {name}', v),
  addedJob: (lang, v) => tr(lang, 'Added job {name}', v),
  addedJobWaits: (lang, v) => tr(lang, 'Added job {name}, waiting for your approval', v),
  addedScript: (lang, v) => tr(lang, 'Added job {name} (no AI)', v),
  addedScriptWaits: (lang, v) => tr(lang, 'Added job {name} (no AI), waiting for your approval', v),
  changedJob: (lang, v) => tr(lang, 'Changed job {name}', v),
  changedJobWaits: (lang, v) => tr(lang, 'Changed job {name}, waiting for your approval', v),
  proposedJob: (lang, v) => tr(lang, 'Proposed a change to job {name}, waiting for your approval', v),
  removedJob: (lang) => tr(lang, 'Removed a job'),
  proposedCalls: (lang, v) => tr(lang, 'Proposed calls to job {name}, waiting for your approval', v),
  callsOff: (lang, v) => tr(lang, 'Turned off calls to job {name}', v),
  newKey: (lang, v) => tr(lang, 'Made a new key for job {name}', v),
  proposedNotify: (lang, v) => tr(lang, 'Proposed a notify address for job {name}, waiting for your approval', v),
  notifyOff: (lang, v) => tr(lang, 'Turned off the notify address of job {name}', v),
  newSecret: (lang, v) => tr(lang, 'Made a new notify secret for job {name}', v),
  ranAgain: (lang) => tr(lang, 'Ran a job again'),
  startedJob: (lang) => tr(lang, 'Started a job'),
  ranScript: (lang) => tr(lang, 'Ran a script job'),
  jobWaits: (lang, v) => (v.name ? tr(lang, 'Job “{name}” waits for your OK', v) : tr(lang, 'Job waits for your OK')),
  botWaits: (lang, v) => (v.name ? tr(lang, 'Bot “{name}” waits for your OK', v) : tr(lang, 'Bot waits for your OK')),
  waits: (lang) => tr(lang, 'Waits for your OK'),
  used: (lang, v) => tr(lang, 'Used {app}: {action}', v),
  from: (lang, v) => tr(lang, 'From {name}', v),
  // A memory change that waits (learning.js waitingParts).
  askAdd: (lang, v) => tr(lang, 'Asked to add to the shared memory: {text} (waiting for your OK)', v),
  askChange: (lang, v) => tr(lang, 'Asked to change the shared memory: {text} (waiting for your OK)', v),
  askRemove: (lang, v) => tr(lang, 'Asked to remove from the shared memory: {text} (waiting for your OK)', v),
  askChangeSaid: (lang, v) => tr(lang, 'Asked to change what you said: {text} (waiting for your OK)', v),
  askRemoveSaid: (lang, v) => tr(lang, 'Asked to remove what you said: {text} (waiting for your OK)', v),
  askForget: (lang, { notes, chats }) => tr(lang, 'Asked to forget for good: {what} (waiting for your OK)', {
    what: listed([...(notes ? [trn(lang, notes, '{n} note', '{n} notes')] : []), ...(chats ? [trn(lang, chats, '{n} chat', '{n} chats')] : [])], lang),
  }),
  // A change to what the owner said, and after it, each on its own, what else is true of the note (learning.js saidParts).
  said: (lang, v) => SAID[v.where][v.source](lang, { ...v, bot: v.bot || tr(lang, 'the bot') }),
  until: (lang, v) => tr(lang, 'until {day}', { day: dayText(lang, v.day) }),
  on: (lang, v) => (v.yearly ? tr(lang, '{day}, every year', { day: dayText(lang, v.day) }) : dayText(lang, v.day)),
  notPinned: (lang) => tr(lang, 'not pinned'),
  unpinned: (lang, v) => tr(lang, 'unpinned “{note}”', v),
  // A group the Chief made or changed (chief-tools.js groupChange).
  madeGroup: (lang, v) => tr(lang, 'Made the group {group}: {bots}', { ...v, bots: listed(v.bots, lang) }),
  renamedGroup: (lang, v) => tr(lang, 'Renamed the group {before} to {after}', v),
  addedToGroup: (lang, v) => tr(lang, 'Added {bots} to {group}', { ...v, bots: listed(v.bots, lang) }),
  tookFromGroup: (lang, v) => tr(lang, 'Took {bots} out of {group}', { ...v, bots: listed(v.bots, lang) }),
  groupOrder: (lang, v) => tr(lang, 'Changed the order in {group}', v),
};
// say: one line, or several that stand after each other in one chip.
const textOf = (say, lang = 'en') => [say].flat().map((part) => LINES[part.line](lang, part)).join(' · ');

// A chip's words: { text, say }, to put in its action.
const chip = (line, v = {}) => ({ text: textOf({ line, ...v }), say: { line, ...v } });

// What of a bot's change was held for the owner (`held`: bot-changes.js waitingWords, in English), under its chip.
const ACCOUNT = /^another (.+) account$/;
const HELD = {
  'web access': (lang) => tr(lang, 'web access'),
  commands: (lang) => tr(lang, 'commands'),
  'the computer': (lang) => tr(lang, 'the computer'),
  'a machine of its own': (lang) => tr(lang, 'a machine of its own'),
  'messaging bots': (lang) => tr(lang, 'messaging bots'),
  'new main assignment': (lang) => tr(lang, 'new main assignment'),
  'new rules': (lang) => tr(lang, 'new rules'),
};
// Every other word is an app's name, which is no word to translate.
const heldWord = (lang, w) => { const m = ACCOUNT.exec(w); return m ? tr(lang, 'another {app} account', { app: m[1] }) : Object.hasOwn(HELD, w) ? HELD[w](lang) : w; };
function waitsText(lang, held) {
  const what = listed(held.map((w) => heldWord(lang, w)), lang);
  return held.length > 1 ? tr(lang, '{what} wait for your OK', { what }) : tr(lang, '{what} waits for your OK', { what });
}

// A chip whose English line stands in the server's answer to the Chief's tool (a memory change, a group): the Chief reads that
// answer, so it holds the line alone. The same as data is kept here by its line, and given back (chipOf) when the turn's reply
// takes the chip, a moment later. After a restart in between, the chip is its English.
const WRITTEN_MAX = 200;
const written = new Map();
function write(parts, text = textOf(parts)) {
  written.delete(text);
  written.set(text, parts);
  if (written.size > WRITTEN_MAX) written.delete(written.keys().next().value);
  return text;
}
const chipOf = (text) => ({ text, ...(written.has(text) ? { say: written.get(text) } : {}) });

// An action as the apps get it, in `lang`: without what only the server reads (`say`, `held`).
function shown(a, lang) {
  if (!a || typeof a !== 'object') return a;
  const { say, held, ...out } = a;
  if (lang !== 'en' && say && [say].flat().every((part) => Object.hasOwn(LINES, part?.line))) out.text = textOf(say, lang);
  if (Array.isArray(held) && held.length) out.waits = waitsText(lang, held);
  return out;
}

module.exports = { chip, write, chipOf, textOf, waitsText, shown, LINES };
