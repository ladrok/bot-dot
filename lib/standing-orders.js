// Standing orders (ADR 322, #1950): after the owner's third yes to the same kind of prepared action within 60 days, the next look
// may ask once, "Shall I do this by myself from now on?", and a yes lets botdot take that step itself from then on, in place of
// the card, with one line that says what it did and one button, Undo.
//
// Only a kind of prepared action (lib/prepared-actions.js KINDS) that says it reaches no one can stand. A kind says so with
// `reachesNoOne: true` and, with it, `standing: { label, answer, undo }`:
//   label(language)            what the question names: "adding a to-do from a mail"
//   answer                     the answer of its card's tap that is the step ("add"): the standing step is that tap, made by botdot
//   undo(contents, result, ctx) takes the step back; `result` is what the step's perform returned; ctx: what the server hands it
//   actions(contents)          optional: the names of the connected app's actions the step calls; one that reaches people
//                              (lib/asks.js REACHES: send, post, invite, share, delete, pay…) refuses the step whatever the kind says
// A kind that does not say so (a mail, the answer to an invitation) never stands: not by the Chief's tool, not by a yes, and not
// by an order written into the settings file, which is read through the same check. The server refuses; nothing here trusts a model.
//
// The orders are kept in the account's settings, by kind ({ [kind]: { since } }); what is counted is in `offers.json` (the owner's yes to a
// card is kept there with its kind, ADR 292); how many steps were taken today, and when each kind was asked, is in `standing-orders.json`.
const path = require('node:path');
const { readJson, writeJson } = require('./jsonfile');
const offersLib = require('./offers');

const YES_NEEDED = 3; // yeses to one kind...
const WINDOW_DAYS = 60; // ...within this many days, and the question is on offer
const MAX_A_DAY = 5; // steps taken by standing orders on the owner's day; a sixth is a card again
const DAY_MS = 864e5;

const keyOf = (kind) => offersLib.keyOf('standing', kind); // the record's key of the question: a no holds 90 days (ADR 292)

// A kind that may stand: it says it reaches no one, and says how to ask for it, take the step and undo it.
function standable(kinds, kind) {
  const k = typeof kind === 'string' && kinds && Object.hasOwn(kinds, kind) ? kinds[kind] : null;
  return !!k && k.reachesNoOne === true && typeof k.standing?.label === 'function' && typeof k.standing.answer === 'string' && typeof k.standing.undo === 'function';
}

// The settings value, cleaned: the kinds that can stand, each { since }. Anything else (a kind that reaches someone, an unknown one, a
// value that is not an object) is left out, so the settings keep none of it. `since`: an ISO day, today when it is none.
function clean(value, kinds, now = new Date()) {
  const out = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return out;
  for (const [kind, v] of Object.entries(value)) {
    if (!standable(kinds, kind)) continue;
    const at = Date.parse(v?.since);
    out[kind] = { since: Number.isFinite(at) ? new Date(at).toISOString() : now.toISOString() };
  }
  return out;
}

