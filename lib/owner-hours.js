// The hours the owner is there (ADR 297): for each hour of the owner's own day, how many messages they sent and how many
// unasked messages of the Chief's they answered or rated, over the last KEEP_DAYS days. Counts alone, never what they wrote
// or answered, in hours.json in the account's data folder. It is not part of what the front door is sent (ADR 105: that
// is activity.json, counted per UTC day, never per hour); the looks read it to place themselves in the hours the owner is
// there (lib/look.js).
//
// hours.json: { days: { "YYYY-MM-DD": { sent: [24 counts], answered: [24 counts] } } }
// Days and hours are the owner's, in the time zone of their quiet hours. The window is the KEEP_DAYS days before the owner's
// today, counted on the calendar (not in hours, which a change of clock would shift by a day), and today: whatever is older is
// dropped when the file is read or written, so a long time with nothing counted leaves nothing to place the looks by.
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

// The calendar day `n` days from a day, both "YYYY-MM-DD".
const addDays = (day, n) => new Date(Date.parse(day) + n * 864e5).toISOString().slice(0, 10);
// A day that is on the calendar ("2026-02-30" is not).
const isDay = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && Number.isFinite(Date.parse(d)) && addDays(d, 0) === d;
const counts = (list) => (Array.isArray(list) && list.length === HOURS ? list.map((n) => (Number.isInteger(n) && n > 0 ? n : 0)) : new Array(HOURS).fill(0));

// zone(): the time zone of the owner's day. now(): the clock, in ms.
function create(dataDir, { zone, now = () => Date.now() }) {
  const file = path.join(dataDir, 'hours.json');
  // The days of the file that are on the calendar and no older than the window before `today`, and whether any was dropped.
  const load = (today) => {
    const r = readJson(file, null);
    const oldest = addDays(today, -KEEP_DAYS);
    const days = {};
    let dropped = false;
    if (r && typeof r.days === 'object' && r.days && !Array.isArray(r.days)) {
      for (const [d, v] of Object.entries(r.days)) {
        if (isDay(d) && v && typeof v === 'object' && d >= oldest) days[d] = { sent: counts(v.sent), answered: counts(v.answered) };
        else dropped = true;
      }
    }
    return { days, dropped };
  };
  const todayNow = () => localDayHour(now(), zone()).day;
  const prune = (today) => {
    try {
      const s = load(today);
      if (s.dropped) writeJson(file, { days: s.days });
      return s;
    } catch (e) { console.error(`[hours] couldn't read: ${e.message}`); return { days: {}, dropped: false }; }
  };
  try { prune(todayNow()); } catch (e) { console.error(`[hours] ${e.message}`); } // at start: nothing older than the window stays on disk

  // Count one thing in the hour it happened: kind is 'sent' or 'answered'.
  function count(kind) {
    try {
      const { day, hour } = localDayHour(now(), zone());
      const s = load(day);
      (s.days[day] ||= { sent: counts(), answered: counts() })[kind][hour]++;
      writeJson(file, { days: s.days });
    } catch (e) { console.error(`[hours] couldn't save: ${e.message}`); }
  }

  // What the window before `day` (the owner's today) says: { days, total, hours }. days: how many days the record has run
  // within the window (from its oldest day to `day`), total: everything counted in the days of the window before `day`,
  // hours: for each of the 24 hours, what was sent and answered in it. Today is left out, so what a day's looks are placed
  // by does not change while the day runs. The days older than the window are dropped from the file here too.
  function profile(day) {
    const { days } = prune(day);
    const hours = new Array(HOURS).fill(0);
    const before = Object.keys(days).filter((d) => d < day).sort();
    for (const d of before) for (let h = 0; h < HOURS; h++) hours[h] += days[d].sent[h] + days[d].answered[h];
    const span = before.length ? Math.round((Date.parse(day) - Date.parse(before[0])) / 864e5) : 0;
    return { days: span, total: hours.reduce((a, b) => a + b, 0), hours };
  }

  return { sent: () => count('sent'), answered: () => count('answered'), profile };
}

module.exports = { create, localDayHour, KEEP_DAYS };
