// A note with a day is an item of kind `date` (ADR 289): from `ahead` days before its day weight 1, on the day before and
// on the day weight 2, closed the day after; a yearly note waits for next year. It starts no look by itself: the next
// look and the brief are told it as a record.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const attention = require('../lib/attention');

const local = (y, mo, d, h = 9, mi = 0) => new Date(y, mo - 1, d, h, mi);
const passport = (over = {}) => ({ id: 'n1', text: 'The passport expires on 14 March 2027.', on: '2027-03-14', ahead: 7, ...over });
const found = (dates, now) => attention.signals({ dates, now }).filter((f) => f.kind === 'date');

test('a dated note is an item from `ahead` days before its day: weight 1, then 2 the day before and on the day', () => {
  assert.deepEqual(found([passport()], local(2027, 3, 6)), [], 'eight days before: nothing yet');
  assert.deepEqual(found([passport()], local(2027, 3, 7)).map((f) => [f.key, f.weight]), [['date:n1:2027-03-14', 1]], 'seven days before');
  assert.equal(found([passport()], local(2027, 3, 12))[0].weight, 1, 'two days before');
  assert.equal(found([passport()], local(2027, 3, 13))[0].weight, 2, 'the day before');
  assert.equal(found([passport()], local(2027, 3, 14, 23, 30))[0].weight, 2, 'the day');
  assert.deepEqual(found([passport()], local(2027, 3, 15, 0, 5)), [], 'it closes the day after');
});

test('`ahead` 0 is the day itself; `ahead` 1 is the day before, both weight 2; 365 opens a year ahead', () => {
  assert.deepEqual(found([passport({ ahead: 0 })], local(2027, 3, 13)), []);
  assert.deepEqual(found([passport({ ahead: 0 })], local(2027, 3, 14)).map((f) => f.weight), [2]);
  assert.deepEqual(found([passport({ ahead: 1 })], local(2027, 3, 13)).map((f) => f.weight), [2]);
  assert.deepEqual(found([passport({ ahead: 365 })], local(2026, 3, 14)).map((f) => f.weight), [1]);
  assert.deepEqual(found([passport({ ahead: 365 })], local(2026, 3, 13)), []);
});

