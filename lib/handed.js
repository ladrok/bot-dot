// What a bot hands the Chief to raise (ADR 296): one thing the bot noticed in its work that the owner did not ask about
// ("the invoice I filed has last year's VAT number"), at most 200 characters, and until when it matters. The list is its own
// (handed.json in the data folder): the agenda closes every item the scan no longer finds (attention.js refresh), so these
// are offered to it each minute from here. An item is an agenda item of kind `bot`, weight 1: it starts no look, it rides one.
// It is gone when a look said it (said), when its time is up, when the bot takes it back, when its bot is deleted and when
// the run it came from is forgotten (ADR 016): its words are a bot's, kept no longer than they are of use.
// The Chief decides whether to say it, in a look, and a look that says one is one unasked message within the day's limit.
const crypto = require('crypto');
const path = require('path');
const { readJson, writeJson } = require('./jsonfile');

const MAX_CHARS = 200; // what a bot hands over
const DEFAULT_DAYS = 2; // how long it matters, when the bot says nothing
const MAX_DAYS = 7;
const PER_DAY = 3; // a bot hands over this many in an owner's day, whatever became of them
const OPEN_MAX = 10; // and has this many waiting at once
const DAY_MS = 864e5;

const refused = (status, message) => Object.assign(new Error(message), { status });
const same = (a, b) => String(a).replace(/\s+/g, ' ').trim().toLowerCase() === String(b).replace(/\s+/g, ' ').trim().toLowerCase();

// dataDir: where handed.json lives. botExists(id): is that bot still the owner's. left(runId): is that run left out of
// every read (memory.js leftOut). today(date): the owner's calendar day as text, for the day's count. onChange(): the list
// changed other than by an add: the agenda is told at once, so a bot's words wait there for no look.
function create({ dataDir, botExists = () => true, left = () => false, today = (d) => d.toISOString().slice(0, 10), onChange = () => {}, now: clock = () => new Date() } = {}) {
  const file = path.join(dataDir, 'handed.json');
  const load = () => { const s = readJson(file, null); return { items: Array.isArray(s?.items) ? s.items : [], counts: s?.counts && typeof s.counts === 'object' ? s.counts : {} }; };
  const live = (i, t) => Date.parse(i.until) > t.getTime() && botExists(i.botId) && !(i.run && left(i.run));
  const changed = () => { try { onChange(); } catch (e) { console.error(`[handed] ${e.message}`); } };

  // The items still of use at `t`, the oldest first. What is not is dropped from the file now, not when it is next written: its words
  // are kept no longer than they are of use.
  function open(t = clock()) {
    const s = load();
    const kept = s.items.filter((i) => live(i, t));
    if (kept.length !== s.items.length) writeJson(file, { ...s, items: kept });
    return kept.sort((a, b) => String(a.at).localeCompare(String(b.at)));
  }

  // A bot hands one thing over. { item, duplicate }: the same words, still open, are that item and count nothing.
  // outside: the kinds of outside content its run had read (bots.js outsideKind), run: its id, for a forget.
  function add(botId, { text, days } = {}, { now = clock(), outside = [], run = null } = {}) {
    const words = typeof text === 'string' ? text.replace(/\s+/g, ' ').trim() : '';
    if (!words) throw refused(400, `Say what the owner should hear, in at most ${MAX_CHARS} characters.`);
    if (words.length > MAX_CHARS) throw refused(400, `That is ${words.length} characters and the most is ${MAX_CHARS}. Say it shorter: the owner reads it in one line.`);
    const d = days === undefined || days === null ? DEFAULT_DAYS : Number(days);
    if (!Number.isFinite(d) || d <= 0) throw refused(400, `Say for how many days it matters (up to ${MAX_DAYS}; ${DEFAULT_DAYS} when you leave it out).`);
    if (d > MAX_DAYS) throw refused(400, `It can matter for at most ${MAX_DAYS} days. A thing that matters longer belongs in a note, not here.`);
    const s = load();
    const mine = s.items.filter((i) => i.botId === botId && live(i, now));
    const dup = mine.find((i) => same(i.text, words));
    if (dup) return { item: dup, duplicate: true };
    const day = today(now);
    const made = s.counts[botId]?.day === day ? s.counts[botId].n : 0;
    if (made >= PER_DAY) throw refused(429, `You have handed the Chief ${PER_DAY} things today, the most one bot hands over in a day. Put it at the end of your reply instead, or hand it over tomorrow if it still matters.`);
    if (mine.length >= OPEN_MAX) throw refused(429, `You already have ${OPEN_MAX} things waiting with the Chief, the most one bot has at once. Take one back (list_handed_to_chief shows them), or wait until one is said or has expired.`);
    const ids = new Set(s.items.map((i) => i.id));
    let id;
    do id = crypto.randomBytes(3).toString('hex'); while (ids.has(id));
    const item = { id, botId, text: words, at: now.toISOString(), until: new Date(now.getTime() + d * DAY_MS).toISOString(), outside: [...new Set(outside)].slice(0, 8), ...(run ? { run } : {}) };
    // Written with what is over left out, and the counts of other days dropped.
    const counts = Object.fromEntries(Object.entries(s.counts).filter(([b, c]) => c.day === day && b !== botId));
    counts[botId] = { day, n: made + 1 };
    writeJson(file, { items: [...s.items.filter((i) => live(i, now)), item], counts });
    return { item, duplicate: false };
  }

  // A bot's own items, still open.
  const list = (botId, t = clock()) => open(t).filter((i) => i.botId === botId);

  // The bot takes one back. Only its own; the day's count keeps it (it may not hand, take back and hand again).
  function takeBack(botId, id, t = clock()) {
    const s = load();
    if (!s.items.some((i) => i.id === String(id) && i.botId === botId && live(i, t))) throw refused(404, 'No item of yours is waiting with that id; list_handed_to_chief shows yours.');
    writeJson(file, { ...s, items: s.items.filter((i) => i.id !== String(id) && live(i, t)) });
    changed();
    return true;
  }

  // A look said these (their refs): they are done.
  function said(ids) {
    const gone = new Set((Array.isArray(ids) ? ids : []).map(String));
    const s = load();
    if (!s.items.some((i) => gone.has(i.id))) return;
    writeJson(file, { ...s, items: s.items.filter((i) => !gone.has(i.id)) });
    changed();
  }

  // A bot was deleted: what it handed goes with it.
  function forgetBot(botId) {
    const s = load();
    if (!s.items.some((i) => i.botId === botId) && !s.counts[botId]) return;
    const { [botId]: _gone, ...counts } = s.counts;
    writeJson(file, { items: s.items.filter((i) => i.botId !== botId), counts });
    changed();
  }

  return { add, open, list, takeBack, said, forgetBot };
}

module.exports = { create, MAX_CHARS, DEFAULT_DAYS, MAX_DAYS, PER_DAY, OPEN_MAX };
