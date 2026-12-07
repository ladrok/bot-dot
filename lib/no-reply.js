// An answer that did not come (ADR 311, #1945): when the owner's tap sends a prepared mail (ADR 291), botdot sets a watch for the
// answer on the Chief's behalf, without a model (ADR 248): a mail from the first recipient's address with that subject, for 3 days.
// An answer ends the watch quietly: the owner sees it in their mail, and a new mail is noticed as every mail is. Three days
// without one is an item of the agenda of kind `noreply`, weight 2 (attention.js): "No answer from Anna to 'Contract' since Tuesday".
// It starts no look and is asked of no one (a name and a subject are in it); the next plain look is told it and may offer one step,
// a nudge, with answer buttons (look.js NOREPLY_RULE). The list is its own (no-reply.json in the data folder), as what bots handed the
// Chief is (handed.js): the agenda closes every item the scan no longer finds. An item is gone when a look said it (`said`) and after
// KEEP_DAYS: a name and a subject are the owner's mail's, kept no longer than they are of use.
const crypto = require('crypto');
const path = require('path');
const { readJson, writeJson } = require('./jsonfile');
const { oneLine } = require('./prompt-text');
const i18n = require('./i18n');

const WATCH_DAYS = 3; // how long a mail is watched for its answer
const KEEP_DAYS = 7; // how long a missing answer matters once the 3 days are over
const EVERY_MIN = 15; // minutes between reads of the owner's Gmail for it: nothing here is urgent, and ten of them may wait at once
const DAY_MS = 864e5;

// "Anna <anna@example.com>, Bob <bob@example.com>" and "anna@example.com": the name the line gives that address, else the address.
function nameOf(line, address) {
  const escaped = String(address).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const found = new RegExp(`(?:^|[,;])\\s*("[^"]*"|[^,;<>"]*?)\\s*<${escaped}>`, 'i').exec(String(line ?? ''));
  const name = (found?.[1] || '').replace(/^"+|"+$/g, '').trim();
  return name || String(address);
}

// The subject a mail watch may take: without "Re:" and "Fwd:" in front (the answer has its own), and none at all when it holds a
// character Gmail's search reads as its own (brackets, quotes, a colon): then the sender alone is watched.
const PREFIX = /^(?:\s*(?:re|fwd?|aw|sv|odp|antw)\s*:)+\s*/i;
function plainSubject(subject) {
  const s = oneLine(String(subject ?? '').replace(PREFIX, ''), 200);
  return s && !/[()"{}:\\]/.test(s) ? s : '';
}

// Sets the watch of a prepared mail that was sent. watches: lib/watches.js create(). sent: { to (the card's To line), contents ({ to:
// [addresses], subject }), chatId, account (the Gmail connection's id the mail went through, or null) }. Resolves what watches.add
// answered ({ watch } or { already }), or null when there was nothing to watch (no address). It throws what add throws.
async function watchAnswer(watches, { to, contents, chatId = null, account = null, language = 'en', now = new Date() } = {}) {
  const address = contents?.to?.[0];
  if (!address) return null;
  const who = nameOf(to, address);
  const subject = plainSubject(contents.subject);
  return watches.add({
    kind: 'mail',
    from: address,
    ...(subject ? { subject } : {}),
    name: i18n.tr(language, 'Answer from {who}', { who: oneLine(who, 40) }),
    then: `Nothing, unless no answer comes in ${WATCH_DAYS} days: botdot then tells the next look. It started no look for an answer that came.`,
    every: EVERY_MIN,
    deadline: new Date(now.getTime() + WATCH_DAYS * DAY_MS).toISOString(),
  }, { botId: null, chatId, auto: { kind: 'noreply', key: `${address}\n${oneLine(String(contents.subject ?? '').replace(PREFIX, ''), 200)}`.toLowerCase(), who: oneLine(who, 60), subject: oneLine(contents.subject, 120), sentAt: now.toISOString() }, ...(account ? { account } : {}) });
}

// dataDir: where no-reply.json lives. onChange(): the list changed other than by an add: the agenda is told at once.
function create({ dataDir, onChange = () => {}, now: clock = () => new Date() } = {}) {
  const file = path.join(dataDir, 'no-reply.json');
  const load = () => { const s = readJson(file, null); return { items: Array.isArray(s?.items) ? s.items : [] }; };
  const live = (i, t) => Date.parse(i.until) > t.getTime();
  const changed = () => { try { onChange(); } catch (e) { console.error(`[no-reply] ${e.message}`); } };

  // The items still of use at `t`, the oldest first. What is not is dropped from the file now.
  function open(t = clock()) {
    const s = load();
    const kept = s.items.filter((i) => live(i, t));
    if (kept.length !== s.items.length) writeJson(file, { items: kept });
    return kept.sort((a, b) => String(a.endedAt).localeCompare(String(b.endedAt)));
  }

  // A watch ended at its deadline: the answer did not come. { who, subject, sentAt } as the watch kept them.
  function add({ who, subject, sentAt } = {}, t = clock()) {
    if (!who) return null;
    const s = load();
    const id = crypto.randomBytes(3).toString('hex');
    const item = { id, who: oneLine(who, 60), subject: oneLine(subject, 120), sentAt: sentAt || t.toISOString(), endedAt: t.toISOString(), until: new Date(t.getTime() + KEEP_DAYS * DAY_MS).toISOString() };
    writeJson(file, { items: [...s.items.filter((i) => live(i, t)), item] });
    changed();
    return item;
  }

  // A look said these (their refs): they are done.
  function said(ids) {
    const gone = new Set((Array.isArray(ids) ? ids : []).map(String));
    const s = load();
    if (!s.items.some((i) => gone.has(i.id))) return;
    writeJson(file, { items: s.items.filter((i) => !gone.has(i.id)) });
    changed();
  }

  return { add, open, said };
}

module.exports = { create, watchAnswer, nameOf, plainSubject, WATCH_DAYS, KEEP_DAYS, EVERY_MIN };
