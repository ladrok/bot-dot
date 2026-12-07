// The Company's home as an office floor (#672, ADR 110): the rules of who sits where. This file draws nothing
// (company-home.js does):
//   - a room per team: its lead at the head, the team's asks as one count on the lead, the members that work or ask
//     at a desk (asks first), the idle ones as heads on a bench; a room of more than four bots spans two columns.
//   - only the project's own bots: those of its teams. A bot of the account in none of them is not on it (#816).
//   - a team's objective: the objective of the team's colour.
//   - "@Bot text" in Add a task: that bot's task.
//   - how each objective is shown (#690): its display, its pace against the line to the target, its chart.
// A plain <script>, as window.CompanyFloor; the tests load it with require.

(function (root) {

// A room of more than this many bots spans two columns of the floor.
const WIDE = 4;

// How a bot sits: 'asks' while something of it waits for the owner, 'working' while a run of it goes, else 'idle'.
// info.asks(id): how many things of the bot wait for the owner (its question, its cards); info.working(id).
const seatOf = (b, info) => (info.asks(b.id) > 0 ? 'asks' : info.working(b.id) ? 'working' : 'idle');

// One team's room: { team, lead, count, desks, bench, wide, solo }. lead: its lead bot, with `seat`; count: what the
// team's bots wait on, all of it, shown on the lead; desks: the other bots that ask or work, those that ask first;
// bench: the idle ones. Bots the team names that are gone are left out; a team left with none has no room.
function room(team, bots, info) {
  const byId = new Map(bots.map((b) => [b.id, b]));
  const members = (team.bots || []).map((id) => byId.get(id)).filter(Boolean).map((b) => ({ ...b, seat: seatOf(b, info) }));
  if (!members.length) return null;
  const lead = members.find((b) => b.id === team.lead) || members[0];
  const others = members.filter((b) => b !== lead);
  const count = members.reduce((n, b) => n + info.asks(b.id), 0);
  return {
    team, lead, count,
    desks: [...others.filter((b) => b.seat === 'asks'), ...others.filter((b) => b.seat === 'working')],
    bench: others.filter((b) => b.seat === 'idle'),
    wide: members.length > WIDE,
    solo: members.length === 1,
  };
}

// The floor: { rooms }, one per team, in the company's order. The account's other bots belong to no project: they
// stay in Bots and are not drawn on any project's floor (#816).
function floor(company, bots, info) {
  return { rooms: (company?.teams || []).map((t) => room(t, bots, info)).filter(Boolean) };
}

// A team's objective: the one of its colour (a new team and a new objective take the same colours in the same order),
// or null.
const objectiveOf = (team, objectives) => (objectives || []).find((o) => o.color && team?.color && o.color.toLowerCase() === team.color.toLowerCase()) || null;

// ---------- a day or a rhythm at the end of a task (#1890) ----------
// "Call the bank tomorrow", "@Bookkeeper invoices every Monday", "pay rent 12 Dec": one phrase at the very end of the task
// is a day or a rhythm. Today, tomorrow, a weekday (its next day, never today), a day and its month (the next one), daily,
// monthly, and every <weekday>. The words are English's, here, and those of every other offered language
// (lib/i18n/<code>/phrases.json, ADR 280, which the page and the phones get with the dictionary): no Intl, so the phones'
// CompanyFloor.kt reads the same words the same way (test/fixtures/quick-add-cases.json is both's table).
const EN = {
  today: ['today'], tomorrow: ['tomorrow', 'tmrw'], notAfter: [], daily: ['daily', 'every day', 'everyday'], monthly: ['monthly', 'every month'],
  every: ['every', 'each'], on: ['on', 'by', 'next', 'this'], of: ['of'], dayWord: ['st', 'nd', 'rd', 'th'],
  sunday: ['sunday'], monday: ['monday', 'mon'], tuesday: ['tuesday', 'tue', 'tues'], wednesday: ['wednesday'], thursday: ['thursday', 'thu', 'thur', 'thurs'],
  friday: ['friday', 'fri'], saturday: ['saturday'],
  january: ['january', 'jan'], february: ['february', 'feb'], march: ['march', 'mar'], april: ['april', 'apr'], may: ['may'], june: ['june', 'jun'],
  july: ['july', 'jul'], august: ['august', 'aug'], september: ['september', 'sep', 'sept'], october: ['october', 'oct'], november: ['november', 'nov'],
  december: ['december', 'dec'],
};
const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
// Letters are compared one UTF-16 unit to one, so a place in the folded text is a place in the typed one: a dotted or
// dotless i is i (Turkish "İ", "ı"), a curly apostrophe is a straight one.
const fold = (s) => { let out = ''; for (let i = 0; i < s.length; i++) { const c = s[i]; const l = c === 'İ' || c === 'ı' ? 'i' : c === '’' ? "'" : c.toLowerCase(); out += l.length === 1 ? l : c; } return out; };
const norm = (s) => fold(String(s || '')).replace(/\s+/g, ' ').trim();
const isSpace = (c) => /\s/.test(c);
const isAlnum = (c) => /[\p{L}\p{Nd}]/u.test(c);
const isDigit = (c) => c >= '0' && c <= '9';
// Chinese and Japanese letters: written without spaces, so a word there may stand against its neighbour.
const isCjk = (c) => { const n = (c || '\0').charCodeAt(0); return (n >= 0x3040 && n <= 0x30ff) || (n >= 0x3400 && n <= 0x4dbf) || (n >= 0x4e00 && n <= 0x9fff) || (n >= 0xf900 && n <= 0xfaff); };
// One kind's phrases, English's and the other languages', folded, the longest first.
const folded = (list) => [...new Set(list.map(norm).filter(Boolean))].sort((a, b) => b.length - a.length);
const wordsOfKind = (words, k) => (Array.isArray(words?.[k]) ? words[k].filter((p) => typeof p === 'string') : []);
function listsOf(words) {
  const out = {};
  for (const k of Object.keys(EN)) out[k] = folded([...EN[k], ...wordsOfKind(words, k)]);
  return out;
}
// The words of each language but English, by language: { pl: { every: [...], monday: [...] } } (the "every@pl" kinds of the words
// the server hands out); null when it hands out none (an older server: every language's words then go with any).
function groupsOf(words) {
  const groups = {};
  for (const key of Object.keys(words || {})) {
    const at = key.indexOf('@');
    if (at > 0) (groups[key.slice(at + 1)] ||= {})[key.slice(0, at)] = folded(wordsOfKind(words, key));
  }
  return Object.keys(groups).length ? groups : null;
}
// The words of the languages that write `kind` as f[start, end): English's own always, and each language's that has it so; null when the
// words are not by language (an older server: all of them go together).
function langsOf(f, start, end, kind, groups) {
  if (!groups) return null;
  const text = norm(f.slice(start, end));
  return Object.values(groups).filter((g) => (g[kind] || []).includes(text));
}
// The `every` and `on` words that go with the weekday or month `kind` written as f[start, end), and the `notAfter` words that stop the
// tomorrow written so: English's, and those of each language that writes it so, or all of them when the words are not by language.
// "Call her Monday": Turkish "her" is not with "Monday".
function pairedWith(f, start, end, kind, L, groups) {
  const langs = langsOf(f, start, end, kind, groups);
  if (!langs) return { every: L.every, on: L.on, notAfter: L.notAfter };
  return {
    every: folded([...EN.every, ...langs.flatMap((g) => g.every || [])]),
    on: folded([...EN.on, ...langs.flatMap((g) => g.on || [])]),
    notAfter: folded(langs.flatMap((g) => g.notAfter || [])),
  };
}
const skipSpaces = (f, i) => { while (i > 0 && isSpace(f[i - 1])) i--; return i; };
// Where `p` starts when `f` ends with it at `end` (a space in `p` is any run of spaces), or -1.
function endsAt(f, end, p) {
  let i = end;
  for (let j = p.length; j > 0; j--) {
    if (p[j - 1] === ' ') { if (i === 0 || !isSpace(f[i - 1])) return -1; i = skipSpaces(f, i); } else { if (i === 0 || f[i - 1] !== p[j - 1]) return -1; i--; }
  }
  return i;
}
// The start of the longest phrase of `list` that ends at `end`, as a word of its own (it starts a word, or against Chinese or
// Japanese letters), or -1. `bare`: with no word boundary before it (a day's "th" after its number).
function find(f, end, list, bare = false) {
  let best = -1;
  for (const p of list) {
    const s = endsAt(f, end, p);
    if (s < 0 || (best >= 0 && s >= best)) continue;
    if (!bare && s > 0 && isAlnum(f[s - 1]) && !isCjk(f[s - 1]) && !isCjk(p[0])) continue;
    best = s;
  }
  return best;
}
// The start of a phrase of `list` that stands before `i`, apart from it by a space (or against it in Chinese or Japanese), or -1.
function before(f, i, list) {
  const e = skipSpaces(f, i);
  const s = find(f, e, list);
  return s >= 0 && (e < i || isCjk(f[e - 1]) || isCjk(f[i])) ? s : -1;
}
// The earliest start of a phrase of any of `kinds` ending at `end`: { start, at } (the kind's place in `kinds`), or null.
function longest(f, end, L, kinds) {
  let best = null;
  kinds.forEach((k, at) => { const s = find(f, end, L[k]); if (s >= 0 && (!best || s < best.start)) best = { start: s, at }; });
  return best;
}
// A day number of one or two digits that ends at `end`: { start, n } or null.
function digitsAt(f, end) {
  let s = end;
  while (s > 0 && isDigit(f[s - 1]) && end - s < 2) s--;
  if (s === end || (s > 0 && isDigit(f[s - 1]))) return null;
  return { start: s, n: Number(f.slice(s, end)) };
}
// The day `n` of month `m` (1-12) that comes next from `today` (today itself counts); 29 February waits for a leap year.
function nextDate(today, m, n) {
  const y = Number(today.slice(0, 4));
  for (let k = 0; k <= 8; k++) {
    const d = new Date(Date.UTC(y + k, m - 1, n, 12));
    if (d.getUTCMonth() !== m - 1 || d.getUTCDate() !== n) continue;
    const day = d.toISOString().slice(0, 10);
    if (day >= today) return day;
  }
  return '';
}
const plusDays = (day, n) => { const d = new Date(`${day}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
// The phrase at the end of `body`: { start, due, repeat } or null. `when`: { today, words, due, repeat } (what the owner already
// picked by hand: a phrase for it is not read).
function phraseAt(body, when) {
  const f = fold(body);
  const L = listsOf(when.words);
  const groups = groupsOf(when.words);
  const end = f.length;
  const dow = new Date(`${when.today}T12:00:00Z`).getUTCDay();
  const ons = (s, on) => { for (let n = 0; n < 2; n++) { const b = before(f, s, on); if (b < 0) break; s = b; } return s; };
  // A weekday, with "every" before it: a weekly rhythm, else its next day.
  const wd = longest(f, end, L, WEEKDAYS);
  if (wd) {
    const w = pairedWith(f, wd.start, end, WEEKDAYS[wd.at], L, groups);
    const s = ons(wd.start, w.on);
    const every = before(f, s, w.every);
    if (every >= 0) return { start: every, due: '', repeat: { every: 'week', days: [wd.at] } };
    return { start: s, due: plusDays(when.today, ((wd.at - dow + 6) % 7) + 1), repeat: null };
  }
  // A day and its month: "Dec 12", "3rd of January", "12. Dezember", "12月5日".
  let date = null;
  const suffix = find(f, end, L.dayWord, true);
  const first = digitsAt(f, suffix >= 0 ? suffix : end) || (suffix >= 0 ? digitsAt(f, end) : null);
  if (first) {
    const p = first.start;
    const e = skipSpaces(f, p);
    const m = longest(f, e, L, MONTHS);
    if (m && (e < p || isCjk(f[e - 1]) || isCjk(f[p]))) date = { start: m.start, month: m.at + 1, day: first.n, on: pairedWith(f, m.start, e, MONTHS[m.at], L, groups).on };
  }
  if (!date) {
    const m = longest(f, end, L, MONTHS);
    if (m) {
      const on = pairedWith(f, m.start, end, MONTHS[m.at], L, groups).on;
      let e = skipSpaces(f, m.start);
      const of = find(f, e, L.of);
      if (of >= 0 && e > of) e = skipSpaces(f, of);
      if (e > 0 && f[e - 1] === '.') e--;
      const dw = find(f, e, L.dayWord, true);
      const d = digitsAt(f, dw >= 0 ? dw : e);
      if (d) date = { start: d.start, month: m.at + 1, day: d.n, on };
    }
  }
  if (date) {
    const day = nextDate(when.today, date.month, date.day);
    return day ? { start: ons(date.start, date.on), due: day, repeat: null } : null;
  }
  const word = longest(f, end, L, ['today', 'tomorrow', 'daily', 'monthly']);
  if (!word) return null;
  // Spanish "mañana" and German or Dutch "morgen" are the morning too: not tomorrow after the words that make it one ("por la mañana").
  if (word.at === 1 && before(f, word.start, pairedWith(f, word.start, end, 'tomorrow', L, groups).notAfter) >= 0) return null;
  return [
    { start: word.start, due: when.today, repeat: null },
    { start: word.start, due: plusDays(when.today, 1), repeat: null },
    { start: word.start, due: '', repeat: { every: 'day' } },
    { start: word.start, due: '', repeat: { every: 'month' } },
  ][word.at];
}

// The task the owner typed: { text, bot, due, repeat, match }.
//   - "@Bot text": the bot whose name follows the @ (the longest that fits, any case), and the rest as the task. Anything else
//     is the owner's own task, bot null.
//   - With `when` ({ today: "2026-12-06" on the owner's calendar, words: what lib/i18n/phrases.js hands out, the page's own
//     I18n.phrases when left out, due and repeat: what the owner picked by hand, skip: the words they dropped }), a day or a
//     rhythm at the end of the task is read out of it: `text` is the task without those words, `due` ("" for none), `repeat`
//     (null for none), and `match` the [start, end) of the words in `input`. What was picked by hand wins: words for it are
//     left in the text. Words the owner dropped (`skip`) are left too, and a phrase that would leave no task is no phrase.
function task(input, bots, when = null) {
  const raw = String(input || '');
  const typed = raw.trim();
  const lead = typed ? raw.indexOf(typed) : 0;
  let text = typed;
  let bot = null;
  let at = lead;
  if (typed.startsWith('@')) {
    const after = typed.slice(1);
    const fits = (bots || [])
      .filter((b) => b.name && after.toLowerCase().startsWith(b.name.toLowerCase()) && /^(\s|$)/.test(after.slice(b.name.length)))
      .sort((a, b) => b.name.length - a.name.length)[0];
    const tail = fits ? after.slice(fits.name.length) : '';
    if (fits && tail.trim()) { text = tail.trim(); bot = fits.id; at = lead + 1 + fits.name.length + (tail.length - tail.trimStart().length); }
  }
  const out = { text, bot, due: '', repeat: null, match: null };
  if (!when?.today || !text) return out;
  const found = phraseAt(text, { ...when, words: when.words ?? pageWords() });
  if (!found) return out;
  if ((found.due && when.due) || (found.repeat && when.repeat)) return out;
  const rest = text.slice(0, found.start).replace(/[\s,;:]+$/, '');
  if (!rest || (when.skip && norm(text.slice(found.start)) === norm(when.skip))) return out;
  return { text: rest, bot, due: found.due, repeat: found.repeat, match: [at + found.start, at + text.length] };
}
// What adding `input` gives, with what the owner picked by hand (`picked`: { due, repeat }): the task, and the day and the rhythm
// that were picked, else those read out of the words (`task()` leaves words for a pick in the text); `read`: the words that were
// understood, as typed ("" for none). The Add row's preview and what it sends are this one thing.
function adding(input, bots, picked = {}, when = {}) {
  const t = task(input, bots, { ...when, due: picked?.due || '', repeat: picked?.repeat || null });
  return { ...t, due: picked?.due || t.due, repeat: picked?.repeat || t.repeat, read: t.match ? String(input).slice(t.match[0], t.match[1]) : '' };
}
// Opening When over typed words takes them over: { input, due, repeat }. The day and rhythm that were read become the owner's picks and the
// words leave the typed text (the "@Bot" stays), so the picks of When act on them: flipping a weekday, Weekly and None work on what was
// read, and None is no rhythm though the words said one. With nothing read, the picks stay as they were and the text too.
function takeOver(input, bots, picked = {}, when = {}) {
  const a = adding(input, bots, picked, when);
  if (!a.read) return { input: String(input || ''), due: picked?.due || '', repeat: picked?.repeat || null };
  return { input: String(input).slice(0, a.match[0]).replace(/[\s,;:]+$/, ''), due: a.due, repeat: a.repeat };
}
// A When control acts on the pick the typed words were taken over into, whenever they were typed (a menu left open while the owner types
// must not act on a rhythm it never took over): the words are taken over first, then `change(due, repeat)` gives the new { due, repeat }.
// { input, due, repeat }: the text left, and the pick.
function whenChange(input, bots, picked = {}, when = {}, change = (due, repeat) => ({ due, repeat })) {
  const t = takeOver(input, bots, picked, when);
  const next = change(t.due, t.repeat);
  return { input: t.input, due: next.due, repeat: next.repeat };
}
const pageWords = () => { try { return typeof I18n !== 'undefined' && I18n.phrases && typeof I18n.phrases === 'object' ? I18n.phrases : {}; } catch (e) { return {}; } };

// ---------- how an objective is shown (#690) ----------
const DAYS = 90;
// The owner's or the Chief's pick, else a pace chart for an objective with a target and its status for one without.
const displayOf = (o) => (['pace', 'bar', 'status'].includes(o?.display) ? o.display : o?.target > 0 ? 'pace' : 'status');

// Where an objective with a target stands against the straight line from 0 on day 1 to `target` on day 90: 'ahead'
// once it is a tenth of the target past the line (or past it at all on day 1, when the line is at 0), 'on' at or past
// the line, else 'behind'. null without a target or a day.
function pace(o, day) {
  if (!(o?.target > 0) || !day) return null;
  const expected = (o.target * (Math.min(day, DAYS) - 1)) / (DAYS - 1);
  const state = o.current >= expected + o.target / 10 || (expected === 0 && o.current > 0) ? 'ahead' : o.current >= expected ? 'on' : 'behind';
  return { state, expected };
}

// The pace chart in a box of 0..100 both ways (y down, as SVG draws it): `line`, the pace from 0 on day 1 to the
// target on day 90; `actual`, the points of the objective's history up to today and `current` today; `ticks`, the x of
// days 30, 60 and 90. The top of the box is the target or the highest value, whichever is more.
function chart(o, day) {
  const today = Math.max(1, Math.min(day || 1, DAYS));
  const points = [...(o.history || []).filter((h) => h.day < today), { day: today, value: o.current }];
  const top = Math.max(o.target, ...points.map((p) => p.value)) || 1;
  const x = (d) => ((d - 1) / (DAYS - 1)) * 100;
  const y = (v) => 100 - (Math.max(0, v) / top) * 100;
  return {
    line: [x(1), y(0), x(DAYS), y(o.target)],
    actual: points.map((p) => [x(p.day), y(p.value)]),
    ticks: [30, 60, 90].map((d) => ({ day: d, x: x(d) })),
  };
}

// Day 1 of a running company, when an objective's chart would be a flat line: the home shows where it starts instead.
const firstDay = (company) => company?.phase === 'running' && (company.day || 0) <= 1;
// The date of the first check-in (day 30), from the day the company started.
const checkinDate = (startedAt) => (startedAt ? new Date(new Date(startedAt).getTime() + 29 * 86_400_000) : null);
// How many of an objective's steps are done.
const stepsDone = (o) => (o?.steps?.length ? o.steps.filter((x) => x.done).length : 0);

// A decision as the owner types it (#694): "Launch in Polish first because most users are Polish" is the decision and
// its reason, split at the first "because" or dash between words, or another offered language's word for it (its
// lib/i18n/<code>/phrases.json `because`, ADR 280: Polish "bo", "ponieważ"; the page's come with its dictionary,
// I18n.phrases). { text, why }.
const pageBecause = () => { try { return typeof I18n !== 'undefined' && Array.isArray(I18n.phrases?.because) ? I18n.phrases.because : []; } catch (e) { return []; } };
const escapeRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
function decision(input, because = pageBecause()) {
  const typed = String(input || '').replace(/\s+/g, ' ').trim();
  const words = ['because', ...because.filter((w) => typeof w === 'string' && w.trim()).map(escapeRe)];
  const m = new RegExp(`^(.+?)\\s+(?:${words.join('|')}|[—–-])\\s+(.+)$`, 'iu').exec(typed);
  return m ? { text: m[1].replace(/[,;:]$/, '').trim(), why: m[2] } : { text: typed, why: '' };
}

const api = { WIDE, room, floor, objectiveOf, task, adding, takeOver, whenChange, seatOf, decision, displayOf, pace, chart, firstDay, checkinDate, stepsDone };
if (typeof module === 'object' && module.exports) module.exports = api;
else root.CompanyFloor = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
