// The owner's hours record (lib/owner-hours.js, ADR 297): a window of the 28 days before today on every read and write,
// whatever is in the file. The clock and the time zone are stand-ins.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ownerHours = require('../lib/owner-hours');

const empty = () => new Array(24).fill(0);
const hourly = (h, n) => { const l = empty(); l[h] = n; return l; };
function make({ zone = 'UTC', now = '2026-10-05T09:00:00Z', days = null } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-owner-hours-'));
  const file = path.join(dir, 'hours.json');
  if (days) fs.writeFileSync(file, JSON.stringify({ days: Object.fromEntries(days.map((d) => [d, { sent: hourly(9, 3), answered: empty() }])) }));
  const w = { dir, file, clock: Date.parse(now), zone };
  w.hours = ownerHours.create(dir, { zone: () => w.zone, now: () => w.clock });
  w.at = (iso) => { w.clock = Date.parse(iso); };
  w.saved = () => JSON.parse(fs.readFileSync(file, 'utf8'));
  return w;
}
const addDays = (iso, n) => new Date(Date.parse(iso) + n * 864e5).toISOString().slice(0, 10);
const run = (first, n) => Array.from({ length: n }, (_, i) => addDays(first, i));

test('after a gap of 40 days with no counts, the profile is empty and the file no longer holds the old days', () => {
  const w = make({ now: '2026-09-15T09:00:00Z', days: run('2026-09-01', 14) }); // 14 days of 3 counts at 09:00, the last on 14 September
  assert.equal(w.hours.profile('2026-09-15').total, 42, 'the day after, they still count');
  assert.equal(w.hours.profile('2026-09-15').days, 14);
  const gone = w.hours.profile('2026-10-25'); // 40 days after the last count, and nothing counted since
  assert.deepEqual(gone, { days: 0, total: 0, hours: empty() });
  assert.deepEqual(w.saved().days, {}, 'reading it pruned the file too');
  assert.equal(w.saved().since, undefined, 'the file holds the days and nothing of how old the record once was');
});

test('the profile reads the 28 days before today: the day 28 days back counts, the one before does not, today never does', () => {
  const w = make({ days: ['2026-09-06', '2026-09-07', '2026-10-04', '2026-10-05'] });
  const p = w.hours.profile('2026-10-05'); // the window: 7 September to 4 October
  assert.equal(p.total, 6, '7 September and 4 October; 6 September is 29 days back and today is left out');
  assert.equal(p.days, 28, 'the record runs from 7 September to today');
  assert.deepEqual(Object.keys(w.saved().days).sort(), ['2026-09-07', '2026-10-04', '2026-10-05'], '6 September is pruned; today is kept');
});

test('the days a record has run are counted in the window, not from a first count long ago', () => {
  // Counted on 5 June, then nothing for months, then 25 counts in the last three days.
  const w = make({ days: ['2026-06-05', '2026-10-02', '2026-10-03', '2026-10-04'] });
  const p = w.hours.profile('2026-10-05');
  assert.equal(p.days, 3, 'three days of record, not four months');
  assert.equal(p.total, 9);
});

test('a count prunes the days older than 28 before today, whatever the time zone does to the clock (DST)', () => {
  // Warsaw changes to winter time on 25 October. 26 October 23:30 there is 22:30 UTC; 28 days of 24 hours before it is 00:30
  // of 29 September there, so the cutoff worked out with hours is a day late. The calendar says 28 September.
  const w = make({ zone: 'Europe/Warsaw', now: '2026-10-26T22:30:00Z', days: ['2026-09-27', '2026-09-28', '2026-09-29'] });
  w.hours.sent();
  assert.deepEqual(Object.keys(w.saved().days), ['2026-09-28', '2026-09-29', '2026-10-26'], 'the 28th is 28 days back: kept; the 27th is not');
});

test('it prunes when it starts, and a day that is no date, a count that is no number or a list of the wrong length is not believed', () => {
  const w = make({ now: '2026-10-05T09:00:00Z' });
  fs.writeFileSync(w.file, JSON.stringify({ since: '2020-01-01', days: {
    '2026-02-30': { sent: hourly(9, 5), answered: empty() }, // not a date
    '2026-09-01': { sent: hourly(9, 50), answered: empty() }, // too old
    '2026-10-01': { sent: [1, 2, 3], answered: 'x' }, // the wrong shape
    '2026-10-02': { sent: hourly(9, 2.5).map((n) => n || -1), answered: hourly(9, 4) }, // no whole positive counts but the one
    'x': {},
  } }));
  const again = ownerHours.create(w.dir, { zone: () => 'UTC', now: () => w.clock });
  assert.deepEqual(Object.keys(w.saved().days).sort(), ['2026-10-01', '2026-10-02'], 'pruned at start: the old day and the false ones are gone');
  const p = again.profile('2026-10-05');
  assert.equal(p.total, 4);
  assert.equal(p.hours[9], 4);
});

test('a missing, damaged or odd file is an empty record, and a count after it starts a new one', () => {
  const w = make();
  assert.deepEqual(w.hours.profile('2026-10-05'), { days: 0, total: 0, hours: empty() }, 'no file');
  for (const bad of ['{ not json', '[]', 'null', '"x"', '{"days":[1,2]}', '{"days":5}']) {
    fs.writeFileSync(w.file, bad);
    assert.deepEqual(w.hours.profile('2026-10-05'), { days: 0, total: 0, hours: empty() }, bad);
  }
  fs.writeFileSync(w.file, '{ not json');
  w.hours.answered();
  assert.deepEqual(Object.keys(w.saved().days), ['2026-10-05']);
  assert.equal(w.saved().days['2026-10-05'].answered[9], 1);
});
