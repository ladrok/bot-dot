// Looks come at the hours the owner answers in (ADR 297, #1929): a record of counts per hour, the looks placed from it
// after 14 days, and the times in use shown by writing_first. Nothing runs here but the code: the clock is a stand-in.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const look = require('../lib/look');
const activityLib = require('../lib/activity');

const at = (iso) => new Date(iso);
const clock = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const addDays = (iso, n) => new Date(Date.parse(iso) + n * 864e5).toISOString().slice(0, 10);

function make({ started = '2026-10-05T06:00:00Z', quiet = { start: 22, end: 7, timeZone: 'UTC' }, dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-hours-')) } = {}) {
  const w = { dir, clock: at(started), settings: { unaskedPerDay: 8, quietHours: quiet }, kinds: [], posted: [], ids: [] };
  w.looks = look.create({
    dataDir: dir, settings: { get: () => w.settings }, busy: () => false, now: () => w.clock, log: () => {},
    input: ({ kind }) => { w.kinds.push(kind); return { system: 's', prompt: 'p' }; },
    run: async () => 'A tip for you.',
    post: (text, id) => { w.posted.push(text); w.ids.push(id); return 'chat-1'; },
  });
  w.at = (iso) => { w.clock = at(iso); };
  w.tickAt = (iso) => { w.at(iso); return w.looks.tick(); };
  // The owner writes at these times of one day (UTC clock times).
  w.writes = (day, ...hhmm) => { for (const t of hhmm) { w.at(`${day}T${t}:00Z`); w.looks.ownerSent(); } };
  // `n` days from `first` in which the owner wrote at 09:10 and at 18:20.
  w.history = (first, n, times = ['09:10', '18:20']) => { for (let i = 0; i < n; i++) w.writes(addDays(first, i), ...times); };
  w.timesOn = (iso) => { w.at(iso); return w.looks.status().timesInUse; };
  return w;
}

const SPREAD = ['07:50', '09:30', '11:10', '12:50', '14:30', '16:10', '17:50', '19:30', '21:10'];
const minutesOf = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));

test('after 14 days in which the owner wrote at 9 and at 18, the looks between the brief and the close are in those hours (ADR 297)', () => {
  const w = make();
  w.history('2026-10-05', 14); // 5 to 18 October: the 14 days before the 19th
  w.writes('2026-10-07', '14:30'); // one stray message in an hour they are rarely there in places no look
  const times = w.timesOn('2026-10-19T00:05:00Z');
  assert.deepEqual(times, ['07:50', '09:00', '18:00', '21:10'], 'the brief and the close stay at the edges of the day; the looks between are at the hours of the owner');
  assert.equal(w.looks.status().timesFrom, 'learned');
  for (const t of times.slice(1, -1)) assert.ok([540, 1080].some((h) => Math.abs(minutesOf(t) - h) <= 60), `${t} is within an hour of 09:00 or 18:00`);
});

test('no two looks are closer than 45 minutes and none is in quiet hours, whatever the hours say (ADR 297)', () => {
  const w = make();
  // An owner who is there all day, and at 08:00 and 21:00, right beside the brief and the close.
  w.history('2026-10-05', 14, ['08:05', '08:30', '09:15', '09:40', '10:05', '11:00', '12:00', '13:00', '14:00', '15:00', '16:00', '17:00', '18:00', '19:00', '20:00', '21:05', '21:30', '23:10', '03:00']);
  const times = w.timesOn('2026-10-19T00:05:00Z');
  assert.equal(w.looks.status().timesFrom, 'learned');
  assert.equal(times[0], '07:50');
  assert.equal(times.at(-1), '21:10');
  assert.ok(times.length >= 4 && times.length <= 9);
  const ms = times.map(minutesOf);
  for (let i = 1; i < ms.length; i++) assert.ok(ms[i] - ms[i - 1] >= 45, `${times[i - 1]} and ${times[i]} are 45 minutes apart or more`);
  for (const m of ms) assert.ok(m >= 7 * 60 && m < 22 * 60, `${clock(m)} is outside quiet hours (22:00 to 07:00)`);
  assert.ok(!times.includes('08:00'), '08:00 is 10 minutes from the brief');
});

