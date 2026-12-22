// The words and rows every kind of card is written with (lib/cards/index.js): one line, a clipped name, a list, an app's
// name, and a value of a request as rows the owner reads. Nothing here knows a kind.
const { tr } = require('../i18n');

const TEXT_MAX = 160; // the characters of a card's one line
const oneLine = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const clipTo = (s, max) => (s.length > max ? `${s.slice(0, Math.max(max - 1, 0))}…` : s);
// "A", "A and B", "A, B and C".
const listed = (items, lang = 'en') => (items.length < 2 ? items.join('') : tr(lang, '{items} and {last}', { items: items.slice(0, -1).join(', '), last: items.at(-1) }));
// A sentence around a name the owner or a bot chose: the name gives way, clipped with "…", so the line fits.
function around(name, say) {
  const clean = oneLine(name);
  return clipTo(say(clipTo(clean, Math.max(TEXT_MAX - say('').length, 1))), TEXT_MAX);
}
// An app as it is called when its name is not at hand: "gmail" is "Gmail".
const appWord = (slug, lang = 'en') => { const s = oneLine(String(slug ?? '').replace(/[_-]+/g, ' ')); return s ? s[0].toUpperCase() + s.slice(1) : tr(lang, 'an app'); };
// A download's size as the card says it: "14 MB", "650 kB".
const sizeText = (bytes) => (bytes >= 1e6 ? `${Math.max(1, Math.round(bytes / 1e6))} MB` : `${Math.max(1, Math.round(bytes / 1e3))} kB`);

// ---------- a request as rows ----------

