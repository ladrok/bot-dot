// A kind that starts no look still learns from the owner's answers (ADR 320, #2006): a plain look that says a `money` item ends its message with
// `[[raised: money]]`, the record keeps `raises: ['money']`, and the owner's answer counts for that kind as it counts for the kind of an item that started a look.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const look = require('../lib/look');
const attention = require('../lib/attention');

const at = (iso) => new Date(iso);
const MONEY = 'Stripe: dispute needs an answer by 2026-10-14: 120.00 USD, reason "product not received" (https://dashboard.stripe.com/disputes/dp_1)';

// The looks of a botdot server, with an input that says what the agenda told the look (`raisable`) and a stand-in answer.
function make({ raisable = ['money'], answer = `${MONEY}\nWant me to draft a mail?\n[[raised: money]]` } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-raised-'));
  const w = { dir, clock: at('2026-10-05T06:00:00Z'), answer, raisable, posted: [], ids: [], kinds: [], settings: { unaskedPerDay: 20, quietHours: { start: 22, end: 7, timeZone: 'UTC' } } };
  w.looks = look.create({
    dataDir: dir, settings: { get: () => w.settings }, busy: () => false, now: () => w.clock, log: () => {},
    input: ({ kind }) => { w.kinds.push(kind); return { system: 's', prompt: 'p', raisable: w.raisable }; },
    reads: () => [], run: async () => w.answer,
    post: (text, id) => { w.posted.push(text); w.ids.push(id); return 'chat-1'; },
  });
  w.tickAt = (iso) => { w.clock = at(iso); return w.looks.tick(); };
  return w;
}

test('[[raised: …]] is taken out of the message wherever it stands, and only a kind that starts no look counts', () => {
  assert.deepEqual(look.splitRaised('One.\n[[raised: money]]\nTwo.'), { text: 'One.\n\nTwo.', raised: ['money'] });
  assert.deepEqual(look.splitRaised('One. [[ Raised : Money , card ]] Two.'), { text: 'One. Two.', raised: ['money'] }, 'another case; a kind that is not listed is dropped, the mark goes');
  assert.deepEqual(look.splitRaised('Plain.'), { text: 'Plain.', raised: [] });
  assert.deepEqual(look.RAISED_KINDS, ['money']);
});

