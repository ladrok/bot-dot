// A value tile's alert (ADR 303): the mark the owner asked to be told about ("tell me when it passes 100"), as
// { op: 'above' | 'below' | 'equal' | 'changed', value }. This file only judges a value against a mark: whether it is past it
// (above 100, below 10, equal to "locked", changed from "locked"), or not known. The tile keeps when it passed (dashboard.js),
// and attention.js makes the item (kind `tile`).
const { tr } = require('./i18n');

const OPS = ['above', 'below', 'equal', 'changed'];
const UNUSABLE = /^(unavailable|unknown|none|null|undefined|nan|)$/i; // a state that says there is no value: not a value
const GROUP = '   \''; // what groups the thousands: a space, a no-break space, an apostrophe

// A number from what a tile read: a number, or text that is one ("104", "1 234,5", "1.234,5", "21,5 °C", "45 %", "12 GB"). null when it is not
// one, or cannot be told: "1,234" and "1.234" are a thousand or a decimal, and a wrong guess is a false crossing, so neither is a number
// (a lone separator after a nonzero integer of 1 to 3 digits with exactly three digits after it).
function numberOf(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v !== 'string') return null;
  const m = /^([+-]?)(\d[\d .,'  ]*\d|\d)\s*(?:%|°\s?[CFK]?|[A-Za-zµ]{1,10}(?:\/[A-Za-z]{1,10})?)?$/.exec(v.trim());
  if (!m) return null;
  const body = m[2];
  const seps = [...body].filter((c) => !/\d/.test(c));
  const marks = seps.filter((c) => c === '.' || c === ',');
  const last = marks[marks.length - 1];
  let decimal = null; // the separator that is the decimal point, if one is
  if (marks.length) {
    const count = marks.filter((c) => c === last).length;
    if (count === 1 && marks.length > 1) decimal = last; // "1.234,5": the other kind groups the thousands
    else if (count === 1) {
      const [whole, frac] = body.split(last);
      const grouped = /[   ']/.test(whole);
      if (frac.length === 3 && !grouped && /^[1-9]\d{0,2}$/.test(whole)) return null; // "1,234": a thousand or a decimal, who can tell
      decimal = last;
    } // more than one of the same: they group the thousands
  }
  const [whole, frac = ''] = decimal ? [body.slice(0, body.lastIndexOf(decimal)), body.slice(body.lastIndexOf(decimal) + 1)] : [body, ''];
  if (!/^\d{1,3}(?:[ .,  ']\d{3})+$|^\d+$/.test(whole)) return null; // "12 34": not a number
  if (decimal && !/^\d+$/.test(frac)) return null;
  const n = Number(`${m[1]}${whole.replace(/\D/g, '')}${frac ? `.${frac}` : ''}`);
  return Number.isFinite(n) ? n : null;
}

const norm = (v) => String(v).trim().replace(/\s+/g, ' ').toLowerCase();

// An alert as the Chief or a bot gave it, checked: { op, value }, or null for none (null, false, or nothing). above and below take a
// number, equal and changed a number or a few words.
function clean(a) {
  if (a == null || a === false) return null;
  if (typeof a !== 'object' || Array.isArray(a)) throw new Error('alert: give { "op": "above" | "below" | "equal" | "changed", "value": … }, or null for none');
  const op = OPS.includes(a.op) ? a.op : null;
  if (!op) throw new Error(`alert: op must be one of ${OPS.join(', ')}`);
  if (op === 'above' || op === 'below') {
    const value = numberOf(a.value);
    if (value === null) throw new Error(`alert: "${op}" needs a number as its value (a figure like 100 or "1 234,5", not "1,234", which could be either)`);
    return { op, value };
  }
  const v = a.value;
  const ok = (typeof v === 'number' && Number.isFinite(v)) || (typeof v === 'string' && v.trim() && v.trim().length <= 40 && !UNUSABLE.test(v.trim())) || typeof v === 'boolean';
  if (!ok) throw new Error(`alert: "${op}" needs a value to compare with: a number or a few words (up to 40 characters)`);
  return { op, value: typeof v === 'string' ? v.trim() : v };
}

// Whether a value is past the mark: true or false, or null when it is no value to judge (nothing, a state that says it is unknown or
// unavailable, a list or an object, or for above and below text that is no number). A gap is not a crossing.
function past(alert, v) {
  if (!alert || v == null || typeof v === 'object' || UNUSABLE.test(String(v).trim())) return null;
  if (alert.op === 'above' || alert.op === 'below') {
    const n = numberOf(v);
    if (n === null) return null;
    return alert.op === 'above' ? n > alert.value : n < alert.value;
  }
  const a = numberOf(v);
  const b = numberOf(alert.value);
  const same = a !== null && b !== null ? a === b : norm(v) === norm(alert.value);
  return alert.op === 'equal' ? same : !same;
}

// The alert in words for the tile's menu, in the owner's language ("Alerts above 100").
function words(alert, lang = 'en') {
  const value = String(alert.value);
  if (alert.op === 'above') return tr(lang, 'Alerts above {value}', { value });
  if (alert.op === 'below') return tr(lang, 'Alerts below {value}', { value });
  if (alert.op === 'equal') return tr(lang, 'Alerts when it is {value}', { value });
  return tr(lang, 'Alerts when it changes from {value}', { value });
}

// The value as a record may say it: only a number is quoted, as the number it is read as, since what a tile reads can be anyone's words.
const quoted = (v) => { const n = numberOf(v); return n === null ? null : String(n); };

// The item's text for a look (English; the look writes the owner's language): a record, with no word of what the tile read but a number.
// now: the value that passed the mark, as `quoted` gave it, or null.
function itemText(title, alert, now) {
  const mark = String(alert.value);
  const t = String(title);
  if (alert.op === 'above') return `Board tile "${t}" is ${now} (above ${mark})`;
  if (alert.op === 'below') return `Board tile "${t}" is ${now} (below ${mark})`;
  if (alert.op === 'equal') return `Board tile "${t}" is now ${quoted(alert.value) === null ? `"${mark}"` : mark}`;
  return `Board tile "${t}" changed from ${quoted(alert.value) === null ? `"${mark}"` : mark}${now === null ? '' : ` to ${now}`}`;
}

module.exports = { OPS, numberOf, clean, past, words, itemText, quoted };