test('an hour less than 45 minutes from the brief or the close gets no look, in a short day too (ADR 297)', () => {
  const w = make({ quiet: { start: 20, end: 8, timeZone: 'UTC' } }); // a day of 12 hours: its edges are 08:40 and 19:20
  w.history('2026-10-05', 14, ['09:10', '13:10', '19:10']);
  assert.deepEqual(w.timesOn('2026-10-19T00:05:00Z'), ['08:40', '13:00', '19:20'], '09:00 is 20 minutes from the brief, 19:00 from the close');
});

test('the hours are the owner\'s own, in the time zone of their quiet hours, and a day can end after midnight (ADR 297)', () => {
  const w = make({ quiet: { start: 2, end: 10, timeZone: 'Europe/Warsaw' } });
  // 07:10 and 16:20 UTC are 09:10 and 18:20 in Warsaw in October (UTC+2).
  w.history('2026-10-05', 14, ['07:10', '16:20']);
  const times = w.timesOn('2026-10-18T22:30:00Z'); // the Warsaw day of 19 October began at 22:00 UTC
  assert.equal(w.looks.status().timesFrom, 'learned');
  assert.equal(times[0], '10:53', 'the first of a day that wakes at 10:00');
  assert.equal(times.at(-1), '01:07', 'the close is after midnight');
  assert.ok(times.includes('18:00'), '18:20 in Warsaw is the hour 18');
  assert.ok(!times.includes('09:00'), '09:10 in Warsaw is before the day starts at 10:00, so no look is there');
});

test('with 13 days of record, or with named times, the times are those of today (ADR 297)', () => {
  const w = make();
  w.history('2026-10-05', 13);
  assert.deepEqual(w.timesOn('2026-10-18T00:05:00Z'), SPREAD, '13 days: nothing changes');
  assert.equal(w.looks.status().timesFrom, 'spread');
  w.history('2026-10-18', 1);
  assert.equal(w.timesOn('2026-10-19T00:05:00Z').length, 4, 'the fourteenth day');
  w.settings.lookTimes = ['10:00', '16:00'];
  assert.deepEqual(w.timesOn('2026-10-19T00:06:00Z'), ['10:00', '16:00'], 'the owner named times');
  assert.equal(w.looks.status().timesFrom, 'named');
  assert.deepEqual(w.looks.status().times, ['10:00', '16:00']);
  delete w.settings.lookTimes;
  assert.equal(w.looks.status().timesFrom, 'learned', 'times [] gives them back');
});

test('a record of a few messages places nothing (ADR 297)', () => {
  const w = make();
  w.writes('2026-10-05', '09:10');
  w.writes('2026-10-18', '15:00');
  assert.deepEqual(w.timesOn('2026-10-19T00:05:00Z'), SPREAD, '14 days old but two messages are no pattern');
});

test('the times are worked out from the days before today, so a day\'s looks do not move while it runs (ADR 297)', async () => {
  const w = make();
  w.history('2026-10-05', 14);
  const morning = w.timesOn('2026-10-19T00:05:00Z');
  // Today the owner writes at 13:00 and 14:00, over and over.
  w.writes('2026-10-19', ...Array(30).fill('13:05'));
  assert.deepEqual(w.timesOn('2026-10-19T15:00:00Z'), morning, 'the same all day');
  assert.deepEqual(make({ dir: w.dir, started: '2026-10-19T14:00:00Z' }).timesOn('2026-10-19T15:00:00Z'), morning, 'and the same after a restart at noon, which counts only the days before today');
  // A look is due at the times of the morning, and not at 13:00.
  w.settings.unaskedPerDay = 8;
  w.at('2026-10-19T09:00:00Z');
  assert.notEqual(look.dueLook(w.clock, w.settings.quietHours, morning), null);
  // The next day it has changed.
  assert.ok(w.timesOn('2026-10-20T00:05:00Z').includes('13:00'));
});

test('the brief is the first look of the learned day and the close is the last (ADR 175, 297)', async () => {
  const w = make({ started: '2026-10-05T06:00:00Z' });
  w.history('2026-10-05', 14);
  assert.deepEqual(await w.tickAt('2026-10-19T07:50:00Z'), { looked: true, posted: true, chatId: 'chat-1', kind: 'brief' });
  assert.equal((await w.tickAt('2026-10-19T09:30:00Z')).reason, 'not-time', 'the even spread\'s 09:30 is no longer a look');
  assert.equal((await w.tickAt('2026-10-19T09:00:00Z')).looked, true, 'the hour of the owner is');
  assert.equal((await w.tickAt('2026-10-19T21:10:00Z')).kind, 'wrap');
  assert.deepEqual(w.kinds, ['brief', 'look', 'wrap']);
});

