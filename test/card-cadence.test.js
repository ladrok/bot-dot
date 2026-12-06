// A card's own rhythm (#1886, ADR 285, which changes ADR 123): each card has an `every` (day, week, month or manual), the
// owner's words say it, a scheduled refresh waits for that long since its last try and only while the project was seen in
// the last 7 days. The store's rule, with its clock set here; the board's looks and the tools' refresh are in
// card-cadence-board.test.js.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const cardsLib = require('../lib/project-cards');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-card-cadence-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
let n = 0;
function world() {
  const w = { at: new Date('2026-12-01T10:00:00Z') };
  w.store = cardsLib.create({ file: path.join(dir, `cards-${++n}.json`), now: () => w.at });
  w.later = (ms) => { w.at = new Date(w.at.getTime() + ms); return w.at; };
  // A card asked and built once now; every: what its questions came back with.
  w.built = (every) => {
    const c = w.store.add('p1', { ask: 'Weekly revenue' });
    w.store.questions('p1', c.id, { title: 'Revenue', questions: [], ...(every ? { every } : {}) });
    w.store.building('p1', c.id);
    w.store.built('p1', c.id, cardsLib.cardOf('```card\n{"title":"Revenue","value":"7","how":"Read it."}\n```'));
    return c.id;
  };
  w.dueIds = (seen) => w.store.due(['p1'], w.at, undefined, seen).map((x) => x.card.id);
  return w;
}

test('the questions call returns `every` only for a word of the four, and the prompt says when to use it', () => {
  const got = (every) => cardsLib.questionsOf(JSON.stringify({ title: 'T', questions: [], every }));
  for (const every of ['day', 'week', 'month', 'manual']) assert.equal(got(every).every, every);
  assert.equal(got(' Week ').every, 'week', 'as the model writes it');
  for (const bad of ['hour', 'hourly', 'weekly', '', 7, null, undefined]) assert.equal('every' in got(bad), false, `${bad}`);
  const p = cardsLib.questionsPrompt({ ask: 'Revenue each Monday', project: 'Shop' });
  assert.match(p, /every/);
  assert.match(p, /week/);
  assert.match(p, /manual/);
  assert.match(p, /only when their words/i);
});

test('a card has the period of its questions; a day is the default and is not kept', () => {
  const w = world();
  assert.equal(w.store.get('p1', w.built('week')).every, 'week');
  assert.equal(w.store.get('p1', w.built('month')).every, 'month');
  assert.equal(w.store.get('p1', w.built('manual')).every, 'manual');
  const plain = w.built();
  assert.equal(w.store.get('p1', plain).every, undefined);
  assert.equal(w.store.get('p1', w.built('day')).every, undefined, 'day is what none says');
  assert.deepEqual(w.store.views('p1').map((c) => c.every), ['week', 'month', 'manual', 'day', 'day'], 'the apps always get one');
});

test('a card is due after its own period: a day, a week, a month; a manual one never by the schedule', () => {
  const w = world();
  const [day, week, month, manual] = [w.built(), w.built('week'), w.built('month'), w.built('manual')];
  w.later(DAY - MIN);
  assert.deepEqual(w.dueIds(), []);
  w.later(2 * MIN);
  assert.deepEqual(w.dueIds(), [day], 'a day');
  w.later(6 * DAY - MIN);
  assert.deepEqual(w.dueIds(), [day, week].sort((a, b) => [day, week, month, manual].indexOf(a) - [day, week, month, manual].indexOf(b)), 'a week');
  w.later(24 * DAY);
  assert.deepEqual(w.dueIds(), [day, week, month], 'a month');
  w.later(365 * DAY);
  assert.equal(w.dueIds().includes(manual), false, 'a year later a manual card is not due');
});

test('a scheduled refresh waits for a look in the last 7 days; refresh on open is the same rule with the project seen now', () => {
  const w = world();
  const id = w.built();
  w.later(2 * DAY);
  const seen = (ago) => () => new Date(w.at.getTime() - ago).toISOString();
  assert.deepEqual(w.dueIds(seen(DAY)), [id], 'seen yesterday');
  assert.deepEqual(w.dueIds(seen(7 * DAY - MIN)), [id], 'seen just inside 7 days');
  assert.deepEqual(w.dueIds(seen(7 * DAY + MIN)), [], 'not seen for more than 7 days');
  assert.deepEqual(w.dueIds(() => undefined), [], 'never seen');
  assert.deepEqual(w.dueIds(null), [id], 'with no record kept, as before');
});

