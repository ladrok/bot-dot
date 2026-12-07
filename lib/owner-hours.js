// The hours the owner is there (ADR 297): for each hour of the owner's own day, how many messages they sent and how many
// unasked messages of the Chief's they answered or rated, over the last KEEP_DAYS days. Counts alone, never what they wrote
// or answered, in hours.json in the account's data folder. It is not part of what the front door is sent (ADR 105: that
// is activity.json, counted per UTC day, never per hour); the looks read it to place themselves in the hours the owner is
// there (lib/look.js).
//
// hours.json: { since: "YYYY-MM-DD", days: { "YYYY-MM-DD": { sent: [24 counts], answered: [24 counts] } } }
// Days and hours are the owner's, in the time zone of their quiet hours. `since` is the first day anything was
// counted: the record's age, which the days kept (28) cannot say.
const path = require('path');
const { readJson, writeJson } = require('./jsonfile');

const KEEP_DAYS = 28;
const HOURS = 24;

// The owner's day ("YYYY-MM-DD") and hour (0-23) of a time, in a time zone.
function localDayHour(ms, timeZone) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' })
    .formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) };
}

const counts = (list) => (Array.isArray(list) && list.length === HOURS ? list.map((n) => (Number.isInteger(n) && n > 0 ? n : 0)) : new Array(HOURS).fill(0));
const DAY = /^\d{4}-\d{2}-\d{2}$/;

// zone(): the time zone of the owner's day. now(): the clock, in ms.
function create(dataDir, { zone, now = () => Date.now() }) {
  const file = path.join(dataDir, 'hours.json');
  const load = () => {
    const r = readJson(file, null);
    const days = {};
    if (r && typeof r.days === 'object' && r.days) for (const [d, v] of Object.entries(r.days)) if (DAY.test(d) && v && typeof v === 'object') days[d] = { sent: counts(v.sent), answered: counts(v.answered) };
    return { since: r && DAY.test(r.since || '') ? r.since : null, days };
  };

  // Count one thing in the hour it happened: kind is 'sent' or 'answered'.
  function count(kind) {
    try {
      const s = load();
      const { day, hour } = localDayHour(now(), zone());
      if (!s.since || day < s.since) s.since = day;
      (s.days[day] ||= { sent: counts(), answered: counts() })[kind][hour]++;
      const cutoff = localDayHour(now() - KEEP_DAYS * 864e5, zone()).day;
      for (const d of Object.keys(s.days)) if (d < cutoff) delete s.days[d];
      writeJson(file, s);
    } catch (e) { console.error(`[hours] couldn't save: ${e.message}`); }
  }

  // What the days before `day` (the owner's today) say: { days, total, hours }. days: how many days the record has run
  // (from the first count to `day`), total: everything counted in the days before `day`, hours: for each of the 24
  // hours, what was sent and answered in it. Today is left out, so what a day's looks are placed by does not change
  // while the day runs.
  function profile(day) {
    const s = load();
    const hours = new Array(HOURS).fill(0);
    for (const [d, v] of Object.entries(s.days)) if (d < day) for (let h = 0; h < HOURS; h++) hours[h] += v.sent[h] + v.answered[h];
    const days = s.since ? Math.max(0, Math.round((Date.parse(day) - Date.parse(s.since)) / 864e5)) : 0;
    return { days, total: hours.reduce((a, b) => a + b, 0), hours };
  }

  return { sent: () => count('sent'), answered: () => count('answered'), profile };
}

module.exports = { create, localDayHour, KEEP_DAYS };