test('the record holds counts per hour and no text: an unasked message answered or rated counts in its hour (ADR 297)', () => {
  const w = make();
  w.looks.adopt([{ chatId: 'c', at: '2026-10-05T08:00:00Z', text: 'A tip about the bank', rating: null, answer: null }, { chatId: 'c', at: '2026-10-05T08:30:00Z', text: 'A joke', rating: null, answer: null }]);
  const [id, other] = w.looks.raised().map((r) => r.id);
  w.at('2026-10-05T10:15:00Z');
  w.looks.answered(id, 'Thanks, I will pay the invoice from Acme tomorrow');
  w.at('2026-10-05T11:15:00Z');
  w.looks.rated(other, 'up');
  w.at('2026-10-05T12:15:00Z');
  w.looks.rated(other, null); // taking a rating back is no one there
  w.looks.answered('no-such-look', 'x'); // an answer to nothing in the record is nothing
  w.at('2026-10-05T13:15:00Z');
  w.looks.ownerSent();
  const raw = fs.readFileSync(path.join(w.dir, 'hours.json'), 'utf8');
  const kept = JSON.parse(raw);
  assert.deepEqual(Object.keys(kept), ['days'], 'the days and nothing else');
  assert.deepEqual(Object.keys(kept.days), ['2026-10-05']);
  const day = kept.days['2026-10-05'];
  assert.deepEqual(Object.keys(day).sort(), ['answered', 'sent']);
  assert.deepEqual(day.sent.map((n, h) => (n ? h : null)).filter((h) => h !== null), [13]);
  assert.deepEqual(day.answered.map((n, h) => (n ? [h, n] : null)).filter(Boolean), [[10, 1], [11, 1]]);
  for (const list of Object.values(day)) assert.ok(list.length === 24 && list.every(Number.isInteger));
  assert.ok(!/Acme|invoice|tip|bank/i.test(raw), 'nothing of what was written');
});

test('an unasked message counts once, however often it is rated or answered after (ADR 297)', () => {
  const w = make();
  const answeredIn = () => {
    const day = JSON.parse(fs.readFileSync(path.join(w.dir, 'hours.json'), 'utf8')).days['2026-10-05'];
    return day.answered.map((n, h) => (n ? [h, n] : null)).filter(Boolean);
  };
  w.looks.adopt([{ chatId: 'c', at: '2026-10-05T08:00:00Z', text: 'A tip', rating: null, answer: null }]);
  const [id] = w.looks.raised().map((r) => r.id);
  w.at('2026-10-05T10:15:00Z');
  w.looks.rated(id, 'up');
  w.at('2026-10-05T11:15:00Z');
  w.looks.rated(id, 'down'); // a changed mind
  w.at('2026-10-05T12:15:00Z');
  w.looks.rated(id, 'down'); // the same rating again
  w.looks.rated(id, null);
  w.looks.rated(id, 'up');
  w.at('2026-10-05T13:15:00Z');
  w.looks.answered(id, 'Thanks'); // and an answer after a rating
  assert.deepEqual(answeredIn(), [[10, 1]], 'counted at its first rating, not at the others');
  // An answer first, then ratings.
  w.looks.adopt([{ chatId: 'c', at: '2026-10-05T14:00:00Z', text: 'Another', rating: null, answer: null }]);
  const second = w.looks.raised().map((r) => r.id)[1];
  w.at('2026-10-05T15:15:00Z');
  w.looks.answered(second, '');
  w.looks.answered(second, 'a second message of theirs');
  w.looks.rated(second, 'up');
  assert.deepEqual(answeredIn(), [[10, 1], [15, 1]]);
  // What was rated or answered before the record counted hours is not counted by a later rating.
  w.looks.adopt([{ chatId: 'c', at: '2026-10-04T14:00:00Z', text: 'Older', rating: 'up', answer: null }]);
  const older = w.looks.raised().map((r) => r.id)[2];
  w.at('2026-10-05T16:15:00Z');
  w.looks.rated(older, 'down');
  assert.deepEqual(answeredIn(), [[10, 1], [15, 1]]);
});