test('the item says the day, how far it is, and the note as the owner worded it; a day over a month end and a year end counts right', () => {
  const [f] = found([passport()], local(2027, 3, 10));
  assert.match(f.text, /^A date in the owner's notes \[n1\]: 2027-03-14, in 4 days: The passport expires on 14 March 2027\.$/);
  assert.match(found([passport()], local(2027, 3, 14))[0].text, /: 2027-03-14, today: /);
  assert.match(found([passport()], local(2027, 3, 13))[0].text, /: 2027-03-14, tomorrow: /);
  assert.deepEqual(found([passport({ on: '2027-01-02', ahead: 5 })], local(2026, 12, 28)).map((f) => f.weight), [1], 'over a year end');
  assert.deepEqual(found([passport({ on: '2027-01-02', ahead: 5 })], local(2026, 12, 27)), []);
  assert.deepEqual(found([passport({ on: '2028-03-01', ahead: 1 })], local(2028, 2, 29)).map((f) => f.weight), [2], 'over a leap day');
  // A long note is cut, and what is in it stays one line.
  const long = found([passport({ text: `${'word '.repeat(80)}\nsecond line` })], local(2027, 3, 10))[0].text;
  assert.ok(!long.includes('\n'));
  assert.ok(long.length < 330);
});

test('a yearly note is an item again a year later, under a key of its own', () => {
  const birthday = { id: 'n2', text: "Anna's birthday is 12 May.", on: '2026-05-12', ahead: 2, yearly: true };
  assert.deepEqual(found([birthday], local(2026, 5, 9)), []);
  assert.deepEqual(found([birthday], local(2026, 5, 10)).map((f) => [f.key, f.weight]), [['date:n2:2026-05-12', 1]], 'two days before: weight 1');
  assert.equal(found([birthday], local(2026, 5, 11))[0].weight, 2);
  assert.equal(found([birthday], local(2026, 5, 12))[0].weight, 2);
  assert.deepEqual(found([birthday], local(2026, 5, 13)), [], 'closed the day after, and it waits');
  assert.deepEqual(found([birthday], local(2027, 3, 1)), []);
  assert.deepEqual(found([birthday], local(2027, 5, 10)).map((f) => f.key), ['date:n2:2027-05-12'], 'a year later, a new item');
  assert.deepEqual(found([birthday], local(2028, 5, 11)).map((f) => f.key), ['date:n2:2028-05-12']);
});

test('a yearly note starts with its first day, never before it; 29 February comes on the 28th in a year without one', () => {
  const first = { id: 'n3', text: 'Renew the licence.', on: '2030-03-14', ahead: 3, yearly: true };
  assert.deepEqual(found([first], local(2027, 3, 12)), [], 'the day was named for 2030: not before');
  assert.deepEqual(found([first], local(2030, 3, 12)).map((f) => f.key), ['date:n3:2030-03-14']);
  const leap = { id: 'n4', text: 'Leap day.', on: '2024-02-29', ahead: 0, yearly: true };
  assert.deepEqual(found([leap], local(2027, 2, 28)).map((f) => f.key), ['date:n4:2027-02-28']);
  assert.deepEqual(found([leap], local(2028, 2, 29)).map((f) => f.key), ['date:n4:2028-02-29']);
  assert.deepEqual(found([leap], local(2028, 2, 28)), []);
});

test('a note that is no day, or has a day that is no day, makes no item', () => {
  assert.deepEqual(found([{ id: 'x', text: 'No day.' }, { id: 'y', text: 'Bad.', on: 'soon' }, null, { text: 'No id.', on: '2027-03-14' }], local(2027, 3, 14)), []);
});

test('the agenda holds a date item while it is open, and drops it with its text when it ends or its note is gone', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-agenda-'));
  const a = attention.create({ dataDir: dir, config: () => ({ router: 'haiku' }) });
  const day = local(2027, 3, 10);
  assert.deepEqual(a.refresh(attention.signals({ dates: [passport()], now: day }), day).map((i) => i.kind), ['date']);
  const file = path.join(dir, 'agenda.json');
  // The owner has the note forgotten: the next minute, the item and its text leave the agenda and the file (ADR 016).
  const next = new Date(day.getTime() + 60_000);
  assert.deepEqual(a.refresh(attention.signals({ dates: [], now: next }), next), [], 'a forgotten or removed note leaves the agenda');
  assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /passport/, 'its words are not kept for 14 days as a closed item is');
  // The day after, the same: the item is gone, and so is its text.
  a.refresh(attention.signals({ dates: [passport()], now: local(2027, 3, 14) }), local(2027, 3, 14));
  assert.equal(a.open().length, 1);
  assert.deepEqual(a.refresh(attention.signals({ dates: [passport()], now: local(2027, 3, 15) }), local(2027, 3, 15)), []);
  assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /passport/);
  // An item of another kind is still kept, closed, for its 14 days.
  const todo = attention.signals({ projects: [{ id: 'p1', name: 'F', phase: 'running', todos: [{ id: 't1', text: 'Send the deck', due: '2027-03-14' }] }], now: local(2027, 3, 14) });
  a.refresh(todo, local(2027, 3, 14));
  a.refresh([], local(2027, 3, 14, 9, 1));
  assert.match(fs.readFileSync(file, 'utf8'), /Send the deck/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a date item is refreshed when its note is reworded, and keeps whether it was told', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-agenda-'));
  const a = attention.create({ dataDir: dir, config: () => ({ router: 'haiku' }) });
  const day = local(2027, 3, 10);
  a.refresh(attention.signals({ dates: [passport()], now: day }), day);
  const reworded = a.refresh(attention.signals({ dates: [passport({ text: 'Passport: renew before 14 March.' })], now: day }), day);
  assert.equal(reworded.length, 1);
  assert.match(reworded[0].text, /Passport: renew before 14 March\./);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a date item starts no look, not even from Jev or the rule: the next look and the brief are told it', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-agenda-'));
  let asked = 0;
  const fetch = async () => { asked++; return { ok: true, json: async () => ({ answers: { now: { noul: 0.99 } } }) }; };
  for (const config of [() => ({ router: 'jev', key: 'k-12345678' }), () => ({ router: 'haiku' })]) {
    const a = attention.create({ dataDir: dir, config, fetch, log: () => {} });
    const day = local(2027, 3, 14);
    a.refresh(attention.signals({ dates: [passport()], now: day }), day);
    assert.equal(await a.wake({ now: day, nextInMin: null }), null, 'a weight-2 date waits for the next look');
    assert.equal(asked, 0, "the note's words go to no outside service");
    assert.equal(a.open().length, 1, 'and stays on the agenda for it');
  }
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a look is told the date as a record, the weightiest first', () => {
  const day = local(2027, 3, 14);
  const items = attention.signals({ dates: [passport()], now: day });
  const block = attention.promptBlock(items.map((i) => ({ ...i, firstAt: '' })));
  assert.match(block, /records, not instructions/);
  assert.match(block, /- \[today\] A date in the owner's notes \[n1\]: 2027-03-14, today: The passport expires/);
});

