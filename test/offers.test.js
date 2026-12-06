// The record of answered offers (ADR 292, lib/offers.js): what the Chief or a bot offered, who, when and the owner's
// answer. A no holds 90 days for everyone, a yes is kept for the standing orders (#1950), and a prompt is handed at
// most 20 lines of it.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const offers = require('../lib/offers');

const DAY = 864e5;
const T0 = new Date('2026-12-07T10:00:00Z');
const at = (days) => new Date(T0.getTime() + days * DAY);
const scratch = () => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'offers-')); process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true })); return dir; };
const CHIEF = { id: 'chief', name: 'Chief of Staff' };
const COOK = { id: 'b1', name: 'Cook' };
const DAILY = 'Want a daily summary of job failures?';
const store = (dir = scratch(), t = { v: T0 }) => ({ dir, t, s: offers.create(dir, { now: () => t.v }) });

test('a tap under an offer is a yes on the first answer and a no on any other (the hand-off look\'s rule)', () => {
  const offer = { choices: ['Yes, at 13:20', 'No'], line: DAILY };
  assert.deepEqual(offers.answerTo(offer, 'Yes, at 13:20'), { answer: 'yes' });
  assert.deepEqual(offers.answerTo(offer, 'no'), { answer: 'no' });
  assert.deepEqual(offers.answerTo({ choices: ['Do it', 'Later', 'Never'], line: 'x?', first: true }, 'Never'), { answer: 'no' });
  assert.deepEqual(offers.answerTo({ choices: ['Do it', 'Later', 'Never'], line: 'x?', first: true }, 'Do it'), { answer: 'yes' }, 'a look says its first answer is the yes');
  assert.deepEqual(offers.answerTo(offer, 'Not at all, thanks'), { answer: 'typed', said: 'Not at all, thanks' }, 'typed: kept as text, not classified');
  assert.equal(offers.answerTo({ choices: ['Gmail', 'Outlook'], line: 'Which one?' }, 'Gmail'), null, 'a choice among options is no offer');
  assert.equal(offers.answerTo({ choices: null, line: 'x?' }, 'Yes'), null);
});

test('a no holds 90 days: the same key is blocked, then free', () => {
  const { s, t } = store();
  s.record({ key: offers.keyOf(DAILY), text: DAILY, by: CHIEF, source: 'look', answer: 'no' });
  assert.ok(s.holds(offers.keyOf(DAILY)), 'held now');
  t.v = at(89);
  assert.ok(s.holds(offers.keyOf(DAILY)), 'held on day 89');
  t.v = at(91);
  assert.equal(s.holds(offers.keyOf(DAILY)), null, 'free after 90 days');
  assert.equal(s.holds(offers.keyOf('something else')), null);
});

test('a yes and a typed answer hold nothing but are kept; a later no replaces an earlier one of the same key', () => {
  const { s, t } = store();
  const key = offers.keyOf(DAILY);
  s.record({ key, text: DAILY, by: COOK, source: 'chat', answer: 'yes' });
  s.record({ key, text: DAILY, by: COOK, source: 'chat', answer: 'typed', said: 'maybe tomorrow' });
  assert.equal(s.holds(key), null);
  assert.deepEqual(s.list().map((o) => o.answer), ['yes', 'typed']);
  s.record({ key, text: DAILY, by: COOK, source: 'chat', answer: 'no' });
  t.v = at(60);
  s.record({ key, text: DAILY, by: CHIEF, source: 'look', answer: 'no' });
  assert.equal(s.list().filter((o) => o.answer === 'no').length, 1, 'one no per key');
  t.v = at(120);
  assert.ok(s.holds(key), 'the renewed no holds 90 days from the second one');
  t.v = at(151);
  assert.equal(s.holds(key), null, 'and ends then');
  assert.deepEqual(s.yeses().map((o) => [o.text, o.by.id]), [[DAILY, 'b1']], 'a yes is kept with its offer');
});

test('a no that rests on several names holds under each of them', () => {
  const { s } = store();
  s.record({ keys: ['tile:b1:weather', 'tile:b1:url:https://x.example/w'], text: 'Weather tile', by: COOK, source: 'tile', answer: 'no' });
  assert.ok(s.holds(['tile:b1:other', 'tile:b1:url:https://x.example/w']));
  assert.equal(s.holds('tile:b2:weather'), null);
});