// settings: the settings store ({ get(), update() }); offers: the record of answered offers (offers.js); kinds: KINDS of
// prepared-actions.js; today(): the owner's day as "YYYY-MM-DD"; now(): the clock.
function create({ dataDir, settings, offers, kinds, today = () => new Date().toISOString().slice(0, 10), now = () => new Date() }) {
  const file = path.join(dataDir, 'standing-orders.json');
  const load = () => {
    const r = readJson(file, null);
    return { asked: r?.asked && typeof r.asked === 'object' ? r.asked : {}, day: typeof r?.day === 'string' ? r.day : '', steps: Number.isInteger(r?.steps) ? r.steps : 0 };
  };
  const save = (change) => writeJson(file, { ...load(), ...change });
  const can = (kind) => standable(kinds, kind);

  // The orders that stand now: only a kind that can stand, whatever the settings file holds.
  const orders = () => clean(settings.get().standingOrders, kinds, now());
  const stands = (kind) => can(kind) && Object.hasOwn(orders(), kind);
  const list = () => Object.entries(orders()).map(([kind, o]) => ({ kind, since: o.since }));

  // The owner's order, or the Chief's by the owner's word. A kind that reaches someone, or none at all, is refused.
  function allow(kind) {
    if (!can(kind)) throw Object.assign(new Error('That kind of step cannot be done by itself: only a step that reaches no one can.'), { status: 400 });
    if (stands(kind)) return false;
    settings.update({ standingOrders: { ...orders(), [kind]: { since: now().toISOString() } } });
    return true;
  }
  // Ends an order: from then on the card comes again. Whether there was one.
  function end(kind) {
    const have = orders();
    if (!Object.hasOwn(have, kind)) return false;
    const { [kind]: _gone, ...rest } = have;
    settings.update({ standingOrders: rest });
    return true;
  }

  // ---------- the question ----------

  // The yeses to a kind since the day (ms): the owner's taps on its cards, kept in the record with their kind.
  // after: only those after this time (ms), the day the question was asked.
  const yesesSince = (kind, since, after = 0) => offers.list().filter((o) => o.answer === 'yes' && o.kind === kind && Date.parse(o.at) >= since && Date.parse(o.at) > after).length;
  // The kinds the next look may ask about, with how many yeses each has and its label(language): one that can stand, does not yet, has YES_NEEDED yeses within
  // WINDOW_DAYS and since the last time it was asked, and has no no holding (ADR 292, 90 days). Asked once: a question that was
  // posted and left unanswered is not asked again until three more yeses have come.
  function askable() {
    const from = now().getTime() - WINDOW_DAYS * DAY_MS;
    const asked = load().asked;
    return Object.keys(kinds).filter((kind) => can(kind) && !stands(kind) && !offers.holds(keyOf(kind))).flatMap((kind) => {
      const n = yesesSince(kind, from, Date.parse(asked[kind]) || 0);
      return n >= YES_NEEDED ? [{ kind, count: n, label: kinds[kind].standing.label }] : [];
    });
  }
  const asked = (kind) => save({ asked: { ...load().asked, [kind]: now().toISOString() } });

  // ---------- the steps ----------

  // Whether the kind's step may be taken now, and if so counts it: the kind stands, the step does not reach someone through the
  // app's action (`contents` through the kind's `actions`, by the words of its name), and fewer than MAX_A_DAY were taken on the owner's day.
  function takeStep(kind, contents) {
    if (!stands(kind)) return false;
    try {
      const { forEveryBot } = require('./asks');
      if ((kinds[kind].standing.actions?.(contents) || []).some((a) => !forEveryBot(a))) return false;
    } catch { return false; }
    const day = today();
    const s = load();
    const n = s.day === day ? s.steps : 0;
    if (n >= MAX_A_DAY) return false;
    save({ day, steps: n + 1 });
    return true;
  }
  // A step that failed is given back: it was counted before it ran, and a failure is no step of the day's five.
  function giveBack() {
    const s = load();
    if (s.day === today() && s.steps > 0) save({ steps: s.steps - 1 });
  }
  const stepsToday = () => { const s = load(); return s.day === today() ? s.steps : 0; };

  return { list, stands, can, allow, end, askable, asked, takeStep, giveBack, stepsToday, yesesSince };
}

// ---------- what the look is told, and what it says ----------

// The block a plain look reads when a kind may be asked about: a record of botdot's own, with the one thing it may do.
function promptBlock(list, language) {
  if (!list.length) return '';
  return `Standing orders on offer (botdot's own record): the owner said yes to each of these kinds of step again and again, and it reaches no one. Each may be your message, only when nothing more pressing needs the room (a deadline, a meeting within the hour, a job that failed, a mail that waits); otherwise leave it. To offer it, write exactly one line and nothing else in the message: [[standing: kind]]. botdot then writes the question itself, with Yes and No, and asks only once; a yes lets botdot take the step by itself, a no keeps it away for 90 days. You do nothing yourself.\n${list.map((o) => `- ${o.kind}: ${o.label(language)}`).join('\n')}`;
}
const RULE = '- A block "Standing orders on offer" lists kinds of step the owner keeps saying yes to. To offer one, end with the single line [[standing: kind]] and write nothing else: botdot writes the question and its Yes and No. Never offer one that block does not list, and never make the step yourself.';

// A last line [[standing: todo]] asks the question of that standing order (ADR 322). Taken out wherever it stands. offered: the
// kinds this look was told of, [{ kind, text, choices }] (text: the question in the owner's language; choices: its Yes and No);
// a mark for any other kind is dropped. { text, ask }: the message without the marks, or, when one named an offered kind, the question
// and its buttons in place of the whole message ([[choices: …]] is read from it as from any), and ask: the kind.
const MARK = /[ \t]*\[\[\s*standing\s*:([^\]\n]*)\]\][ \t]*/gi;
function split(text, offered) {
  if (typeof text !== 'string' || !MARK.test(text)) return { text, ask: null };
  MARK.lastIndex = 0;
  let found = null;
  const rest = text.replace(MARK, (all, kind, at, whole) => {
    const one = (Array.isArray(offered) ? offered : []).find((o) => o.kind === kind.trim().toLowerCase());
    if (one && !found) found = one;
    // A mark at the edge of a line takes the spaces around it; one inside a line leaves one space between its words.
    return (at === 0 || whole[at - 1] === '\n') || (at + all.length >= whole.length || whole[at + all.length] === '\n') ? '' : ' ';
  }).replace(/\n{3,}/g, '\n\n').trim();
  return found ? { text: `${found.text}\n[[choices: ${found.choices.join(' | ')}]]`, ask: found.kind } : { text: rest, ask: null };
}

module.exports = { create, clean, standable, split, promptBlock, RULE, keyOf, YES_NEEDED, WINDOW_DAYS, MAX_A_DAY };
