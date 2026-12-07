// The words botdot reads in what the owner, a bot or the Chief wrote (ADR 280): a short "no" that says the bot got it
// wrong, the words that start a decision's reason, a figure's source that says there is none… English's are in the
// code that reads them, written in English as the dictionary's keys are. Every other language's are in its folder's
// phrases.json, one list per kind below, so a language brings its own without touching that code. The lists of every
// offered language are read together: an owner may write in a language other than the interface's.
//
// A phrase is matched as whole words, case aside; spaces in it stand for any run of spaces, a "*" at its end for the
// rest of a word ("popraw*" is "popraw", "poprawię", "popraw to"), a "#" for a number ("co # minut*"). In a language
// written without spaces ("spaced": false in languages.json) a phrase is found inside a word too.
const fs = require('fs');
const path = require('path');
const i18n = require('.');

// Each kind, and what reads it. The apps get the kinds in APP_KINDS with the dictionary (GET /api/i18n/<code>).
const KINDS = {
  stopWords: 'lib/memory.js: filler words a note search leaves out ("the", "and")',
  corrections: 'lib/outcomes.js: how a message that tells a bot it got it wrong starts ("no", "wrong", "try again")',
  never: 'lib/bot-hints.js: a word that makes a line of a main assignment one about what the bot never does ("never", "not")',
  schedule: 'lib/bot-hints.js: words that say when a bot wakes ("daily", "every morning", "every # minutes")',
  yes: 'lib/choices.js: the first word of an answer button that says yes ("yes", "sure")',
  no: 'lib/choices.js: the first word of an answer button that says no ("no", "cancel", "later")',
  nothingNew: 'lib/reporting.js: a whole report that says there is nothing to report ("nothing new", "no changes")',
  because: 'public/company-floor.js, ProjectPlanner.kt: the word between a decision and its reason ("because")',
  noSource: 'public/answer-view.js, AnswerView.kt: a figure\'s source that says there is none ("none", "unknown", "no source")',
  nameEndings: 'public/app.js, BotNames.kt: an ending the language puts on a name ("Alfred" → "Alfredowi"), for a bot\'s name as a link',
  password: 'public/vault.js: a word for "password" before a password typed into a message',
  // The words the Add a task field reads at the end of a task ("Call the bank tomorrow", "invoices every Monday", "pay rent 12 Dec").
  today: 'public/company-floor.js, CompanyFloor.kt: "today"',
  tomorrow: 'public/company-floor.js, CompanyFloor.kt: "tomorrow"',
  notAfter: 'public/company-floor.js, CompanyFloor.kt: the words after which the language\'s word for tomorrow means something else (Spanish "por la mañana", German "am Morgen": the morning)',
  daily: 'public/company-floor.js, CompanyFloor.kt: a rhythm of every day ("daily", "every day")',
  monthly: 'public/company-floor.js, CompanyFloor.kt: a rhythm of every month ("monthly", "every month")',
  every: 'public/company-floor.js, CompanyFloor.kt: the word before a weekday that makes a weekly rhythm ("every" Monday)',
  on: 'public/company-floor.js, CompanyFloor.kt: a word before a weekday or a date that goes with it ("on", "by", "next" Friday)',
  of: 'public/company-floor.js, CompanyFloor.kt: the word between a day and its month ("3rd of January": "of")',
  dayWord: 'public/company-floor.js, CompanyFloor.kt: what follows the number of a day ("3rd", "5日", "5일")',
  sunday: 'public/company-floor.js, CompanyFloor.kt: Sunday, in every form it takes',
  monday: 'public/company-floor.js, CompanyFloor.kt: Monday',
  tuesday: 'public/company-floor.js, CompanyFloor.kt: Tuesday',
  wednesday: 'public/company-floor.js, CompanyFloor.kt: Wednesday',
  thursday: 'public/company-floor.js, CompanyFloor.kt: Thursday',
  friday: 'public/company-floor.js, CompanyFloor.kt: Friday',
  saturday: 'public/company-floor.js, CompanyFloor.kt: Saturday',
  january: 'public/company-floor.js, CompanyFloor.kt: January, as a day is written with it ("12 grudnia")',
  february: 'public/company-floor.js, CompanyFloor.kt: February',
  march: 'public/company-floor.js, CompanyFloor.kt: March',
  april: 'public/company-floor.js, CompanyFloor.kt: April',
  may: 'public/company-floor.js, CompanyFloor.kt: May',
  june: 'public/company-floor.js, CompanyFloor.kt: June',
  july: 'public/company-floor.js, CompanyFloor.kt: July',
  august: 'public/company-floor.js, CompanyFloor.kt: August',
  september: 'public/company-floor.js, CompanyFloor.kt: September',
  october: 'public/company-floor.js, CompanyFloor.kt: October',
  november: 'public/company-floor.js, CompanyFloor.kt: November',
  december: 'public/company-floor.js, CompanyFloor.kt: December',
};
// What the apps read: the words of a decision and of a figure's source, a name's endings, and the Add a task field's days and rhythms.
const WHEN_KINDS = ['today', 'tomorrow', 'notAfter', 'daily', 'monthly', 'every', 'on', 'of', 'dayWord',
  'sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday',
  'january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
// The kinds the apps also read language by language: a word before a weekday or a month and those days and months, and the word for
// tomorrow with the words that make it "morning" (notAfter).
const PAIRED = ['tomorrow', 'notAfter', 'every', 'on', 'sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday',
  'january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const APP_KINDS = ['because', 'noSource', 'nameEndings', 'password', ...WHEN_KINDS];

// One language's phrases: each kind's list of non-empty strings (missing kinds are empty). A broken file is an error:
// test/i18n.test.js reads every one.
function of(lang, dir = i18n.DIR) {
  let raw;
  try { raw = JSON.parse(fs.readFileSync(path.join(dir, lang, 'phrases.json'), 'utf8')); } catch (e) { if (e.code === 'ENOENT') return {}; throw e; }
  const out = {};
  for (const kind of Object.keys(KINDS)) {
    const l = raw[kind];
    if (l !== undefined && (!Array.isArray(l) || l.some((p) => typeof p !== 'string' || !p.trim()))) throw new Error(`${lang}/phrases.json: ${kind} is not a list of phrases`);
    out[kind] = (l || []).map((p) => p.trim());
  }
  return out;
}

const cache = new Map();
// Every offered language's phrases, English's aside: [{ lang, spaced, phrases }].
function all() {
  const key = i18n.offered().join(',');
  if (!cache.has(key)) cache.set(key, i18n.offered().filter((l) => l !== i18n.DEFAULT).map((lang) => ({ lang, spaced: i18n.info(lang).spaced !== false, phrases: of(lang) })));
  return cache.get(key);
}

// One kind's phrases of every offered language but English, each once.
const list = (kind) => [...new Set(all().flatMap((l) => l.phrases[kind] || []))];

// The kinds the apps read, for GET /api/i18n/<code>: each kind's words of every language together, and for the kinds in PAIRED each
// language's own, as "every@pl": a word before a weekday or a month goes with it only in the language of both, so that Turkish "her"
// (every) is not read in "Call her Monday" (English's own words go with any language), and a notAfter word stops only the tomorrow of its
// own language ("tomorrow@es", "notAfter@es": Spanish "por la mañana" is the morning, not tomorrow).
const forApps = () => Object.fromEntries([
  ...APP_KINDS.map((k) => [k, list(k)]),
  ...all().flatMap(({ lang, phrases }) => PAIRED.filter((k) => phrases[k]?.length).map((k) => [`${k}@${lang}`, phrases[k]])),
]);

const EDGE = '[\\p{L}\\p{N}_]';
// A phrase as a regular expression's source (see the top of this file).
function source(phrase) {
  const rest = phrase.endsWith('*');
  const body = (rest ? phrase.slice(0, -1) : phrase).trim().split(/\s+/).map((w) => w.split('#').map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\d+')).join('\\s+');
  return rest ? `${body}${EDGE}*` : body;
}

// One kind's phrases of every offered language but English as one regular expression (flags "iu"), or null when there
// are none. start: only at the start of the text, after any spaces. A spaced language's phrase is a whole word.
function regex(kind, { start = false } = {}) {
  const parts = all().flatMap(({ spaced, phrases }) => (phrases[kind] || []).map((p) => (spaced ? `(?<!${EDGE})${source(p)}(?!${EDGE})` : source(p))));
  if (!parts.length) return null;
  return new RegExp(`${start ? '^\\s*' : ''}(?:${parts.join('|')})`, 'iu');
}

module.exports = { KINDS, APP_KINDS, WHEN_KINDS, PAIRED, of, all, list, forApps, regex, source };
