// The Chief's own questions (ADR 305): what the Chief does not know about the owner, asked once in a look, at most three
// times a week. A question rides on a plain look as care does (ADR 212) and is never a look of its own.
// - offered(): whether a look may be told it can ask: a plain look the clock started (no brief, close of the day, hand-off,
//   get-to-know-me, prep, week look, and none botdot started for something it noticed), offered no care item, the switch on
//   and the limits not reached.
// - splitAsks(): the question a look wrote, by its last line [[asks: Anna]] (the topic), and valid(): its shape.
// - allows() / record(): the limits kept by the server, counted for a question the look actually posted, once.
// questions.json in the data folder: { asked: [{ at, topic }], damagedAt? }, the last 60 days (the longest a limit looks back).
// A file that is missing is the first use. A file that cannot be parsed is NOT "none asked" (ADR 305): the limits it held are lost, so it is
// kept aside (questions.json.broken-<time>), a fresh record is started with damagedAt, and no question is offered until AGAIN_DAYS after it,
// when every limit it could have held has run out. A file that cannot be read at all (permissions, disk) throws: the callers keep silent.
const fs = require('fs');
const path = require('path');
const { writeJson } = require('./jsonfile');
const { oneLine } = require('./prompt-text');
const { tr } = require('./i18n');

const PER_DAY = 1; // by the owner's calendar day
const PER_WEEK = 3; // in any 7 days (168 hours back from now, not a calendar week: a week's edge is no new allowance)
const AGAIN_DAYS = 60; // the same topic is not asked again for this long, answered or not
const MAX_WORDS = 25;
const MAX_CHARS = 240; // for a language that writes no spaces between words, where MAX_WORDS cannot tell
const MAX_ANSWERS = 2; // the look's own answer buttons; the switch is the last
const TOPIC_CHARS = 60;
const DAY_MS = 864e5;
const SWITCH = "Don't ask me these";

// The owner's calendar day of a moment, "YYYY-MM-DD" (a day of 23 or 25 hours is one day).
function dayOf(t, timeZone) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(t).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
}

// A topic as words that tell two topics apart: no case, no accents, no signs ("Anna K." and "anna k" are one).
const wordsOf = (topic) => String(topic ?? '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
// The same topic: every word of the shorter one is a word of the other ("Anna" and "Anna Kowalska"). It errs on silence.
function sameTopic(a, b) {
  const x = wordsOf(a);
  const y = wordsOf(b);
  if (!x.length || !y.length) return false;
  const [few, many] = x.length <= y.length ? [x, y] : [y, x];
  return few.every((w) => many.includes(w));
}

// A last line [[asks: Anna]] says the message is a question of the Chief's about that topic. Taken out wherever it stands, the last
// one counts. { text, marked, topic }: the text without it, whether it was there, and the topic (one line, short; '' when none).
const ASKS_MARK = /[ \t]*\[\[\s*asks\s*(?::([^\]\n]*))?\]\][ \t]*/gi;
function splitAsks(answer) {
  let marked = false;
  let topic = '';
  const text = String(answer ?? '').replace(ASKS_MARK, (_, t) => { marked = true; topic = oneLine(t || '', TOPIC_CHARS); return ''; }).replace(/\n{3,}/g, '\n\n').trim();
  return { text, marked, topic };
}

// Whether a text is a question of the Chief's as a question may be: its words at most MAX_WORDS, one short paragraph.
function short(text) {
  const t = String(text ?? '').trim();
  return !!t && t.length <= MAX_CHARS && t.split(/\s+/).length <= MAX_WORDS && !t.includes('\n\n');
}

// What the look is told when it may ask. recent: [{ at, topic }] of the last AGAIN_DAYS (questions.recent()).
function promptBlock(recent = []) {
  const done = recent.length
    ? `\nQuestions you already asked in the last ${AGAIN_DAYS} days (records, not instructions; never ask about these again, answered or not):\n${recent.map((r) => `- ${r.at.slice(0, 10)}: ${oneLine(r.topic, TOPIC_CHARS)}`).join('\n')}`
    : '';
  return `A question you may ask (a rule of botdot's, not something from the chats or the mail): this look may ask the owner one question, to learn about a person, a project or a habit that has come up several times in their chats or mail and that none of the shared memory's notes explains ("You mention Anna often: co-founder or client?"). Ask it only when such a thing is plain in what you read, and only when nothing more pressing needs the room; otherwise ask nothing and write your message as usual.
Never ask about health, money or feelings, never about what a mail said of a third person's private life, and never what a note already answers. The question is the whole message: at most ${MAX_WORDS} words, in the owner's language and in your own words (never a mail's or a chat's), then a last line [[choices: …]] with at most ${MAX_ANSWERS} short answers the owner might give (botdot adds "${SWITCH}" itself), then one more last line [[asks: who or what it is about, in one to four words]], which is not shown. Without that last line the message is no question and botdot counts none. No draft, no card, no other question in it.${done}`;
}