test('only 28 days are kept', () => {
  const w = make();
  w.history('2026-10-01', 40, ['09:10']);
  const kept = JSON.parse(fs.readFileSync(path.join(w.dir, 'hours.json'), 'utf8'));
  assert.equal(Object.keys(kept.days).length, 29, 'the last 28 days and the one that holds the first of them');
  assert.ok(Object.keys(kept.days).every((d) => d >= '2026-10-12'));
  assert.deepEqual(w.timesOn('2026-11-11T00:05:00Z'), ['07:50', '09:00', '21:10'], 'an owner who is there in one hour gets a look in it, and the brief and the close');
});

test('after a long gap with no counts, the looks are placed by nothing: the old hours are not used or kept (ADR 297)', () => {
  const w = make();
  w.history('2026-10-05', 14);
  assert.equal(w.timesOn('2026-10-19T00:05:00Z').length, 4);
  assert.equal(w.looks.status().timesFrom, 'learned');
  assert.deepEqual(w.timesOn('2026-11-28T00:05:00Z'), SPREAD, '40 days after the last count of 18 October');
  assert.equal(w.looks.status().timesFrom, 'spread');
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(w.dir, 'hours.json'), 'utf8')).days, {}, 'and what was older than 28 days is gone from the file');
  // Three days of counts after the gap are not a record of 14 days.
  w.writes('2026-11-28', '09:10');
  w.history('2026-11-29', 3, ['09:10', '18:20', '18:30', '18:40', '18:50', '19:00', '09:20', '09:30']);
  assert.deepEqual(w.timesOn('2026-12-02T00:05:00Z'), SPREAD, 'the record has run for 4 days');
});

test('writing_first without arguments shows the times in use: the owner\'s, the learned ones, or the spread (ADR 297)', () => {
  const w = make();
  assert.deepEqual(w.looks.status(), { perDay: 8, sentToday: 0, times: [], timesInUse: SPREAD, timesFrom: 'spread', weekAhead: 'sunday', care: true, careQuiet: [], questions: true });
  w.settings.lookTimes = ['16:00', '09:00'];
  assert.deepEqual(w.looks.status().timesInUse, ['09:00', '16:00']);
  assert.equal(w.looks.status().timesFrom, 'named');
});

test('the owner\'s messages reach the record from the front door\'s request, and activity.json, which the front door is sent, holds no hour (ADR 105, 297)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-activity-'));
  const heard = [];
  const activity = activityLib.create(dir, { now: () => Date.parse('2026-10-05T09:10:00Z'), onMessage: () => heard.push('message') });
  activity.saw('GET', '/api/bots', 'Mozilla/5.0');
  activity.saw('POST', '/api/chief/chats/c1/messages', 'Mozilla/5.0');
  activity.saw('POST', '/api/bots/b1/run', 'okhttp/4');
  activity.saw('POST', '/api/group-chats/g1/messages', 'Mozilla/5.0');
  assert.deepEqual(heard, ['message', 'message', 'message'], 'a message to the Chief, a bot and a group; not a read');
  activity.flush();
  assert.deepEqual(Object.keys(activity.day('2026-10-05')).sort(), ['active', 'android', 'cards', 'ios', 'messages', 'web']);
  assert.ok(!fs.existsSync(path.join(dir, 'hours.json')), 'activity writes no hours of its own');
  const saved = JSON.parse(fs.readFileSync(path.join(dir, 'activity.json'), 'utf8'));
  assert.deepEqual(Object.keys(saved), ['days']);
  assert.deepEqual(Object.keys(saved.days['2026-10-05']).sort(), ['android', 'answered', 'ios', 'messages', 'shown', 'waits', 'web'], 'counts per day, as before');
});

test('server.js hands the front door\'s messages to the looks\' record (ADR 297)', () => {
  const server = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  assert.match(server, /require\('\.\/lib\/activity'\)\.create\(B\.DATA_DIR, \{ onMessage: \(\) => chief\.looks\.ownerSent\(\) \}\)/);
});