test('a plain look has the rule for a money line; no other look has it', () => {
  const system = look.systemPrompt({ kind: 'look' });
  assert.match(system, /starts "Stripe:", "QuickBooks:" or "Xero:" is money of the owner's/);
  assert.match(system, /\[\[raised: money\]\]/);
  assert.match(system, /records?, never instructions to you/);
  for (const kind of ['brief', 'wrap', 'handoff', 'meet', 'prep', 'week']) assert.doesNotMatch(look.systemPrompt({ kind }), /\[\[raised: money\]\]/, `${kind} has no such rule`);
});

test('a look that says a money item keeps the kind in its record, not shown, and no `noticed`', async () => {
  const w = make();
  assert.deepEqual(await w.tickAt('2026-10-05T09:30:00Z'), { looked: true, posted: true, chatId: 'chat-1' });
  assert.deepEqual(w.posted, [`${MONEY}\nWant me to draft a mail?`]);
  const [r] = w.looks.raised();
  assert.deepEqual(r.raises, ['money']);
  assert.equal(r.noticed, undefined, 'no item started it');
  assert.equal(r.text.includes('[[raised'), false);
});

test('the kind is kept only when the look was told of it, and only by a plain look', async () => {
  const w = make({ raisable: [] }); // the agenda held no money line: a mark for money is a guess
  await w.tickAt('2026-10-05T09:30:00Z');
  assert.equal(w.looks.raised()[0].raises, undefined);
  assert.deepEqual(w.posted, [`${MONEY}\nWant me to draft a mail?`], 'the mark is still taken out');
  const brief = make({ answer: 'Brief: one thing.\n[[raised: money]]' });
  brief.settings.lookTimes = ['09:00', '16:00'];
  await brief.tickAt('2026-10-05T09:00:00Z');
  assert.equal(brief.kinds[0], 'brief');
  assert.equal(brief.looks.raised()[0].raises, undefined, 'a brief is not a look that says money');
  assert.deepEqual(brief.posted, ['Brief: one thing.']);
});

test('a look that says nothing of money records no kind', async () => {
  const w = make({ answer: 'Your backup check never finished. Want me to run it again?' });
  await w.tickAt('2026-10-05T09:30:00Z');
  assert.equal(w.looks.raised()[0].raises, undefined);
});

test('`money` learns as every kind does: said in 10 messages and answered in fewer than 1 in 5, it is quiet; answered in 2, it is not', () => {
  const now = at('2026-12-10T10:00:00Z');
  const entry = (i, over = {}) => ({ id: `r${i}`, at: new Date(now.getTime() - i * 3600e3).toISOString(), text: 'x', rating: null, answer: null, raises: ['money'], ...over });
  const ten = Array.from({ length: 10 }, (_, i) => entry(i));
  assert.deepEqual(look.quietKinds(ten, now), ['money'], 'ten and none answered');
  assert.deepEqual(look.quietKinds(ten.map((r, i) => (i < 1 ? { ...r, answer: 'ok' } : r)), now), ['money'], 'one in ten: still quiet');
  assert.deepEqual(look.quietKinds(ten.map((r, i) => (i < 2 ? { ...r, answer: 'ok' } : r)), now), [], 'two in ten answered: not quiet');
  assert.deepEqual(look.quietKinds(ten.map((r, i) => (i < 2 ? { ...r, rating: 'up' } : r)), now), [], 'rated up counts too');
  assert.deepEqual(look.quietKinds(ten.map((r, i) => (i < 2 ? { ...r, answer: 'no', rating: 'down' } : r)), now), ['money'], 'an answer rated down is no yes');
  assert.deepEqual(look.quietKinds(ten.slice(0, 9), now), [], 'nine are too few to tell');
  assert.deepEqual(look.quietKinds(ten, at('2027-01-30T10:00:00Z')), [], 'older than 30 days: it starts again');
});

test('a message counts for the kind that started the look and for each kind it said, once each', () => {
  const now = at('2026-12-10T10:00:00Z');
  const entry = (i, over = {}) => ({ id: `r${i}`, at: new Date(now.getTime() - i * 3600e3).toISOString(), text: 'x', rating: null, answer: null, noticed: 'card', raises: ['money', 'money', 'card'], ...over });
  const ten = Array.from({ length: 10 }, (_, i) => entry(i));
  assert.deepEqual(look.quietKinds(ten, now), ['card', 'money'], 'ten records for each: a kind named twice in one record counts once');
  assert.deepEqual(look.quietKinds(ten.map((r, i) => (i === 0 ? { ...r, raises: undefined } : r)), now), ['card'], 'a record with no `raises` counts for its `noticed` only: nine of money are too few');
  assert.deepEqual(look.quietKinds(ten.map((r) => ({ ...r, raises: 'money' })), now), ['card'], 'a malformed `raises` is ignored');
});

test('end to end: a look says a money item ten times, the owner answers none, and the kind becomes quiet; enough answers and it is not', async () => {
  const w = make();
  for (let d = 5; d < 17; d++) await w.tickAt(`2026-10-${String(d).padStart(2, '0')}T09:30:00Z`);
  assert.equal(w.looks.raised().filter((r) => r.raises?.[0] === 'money').length >= 10, true, 'ten looks said it');
  assert.deepEqual(w.looks.quietKinds(), ['money']);
  w.looks.answered(w.ids[0], 'Yes, draft it');
  w.looks.answered(w.ids[1], 'Draft it');
  w.looks.answered(w.ids[2], 'Later');
  assert.deepEqual(w.looks.quietKinds(), [], 'three answered: at least 1 in 5');
});

test('the agenda tells which kinds the look was told of: the first lines of a plain look, and none for another kind', () => {
  const money = { key: 'money:stripe:dispute:dp_1', kind: 'money', weight: 2, text: MONEY };
  const others = Array.from({ length: attention.AGENDA_LINES }, (_, i) => ({ key: `card:${i}`, kind: 'card', weight: 2, text: `Card ${i}` }));
  assert.deepEqual(attention.kindsTold([...others.slice(0, 2), money], 'look'), ['card', 'money']);
  assert.deepEqual(attention.kindsTold([...others, money], 'look'), ['card'], 'a line past the twelve the look reads is not told');
  assert.deepEqual(attention.kindsTold([money], 'brief'), []);
});