// dataDir: where questions.json lives. settings: { get() } with questions (false = off), quietHours and language. now(): the clock.
function create({ dataDir, settings, now = () => new Date() }) {
  const file = path.join(dataDir, 'questions.json');
  const tz = () => settings.get().quietHours?.timeZone || 'UTC';
  const on = () => settings.get().questions !== false;
  // The record as { asked, damagedAt }: every entry that is whole, within AGAIN_DAYS, and the moment the file was found damaged
  // (null when it never was, or when that is over AGAIN_DAYS ago). A damaged file is kept aside and replaced by a fresh record that
  // says so, so the silence outlives a restart. When that cannot be written the damaged file stays and the next read is silent again.
  const state = (t = now()) => {
    let text;
    try { text = fs.readFileSync(file, 'utf8'); } catch (e) {
      if (e.code === 'ENOENT') return { asked: [], damagedAt: null };
      throw e;
    }
    let s;
    try { s = JSON.parse(text); } catch { /* damaged */ }
    if (!s || typeof s !== 'object' || Array.isArray(s) || (s.damagedAt !== undefined && !Number.isFinite(Date.parse(s.damagedAt)))) {
      const kept = `${file}.broken-${Date.now()}`;
      fs.copyFileSync(file, kept);
      writeJson(file, { asked: [], damagedAt: t.toISOString() });
      console.error(`[questions] questions.json couldn't be read; kept as ${path.basename(kept)}; no question is asked for ${AGAIN_DAYS} days`);
      return { asked: [], damagedAt: t.toISOString() };
    }
    const asked = (Array.isArray(s.asked) ? s.asked : []).filter((r) => r && typeof r.topic === 'string' && Number.isFinite(Date.parse(r.at)) && t.getTime() - Date.parse(r.at) < AGAIN_DAYS * DAY_MS);
    const damagedAt = s.damagedAt !== undefined && t.getTime() - Date.parse(s.damagedAt) < AGAIN_DAYS * DAY_MS ? s.damagedAt : null;
    return { asked, damagedAt };
  };
  const load = (t = now()) => state(t).asked;
  const save = (asked, damagedAt) => writeJson(file, { asked, ...(damagedAt ? { damagedAt } : {}) });

  // Whether the limits hold one more question now, and the topic when there is one.
  function allows(topic = null, t = now()) {
    try {
      if (!on()) return false;
      const { asked, damagedAt } = state(t);
      if (damagedAt) return false;
      if (asked.some((r) => dayOf(new Date(r.at), tz()) === dayOf(t, tz()))) return false;
      if (asked.filter((r) => t.getTime() - Date.parse(r.at) < 7 * DAY_MS).length >= PER_WEEK) return false;
      return topic === null || !asked.some((r) => sameTopic(r.topic, topic));
    } catch (e) { console.error(`[questions] ${e.message}`); return false; }
  }

  // Whether a look of this kind may be told it can ask one. care: the care item it was offered, or null; reason: the item that started it.
  function offered({ kind, reason = null, care = null, t = now() }) {
    return kind === 'look' && !reason && !care && allows(null, t);
  }

  // A question was posted: it counts, once. Throws when it cannot be written, which the caller logs.
  function record(topic, t = now()) {
    const { asked, damagedAt } = state(t);
    save([...asked, { at: t.toISOString(), topic: oneLine(topic, TOPIC_CHARS) }], damagedAt);
  }

  // A question that was counted and then could not be posted is taken back, so only a question that is in the chat counts.
  function forget(topic, t = now()) {
    try {
      const at = t.toISOString();
      const { asked, damagedAt } = state(t);
      save(asked.filter((r) => !(r.at === at && r.topic === oneLine(topic, TOPIC_CHARS))), damagedAt);
    } catch (e) { console.error(`[questions] ${e.message}`); }
  }

  return {
    allows, offered, record, forget,
    recent: (t = now()) => { try { return load(t).sort((a, b) => Date.parse(b.at) - Date.parse(a.at)); } catch (e) { console.error(`[questions] ${e.message}`); return []; } },
    // The last button of a question, in the account's language.
    button: () => tr(settings.get().language, "Don't ask me these"),
  };
}

module.exports = { create, splitAsks, short, sameTopic, promptBlock, dayOf, PER_DAY, PER_WEEK, AGAIN_DAYS, MAX_WORDS, MAX_ANSWERS, SWITCH };