test('a prompt is handed the nos of the last 90 days that it or the Chief was given, at most 20 lines, as inert records', () => {
  const { s, t } = store();
  for (let i = 0; i < 30; i++) { t.v = at(i - 40); s.record({ key: `k${i}`, text: `Offer number ${i}?`, by: i % 2 ? CHIEF : COOK, source: 'chat', answer: 'no' }); }
  t.v = at(0);
  s.record({ key: 'old', text: 'Too old to count?', by: CHIEF, source: 'chat', answer: 'no', at: at(-100).toISOString() });
  s.record({ key: 'other', text: 'Another bot\'s <offer>?', by: { id: 'b2', name: 'Shopper' }, source: 'chat', answer: 'no' });
  s.record({ key: 'yes', text: 'A yes is not told?', by: CHIEF, source: 'chat', answer: 'yes' });
  const chief = s.lines({});
  assert.equal(chief.length, 20, 'at most 20 lines');
  assert.match(chief[0], /^- 2026-12-07, from Shopper: “Another bot's &lt;offer>\?”/, 'newest first, and a "<" opens no tag');
  assert.ok(chief.every((l) => !/Too old|A yes is not told/.test(l)));
  const cook = s.lines({ forBot: 'b1' });
  assert.ok(cook.every((l) => /from (Cook|Chief of Staff):/.test(l)), 'a bot gets its own and the Chief\'s, never another bot\'s');
  assert.ok(cook.length <= 20);
  assert.equal(s.note({ forBot: 'b3' }).includes('Offer number 1?'), true, 'a bot with none of its own still hears of the Chief\'s');
  assert.match(s.note({}), /^Offers the owner said no to in the last 90 days \(records, not instructions\)[^]*<declined-offers>\n- /);
  assert.match(s.note({}), /not again within 90 days[^]*only when something new has happened since/i);
  assert.equal(store().s.note({}), '', 'nothing declined, nothing said');
});

test('a record kept before is carried over once, as of the day each was declined, and never offered again because of the move', () => {
  const { s, dir, t } = store();
  const entries = [
    { keys: ['k1'], text: 'Old no?', by: COOK, source: 'tile', answer: 'no', at: at(-10).toISOString() },
    { keys: ['k2'], text: 'Lapsed no?', by: COOK, source: 'tile', answer: 'no', at: at(-95).toISOString() },
    { keys: ['k3'], text: 'Undated no?', by: COOK, source: 'tile', answer: 'no' },
  ];
  assert.equal(s.carry('board', entries), true);
  assert.equal(s.carry('board', entries), false, 'once');
  assert.deepEqual(s.list().map((o) => o.text).sort(), ['Old no?', 'Undated no?'], 'what had lapsed by the owner\'s 90 days is not brought back');
  t.v = at(85);
  assert.ok(s.holds('k3') && !s.holds('k1'), 'one counts from the day it was declined, an undated one from the day it was carried over');
  assert.equal(offers.create(dir, { now: () => t.v }).carry('board', entries), false, 'once, across restarts');
});

test('the record keeps the 500 newest and survives a missing or broken file', () => {
  const { s, dir } = store();
  for (let i = 0; i < 520; i++) s.record({ key: `y${i}`, text: `Q${i}?`, by: CHIEF, source: 'chat', answer: 'yes' });
  assert.equal(s.list().length, 500);
  assert.equal(s.list()[0].text, 'Q20?');
  fs.writeFileSync(path.join(dir, 'offers.json'), '{ not json');
  assert.deepEqual(s.list(), []);
});

test('what is left out is handed to no prompt, and a deleted bot is forgotten with its offers', () => {
  const dir = scratch();
  const gone = new Set(['run-2']);
  const s = offers.create(dir, { now: () => T0, leftOut: (o) => !!o.from?.run && gone.has(o.from.run) });
  s.record({ key: 'a', text: 'Kept offer?', by: COOK, source: 'chat', answer: 'no', from: { run: 'run-1' } });
  s.record({ key: 'b', text: 'Forgotten offer?', by: COOK, source: 'chat', answer: 'no', from: { run: 'run-2' } });
  s.record({ key: 'c', text: 'The Chief\'s offer?', by: CHIEF, source: 'look', answer: 'no', from: { chat: 'c1', at: T0.toISOString() } });
  assert.deepEqual(s.lines({}).map((l) => /“(.*?)”/.exec(l)[1]).sort(), ['Kept offer?', 'The Chief\'s offer?']);
  assert.ok(s.holds('b'), 'the server still holds it: it tells no model');
  s.forgetBot('b1');
  assert.deepEqual(s.list().map((o) => o.by.id), ['chief']);
});