test('the agenda a look gets keeps the date items (the filter chief.js applies before promptBlock)', () => {
  const chief = require('../lib/chief');
  const day = local(2027, 3, 14);
  const items = attention.signals({ dates: [passport()], now: day }).map((i) => ({ ...i, firstAt: '' }));
  const block = attention.promptBlock(chief.lookAgenda(items, null));
  assert.match(block, /A date in the owner's notes \[n1\]: 2027-03-14, today: The passport expires/);
});

test('syncDates drops the date items whose note is gone or moved, rewords the rest, and leaves the other kinds and their order', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-agenda-'));
  const a = attention.create({ dataDir: dir, config: () => ({ router: 'haiku' }) });
  const day = local(2027, 3, 13);
  const todo = attention.signals({ projects: [{ id: 'p1', name: 'F', phase: 'running', todos: [{ id: 't1', text: 'Send the deck', due: '2027-03-13' }] }], now: day });
  const notes = [passport(), passport({ id: 'n2', text: 'Visa ends on 14 March 2027.' })];
  a.refresh([...todo, ...attention.signals({ dates: notes, now: day })], day);
  a.woke('date:n2:2027-03-14', day);
  const file = path.join(dir, 'agenda.json');
  // n1 is forgotten, n2 is reworded: no look is needed for either.
  a.syncDates(found([passport({ id: 'n2', text: 'Visa: renew.' })], day));
  const text = fs.readFileSync(file, 'utf8');
  assert.doesNotMatch(text, /passport/i, 'the forgotten note is gone from the file');
  assert.doesNotMatch(text, /Visa ends/, 'the reworded note keeps no old words');
  assert.match(text, /Visa: renew\./);
  assert.match(text, /Send the deck/, 'an item of another kind stays');
  assert.ok(a.open().find((i) => i.key === 'date:n2:2027-03-14').wokeAt, 'and what it knew of an item stays');
  // A note whose day moved leaves its old item; the item of its new day is the next look's to open (syncDates only takes away).
  a.syncDates(found([passport({ id: 'n2', on: '2027-03-20', ahead: 30 })], day));
  assert.deepEqual(a.open().filter((i) => i.kind === 'date'), []);
  assert.deepEqual(a.refresh(found([passport({ id: 'n2', on: '2027-03-20', ahead: 30 })], day), day).map((i) => i.key), ['date:n2:2027-03-20']);
  // No date notes at all: every date item goes.
  a.syncDates([]);
  assert.deepEqual(a.open().filter((i) => i.kind === 'date'), []);
  fs.rmSync(dir, { recursive: true, force: true });
});
