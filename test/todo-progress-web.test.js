// What the web page draws of a to-do's progress and of a late to-do on the calendar (#1890, ADR 286, ADR 116): the rules of
// public/company-todo.js and public/company-calendar.js. Android's ProjectTodo and ProjectCalendar (android/shared) have the
// same (ProjectProgressTest, CalendarDeskTest).
const test = require('node:test');
const assert = require('node:assert/strict');
const T = require('../public/company-todo.js');
const CAL = require('../public/company-calendar.js');

const NOW = '2026-12-09';
const item = (more = {}) => ({ id: 't1', text: 'Send the numbers', done: false, by: 'you', ...more });
const doing = { by: 'b1', since: '2026-12-09T08:00:00.000Z' };

// ---------- the chip ----------

test('with progress, "Working" comes from `doing` alone: not from the bot running something, nor from being started', () => {
  const on = (t, running = false) => T.chip(t, { now: NOW, running, progress: true });
  assert.equal(on(item({ bot: 'b1', doing, due: NOW }), false), 'working', 'recorded as doing: working although the bot is idle');
  assert.equal(on(item({ bot: 'b1', due: NOW }), true), 'due', 'the bot runs something else: its day');
  assert.equal(on(item({ bot: 'b1', due: NOW, started: NOW }), true), 'sent', 'started, running, but it did not say it is on it: sent');
  assert.equal(on(item({ bot: 'b1', doing, due: '2026-12-01' }), false), 'working', 'doing beats late');
  assert.equal(on(item({ bot: 'b1', doing, done: true }), false), null, 'a done item is not worked on');
  assert.equal(on(item({ doing: { by: 'chief', since: '2026-12-09T08:00:00.000Z' } })), 'working', "the Chief's too");
});

test('without progress (an older server) the chip is as it was: started from the item today and running', () => {
  assert.equal(T.chip(item({ bot: 'b1', due: NOW, started: NOW }), { now: NOW, running: true }), 'working');
  assert.equal(T.chip(item({ bot: 'b1', doing, due: NOW }), { now: NOW, running: false }), 'due', '`doing` is not read');
});

// ---------- note and result ----------

test('the note is plain text under the item: trimmed, one line, none for a done item that has none', () => {
  assert.equal(T.note(item({ note: '  Waiting for the API key ' })), 'Waiting for the API key');
  assert.equal(T.note(item()), '');
  assert.equal(T.note(item({ note: 42 })), '');
  assert.equal(T.note(item({ note: '<b>x</b>' })), '<b>x</b>', 'kept as text: the page escapes it when it draws');
});

test('a result is a tap target with a name: a file by its name, a card by its title, a run as itself', () => {
  const cards = [{ id: 'c1', title: 'Open issues' }];
  assert.deepEqual(T.result(item({ result: { kind: 'file', ref: 'reports/q3.md' } }), cards), { kind: 'file', ref: 'reports/q3.md', name: 'q3.md' });
  assert.deepEqual(T.result(item({ result: { kind: 'card', ref: 'c1' } }), cards), { kind: 'card', ref: 'c1', name: 'Open issues' });
  assert.deepEqual(T.result(item({ result: { kind: 'run', ref: 'r1' } }), cards), { kind: 'run', ref: 'r1', name: '' });
  assert.deepEqual(T.result(item({ result: { kind: 'run', ref: 'r1', bot: 'b2' } }), cards), { kind: 'run', ref: 'r1', name: '', bot: 'b2' }, 'a run says the bot that made it');
  assert.equal(T.result(item({ result: { kind: 'card', ref: 'gone' } }), cards), null, 'a card that is gone is not drawn');
  assert.equal(T.result(item({ result: { kind: 'mail', ref: 'x' } }), cards), null);
  assert.equal(T.result(item(), cards), null);
});

// ---------- the calendar's late copies ----------

const late = { kind: 'todo', id: 'o', day: NOW, due: '2026-12-02', late: true, title: 'Call the bank', done: false };
const plain = (day, id = 'p', more = {}) => ({ kind: 'todo', id, day, title: id, done: false, ...more });

test('the next list keeps late items at the top, even when the server\'s today is not this device\'s', () => {
  const items = [plain('2026-12-02', 'o'), plain(NOW, 'a'), late, plain('2026-12-10', 'b'), { ...plain(NOW, 'd'), done: true }];
  assert.deepEqual(CAL.next(items, NOW).map((x) => x.id), ['o', 'a', 'b'], 'late first, then what comes; the own-day copy that has passed and the done one are not listed');
  assert.equal(CAL.next(items, NOW)[0].late, true);
  const behind = { ...late, day: '2026-12-08' }; // the server is a day behind this device
  assert.equal(CAL.next([behind, plain('2026-12-10', 'b')], NOW)[0].id, 'o', 'a late copy is listed whatever day the clocks say');
  const ahead = { ...late, day: '2026-12-10' };
  assert.equal(CAL.next([ahead], NOW).length, 1);
  assert.equal(CAL.next([{ ...late, done: true }], NOW).length, 0);
});

test('the next list is five at most, late ones first', () => {
  const many = [...Array.from({ length: 6 }, (_, i) => plain(`2026-12-1${i}`, `n${i}`)), { ...late, id: 'x' }];
  const got = CAL.next(many, NOW);
  assert.equal(got.length, 5);
  assert.equal(got[0].id, 'x');
});

test('a day lists an id once: the late copy is on today, its own day keeps the item as it was', () => {
  const items = [plain('2026-12-02', 'o'), late];
  const days = CAL.byDay(items);
  assert.equal(days.get(NOW).length, 1);
  assert.equal(days.get('2026-12-02').length, 1);
  assert.equal(CAL.isLate(days.get(NOW)[0]), true);
  assert.equal(CAL.isLate(days.get('2026-12-02')[0]), false);
});

test('"since {day}" is the day the late item was due', () => {
  assert.equal(CAL.since(late), '2026-12-02');
  assert.equal(CAL.since(plain(NOW)), null);
});

test('with a To-do card on the board, the next list leaves the to-dos to it: events, jobs and check-ins stay', () => {
  const items = [plain(NOW, 'a'), { kind: 'event', id: 'e', day: NOW, title: 'Standup' }, late, { kind: 'job', id: 'j', day: '2026-12-10', title: 'Digest' }, { kind: 'checkin', day: '2026-12-11', n: 30 }];
  assert.deepEqual(CAL.next(items, NOW, CAL.NEXT, true).map((x) => x.id), ['e', 'j', undefined]);
  assert.deepEqual(CAL.next(items, NOW).map((x) => x.id), ['o', 'a', 'e', 'j', undefined], 'without one, the list is as it was');
});