// The usual names of a recipient, a subject and a body, as a letter has them. Gmail's own is recipient_email.
const USUAL_ARGUMENTS = new Map(Object.entries({ to: 'To', recipient: 'To', recipients: 'To', recipient_email: 'To', subject: 'Subject', body: 'Text', text: 'Text', message: 'Text' }));
// What the feed's entry holds of an action (the short form): this much of one label and of one value, and this
// many rows.
const LABEL_MAX = 60;
const ROW_MAX = 500;
const ROWS_MAX = 30;
// What a card of the list holds of an action: this many rows, and this many characters of labels and values
// together. A card is drawn whole, by an app and on a phone: what a bot sends must not make one too large to draw.
const CARD_ROWS = 200;
const CARD_CHARS = 100_000;
// A name's words, in lowercase: its letters and digits in any script, with the marks that belong to them, split
// where anything else stands between them and where a small letter or a digit meets a capital. A character that
// draws nothing (a filler, a variation selector) is no letter here, though Unicode files some as one: two names
// that differ only by it read the same, and get their numbers as two that are spelled the same do.
const nameWords = (name) => String(name ?? '').replace(/([\p{Ll}\p{N}])(\p{Lu})/gu, '$1 $2').split(/(?:[^\p{L}\p{M}\p{N}]|\p{Default_Ignorable_Code_Point})+/u).filter(Boolean).map((w) => w.toLowerCase());
// An argument's own name in words, every letter and digit of it: is_html is "Is html", replyTo "Reply to", Imię
// "Imię". Never clipped: two names that differ at their end are two labels. "Value" for a name without either,
// also one of marks alone: an accent with no letter under it is no name to read.
function ownLabel(name, lang = 'en') {
  const s = nameWords(name).join(' ');
  if (!/[\p{L}\p{N}]/u.test(s)) return tr(lang, 'Value');
  const first = String.fromCodePoint(s.codePointAt(0));
  const capital = first.toUpperCase(); // an argument's name is an identifier, which the card's Allow sends back: the same in every language
  return (capital.length === first.length ? capital : first) + s.slice(first.length); // ß stays ß, not "SS"
}
// The labels of arguments that stand side by side, each once, so that no two rows of a card read the same: an
// argument reads by its usual name ("To", "Subject", "Text") while that is free, else by its own name, and where
// that is taken too, by its own name and a number: "Text (2)". A name in words has no bracket, so a numbered
// label is never another argument's: the next number of a name is counted, not searched for, however many
// arguments read the same.
function argumentLabels(names, lang = 'en') {
  const taken = new Set();
  const count = new Map(); // an own name -> how many numbered labels it has
  const usual = { To: tr(lang, 'To'), Subject: tr(lang, 'Subject'), Text: tr(lang, 'Text') };
  return names.map((name) => {
    const own = ownLabel(name, lang);
    let label = [usual[USUAL_ARGUMENTS.get(nameWords(name).join('_'))], own].find((l) => l && !taken.has(l));
    if (!label) {
      const n = (count.get(own) || 1) + 1;
      count.set(own, n);
      label = `${own} (${n})`;
    }
    taken.add(label);
    return label;
  });
}
// An argument's value as text, all of it: a list joined with commas, a nested value as "Name: value" pairs, a file
// by its name. Nothing is left out however deep it is nested: past DEEP levels, which no action's description
// asks for, what is left is written as it was sent, so that neither a word is lost nor the card fails to be made.
const DEEP = 50;
function argumentText(v, depth = 0, lang = 'en') {
  if (v === null || v === undefined) return '';
  if (typeof v === 'boolean') return v ? tr(lang, 'yes') : tr(lang, 'no');
  if (typeof v !== 'object') return String(v).trim();
  if (depth > DEEP) return JSON.stringify(v);
  if (Array.isArray(v)) return v.map((x) => argumentText(x, depth + 1, lang)).filter((t) => t !== '').join(', ');
  const keys = Object.keys(v);
  if (keys.length === 1 && typeof v.$file === 'string') return tr(lang, 'the file {name}', { name: v.$file.trim() }); // botdot puts the file in (connectors.js)
  const labels = argumentLabels(keys, lang);
  const pairs = keys.map((k, i) => `${labels[i]}: ${argumentText(v[k], depth + 1, lang)}`).join(', ');
  return depth ? `(${pairs})` : pairs;
}
// Its card's body: one row per argument, in the order the bot gave them, every argument and every value in full.
// The owner's yes sends the stored arguments, so the card that asks for it leaves none of them out.
// An action of more than CARD_ROWS arguments, or whose rows hold more than CARD_CHARS characters together, is too
// long to show in full: its rows are the first that fit both limits, each whole, with `more: true` beside them.
// "Allow once" would send what no card shows, so such an action cannot be allowed once ('connector-action' in lib/cards/actions.js).
// short: the feed's entry. A label and a value are clipped and rows are left out, and each cut is marked with
// `more: true`, on the row whose label or value was clipped and beside the rows when some were left out: a card
// drawn from it is not all the yes approves. The list's labels stay whole. Returns { rows, more? }.
function actionRows(args, { short = false, lang = 'en' } = {}) {
  const all = args && typeof args === 'object' ? Object.entries(args) : [];
  // Neither form reads more arguments than it can show: a label depends only on the arguments before it.
  const shown = all.slice(0, short ? ROWS_MAX : CARD_ROWS);
  return fitRows(all.length, argumentLabels(shown.map(([name]) => name), lang), shown.map(([, value]) => value), { short, lang });
}
// Rows of these labels and values, of `total` in all, within the card's limits (above).
function fitRows(total, labels, values, { short, lang }) {
  if (!short) {
    const rows = [];
    let room = CARD_CHARS;
    for (const [i, value] of values.entries()) {
      const row = { label: labels[i], value: argumentText(value, 0, lang) };
      room -= row.label.length + row.value.length;
      if (room < 0) break; // this row and every row after it: no value is cut in the middle
      rows.push(row);
    }
    return rows.length < total ? { rows, more: true } : { rows };
  }
  const rows = values.map((value, i) => ({ label: labels[i], value: argumentText(value, 0, lang) }));
  const start = rows.map((r) => (r.label.length > LABEL_MAX || r.value.length > ROW_MAX ? { label: clipTo(r.label, LABEL_MAX), value: clipTo(r.value, ROW_MAX), more: true } : r));
  return total > ROWS_MAX ? { rows: [...start, { label: tr(lang, 'More'), value: tr(lang, '{n} more that this card does not show', { n: total - ROWS_MAX }) }], more: true } : { rows: start };
}
// What a held request's rows show of its body (ADR 247): every bot the Chief names by its id, by its name now
// (nameOf: id -> name or null). The same object when it names no bot, so the yes and its checks keep the body.
const BOT_REF = /^[a-z0-9][a-z0-9_-]{0,79}$/;
function byName(v, nameOf, depth = 0) {
  if (typeof v === 'string') return (BOT_REF.test(v) && nameOf(v)) || v;
  if (!v || typeof v !== 'object' || depth > DEEP) return v;
  const keys = Object.keys(v);
  const out = keys.map((k) => byName(v[k], nameOf, depth + 1));
  if (out.every((x, i) => x === v[keys[i]])) return v;
  return Array.isArray(v) ? out : Object.fromEntries(keys.map((k, i) => [k, out[i]]));
}

// An error the card's answer gives with its own HTTP status.
const refusal = (status, message) => Object.assign(new Error(message), { status });

module.exports = { TEXT_MAX, oneLine, clipTo, listed, around, appWord, sizeText, argumentLabels, actionRows, fitRows, CARD_ROWS, ROWS_MAX, byName, refusal };
