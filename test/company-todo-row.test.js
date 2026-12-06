// What a to-do row says (#1887, ADR 115, ADR 190): the one chip of an open item is its due day, late in words, also for a
// repeating item (the repeat is a small mark beside it); "Working" only when its bot was started from this item today;
// "Sent" when it was started and is not running; who added, edited and ticked it; and whether adding it will start its bot,
// and when. The rules of public/company-todo.js; Android's ProjectTodo (android/shared) has the same (ProjectTodoRowTest).
const test = require('node:test');
const assert = require('node:assert/strict');
const T = require('../public/company-todo.js');

const NOW = '2026-12-09'; // a Wednesday
const item = (more = {}) => ({ id: 't1', text: 'Send the numbers', done: false, by: 'you', ...more });
const chip = (t, running = false) => T.chip(t, { now: NOW, running });

// ---------- the chip ----------

test('an open item with a due day shows its day: today, tomorrow, later, and late', () => {
  assert.equal(chip(item({ due: NOW })), 'due');
  assert.equal(chip(item({ due: '2026-12-10' })), 'due');
  assert.equal(chip(item({ due: '2027-01-02' })), 'due');
  assert.equal(chip(item({ due: '2026-12-02' })), 'late');
});

test('a repeating item shows its due day and its lateness like any other', () => {
  const week = { every: 'week', days: [3] };
  assert.equal(chip(item({ due: '2026-12-02', repeat: week })), 'late', 'a week overdue: late, not the rhythm');
  assert.equal(chip(item({ due: NOW, repeat: { every: 'day' } })), 'due');
  assert.equal(T.repeats(item({ repeat: week })), true, 'and the repeat is its own mark');
  assert.equal(T.repeats(item()), false);
});

test('an item without a day has no chip, and a done item has no late state', () => {
  assert.equal(chip(item()), null);
  assert.equal(chip(item({ done: true, due: '2026-12-02' })), 'due', 'done: the plain date');
  assert.equal(chip(item({ done: true })), null);
});

test('"Working" only when the bot was started from this item today, not whenever the bot runs anything', () => {
  const sent = item({ bot: 'b1', due: NOW, started: NOW });
  assert.equal(chip(sent, true), 'working');
  assert.equal(chip(item({ bot: 'b1', due: NOW }), true), 'due', 'its bot runs something else: the day');
  assert.equal(chip(item({ bot: 'b1', due: '2026-12-02', repeat: { every: 'day' } }), true), 'late', 'a repeat the bot does not work on: its lateness');
  assert.equal(chip(item({ bot: 'b1', started: NOW }), true), 'working', 'undated, started today');
  assert.equal(chip(item({ bot: 'b1', started: '2026-12-08' }), true), null, 'undated, started yesterday: the bot runs something else');
  assert.equal(chip(item({ bot: 'b1', due: '2026-12-08', started: '2026-12-08' }), true), 'late', 'started on a day before today');
  assert.equal(chip(item({ bot: 'b1', due: NOW, started: NOW, done: true }), true), 'due', 'a done item never works');
});

test('"Sent" when the bot was started from this item today and is not running; never for what another added', () => {
  assert.equal(chip(item({ bot: 'b1', due: NOW, started: NOW })), 'sent');
  assert.equal(chip(item({ bot: 'b1', started: NOW })), 'sent', 'undated, started today');
  assert.equal(chip(item({ bot: 'b1', due: NOW, started: NOW, by: 'chief' })), 'due', 'the Chief added it: nothing was sent');
  assert.equal(chip(item({ bot: 'b1', due: NOW, started: NOW, by: 'b2' })), 'due', 'a bot added it');
  assert.equal(chip(item({ bot: 'b1', due: '2026-12-02', started: '2026-12-02' })), 'late', 'a day long past: its lateness, not "Sent"');
  assert.equal(chip(item({ due: NOW, started: NOW })), 'due', 'nobody to send it to');
});

// ---------- does adding it start its bot, and when ----------

test('with a bot and no day, or today or earlier, it starts now; a later day, on that day; no bot, never', () => {
  assert.equal(T.startsBot('b1', '', NOW), 'now');
  assert.equal(T.startsBot('b1', NOW, NOW), 'now');
  assert.equal(T.startsBot('b1', '2026-12-01', NOW), 'now', 'a day before today');
  assert.equal(T.startsBot('b1', '2026-12-10', NOW), 'later');
  assert.equal(T.startsBot('', '', NOW), null);
  assert.equal(T.startsBot(null, '2026-12-10', NOW), null);
});

test('a repeating item reads by the first day its rhythm gives', () => {
  const thu = { every: 'week', days: [4] }; // 2026-12-10, a Thursday
  assert.equal(T.startsBot('b1', '', NOW, thu), 'later', 'weekly on Thursday, added on a Wednesday: Thursday');
  assert.equal(T.firstDay(thu, '', NOW), '2026-12-10');
  assert.equal(T.startsBot('b1', '', NOW, { every: 'day' }), 'now');
  assert.equal(T.startsBot('b1', '2026-12-20', NOW, { every: 'days', n: 3 }), 'later', 'a later first day');
  assert.equal(T.firstDay({ every: 'month', day: 5 }, '', NOW), '2027-01-05', 'the 5th has passed this month');
  assert.equal(T.firstDay({ every: 'month', day: 15 }, '', NOW), '2026-12-15');
  assert.equal(T.firstDay({ every: 'week', days: [3] }, '', NOW), NOW);
  assert.equal(T.firstDay(null, '2026-12-12', NOW), '2026-12-12');
  assert.equal(T.firstDay(null, '', NOW), '');
});

// ---------- who added, edited and ticked it ----------

test('a done item says who ticked it when that was not the owner', () => {
  assert.deepEqual(T.attribution(item({ done: true, doneBy: 'b1', doneAt: '2026-12-08T10:00:00.000Z' })), { kind: 'ticked', who: 'b1', at: '2026-12-08T10:00:00.000Z' });
  assert.deepEqual(T.attribution(item({ done: true, doneBy: 'chief', doneAt: 'x' })), { kind: 'ticked', who: 'chief', at: 'x' });
  assert.equal(T.attribution(item({ done: true, doneBy: 'you' })), null, 'the owner ticked their own');
});

test('an item says who edited its text first, then who added it, never the owner', () => {
  assert.deepEqual(T.attribution(item({ by: 'chief' })), { kind: 'added', who: 'chief' });
  assert.deepEqual(T.attribution(item({ by: 'b1', textBy: 'chief' })), { kind: 'edited', who: 'chief' }, 'edited by comes first');
  assert.deepEqual(T.attribution(item({ by: 'you', textBy: 'b2' })), { kind: 'edited', who: 'b2' }, "an owner's item a bot reworded");
  assert.equal(T.attribution(item()), null);
  assert.equal(T.attribution(item({ by: 'you' })), null);
  assert.equal(T.attribution(item({ by: undefined })), null, 'an old item with no `by`');
});

test('a done item the owner ticked still says who added or edited it', () => {
  assert.deepEqual(T.attribution(item({ done: true, doneBy: 'you', by: 'b1' })), { kind: 'added', who: 'b1' });
  assert.deepEqual(T.attribution(item({ done: true, by: 'b1', doneBy: 'b1' })), { kind: 'ticked', who: 'b1', at: undefined }, 'ticked comes first in Done');
});
