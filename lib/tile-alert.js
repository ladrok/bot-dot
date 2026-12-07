// A value tile's alert (ADR 303): the mark the owner asked to be told about ("tell me when it passes 100"), as
// { op: 'above' | 'below' | 'equal' | 'changed', value, unit? } (unit: the mark's own, "GB", "%", only when it was given with one). This file only judges a value against a mark: whether it is past it
// (above 100, below 10, equal to "locked", changed from "locked"), or not known. The tile keeps when it passed (dashboard.js),
// and attention.js makes the item (kind `tile`).
const { tr } = require('./i18n');

const OPS = ['above', 'below', 'equal', 'changed'];
// a state that says there is no value: not a value (a placeholder for a missing one is no change either)
const UNUSABLE = /^(unavailable|unknown|none|null|undefined|nan|n\/a|#n\/a|n\.a\.|na|no data|-+|—|–|\?|…|\.{2,}|)$/i;
const CURRENCY = '€$£¥₽₴₺₹₿¢'; // a symbol in front of the number: "€40"
// The units a number may carry (ADR 303), lower case: a unit is kept as the reading's own and the Board judges only readings in the same one. Left out on
// purpose: every lone letter that is also a magnitude (k, m, b, g, t: "1.2k", "3M", "2B") and every other word, since the number would be read without
// what it counts, and a wrong number is a false crossing.
const UNITS = new Set(('ms s sec secs min mins h hr hrs d day days w wk week weeks µs us ns '
  + 'kb mb gb tb pb kib mib gib tib bit bits kbit mbit gbit kbps mbps gbps '
  + 'w kw mw wh kwh v mv a ma ah mah hz khz mhz ghz mm cm km kg mg l ml dl pa hpa kpa bar mbar psi rpm db dbm lux ppm pcs pc '
  + 'eur usd gbp pln chf jpy cny czk sek nok dkk cad aud nzd huf ron bgn uah try rub inr brl mxn zar krw sgd hkd ils aed btc eth zł zl kč kr').split(' '));
const unitPart = (u) => UNITS.has(u.toLowerCase()) || (u.length === 1 && CURRENCY.includes(u));

// A reading as { n, unit } from what a tile read: a number, or text that is one ("104", "1 234,5", "1.234,5", "21,5 °C", "45 %", "€40", "12 GB"). null when it
// is not one, or cannot be told: "1,234" and "1.234" are a thousand or a decimal, "1.2k" is 1200, "3-5" is a range, "about 40" a guess, "10:30" a time,
// and a wrong guess is a false crossing, so none of them is a number (a lone separator after a nonzero integer of 1 to 3 digits with exactly three digits
// after it). unit: '' for none, else the unit as written ("%", "GB", "€", "EUR"): a value is judged only against one in the same unit, since 5 GB is
// not 5000 MB (the Board starts again from a new baseline when it changes).
function readOf(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? { n: v, unit: '' } : null;
  if (typeof v !== 'string') return null;
  const m = /^([+-]?)([€$£¥₽₴₺₹₿¢]?)\s*([+-]?)(\d[\d .,'  ]*\d|\d)\s*(.*)$/.exec(v.trim().replace(/−/g, '-'));
  if (!m) return null;
  if (m[1] && m[3]) return null; // "--5"
  if (m[3] && !m[2]) return null;
  const tail = m[5].replace(/\s+/g, ' ');
  let unit = m[2];
  if (tail) {
    if (unit) return null; // "€40 EUR"
    if (tail === '%') unit = '%';
    else if (/^°\s?[CFK]?$/.test(tail)) unit = tail.replace(/\s/g, '');
    else if (tail.length <= 12 && tail.split('/').length <= 2 && tail.split('/').every((u) => u.length > 0 && unitPart(u))) unit = tail;
    else return null;
  }
  const body = m[4];
  const seps = [...body].filter((c) => !/\d/.test(c));
  const marks = seps.filter((c) => c === '.' || c === ',');
  const last = marks[marks.length - 1];
  let decimal = null; // the separator that is the decimal point, if one is
  if (marks.length) {
    const count = marks.filter((c) => c === last).length;
    if (count === 1 && marks.length > 1) decimal = last; // "1.234,5": the other kind groups the thousands
    else if (count === 1) {
      const [whole, frac] = body.split(last);
      const grouped = /[   ']/.test(whole);
      if (frac.length === 3 && !grouped && /^[1-9]\d{0,2}$/.test(whole)) return null; // "1,234": a thousand or a decimal, who can tell
      decimal = last;
    } // more than one of the same: they group the thousands
  }
  const [whole, frac = ''] = decimal ? [body.slice(0, body.lastIndexOf(decimal)), body.slice(body.lastIndexOf(decimal) + 1)] : [body, ''];
  if (!/^\d{1,3}(?:[ .,  ']\d{3})+$|^\d+$/.test(whole)) return null; // "12 34": not a number
  if (/^0\d/.test(whole)) return null; // "007": a code, not a quantity
  if (decimal && !/^\d+$/.test(frac)) return null;
  const n = Number(`${m[1] || m[3]}${whole.replace(/\D/g, '')}${frac ? `.${frac}` : ''}`);
  return Number.isFinite(n) ? { n, unit } : null;
}
const numberOf = (v) => readOf(v)?.n ?? null;
// The unit of a reading that is a number ('' when it has none), null for anything else: words have no unit to keep.
const unitOf = (v) => readOf(v)?.unit ?? null;

const norm = (v) => String(v).trim().replace(/\s+/g, ' ').toLowerCase();

// An alert as the Chief or a bot gave it, checked: { op, value }, or null for none (null, false, or nothing). above and below take a
// number, equal and changed a number or a few words.
function clean(a) {
  if (a == null || a === false) return null;
  if (typeof a !== 'object' || Array.isArray(a)) throw new Error('alert: give { "op": "above" | "below" | "equal" | "changed", "value": … }, or null for none');
  const op = OPS.includes(a.op) ? a.op : null;
  if (!op) throw new Error(`alert: op must be one of ${OPS.join(', ')}`);
  if (op === 'above' || op === 'below') {
    const r = readOf(typeof a.value === 'number' && typeof a.unit === 'string' && a.unit ? `${a.value} ${a.unit}` : a.value); // a kept alert, { value: 10, unit: 'GB' }, comes back as it was
    if (r === null) throw new Error(`alert: "${op}" needs a number as its value (a figure like 100 or "1 234,5", not "1,234", which could be either, and not "1.2k")`);
    return r.unit ? { op, value: r.n, unit: r.unit } : { op, value: r.n };
  }
  const v = a.value;
  const ok = (typeof v === 'number' && Number.isFinite(v)) || (typeof v === 'string' && v.trim() && v.trim().length <= 40 && !UNUSABLE.test(v.trim())) || typeof v === 'boolean';
  if (!ok) throw new Error(`alert: "${op}" needs a value to compare with: a number or a few words (up to 40 characters)`);
  const unit = typeof v === 'string' ? readOf(v)?.unit : '';
  return { op, value: typeof v === 'string' ? v.trim() : v, ...(unit ? { unit } : {}) };
}

// Whether a value is past the mark: true or false, or null when it is no value to judge (nothing, a state that says it is unknown or
// unavailable, a list or an object, or for above and below text that is no number). A gap is not a crossing.
function past(alert, v) {
  if (!alert || v == null || typeof v === 'object' || UNUSABLE.test(String(v).trim())) return null;
  if (alert.op === 'above' || alert.op === 'below') {
    const r = readOf(v);
    if (r === null || (alert.unit && r.unit !== alert.unit)) return null; // a mark in GB is not met by MB
    return alert.op === 'above' ? r.n > alert.value : r.n < alert.value;
  }
  const r = readOf(v);
  if (r && alert.unit && r.unit !== alert.unit) return null;
  const a = r ? r.n : null;
  const b = numberOf(alert.value);
  const same = a !== null && b !== null ? a === b : norm(v) === norm(alert.value);
  return alert.op === 'equal' ? same : !same;
}

// The alert in words for the tile's menu, in the owner's language ("Alerts above 100").
function words(alert, lang = 'en') {
  const value = alert.unit && typeof alert.value === 'number' ? `${alert.value}${/^[a-zA-Zµł]/.test(alert.unit) ? ' ' : ''}${alert.unit}` : String(alert.value);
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

module.exports = { OPS, numberOf, unitOf, clean, past, words, itemText, quoted };