test('a failed card is tried again by the same rules; a first build that failed is not made to wait a week or a month', () => {
  const w = world();
  const c = w.store.add('p1', { ask: 'Weekly revenue' });
  w.store.questions('p1', c.id, { title: 'Revenue', questions: [], every: 'week' });
  w.store.building('p1', c.id);
  w.store.built('p1', c.id, { error: 'the answer held no card' });
  w.later(DAY + MIN);
  assert.deepEqual(w.dueIds(), [c.id], 'no body yet: a day, not the week');
  assert.deepEqual(w.dueIds(() => undefined), [], 'but not for a project nobody looks at');
  // With a body, a failed refresh waits for its period.
  const k = w.built('week');
  w.store.building('p1', k);
  w.store.built('p1', k, { error: 'the answer held no card' });
  w.later(2 * DAY);
  assert.equal(w.dueIds().includes(k), false, 'a failed refresh of a weekly card waits its week');
  w.later(5 * DAY);
  assert.equal(w.dueIds().includes(k), true);
});

test('a manual card is built once and never again by the schedule, but a first build that failed passing is tried again', () => {
  const w = world();
  const c = w.store.add('p1', { ask: 'Just once' });
  w.store.questions('p1', c.id, { title: 'Once', questions: [], every: 'manual' });
  w.store.building('p1', c.id);
  w.store.built('p1', c.id, { error: 'Took too long', transient: true });
  w.later(16 * MIN);
  assert.deepEqual(w.dueIds(), [c.id], 'a failure that passes, with no body: tried again soon');
  w.store.building('p1', c.id);
  w.store.built('p1', c.id, { error: 'the answer held no card' });
  w.later(30 * DAY);
  assert.deepEqual(w.dueIds(), [], 'a failure that stays waits for the owner');
});

test('the work that waits for no rhythm is not held by the seen window: an answered card, a stuck build', () => {
  const w = world();
  const c = w.store.add('p1', { ask: 'Answered' });
  w.store.questions('p1', c.id, { title: 'Answered', questions: [] });
  assert.deepEqual(w.dueIds(() => undefined), [c.id], 'it waits to be built');
  w.store.building('p1', c.id);
  w.later(16 * MIN);
  assert.deepEqual(w.dueIds(() => undefined), [c.id], 'a build that stopped reporting');
});

test('a Change keeps the period and may set it from its words; Close puts the old one back', () => {
  const w = world();
  const id = w.built('week');
  w.store.reask('p1', id, { ask: 'now monthly' });
  assert.equal(w.store.get('p1', id).every, 'week', 'kept while its questions come');
  w.store.questions('p1', id, { title: 'Revenue', questions: [{ q: 'Which?', choices: [] }], every: 'month' });
  assert.equal(w.store.get('p1', id).every, 'month', 'from its words');
  w.store.cancel('p1', id);
  assert.equal(w.store.get('p1', id).every, 'week', 'Close');
  w.store.reask('p1', id, { ask: 'again' });
  w.store.questions('p1', id, { title: 'Revenue', questions: [] }); // no word of the period: it stays
  assert.equal(w.store.get('p1', id).every, 'week');
});

test('the owner sets the period directly; an unknown one is refused', () => {
  const w = world();
  const id = w.built();
  assert.equal(w.store.every('p1', id, 'month').every, 'month');
  assert.equal(w.store.every('p1', id, 'day').every, undefined);
  for (const bad of ['hour', '', undefined, 'weekly']) assert.throws(() => w.store.every('p1', id, bad), /every is one of/);
  assert.throws(() => w.store.every('p1', 'nope', 'week'), /gone/);
});

test('the card line says how often it updates, for a card that is not daily', () => {
  const at = new Date('2026-12-01T10:00:00Z');
  const base = { id: 'c1', ask: 'Revenue', title: 'Revenue', state: 'ready', body: { show: 'number', value: '7' }, readAt: '2026-11-28T10:00:00Z' };
  assert.match(cardsLib.cardLineAt(base, at), /read 3 days ago; asked: Revenue\)/, 'the age stays, and a daily card says nothing more');
  assert.match(cardsLib.cardLineAt({ ...base, every: 'week' }, at), /read 3 days ago; updates weekly; asked:/);
  assert.match(cardsLib.cardLineAt({ ...base, every: 'month' }, at), /updates monthly/);
  assert.match(cardsLib.cardLineAt({ ...base, every: 'manual' }, at), /updates only when asked \(refresh_project_card\)/);
});
